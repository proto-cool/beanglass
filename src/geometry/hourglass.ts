/**
 * Shared Exact Tangent-Circle Twin-Orb Geometry (Marc Newson / Liquid-Metaball Silhouette):
 * - Two pure spherical orbs of radius ORB_RADIUS centered at (0, +/- ORB_CENTER_Y)
 * - Joined seamlessly by two exact external tangent concave waist circles at (+/- X_f, 0)
 *   of radius R_f = (C^2 + neck^2 - R^2) / (2 * (R - neck)).
 * - Exact parallel outer glass wall at R_out = R + WALL, R_f_out = R_f - WALL (0.0e+00 tangency error!).
 * - Zero allocations in hot physics inner loops via cached scalar fillet invariants.
 * Mirrored 1:1 in `src/renderer/shaders/common.glsl`.
 */

export const ORB_CENTER_Y = 0.665;
export const ORB_RADIUS = 0.520;
export const HOURGLASS_HALF_HEIGHT = ORB_CENTER_Y + ORB_RADIUS; // 1.185
export const HOURGLASS_WALL_THICKNESS = 0.033;

/** Interior FBO local coordinate bounds */
export const FBO_HALF_W = 0.84;
export const FBO_HALF_H = 1.36;

export const NECK_MIN = 0.048;
export const NECK_MAX = 0.245;

// Zero-allocation scalar cache for hot physics wall queries
let _cachedNeck = -1;
let _Rf = 0.23;
let _Xf = 0.345;
let _yt = 0.201;

function syncFilletCache(neckRadius: number): void {
  const n = neckRadius < NECK_MIN ? NECK_MIN : neckRadius > NECK_MAX ? NECK_MAX : neckRadius;
  if (n === _cachedNeck) return;
  _cachedNeck = n;
  _Rf = (ORB_CENTER_Y * ORB_CENTER_Y + n * n - ORB_RADIUS * ORB_RADIUS) / (2.0 * (ORB_RADIUS - n));
  _Xf = n + _Rf;
  _yt = (ORB_CENTER_Y * _Rf) / (ORB_RADIUS + _Rf);
}

/** Zero-allocation horizontal interior half-width r(y) for hot physics loops */
export function hourglassRadius(y: number, neckRadius: number): number {
  syncFilletCache(neckRadius);
  const a = y < 0 ? -y : y;
  if (a <= _yt) {
    const q2 = _Rf * _Rf - a * a;
    return _Xf - Math.sqrt(q2 > 1e-6 ? q2 : 1e-6);
  }
  if (a >= HOURGLASS_HALF_HEIGHT) return 0.0;
  const dy = a - ORB_CENTER_Y;
  const r2 = ORB_RADIUS * ORB_RADIUS - dy * dy;
  return r2 > 0.0 ? Math.sqrt(r2) : 0.0;
}

/** Exact horizontal interior half-width r(y) and slope dr/dy of the tangent-circle twin orbs */
export function hourglassProfile(y: number, neckRadius: number): { r: number; drdy: number } {
  syncFilletCache(neckRadius);
  const a = Math.abs(y);

  if (a <= _yt) {
    const q = Math.sqrt(Math.max(1e-6, _Rf * _Rf - a * a));
    return { r: _Xf - q, drdy: y / q };
  }
  if (a >= HOURGLASS_HALF_HEIGHT) {
    return { r: 0.0, drdy: 0.0 };
  }
  const dy = a - ORB_CENTER_Y;
  const r = Math.sqrt(Math.max(0.0, ORB_RADIUS * ORB_RADIUS - dy * dy));
  const drda = -dy / Math.max(r, 1e-4);
  return { r, drdy: y >= 0 ? drda : -drda };
}

/**
 * Exact 3D oblate twin-orb interior half-depth Z_wall(x, y):
 * - Zero heap allocations (uses hourglassRadius instead of allocating {r, drdy}!)
 * - Orb centers hold ~2.5–3 interlocking 3D layers of beans (front glass-kissing -> mid amber -> deep russet)
 * - Tapers smoothly to 0 along the curved outer glass silhouette |x| -> r(y)
 * - Smoothly funnels into a sleek single-file 3D bore through the narrowing waist
 * Mirrored 1:1 as `evalHourglassZHalf` in `src/renderer/shaders/common.glsl`.
 */
export function hourglassZHalf(x: number, y: number, neckRadius: number): number {
  const r = hourglassRadius(y, neckRadius);
  const r2 = r * r;
  const x2 = x * x;
  if (x2 >= r2) return 0.0;
  const zSphere = Math.sqrt(r2 - x2);
  const neckW = Math.exp(-(y * y) * 17.361111); // 1 / 0.24^2
  const zFlatten = 0.215 + 0.50 * neckW;
  return zSphere * zFlatten;
}

/** Exact Euclidean signed distance to the interior twin-orb glass cavity (zero allocations) */
export function sdHourglassInterior(x: number, y: number, neckRadius: number): number {
  syncFilletCache(neckRadius);
  const ax = x < 0 ? -x : x;
  const ay = y < 0 ? -y : y;

  if (ORB_CENTER_Y * ax + _Xf * ay < ORB_CENTER_Y * _Xf) {
    const dx = ax - _Xf;
    return _Rf - Math.sqrt(dx * dx + ay * ay);
  }
  const dy = ay - ORB_CENTER_Y;
  return Math.sqrt(ax * ax + dy * dy) - ORB_RADIUS;
}

/** Exact analytic SDF + outward unit normal (zero allocations, zero seams!) */
export function hourglassSdfAndNormal(
  x: number,
  y: number,
  neckRadius: number,
  out: { sdf: number; nx: number; ny: number }
): void {
  syncFilletCache(neckRadius);
  const ax = x < 0 ? -x : x;
  const ay = y < 0 ? -y : y;

  if (ORB_CENTER_Y * ax + _Xf * ay < ORB_CENTER_Y * _Xf) {
    const sx = x >= 0 ? 1.0 : -1.0;
    const dx = x - sx * _Xf;
    const d = Math.sqrt(dx * dx + y * y);
    out.sdf = _Rf - d;
    if (d > 1e-7) {
      const inv = -1.0 / d;
      out.nx = dx * inv;
      out.ny = y * inv;
    } else {
      out.nx = sx;
      out.ny = 0;
    }
    return;
  }

  const sy = y >= 0 ? 1.0 : -1.0;
  const dy = y - sy * ORB_CENTER_Y;
  const d = Math.sqrt(x * x + dy * dy);
  out.sdf = d - ORB_RADIUS;
  if (d > 1e-7) {
    const inv = 1.0 / d;
    out.nx = x * inv;
    out.ny = dy * inv;
  } else {
    out.nx = 0;
    out.ny = sy;
  }
}
