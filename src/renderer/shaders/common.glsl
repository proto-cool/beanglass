// Shared Twin-Orb Analytic Geometry, Procedural Noise & PBR Optics Library

const float PI = 3.14159265359;
const float ORB_CENTER_Y = 0.665;
const float ORB_RADIUS = 0.520;
const float HG_HALF_H = 1.185;
const float HG_WALL = 0.033;

const float FBO_HALF_W = 0.84;
const float FBO_HALF_H = 1.36;

vec2 hgLocalToUV(vec2 p) {
  return vec2(p.x / (FBO_HALF_W * 2.0) + 0.5, p.y / (FBO_HALF_H * 2.0) + 0.5);
}

vec2 hgUVToLocal(vec2 uv) {
  return vec2((uv.x - 0.5) * (FBO_HALF_W * 2.0), (uv.y - 0.5) * (FBO_HALF_H * 2.0));
}

// Polynomial smooth min for organic liquid meniscus blending
float smin(float a, float b, float k) {
  float h = clamp(0.5 + 0.5 * (b - a) / max(k, 1e-5), 0.0, 1.0);
  return mix(b, a, h) - k * h * (1.0 - h);
}

// Exact tangent concave fillet circle parameters: returns vec2(Rf, Xf)
vec2 twinOrbFillet(float neckRadius) {
  float n = clamp(neckRadius, 0.048, 0.245);
  float Rf = (ORB_CENTER_Y * ORB_CENTER_Y + n * n - ORB_RADIUS * ORB_RADIUS) / (2.0 * (ORB_RADIUS - n));
  return vec2(Rf, n + Rf);
}

// Exact mirror of src/geometry/hourglass.ts:
// Exact parallel tangent-circle Euclidean SDF (0.0e+00 tangency error everywhere!)
float sdHourglassInterior(vec2 p, float neckRadius) {
  vec2 fil = twinOrbFillet(neckRadius);
  float Rf = fil.x;
  float Xf = fil.y;
  vec2 ap = abs(p);
  if (ORB_CENTER_Y * ap.x + Xf * ap.y < ORB_CENTER_Y * Xf) {
    return Rf - length(vec2(ap.x - Xf, ap.y));
  }
  return length(vec2(ap.x, ap.y - ORB_CENTER_Y)) - ORB_RADIUS;
}

// Exact analytic outward wall normal (100% smooth across y = 0 and across tangent join rays!)
vec2 hourglassNormal(vec2 p, float neckRadius) {
  vec2 fil = twinOrbFillet(neckRadius);
  float Xf = fil.y;
  vec2 ap = abs(p);
  if (ORB_CENTER_Y * ap.x + Xf * ap.y < ORB_CENTER_Y * Xf) {
    float sx = p.x >= 0.0 ? 1.0 : -1.0;
    vec2 d = vec2(p.x - sx * Xf, p.y);
    float len = length(d);
    return len > 1e-6 ? -d / len : vec2(sx, 0.0);
  }
  float sy = p.y >= 0.0 ? 1.0 : -1.0;
  vec2 d = vec2(p.x, p.y - sy * ORB_CENTER_Y);
  float len = length(d);
  return len > 1e-6 ? d / len : vec2(0.0, sy);
}

// Exact 100% seam-free 3D surface-of-revolution outer profile: returns vec2(rOut, drOut_dy)
// Uses exact parallel outer circles (R_out = R + HG_WALL, Rf_out = Rf - HG_WALL)
// Value AND first derivative match to machine precision at |y| = yt_out, y = 0, and y = +/- C!
vec2 twinOrbOuterProfile(float y, float neckRadius) {
  vec2 fil = twinOrbFillet(neckRadius);
  float Rfo = fil.x - HG_WALL;
  float Xf = fil.y;
  float Ro = ORB_RADIUS + HG_WALL;
  float yt = ORB_CENTER_Y * Rfo / (Ro + Rfo);
  float a = abs(y);

  if (a <= yt) {
    float q = sqrt(max(1e-5, Rfo * Rfo - y * y));
    return vec2(Xf - q, y / q);
  }
  float maxH = ORB_CENTER_Y + Ro;
  if (a >= maxH) return vec2(0.0, 0.0);
  float dy = a - ORB_CENTER_Y;
  float r = sqrt(max(1e-6, Ro * Ro - dy * dy));
  float drda = -dy / r;
  return vec2(r, y >= 0.0 ? drda : -drda);
}

// Exact 100% seam-free 3D surface-of-revolution normal for the tangent-circle twin orbs!
// Shared between studio.frag (glass optics) and interior.frag/submerged.frag (true 3D spherical bulb lighting!)
vec3 evalTwinOrbNormal(vec2 p, float neckRadius) {
  vec2 prof = twinOrbOuterProfile(p.y, neckRadius);
  float rOut = max(prof.x, 0.005);
  float drOut = prof.y;
  float zSq = max(0.0006, rOut * rOut - p.x * p.x);
  return normalize(vec3(p.x, -rOut * drOut, sqrt(zSq)));
}

// Exact mirror of hourglassZHalf in src/geometry/hourglass.ts:
// 3D oblate interior half-depth Z_wall(x, y) for continuous Beer-Lambert depth behind the curved front glass!
float evalHourglassZHalf(vec2 p, float neckRadius) {
  vec2 fil = twinOrbFillet(neckRadius);
  float Rf = fil.x;
  float Xf = fil.y;
  float yt = ORB_CENTER_Y * Rf / (ORB_RADIUS + Rf);
  float a = abs(p.y);
  float r = 0.0;
  if (a <= yt) {
    r = Xf - sqrt(max(1e-6, Rf * Rf - a * a));
  } else if (a < HG_HALF_H) {
    float dy = a - ORB_CENTER_Y;
    r = sqrt(max(0.0, ORB_RADIUS * ORB_RADIUS - dy * dy));
  }
  float zSq = r * r - p.x * p.x;
  if (zSq <= 0.0) return 0.0;
  float neckW = exp(-(p.y * p.y) * 17.361111);
  return sqrt(zSq) * (0.215 + 0.50 * neckW);
}

// --- Smooth Hash & Procedural Noise ---

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

vec2 hash22(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
}

float valueNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash12(i);
  float b = hash12(i + vec2(1.0, 0.0));
  float c = hash12(i + vec2(0.0, 1.0));
  float d = hash12(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

float fbm3(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
  for (int i = 0; i < 3; i++) {
    v += a * valueNoise(p);
    p = rot * p * 2.04 + vec2(13.7, 9.2);
    a *= 0.5;
  }
  return v;
}

float fbm4(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
  for (int i = 0; i < 4; i++) {
    v += a * valueNoise(p);
    p = rot * p * 2.03 + vec2(17.1, 11.4);
    a *= 0.5;
  }
  return v;
}

float ridgeNoise(vec2 p) {
  float n = valueNoise(p);
  float r = 1.0 - abs(n * 2.0 - 1.0);
  return r * r;
}

// Fast Worley/Voronoi distance to nearest feature point (for micro-bubbles & skin blisters)
vec2 voronoi2D(vec2 p) {
  vec2 n = floor(p);
  vec2 f = fract(p);
  float minD = 8.0;
  float id = 0.0;
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      vec2 g = vec2(float(i), float(j));
      vec2 o = hash22(n + g);
      vec2 r = g + o - f;
      float d = dot(r, r);
      if (d < minD) {
        minD = d;
        id = hash12(n + g + vec2(5.1, 19.3));
      }
    }
  }
  return vec2(sqrt(minD), id);
}

// --- Physically Based Studio Optics ---

float schlickFresnel(float cosTheta, float f0) {
  return f0 + (1.0 - f0) * pow(clamp(1.0 - cosTheta, 0.0, 1.0), 5.0);
}

float ggxNDF(float NoH, float roughness) {
  float a = max(roughness * roughness, 0.002);
  float a2 = a * a;
  float d = (NoH * NoH) * (a2 - 1.0) + 1.0;
  return a2 / (PI * d * d + 1e-5);
}

// Polynomial smooth max for continuous liquid meniscus bridging between beans & sauce!
float smax(float a, float b, float k) {
  return -smin(-a, -b, k);
}

// Evaluates ultra-crisp, jewel-like compact studio softboxes in TRUE WORLD-LOCKED studio coordinates!
// Using worldUpLocal ensures reflections stay 100% physically locked to the studio lights at 0°, 34°, 90°, AND 180° flip!
vec3 evalStudioEnvReflection(vec3 R, vec3 L, vec2 worldUpLocal, float roughness) {
  // Project local reflection & light vectors back into world-up-aligned camera basis (worldRight, worldUp, +Z)
  vec2 wU = normalize(worldUpLocal + vec2(0.0, 1e-5));
  vec2 wR = vec2(wU.y, -wU.x);
  vec3 Rw = vec3(dot(R.xy, wR), dot(R.xy, wU), R.z);
  vec3 Lw = normalize(vec3(dot(L.xy, wR), dot(L.xy, wU), L.z));

  vec3 right = normalize(cross(vec3(0.0, 1.0, 0.0), Lw) + vec3(0.001, 0.0, 0.0));
  vec3 up = normalize(cross(Lw, right));

  // Primary jewel-like off-axis window softbox (compact ~12 deg -> crisp pure-white highlight, zero broad plastic wash!)
  float u = dot(Rw, right);
  float v = dot(Rw, up);
  float w = dot(Rw, Lw);
  float ellip = length(vec2(u / (0.115 + roughness * 0.16), v / (0.175 + roughness * 0.18)));
  float keyPanel = smoothstep(1.0 + 0.12 + roughness * 0.42, 0.62 - roughness * 0.10, ellip) * smoothstep(0.06, 0.34, w);

  // Compact secondary diagonal studio reflector catching concave liquid saddles & opposite bean shoulders
  vec3 oppDir = normalize(vec3(-Lw.x * 0.78 + 0.22, 0.42, 0.78));
  float oppDot = max(dot(Rw, oppDir), 0.0);
  float oppPanel = smoothstep(0.955 - roughness * 0.14, 0.988 - roughness * 0.04, oppDot);

  // Tiny off-axis overhead pinpoint bounce (always pitched up in TRUE WORLD SPACE -> NEVER hits flat sauce at 180° flip!)
  vec3 pinDir = normalize(vec3(Lw.x * 0.44, max(0.32, Lw.y * 0.36 + 0.26), 0.84));
  float pinDot = max(dot(Rw, pinDir), 0.0);
  float pinGlint = smoothstep(0.964 - roughness * 0.12, 0.990 - roughness * 0.03, pinDot);

  vec3 warmWhite = vec3(1.0, 0.985, 0.96);
  vec3 crispWhite = vec3(0.96, 0.98, 1.0);
  return warmWhite * (keyPanel * 8.2 + pinGlint * 6.2)
       + crispWhite * (oppPanel * 4.0);
}

// ACES Filmic Tone Mapping (Narkowicz fit)
vec3 acesToneMap(vec3 x) {
  const float a = 2.51;
  const float b = 0.03;
  const float c = 2.43;
  const float d = 0.59;
  const float e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
}
