// Beanglass 5026 — Pure Twin-Orb Blown Sapphire-Quartz Glass Studio Shader:
// - Two pure spherical glass orbs fused by an exact tangent-circle smooth narrowing
// - Exact seam-free 3D surface-of-revolution normals for silky curved spherical crescent optics
// - 3 Seamless Zero-Tabletop Futuristic Infinite Backdrops (Atelier, Void, Solar)
// - Rotated-Grid Supersampled Refracted Interior for buttery-smooth retina beans
// - Localized Glass-Tap Prismatic Shockwave Ripple + ACES Filmic Grading

in vec2 vUv;

uniform sampler2D uInteriorTex;
uniform vec2 uInteriorTexel;
uniform vec2 uResolution;
uniform float uTime;

// Vessel world transform
uniform float uAngle;
uniform vec2 uOffset;
uniform float uWorldScale;
uniform float uNeckRadius;

// Studio lighting & visual controls
uniform vec3 uLightDirWorld;
uniform int uBackdropMode;   // 0 = Atelier, 1 = Void, 2 = Solar
uniform int uVesselStyle;    // 0 = Halo (Minimal 5026 Levitation Ring), 1 = Pure Orbs (Default), 2 = Graduated
uniform float uGlassOpacity;
uniform float uWarmth;
uniform vec3 uSauceColor;
uniform vec3 uSauceScatterColor;
uniform float uBottomFill;

// Interactive pointer ring & localized tap shockwave
uniform vec2 uPointerLocal;
uniform float uPointerRadius;
uniform float uPointerActive;
uniform int uToolMode;
uniform vec2 uTapLocal;
uniform float uTapAge;

layout(location = 0) out vec4 outFrag;

// (evalTwinOrbNormal is now shared via common.glsl so interior & glass share the exact 3D spherical bulb geometry!)

// Infinite seamless architectural studio environments — ZERO tabletops, ZERO horizon shelves!
vec3 evalStudioBackdrop(vec2 wPos, vec2 screenUv, vec3 L) {
  float radial = length(wPos * vec2(0.62, 0.54));

  if (uBackdropMode == 2) {
    // --- Solar (Seamless Silk-Alabaster Architectural Cleanroom Cyclorama) ---
    vec2 keySpot = vec2(L.x * 0.55, 0.35);
    float keySweep = exp(-dot((wPos - keySpot) * vec2(0.48, 0.42), (wPos - keySpot) * vec2(0.48, 0.42)));
    vec3 silkHigh = vec3(1.18, 1.13, 1.07);
    vec3 silkMid  = vec3(0.84, 0.81, 0.78);
    vec3 silkEdge = vec3(0.64, 0.62, 0.60);
    vec3 bg = mix(silkMid, silkHigh, keySweep * 0.72);
    bg = mix(bg, silkEdge, smoothstep(0.45, 2.25, radial));
    return bg;
  }

  if (uBackdropMode == 1) {
    // --- Void (Pure Deep OLED Space with Whisper-Soft Vessel Aura) ---
    vec3 voidDeep = vec3(0.0014, 0.0016, 0.0024);
    vec3 voidCore = vec3(0.011, 0.009, 0.014);
    float aura = exp(-dot(wPos * vec2(0.75, 0.62), wPos * vec2(0.75, 0.62)));
    return mix(voidDeep, voidCore, aura);
  }

  // --- Default (0): Atelier 5026 (Ultra-Sleek Deep Obsidian-Slate Infinite Architectural Field) ---
  vec2 keySpot = vec2(L.x * 0.62, 0.42);
  float keySweep = exp(-dot((wPos - keySpot) * vec2(0.50, 0.44), (wPos - keySpot) * vec2(0.50, 0.44)));
  float coolFill = exp(-dot((wPos + vec2(L.x * 0.85, 0.45)) * vec2(0.45, 0.42), (wPos + vec2(L.x * 0.85, 0.45)) * vec2(0.45, 0.42)));
  float verticalGrad = smoothstep(-1.55, 1.55, wPos.y);

  vec3 abyss    = vec3(0.0042, 0.0048, 0.0076);
  vec3 graphite = vec3(0.014, 0.016, 0.024);
  vec3 warmMist = vec3(0.036, 0.024, 0.022);
  vec3 coolMist = vec3(0.012, 0.019, 0.032);

  vec3 bg = mix(abyss, graphite, verticalGrad * 0.55 + (1.0 - smoothstep(0.0, 2.0, radial)) * 0.45);
  bg += warmMist * keySweep * 0.65;
  bg += coolMist * coolFill * 0.52;
  return bg;
}

// 4-tap Rotated-Grid Supersampling (RGSS) on the high-res interior FBO for buttery-smooth retina beans!
vec4 sampleSmoothInterior(vec2 uv) {
  vec2 texel = uInteriorTexel;
  vec4 c0 = texture(uInteriorTex, clamp(uv + texel * vec2( 0.14,  0.38), vec2(0.001), vec2(0.999)));
  vec4 c1 = texture(uInteriorTex, clamp(uv + texel * vec2(-0.38,  0.14), vec2(0.001), vec2(0.999)));
  vec4 c2 = texture(uInteriorTex, clamp(uv + texel * vec2(-0.14, -0.38), vec2(0.001), vec2(0.999)));
  vec4 c3 = texture(uInteriorTex, clamp(uv + texel * vec2( 0.38, -0.14), vec2(0.001), vec2(0.999)));
  return (c0 + c1 + c2 + c3) * 0.25;
}

vec4 sampleRefractedInterior(vec2 pLocal, vec2 refractShift, float dispersion) {
  vec2 uvG = hgLocalToUV(pLocal + refractShift);
  vec4 sG = sampleSmoothInterior(uvG);
  if (dispersion < 0.004) return sG;
  vec2 uvR = hgLocalToUV(pLocal + refractShift * (1.0 - dispersion));
  vec2 uvB = hgLocalToUV(pLocal + refractShift * (1.0 + dispersion));
  float r = texture(uInteriorTex, clamp(uvR, vec2(0.001), vec2(0.999))).r;
  float b = texture(uInteriorTex, clamp(uvB, vec2(0.001), vec2(0.999))).b;
  return vec4(mix(sG.r, r, 0.72), sG.g, mix(sG.b, b, 0.72), sG.a);
}

void main() {
  float aspect = uResolution.x / max(uResolution.y, 1.0);
  vec2 wPos = vec2((vUv.x * 2.0 - 1.0) * aspect, vUv.y * 2.0 - 1.0) * uWorldScale;

  vec3 L_world = normalize(uLightDirWorld);
  vec3 bg = evalStudioBackdrop(wPos, vUv, L_world);

  // --- 1. Whisper-Soft Floating Atmospheric Glow Radiating Behind the Twin Orbs (Zero Tabletops!) ---
  vec2 rel = wPos - uOffset;
  float c = cos(uAngle);
  float s = sin(uAngle);
  vec2 p = vec2(c * rel.x + s * rel.y, -s * rel.x + c * rel.y);
  vec3 L_local = normalize(vec3(c * L_world.x + s * L_world.y, -s * L_world.x + c * L_world.y, L_world.z));

  if (uBackdropMode != 2) {
    float auraBot = exp(-dot(p - vec2(0.0, -ORB_CENTER_Y), p - vec2(0.0, -ORB_CENTER_Y)) * 1.45);
    float auraTop = exp(-dot(p - vec2(0.0,  ORB_CENTER_Y), p - vec2(0.0,  ORB_CENTER_Y)) * 1.45);
    float glowAmt = (uBackdropMode == 1) ? 0.022 : 0.036;
    bg += uSauceScatterColor * (auraBot * (0.25 + 0.75 * uBottomFill) + auraTop * (0.25 + 0.75 * (1.0 - uBottomFill))) * glowAmt;
  }

  vec3 col = bg;

  // --- 3. Sculpted Pure Twin-Orb Sapphire-Quartz Optical Glass Vessel ---
  float sdf = sdHourglassInterior(p, uNeckRadius);
  float outerSdf = sdf - HG_WALL;
  float glassMask = smoothstep(0.0032, -0.0032, outerSdf);

  if (glassMask > 0.001) {
    // True 3D spherical/hyperbolic normal across both orbs and the smooth narrowing!
    vec3 nGlass = evalTwinOrbNormal(p, uNeckRadius);

    // Localized glass-tap expanding prismatic shockwave ripple
    float tapRippleVis = 0.0;
    if (uTapAge >= 0.0 && uTapAge < 0.44) {
      float tFrac = uTapAge / 0.44;
      float ringRad = 0.04 + tFrac * 0.56;
      float dTap = length(p - uTapLocal);
      float ringEnv = exp(-pow((dTap - ringRad) * 25.0, 2.0)) * (1.0 - tFrac) * (1.0 - tFrac);
      vec2 tapDir = (dTap > 1e-4) ? (p - uTapLocal) / dTap : vec2(1.0, 0.0);
      nGlass = normalize(nGlass + vec3(tapDir * ringEnv * 0.30, 0.0));
      tapRippleVis = ringEnv;
    }

    vec3 V = vec3(0.0, 0.0, 1.0);
    float nz = max(nGlass.z, 0.03);
    float edgeFactor = clamp(1.0 - nz, 0.0, 1.0);
    float fresnel = schlickFresnel(nz, 0.052);

    // Sample interior first so we skip the 2nd backdrop refraction pass on opaque bean/sauce pixels!
    float innerMask = smoothstep(0.0045, -0.004, sdf);
    float interiorAlpha = 0.0;
    vec4 interior = vec4(0.0);
    if (innerMask > 0.001) {
      vec2 interiorShift = -nGlass.xy * (0.008 + 0.068 * pow(edgeFactor, 1.85)) * uGlassOpacity;
      float disp = 0.125 * pow(edgeFactor, 1.75) * uGlassOpacity;
      interior = sampleRefractedInterior(p, interiorShift, disp);
      interiorAlpha = interior.a;
    }

    vec3 glassCol = vec3(0.0);
    if (innerMask < 0.995 || interiorAlpha < 0.995) {
      vec2 bgRefractOffset = -nGlass.xy * (0.04 + 0.16 * pow(edgeFactor, 1.8));
      vec2 bgRefractWorld = wPos + vec2(c * bgRefractOffset.x - s * bgRefractOffset.y, s * bgRefractOffset.x + c * bgRefractOffset.y);
      vec3 refractedBg = evalStudioBackdrop(bgRefractWorld, vUv, L_world);
      float wallPath = 1.0 / max(nz, 0.22);
      vec3 glassAbsorb = exp(-vec3(0.034, 0.014, 0.007) * (wallPath - 1.0) * 0.50 * uGlassOpacity);
      glassCol = refractedBg * glassAbsorb;
    }

    if (innerMask > 0.001) {
      vec3 composedInside = glassCol * (1.0 - interior.a) + interior.rgb;

      // Subtle internal curved spherical glass caustics (suppressed at waist inflection -> zero glare seam!)
      float nLen = length(nGlass.xy);
      vec2 nDir2D = nLen > 1e-4 ? nGlass.xy / nLen : vec2(0.0);
      float focusArc = pow(max(dot(nDir2D, normalize(-L_local.xy)), 0.0), 3.0) * smoothstep(0.08, 0.48, nLen);
      float waistQuiet = smoothstep(0.18, 0.38, abs(p.y));
      float innerCaustic = focusArc * waistQuiet * smoothstep(-0.10, -0.008, sdf) * uGlassOpacity;
      vec3 causticTint = mix(vec3(0.92, 0.95, 1.0), uSauceScatterColor * 1.35, interior.a * 0.72);
      composedInside += causticTint * innerCaustic * ((uBackdropMode == 2) ? 0.08 : 0.12);

      glassCol = mix(glassCol, composedInside, innerMask);
    }

    // Thick Seamless Blown Sapphire-Quartz Glass Rim Wall (0 < sdf <= HG_WALL)
    float inWall = smoothstep(-0.004, 0.004, sdf) * smoothstep(HG_WALL + 0.003, HG_WALL - 0.003, sdf);
    if (inWall > 0.001) {
      float wallFrac = clamp(sdf / HG_WALL, 0.0, 1.0);
      vec2 wNorm2D = hourglassNormal(p, uNeckRadius);

      float darkBand = exp(-pow((wallFrac - 0.36) * 5.6, 2.0));
      float brightOuter = exp(-pow((wallFrac - 0.82) * 8.2, 2.0));
      float brightInner = exp(-pow((wallFrac - 0.12) * 8.8, 2.0));

      // Light-piping: thick quartz glass rim carries the glowing scarlet-orange color of touching beans!
      vec2 innerProbe = p - wNorm2D * (sdf + 0.024);
      vec4 nearInterior = texture(uInteriorTex, clamp(hgLocalToUV(innerProbe), vec2(0.002), vec2(0.998)));
      vec3 pipedGlow = nearInterior.rgb * (0.58 + 0.42 * wallFrac);

      float rimLight = clamp(dot(wNorm2D, L_local.xy) * 0.5 + 0.5, 0.0, 1.0);
      // Year-5026 optical sapphire-opal chromatic rim dispersion (icy sapphire -> pearl -> warm champagne)
      float opalPhase = smoothstep(-0.65, 0.65, wNorm2D.y * 0.6 + rimLight * 0.85 - 0.25);
      vec3 coolQuartz = mix(vec3(0.56, 0.82, 1.0), vec3(0.72, 0.88, 1.0), uWarmth);
      vec3 warmQuartz = mix(vec3(0.96, 0.92, 0.88), vec3(1.0, 0.88, 0.72), uWarmth);
      vec3 crystalRim = mix(coolQuartz, warmQuartz, opalPhase);

      float darkEdgeStrength = (uBackdropMode == 2) ? 0.74 : 0.42;
      vec3 wallRGB = glassCol * (1.0 - darkBand * darkEdgeStrength);
      wallRGB = mix(wallRGB, pipedGlow + crystalRim * 0.18, nearInterior.a * 0.62);
      float wallCaustic = pow(max(dot(wNorm2D, normalize(-L_local.xy)), 0.0), 3.4);
      wallRGB += crystalRim * (brightOuter * (0.42 + 1.15 * rimLight) + brightInner * (0.24 + 0.56 * (1.0 - rimLight) + 0.62 * wallCaustic)) * uGlassOpacity;

      glassCol = mix(glassCol, wallRGB, inWall * clamp(uGlassOpacity * 1.18, 0.25, 1.0));
    }

    // Optional razor-fine micro-etched optical tick marks along the outer orb meridians (Graduated mode)
    if (uVesselStyle == 2 && abs(p.y) > 0.14 && abs(p.y) < 0.86) {
      float distFromInner = -sdf;
      float tickSpacing = 0.095;
      float tickIdx = round(p.y / tickSpacing);
      float tickDistY = abs(p.y - tickIdx * tickSpacing);
      bool majorTick = abs(mod(abs(tickIdx), 2.0)) < 0.1;
      float tickLen = majorTick ? 0.042 : 0.022;
      float onFlank = smoothstep(0.004, 0.010, distFromInner) * smoothstep(tickLen + 0.005, tickLen - 0.002, distFromInner);
      float tickLine = smoothstep(0.0035, 0.0009, tickDistY) * onFlank;
      if (tickLine > 0.01) {
        vec3 etchCol = (uBackdropMode == 2) ? vec3(0.20, 0.17, 0.15) : vec3(0.96, 0.90, 0.84);
        glassCol = mix(glassCol, etchCol, tickLine * (majorTick ? 0.30 : 0.16) * uGlassOpacity);
      }
    }

    // --- Pure Sculptural World-Locked Curved Spherical Studio Reflections (100% consistent at 0° AND 180° flip!) ---
    vec3 R_glass = reflect(-V, nGlass);
    vec3 R_glassWorld = vec3(c * R_glass.x - s * R_glass.y, s * R_glass.x + c * R_glass.y, R_glass.z);
    float keyLobe = pow(max(dot(R_glassWorld, L_world), 0.0), 14.0);
    vec3 oppLightWorld = normalize(vec3(-L_world.x * 0.88, L_world.y * 0.45 + 0.32, max(L_world.z * 0.75, 0.32)));
    float oppLobe = pow(max(dot(R_glassWorld, oppLightWorld), 0.0), 18.0);
    // Keep empty glass gleaming while preventing milky haze over submerged beans near the bottom rim!
    float overBeansAtten = mix(1.0, 0.30, interiorAlpha);
    // Smoothly quiet speculars across the waist inflection band |y| ~ 0.18..0.28 so ZERO horizontal bar ever appears!
    float orbFlankMask = smoothstep(0.16, 0.44, abs(p.y)) * smoothstep(0.10, 0.38, abs(nGlass.x));

    vec2 keyDir2D = normalize(L_local.xy + vec2(1e-4));
    float keyAlign = dot(nGlass.xy, keyDir2D);
    float orbCrescent = exp(-pow((keyAlign - 0.72) * 6.5, 2.0)) * smoothstep(0.20, 0.56, edgeFactor) * orbFlankMask;
    float crispGlint  = exp(-pow((keyAlign - 0.78) * 18.0, 2.0)) * smoothstep(0.32, 0.64, edgeFactor) * orbFlankMask;
    float oppCrescent = exp(-pow((-keyAlign - 0.76) * 7.2, 2.0)) * smoothstep(0.28, 0.68, edgeFactor) * orbFlankMask;

    vec3 prismFresCol = mix(vec3(1.0, 0.98, 0.95), vec3(0.74, 0.90, 1.0), pow(edgeFactor, 1.8) * 0.50);
    float domeSky = smoothstep(0.25, 0.95, R_glassWorld.y) * 0.075 * overBeansAtten;

    vec3 glassSpecular = (
        vec3(1.0, 0.98, 0.95) * (orbCrescent * (0.10 + 0.36 * fresnel) + crispGlint * 0.24 + keyLobe * (0.025 + 0.16 * fresnel) * overBeansAtten)
      + vec3(0.70, 0.88, 1.0) * (oppCrescent * (0.07 + 0.22 * fresnel) + oppLobe * (0.02 + 0.11 * fresnel) * overBeansAtten)
      + prismFresCol * domeSky * (0.10 + 0.55 * fresnel)
    ) * uGlassOpacity;

    // Whisper-subtle optical edge dispersion halo on outer sapphire rim
    float thermalGlow = smoothstep(0.52, 1.0, uWarmth) * pow(edgeFactor, 3.2) * 0.085;
    float frostSheen = smoothstep(0.32, 0.0, uWarmth) * pow(edgeFactor, 2.6) * 0.095;
    glassSpecular += uSauceScatterColor * thermalGlow + vec3(0.76, 0.92, 1.0) * frostSheen;

    // Prismatic localized glass-tap ripple shimmer
    vec3 tapTint = mix(vec3(0.72, 0.90, 1.0), vec3(1.0, 0.82, 0.62), 0.5);
    glassSpecular += tapTint * tapRippleVis * 0.50 * uGlassOpacity;

    float reflBoost = (uBackdropMode == 2) ? 0.56 : 1.02;
    glassCol += glassSpecular * reflBoost;

    if (uBackdropMode == 2) {
      float edgeCrisp = pow(edgeFactor, 3.0) * uGlassOpacity;
      glassCol *= (1.0 - edgeCrisp * 0.54);
    }

    col = mix(col, glassCol, glassMask);
  }

  // --- 4. Optional Ultra-Thin Suspended Halo Ring at the Narrowing Waist (Halo mode) ---
  if (uVesselStyle == 0) {
    // Whisper-sleek thin luminous magnetic ring floating effortlessly around the pinched glass waist!
    float waistR = uNeckRadius + HG_WALL + 0.048;
    vec2 ringP = vec2(p.x / waistR, p.y / 0.020);
    float ringD = abs(length(ringP) - 1.0);
    float isFrontArc = smoothstep(0.004, -0.004, p.y);
    float ringCore = exp(-ringD * ringD * 420.0) * mix(0.24, 1.0, isFrontArc);
    float ringBloom = exp(-ringD * ringD * 58.0) * mix(0.14, 0.42, isFrontArc);
    vec3 ringTint = mix(vec3(0.78, 0.91, 1.0), uSauceScatterColor * 1.45, 0.38);
    float modeBoost = (uBackdropMode == 2) ? 0.30 : 0.62;
    col += (vec3(1.0, 0.98, 0.95) * ringCore * 0.72 + ringTint * ringBloom) * modeBoost;
  }

  // --- 5. Interactive Tool Ring ---
  if (uPointerActive > 0.5 && uToolMode != 0) {
    float pd = length(p - uPointerLocal);
    float ringR = (uToolMode == 1) ? uPointerRadius : 0.055;
    float ring = smoothstep(0.008, 0.001, abs(pd - ringR));
    float innerDot = smoothstep(0.012, 0.004, pd) * 0.65;
    vec3 ringCol = (uToolMode == 1)
      ? vec3(0.88, 0.94, 1.0)
      : (uToolMode == 2)
        ? vec3(1.0, 0.78, 0.46)
        : vec3(1.0, 0.38, 0.16);
    col = mix(col, ringCol, clamp((ring * 0.76 + innerDot) * smoothstep(0.08, -0.02, sdf), 0.0, 0.85));
  }

  // --- 6. ACES Filmic Grading, Delicate Vignette & Anti-Banding Micro-Dither ---
  col = acesToneMap(col * 1.10);
  col = pow(max(col, vec3(0.0)), vec3(1.0 / 2.2));

  vec2 vigUv = vUv * 2.0 - 1.0;
  float vig = 1.0 - dot(vigUv * vec2(0.40, 0.36), vigUv * vec2(0.40, 0.36));
  col *= clamp(vig, 0.74, 1.0);

  float dither = (hash12(gl_FragCoord.xy + fract(uTime) * 100.0) - 0.5) / 255.0;
  col = clamp(col + dither, 0.0, 1.0);

  outFrag = vec4(col, 1.0);
}
