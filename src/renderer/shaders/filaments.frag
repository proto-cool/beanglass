// Crisp tapered liquid-bridge quadratic-Bezier filament fragment shader
// Outputs additive (thickness, normal.x * thickness, normal.y * thickness, stretch * thickness)

in vec2 vPos;
in vec2 vP0;
in vec2 vP1;
in vec2 vMid;
in float vThick;
in float vStretch;

uniform float uNeckRadius;

layout(location = 0) out vec4 outFilament;

vec2 evalBezier(vec2 p0, vec2 m, vec2 p1, float t) {
  float it = 1.0 - t;
  return it * it * p0 + 2.0 * it * t * m + t * t * p1;
}

void main() {
  if (sdHourglassInterior(vPos, uNeckRadius) > 0.012) discard;

  // Fast coarse-to-fine closest point along quadratic Bezier catenary
  float bestT = 0.5;
  float bestD2 = 1e9;
  const int STEPS = 10;
  for (int i = 0; i <= STEPS; i++) {
    float t = float(i) / float(STEPS);
    vec2 bp = evalBezier(vP0, vMid, vP1, t);
    vec2 d = vPos - bp;
    float d2 = dot(d, d);
    if (d2 < bestD2) {
      bestD2 = d2;
      bestT = t;
    }
  }

  // 2 binary-refinement steps for silky smooth subpixel curve continuity
  float stepHalf = 0.5 / float(STEPS);
  for (int r = 0; r < 2; r++) {
    float tL = max(0.0, bestT - stepHalf);
    float tR = min(1.0, bestT + stepHalf);
    vec2 dL = vPos - evalBezier(vP0, vMid, vP1, tL);
    vec2 dR = vPos - evalBezier(vP0, vMid, vP1, tR);
    float d2L = dot(dL, dL);
    float d2R = dot(dR, dR);
    if (d2L < bestD2) { bestD2 = d2L; bestT = tL; }
    if (d2R < bestD2) { bestD2 = d2R; bestT = tR; }
    stepHalf *= 0.5;
  }

  vec2 closest = evalBezier(vP0, vMid, vP1, bestT);
  vec2 offset = vPos - closest;
  float dist = length(offset);

  // Authentic viscous necking profile: flared meniscus roots at both beans, slender taut waist in center!
  float uCenter = abs(bestT * 2.0 - 1.0); // 0 at center, 1 at roots
  float localRad = vThick * (0.76 + 1.85 * pow(uCenter, 2.2));
  // Smooth snap-thinning & smooth fade-in/out when vThick ramps down -> zero 1-frame strobe pops!
  float snapFade = smoothstep(1.0, 0.48, vStretch);
  float thinFade = smoothstep(0.0010, 0.0052, vThick);
  localRad *= (0.48 + 0.52 * snapFade);

  if (dist >= localRad) discard;

  float radial = dist / max(localRad, 1e-5);
  // Smooth 3D cylindrical cross-section thickness & soft feathered anti-aliasing
  float cylH = sqrt(max(0.0, 1.0 - radial * radial));
  float aa = smoothstep(1.0, 0.62, radial);
  float w = cylH * aa * snapFade * thinFade * 0.85;

  vec2 nXY = (dist > 1e-5) ? (offset / dist) * radial : vec2(0.0);
  outFilament = vec4(w, nXY.x * w, nXY.y * w, vStretch * w);
}
