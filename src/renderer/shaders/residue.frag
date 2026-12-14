// Smart Physical Thin-Film Glass Smearing & Dewetting Buffer (Beanglass 5026):
// R = Continuous thin-film tomato glaze thickness (advected by smear velocity + curved gravity meander, thins & dewets cleanly!)
// G = Surface-tension capillary teardrop beads & organic curved trail heads
// B = Warmth-driven inner-glass steam condensation mist (wiped crystal-clear by sliding beans & sauce)
// A = Fresh wet-gloss memory (keeps freshly smeared glass gleaming before draining)

in vec2 vUv;

uniform sampler2D uPrevResidue;
uniform sampler2D uSauceField;
uniform sampler2D uBeanGeom;
uniform vec2 uGravityLocal;
uniform float uDt;
uniform float uViscosity;
uniform float uWarmth;
uniform float uNeckRadius;
uniform float uTime;

layout(location = 0) out vec4 outResidue;

void main() {
  vec2 p = hgUVToLocal(vUv);
  float sdf = sdHourglassInterior(p, uNeckRadius);
  if (sdf > 0.012) {
    outResidue = vec4(0.0);
    return;
  }

  vec4 prev = texture(uPrevResidue, vUv);
  vec4 sauceSample = texture(uSauceField, vUv);
  vec4 beanG = texture(uBeanGeom, vUv);

  float gLen = length(uGravityLocal);
  vec2 gDir = gLen > 0.05 ? uGravityLocal / gLen : vec2(0.0, -1.0);
  vec2 perpDir = vec2(-gDir.y, gDir.x);

  // Smooth isotropic organic dewetting landscape (NO stretched vertical barcode stripes!)
  // Subtle curved meander follows spherical glass topography & microscopic surface energy variations
  float dewetMacro = fbm3(p * 4.4 + vec2(1.7, -2.3));
  float dewetMid = fbm3(p * 10.5 + vec2(-4.2, 6.1));
  float meander = (valueNoise(p * 6.5 + vec2(3.1, 1.9)) - 0.5) * 0.42;

  // Curved glass wall gravity tangent: sauce slides cleanly off the steep sapphire shoulders!
  vec2 wNorm = hourglassNormal(p, uNeckRadius);
  vec2 glassTang = gDir - wNorm * dot(gDir, wNorm);
  float rimSlopeBoost = smoothstep(-0.22, -0.02, sdf);
  vec2 slideDir = normalize(mix(gDir, length(glassTang) > 0.05 ? normalize(glassTang) : gDir, rimSlopeBoost * 0.65) + perpDir * meander);

  // Local bean/sauce shear velocity for authentic directional smearing when sliding, tilting, or stirring!
  float sauceRaw = sauceSample.r;
  vec2 localVel = sauceRaw > 0.14 ? clamp(sauceSample.gb / max(sauceRaw, 0.14), vec2(-2.2), vec2(2.2)) : vec2(0.0);

  // --- 1. Thin-Film Advection (Cubic lubrication speed ~ h^2: thick smears slide down fast, thin films cling briefly then dewet!) ---
  float hPrev = prev.r;
  float viscDenom = 0.55 + uViscosity * 1.85;
  float filmCreep = (gLen / 12.0) * (0.14 + 1.35 * hPrev * hPrev) / viscDenom;
  vec2 flowStepLocal = -(slideDir * filmCreep + localVel * 0.28) * uDt * 0.34;
  vec2 advUV = vUv + vec2(flowStepLocal.x / (FBO_HALF_W * 2.0), flowStepLocal.y / (FBO_HALF_H * 2.0));
  vec4 adv = texture(uPrevResidue, clamp(advUV, vec2(0.002), vec2(0.998)));

  // Minimal lateral blur keeps organic watercolor smear boundaries crisp instead of a Gaussian fog cloud!
  vec2 tStep = vec2(1.0 / (FBO_HALF_W * 2.0), 1.0 / (FBO_HALF_H * 2.0)) * 0.007;
  float nL = texture(uPrevResidue, clamp(advUV + vec2(-tStep.x, 0.0), vec2(0.002), vec2(0.998))).r;
  float nR = texture(uPrevResidue, clamp(advUV + vec2( tStep.x, 0.0), vec2(0.002), vec2(0.998))).r;
  float nU = texture(uPrevResidue, clamp(advUV + vec2(0.0,  tStep.y), vec2(0.002), vec2(0.998))).r;
  float nD = texture(uPrevResidue, clamp(advUV + vec2(0.0, -tStep.y), vec2(0.002), vec2(0.998))).r;
  float smoothFilm = adv.r * 0.84 + (nL + nR + nU + nD) * 0.04;

  float film = mix(hPrev, smoothFilm, 0.72);

  // Hydrophobic sapphire-glass dewetting: thin films retract organically into smooth curved patches & clear crystal glass!
  float dewetBias = smoothstep(0.26, 0.76, dewetMacro * 0.68 + dewetMid * 0.32);
  float thinBreakup = smoothstep(0.32, 0.04, film) * (1.0 - dewetBias);
  float drainRate = (0.11 + 0.24 * (1.0 - dewetBias) + 0.22 * thinBreakup) * (0.65 + 0.65 * (1.0 - uViscosity));
  film = max(0.0, film * exp(-drainRate * uDt) - (0.006 + 0.014 * thinBreakup) * uDt);

  // --- 2. Organic Watercolor Edge-Beading Channel G (NO floating circular Voronoi C-dots!) ---
  // Accumulates delicate darker sauce-ring edges where receding smears pause on the glass wall (like top pot wall in reference!)
  float edgePattern = fbm3(p * 8.5 + vec2(dewetMacro * 1.4, -dewetMid * 1.2));
  float edgeMask = smoothstep(0.32, 0.74, edgePattern);
  float edgeTrail = mix(prev.g, texture(uPrevResidue, clamp(advUV, vec2(0.002), vec2(0.998))).g, 0.62);
  edgeTrail *= exp(-(0.10 + 0.14 * (1.0 - uViscosity)) * uDt);

  // Deposit glass smear ONLY where packed beans/sauce actually press against the front glass wall —
  // NEVER stamp blurry red smoke onto the glass where beans free-fall down the open 3D axis of the lower orb!
  float beanCov = clamp(beanG.a, 0.0, 1.0);
  float beanZ = beanCov > 0.01 ? beanG.z / beanCov : 0.0;
  float velSpeed = length(localVel);
  // Gravity-aligned free-fall corridor (works identically upright AND flipped 180°!)
  float downProj = dot(p, gDir);
  float perpProj = abs(dot(p, perpDir));
  float inFreeFallCorridor = smoothstep(0.32, 0.16, perpProj) * smoothstep(0.04, 0.18, downProj) * smoothstep(0.72, 0.45, downProj);
  float isSlowWallPress = smoothstep(0.75, 0.25, velSpeed) * (1.0 - inFreeFallCorridor);
  float frontBeanTouch = beanCov * smoothstep(0.74, 0.92, beanZ) * isSlowWallPress;
  float sauceTouch = smoothstep(0.65, 1.25, sauceRaw) * isSlowWallPress;

  // Organic domain-warped watercolor deposit (subtle wispy patches, zero uniform red fog or vertical stripes!)
  float contactDeposit = max(frontBeanTouch * 0.56, sauceTouch * 0.46);
  float smearPatch = smoothstep(0.24, 0.80, dewetMacro * 0.55 + edgePattern * 0.45);
  float freshFilm = contactDeposit * (0.20 + 0.80 * smearPatch);

  if (freshFilm > film) {
    film = mix(film, freshFilm, clamp(uDt * 8.0, 0.10, 0.60));
  }
  if (film > 0.12 && contactDeposit < 0.15) {
    edgeTrail = max(edgeTrail, smoothstep(0.12, 0.36, film) * edgeMask * 0.55);
  }
  if (contactDeposit > 0.35) {
    edgeTrail *= exp(-uDt * 5.0);
  }
  float bead = edgeTrail;

  // --- 3. Channel A: Wet Gloss Sheen Memory ---
  float sheen = max(prev.a * exp(-0.18 * uDt), clamp(contactDeposit * 0.9, 0.0, 1.0));

  // --- 4. Channel B: Warm Steam Condensation (physically wiped crystal-clear by sliding beans & smears!) ---
  float cond = prev.b;
  float warmDrive = smoothstep(0.28, 0.96, uWarmth);
  float condCloud = fbm3(p * 5.8 + vec2(2.4, -1.7));
  float edgeCool = smoothstep(-0.26, -0.01, sdf);
  float condTarget = warmDrive * clamp(0.24 + 0.44 * condCloud + 0.24 * edgeCool, 0.0, 0.85);

  float wiper = max(max(frontBeanTouch * 1.15, sauceTouch * 1.15), smoothstep(0.16, 0.50, film) * 0.90);
  if (wiper > 0.14) {
    cond *= exp(-wiper * uDt * 18.0);
  } else if (warmDrive > 0.01) {
    cond += (condTarget - cond) * clamp(uDt * (0.18 + 0.28 * warmDrive), 0.0, 0.22);
  } else {
    cond *= exp(-uDt * 1.3);
  }

  float insideFade = smoothstep(0.012, -0.005, sdf);
  outResidue = vec4(
    clamp(film * insideFade, 0.0, 1.0),
    clamp(bead * insideFade, 0.0, 1.0),
    clamp(cond * insideFade, 0.0, 1.0),
    clamp(sheen * insideFade, 0.0, 1.0)
  );
}
