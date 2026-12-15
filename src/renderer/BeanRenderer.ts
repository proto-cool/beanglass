import { FBO_HALF_H, FBO_HALF_W } from '../geometry/hourglass';
import {
  BeanPhysics,
  MAX_BEANS,
  MAX_FILAMENTS,
  MAX_SAUCE,
  computeEffectiveRheology,
} from '../physics/beanPhysics';
import type { FrameState } from '../physics/frameDynamics';
import { PRESETS } from '../presets';
import type { SimulationConfig } from '../types';
import {
  createProgram,
  createRenderTarget,
  deleteRenderTarget,
  getUniformLocations,
  type RenderTarget,
} from './glUtils';

import commonGlsl from './shaders/common.glsl?raw';
import fullscreenVert from './shaders/fullscreen.vert?raw';
import sauceFieldVert from './shaders/sauceField.vert?raw';
import sauceFieldFrag from './shaders/sauceField.frag?raw';
import sauceBlurFrag from './shaders/sauceBlur.frag?raw';
import filamentsVert from './shaders/filaments.vert?raw';
import filamentsFrag from './shaders/filaments.frag?raw';
import residueFrag from './shaders/residue.frag?raw';
import beansVert from './shaders/beans.vert?raw';
import beansFrag from './shaders/beans.frag?raw';
import submergedFrag from './shaders/submerged.frag?raw';
import interiorFrag from './shaders/interior.frag?raw';
import studioFrag from './shaders/studio.frag?raw';

export interface PointerRenderState {
  active: boolean;
  localX: number;
  localY: number;
  radius: number;
}

export interface TapVisualState {
  localX: number;
  localY: number;
  age: number; // < 0 means inactive
}

/**
 * Beanglass v2 6-Pass Physically Based WebGL2 Multi-Render-Target Engine:
 * 1. Viscous sauce metaball thickness & velocity accumulation + separable smoothing
 * 2. Crisp instanced quadratic-Bezier stretchy breaking sauce filaments pass
 * 3. Coupled 2-layer 2.5D baked bean geometry & surface MRT pass (with gl_FragDepth)
 * 4. Dual-channel inner-glass surface ping-pong pass (dripping tomato rivulets + wiped warm steam condensation)
 * 5. Interior lighting composite (2-layer Beer-Lambert optics, crevice AO, filaments, clearcoat)
 * 6. Final studio composition (3 environments, blown sapphire-quartz twin-orb glass refraction/dispersion, caustics, tap ripple, ACES)
 */
export class BeanRenderer {
  readonly gl: WebGL2RenderingContext;
  readonly useFloat16: boolean;

  private readonly emptyVao: WebGLVertexArrayObject;
  private readonly sauceVao: WebGLVertexArrayObject;
  private readonly sauceVbo: WebGLBuffer;
  private readonly filamentVao: WebGLVertexArrayObject;
  private readonly filamentVbo: WebGLBuffer;
  private readonly beanVao: WebGLVertexArrayObject;
  private readonly beanVbo: WebGLBuffer;

  private readonly maxSauceSplats = MAX_SAUCE + MAX_BEANS * 3;
  private readonly sauceStaging: Float32Array;
  private readonly filamentStaging = new Float32Array(MAX_FILAMENTS * 8);
  private readonly subBeanStaging = new Float32Array(MAX_BEANS * 12);
  private readonly frontBeanStaging = new Float32Array(MAX_BEANS * 12);
  private readonly beanOrder = new Int16Array(MAX_BEANS);
  private readonly beanSortKey = new Float32Array(MAX_BEANS);

  // Programs & uniform locations
  private readonly sauceProg: WebGLProgram;
  private readonly blurProg: WebGLProgram;
  private readonly blurUniforms: Record<'uSource' | 'uTexelStep', WebGLUniformLocation | null>;

  private readonly filamentProg: WebGLProgram;
  private readonly filamentUniforms: Record<'uNeckRadius', WebGLUniformLocation | null>;

  private readonly beanProg: WebGLProgram;
  private readonly beanUniforms: Record<
    'uNeckRadius' | 'uBeanBaseColor' | 'uBeanStainColor' | 'uSauceColor' | 'uRoastVariation' | 'uEncodeUNorm',
    WebGLUniformLocation | null
  >;

  private readonly submergedProg: WebGLProgram;
  private readonly submergedUniforms: Record<
    | 'uSauceField'
    | 'uNeckRadius'
    | 'uBeanBaseColor'
    | 'uBeanStainColor'
    | 'uSauceColor'
    | 'uSauceAbsorption'
    | 'uSauceScatterColor'
    | 'uLightDirLocal',
    WebGLUniformLocation | null
  >;

  private readonly residueProg: WebGLProgram;
  private readonly residueUniforms: Record<
    | 'uPrevResidue'
    | 'uSauceField'
    | 'uBeanGeom'
    | 'uGravityLocal'
    | 'uDt'
    | 'uViscosity'
    | 'uWarmth'
    | 'uNeckRadius'
    | 'uTime',
    WebGLUniformLocation | null
  >;

  private readonly interiorProg: WebGLProgram;
  private readonly interiorUniforms: Record<
    | 'uBeanColor'
    | 'uBeanGeom'
    | 'uBeanDetail'
    | 'uSubmergedTex'
    | 'uSauceField'
    | 'uResidue'
    | 'uFilamentTex'
    | 'uTexelSize'
    | 'uNeckRadius'
    | 'uTime'
    | 'uWarmth'
    | 'uLightDirLocal'
    | 'uWorldUpLocal'
    | 'uBacklight'
    | 'uEncodeUNorm'
    | 'uSauceColor'
    | 'uSauceAbsorption'
    | 'uSauceScatterColor'
    | 'uSpiceIntensity'
    | 'uGlossiness',
    WebGLUniformLocation | null
  >;

  private readonly studioProg: WebGLProgram;
  private readonly studioUniforms: Record<
    | 'uInteriorTex'
    | 'uInteriorTexel'
    | 'uResolution'
    | 'uTime'
    | 'uAngle'
    | 'uOffset'
    | 'uWorldScale'
    | 'uNeckRadius'
    | 'uLightDirWorld'
    | 'uBackdropMode'
    | 'uVesselStyle'
    | 'uGlassOpacity'
    | 'uWarmth'
    | 'uSauceColor'
    | 'uSauceScatterColor'
    | 'uBottomFill'
    | 'uPointerLocal'
    | 'uPointerRadius'
    | 'uPointerActive'
    | 'uToolMode'
    | 'uTapLocal'
    | 'uTapAge',
    WebGLUniformLocation | null
  >;

  // Offscreen FBOs
  private sauceFboA: RenderTarget | null = null;
  private sauceFboB: RenderTarget | null = null;
  private filamentFbo: RenderTarget | null = null;
  private residueFboA: RenderTarget | null = null;
  private residueFboB: RenderTarget | null = null;
  private residueFlip = false;
  private filamentClean = false;
  private staticGeoKey = '';
  private submergedFboA: RenderTarget | null = null;
  private submergedFboB: RenderTarget | null = null;
  private beanMrtFbo: RenderTarget | null = null;
  private interiorFbo: RenderTarget | null = null;

  private canvasWidth = 1;
  private canvasHeight = 1;
  worldScale = 1.44;
  private elapsedTime = 0;

  constructor(canvas: HTMLCanvasElement) {
    const gl = canvas.getContext('webgl2', {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: false,
    });
    if (!gl) {
      throw new Error('WebGL2 is required for Beanglass.');
    }
    this.gl = gl;

    const extColorFloat = gl.getExtension('EXT_color_buffer_float');
    const extColorHalf = gl.getExtension('EXT_color_buffer_half_float');
    this.useFloat16 = Boolean(extColorFloat || extColorHalf);

    this.sauceStaging = new Float32Array(this.maxSauceSplats * 8);

    // Compile all 8 shader programs (v2 Volumetric Multi-Pass Optical Engine)
    this.sauceProg = createProgram(gl, commonGlsl, sauceFieldVert, sauceFieldFrag, 'sauceField');
    this.blurProg = createProgram(gl, commonGlsl, fullscreenVert, sauceBlurFrag, 'sauceBlur');
    this.filamentProg = createProgram(gl, commonGlsl, filamentsVert, filamentsFrag, 'filaments');
    this.submergedProg = createProgram(gl, commonGlsl, beansVert, submergedFrag, 'submergedBeans');
    this.beanProg = createProgram(gl, commonGlsl, beansVert, beansFrag, 'beansMRT');
    this.residueProg = createProgram(gl, commonGlsl, fullscreenVert, residueFrag, 'residue');
    this.interiorProg = createProgram(gl, commonGlsl, fullscreenVert, interiorFrag, 'interior');
    this.studioProg = createProgram(gl, commonGlsl, fullscreenVert, studioFrag, 'studio');

    this.blurUniforms = getUniformLocations(gl, this.blurProg, ['uSource', 'uTexelStep'] as const);
    this.filamentUniforms = getUniformLocations(gl, this.filamentProg, ['uNeckRadius'] as const);
    this.submergedUniforms = getUniformLocations(gl, this.submergedProg, [
      'uSauceField',
      'uNeckRadius',
      'uBeanBaseColor',
      'uBeanStainColor',
      'uSauceColor',
      'uSauceAbsorption',
      'uSauceScatterColor',
      'uLightDirLocal',
    ] as const);
    this.beanUniforms = getUniformLocations(gl, this.beanProg, [
      'uNeckRadius',
      'uBeanBaseColor',
      'uBeanStainColor',
      'uSauceColor',
      'uRoastVariation',
      'uEncodeUNorm',
    ] as const);
    this.residueUniforms = getUniformLocations(gl, this.residueProg, [
      'uPrevResidue',
      'uSauceField',
      'uBeanGeom',
      'uGravityLocal',
      'uDt',
      'uViscosity',
      'uWarmth',
      'uNeckRadius',
      'uTime',
    ] as const);
    this.interiorUniforms = getUniformLocations(gl, this.interiorProg, [
      'uBeanColor',
      'uBeanGeom',
      'uBeanDetail',
      'uSubmergedTex',
      'uSauceField',
      'uResidue',
      'uFilamentTex',
      'uTexelSize',
      'uNeckRadius',
      'uTime',
      'uWarmth',
      'uLightDirLocal',
      'uWorldUpLocal',
      'uBacklight',
      'uEncodeUNorm',
      'uSauceColor',
      'uSauceAbsorption',
      'uSauceScatterColor',
      'uSpiceIntensity',
      'uGlossiness',
    ] as const);
    this.studioUniforms = getUniformLocations(gl, this.studioProg, [
      'uInteriorTex',
      'uInteriorTexel',
      'uResolution',
      'uTime',
      'uAngle',
      'uOffset',
      'uWorldScale',
      'uNeckRadius',
      'uLightDirWorld',
      'uBackdropMode',
      'uVesselStyle',
      'uGlassOpacity',
      'uWarmth',
      'uSauceColor',
      'uSauceScatterColor',
      'uBottomFill',
      'uPointerLocal',
      'uPointerRadius',
      'uPointerActive',
      'uToolMode',
      'uTapLocal',
      'uTapAge',
    ] as const);

    const emptyVao = gl.createVertexArray();
    if (!emptyVao) throw new Error('Failed to create empty VAO');
    this.emptyVao = emptyVao;

    // Instanced sauce VAO/VBO (8 floats per instance)
    const sauceVao = gl.createVertexArray();
    const sauceVbo = gl.createBuffer();
    if (!sauceVao || !sauceVbo) throw new Error('Failed to create sauce buffers');
    this.sauceVao = sauceVao;
    this.sauceVbo = sauceVbo;
    gl.bindVertexArray(sauceVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, sauceVbo);
    gl.bufferData(gl.ARRAY_BUFFER, this.sauceStaging.byteLength, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 32, 0);
    gl.vertexAttribDivisor(0, 1);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 32, 16);
    gl.vertexAttribDivisor(1, 1);

    // Instanced filament VAO/VBO (8 floats per instance)
    const filamentVao = gl.createVertexArray();
    const filamentVbo = gl.createBuffer();
    if (!filamentVao || !filamentVbo) throw new Error('Failed to create filament buffers');
    this.filamentVao = filamentVao;
    this.filamentVbo = filamentVbo;
    gl.bindVertexArray(filamentVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, filamentVbo);
    gl.bufferData(gl.ARRAY_BUFFER, this.filamentStaging.byteLength, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 32, 0);
    gl.vertexAttribDivisor(0, 1);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 32, 16);
    gl.vertexAttribDivisor(1, 1);

    // Instanced kidney-bean VAO/VBO (12 floats per instance)
    const beanVao = gl.createVertexArray();
    const beanVbo = gl.createBuffer();
    if (!beanVao || !beanVbo) throw new Error('Failed to create bean buffers');
    this.beanVao = beanVao;
    this.beanVbo = beanVbo;
    gl.bindVertexArray(beanVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, beanVbo);
    gl.bufferData(gl.ARRAY_BUFFER, this.frontBeanStaging.byteLength, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 48, 0);
    gl.vertexAttribDivisor(0, 1);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 48, 16);
    gl.vertexAttribDivisor(1, 1);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 4, gl.FLOAT, false, 48, 32);
    gl.vertexAttribDivisor(2, 1);

    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);

    this.resize(canvas.clientWidth || window.innerWidth, canvas.clientHeight || window.innerHeight);
  }

  resize(cssWidth: number, cssHeight: number): void {
    const dpr = Math.min(window.devicePixelRatio || 1, 2.0);
    const w = Math.max(1, Math.floor(cssWidth * dpr));
    const h = Math.max(1, Math.floor(cssHeight * dpr));
    if (w === this.canvasWidth && h === this.canvasHeight && this.interiorFbo) return;

    this.canvasWidth = w;
    this.canvasHeight = h;
    const canvas = this.gl.canvas as HTMLCanvasElement;
    canvas.width = w;
    canvas.height = h;

    const aspect = w / h;
    const minWorldH = 1.54;
    const minWorldW = 1.12 / Math.max(aspect, 0.45);
    this.worldScale = Math.max(minWorldH, minWorldW);

    const fboAspect = FBO_HALF_W / FBO_HALF_H;
    // Smart retina-supersampled FBOs (~1.27x native hourglass pixels -> razor-crisp AA with ~38% lower FP16 fillrate!)
    const fboH = Math.min(1480, Math.max(960, Math.round(h * 1.12)));
    const fboW = Math.max(580, Math.round(fboH * fboAspect));
    const halfW = Math.max(220, Math.round(fboW * 0.50));
    const halfH = Math.max(350, Math.round(fboH * 0.50));
    const filW = Math.max(280, Math.round(fboW * 0.68));
    const filH = Math.max(460, Math.round(fboH * 0.68));

    const gl = this.gl;
    deleteRenderTarget(gl, this.sauceFboA);
    deleteRenderTarget(gl, this.sauceFboB);
    deleteRenderTarget(gl, this.filamentFbo);
    deleteRenderTarget(gl, this.residueFboA);
    deleteRenderTarget(gl, this.residueFboB);
    deleteRenderTarget(gl, this.submergedFboA);
    deleteRenderTarget(gl, this.submergedFboB);
    deleteRenderTarget(gl, this.beanMrtFbo);
    deleteRenderTarget(gl, this.interiorFbo);

    this.sauceFboA = createRenderTarget(gl, halfW, halfH, 1, this.useFloat16, false);
    this.sauceFboB = createRenderTarget(gl, halfW, halfH, 1, this.useFloat16, false);
    this.filamentFbo = createRenderTarget(gl, filW, filH, 1, this.useFloat16, false);
    this.residueFboA = createRenderTarget(gl, halfW, halfH, 1, this.useFloat16, false);
    this.residueFboB = createRenderTarget(gl, halfW, halfH, 1, this.useFloat16, false);
    this.submergedFboA = createRenderTarget(gl, halfW, halfH, 1, this.useFloat16, false);
    this.submergedFboB = createRenderTarget(gl, halfW, halfH, 1, this.useFloat16, false);
    // Back-to-front alpha-blended MRT pass -> no depth buffer needed, zero jagged bean silhouettes!
    this.beanMrtFbo = createRenderTarget(gl, fboW, fboH, 3, this.useFloat16, false);
    this.interiorFbo = createRenderTarget(gl, fboW, fboH, 1, this.useFloat16, false);

    this.clearResidue();
    this.filamentClean = false;
    this.staticGeoKey = '';
  }

  clearResidue(): void {
    const gl = this.gl;
    for (const rt of [this.residueFboA, this.residueFboB]) {
      if (!rt) continue;
      gl.bindFramebuffer(gl.FRAMEBUFFER, rt.fbo);
      gl.viewport(0, 0, rt.width, rt.height);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    this.staticGeoKey = '';
  }

  screenToHourglass(
    clientX: number,
    clientY: number,
    rect: DOMRect,
    frame: FrameState
  ): { worldX: number; worldY: number; localX: number; localY: number } {
    const nx = ((clientX - rect.left) / Math.max(rect.width, 1)) * 2 - 1;
    const ny = 1 - ((clientY - rect.top) / Math.max(rect.height, 1)) * 2;
    const aspect = rect.width / Math.max(rect.height, 1);
    const worldX = nx * aspect * this.worldScale;
    const worldY = ny * this.worldScale;

    const rx = worldX - frame.offsetX;
    const ry = worldY - frame.offsetY;
    const c = Math.cos(frame.angle);
    const s = Math.sin(frame.angle);
    const localX = c * rx + s * ry;
    const localY = -s * rx + c * ry;
    return { worldX, worldY, localX, localY };
  }

  render(
    dt: number,
    physics: BeanPhysics,
    frame: FrameState,
    config: SimulationConfig,
    pointer: PointerRenderState,
    tapVisual: TapVisualState
  ): void {
    if (
      !this.sauceFboA ||
      !this.sauceFboB ||
      !this.filamentFbo ||
      !this.residueFboA ||
      !this.residueFboB ||
      !this.submergedFboA ||
      !this.submergedFboB ||
      !this.beanMrtFbo ||
      !this.interiorFbo
    ) {
      return;
    }

    this.elapsedTime += dt;
    const gl = this.gl;
    const preset = PRESETS[config.presetId];
    const rheo = computeEffectiveRheology(config);
    const encodeUNorm = this.useFloat16 ? 0.0 : 1.0;

    const lRad = (config.lightAngleDeg * Math.PI) / 180;
    const elev = config.lightElevation;
    const xyR = Math.sqrt(Math.max(0.05, 1.0 - elev * elev));
    const lwx = Math.sin(lRad) * xyR;
    const lwy = Math.cos(lRad) * xyR * 0.65 + 0.35;
    const lwz = elev;
    const lwLen = Math.hypot(lwx, lwy, lwz);
    const Lwx = lwx / lwLen;
    const Lwy = lwy / lwLen;
    const Lwz = lwz / lwLen;

    const cosA = Math.cos(frame.angle);
    const sinA = Math.sin(frame.angle);
    const Llx = cosA * Lwx + sinA * Lwy;
    const Lly = -sinA * Lwx + cosA * Lwy;
    const Llz = Lwz;

    // Skip redrawing static Passes 1–3B when all beans & sauce are completely asleep AND lighting/preset/neck unchanged!
    const geoKey = physics.isFullySettled
      ? `${config.presetId}:${config.neckRadius.toFixed(4)}:${frame.angle.toFixed(4)}:${Llx.toFixed(3)}:${Lly.toFixed(3)}:${physics.beanCount}`
      : '';
    const skipStaticGeo = geoKey !== '' && geoKey === this.staticGeoKey;

    if (!skipStaticGeo) {
      this.staticGeoKey = geoKey;
      // =========================================================================
      // PASS 1: Viscous Sauce Metaball Thickness & Velocity Accumulation + Blur
      // =========================================================================
    let splatCount = 0;
    const sArr = this.sauceStaging;
    const sCount = physics.sauceCount;
      for (let i = 0; i < sCount; i++) {
        const off = splatCount * 8;
        const sy = physics.sy[i];
        // Sauce v2: lush anisotropic velocity-stretched fluid parcels (0.0 coatFlag = full ribbon stretch!)
        const inStream = Math.abs(sy) < 0.46 ? 1.0 : 0.0;
        sArr[off + 0] = physics.sx[i];
        sArr[off + 1] = sy;
        sArr[off + 2] = physics.svx[i];
        sArr[off + 3] = physics.svy[i];
        sArr[off + 4] = 0.098 + inStream * 0.012;
        sArr[off + 5] = physics.sSeed[i];
        sArr[off + 6] = 0.64 + inStream * 0.18;
        sArr[off + 7] = 0.0;
        splatCount++;
      }

    const bCount = physics.beanCount;
    for (let i = 0; i < bCount; i++) {
      const wet = physics.bWetness[i];
      if (wet < 0.15) continue;
      const vx = physics.bvx[i];
      const vy = physics.bvy[i];
      const seed = physics.bSeed[i];
      // Subtle interstitial crevice bridge driven by true continuous 3D glass-depth
      const depthFrac = physics.bGlassDepth[i];
      // Heavy enough that touching beans' coats merge into continuous interstitial sauce (field > 0.26)
      const w = 0.13 + wet * (0.12 + depthFrac * 0.10);

      for (let c = 0; c < 3; c++) {
        const off = splatCount * 8;
        sArr[off + 0] = c === 0 ? physics.c0x[i] : c === 1 ? physics.c1x[i] : physics.c2x[i];
        sArr[off + 1] = c === 0 ? physics.c0y[i] : c === 1 ? physics.c1y[i] : physics.c2y[i];
        sArr[off + 2] = vx;
        sArr[off + 3] = vy;
        sArr[off + 4] = (c === 0 ? physics.c0r[i] : c === 1 ? physics.c1r[i] : physics.c2r[i]) * (1.24 + depthFrac * 0.24);
        sArr[off + 5] = seed;
        sArr[off + 6] = w;
        sArr[off + 7] = 1.0;
        splatCount++;
      }
    }

    gl.bindFramebuffer(gl.FRAMEBUFFER, this.sauceFboA.fbo);
    gl.viewport(0, 0, this.sauceFboA.width, this.sauceFboA.height);
    gl.disable(gl.DEPTH_TEST);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);

    if (splatCount > 0) {
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE);
      gl.useProgram(this.sauceProg);
      gl.bindVertexArray(this.sauceVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.sauceVbo);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, sArr.subarray(0, splatCount * 8));
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, splatCount);
      gl.disable(gl.BLEND);
    }

    // Separable Gaussian surface-tension smoothing
    gl.useProgram(this.blurProg);
    gl.bindVertexArray(this.emptyVao);
    gl.uniform1i(this.blurUniforms.uSource, 0);

      gl.bindFramebuffer(gl.FRAMEBUFFER, this.sauceFboB.fbo);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.sauceFboA.textures[0]);
      gl.uniform2f(this.blurUniforms.uTexelStep, 1.15 / this.sauceFboA.width, 0.0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      gl.bindFramebuffer(gl.FRAMEBUFFER, this.sauceFboA.fbo);
      gl.bindTexture(gl.TEXTURE_2D, this.sauceFboB.textures[0]);
      gl.uniform2f(this.blurUniforms.uTexelStep, 0.0, 1.15 / this.sauceFboA.height);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

    // =========================================================================
    // PASS 2: Crisp Stretchy Breaking Viscous Sauce Filaments
    // =========================================================================
    let filDrawCount = 0;
    const fArr = this.filamentStaging;
    for (let k = 0; k < MAX_FILAMENTS; k++) {
      if (!physics.filActive[k]) continue;
      const off = filDrawCount * 8;
      fArr[off + 0] = physics.filP0x[k];
      fArr[off + 1] = physics.filP0y[k];
      fArr[off + 2] = physics.filP1x[k];
      fArr[off + 3] = physics.filP1y[k];
      fArr[off + 4] = physics.filMidX[k];
      fArr[off + 5] = physics.filMidY[k];
      fArr[off + 6] = physics.filThick[k];
      fArr[off + 7] = physics.filStretch[k];
      filDrawCount++;
    }

    if (filDrawCount > 0 || !this.filamentClean) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.filamentFbo.fbo);
      gl.viewport(0, 0, this.filamentFbo.width, this.filamentFbo.height);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      this.filamentClean = filDrawCount === 0;

      if (filDrawCount > 0) {
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE);
        gl.useProgram(this.filamentProg);
        gl.uniform1f(this.filamentUniforms.uNeckRadius, config.neckRadius);
        gl.bindVertexArray(this.filamentVao);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.filamentVbo);
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, fArr.subarray(0, filDrawCount * 8));
        gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, filDrawCount);
        gl.disable(gl.BLEND);
      }
    }

    // =========================================================================
    // PASS 3A & 3B: True Continuous 3D Depth Volumetric Beans (Pop-Free Cross-Fade!)
    // - Sorted strictly back-to-front by dynamic 3D bz[i]
    // - optSub = bGlassDepth[i] * bImmersion[i]:
    //     * Airborne beans (immersion ~ 0) stay 100% crisp in beanMrtFbo (ZERO blurry floating red dots!)
    //     * Pooled beans smoothly cross-fade between submergedFbo (optSub > 0.22) & beanMrtFbo (optSub < 0.48)!
    // =========================================================================
    const order = this.beanOrder;
    const keys = this.beanSortKey;
    for (let i = 0; i < bCount; i++) {
      order[i] = i;
      keys[i] = physics.bz[i];
    }
    for (let i = 1; i < bCount; i++) {
      const idx = order[i];
      const key = keys[idx];
      let j = i - 1;
      while (j >= 0 && keys[order[j]] > key) {
        order[j + 1] = order[j];
        j--;
      }
      order[j + 1] = idx;
    }

    const subArr = this.subBeanStaging;
    const frontArr = this.frontBeanStaging;
    let subCount = 0;
    let frontCount = 0;

    for (let k = 0; k < bCount; k++) {
      const i = order[k];
      const a = physics.bAngle[i];
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      const persp = 1.0 + physics.bz[i] * 0.42;
      const hlP = physics.bHL[i] * persp;
      const hwP = physics.bHW[i] * persp;
      const gd = physics.bGlassDepth[i];
      const imm = physics.bImmersion[i];
      const optSub = gd * imm;

      if (optSub > 0.16) {
        const off = subCount * 12;
        subArr[off + 0] = physics.bx[i];
        subArr[off + 1] = physics.by[i];
        subArr[off + 2] = ca;
        subArr[off + 3] = sa;
        subArr[off + 4] = hlP;
        subArr[off + 5] = hwP;
        subArr[off + 6] = gd;
        subArr[off + 7] = physics.bRollPhase[i];
        subArr[off + 8] = physics.bSeed[i];
        subArr[off + 9] = physics.bSquash[i];
        subArr[off + 10] = imm;
        subArr[off + 11] = optSub;
        subCount++;
      }
      if (optSub < 0.36) {
        const off = frontCount * 12;
        frontArr[off + 0] = physics.bx[i];
        frontArr[off + 1] = physics.by[i];
        frontArr[off + 2] = ca;
        frontArr[off + 3] = sa;
        frontArr[off + 4] = hlP;
        frontArr[off + 5] = hwP;
        frontArr[off + 6] = gd;
        frontArr[off + 7] = physics.bRollPhase[i];
        frontArr[off + 8] = physics.bSeed[i];
        frontArr[off + 9] = physics.bSquash[i];
        frontArr[off + 10] = imm;
        frontArr[off + 11] = optSub;
        frontCount++;
      }
    }

    // PASS 3A: Sauce-Gated Submerged Volumetric Strata + Real GPU Gaussian Turbidity Blur!
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.submergedFboA.fbo);
    gl.viewport(0, 0, this.submergedFboA.width, this.submergedFboA.height);
    gl.disable(gl.DEPTH_TEST);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);

    if (subCount > 0) {
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.useProgram(this.submergedProg);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.sauceFboA.textures[0]);
      gl.uniform1i(this.submergedUniforms.uSauceField, 0);
      gl.uniform1f(this.submergedUniforms.uNeckRadius, config.neckRadius);
      gl.uniform3fv(this.submergedUniforms.uBeanBaseColor, preset.beanBaseColor);
      gl.uniform3fv(this.submergedUniforms.uBeanStainColor, preset.beanStainColor);
      gl.uniform3fv(this.submergedUniforms.uSauceColor, preset.sauceColor);
      gl.uniform3fv(this.submergedUniforms.uSauceAbsorption, preset.sauceAbsorption);
      gl.uniform3fv(this.submergedUniforms.uSauceScatterColor, preset.sauceScatterColor);
      gl.uniform3f(this.submergedUniforms.uLightDirLocal, Llx, Lly, Llz);

      gl.bindVertexArray(this.beanVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.beanVbo);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, subArr.subarray(0, subCount * 12));
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, subCount);
      gl.disable(gl.BLEND);

      // Silky 2-pass separable GPU Gaussian turbidity blur (~2.1px mid veil; deep russet softens further in SDF!)
      gl.useProgram(this.blurProg);
      gl.bindVertexArray(this.emptyVao);
      gl.uniform1i(this.blurUniforms.uSource, 0);

      gl.bindFramebuffer(gl.FRAMEBUFFER, this.submergedFboB.fbo);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.submergedFboA.textures[0]);
      gl.uniform2f(this.blurUniforms.uTexelStep, 1.02 / this.submergedFboA.width, 0.0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      gl.bindFramebuffer(gl.FRAMEBUFFER, this.submergedFboA.fbo);
      gl.bindTexture(gl.TEXTURE_2D, this.submergedFboB.textures[0]);
      gl.uniform2f(this.blurUniforms.uTexelStep, 0.0, 1.02 / this.submergedFboA.height);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }

    // PASS 3B: Foreground, Shallow-Veiled & Airborne Crisp Beans into 1.35x Supersampled MRT
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.beanMrtFbo.fbo);
    gl.viewport(0, 0, this.beanMrtFbo.width, this.beanMrtFbo.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);

    if (frontCount > 0) {
      gl.enable(gl.BLEND);
      gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.useProgram(this.beanProg);
      gl.uniform1f(this.beanUniforms.uNeckRadius, config.neckRadius);
      gl.uniform3fv(this.beanUniforms.uBeanBaseColor, preset.beanBaseColor);
      gl.uniform3fv(this.beanUniforms.uBeanStainColor, preset.beanStainColor);
      gl.uniform3fv(this.beanUniforms.uSauceColor, preset.sauceColor);
      gl.uniform1f(this.beanUniforms.uRoastVariation, preset.roastVariation);
      gl.uniform1f(this.beanUniforms.uEncodeUNorm, encodeUNorm);

      gl.bindVertexArray(this.beanVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.beanVbo);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, frontArr.subarray(0, frontCount * 12));
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, frontCount);
      gl.disable(gl.BLEND);
    }
    } // end !skipStaticGeo

    // =========================================================================
    // PASS 4: Dual-Channel Inner-Glass Surface (Sauce Rivulets + Wiped Steam Mist)
    // =========================================================================
    const resRead = this.residueFlip ? this.residueFboB : this.residueFboA;
    const resWrite = this.residueFlip ? this.residueFboA : this.residueFboB;

    if (!config.paused) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, resWrite.fbo);
      gl.viewport(0, 0, resWrite.width, resWrite.height);
      gl.useProgram(this.residueProg);
      gl.bindVertexArray(this.emptyVao);

      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, resRead.textures[0]);
      gl.uniform1i(this.residueUniforms.uPrevResidue, 0);

      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, this.sauceFboA.textures[0]);
      gl.uniform1i(this.residueUniforms.uSauceField, 1);

      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, this.beanMrtFbo.textures[1]);
      gl.uniform1i(this.residueUniforms.uBeanGeom, 2);

      const gMag = 14.5 * config.gravityScale;
      gl.uniform2f(this.residueUniforms.uGravityLocal, -gMag * sinA, -gMag * cosA);
      gl.uniform1f(this.residueUniforms.uDt, Math.min(dt, 0.033));
      gl.uniform1f(this.residueUniforms.uViscosity, rheo.viscosity);
      gl.uniform1f(this.residueUniforms.uWarmth, config.warmth);
      gl.uniform1f(this.residueUniforms.uNeckRadius, config.neckRadius);
      gl.uniform1f(this.residueUniforms.uTime, this.elapsedTime);

      gl.drawArrays(gl.TRIANGLES, 0, 3);
      this.residueFlip = !this.residueFlip;
    }

    const activeResidue = this.residueFlip ? this.residueFboB : this.residueFboA;

    // =========================================================================
    // PASS 5: Interior Lighting, 2-Layer Beer-Lambert & Crisp Sauce Filaments
    // =========================================================================
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.interiorFbo.fbo);
    gl.viewport(0, 0, this.interiorFbo.width, this.interiorFbo.height);
    gl.useProgram(this.interiorProg);
    gl.bindVertexArray(this.emptyVao);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.beanMrtFbo.textures[0]);
    gl.uniform1i(this.interiorUniforms.uBeanColor, 0);

    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.beanMrtFbo.textures[1]);
    gl.uniform1i(this.interiorUniforms.uBeanGeom, 1);

    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, this.beanMrtFbo.textures[2]);
    gl.uniform1i(this.interiorUniforms.uBeanDetail, 2);

    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_2D, this.submergedFboA.textures[0]);
    gl.uniform1i(this.interiorUniforms.uSubmergedTex, 3);

    gl.activeTexture(gl.TEXTURE4);
    gl.bindTexture(gl.TEXTURE_2D, this.sauceFboA.textures[0]);
    gl.uniform1i(this.interiorUniforms.uSauceField, 4);

    gl.activeTexture(gl.TEXTURE5);
    gl.bindTexture(gl.TEXTURE_2D, activeResidue.textures[0]);
    gl.uniform1i(this.interiorUniforms.uResidue, 5);

    gl.activeTexture(gl.TEXTURE6);
    gl.bindTexture(gl.TEXTURE_2D, this.filamentFbo.textures[0]);
    gl.uniform1i(this.interiorUniforms.uFilamentTex, 6);

    const backlight = config.backdrop === 'lightbox' ? 1.0 : config.backdrop === 'studio' ? 0.25 : 0.12;
    gl.uniform2f(this.interiorUniforms.uTexelSize, 1.0 / this.interiorFbo.width, 1.0 / this.interiorFbo.height);
    gl.uniform1f(this.interiorUniforms.uNeckRadius, config.neckRadius);
    gl.uniform1f(this.interiorUniforms.uTime, this.elapsedTime);
    gl.uniform1f(this.interiorUniforms.uWarmth, config.warmth);
    gl.uniform3f(this.interiorUniforms.uLightDirLocal, Llx, Lly, Llz);
    gl.uniform2f(this.interiorUniforms.uWorldUpLocal, sinA, cosA);
    gl.uniform1f(this.interiorUniforms.uBacklight, backlight);
    gl.uniform1f(this.interiorUniforms.uEncodeUNorm, encodeUNorm);
    gl.uniform3fv(this.interiorUniforms.uSauceColor, preset.sauceColor);
    gl.uniform3fv(this.interiorUniforms.uSauceAbsorption, preset.sauceAbsorption);
    gl.uniform3fv(this.interiorUniforms.uSauceScatterColor, preset.sauceScatterColor);
    gl.uniform1f(this.interiorUniforms.uSpiceIntensity, preset.spiceIntensity);
    gl.uniform1f(this.interiorUniforms.uGlossiness, preset.glossiness);

    gl.drawArrays(gl.TRIANGLES, 0, 3);

    // =========================================================================
    // PASS 6: Final Full-Screen Studio, Blown Borosilicate Glass, Caustics & ACES
    // =========================================================================
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.canvasWidth, this.canvasHeight);
    gl.useProgram(this.studioProg);
    gl.bindVertexArray(this.emptyVao);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.interiorFbo.textures[0]);
    gl.uniform1i(this.studioUniforms.uInteriorTex, 0);
    gl.uniform2f(this.studioUniforms.uInteriorTexel, 1.0 / this.interiorFbo.width, 1.0 / this.interiorFbo.height);

    const backdropIdx = config.backdrop === 'studio' ? 0 : config.backdrop === 'dark' ? 1 : 2;
    const vesselIdx =
      config.vesselStyle === 'beanmorphic' ? 0 : config.vesselStyle === 'monolith' ? 1 : 2;
    const toolIdx =
      config.tool === 'grab' ? 0 : config.tool === 'poke' ? 1 : config.tool === 'drop-bean' ? 2 : 3;
    const bottomFill = physics.beanCount > 0 ? physics.bottomBeans / physics.beanCount : 0;

    gl.uniform2f(this.studioUniforms.uResolution, this.canvasWidth, this.canvasHeight);
    gl.uniform1f(this.studioUniforms.uTime, this.elapsedTime);
    gl.uniform1f(this.studioUniforms.uAngle, frame.angle);
    gl.uniform2f(this.studioUniforms.uOffset, frame.offsetX, frame.offsetY);
    gl.uniform1f(this.studioUniforms.uWorldScale, this.worldScale);
    gl.uniform1f(this.studioUniforms.uNeckRadius, config.neckRadius);
    gl.uniform3f(this.studioUniforms.uLightDirWorld, Lwx, Lwy, Lwz);
    gl.uniform1i(this.studioUniforms.uBackdropMode, backdropIdx);
    gl.uniform1i(this.studioUniforms.uVesselStyle, vesselIdx);
    gl.uniform1f(this.studioUniforms.uGlassOpacity, config.glassOpacity);
    gl.uniform1f(this.studioUniforms.uWarmth, config.warmth);
    gl.uniform3fv(this.studioUniforms.uSauceColor, preset.sauceColor);
    gl.uniform3fv(this.studioUniforms.uSauceScatterColor, preset.sauceScatterColor);
    gl.uniform1f(this.studioUniforms.uBottomFill, bottomFill);
    gl.uniform2f(this.studioUniforms.uPointerLocal, pointer.localX, pointer.localY);
    gl.uniform1f(this.studioUniforms.uPointerRadius, pointer.radius);
    gl.uniform1f(this.studioUniforms.uPointerActive, pointer.active ? 1.0 : 0.0);
    gl.uniform1i(this.studioUniforms.uToolMode, toolIdx);
    gl.uniform2f(this.studioUniforms.uTapLocal, tapVisual.localX, tapVisual.localY);
    gl.uniform1f(this.studioUniforms.uTapAge, tapVisual.age);

    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  dispose(): void {
    const gl = this.gl;
    deleteRenderTarget(gl, this.sauceFboA);
    deleteRenderTarget(gl, this.sauceFboB);
    deleteRenderTarget(gl, this.filamentFbo);
    deleteRenderTarget(gl, this.residueFboA);
    deleteRenderTarget(gl, this.residueFboB);
    deleteRenderTarget(gl, this.submergedFboA);
    deleteRenderTarget(gl, this.submergedFboB);
    deleteRenderTarget(gl, this.beanMrtFbo);
    deleteRenderTarget(gl, this.interiorFbo);
    gl.deleteProgram(this.sauceProg);
    gl.deleteProgram(this.blurProg);
    gl.deleteProgram(this.filamentProg);
    gl.deleteProgram(this.submergedProg);
    gl.deleteProgram(this.beanProg);
    gl.deleteProgram(this.residueProg);
    gl.deleteProgram(this.interiorProg);
    gl.deleteProgram(this.studioProg);
    gl.deleteBuffer(this.sauceVbo);
    gl.deleteBuffer(this.filamentVbo);
    gl.deleteBuffer(this.beanVbo);
    gl.deleteVertexArray(this.sauceVao);
    gl.deleteVertexArray(this.filamentVao);
    gl.deleteVertexArray(this.beanVao);
    gl.deleteVertexArray(this.emptyVao);
  }
}
