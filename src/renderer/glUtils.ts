/**
 * WebGL2 utility helpers: shader compilation with common header injection,
 * MRT framebuffer creation with graceful RGBA16F -> RGBA8 fallback.
 */

export interface RenderTarget {
  fbo: WebGLFramebuffer;
  textures: WebGLTexture[];
  depthRb: WebGLRenderbuffer | null;
  width: number;
  height: number;
}

const SHADER_HEADER = `#version 300 es
precision highp float;
precision highp int;
`;

export function compileShader(
  gl: WebGL2RenderingContext,
  type: number,
  source: string,
  label: string
): WebGLShader {
  const shader = gl.createShader(type);
  if (!shader) throw new Error(`Failed to create shader: ${label}`);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(shader) ?? 'Unknown compile error';
    const numbered = source
      .split('\n')
      .map((line, i) => `${String(i + 1).padStart(4, ' ')}: ${line}`)
      .join('\n');
    gl.deleteShader(shader);
    throw new Error(`Shader compile error (${label}):\n${log}\n\n${numbered}`);
  }
  return shader;
}

export function createProgram(
  gl: WebGL2RenderingContext,
  commonGlsl: string,
  vertBody: string,
  fragBody: string,
  label: string
): WebGLProgram {
  const vertSrc = `${SHADER_HEADER}\n${commonGlsl}\n${vertBody}`;
  const fragSrc = `${SHADER_HEADER}\n${commonGlsl}\n${fragBody}`;
  const vs = compileShader(gl, gl.VERTEX_SHADER, vertSrc, `${label}.vert`);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fragSrc, `${label}.frag`);

  const program = gl.createProgram();
  if (!program) throw new Error(`Failed to create program: ${label}`);
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);

  gl.deleteShader(vs);
  gl.deleteShader(fs);

  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(program) ?? 'Unknown link error';
    gl.deleteProgram(program);
    throw new Error(`Program link error (${label}):\n${log}`);
  }
  return program;
}

export function createRenderTarget(
  gl: WebGL2RenderingContext,
  width: number,
  height: number,
  attachmentCount: number,
  useFloat16: boolean,
  withDepth: boolean
): RenderTarget {
  const fbo = gl.createFramebuffer();
  if (!fbo) throw new Error('Failed to create framebuffer');
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);

  const internalFormat = useFloat16 ? gl.RGBA16F : gl.RGBA8;
  const type = useFloat16 ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE;
  const textures: WebGLTexture[] = [];
  const drawBuffers: number[] = [];

  for (let i = 0; i < attachmentCount; i++) {
    const tex = gl.createTexture();
    if (!tex) throw new Error('Failed to create FBO texture');
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, internalFormat, width, height, 0, gl.RGBA, type, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, tex, 0);
    textures.push(tex);
    drawBuffers.push(gl.COLOR_ATTACHMENT0 + i);
  }

  gl.drawBuffers(drawBuffers);

  let depthRb: WebGLRenderbuffer | null = null;
  if (withDepth) {
    depthRb = gl.createRenderbuffer();
    if (!depthRb) throw new Error('Failed to create depth renderbuffer');
    gl.bindRenderbuffer(gl.RENDERBUFFER, depthRb);
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, width, height);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depthRb);
  }

  const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.bindTexture(gl.TEXTURE_2D, null);
  gl.bindRenderbuffer(gl.RENDERBUFFER, null);

  if (status !== gl.FRAMEBUFFER_COMPLETE) {
    throw new Error(`Incomplete framebuffer (status=0x${status.toString(16)}, float16=${useFloat16})`);
  }

  return { fbo, textures, depthRb, width, height };
}

export function deleteRenderTarget(gl: WebGL2RenderingContext, rt: RenderTarget | null): void {
  if (!rt) return;
  for (const tex of rt.textures) gl.deleteTexture(tex);
  if (rt.depthRb) gl.deleteRenderbuffer(rt.depthRb);
  gl.deleteFramebuffer(rt.fbo);
}

export function getUniformLocations<T extends readonly string[]>(
  gl: WebGL2RenderingContext,
  program: WebGLProgram,
  names: T
): Record<T[number], WebGLUniformLocation | null> {
  const out = {} as Record<T[number], WebGLUniformLocation | null>;
  for (const name of names) {
    out[name as T[number]] = gl.getUniformLocation(program, name);
  }
  return out;
}
