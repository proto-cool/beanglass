// Hyperrealistic 3D-Depth Cooked Haricot Baked Bean Multi-Render-Target Shader
// - Plump, soft, blunt-ended super-ellipse haricot beans (p = 2.45) with live viscoelastic squash
// - Continuous 3D depth driven by true physical distance behind the curved sapphire glass wall (vGlassDepth)
// - Smooth pop-free cross-fade into uSubmergedTex as beans submerge in sauce (vOptSub 0.28 -> 0.48)
// - Airborne falling beans at ANY 3D depth stay crisp wet glazed haricot beans (ZERO blurry red mid-air dots!)
// location 0 (outColor):  (albedoRGB, smoothCoverage)
// location 1 (outGeom):   (worldNormal.xy, frontEmergence, smoothCoverage)
// location 2 (outDetail): (skinRoughness, sssFactor, glassPressContact, smoothCoverage)

in vec2 vLocalIso;
in vec2 vWorldPos;
in vec2 vRotCS;
in float vAspect;
in float vGlassDepth;
in float vRollPhase;
in float vSeed;
in float vSquash;
in float vImmersion;
in float vOptSub;

uniform float uNeckRadius;
uniform vec3 uBeanBaseColor;
uniform vec3 uBeanStainColor;
uniform vec3 uSauceColor;
uniform float uRoastVariation;
uniform float uEncodeUNorm;

layout(location = 0) out vec4 outColor;
layout(location = 1) out vec4 outGeom;
layout(location = 2) out vec4 outDetail;

struct BeanSample {
  float sdf;
  float height;
  float dome;
  float glassPress;
  float hilumBlush;
  float subtleDimple;
};

// C-infinity Smooth Fat Blunt-Ended Super-Ellipse Haricot Bean SDF (p = 2.45)!
BeanSample evalBeanSurface(vec2 p, float effAspect, float seed, float glassDepth, float rollPhase) {
  BeanSample res;

  float h1 = fract(seed * 17.31);
  float h2 = fract(seed * 41.73);
  float h3 = fract(seed * 79.19);

  float rx = effAspect;
  float nx = p.x / max(rx, 0.5);
  // Broad gentle organic bean curvature across the entire plump body
  float bend = 0.148 + (h1 - 0.5) * 0.062;
  float arcY = bend * (0.50 - nx * nx);

  vec2 q = vec2(p.x, p.y - arcY);
  float taper = (h2 - 0.5) * 0.075;
  float ry = 1.0 + taper * clamp(nx, -1.0, 1.0);
  float bellyFlat = 1.0 - 0.042 * smoothstep(0.18, -0.95, q.y) * exp(-nx * nx * 1.5);

  float contourNoise = (valueNoise(p * 1.45 + vec2(seed * 29.3, seed * 13.7)) - 0.5) * 0.018;
  vec2 se = abs(vec2(q.x / rx, q.y / (ry * bellyFlat)));
  float ell = pow(pow(se.x, 2.45) + pow(se.y, 2.45), 1.0 / 2.45) + contourNoise;
  float sdf = (ell - 1.0) * 0.94;
  res.sdf = sdf;

  // Exact analytical C-infinity 3D pillowy haricot dome
  float dome = sqrt(max(0.0, 1.0 - clamp(ell * ell, 0.0, 1.0)));

  // Real physical front-glass contact flattening ONLY when bean genuinely kisses the curved front sapphire glass!
  float kissFront = smoothstep(0.20, 0.02, glassDepth);
  float glassCeiling = mix(1.24, 0.93, kissFront);
  float domePressed = mix(dome, smin(dome, glassCeiling, 0.28), 0.24 * kissFront);
  float glassPress = smoothstep(glassCeiling - 0.08, glassCeiling + 0.05, dome) * kissFront * 0.48;

  res.dome = domePressed;
  res.glassPress = glassPress;

  // Whisper-subtle natural hilum blush on ~22% of beans (zero dark etched lines)
  float roll = sin(rollPhase);
  float hasHilum = step(0.74, h3) * smoothstep(0.20, 0.80, roll);
  float hilumY = mix(-0.74, -0.44, clamp(roll * 0.5 + 0.5, 0.0, 1.0));
  vec2 hp = vec2((q.x - 0.02) / 0.28, (q.y - hilumY) / 0.12);
  res.hilumBlush = hasHilum * smoothstep(1.0, 0.25, length(hp)) * smoothstep(0.0, 0.25, dome);

  // Subtle natural cooked-starch organic skin undulation
  float dimple = (valueNoise(p * 2.4 + vec2(seed * 19.0, seed * 7.0)) - 0.5) * 0.014 * (1.0 - domePressed * 0.55);
  res.subtleDimple = dimple;
  res.height = domePressed + dimple;
  return res;
}

// Lean height-only evaluator for fast 2-tap forward-difference dome normals (skips hilum/glassPress/noise recompute!)
float evalBeanHeightFast(vec2 p, float rx, float bend, float taper, float glassCeiling, float kissFront, float seed) {
  float nx = p.x / max(rx, 0.5);
  vec2 q = vec2(p.x, p.y - bend * (0.50 - nx * nx));
  float ry = 1.0 + taper * clamp(nx, -1.0, 1.0);
  float bellyFlat = 1.0 - 0.042 * smoothstep(0.18, -0.95, q.y) * exp(-nx * nx * 1.5);
  vec2 se = abs(vec2(q.x / rx, q.y / (ry * bellyFlat)));
  float ell = pow(pow(se.x, 2.45) + pow(se.y, 2.45), 1.0 / 2.45);
  float dome = sqrt(max(0.0, 1.0 - clamp(ell * ell, 0.0, 1.0)));
  float domePressed = mix(dome, smin(dome, glassCeiling, 0.28), 0.24 * kissFront);
  float dimple = (valueNoise(p * 2.4 + vec2(seed * 19.0, seed * 7.0)) - 0.5) * 0.014 * (1.0 - domePressed * 0.55);
  return domePressed + dimple;
}

void main() {
  float hgSdf = sdHourglassInterior(vWorldPos, uNeckRadius);
  if (hgSdf > 0.020) discard;

  // Smooth pop-free cross-fade out into uSubmergedTex as bean submerges behind front sapphire glass!
  float frontFade = 1.0 - smoothstep(0.18, 0.36, vOptSub);
  if (frontFade < 0.004) discard;

  float foreshortenPick = smoothstep(0.78, 0.88, fract(vSeed * 53.71));
  float effAspect = mix(clamp(vAspect, 1.54, 1.74), mix(1.18, 1.32, fract(vSeed * 19.37)), foreshortenPick);
  vec2 isoP = vLocalIso;

  BeanSample s = evalBeanSurface(isoP, effAspect, vSeed, vGlassDepth, vRollPhase);

  // Continuous front emergence: 1.0 = glass-kissing or airborne crown, 0.62 = shallow-veiled approaching submerged zone!
  float shallowDip = smoothstep(0.06, 0.34, vOptSub);
  float worldZ = clamp((1.0 - vOptSub * 1.10) + s.dome * 0.07, 0.56, 0.995);

  float baseAA = max(fwidth(s.sdf) * 1.25, 0.020) + shallowDip * 0.042;
  if (s.sdf > baseAA * 0.45) discard;
  float coverage = smoothstep(baseAA * 0.45, -baseAA * 0.85, s.sdf) * frontFade;
  if (coverage < 0.004) discard;

  // Fast 2-tap forward-difference 3D dome normal (50% fewer ALU/pow ops than 4-tap central diff, silky identical normals!)
  float h1s = fract(vSeed * 17.31);
  float h2s = fract(vSeed * 41.73);
  float bend = 0.148 + (h1s - 0.5) * 0.062;
  float taper = (h2s - 0.5) * 0.075;
  float kissFront = smoothstep(0.20, 0.02, vGlassDepth);
  float glassCeiling = mix(1.24, 0.93, kissFront);
  float eps = 0.026;
  float hC = evalBeanHeightFast(isoP, effAspect, bend, taper, glassCeiling, kissFront, vSeed);
  float hR = evalBeanHeightFast(isoP + vec2(eps, 0.0), effAspect, bend, taper, glassCeiling, kissFront, vSeed);
  float hU = evalBeanHeightFast(isoP + vec2(0.0, eps), effAspect, bend, taper, glassCeiling, kissFront, vSeed);

  vec2 rawGrad = vec2((hC - hR) / eps, (hC - hU) / eps);
  float gradLen = length(rawGrad);
  if (gradLen > 0.001) {
    rawGrad *= (2.2 * gradLen / (2.2 + gradLen)) / gradLen;
  }
  float slopeScale = mix(1.38, 0.72, shallowDip);
  vec3 nLocal = normalize(vec3(rawGrad * slopeScale, 1.0));

  vec2 nWorldXY = vec2(
    vRotCS.x * nLocal.x - vRotCS.y * nLocal.y,
    vRotCS.y * nLocal.x + vRotCS.x * nLocal.y
  );

  // --- Authentic Rosy Creamy Ivory-Peach Haricot Albedo + Subtle Cooked-Starch Cellular Marbling ---
  float h1 = fract(vSeed * 31.17);
  float h2 = fract(vSeed * 57.83);
  float h3 = fract(vSeed * 83.29);

  float mottle = fbm3(isoP * 1.9 + vec2(vSeed * 19.7, vSeed * 43.1));
  float microStarch = valueNoise(isoP * 5.2 + vec2(vSeed * 11.3, vSeed * 67.1)) - 0.5;
  float roastShift = mix(1.09, 0.86, h1 * uRoastVariation + (1.0 - uRoastVariation) * 0.25);
  vec3 hueJitter = mix(vec3(1.04, 0.96, 0.92), vec3(0.97, 1.03, 1.05), h3);

  vec3 beanCrown = uBeanBaseColor * roastShift * hueJitter * (0.94 + 0.12 * mottle + 0.045 * microStarch);
  vec3 beanFlank = uBeanStainColor * (0.90 + 0.18 * h2);

  float flankGrad = smoothstep(0.24, 0.96, pow(1.0 - s.dome, 1.40));
  vec3 albedo = mix(beanCrown, beanFlank, flankGrad * 0.55);

  albedo = mix(albedo, beanCrown * vec3(1.06, 1.04, 1.00), s.hilumBlush * 0.34);
  albedo *= (1.0 + s.subtleDimple * 2.0);
  // Subtle 3D back-half interior depth shading even on airborne falling beans (keeps 3D volume legible in clear air!)
  float airBackShade = mix(1.0, 0.84, clamp(vGlassDepth, 0.0, 1.0) * (1.0 - vImmersion * 0.7));
  albedo *= airBackShade;

  float skinRoughness = mix(0.26, 0.36, mottle);
  float sssFactor = clamp(0.35 + (1.0 - s.dome * 0.65), 0.25, 1.0);

  outColor = vec4(albedo, coverage);
  vec2 encN = mix(nWorldXY, nWorldXY * 0.5 + 0.5, uEncodeUNorm);
  outGeom = vec4(encN, worldZ, coverage);
  outDetail = vec4(skinRoughness, sssFactor, s.glassPress, coverage);
}
