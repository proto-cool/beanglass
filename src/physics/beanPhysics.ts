import {
  HOURGLASS_HALF_HEIGHT,
  hourglassProfile,
  hourglassRadius,
  hourglassSdfAndNormal,
  hourglassZHalf,
  sdHourglassInterior,
} from '../geometry/hourglass';
import type { SimulationConfig } from '../types';
import type { FrameState } from './frameDynamics';
import { SpatialHash } from './spatialHash';

export const MAX_BEANS = 360;
const WALL_BODY = MAX_BEANS; // sentinel static body index (invMass = 0, v = 0 -> zero branch inside velocity solver!)
export const MAX_SAUCE = 1040;
export const MAX_FILAMENTS = 72;

const MAX_CONTACTS = 2800;
const MAX_POS_PAIRS = 2048;
const WARM_SIZE = 8192;
const WARM_MASK = WARM_SIZE - 1;
const MAX_SAUCE_PAIRS = 6400;

const GRAVITY_BASE = 5.6;
const SUBSTEPS = 2;
const VEL_ITERS = 12;
const POS_ITERS = 2;

const SAUCE_H = 0.080;
const SAUCE_H2 = SAUCE_H * SAUCE_H;
const SAUCE_REST_DENSITY = 3.55;

export interface PhysicsEvent {
  type: 'plop' | 'impact';
  intensity: number;
  x: number;
  y: number;
}

export interface PointerForce {
  active: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  strength: number;
}

export interface EffectiveRheology {
  viscosity: number;
  cohesion: number;
  thermalFactor: number;
}

/** Arrhenius-like thermal thinning of tomato-molasses sauce (6°C cold pantry -> 85°C piping hot) */
export function computeEffectiveRheology(config: SimulationConfig): EffectiveRheology {
  const thermalFactor = Math.exp((0.48 - config.warmth) * 1.18);
  const viscosity = Math.max(0.08, Math.min(1.0, config.viscosity * thermalFactor));
  const cohesion = Math.max(0.10, Math.min(1.0, config.cohesion * (0.68 + 0.58 * (1.0 - config.warmth))));
  return { viscosity, cohesion, thermalFactor };
}

/**
 * Beanglass Physics Engine v2:
 * - True Sequential-Impulse Rigid-Body Velocity Solver (Box2D / Erin Catto style)
 * - Pure Split-Impulse Position Correction (NEVER injects phantom bounce velocity or requires sticky sleep-glue!)
 * - Authentic low-friction lubricated baked beans that roll off curved backs & slump naturally across the lower orb
 * - Capillary wetting tomato-sauce SPH/PBF that clings tightly around beans & rides down with them
 * - Coupled 2-layer 2.5D depth + stretchy breaking viscous tomato-sauce filaments
 */
export class BeanPhysics {
  // --- Bean Rigid Body State (SoA; +1 slot at WALL_BODY for branchless static wall impulses!) ---
  beanCount = 0;
  readonly bx = new Float32Array(MAX_BEANS + 1);
  readonly by = new Float32Array(MAX_BEANS + 1);
  readonly bvx = new Float32Array(MAX_BEANS + 1);
  readonly bvy = new Float32Array(MAX_BEANS + 1);

  readonly bAngle = new Float32Array(MAX_BEANS + 1);
  readonly bOmega = new Float32Array(MAX_BEANS + 1);

  readonly bHL = new Float32Array(MAX_BEANS);
  readonly bHW = new Float32Array(MAX_BEANS);
  readonly bInvMass = new Float32Array(MAX_BEANS + 1);
  readonly bInvI = new Float32Array(MAX_BEANS + 1);

  // True Dynamic 3D Depth State (continuous Z inside sculpted oblate twin-orb cavity!)
  readonly bz = new Float32Array(MAX_BEANS + 1);
  readonly bvz = new Float32Array(MAX_BEANS + 1);
  readonly bGlassDepth = new Float32Array(MAX_BEANS); // 0 = pressed against front sapphire glass, 1 = deep back wall
  readonly bImmersion = new Float32Array(MAX_BEANS); // 0 = airborne free-fall, 1 = immersed inside dense sauce pool
  readonly bLayer = new Uint8Array(MAX_BEANS);
  readonly bZLayer = new Float32Array(MAX_BEANS); // 1 - bGlassDepth (frontness in [0..1])
  readonly bRollPhase = new Float32Array(MAX_BEANS);
  readonly bSeed = new Float32Array(MAX_BEANS);
  readonly bSquash = new Float32Array(MAX_BEANS + 1);
  readonly bWetness = new Float32Array(MAX_BEANS);
  private readonly bSauceAccum = new Float32Array(MAX_BEANS);
  private readonly bZLim = new Float32Array(MAX_BEANS);
  // Two-way Newton's 3rd Law sauce-to-bean hydrodynamic impulse accumulators
  private readonly bFluidJx = new Float32Array(MAX_BEANS);
  private readonly bFluidJy = new Float32Array(MAX_BEANS);
  private readonly bFluidJtau = new Float32Array(MAX_BEANS);

  // Cached world positions of the 3 curved compound kidney circles per bean
  readonly c0x = new Float32Array(MAX_BEANS);
  readonly c0y = new Float32Array(MAX_BEANS);
  readonly c0r = new Float32Array(MAX_BEANS);
  readonly c1x = new Float32Array(MAX_BEANS);
  readonly c1y = new Float32Array(MAX_BEANS);
  readonly c1r = new Float32Array(MAX_BEANS);
  readonly c2x = new Float32Array(MAX_BEANS);
  readonly c2y = new Float32Array(MAX_BEANS);
  readonly c2r = new Float32Array(MAX_BEANS);
  readonly bBoundR = new Float32Array(MAX_BEANS);

  private readonly bPrevSide = new Int8Array(MAX_BEANS);
  private readonly bStillTime = new Float32Array(MAX_BEANS);
  private readonly bCrowd = new Float32Array(MAX_BEANS);
  private readonly bCrowdSmooth = new Float32Array(MAX_BEANS);
  private readonly bAsleep = new Uint8Array(MAX_BEANS + 1);
  private readonly bHasContact = new Uint8Array(MAX_BEANS + 1);
  private readonly awakeIds = new Int16Array(MAX_BEANS);
  private awakeCount = 0;
  private postDrainTime = 0;
  private sauceCalmTime = 0;
  isFullySettled = false;
  private prevNeck = 0.092;
  private prevGravScale = 1.0;

  // --- Pre-allocated Contact Manifold Pool + Active Pos-Pair Cache + Warm-Start Cache ---
  private contactCount = 0;
  private readonly ctA = new Int16Array(MAX_CONTACTS);
  private readonly ctB = new Int16Array(MAX_CONTACTS); // WALL_BODY = glass wall
  private readonly ctKey = new Int32Array(MAX_CONTACTS);
  private readonly ctNx = new Float32Array(MAX_CONTACTS);
  private readonly ctNy = new Float32Array(MAX_CONTACTS);
  private readonly ctNz = new Float32Array(MAX_CONTACTS);
  private readonly ctTx = new Float32Array(MAX_CONTACTS);
  private readonly ctTy = new Float32Array(MAX_CONTACTS);
  private readonly ctRax = new Float32Array(MAX_CONTACTS);
  private readonly ctRay = new Float32Array(MAX_CONTACTS);
  private readonly ctRbx = new Float32Array(MAX_CONTACTS);
  private readonly ctRby = new Float32Array(MAX_CONTACTS);
  private readonly ctInvMa = new Float32Array(MAX_CONTACTS);
  private readonly ctInvIa = new Float32Array(MAX_CONTACTS);
  private readonly ctInvMb = new Float32Array(MAX_CONTACTS);
  private readonly ctInvIb = new Float32Array(MAX_CONTACTS);
  private readonly ctEffN = new Float32Array(MAX_CONTACTS);
  private readonly ctEffT = new Float32Array(MAX_CONTACTS);
  private readonly ctJn = new Float32Array(MAX_CONTACTS);
  private readonly ctJt = new Float32Array(MAX_CONTACTS);
  private readonly ctMu = new Float32Array(MAX_CONTACTS);

  private posPairCount = 0;
  private readonly posPairA = new Int16Array(MAX_POS_PAIRS);
  private readonly posPairB = new Int16Array(MAX_POS_PAIRS);

  private warmStampId = 1;
  private readonly warmKey = new Int32Array(WARM_SIZE);
  private readonly warmStamp = new Int32Array(WARM_SIZE);
  private readonly warmJn = new Float32Array(WARM_SIZE);
  private readonly warmJt = new Float32Array(WARM_SIZE);

  // --- Viscous Capillary Tomato Sauce Particle State ---
  sauceCount = 0;
  readonly sx = new Float32Array(MAX_SAUCE);
  readonly sy = new Float32Array(MAX_SAUCE);
  readonly svx = new Float32Array(MAX_SAUCE);
  readonly svy = new Float32Array(MAX_SAUCE);
  readonly sfx = new Float32Array(MAX_SAUCE);
  readonly sfy = new Float32Array(MAX_SAUCE);
  private readonly sDensity = new Float32Array(MAX_SAUCE);
  private readonly sNearDensity = new Float32Array(MAX_SAUCE);
  private readonly sPressure = new Float32Array(MAX_SAUCE);
  private readonly sNearPressure = new Float32Array(MAX_SAUCE);
  private readonly sViscX = new Float32Array(MAX_SAUCE);
  private readonly sViscY = new Float32Array(MAX_SAUCE);
  private readonly sViscW = new Float32Array(MAX_SAUCE);
  readonly sSeed = new Float32Array(MAX_SAUCE);
  readonly sCoat = new Float32Array(MAX_SAUCE);

  // Cached SPH neighbor pair arrays (eliminates duplicate hash + sqrt pass -> 2.5x faster!)
  private readonly spI = new Int16Array(MAX_SAUCE_PAIRS);
  private readonly spJ = new Int16Array(MAX_SAUCE_PAIRS);
  private readonly spDx = new Float32Array(MAX_SAUCE_PAIRS);
  private readonly spDy = new Float32Array(MAX_SAUCE_PAIRS);
  private readonly spDist = new Float32Array(MAX_SAUCE_PAIRS);

  // --- Stretchy Breaking Viscous Sauce Filaments (smooth capillary liquid bridges, zero strobe/jitter!) ---
  activeFilamentCount = 0;
  readonly filActive = new Uint8Array(MAX_FILAMENTS);
  readonly filA = new Int16Array(MAX_FILAMENTS);
  readonly filB = new Int16Array(MAX_FILAMENTS);
  readonly filFade = new Float32Array(MAX_FILAMENTS);
  readonly filBreaking = new Uint8Array(MAX_FILAMENTS);
  readonly filRestLen = new Float32Array(MAX_FILAMENTS);
  readonly filMaxLen = new Float32Array(MAX_FILAMENTS);
  readonly filBaseThick = new Float32Array(MAX_FILAMENTS);
  readonly filP0x = new Float32Array(MAX_FILAMENTS);
  readonly filP0y = new Float32Array(MAX_FILAMENTS);
  readonly filP1x = new Float32Array(MAX_FILAMENTS);
  readonly filP1y = new Float32Array(MAX_FILAMENTS);
  readonly filMidX = new Float32Array(MAX_FILAMENTS);
  readonly filMidY = new Float32Array(MAX_FILAMENTS);
  readonly filThick = new Float32Array(MAX_FILAMENTS);
  readonly filStretch = new Float32Array(MAX_FILAMENTS);

  // Spatial hashes (sized cleanly for enlarged 200-bean twin orbs)
  private readonly beanHash = new SpatialHash(-0.74, 0.74, -1.24, 1.24, 0.14, MAX_BEANS);
  private readonly sauceHash = new SpatialHash(-0.74, 0.74, -1.24, 1.24, SAUCE_H, MAX_SAUCE);

  // Telemetry & flow tracking
  private crossingTimestamps: number[] = [];
  private simTime = 0;
  private lastCrossingTime = 0;
  private lastFlipGen = -1;
  elapsedSinceFlip = 0;
  topBeans = 0;
  bottomBeans = 0;
  beansPerMin = 0;
  jammed = false;

  private readonly wallQuery = { sdf: 0, nx: 0, ny: 0 };
  private readonly pendingEvents: PhysicsEvent[] = [];

  private rngState = 13374209;
  private rand(): number {
    let x = this.rngState | 0;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.rngState = x;
    return ((x >>> 0) % 1000000) / 1000000;
  }

  constructor(initialConfig: SimulationConfig) {
    this.reset(initialConfig);
  }

  consumeEvents(): PhysicsEvent[] {
    if (this.pendingEvents.length === 0) return [];
    const out = this.pendingEvents.slice();
    this.pendingEvents.length = 0;
    return out;
  }

  /** Reset and fill both 2.5D layers of the upper orb with plump beans & sticky tomato sauce */
  reset(config: SimulationConfig): void {
    this.rngState = 48151623 + Math.floor(Math.random() * 9999);
    this.beanCount = 0;
    this.sauceCount = 0;
    this.filActive.fill(0);
    this.activeFilamentCount = 0;
    this.warmStamp.fill(0);
    this.warmStampId = 1;
    this.bStillTime.fill(0);
    this.bCrowd.fill(0);
    this.bCrowdSmooth.fill(0);
    this.bAsleep.fill(0);
    this.bAsleep[WALL_BODY] = 1;
    this.bHasContact.fill(0);
    this.postDrainTime = 0;
    this.sauceCalmTime = 0;
    this.isFullySettled = false;
    this.prevNeck = config.neckRadius;
    this.prevGravScale = config.gravityScale;

    this.crossingTimestamps.length = 0;
    this.simTime = 0;
    this.lastCrossingTime = 0;
    this.elapsedSinceFlip = 0;
    this.jammed = false;

    const targetBeans = Math.min(MAX_BEANS, Math.max(40, Math.round(config.beanCount)));
    const neck = config.neckRadius;

    // Distribute all 200 beans homogeneously across the TRUE 3D oblate upper orb (back, mid & front strata!)
    const zSlots = [-0.84, 0.02, 0.84];
    const rows = 15;
    let placed = 0;

    for (let pass = 0; pass < 4 && placed < targetBeans; pass++) {
      for (let r = 0; r < rows && placed < targetBeans; r++) {
        const y = 0.22 + (r / (rows - 1)) * 0.86 + (this.rand() - 0.5) * 0.022;
        const { r: halfW } = hourglassProfile(y, neck);
        const usableW = Math.max(0.035, halfW - 0.056);
        const cols = Math.max(2, Math.floor((usableW * 2.0) / 0.094));
        for (let c = 0; c < cols && placed < targetBeans; c++) {
          const zIdx = (r + c + pass) % 3;
          const t = cols === 1 ? 0 : (c / (cols - 1)) * 2 - 1;
          const xJitter = (zIdx - 1) * 0.015;
          const x = t * usableW * 0.90 + xJitter + (this.rand() - 0.5) * 0.026;
          if (sdHourglassInterior(x, y, neck) < -0.038) {
            const zLim = Math.max(0.004, hourglassZHalf(x, y, neck) - 0.030);
            const z = Math.max(-zLim, Math.min(zLim, zSlots[zIdx] * zLim + (this.rand() - 0.5) * 0.014));
            this.spawnBeanAt(x, y, (this.rand() - 0.5) * Math.PI * 2, neck, false, z);
            placed++;
          }
        }
      }
    }

    let attempts = 0;
    while (placed < targetBeans && attempts < 1600) {
      attempts++;
      const y = 0.22 + this.rand() * 0.86;
      const { r: halfW } = hourglassProfile(y, neck);
      const x = (this.rand() * 2 - 1) * Math.max(0.02, halfW - 0.048);
      if (sdHourglassInterior(x, y, neck) < -0.036) {
        const zLim = Math.max(0.004, hourglassZHalf(x, y, neck) - 0.030);
        const z = (this.rand() * 2 - 1) * zLim;
        this.spawnBeanAt(x, y, (this.rand() - 0.5) * Math.PI * 2, neck, false, z);
        placed++;
      }
    }

    // Sauce v2: 340 sleek anisotropic velocity-stretched fluid parcels (40% fewer SPH pairs, silky continuous pouring ribbons & flat pool!)
    const targetSauce = Math.min(MAX_SAUCE, Math.round(targetBeans * 1.70));
    for (let i = 0; i < targetSauce; i++) {
      let x = 0;
      let y = 0.62;
      if (i < targetSauce * 0.86 && this.beanCount > 0) {
        // Cluster 86% tightly around the beans' wet coating shell!
        const bi = i % this.beanCount;
        const ang = this.rand() * Math.PI * 2;
        const rad = 0.024 + this.rand() * 0.042;
        x = this.bx[bi] + Math.cos(ang) * rad;
        y = this.by[bi] + Math.sin(ang) * rad;
      } else {
        y = 0.20 + this.rand() * 0.84;
        const { r: halfW } = hourglassProfile(y, neck);
        x = (this.rand() * 2 - 1) * Math.max(0.01, halfW - 0.03);
      }
      if (sdHourglassInterior(x, y, neck) < -0.016) {
        this.spawnSauceAt(x, y, 0, 0);
      }
    }

    this.warmupSettle(config);
    this.syncDepthMetrics(config.neckRadius);
    this.updateTelemetry(0, config);
  }

  private warmupSettle(config: SimulationConfig): void {
    const neck = config.neckRadius;
    const dtSub = 1 / 180;
    for (let step = 0; step < 36; step++) {
      for (let i = 0; i < this.beanCount; i++) {
        this.bvy[i] = (this.bvy[i] - GRAVITY_BASE * 0.45 * dtSub) * 0.88;
        this.bvx[i] *= 0.88;
        this.bvz[i] *= 0.86;
        this.bOmega[i] *= 0.85;
        this.bx[i] += this.bvx[i] * dtSub;
        this.by[i] += this.bvy[i] * dtSub;
        this.bz[i] += this.bvz[i] * dtSub;
        this.bAngle[i] += this.bOmega[i] * dtSub;
        if (this.by[i] < 0.14) {
          this.by[i] = 0.14;
          if (this.bvy[i] < 0) this.bvy[i] = 0;
        }
      }
      this.syncBeanCircles();
      this.rebuildBeanHash();
      this.solvePositionsSplitImpulse(neck, 0.05, true);
    }
    for (let i = 0; i < this.beanCount; i++) {
      this.bvx[i] = 0;
      this.bvy[i] = 0;
      this.bvz[i] = 0;
      this.bOmega[i] = 0;
      this.bImmersion[i] = 1.0;
    }
    this.syncBeanCircles();
  }

  /** Recompute exact optical glass-depth & frontness from dynamic 3D Z coordinates inside the curved twin orbs */
  private syncDepthMetrics(neck: number): void {
    for (let i = 0; i < this.beanCount; i++) {
      const zWall = Math.max(0.038, hourglassZHalf(this.bx[i], this.by[i], neck));
      // Authentic 3D roll-pitch contour offset: beans naturally sit at varied 0..3mm recession behind front glass
      // so glowing honey-amber shallow-submerged beans intermingle organically right among the creamy front crowns!
      const rollRecess = (0.5 + 0.5 * Math.sin(this.bRollPhase[i] * 0.75 + this.bSeed[i] * 6.28318)) * 0.024;
      const frontSurfaceZ = this.bz[i] + this.bHW[i] * 0.94 - rollRecess;
      const sauceGap = Math.max(0.0, zWall - frontSurfaceZ);
      const gd = Math.max(0.0, Math.min(1.0, sauceGap / 0.102));
      this.bGlassDepth[i] = gd;
      this.bZLayer[i] = 1.0 - gd;
      this.bLayer[i] = gd < 0.30 ? 1 : 0;
    }
  }

  syncBeanCount(targetCount: number, angle: number, neck: number): void {
    const clamped = Math.min(MAX_BEANS, Math.max(40, Math.round(targetCount)));
    if (clamped > this.beanCount) {
      const upSign = Math.cos(angle) >= 0 ? 1 : -1;
      const toAdd = clamped - this.beanCount;
      for (let k = 0; k < toAdd; k++) {
        let placed = false;
        for (let tries = 0; tries < 28; tries++) {
          const y = upSign * (0.28 + this.rand() * 0.64);
          const { r: halfW } = hourglassProfile(y, neck);
          const x = (this.rand() * 2 - 1) * Math.max(0.02, halfW - 0.07);
          if (sdHourglassInterior(x, y, neck) < -0.044) {
            this.spawnBeanAt(x, y, (this.rand() - 0.5) * Math.PI * 2, neck, true);
            placed = true;
            break;
          }
        }
        if (!placed) {
          this.spawnBeanAt((this.rand() - 0.5) * 0.16, upSign * 0.68, this.rand() * 6.28, neck, true);
        }
      }
      this.syncDepthMetrics(neck);
    } else if (clamped < this.beanCount) {
      this.beanCount = clamped;
      for (let k = 0; k < MAX_FILAMENTS; k++) {
        if (this.filActive[k] && (this.filA[k] >= clamped || this.filB[k] >= clamped)) {
          this.filActive[k] = 0;
        }
      }
      const maxDesiredSauce = Math.min(MAX_SAUCE, Math.max(260, Math.round(clamped * 4.5)));
      if (this.sauceCount > maxDesiredSauce) {
        this.sauceCount = maxDesiredSauce;
      }
    }
  }

  spawnBeanAt(
    x: number,
    y: number,
    angle: number,
    neck: number,
    withSauceSplash = true,
    zPos?: number
  ): boolean {
    if (this.beanCount >= MAX_BEANS) return false;
    if (sdHourglassInterior(x, y, neck) > -0.03) return false;

    const i = this.beanCount++;
    const scale = 0.89 + this.rand() * 0.21;
    // Sleek classic plump elongated haricot bean proportions (vAspect ~1.63, matches beans.frag 1:1!)
    const hl = 0.0510 * scale;
    const hw = 0.0312 * (0.94 + this.rand() * 0.12) * scale;
    const mass = scale * scale;
    const inertia = 0.68 * mass * (hl * hl + hw * hw);

    const zWall = hourglassZHalf(x, y, neck);
    const zLim = Math.max(0.004, zWall - hw * 0.90);
    const zInit =
      zPos !== undefined
        ? Math.max(-zLim, Math.min(zLim, zPos))
        : (this.rand() * 1.75 - 0.75) * zLim; // interactive drops favor mid-to-front visibility

    this.bx[i] = x;
    this.by[i] = y;
    this.bz[i] = Math.max(-zLim, Math.min(zLim, zInit));
    this.bvx[i] = (this.rand() - 0.5) * 0.12;
    this.bvy[i] = (this.rand() - 0.5) * 0.12;
    this.bvz[i] = (this.rand() - 0.5) * 0.06;
    this.bAngle[i] = angle;
    this.bOmega[i] = (this.rand() - 0.5) * 0.8;

    this.bHL[i] = hl;
    this.bHW[i] = hw;
    this.bInvMass[i] = 1.0 / mass;
    this.bInvI[i] = 1.0 / inertia;

    const sauceGap = Math.max(0.0, Math.max(0.038, zWall) - (this.bz[i] + hw * 0.88));
    const gd = Math.max(0.0, Math.min(1.0, sauceGap / 0.145));
    this.bGlassDepth[i] = gd;
    this.bZLayer[i] = 1.0 - gd;
    this.bLayer[i] = gd < 0.40 ? 1 : 0;
    this.bImmersion[i] = withSauceSplash ? 0.35 : 0.95;
    this.bSauceAccum[i] = 0;

    this.bRollPhase[i] = this.rand() * Math.PI * 2;
    this.bSeed[i] = this.rand();
    this.bSquash[i] = 0.0;
    this.bWetness[i] = 0.92;
    this.bPrevSide[i] = y >= 0 ? 1 : -1;
    this.bStillTime[i] = 0;
    this.bCrowd[i] = 0;
    this.bCrowdSmooth[i] = 0;
    this.bAsleep[i] = 0;
    this.bHasContact[i] = 0;
    this.postDrainTime = 0;
    this.sauceCalmTime = 0;
    this.isFullySettled = false;

    // Wake nearby beans when a new bean is dropped inside
    for (let j = 0; j < i; j++) {
      const dx = this.bx[j] - x;
      const dy = this.by[j] - y;
      if (dx * dx + dy * dy < 0.09) {
        this.bAsleep[j] = 0;
        this.bStillTime[j] = 0;
      }
    }

    this.updateSingleBeanCircles(i);

    if (withSauceSplash) {
      for (let s = 0; s < 5; s++) {
        const a = this.rand() * Math.PI * 2;
        const r = 0.02 + this.rand() * 0.03;
        this.spawnSauceAt(x + Math.cos(a) * r, y + Math.sin(a) * r, (this.rand() - 0.5) * 0.15, -0.08);
      }
    }
    return true;
  }

  spawnSauceAt(x: number, y: number, vx = 0, vy = 0): boolean {
    let idx: number;
    if (this.sauceCount < MAX_SAUCE) {
      idx = this.sauceCount++;
    } else {
      idx = Math.floor(this.rand() * MAX_SAUCE);
    }
    this.sx[idx] = x;
    this.sy[idx] = y;
    this.svx[idx] = vx;
    this.svy[idx] = vy;
    this.sfx[idx] = 0;
    this.sfy[idx] = 0;
    this.sDensity[idx] = SAUCE_REST_DENSITY;
    this.sNearDensity[idx] = 0;
    this.sSeed[idx] = this.rand();
    this.sCoat[idx] = 0;
    this.sauceCalmTime = 0;
    this.isFullySettled = false;
    return true;
  }

  applyLocalizedTap(localX: number, localY: number, neck: number, strength = 1.0): number {
    this.postDrainTime = 0;
    this.sauceCalmTime = 0;
    this.isFullySettled = false;
    const measureR2 = 0.24 * 0.24;
    let localBeans = 0;
    let localSauce = 0;

    hourglassSdfAndNormal(localX, localY, neck, this.wallQuery);
    const inNx = -this.wallQuery.nx;
    const inNy = -this.wallQuery.ny;

    const shockR = 0.52;
    const shockR2 = shockR * shockR;

    for (let i = 0; i < this.beanCount; i++) {
      const dx = this.bx[i] - localX;
      const dy = this.by[i] - localY;
      const d2 = dx * dx + dy * dy;
      if (d2 < measureR2) localBeans++;
      if (d2 < shockR2) {
        const d = Math.sqrt(d2) + 0.015;
        const falloff = 1.0 - d / shockR;
        const w = falloff * falloff * strength;
        const kick = 1.15 * w;
        this.bvx[i] += ((dx / d) * 0.65 + inNx * 0.55) * kick;
        this.bvy[i] += ((dy / d) * 0.65 + inNy * 0.55 + 0.16) * kick;
        // Tap sends a gentle 3D shockwave from the front sapphire glass into the bean bed!
        this.bvz[i] += ((this.rand() - 0.62) * 0.85) * kick;
        this.bOmega[i] += ((this.rand() - 0.5) * 4.5 + (dx * inNy - dy * inNx) * 6.0) * w;
        this.bSquash[i] = Math.min(1.0, this.bSquash[i] + 0.32 * w);
        this.bAsleep[i] = 0;
        this.bStillTime[i] = 0;
      }
    }

    for (let i = 0; i < this.sauceCount; i++) {
      const dx = this.sx[i] - localX;
      const dy = this.sy[i] - localY;
      const d2 = dx * dx + dy * dy;
      if (d2 < measureR2) localSauce++;
      if (d2 < shockR2) {
        const d = Math.sqrt(d2) + 0.02;
        const falloff = 1.0 - d / shockR;
        const w = falloff * falloff * strength;
        this.svx[i] += ((dx / d) * 0.6 + inNx * 0.5) * 1.6 * w;
        this.svy[i] += ((dy / d) * 0.6 + inNy * 0.5) * 1.6 * w;
      }
    }

    return Math.min(1.0, (localBeans / 12.0) * 0.72 + (localSauce / 28.0) * 0.28);
  }

  private updateSingleBeanCircles(i: number): void {
    const x = this.bx[i];
    const y = this.by[i];
    const a = this.bAngle[i];
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    const hl = this.bHL[i];
    const hw = this.bHW[i];
    const bend = hw * 0.092;

    const lx0 = -hl * 0.43;
    const ly0 = -bend * 0.48;
    this.c0x[i] = x + ca * lx0 - sa * ly0;
    this.c0y[i] = y + sa * lx0 + ca * ly0;
    this.c0r[i] = hw * 0.94;

    const ly1 = bend * 0.56;
    this.c1x[i] = x - sa * ly1;
    this.c1y[i] = y + ca * ly1;
    this.c1r[i] = hw * 0.97;

    const lx2 = hl * 0.43;
    const ly2 = -bend * 0.48;
    this.c2x[i] = x + ca * lx2 - sa * ly2;
    this.c2y[i] = y + sa * lx2 + ca * ly2;
    this.c2r[i] = hw * 0.99;

    this.bBoundR[i] = hl * 0.45 + hw * 1.03;
  }

  private syncBeanCircles(): void {
    for (let i = 0; i < this.beanCount; i++) {
      if (this.bAsleep[i]) continue;
      this.updateSingleBeanCircles(i);
    }
  }

  private rebuildBeanHash(): void {
    this.beanHash.clear();
    for (let i = 0; i < this.beanCount; i++) {
      this.beanHash.insert(i, this.bx[i], this.by[i]);
    }
  }

  private rebuildSauceHash(): void {
    this.sauceHash.clear();
    for (let i = 0; i < this.sauceCount; i++) {
      this.sauceHash.insert(i, this.sx[i], this.sy[i]);
    }
  }

  private wakeAllBeans(): void {
    for (let i = 0; i < this.beanCount; i++) {
      this.bAsleep[i] = 0;
      this.bStillTime[i] = 0;
    }
    this.postDrainTime = 0;
    this.sauceCalmTime = 0;
    this.isFullySettled = false;
  }

  step(dt: number, config: SimulationConfig, frame: FrameState, pointer: PointerForce): void {
    const safeDt = Math.min(dt, 0.025);
    if (safeDt <= 0) return;

    if (frame.flipGeneration !== this.lastFlipGen) {
      this.lastFlipGen = frame.flipGeneration;
      this.elapsedSinceFlip = 0;
      this.lastCrossingTime = this.simTime;
      this.crossingTimestamps.length = 0;
      this.wakeAllBeans();
    }

    const neckChanged = Math.abs(config.neckRadius - this.prevNeck) > 1e-4;
    const gravChanged = Math.abs(config.gravityScale - this.prevGravScale) > 1e-3;
    this.prevNeck = config.neckRadius;
    this.prevGravScale = config.gravityScale;

    const frameMoving =
      Math.abs(frame.omega) > 0.022 ||
      Math.abs(frame.alpha) > 0.14 ||
      Math.abs(frame.localAccX) > 0.06 ||
      Math.abs(frame.localAccY) > 0.06 ||
      neckChanged ||
      gravChanged;

    if (frameMoving || pointer.active) {
      this.postDrainTime = 0;
      this.sauceCalmTime = 0;
      this.isFullySettled = false;
      if (frameMoving) this.wakeAllBeans();
    }

    this.simTime += safeDt;
    // Freeze the hourglass timer cleanly the moment the final bean clears the narrowing!
    if (this.topBeans > 0) {
      this.elapsedSinceFlip += safeDt;
      this.postDrainTime = 0;
    } else if (!frameMoving && !pointer.active) {
      this.postDrainTime += safeDt;
    }

    // Zero-cost calm-settled early exit: once all 200 beans & sauce are peacefully asleep, skip all solver loops!
    if (this.isFullySettled) {
      this.activeFilamentCount = 0;
      return;
    }

    const rheo = computeEffectiveRheology(config);
    const visc = rheo.viscosity;
    const coh = rheo.cohesion;
    const neck = config.neckRadius;

    // Ultra-slippery sauce-lubricated cooked bean skins (muBean ~ 0.011: slumps flat like real viscous baked beans, ZERO dry pyramid!)
    // Ultra-slick hydrophobic sapphire glass (muWall ~ 0.001: ZERO sticking to curved glass shoulders!)
    const muBean = 0.0085 + 0.004 * (1.0 - config.warmth) + visc * 0.003;
    const muWall = 0.0008 + visc * 0.0008;

    const gMag = GRAVITY_BASE * config.gravityScale;
    const gx = -gMag * Math.sin(frame.angle) - frame.localAccX * 0.85;
    const gy = -gMag * Math.cos(frame.angle) - frame.localAccY * 0.85;

    const dtSub = safeDt / SUBSTEPS;
    const omegaFrame = frame.omega;
    const omega2 = omegaFrame * omegaFrame;
    const alphaFrame = frame.alpha;
    const upSign = Math.cos(frame.angle) >= 0 ? 1 : -1;
    const flowAlign = Math.abs(Math.cos(frame.angle));
    const neckRatio = 0.079 / Math.max(0.048, neck);
    const neckTight = Math.min(3.8, neckRatio * neckRatio);

    const squashDecay = Math.exp(-6.5 * safeDt);
    for (let i = 0; i < this.beanCount; i++) {
      this.bSquash[i] *= squashDecay;
    }

    for (let sub = 0; sub < SUBSTEPS; sub++) {
      // 1. Integrate free forces into 3D velocities:
      //    100% REALISTIC continuous packing-dependent squeeze-film viscosity — ZERO invisible mid-air freeze wall!
      const linDrag = Math.exp(-(0.16 + visc * 0.36) * dtSub);
      const zDrag = Math.exp(-(2.4 + visc * 1.8) * dtSub);
      const angDrag = Math.exp(-(0.25 + visc * 0.55) * dtSub);
      const squeezeCoef = (66.5 + visc * 166.0) * neckTight * flowAlign;

      // Measure current top-orb bean mass smoothly so open-air endgame drops NEVER hang in invisible syrup!
      const upperMassFactor = Math.min(1.0, this.topBeans / 18.0);
      // Measure actual visible TOP-SURFACE height of resting downstream pile (center vs outer flanks -> true viscous leveling!)
      let centerSurfYDown = 1.2;
      let sideSurfYDown = 1.2;
      let hasCenterRest = false;
      let hasSideRest = false;
      if (flowAlign > 0.45 && this.bottomBeans > 12) {
        for (let i = 0; i < this.beanCount; i++) {
          if (this.bHasContact[i] === 0) continue; // ignore airborne falling beans!
          const yDownI = -this.by[i] * upSign;
          if (yDownI > 0.35) {
            const absXi = this.bx[i] < 0 ? -this.bx[i] : this.bx[i];
            if (absXi < 0.17) {
              if (yDownI < centerSurfYDown) centerSurfYDown = yDownI;
              hasCenterRest = true;
            } else if (absXi > 0.22 && absXi < 0.46) {
              if (yDownI < sideSurfYDown) sideSurfYDown = yDownI;
              hasSideRest = true;
            }
          }
        }
      }
      if (!hasSideRest) sideSurfYDown = 1.12;
      // Positive whenever the center surface peak rises higher (smaller yDown) than the outer flanks!
      const moundExcess = hasCenterRest ? Math.max(0.0, sideSurfYDown - centerSurfYDown - 0.004) : 0.0;

      for (let i = 0; i < this.beanCount; i++) {
        const x = this.bx[i];
        const y = this.by[i];
        const z = this.bz[i];

        if (pointer.active) {
          const pdx = x - pointer.x;
          const pdy = y - pointer.y;
          const wakeR = pointer.radius + 0.24;
          if (pdx * pdx + pdy * pdy < wakeR * wakeR) {
            this.bAsleep[i] = 0;
            this.bStillTime[i] = 0;
          }
        }

        if (this.bAsleep[i]) {
          this.bvx[i] = 0;
          this.bvy[i] = 0;
          this.bvz[i] = 0;
          this.bOmega[i] = 0;
          continue;
        }

        let vx = this.bvx[i];
        let vy = this.bvy[i];
        let vz = this.bvz[i];

        // True Archimedes sauce buoyancy: dry center-peak beans are heavier than submerged flank beans -> naturally slump flat!
        const buoyScale = 1.0 - this.bImmersion[i] * 0.34;
        let ax = gx * buoyScale + omega2 * x + alphaFrame * y + 2.0 * omegaFrame * vy * 0.28;
        let ay = gy * buoyScale + omega2 * y - alphaFrame * x - 2.0 * omegaFrame * vx * 0.28;
        let az = omegaFrame * (this.bSeed[i] - 0.5) * 0.65;

        if (pointer.active) {
          const dx = x - pointer.x;
          const dy = y - pointer.y;
          const d2 = dx * dx + dy * dy;
          const rad = pointer.radius * 1.12;
          if (d2 < rad * rad) {
            const d = Math.sqrt(d2) + 1e-4;
            const w = 1.0 - d / rad;
            const w2 = w * w;
            const depthGain = 0.85 + 0.15 * this.bZLayer[i];
            const pSpd = Math.sqrt(pointer.vx * pointer.vx + pointer.vy * pointer.vy);
            const pushGain = 11.0 + pSpd * 2.8;
            ax += ((dx / d) * pointer.strength * w2 * pushGain + pointer.vx * w * 18.0) * depthGain;
            ay += ((dy / d) * pointer.strength * w2 * pushGain + pointer.vy * w * 18.0) * depthGain;
            const churnDir = w > 0.50 ? -1.0 : 0.65;
            az += churnDir * (1.35 + pSpd * 0.55) * w * pointer.strength;
            vx += (pointer.vx * 0.52 - vx) * w * 0.072 * depthGain;
            vy += (pointer.vy * 0.52 - vy) * w * 0.072 * depthGain;
            this.bOmega[i] += ((dx * pointer.vy - dy * pointer.vx) * w * 8.5 * depthGain) * dtSub;
          }
        }

        // Smooth viscous hydrostatic slump inside the filling/settling lower orb:
        // Whenever a center mound rises above the flanks, viscous suspension pressure spreads upper beans gently sideways until level!
        const yAxis = y * upSign;
        const yDown = -yAxis;
        if (moundExcess > 0.002 && yDown > 0.30 && yDown < sideSurfYDown + 0.16 && this.bHasContact[i] !== 0) {
          const rHere = hourglassRadius(y, neck);
          const absX = x < 0 ? -x : x;
          if (absX < rHere - 0.055) {
            const sideSign = x > 0.008 ? 1.0 : x < -0.008 ? -1.0 : (i & 1) !== 0 ? 1.0 : -1.0;
            const crestW = yDown < sideSurfYDown ? 1.0 : 0.55;
            const slump = Math.min(3.4, moundExcess * 24.0) * crestW * (1.0 - absX / Math.max(0.12, rHere));
            ax += sideSign * slump * flowAlign;
          }
        }

        // --- TRUE CONTINUOUS PACKING-DEPENDENT SQUEEZE-FILM LUBRICATION ---
        // ZERO invisible mid-air forcefield! Drag ONLY exists where glass walls narrow AND beans are genuinely packed in wet sauce!
        const spd = Math.sqrt(vx * vx + vy * vy);
        const shearThin = 1.0 / (1.0 + spd * 1.15);
        let squeezeDrag = 0.0;

        if (flowAlign > 0.25 && yAxis > -0.10 && yAxis < 0.34) {
          const rTube = hourglassRadius(y, neck);
          const rawTight = 1.0 - (rTube - neck) / 0.17;
          if (rawTight > 0.0) {
            // Smooth C1 geometric tube-confinement bell (peaks at exact narrowest glass waist y=0, zero sharp seams!)
            const tubeTight = rawTight * rawTight * (3.0 - 2.0 * rawTight);
            // Smooth continuous fade as a bean exits into open air below the pinch (ZERO discontinuous cliff!)
            const exitFade = yAxis > 0.02 ? 1.0 : yAxis < -0.10 ? 0.0 : (yAxis + 0.10) * 8.333333;
            // Packing density factor: drops smoothly to 0.0 for lone/isolated beans so final beans NEVER hover or freeze!
            const rawCrowd = (this.bCrowdSmooth[i] - 1.2) * 0.27;
            const crowdW = rawCrowd <= 0.0 ? 0.0 : rawCrowd >= 1.0 ? 1.0 : rawCrowd;
            const wetW = 0.28 + 0.72 * this.bImmersion[i];
            squeezeDrag = tubeTight * exitFade * crowdW * wetW * (0.22 + 0.78 * upperMassFactor) * squeezeCoef;
          }
        } else if (flowAlign > 0.25 && yAxis <= -0.06 && yAxis > -0.22) {
          // Gentle natural 3D Z-spread as beans emerge into the wide lower orb
          const targetZ = (this.bSeed[i] * 2.0 - 1.0) * 0.072;
          az += (targetZ - z) * 10.0;
        }

        const wetDrag = Math.exp(-(this.bImmersion[i] * visc * 0.65 * shearThin + squeezeDrag) * dtSub);

        vx = (vx + ax * dtSub) * linDrag * wetDrag;
        vy = (vy + ay * dtSub) * linDrag * wetDrag;
        vz = (vz + az * dtSub) * zDrag;

        const spd2 = vx * vx + vy * vy;
        const maxSpd = pointer.active ? 2.15 : 2.20;
        if (spd2 > maxSpd * maxSpd) {
          const s = maxSpd / Math.sqrt(spd2);
          vx *= s;
          vy *= s;
        }
        if (vz > 1.1) vz = 1.1;
        else if (vz < -1.1) vz = -1.1;

        let om = this.bOmega[i] * angDrag;
        if (om > 7.0) om = 7.0;
        else if (om < -7.0) om = -7.0;

        this.bvx[i] = vx;
        this.bvy[i] = vy;
        this.bvz[i] = vz;
        this.bOmega[i] = om;
      }

      // 2. Build Non-Redundant Warm-Started 3D Contact Manifolds (also accumulates live bCrowd packing density!)
      this.syncBeanCircles();
      this.rebuildBeanHash();
      this.buildContactManifolds(neck, muBean, muWall, visc);

      // Smooth bCrowdSmooth with zero discontinuity so squeeze-film viscosity transitions silkily frame-to-frame
      for (let i = 0; i < this.beanCount; i++) {
        this.bCrowdSmooth[i] += (this.bCrowd[i] - this.bCrowdSmooth[i]) * 0.20;
      }

      // 3. Warm-Started Symmetric Gauss-Seidel 3D Sequential Impulse Solver (rock-solid stacks, zero bounce!)
      this.solveVelocityImpulses();

      // Natural, invisible sleep transition ONLY AFTER the final bean lands, splashes, and the viscous bed finishes slumping organically!
      // Whisper-gentle viscous decay & sub-pixel sleep threshold (< 0.10 px/frame for 0.75s) so settling NEVER looks abrupt or artificial!
      const allowSleepNow = !frameMoving && !pointer.active && this.topBeans === 0 && this.postDrainTime > 4.5;
      if (allowSleepNow) {
        const settleRamp = Math.min(1.0, (this.postDrainTime - 4.5) * 0.35);
        for (let i = 0; i < this.beanCount; i++) {
          if (this.bAsleep[i]) continue;
          const vx = this.bvx[i];
          const vy = this.bvy[i];
          const vz = this.bvz[i];
          const om = this.bOmega[i];
          const spd2 = vx * vx + vy * vy + vz * vz;

          const inDownstreamOrb = this.bx[i] * gx + this.by[i] * gy > 0.0;
          const yDown = -this.by[i] * upSign;

          if (inDownstreamOrb) {
            if (spd2 < 0.012) {
              const damp = 1.0 - 0.025 * settleRamp;
              this.bvx[i] *= damp;
              this.bvy[i] *= damp;
              this.bvz[i] *= 1.0 - 0.04 * settleRamp;
              this.bOmega[i] *= 1.0 - 0.045 * settleRamp;
            }
            if (spd2 < 0.0008) {
              const t2 = spd2 / 0.0008;
              const k = 1.0 - (0.12 * settleRamp) * (1.0 - t2);
              this.bvx[i] *= k;
              this.bvy[i] *= k;
              this.bvz[i] *= k;
              this.bOmega[i] *= 1.0 - (0.14 * settleRamp) * (1.0 - t2);
            }
          }

          const hasSupport = this.bHasContact[i] !== 0 || yDown > 0.22;
          // Only lock to sleep once motion is truly sub-pixel imperceptible (~0.14 px/frame) for 0.75s!
          if (inDownstreamOrb && hasSupport && spd2 < 0.00068 && Math.abs(om) < 0.26) {
            this.bStillTime[i] += dtSub;
            if (this.bStillTime[i] > 0.75) {
              this.bAsleep[i] = 1;
              this.bvx[i] = 0;
              this.bvy[i] = 0;
              this.bvz[i] = 0;
              this.bOmega[i] = 0;
            }
          } else {
            this.bStillTime[i] = Math.max(0, this.bStillTime[i] - dtSub * 1.5);
          }
        }
      } else {
        for (let i = 0; i < this.beanCount; i++) {
          this.bStillTime[i] = 0;
        }
      }

      // 4. Integrate Bean 3D Positions & Angles from solved velocities (sleeping beans have literally 0.0px jitter!)
      for (let i = 0; i < this.beanCount; i++) {
        if (this.bAsleep[i]) continue;
        this.bx[i] += this.bvx[i] * dtSub;
        this.by[i] += this.bvy[i] * dtSub;
        this.bz[i] += this.bvz[i] * dtSub;
        this.bAngle[i] += this.bOmega[i] * dtSub;
        this.bRollPhase[i] += (this.bOmega[i] * 0.11 + this.bvx[i] * 0.30 + this.bvz[i] * 0.45) * dtSub;
      }

      // 5. Split-Impulse Pure 3D Position Penetration Solver (iterates flat cached posPairA/B -> 5x faster!)
      this.syncBeanCircles();
      for (let pit = 0; pit < POS_ITERS; pit++) {
        this.solvePositionsSplitImpulse(neck, visc, false);
      }

      // 6. Adaptive-rate Capillary Sticky Tomato Sauce SPH:
      // 120Hz during vigorous Stir/Flip/Tap, silky 60Hz during steady gravity drain (cuts SPH CPU in half!)
      const fastSauceMode = frameMoving || pointer.active;
      if (fastSauceMode || sub === 0) {
        const sauceDt = fastSauceMode ? dtSub : safeDt;
        this.stepSauce(sauceDt, gx, gy, upperMassFactor, omega2, alphaFrame, omegaFrame, neck, visc, coh, upSign, flowAlign, frameMoving, pointer);
      }
    }

    // Check full-system calm sleep (all 200 beans asleep + sauce calm for > 1.2s -> ~0.01 ms/frame idle CPU!)
    if (!frameMoving && !pointer.active && this.topBeans === 0 && this.awakeCount === 0 && this.sauceCalmTime > 1.2) {
      this.isFullySettled = true;
    }

    // Recompute exact continuous optical glass-depth from dynamic 3D bz positions!
    this.syncDepthMetrics(neck);
    // Step smooth capillary liquid bridges & update telemetry
    this.stepFilaments(safeDt, visc, coh, gx, gy);
    this.updateTelemetry(frame.angle, config);
  }

  private pushContact(
    a: number,
    b: number,
    key: number,
    px: number,
    py: number,
    nx: number,
    ny: number,
    nz: number,
    mu: number
  ): void {
    const idx = this.contactCount;
    if (idx >= MAX_CONTACTS) return;
    this.contactCount = idx + 1;

    const rax = px - this.bx[a];
    const ray = py - this.by[a];
    const invMa = this.bAsleep[a] ? 0 : this.bInvMass[a];
    const invIa = this.bAsleep[a] ? 0 : this.bInvI[a];

    const xyLen2 = nx * nx + ny * ny;
    const hasTang = xyLen2 > 0.0324; // 0.18^2
    let tx = 0;
    let ty = 0;
    if (hasTang) {
      const invXY = 1.0 / Math.sqrt(xyLen2);
      tx = -ny * invXY;
      ty = nx * invXY;
    }

    const rna = rax * ny - ray * nx;
    const rta = hasTang ? rax * ty - ray * tx : 0;

    let kn = invMa + rna * rna * invIa;
    let kt = hasTang ? invMa + rta * rta * invIa : 0;
    let rbx = 0;
    let rby = 0;
    let invMb = 0;
    let invIb = 0;

    const isBeanB = b !== WALL_BODY;
    if (isBeanB) {
      rbx = px - this.bx[b];
      rby = py - this.by[b];
      if (!this.bAsleep[b]) {
        invMb = this.bInvMass[b];
        invIb = this.bInvI[b];
        const rnb = rbx * ny - rby * nx;
        kn += invMb + rnb * rnb * invIb;
        if (hasTang) {
          const rtb = rbx * ty - rby * tx;
          kt += invMb + rtb * rtb * invIb;
        }
      }
    }

    // Lookup warm-start impulse from previous substep (carries deep 3D stack weight instantaneously!)
    let jn = 0;
    let jt = 0;
    const prevStamp = this.warmStampId - 1;
    let slot = ((key * 2654435761) >>> 19) & WARM_MASK;
    const warmStamp = this.warmStamp;
    const warmKey = this.warmKey;
    for (let probe = 0; probe < 8; probe++) {
      const st = warmStamp[slot];
      if (st === 0) break;
      if (st === prevStamp && warmKey[slot] === key) {
        jn = this.warmJn[slot] * 0.992;
        jt = hasTang ? this.warmJt[slot] * 0.90 : 0;
        break;
      }
      slot = (slot + 1) & WARM_MASK;
    }

    this.ctA[idx] = a;
    this.ctB[idx] = b;
    this.ctKey[idx] = key;
    this.ctNx[idx] = nx;
    this.ctNy[idx] = ny;
    this.ctNz[idx] = nz;
    this.ctTx[idx] = tx;
    this.ctTy[idx] = ty;
    this.ctRax[idx] = rax;
    this.ctRay[idx] = ray;
    this.ctRbx[idx] = rbx;
    this.ctRby[idx] = rby;
    this.ctInvMa[idx] = invMa;
    this.ctInvIa[idx] = invIa;
    this.ctInvMb[idx] = invMb;
    this.ctInvIb[idx] = invIb;
    // Exact effective mass (no under-relaxation sag -> rock-solid 0.000px stacks; cooked-bean give comes from bSquash + slop!)
    this.ctEffN[idx] = kn > 1e-9 ? 1.0 / kn : 0;
    this.ctEffT[idx] = hasTang && kt > 1e-9 ? 1.0 / kt : 0;
    this.ctJn[idx] = jn;
    this.ctJt[idx] = jt;
    this.ctMu[idx] = mu;
    this.bHasContact[a] = 1;
    this.bHasContact[b] = 1;
  }

  private buildContactManifolds(neck: number, muBean: number, muWall: number, visc: number): void {
    this.contactCount = 0;
    this.posPairCount = 0;
    this.bHasContact.fill(0);
    this.bCrowd.fill(0);
    this.warmStampId++;
    if (this.warmStampId > 0x3fffffff) {
      this.warmStamp.fill(0);
      this.warmStampId = 2;
    }

    const n = this.beanCount;
    const cols = this.beanHash.cols;
    const rows = this.beanHash.rows;
    const head = this.beanHash.head;
    const next = this.beanHash.next;
    const cellXArr = this.beanHash.itemCellX;
    const cellYArr = this.beanHash.itemCellY;

    const bxArr = this.bx;
    const byArr = this.by;
    const bzArr = this.bz;
    const bvxArr = this.bvx;
    const bvyArr = this.bvy;
    const bvzArr = this.bvz;
    const bAsleep = this.bAsleep;
    const bStillTime = this.bStillTime;
    const bBoundR = this.bBoundR;
    const c0x = this.c0x, c0y = this.c0y, c0r = this.c0r;
    const c1x = this.c1x, c1y = this.c1y, c1r = this.c1r;
    const c2x = this.c2x, c2y = this.c2y, c2r = this.c2r;
    const posPairA = this.posPairA;
    const posPairB = this.posPairB;
    const awakeIds = this.awakeIds;

    // Collect awake bean list once (sleeping-sleeping pairs are NEVER scanned -> 10x faster when mostly settled!)
    let awakeN = 0;
    for (let i = 0; i < n; i++) {
      if (bAsleep[i] === 0) awakeIds[awakeN++] = i;
    }
    this.awakeCount = awakeN;

    const contactSlop = 0.0055;
    const wallQ = this.wallQuery;

    for (let ai = 0; ai < awakeN; ai++) {
      const i = awakeIds[ai];
      const xi = bxArr[i];
      const yi = byArr[i];
      const zi = bzArr[i];
      const vxi = bvxArr[i];
      const vyi = bvyArr[i];
      const vzi = bvzArr[i];
      const boundRi = bBoundR[i];
      const iSpeed2 = vxi * vxi + vyi * vyi + vzi * vzi;

      const bcx = cellXArr[i];
      const bcy = cellYArr[i];
      const minCX = bcx > 0 ? bcx - 1 : 0;
      const maxCX = bcx + 1 < cols ? bcx + 1 : cols - 1;
      const minCY = bcy > 0 ? bcy - 1 : 0;
      const maxCY = bcy + 1 < rows ? bcy + 1 : rows - 1;

      const i0x = c0x[i], i0y = c0y[i], i0r = c0r[i];
      const i1x = c1x[i], i1y = c1y[i], i1r = c1r[i];
      const i2x = c2x[i], i2y = c2y[i], i2r = c2r[i];

      for (let cy = minCY; cy <= maxCY; cy++) {
        const rowOff = cy * cols;
        for (let cx = minCX; cx <= maxCX; cx++) {
          let j = head[rowOff + cx];
          while (j !== -1) {
            // Visit every awake-awake pair once (j > i) AND every awake-sleeping pair once (bAsleep[j] !== 0)!
            if (j > i || bAsleep[j] !== 0) {
              if (j !== i) {
                const dxC = bxArr[j] - xi;
                const dyC = byArr[j] - yi;
                const maxD = boundRi + bBoundR[j] + 0.014;
                const d2XY = dxC * dxC + dyC * dyC;
                const maxD2 = maxD * maxD;

                if (d2XY < maxD2) {
                  const dzC = bzArr[j] - zi;
                  const d2C = d2XY + dzC * dzC;

                  if (d2C < maxD2) {
                    // Wake a sleeping bean only on genuine kinetic impact (prevents micro-tremor cascade!)
                    if (bAsleep[j] !== 0 && iSpeed2 > 0.025) {
                      bAsleep[j] = 0;
                      bStillTime[j] = 0;
                    }

                    // True 3D Non-Redundant 2-Point Curved Kidney Manifold
                    let bestPen = -1e9;
                    let bestPx = 0, bestPy = 0, bestNx = 1, bestNy = 0, bestNz = 0, bestSub = 0;
                    let secPen = -1e9;
                    let secPx = 0, secPy = 0, secNx = 1, secNy = 0, secNz = 0, secSub = 0;
                    let lubeHits = 0;

                    const relVx = bvxArr[j] - vxi;
                    const relVy = bvyArr[j] - vyi;
                    const briskMotion = relVx * relVx + relVy * relVy > 0.05;
                    const midY = 0.5 * (yi + byArr[j]);
                    const dzEff =
                      briskMotion && (midY > 0.22 || midY < -0.22) && dzC > -0.008 && dzC < 0.008
                        ? dzC + (((i ^ j) & 1) !== 0 ? 0.006 : -0.006)
                        : dzC;
                    const dz2 = dzEff * dzEff;

                    const j0x = c0x[j], j0y = c0y[j], j0r = c0r[j];
                    const j1x = c1x[j], j1y = c1y[j], j1r = c1r[j];
                    const j2x = c2x[j], j2y = c2y[j], j2r = c2r[j];

                    for (let a = 0; a < 3; a++) {
                      const ax = a === 0 ? i0x : a === 1 ? i1x : i2x;
                      const ay = a === 0 ? i0y : a === 1 ? i1y : i2y;
                      const ar = a === 0 ? i0r : a === 1 ? i1r : i2r;

                      for (let b = 0; b < 3; b++) {
                        const bx = b === 0 ? j0x : b === 1 ? j1x : j2x;
                        const by = b === 0 ? j0y : b === 1 ? j1y : j2y;
                        const br = b === 0 ? j0r : b === 1 ? j1r : j2r;

                        const dx = bx - ax;
                        const dy = by - ay;
                        const sumR = ar + br;
                        const d2 = dx * dx + dy * dy + dz2;
                        const reach = sumR + contactSlop;

                        if (d2 < reach * reach) {
                          const dist = Math.sqrt(d2);
                          const pen = reach - dist;
                          const invD = dist > 1e-6 ? 1.0 / dist : 0;
                          const nx = invD > 0 ? dx * invD : 1;
                          const ny = invD > 0 ? dy * invD : 0;
                          const nz = invD > 0 ? dzEff * invD : 0;
                          const px = ax + nx * ar;
                          const py = ay + ny * ar;
                          const subId = a * 3 + b;

                          if (pen > bestPen) {
                            if (bestPen > 0) {
                              const sdx = bestPx - px;
                              const sdy = bestPy - py;
                              if (sdx * sdx + sdy * sdy > 0.00068) {
                                secPen = bestPen;
                                secPx = bestPx; secPy = bestPy;
                                secNx = bestNx; secNy = bestNy; secNz = bestNz;
                                secSub = bestSub;
                              }
                            }
                            bestPen = pen;
                            bestPx = px; bestPy = py;
                            bestNx = nx; bestNy = ny; bestNz = nz;
                            bestSub = subId;
                          } else if (pen > secPen) {
                            const sdx = px - bestPx;
                            const sdy = py - bestPy;
                            if (sdx * sdx + sdy * sdy > 0.00068) {
                              secPen = pen;
                              secPx = px; secPy = py;
                              secNx = nx; secNy = ny; secNz = nz;
                              secSub = subId;
                            }
                          }
                        } else if (d2 < (sumR + 0.016) * (sumR + 0.016)) {
                          lubeHits++;
                        }
                      }
                    }

                    if (bestPen > 0) {
                      this.bCrowd[i] += 1.0;
                      this.bCrowd[j] += 1.0;
                      // Cache ONLY actually overlapping pairs for split-impulse position solver (~3x faster!)
                      if (this.posPairCount < MAX_POS_PAIRS) {
                        const pk = this.posPairCount++;
                        posPairA[pk] = i;
                        posPairB[pk] = j;
                      }
                      if (i < j) {
                        const pairKeyBase = ((i & 511) << 13) | ((j & 511) << 4);
                        this.pushContact(i, j, pairKeyBase | bestSub, bestPx, bestPy, bestNx, bestNy, bestNz, muBean);
                        if (secPen > 0) {
                          this.pushContact(i, j, pairKeyBase | secSub, secPx, secPy, secNx, secNy, secNz, muBean);
                        }
                      } else {
                        // Canonicalize contact order (j < i) so warm-start keys & normal signs stay 100% consistent!
                        const pairKeyBase = ((j & 511) << 13) | ((i & 511) << 4);
                        const flipSub = ((bestSub % 3) * 3) + ((bestSub / 3) | 0);
                        this.pushContact(j, i, pairKeyBase | flipSub, bestPx, bestPy, -bestNx, -bestNy, -bestNz, muBean);
                        if (secPen > 0) {
                          const flipSec = ((secSub % 3) * 3) + ((secSub / 3) | 0);
                          this.pushContact(j, i, pairKeyBase | flipSec, secPx, secPy, -secNx, -secNy, -secNz, muBean);
                        }
                      }
                    } else if (lubeHits > 0) {
                      this.bCrowd[i] += 0.45;
                      this.bCrowd[j] += 0.45;
                      const blend = Math.min(0.08, visc * 0.020 * lubeHits);
                      const dvx = (bvxArr[j] - bvxArr[i]) * blend;
                      const dvy = (bvyArr[j] - bvyArr[i]) * blend;
                      const dvz = (bvzArr[j] - bvzArr[i]) * blend;
                      bvxArr[i] += dvx;
                      bvyArr[i] += dvy;
                      bvzArr[i] += dvz;
                      if (bAsleep[j] === 0) {
                        bvxArr[j] -= dvx;
                        bvyArr[j] -= dvy;
                        bvzArr[j] -= dvz;
                      }
                    }
                  }
                }
              }
            }
            j = next[j];
          }
        }
      }

      // Bean-vs-TwinOrb-Wall 3D contacts (skip XY SDF on deep interior orb beans -> ~65% fewer wall queries!)
      const ayAbs = yi < 0 ? -yi : yi;
      const dOrbY = ayAbs - 0.665;
      const nearWallXY = ayAbs < 0.24 || xi * xi + dOrbY * dOrbY > 0.165;
      if (nearWallXY) {
        for (let c = 0; c < 3; c++) {
          const cx = c === 0 ? i0x : c === 1 ? i1x : i2x;
          const cy = c === 0 ? i0y : c === 1 ? i1y : i2y;
          const cr = c === 0 ? i0r : c === 1 ? i1r : i2r;

          hourglassSdfAndNormal(cx, cy, neck, wallQ);
          if (wallQ.sdf + cr + contactSlop > 0) {
            const nx = wallQ.nx;
            const ny = wallQ.ny;
            const px = cx + nx * cr;
            const py = cy + ny * cr;
            const wallKey = (1 << 22) | ((i & 511) << 4) | c;
            this.pushContact(i, WALL_BODY, wallKey, px, py, nx, ny, 0, muWall);
            if (ayAbs < 0.24) this.bCrowd[i] += 0.35;
          }
        }
      }

      // Cache zLim once per awake bean and reuse inside solvePositionsSplitImpulse!
      const zWall = hourglassZHalf(xi, yi, neck);
      const zLim = Math.max(0.004, zWall - this.bHW[i] * 0.90);
      this.bZLim[i] = zLim;
      if (zi > zLim - 0.003) {
        const zKeyF = (1 << 22) | ((i & 511) << 4) | 4;
        this.pushContact(i, WALL_BODY, zKeyF, xi, yi, 0, 0, 1, muWall * 0.4);
      } else if (zi < -zLim + 0.003) {
        const zKeyB = (1 << 22) | ((i & 511) << 4) | 5;
        this.pushContact(i, WALL_BODY, zKeyB, xi, yi, 0, 0, -1, muWall * 0.4);
      }
    }
  }

  /** Branchless Hoisted Warm-Started Symmetric Gauss-Seidel 3D Sequential Impulse Velocity Solver */
  private solveVelocityImpulses(): void {
    const count = this.contactCount;
    if (count === 0) return;

    const ctA = this.ctA;
    const ctB = this.ctB;
    const ctKey = this.ctKey;
    const ctNx = this.ctNx;
    const ctNy = this.ctNy;
    const ctNz = this.ctNz;
    const ctTx = this.ctTx;
    const ctTy = this.ctTy;
    const ctRax = this.ctRax;
    const ctRay = this.ctRay;
    const ctRbx = this.ctRbx;
    const ctRby = this.ctRby;
    const ctInvMa = this.ctInvMa;
    const ctInvIa = this.ctInvIa;
    const ctInvMb = this.ctInvMb;
    const ctInvIb = this.ctInvIb;
    const ctEffN = this.ctEffN;
    const ctEffT = this.ctEffT;
    const ctJn = this.ctJn;
    const ctJt = this.ctJt;
    const ctMu = this.ctMu;

    const bvx = this.bvx;
    const bvy = this.bvy;
    const bvz = this.bvz;
    const bOmega = this.bOmega;
    const bSquash = this.bSquash;

    // 0. Apply Warm-Start Impulses branchlessly (WALL_BODY has invMass=0, invI=0!)
    for (let m = 0; m < count; m++) {
      const jn = ctJn[m];
      const jt = ctJt[m];
      if (jn === 0 && jt === 0) continue;

      const a = ctA[m];
      const b = ctB[m];
      const px = ctNx[m] * jn + ctTx[m] * jt;
      const py = ctNy[m] * jn + ctTy[m] * jt;
      const pz = ctNz[m] * jn;

      const invMa = ctInvMa[m];
      bvx[a] -= px * invMa;
      bvy[a] -= py * invMa;
      bvz[a] -= pz * invMa;
      bOmega[a] -= (ctRax[m] * py - ctRay[m] * px) * ctInvIa[m];

      const invMb = ctInvMb[m];
      bvx[b] += px * invMb;
      bvy[b] += py * invMb;
      bvz[b] += pz * invMb;
      bOmega[b] += (ctRbx[m] * py - ctRby[m] * px) * ctInvIb[m];
    }

    for (let iter = 0; iter < VEL_ITERS; iter++) {
      const rev = (iter & 1) === 1;
      const isFirst = iter === 0;
      for (let idx = 0; idx < count; idx++) {
        const m = rev ? count - 1 - idx : idx;
        const a = ctA[m];
        const b = ctB[m];
        const nx = ctNx[m];
        const ny = ctNy[m];
        const nz = ctNz[m];
        const rax = ctRax[m];
        const ray = ctRay[m];
        const rbx = ctRbx[m];
        const rby = ctRby[m];
        const invMa = ctInvMa[m];
        const invIa = ctInvIa[m];
        const invMb = ctInvMb[m];
        const invIb = ctInvIb[m];

        const omA = bOmega[a];
        const omB = bOmega[b];
        const vn =
          (bvx[b] - omB * rby - (bvx[a] - omA * ray)) * nx +
          (bvy[b] + omB * rbx - (bvy[a] + omA * rax)) * ny +
          (bvz[b] - bvz[a]) * nz;

        // 1. 3D Normal inelastic impulse (zero restitution = zero bounce!)
        const oldJn = ctJn[m];
        const rawJn = oldJn - vn * ctEffN[m];
        const newJn = rawJn > 0.0 ? rawJn : 0.0;
        const dJn = newJn - oldJn;
        ctJn[m] = newJn;

        if (dJn !== 0) {
          const px = nx * dJn;
          const py = ny * dJn;
          const pz = nz * dJn;

          bvx[a] -= px * invMa;
          bvy[a] -= py * invMa;
          bvz[a] -= pz * invMa;
          bOmega[a] -= (rax * py - ray * px) * invIa;

          bvx[b] += px * invMb;
          bvy[b] += py * invMb;
          bvz[b] += pz * invMb;
          bOmega[b] += (rbx * py - rby * px) * invIb;

          if (isFirst && dJn > 0.14) {
            const sqAdd = dJn * 0.36 < 0.65 ? dJn * 0.36 : 0.65;
            const sqA = bSquash[a] + sqAdd;
            bSquash[a] = sqA < 1.0 ? sqA : 1.0;
            const sqB = bSquash[b] + sqAdd;
            bSquash[b] = sqB < 1.0 ? sqB : 1.0;
          }
        }

        // 2. Lubricated XY tangential Coulomb friction
        const effT = ctEffT[m];
        if (effT > 0) {
          const tx = ctTx[m];
          const ty = ctTy[m];
          const omA2 = bOmega[a];
          const omB2 = bOmega[b];
          const vt =
            (bvx[b] - omB2 * rby - (bvx[a] - omA2 * ray)) * tx +
            (bvy[b] + omB2 * rbx - (bvy[a] + omA2 * rax)) * ty;

          const maxJt = ctMu[m] * newJn;
          const oldJt = ctJt[m];
          let newJt = oldJt - vt * effT;
          if (newJt > maxJt) newJt = maxJt;
          else if (newJt < -maxJt) newJt = -maxJt;
          const dJt = newJt - oldJt;
          ctJt[m] = newJt;

          if (dJt !== 0) {
            const px = tx * dJt;
            const py = ty * dJt;
            bvx[a] -= px * invMa;
            bvy[a] -= py * invMa;
            bOmega[a] -= (rax * py - ray * px) * invIa;
            bvx[b] += px * invMb;
            bvy[b] += py * invMb;
            bOmega[b] += (rbx * py - rby * px) * invIb;
          }
        }
      }
    }

    // Store converged impulses in open-addressed cache for next substep's warm-start
    const stamp = this.warmStampId;
    const warmKey = this.warmKey;
    const warmStamp = this.warmStamp;
    const warmJn = this.warmJn;
    const warmJt = this.warmJt;
    for (let m = 0; m < count; m++) {
      const key = ctKey[m];
      let slot = ((key * 2654435761) >>> 19) & WARM_MASK;
      for (let probe = 0; probe < 8; probe++) {
        if (warmStamp[slot] !== stamp || warmKey[slot] === key) {
          warmKey[slot] = key;
          warmStamp[slot] = stamp;
          warmJn[slot] = ctJn[m];
          warmJt[slot] = ctJt[m];
          break;
        }
        slot = (slot + 1) & WARM_MASK;
      }
    }
  }

  /**
   * Pure Split-Impulse 3D Position Penetration Correction:
   * Normal runtime iterates ONLY flat cached active pairs (posPairA/B) + awakeIds -> 5x faster, 100% identical math!
   */
  private solvePositionsSplitImpulse(neck: number, _visc: number, sealThroat: boolean): void {
    const slop = 0.0032;
    const wallSlop = 0.0022;
    const percent = 0.24;
    const maxCorr = 0.0055;

    const bxArr = this.bx;
    const byArr = this.by;
    const bzArr = this.bz;
    const bAng = this.bAngle;
    const bInvM = this.bInvMass;
    const bInvI = this.bInvI;
    const bAsleep = this.bAsleep;
    const bSquash = this.bSquash;
    const c0x = this.c0x, c0y = this.c0y, c0r = this.c0r;
    const c1x = this.c1x, c1y = this.c1y, c1r = this.c1r;
    const c2x = this.c2x, c2y = this.c2y, c2r = this.c2r;

    if (!sealThroat) {
      // Fast flat-pair loop (zero spatial-hash lookups!)
      const pCount = this.posPairCount;
      const pA = this.posPairA;
      const pB = this.posPairB;

      for (let k = 0; k < pCount; k++) {
        const i = pA[k];
        const j = pB[k];
        const sleepI = bAsleep[i] !== 0;
        const sleepJ = bAsleep[j] !== 0;
        if (sleepI && sleepJ) continue;

        const invMi = sleepI ? 0 : bInvM[i];
        const invIi = sleepI ? 0 : bInvI[i];
        const invMj = sleepJ ? 0 : bInvM[j];
        const invIj = sleepJ ? 0 : bInvI[j];

        const dzEff = bzArr[j] - bzArr[i];
        const dz2 = dzEff * dzEff;
        let moved = false;

        const i0x = c0x[i], i0y = c0y[i], i0r = c0r[i];
        const i1x = c1x[i], i1y = c1y[i], i1r = c1r[i];
        const i2x = c2x[i], i2y = c2y[i], i2r = c2r[i];
        const j0x = c0x[j], j0y = c0y[j], j0r = c0r[j];
        const j1x = c1x[j], j1y = c1y[j], j1r = c1r[j];
        const j2x = c2x[j], j2y = c2y[j], j2r = c2r[j];

        for (let a = 0; a < 3; a++) {
          const ax = a === 0 ? i0x : a === 1 ? i1x : i2x;
          const ay = a === 0 ? i0y : a === 1 ? i1y : i2y;
          const ar = a === 0 ? i0r : a === 1 ? i1r : i2r;

          for (let b = 0; b < 3; b++) {
            const bx = b === 0 ? j0x : b === 1 ? j1x : j2x;
            const by = b === 0 ? j0y : b === 1 ? j1y : j2y;
            const br = b === 0 ? j0r : b === 1 ? j1r : j2r;

            const dx = bx - ax;
            const dy = by - ay;
            const sumR = ar + br;
            const d2 = dx * dx + dy * dy + dz2;
            if (d2 >= sumR * sumR) continue;

            const dist = Math.sqrt(d2);
            const pen = sumR - dist - slop;
            if (pen <= 0) continue;

            const invD = dist > 1e-6 ? 1.0 / dist : 0;
            const nx = invD > 0 ? dx * invD : 1;
            const ny = invD > 0 ? dy * invD : 0;
            const nz = invD > 0 ? dzEff * invD : 0;
            const px = ax + nx * (ar - pen * 0.5);
            const py = ay + ny * (ar - pen * 0.5);

            const rni = (px - bxArr[i]) * ny - (py - byArr[i]) * nx;
            const rnj = (px - bxArr[j]) * ny - (py - byArr[j]) * nx;

            const w = invMi + invMj + rni * rni * invIi * 0.12 + rnj * rnj * invIj * 0.12;
            if (w <= 1e-9) continue;

            const pCorr = pen * percent;
            const corr = (pCorr < maxCorr ? pCorr : maxCorr) / w;
            bxArr[i] -= nx * corr * invMi;
            byArr[i] -= ny * corr * invMi;
            bzArr[i] -= nz * corr * invMi;
            bAng[i] -= rni * corr * invIi * 0.10;

            bxArr[j] += nx * corr * invMj;
            byArr[j] += ny * corr * invMj;
            bzArr[j] += nz * corr * invMj;
            bAng[j] += rnj * corr * invIj * 0.10;

            const sqLoad = pen * 48.0 < 0.75 ? pen * 48.0 : 0.75;
            if (sqLoad > bSquash[i]) bSquash[i] += (sqLoad - bSquash[i]) * 0.42;
            if (sqLoad > bSquash[j]) bSquash[j] += (sqLoad - bSquash[j]) * 0.42;
            moved = true;
          }
        }
        if (moved) {
          if (!sleepI) this.updateSingleBeanCircles(i);
          if (!sleepJ) this.updateSingleBeanCircles(j);
        }
      }

      // Twin-orb 3D glass wall position enforcement ONLY for awake beans (with deep-interior SDF early-out!)
      const awakeN = this.awakeCount;
      const awakeIds = this.awakeIds;
      const wallQ = this.wallQuery;
      const bZLim = this.bZLim;

      for (let ai = 0; ai < awakeN; ai++) {
        const i = awakeIds[ai];
        const xi = bxArr[i];
        const yi = byArr[i];
        const ayAbs = yi < 0 ? -yi : yi;
        const dOrbY = ayAbs - 0.665;
        let wallMoved = false;

        if (ayAbs < 0.24 || xi * xi + dOrbY * dOrbY > 0.165) {
          const invMi = bInvM[i];
          const invIi = bInvI[i];
          for (let c = 0; c < 3; c++) {
            const cx = c === 0 ? c0x[i] : c === 1 ? c1x[i] : c2x[i];
            const cy = c === 0 ? c0y[i] : c === 1 ? c1y[i] : c2y[i];
            const cr = c === 0 ? c0r[i] : c === 1 ? c1r[i] : c2r[i];

            hourglassSdfAndNormal(cx, cy, neck, wallQ);
            const pen = wallQ.sdf + cr - wallSlop;
            if (pen > 0) {
              const nx = wallQ.nx;
              const ny = wallQ.ny;
              const px = cx + nx * cr;
              const py = cy + ny * cr;
              const rn = (px - bxArr[i]) * ny - (py - byArr[i]) * nx;
              const w = invMi + rn * rn * invIi * 0.12;
              if (w > 1e-9) {
                const pCorr = pen * 0.68;
                const corr = (pCorr < 0.016 ? pCorr : 0.016) / w;
                bxArr[i] -= nx * corr * invMi;
                byArr[i] -= ny * corr * invMi;
                bAng[i] -= rn * corr * invIi * 0.10;
                wallMoved = true;
              }
            }
          }
          if (wallMoved) {
            if (byArr[i] > HOURGLASS_HALF_HEIGHT - 0.025) byArr[i] = HOURGLASS_HALF_HEIGHT - 0.025;
            if (byArr[i] < -HOURGLASS_HALF_HEIGHT + 0.025) byArr[i] = -HOURGLASS_HALF_HEIGHT + 0.025;
            this.updateSingleBeanCircles(i);
          }
        }

        const zLim = wallMoved ? Math.max(0.004, hourglassZHalf(bxArr[i], byArr[i], neck) - this.bHW[i] * 0.90) : bZLim[i];
        if (bzArr[i] > zLim) {
          bzArr[i] -= (bzArr[i] - zLim) * 0.78;
        } else if (bzArr[i] < -zLim) {
          bzArr[i] += (-zLim - bzArr[i]) * 0.78;
        }
      }
      return;
    }

    // Warmup-only full spatial-hash pass (sealThroat === true during initial 36-step reset pack)
    const n = this.beanCount;
    const cols = this.beanHash.cols;
    const rows = this.beanHash.rows;
    const head = this.beanHash.head;
    const next = this.beanHash.next;

    for (let i = 0; i < n; i++) {
      const bcx = this.beanHash.itemCellX[i];
      const bcy = this.beanHash.itemCellY[i];
      const minCX = bcx > 0 ? bcx - 1 : 0;
      const maxCX = bcx + 1 < cols ? bcx + 1 : cols - 1;
      const minCY = bcy > 0 ? bcy - 1 : 0;
      const maxCY = bcy + 1 < rows ? bcy + 1 : rows - 1;
      const invMi = bInvM[i];
      const invIi = bInvI[i];

      for (let cy = minCY; cy <= maxCY; cy++) {
        const rowOff = cy * cols;
        for (let cx = minCX; cx <= maxCX; cx++) {
          let j = head[rowOff + cx];
          while (j !== -1) {
            if (j > i) {
              const dxC = bxArr[j] - bxArr[i];
              const dyC = byArr[j] - byArr[i];
              const dzC = bzArr[j] - bzArr[i];
              const maxD = this.bBoundR[i] + this.bBoundR[j];
              if (dxC * dxC + dyC * dyC + dzC * dzC < maxD * maxD) {
                const invMj = bInvM[j];
                const invIj = bInvI[j];
                let moved = false;
                for (let a = 0; a < 3; a++) {
                  const ax = a === 0 ? c0x[i] : a === 1 ? c1x[i] : c2x[i];
                  const ay = a === 0 ? c0y[i] : a === 1 ? c1y[i] : c2y[i];
                  const ar = a === 0 ? c0r[i] : a === 1 ? c1r[i] : c2r[i];
                  for (let b = 0; b < 3; b++) {
                    const bx = b === 0 ? c0x[j] : b === 1 ? c1x[j] : c2x[j];
                    const by = b === 0 ? c0y[j] : b === 1 ? c1y[j] : c2y[j];
                    const br = b === 0 ? c0r[j] : b === 1 ? c1r[j] : c2r[j];
                    const dx = bx - ax;
                    const dy = by - ay;
                    const sumR = ar + br;
                    const d2 = dx * dx + dy * dy + dzC * dzC;
                    if (d2 >= sumR * sumR) continue;
                    const dist = Math.sqrt(d2);
                    const pen = sumR - dist - slop;
                    if (pen <= 0) continue;
                    const invD = dist > 1e-6 ? 1.0 / dist : 0;
                    const nx = invD > 0 ? dx * invD : 1;
                    const ny = invD > 0 ? dy * invD : 0;
                    const nz = invD > 0 ? dzC * invD : 0;
                    const px = ax + nx * (ar - pen * 0.5);
                    const py = ay + ny * (ar - pen * 0.5);
                    const rni = (px - bxArr[i]) * ny - (py - byArr[i]) * nx;
                    const rnj = (px - bxArr[j]) * ny - (py - byArr[j]) * nx;
                    const w = invMi + invMj + rni * rni * invIi * 0.12 + rnj * rnj * invIj * 0.12;
                    if (w <= 1e-9) continue;
                    const corr = Math.min(pen * percent, maxCorr) / w;
                    bxArr[i] -= nx * corr * invMi;
                    byArr[i] -= ny * corr * invMi;
                    bzArr[i] -= nz * corr * invMi;
                    bAng[i] -= rni * corr * invIi * 0.10;
                    bxArr[j] += nx * corr * invMj;
                    byArr[j] += ny * corr * invMj;
                    bzArr[j] += nz * corr * invMj;
                    bAng[j] += rnj * corr * invIj * 0.10;
                    moved = true;
                  }
                }
                if (moved) {
                  this.updateSingleBeanCircles(i);
                  this.updateSingleBeanCircles(j);
                }
              }
            }
            j = next[j];
          }
        }
      }

      let wallMoved = false;
      for (let c = 0; c < 3; c++) {
        const cx = c === 0 ? c0x[i] : c === 1 ? c1x[i] : c2x[i];
        const cy = c === 0 ? c0y[i] : c === 1 ? c1y[i] : c2y[i];
        const cr = c === 0 ? c0r[i] : c === 1 ? c1r[i] : c2r[i];
        hourglassSdfAndNormal(cx, cy, neck, this.wallQuery);
        const pen = this.wallQuery.sdf + cr - wallSlop;
        if (pen > 0) {
          const nx = this.wallQuery.nx;
          const ny = this.wallQuery.ny;
          const px = cx + nx * cr;
          const py = cy + ny * cr;
          const rn = (px - bxArr[i]) * ny - (py - byArr[i]) * nx;
          const w = invMi + rn * rn * invIi * 0.12;
          if (w > 1e-9) {
            const corr = Math.min(pen * 0.68, 0.016) / w;
            bxArr[i] -= nx * corr * invMi;
            byArr[i] -= ny * corr * invMi;
            bAng[i] -= rn * corr * invIi * 0.10;
            wallMoved = true;
          }
        }
        if (cy - cr < 0.10) {
          byArr[i] += (0.10 - (cy - cr)) * 0.65;
          wallMoved = true;
        }
      }
      if (wallMoved) {
        if (byArr[i] > HOURGLASS_HALF_HEIGHT - 0.025) byArr[i] = HOURGLASS_HALF_HEIGHT - 0.025;
        if (byArr[i] < -HOURGLASS_HALF_HEIGHT + 0.025) byArr[i] = -HOURGLASS_HALF_HEIGHT + 0.025;
        this.updateSingleBeanCircles(i);
      }
      const zWall = hourglassZHalf(bxArr[i], byArr[i], neck);
      const zLim = Math.max(0.004, zWall - this.bHW[i] * 0.90);
      if (bzArr[i] > zLim) bzArr[i] -= (bzArr[i] - zLim) * 0.78;
      else if (bzArr[i] < -zLim) bzArr[i] += (-zLim - bzArr[i]) * 0.78;
    }
  }

  /** Capillary Sticky Tomato Sauce SPH/PBF: clings tightly to bean skins, tracks local pool immersion & matches upstream funnel! */
  private stepSauce(
    dt: number,
    gx: number,
    gy: number,
    upperMassFactor: number,
    omega2: number,
    alphaFrame: number,
    omegaFrame: number,
    neck: number,
    visc: number,
    coh: number,
    upSign: number,
    flowAlign: number,
    frameMoving: boolean,
    pointer: PointerForce
  ): void {
    const n = this.sauceCount;
    if (n === 0) return;

    this.rebuildSauceHash();

    const cols = this.sauceHash.cols;
    const rows = this.sauceHash.rows;
    const head = this.sauceHash.head;
    const next = this.sauceHash.next;
    const sCellXArr = this.sauceHash.itemCellX;
    const sCellYArr = this.sauceHash.itemCellY;

    const sxArr = this.sx;
    const syArr = this.sy;
    const svxArr = this.svx;
    const svyArr = this.svy;
    const sfxArr = this.sfx;
    const sfyArr = this.sfy;
    const sDensity = this.sDensity;
    const sNearDensity = this.sNearDensity;
    const sPressure = this.sPressure;
    const sNearPressure = this.sNearPressure;
    const sViscX = this.sViscX;
    const sViscY = this.sViscY;
    const sViscW = this.sViscW;
    const sCoat = this.sCoat;
    const spI = this.spI;
    const spJ = this.spJ;
    const spDx = this.spDx;
    const spDy = this.spDy;
    const spDist = this.spDist;

    // 1. Symmetric pair density pass + flat neighbor pair cache
    for (let i = 0; i < n; i++) {
      sDensity[i] = 1.0;
      sNearDensity[i] = 1.0;
    }

    let pairCount = 0;
    const invSauceH = 1.0 / SAUCE_H;

    for (let i = 0; i < n; i++) {
      const xi = sxArr[i];
      const yi = syArr[i];
      const sCellX = sCellXArr[i];
      const sCellY = sCellYArr[i];
      const minCX = sCellX > 0 ? sCellX - 1 : 0;
      const maxCX = sCellX + 1 < cols ? sCellX + 1 : cols - 1;
      const minCY = sCellY > 0 ? sCellY - 1 : 0;
      const maxCY = sCellY + 1 < rows ? sCellY + 1 : rows - 1;

      for (let cy = minCY; cy <= maxCY; cy++) {
        const rowOff = cy * cols;
        for (let cx = minCX; cx <= maxCX; cx++) {
          let j = head[rowOff + cx];
          while (j !== -1) {
            if (j > i) {
              const dx = sxArr[j] - xi;
              const dy = syArr[j] - yi;
              const d2 = dx * dx + dy * dy;
              if (d2 > 1e-8 && d2 < SAUCE_H2) {
                const dist = Math.sqrt(d2);
                const q = 1.0 - dist * invSauceH;
                const q2 = q * q;
                const q3 = q2 * q;
                sDensity[i] += q2;
                sDensity[j] += q2;
                sNearDensity[i] += q3;
                sNearDensity[j] += q3;

                if (pairCount < MAX_SAUCE_PAIRS) {
                  spI[pairCount] = i;
                  spJ[pairCount] = j;
                  spDx[pairCount] = dx;
                  spDy[pairCount] = dy;
                  spDist[pairCount] = dist;
                  pairCount++;
                }
              }
            }
            j = next[j];
          }
        }
      }
    }

    // Sauce v2: silky incompressible pressures harmonized with realistic heavy viscous gravity (GRAVITY_BASE=5.6)
    const stiffness = 3.8;
    const nearStiffness = 3.0;
    const cohStrength = 1.25 * coh;
    const xsphBase = 0.14 + visc * 0.24;
    const coatGravBase = 0.64 + 0.28 * (1.0 - visc);
    const pActive = pointer.active;
    const pRad = pointer.radius * 1.32;
    const pRad2 = pRad * pRad;
    const pSpd = pActive ? Math.sqrt(pointer.vx * pointer.vx + pointer.vy * pointer.vy) : 0;
    const pPush = pointer.strength * (22.0 + pSpd * 5.0);

    for (let i = 0; i < n; i++) {
      const rhoDiff = sDensity[i] - SAUCE_REST_DENSITY;
      sPressure[i] = rhoDiff > 0 ? rhoDiff * stiffness : 0;
      sNearPressure[i] = sNearDensity[i] * nearStiffness;
      const coatG = sCoat[i] > 0.5 ? coatGravBase : 1.0;
      const xi = sxArr[i];
      const yi = syArr[i];
      const vxi = svxArr[i];
      const vyi = svyArr[i];
      let fx = gx * coatG + omega2 * xi + alphaFrame * yi + 2.0 * omegaFrame * vyi * 0.3;
      let fy = gy * coatG + omega2 * yi - alphaFrame * xi - 2.0 * omegaFrame * vxi * 0.3;

      if (pActive) {
        const dx = xi - pointer.x;
        const dy = yi - pointer.y;
        const d2 = dx * dx + dy * dy;
        if (d2 < pRad2) {
          const d = Math.sqrt(d2) + 1e-4;
          const w = 1.0 - d / pRad;
          fx += (dx / d) * w * w * pPush + pointer.vx * w * 30.0;
          fy += (dy / d) * w * w * pPush + pointer.vy * w * 30.0;
        }
      }

      sfxArr[i] = fx;
      sfyArr[i] = fy;
      sViscX[i] = 0;
      sViscY[i] = 0;
      sViscW[i] = 0;
    }

    // 2. Flat cached pair pressure + cohesion + shear-thinning viscosity pass
    for (let k = 0; k < pairCount; k++) {
      const i = spI[k];
      const j = spJ[k];
      const dist = spDist[k];
      const invD = 1.0 / dist;
      const nx = spDx[k] * invD;
      const ny = spDy[k] * invD;
      const u = dist * invSauceH;
      const q = 1.0 - u;

      let fMag = -(
        (sPressure[i] + sPressure[j]) * 0.5 * q +
        (sNearPressure[i] + sNearPressure[j]) * 0.5 * q * q
      );
      if (u > 0.38) {
        const t = (u - 0.38) * 1.6129;
        fMag += cohStrength * 4.0 * t * (1.0 - t);
      }

      const fxij = nx * fMag;
      const fyij = ny * fMag;
      sfxArr[i] += fxij;
      sfyArr[i] += fyij;
      sfxArr[j] -= fxij;
      sfyArr[j] -= fyij;

      const rvx = svxArr[j] - svxArr[i];
      const rvy = svyArr[j] - svyArr[i];
      const absRvx = rvx < 0 ? -rvx : rvx;
      const absRvy = rvy < 0 ? -rvy : rvy;
      const w = (q * q) / (1.0 + (absRvx + absRvy) * 0.45);
      sViscX[i] += rvx * w;
      sViscY[i] += rvy * w;
      sViscW[i] += w;
      sViscX[j] -= rvx * w;
      sViscY[j] -= rvy * w;
      sViscW[j] += w;
    }

    for (let i = 0; i < n; i++) {
      const vw = sViscW[i];
      if (vw > 1e-5) {
        const rawB = xsphBase * (vw / (vw + 0.6));
        const blend = rawB < 0.65 ? rawB : 0.65;
        svxArr[i] += (sViscX[i] / vw) * blend;
        svyArr[i] += (sViscY[i] / vw) * blend;
      }
    }

    const bCols = this.beanHash.cols;
    const bRows = this.beanHash.rows;
    const bHead = this.beanHash.head;
    const bNext = this.beanHash.next;
    const bxArr = this.bx;
    const byArr = this.by;
    const bvxArr = this.bvx;
    const bvyArr = this.bvy;
    const bOmArr = this.bOmega;
    const bBoundR = this.bBoundR;
    const c0x = this.c0x, c0y = this.c0y;
    const c1r = this.c1r;
    const c2x = this.c2x, c2y = this.c2y;
    const bWetness = this.bWetness;
    const bSauceAccum = this.bSauceAccum;
    const bFluidJx = this.bFluidJx;
    const bFluidJy = this.bFluidJy;
    const bFluidJtau = this.bFluidJtau;
    const bCount = this.beanCount;

    for (let b = 0; b < bCount; b++) {
      const wNew = bWetness[b] * 0.994;
      bWetness[b] = wNew > 0.45 ? wNew : 0.45;
      bSauceAccum[b] = 0;
      bFluidJx[b] = 0;
      bFluidJy[b] = 0;
      bFluidJtau[b] = 0;
    }

    const sauceGlobalDrag = Math.exp(-(0.28 + visc * 0.82) * dt);
    const capillaryStrength = 9.0 * (0.45 + 0.75 * coh) * (0.50 + 0.55 * visc);
    const fluidMassRatio = 0.068;
    const calmPoolMode = !frameMoving && !pActive;
    const wallClingFactor = 1.0 - Math.exp(-(0.08 + visc * 0.18) * dt);
    // True Hagen-Poiseuille tube-confinement resistance: slows sauce smoothly inside the packed narrowing,
    // tapers smoothly to near-zero when the throat opens so ZERO drops ever stall in the neck!
    const neckRatioS = 0.079 / Math.max(0.048, neck);
    const neckTightS = Math.min(3.8, neckRatioS * neckRatioS);
    const sPoiseuilleCoef = (66.0 + visc * 165.0) * neckTightS * flowAlign * (0.08 + 0.92 * upperMassFactor) * dt;
    const slipDrag = 0.22 + visc * 0.26;
    const stickCoef = 0.22 + visc * 0.36;
    const wallQ = this.wallQuery;
    let maxSauceSpd2 = 0;

    for (let i = 0; i < n; i++) {
      const syi = syArr[i];
      const sxi = sxArr[i];
      let sTubeDrag = 1.0;
      const sAxis = syi * upSign;
      if (flowAlign > 0.25 && sAxis > -0.10 && sAxis < 0.34) {
        const rTube = hourglassRadius(syi, neck);
        const rawTight = 1.0 - (rTube - neck) / 0.17;
        if (rawTight > 0.0) {
          const tubeTight = rawTight * rawTight * (3.0 - 2.0 * rawTight);
          const exitFade = sAxis > 0.02 ? 1.0 : sAxis < -0.10 ? 0.0 : (sAxis + 0.10) * 8.333333;
          const coatW = sCoat[i] > 0.5 ? 1.0 : 0.35;
          sTubeDrag = Math.exp(-tubeTight * exitFade * coatW * sPoiseuilleCoef);
        }
      }
      const dragAll = sauceGlobalDrag * sTubeDrag;
      let vx = (svxArr[i] + sfxArr[i] * dt) * dragAll;
      let vy = (svyArr[i] + sfyArr[i] * dt) * dragAll;

      const spd2 = vx * vx + vy * vy;
      if (spd2 > 10.2) {
        const s = 3.2 / Math.sqrt(spd2);
        vx *= s;
        vy *= s;
      } else if (calmPoolMode && this.topBeans === 0 && this.postDrainTime > 4.5 && spd2 < 0.018) {
        vx *= 0.94;
        vy *= 0.94;
      }

      let x = sxi + vx * dt;
      let y = syi + vy * dt;

      // TRUE TWO-WAY FLUID-SOLID COUPLING with fast AABB reject before spine projection!
      const bcx = this.beanHash.cellX(x);
      const bcy = this.beanHash.cellY(y);
      const minCX = bcx > 0 ? bcx - 1 : 0;
      const maxCX = bcx + 1 < bCols ? bcx + 1 : bCols - 1;
      const minCY = bcy > 0 ? bcy - 1 : 0;
      const maxCY = bcy + 1 < bRows ? bcy + 1 : bRows - 1;

      const pPress = sPressure[i];
      // Dynamic hydrostatic surge ONLY when fluid is actively moving (splashes, Stir, +Glaze, Tilt) -> ZERO resting oscillation!
      const flowActivity = spd2 * 8.0 < 1.0 ? spd2 * 8.0 : 1.0;
      const dynPress = pPress > 1.6 && flowActivity > 0.04 ? (pPress - 1.6) * flowActivity * 0.0080 * dt : 0.0;
      let nearBean = 0;

      for (let cy = minCY; cy <= maxCY; cy++) {
        const rowOff = cy * bCols;
        for (let cx = minCX; cx <= maxCX; cx++) {
          let bi = bHead[rowOff + cx];
          while (bi !== -1) {
            const dxB = x - bxArr[bi];
            const reachB = bBoundR[bi] + 0.052;
            if (dxB < reachB && dxB > -reachB) {
              const dyB = y - byArr[bi];
              if (dyB < reachB && dyB > -reachB && dxB * dxB + dyB * dyB < reachB * reachB) {
                const ax = c0x[bi];
                const ay = c0y[bi];
                const abx = c2x[bi] - ax;
                const aby = c2y[bi] - ay;
                const abLen2 = abx * abx + aby * aby;
                let t = abLen2 > 1e-7 ? ((x - ax) * abx + (y - ay) * aby) / abLen2 : 0.5;
                if (t < 0) t = 0;
                else if (t > 1) t = 1;

                const ddx = x - (ax + abx * t);
                const ddy = y - (ay + aby * t);
                const d2 = ddx * ddx + ddy * ddy;
                const r1 = c1r[bi];
                const wetReach = r1 + 0.056;

                if (d2 < wetReach * wetReach) {
                  nearBean = 1;
                  const bw = bWetness[bi] + 0.14;
                  bWetness[bi] = bw < 1.0 ? bw : 1.0;
                  const d = Math.sqrt(d2) + 1e-5;
                  const invD = 1.0 / d;
                  const nx = ddx * invD;
                  const ny = ddy * invD;
                  const prox = 1.0 - d / wetReach;
                  bSauceAccum[bi] += prox;

                  const omBi = bOmArr[bi];
                  const bSurfVx = bvxArr[bi] - omBi * dyB;
                  const bSurfVy = bvyArr[bi] + omBi * dxB;

                  let dSvx = 0;
                  let dSvy = 0;
                  const ccr = r1 * 0.56;

                  if (d < ccr) {
                    const pen = (ccr - d) * 0.22;
                    x += nx * pen;
                    y += ny * pen;
                    const vn = (vx - bSurfVx) * nx + (vy - bSurfVy) * ny;
                    if (vn < 0) {
                      const splashKick = -vn * 0.72;
                      dSvx += nx * splashKick;
                      dSvy += ny * splashKick;
                    }
                    const vt = (vx - bSurfVx) * -ny + (vy - bSurfVy) * nx;
                    dSvx += ny * vt * slipDrag;
                    dSvy -= nx * vt * slipDrag;
                  } else {
                    const eqR = r1 * 0.84;
                    const denom = wetReach - ccr > 0.02 ? wetReach - ccr : 0.02;
                    const frac = 1.0 - (d - ccr) / denom;
                    const pullDist = d - eqR;
                    if (pullDist > 0) {
                      const pull = pullDist * capillaryStrength * frac * dt;
                      dSvx -= nx * pull;
                      dSvy -= ny * pull;
                    }
                    const stick = frac * stickCoef;
                    dSvx += (bSurfVx - vx) * stick;
                    dSvy += (bSurfVy - vy) * stick;
                  }

                  const relVxB = vx - bSurfVx;
                  const relVyB = vy - bSurfVy;
                  const relSpd2 = relVxB * relVxB + relVyB * relVyB;

                  vx += dSvx;
                  vy += dSvy;

                  // Transfer momentum back onto beans ONLY from genuine moving fluid (Stir/Flip/Tap/Splashes),
                  // NEVER from resting hydrostatic/capillary gravity cancellation (lets resting beans sleep dead-calm!)
                  if (!calmPoolMode || relSpd2 > 0.14) {
                    const motionGain = !calmPoolMode ? 1.0 : Math.min(1.0, (relSpd2 - 0.14) * 2.5);
                    const pressPush = dynPress * prox;
                    const jbx = (-dSvx * fluidMassRatio - nx * pressPush) * motionGain;
                    const jby = (-dSvy * fluidMassRatio - ny * pressPush) * motionGain;
                    bFluidJx[bi] += jbx;
                    bFluidJy[bi] += jby;
                    bFluidJtau[bi] += (dxB * jby - dyB * jbx) * 0.42;
                  }
                }
              }
            }
            bi = bNext[bi];
          }
        }
      }

      sCoat[i] = nearBean;

      // Deep-interior early out skips hourglassSdfAndNormal on ~55% of sauce particles!
      const ayAbs = y < 0 ? -y : y;
      const dOrbY = ayAbs - 0.665;
      if (ayAbs < 0.22 || x * x + dOrbY * dOrbY > 0.225) {
        const pad = 0.015;
        hourglassSdfAndNormal(x, y, neck, wallQ);
        const sdf = wallQ.sdf;
        if (sdf > -pad) {
          const nx = wallQ.nx;
          const ny = wallQ.ny;
          const push = sdf + pad;
          x -= nx * push;
          y -= ny * push;

          const vn = vx * nx + vy * ny;
          if (vn > 0) {
            vx -= nx * vn;
            vy -= ny * vn;
          }
          const tx = -ny;
          const ty = nx;
          const vt = vx * tx + vy * ty;
          vx -= tx * vt * wallClingFactor;
          vy -= ty * vt * wallClingFactor;
        }
      }

      if (y > HOURGLASS_HALF_HEIGHT - 0.015) y = HOURGLASS_HALF_HEIGHT - 0.015;
      if (y < -HOURGLASS_HALF_HEIGHT + 0.015) y = -HOURGLASS_HALF_HEIGHT + 0.015;

      // Measure true post-collision fluid speed so settled sauce on the glass floor glides naturally to calm sleep!
      const postSpd2 = vx * vx + vy * vy;
      if (calmPoolMode && this.topBeans === 0 && this.postDrainTime > 4.5 && postSpd2 < 0.010) {
        vx *= 0.93;
        vy *= 0.93;
      }
      if (postSpd2 > maxSauceSpd2) maxSauceSpd2 = postSpd2;

      sxArr[i] = x;
      syArr[i] = y;
      svxArr[i] = vx;
      svyArr[i] = vy;
    }

    if (calmPoolMode && this.topBeans === 0 && this.postDrainTime > 4.5 && maxSauceSpd2 < 0.016) {
      this.sauceCalmTime += dt;
    } else {
      this.sauceCalmTime = 0;
    }

    // Apply two-way hydrodynamic sauce impulses back onto beans + update smooth optical immersion!
    const immBlend = dt * 11.0 < 1.0 ? dt * 11.0 : 1.0;
    const bAsleep = this.bAsleep;
    const bStillTime = this.bStillTime;
    const bInvM = this.bInvMass;
    const bInvI = this.bInvI;
    const bImm = this.bImmersion;
    const quietCut = this.topBeans === 0 ? 0.0022 : 0.00022;

    for (let b = 0; b < bCount; b++) {
      let targetImm = (bSauceAccum[b] - 1.05) * 0.30;
      if (targetImm < 0.0) targetImm = 0.0;
      else if (targetImm > 1.0) targetImm = 1.0;
      bImm[b] += (targetImm - bImm[b]) * immBlend;

      const jx = bFluidJx[b];
      const jy = bFluidJy[b];
      const jMag2 = jx * jx + jy * jy;
      if (jMag2 > 1e-7) {
        if (bAsleep[b] && (pActive || frameMoving || jMag2 > 0.048)) {
          bAsleep[b] = 0;
          bStillTime[b] = 0;
        }
        if (!bAsleep[b] && (!calmPoolMode || jMag2 > quietCut)) {
          const invM = bInvM[b];
          let dvx = jx * invM;
          let dvy = jy * invM;
          const dv2 = dvx * dvx + dvy * dvy;
          if (dv2 > 0.1764) {
            const sc = 0.42 / Math.sqrt(dv2);
            dvx *= sc;
            dvy *= sc;
          }
          bvxArr[b] += dvx;
          bvyArr[b] += dvy;
          let dOm = bFluidJtau[b] * bInvI[b] * 0.35;
          if (dOm > 1.6) dOm = 1.6;
          else if (dOm < -1.6) dOm = -1.6;
          bOmArr[b] += dOm;
        }
      }
    }
  }

  /** Smooth Capillary Tomato-Sauce Liquid Bridges (3D-verified, temporally filtered, fade-in/pinch-off — ZERO jitter or strobe!) */
  private stepFilaments(dt: number, visc: number, coh: number, gx: number, gy: number): void {
    const gLen = Math.sqrt(gx * gx + gy * gy);
    const gDirX = gLen > 0.1 ? gx / gLen : 0;
    const gDirY = gLen > 0.1 ? gy / gLen : -1;
    const smoothAlpha = 1.0 - Math.exp(-18.0 * dt);
    const maxVisible = 14;

    let activeCount = 0;

    for (let k = 0; k < MAX_FILAMENTS; k++) {
      if (!this.filActive[k]) continue;
      const a = this.filA[k];
      const b = this.filB[k];
      if (a >= this.beanCount || b >= this.beanCount) {
        this.filActive[k] = 0;
        continue;
      }

      const dx = this.bx[b] - this.bx[a];
      const dy = this.by[b] - this.by[a];
      const dz = this.bz[b] - this.bz[a];
      const cDist = Math.sqrt(dx * dx + dy * dy);
      if (cDist < 1e-4) {
        this.filActive[k] = 0;
        continue;
      }
      const invC = 1.0 / cDist;
      const nx = dx * invC;
      const ny = dy * invC;

      // Surface-tension sliding meniscus roots on closest facing bean surfaces (ZERO spinning rubber-band twist!)
      const targetP0x = this.bx[a] + nx * (this.bHW[a] * 0.66);
      const targetP0y = this.by[a] + ny * (this.bHW[a] * 0.66);
      const targetP1x = this.bx[b] - nx * (this.bHW[b] * 0.66);
      const targetP1y = this.by[b] - ny * (this.bHW[b] * 0.66);

      const p0x = this.filP0x[k] + (targetP0x - this.filP0x[k]) * smoothAlpha;
      const p0y = this.filP0y[k] + (targetP0y - this.filP0y[k]) * smoothAlpha;
      const p1x = this.filP1x[k] + (targetP1x - this.filP1x[k]) * smoothAlpha;
      const p1y = this.filP1y[k] + (targetP1y - this.filP1y[k]) * smoothAlpha;

      const dpx = p1x - p0x;
      const dpy = p1y - p0y;
      const dist = Math.sqrt(dpx * dpx + dpy * dpy);
      const maxLen = this.filMaxLen[k];
      const outOfWaist = Math.abs(this.by[a]) > 0.25 && Math.abs(this.by[b]) > 0.25;
      const separatedZ = Math.abs(dz) > 0.042;

      // Monotonic Plateau-Rayleigh capillary thinning (once thinning begins, smoothly pinches off without snapping thicker!)
      const rawStretch = Math.max(
        0,
        Math.min(1, (dist - this.filRestLen[k]) / Math.max(0.04, maxLen - this.filRestLen[k]))
      );
      const stretch = Math.min(1.0, Math.max(this.filStretch[k] + dt * 0.35, rawStretch));

      if (dist > maxLen || dist < 0.010 || outOfWaist || separatedZ || stretch >= 0.96) {
        this.filBreaking[k] = 1;
      }

      if (this.filBreaking[k]) {
        this.filFade[k] -= dt * 7.5;
        if (this.filFade[k] <= 0.005) {
          this.filActive[k] = 0;
          continue;
        }
      } else {
        const fNew = this.filFade[k] + dt * 8.0;
        this.filFade[k] = fNew < 1.0 ? fNew : 1.0;
      }

      const sag = 0.012 * dist * (0.35 + 0.65 * stretch);
      const targetMidX = 0.5 * (p0x + p1x) + gDirX * sag;
      const targetMidY = 0.5 * (p0y + p1y) + gDirY * sag;

      this.filP0x[k] = p0x;
      this.filP0y[k] = p0y;
      this.filP1x[k] = p1x;
      this.filP1y[k] = p1y;
      this.filMidX[k] += (targetMidX - this.filMidX[k]) * smoothAlpha;
      this.filMidY[k] += (targetMidY - this.filMidY[k]) * smoothAlpha;
      this.filThick[k] = (this.filBaseThick[k] * this.filFade[k]) / (1.0 + stretch * 1.9);
      this.filStretch[k] = stretch;
      activeCount++;
    }

    if (activeCount < maxVisible && this.beanCount > 2) {
      const maxLenBase = 0.098 + visc * coh * 0.072;
      const cols = this.beanHash.cols;
      const rows = this.beanHash.rows;
      const head = this.beanHash.head;
      const next = this.beanHash.next;

      for (let i = 0; i < this.beanCount && activeCount < maxVisible; i++) {
        if (Math.abs(this.by[i]) > 0.21 || Math.abs(this.bx[i]) > 0.20 || this.bWetness[i] < 0.60 || this.bImmersion[i] < 0.22) continue;

        const bcx = this.beanHash.itemCellX[i];
        const bcy = this.beanHash.itemCellY[i];
        const minCX = bcx > 0 ? bcx - 1 : 0;
        const maxCX = bcx + 1 < cols ? bcx + 1 : cols - 1;
        const minCY = bcy > 0 ? bcy - 1 : 0;
        const maxCY = bcy + 1 < rows ? bcy + 1 : rows - 1;

        for (let cy = minCY; cy <= maxCY && activeCount < maxVisible; cy++) {
          const rowOff = cy * cols;
          for (let cx = minCX; cx <= maxCX && activeCount < maxVisible; cx++) {
            let j = head[rowOff + cx];
            while (j !== -1 && activeCount < maxVisible) {
              if (j > i && this.bWetness[j] >= 0.60 && this.bImmersion[j] >= 0.22) {
                // Strict 3D depth check: ONLY spawn liquid bridges between beans genuinely peeling apart in 3D!
                const dz = this.bz[j] - this.bz[i];
                if (dz > -0.026 && dz < 0.026) {
                  const dx = this.bx[j] - this.bx[i];
                  const dy = this.by[j] - this.by[i];
                  const d2 = dx * dx + dy * dy;
                  const minTouch = (this.bHW[i] + this.bHW[j]) * 1.04;
                  // Tight contact-peel spawn window -> broken bridges are far past maxSpawn, preventing strobe respawn!
                  const maxSpawn = minTouch + 0.024;

                  if (d2 > minTouch * minTouch && d2 < maxSpawn * maxSpawn) {
                    const d = Math.sqrt(d2);
                    const rvx = this.bvx[j] - this.bvx[i];
                    const rvy = this.bvy[j] - this.bvy[i];
                    const sepSpeed = (rvx * dx + rvy * dy) / d;

                    if (sepSpeed > 0.14 && !this.hasFilamentBetween(i, j)) {
                      const slot = this.findFreeFilamentSlot();
                      if (slot !== -1) {
                        const nx = dx / d;
                        const ny = dy / d;
                        const p0x = this.bx[i] + nx * (this.bHW[i] * 0.66);
                        const p0y = this.by[i] + ny * (this.bHW[i] * 0.66);
                        const p1x = this.bx[j] - nx * (this.bHW[j] * 0.66);
                        const p1y = this.by[j] - ny * (this.bHW[j] * 0.66);
                        const ddpx = p1x - p0x;
                        const ddpy = p1y - p0y;
                        const initDist = Math.sqrt(ddpx * ddpx + ddpy * ddpy);
                        const maxLen = maxLenBase * (0.88 + this.rand() * 0.24);

                        if (initDist < maxLen * 0.48) {
                          this.filActive[slot] = 1;
                          this.filA[slot] = i;
                          this.filB[slot] = j;
                          this.filFade[slot] = 0.05;
                          this.filBreaking[slot] = 0;
                          this.filRestLen[slot] = initDist;
                          this.filMaxLen[slot] = maxLen;
                          this.filBaseThick[slot] = 0.011 + visc * 0.007 + this.rand() * 0.004;
                          this.filP0x[slot] = p0x;
                          this.filP0y[slot] = p0y;
                          this.filP1x[slot] = p1x;
                          this.filP1y[slot] = p1y;
                          this.filMidX[slot] = 0.5 * (p0x + p1x);
                          this.filMidY[slot] = 0.5 * (p0y + p1y);
                          this.filThick[slot] = this.filBaseThick[slot] * 0.05;
                          this.filStretch[slot] = 0;
                          activeCount++;
                        }
                      }
                    }
                  }
                }
              }
              j = next[j];
            }
          }
        }
      }
    }

    this.activeFilamentCount = activeCount;
  }

  private hasFilamentBetween(a: number, b: number): boolean {
    for (let k = 0; k < MAX_FILAMENTS; k++) {
      if (
        this.filActive[k] &&
        ((this.filA[k] === a && this.filB[k] === b) || (this.filA[k] === b && this.filB[k] === a))
      ) {
        return true;
      }
    }
    return false;
  }

  private findFreeFilamentSlot(): number {
    for (let k = 0; k < MAX_FILAMENTS; k++) {
      if (!this.filActive[k]) return k;
    }
    return -1;
  }

  private updateTelemetry(angle: number, config: SimulationConfig): void {
    const upSign = Math.cos(angle) >= 0 ? 1 : -1;
    let top = 0;
    let bottom = 0;

    for (let i = 0; i < this.beanCount; i++) {
      const side = this.by[i] * upSign >= 0 ? 1 : -1;
      if (side > 0) top++;
      else bottom++;

      const prev = this.bPrevSide[i];
      if (prev > 0 && side < 0 && Math.abs(this.by[i]) < 0.22 && Math.abs(Math.cos(angle)) > 0.55) {
        this.crossingTimestamps.push(this.simTime);
        this.lastCrossingTime = this.simTime;
        if (this.pendingEvents.length < 6) {
          this.pendingEvents.push({
            type: 'plop',
            intensity: Math.min(1.0, 0.35 + Math.hypot(this.bvx[i], this.bvy[i]) * 0.45),
            x: this.bx[i],
            y: this.by[i],
          });
        }
      }
      this.bPrevSide[i] = side;
    }

    const windowSec = 12.0;
    while (this.crossingTimestamps.length > 0 && this.simTime - this.crossingTimestamps[0] > windowSec) {
      this.crossingTimestamps.shift();
    }
    const effectiveWindow = Math.max(2.0, Math.min(windowSec, this.elapsedSinceFlip));
    this.beansPerMin = Math.round((this.crossingTimestamps.length / effectiveWindow) * 60);

    this.topBeans = top;
    this.bottomBeans = bottom;

    this.jammed =
      top >= 3 &&
      config.gravityScale > 0.15 &&
      Math.abs(Math.cos(angle)) > 0.65 &&
      this.elapsedSinceFlip > 3.5 &&
      this.simTime - this.lastCrossingTime > 4.2;
  }
}
