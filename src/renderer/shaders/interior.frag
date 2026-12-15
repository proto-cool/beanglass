// Beanglass 5026 v2 Photorealistic Volumetric Multi-Pass Interior Composite Shader:
// - Real GPU Gaussian-Blurred Submerged Beans (uSubmergedTex) veiled inside dark caramelized burnt-sienna broth
// - Crisp Foreground Emergent Haricot Beans casting real soft warm dark-sienna contact shadows into the sauce beneath!
// - True 3D Macro Spherical Bulb Illumination (evalTwinOrbNormal) across the entire bean & sauce mass
// - Jewel-like razor-crisp pure-white (#FFFFFF) wet meniscus reflections (ZERO broad plastic haze, ZERO top sauce glow!)
// - Cohesive glossy backlit viscous falling stream + watercolor amber-rust curved-glass smears

in vec2 vUv;

uniform sampler2D uBeanColor;
uniform sampler2D uBeanGeom;
uniform sampler2D uBeanDetail;
uniform sampler2D uSubmergedTex;
uniform sampler2D uSauceField;
uniform sampler2D uResidue;
uniform sampler2D uFilamentTex;

uniform vec2 uTexelSize;
uniform float uNeckRadius;
uniform float uTime;
uniform float uWarmth;
uniform vec3 uLightDirLocal;
uniform vec2 uWorldUpLocal;
uniform float uBacklight;
uniform float uEncodeUNorm;

uniform vec3 uSauceColor;
uniform vec3 uSauceAbsorption;
uniform vec3 uSauceScatterColor;
uniform float uSpiceIntensity;
uniform float uGlossiness;

layout(location = 0) out vec4 outInterior;

float sampleFrontHeight(vec2 uv) {
  vec4 bg = texture(uBeanGeom, uv);
  float sf = texture(uSauceField, uv).r;
  float hSauce = smoothstep(0.24, 1.28, sf) * 0.68;
  return smax(bg.z, hSauce, 0.20);
}

void main() {
  vec2 p = hgUVToLocal(vUv);
  float hgSdf = sdHourglassInterior(p, uNeckRadius);

  if (hgSdf > 0.024) {
    outInterior = vec4(0.0);
    return;
  }

  vec4 bGeom = texture(uBeanGeom, vUv);
  vec4 sField = texture(uSauceField, vUv);
  vec4 resTex = texture(uResidue, vUv);

  float beanMask = clamp(bGeom.a, 0.0, 1.0);
  float sauceRaw = sField.r;
  float sauceMask = smoothstep(0.26, 0.35, sauceRaw);
  float resFilm = resTex.r;
  float resEdge = resTex.g;
  float condMist = resTex.b;

  // Fast empty-air early exit: skips all remaining texture fetches, 3D normals, shadows & noise on ~55% of interior pixels!
  bool inWaistBox = abs(p.y) < 0.25 && abs(p.x) < 0.23;
  if (beanMask < 0.004 && sauceMask < 0.004 && !inWaistBox && resFilm < 0.012 && condMist < 0.015) {
    outInterior = vec4(0.0);
    return;
  }

  vec4 subTex = sauceMask > 0.004 ? texture(uSubmergedTex, vUv) : vec4(0.0);
  vec4 bCol = beanMask > 0.004 ? texture(uBeanColor, vUv) : vec4(0.0);
  vec4 bDet = beanMask > 0.004 ? texture(uBeanDetail, vUv) : vec4(0.0);
  vec4 filTex = inWaistBox ? texture(uFilamentTex, vUv) : vec4(0.0);

  float invBeanCov = 1.0 / max(beanMask, 0.004);
  float beanZ = beanMask > 0.004 ? clamp(bGeom.z * invBeanCov, 0.0, 1.0) : 0.0;
  float sauceThick = max(0.0, sauceRaw - 0.22) * 1.45;
  float subMask = clamp(subTex.a, 0.0, 1.0);

  vec3 L = normalize(uLightDirLocal);
  vec3 V = vec3(0.0, 0.0, 1.0);
  vec3 keyLightCol = vec3(1.52, 1.40, 1.26);
  vec3 fillLightCol = vec3(0.24, 0.22, 0.22);
  float effGloss = clamp(uGlossiness + uWarmth * 0.03, 0.0, 1.0);

  // --- 0. TRUE 3D MACRO SPHERICAL BULB VOLUME ILLUMINATION ---
  // Curves light cohesively across the 3D blown glass orb: warm upper-left studio key -> rich ~20% mahogany underside falloff!
  vec3 nOrb = evalTwinOrbNormal(p, uNeckRadius);
  float macroNoL = dot(nOrb, L);
  float macroKey = clamp(macroNoL * 0.54 + 0.58, 0.35, 1.14);
  // Subtle curved-glass grazing sauce path-length thickening near outer orb flanks
  float orbEdgeThick = smoothstep(0.68, 0.14, nOrb.z);
  vec3 macroShadowTint = mix(vec3(0.98, 0.74, 0.60), vec3(1.0), smoothstep(0.38, 0.88, macroKey));

  vec3 litBody = vec3(0.0);
  float bodyCoverage = 0.0;

  if (beanMask > 0.004 || sauceMask > 0.004 || subMask > 0.004) {
    // Un-premultiply crisp foreground bean MRT
    vec3 beanAlbedo = beanMask > 0.004 ? bCol.rgb * invBeanCov : vec3(0.0);
    vec2 unpreN = beanMask > 0.004 ? bGeom.xy * invBeanCov : vec2(0.0);
    vec2 rawBN = mix(unpreN, unpreN * 2.0 - 1.0, uEncodeUNorm);
    float bnZ = sqrt(max(0.06, 1.0 - clamp(dot(rawBN, rawBN), 0.0, 0.94)));
    vec3 nBean = normalize(vec3(rawBN, bnZ));

    vec3 unpreDet = beanMask > 0.004 ? bDet.xyz * invBeanCov : vec3(0.30, 0.5, 0.0);
    float sssFactor = clamp(unpreDet.y, 0.0, 1.0);
    float glassPress = clamp(unpreDet.z, 0.0, 1.0);

    vec2 vel = sField.gb / max(sauceRaw, 0.06);
    float seedVar = clamp(sField.a / max(sauceRaw, 0.06), 0.0, 1.0);

    // --- 1. Silky Low-Pass Wet Meniscus Normal N_wet + 3D Falling Droplet Dome Normal ---
    vec2 wStep = uTexelSize * 4.0;
    float bR = texture(uBeanGeom, clamp(vUv + vec2(wStep.x, 0.0), vec2(0.002), vec2(0.998))).z;
    float bL = texture(uBeanGeom, clamp(vUv - vec2(wStep.x, 0.0), vec2(0.002), vec2(0.998))).z;
    float bU = texture(uBeanGeom, clamp(vUv + vec2(0.0, wStep.y), vec2(0.002), vec2(0.998))).z;
    float bD = texture(uBeanGeom, clamp(vUv - vec2(0.0, wStep.y), vec2(0.002), vec2(0.998))).z;
    // Detect true enclosed concave liquid valleys & collars hugging front bean shoulders (NEVER outer top horizon!)
    float bDensity = (bR + bL + bU + bD) * 0.25;
    float inBeanValley = smoothstep(0.12, 0.44, bDensity) * (1.0 - beanMask) * smoothstep(0.08, 0.22, bU);
    vec2 beanMeniscusGrad = clamp(vec2(bL - bR, bD - bU) * 1.48 * max(beanMask, inBeanValley), vec2(-0.64), vec2(0.64));

    // Smooth liquid surface contours + full 3D spherical dome normal for detached falling sauce droplets & neck drip tips!
    float deepInteriorSauce = smoothstep(0.76, 1.32, sauceRaw);
    float sR = texture(uSauceField, clamp(vUv + vec2(wStep.x, 0.0), vec2(0.002), vec2(0.998))).r;
    float sL = texture(uSauceField, clamp(vUv - vec2(wStep.x, 0.0), vec2(0.002), vec2(0.998))).r;
    float sU = texture(uSauceField, clamp(vUv + vec2(0.0, wStep.y), vec2(0.002), vec2(0.998))).r;
    float sD = texture(uSauceField, clamp(vUv - vec2(0.0, wStep.y), vec2(0.002), vec2(0.998))).r;
    float inFallCol = smoothstep(0.56, 0.24, abs(p.y)) * smoothstep(0.34, 0.16, abs(p.x)) * (1.0 - beanMask);
    // True 3D droplet gradient (both X and Y!) so falling droplets read as glossy 3D liquid beads, NEVER flat orange disks!
    vec2 dropGrad = clamp(vec2(sL - sR, sD - sU) * 3.8, vec2(-0.86), vec2(0.86));
    float dropEdge = clamp(length(dropGrad), 0.0, 1.0);
    vec2 poolGrad = vec2((sL - sR) * 0.16 * deepInteriorSauce, (sD - sU) * 0.10 * deepInteriorSauce);
    vec2 sauceGrad = mix(poolGrad, dropGrad, inFallCol * smoothstep(0.18, 0.48, sauceRaw));
    sauceGrad = clamp(sauceGrad, vec2(-0.86), vec2(0.86));

    // Gentle low-frequency C2 silky liquid undulation across open sauce & concave bean valleys
    vec2 flowUV = p * 5.6 - vel * 0.10;
    float r0 = valueNoise(flowUV + vec2(0.0, uTime * 0.03));
    float rX = valueNoise(flowUV + vec2(0.32, uTime * 0.03));
    float rY = valueNoise(flowUV + vec2(0.0, 0.32 + uTime * 0.03));
    vec2 microWobble = vec2(rX - r0, rY - r0);
    float openSaucePool = (1.0 - beanMask) * sauceMask * (1.0 - inFallCol) * smoothstep(0.42, 0.92, sauceRaw);
    vec2 poolRipple = microWobble * (0.22 * inBeanValley + 0.18 * openSaucePool + 0.045 * beanMask);

    vec2 wetXY = clamp(beanMeniscusGrad + sauceGrad + poolRipple, vec2(-0.88), vec2(0.88));
    vec3 nWet = normalize(vec3(wetXY, sqrt(max(0.14, 1.0 - clamp(dot(wetXY, wetXY), 0.0, 0.86)))));
    vec3 nCoat = normalize(mix(nWet, normalize(nBean + vec3(microWobble * 0.04, 0.0)), beanMask * 0.78));

    // --- 2. Soft Warm Burnt-Sienna Clinging Contact Shadows (NEVER dark near-black sticker outlines!) ---
    vec2 shadowDir = normalize(L.xy + vec2(1e-4)) * uTexelSize;
    float sh1 = texture(uBeanGeom, clamp(vUv + shadowDir * 7.0, vec2(0.002), vec2(0.998))).a;
    float sh2 = texture(uBeanGeom, clamp(vUv + shadowDir * 15.0, vec2(0.002), vec2(0.998))).a;
    float sh3 = texture(uBeanGeom, clamp(vUv + shadowDir * 24.0, vec2(0.002), vec2(0.998))).a;
    float castShadow = clamp(sh1 * 0.45 + sh2 * 0.35 + sh3 * 0.20, 0.0, 1.0);
    float dirShadow = clamp(1.0 - castShadow * (1.0 - beanMask * 0.62) * 0.42, 0.54, 1.0);

    // --- 3. Deep Caramelized Sienna Broth + Real GPU-Blurred Volumetric Submerged Beans (uSubmergedTex!) ---
    // Skip pulp noise on opaque foreground bean pixels where broth is occluded!
    float pulpTex = (sauceMask > 0.01 && beanMask < 0.99) ? fbm3(p * 14.0 - vel * 0.12) : 0.5;
    float spiceMask = 0.0;
    if (sauceMask > 0.01 && beanMask < 0.99 && uSpiceIntensity > 0.02) {
      vec2 vSp = voronoi2D(p * 28.0 - vel * 0.14);
      spiceMask = smoothstep(0.15, 0.05, vSp.x) * step(1.0 - 0.11 * uSpiceIntensity, vSp.y) * sauceMask;
    }

    vec3 brothAlbedo = uSauceColor * (0.78 + 0.42 * pulpTex) * (0.90 + 0.18 * seedVar);
    float sNoL = dot(nWet, L);
    float sWrap = clamp((sNoL + 0.45) / 1.45, 0.0, 1.0);
    // Sauce v2: Beer-Lambert thick-core-to-thin-edge optical translucency (rich mahogany interior -> luminous ruby-amber thin ribbons & rims!)
    float thinRim = exp(-sauceThick * 1.10) * sauceMask;
    float dropCore = smoothstep(0.30, 0.86, sauceRaw);
    float dropBacklitRim = inFallCol * sauceMask * (0.34 + 0.95 * pow(dropEdge, 1.25)) * exp(-sauceThick * 0.58);
    float poolEdgeGlow = openSaucePool * thinRim * (0.28 + 0.72 * uBacklight);
    vec3 brothScatter = uSauceScatterColor * (dropBacklitRim * 0.96 + poolEdgeGlow * 0.65 + exp(-sauceThick * 1.45) * deepInteriorSauce * (0.14 + 0.85 * uBacklight));
    float poolDepthDarken = mix(1.12, 0.60, smoothstep(0.26, 1.45, sauceThick)) * mix(1.0, mix(1.14, 0.66, dropCore), inFallCol);

    vec3 brothLit = brothAlbedo * poolDepthDarken * (keyLightCol * sWrap + fillLightCol * 0.44) * macroKey * macroShadowTint
                  + brothScatter * 0.48;
    brothLit = mix(brothLit, vec3(0.06, 0.008, 0.003), spiceMask * 0.65);

    // Composite REAL GPU-blurred submerged honey-amber & deep-russet ovals INSIDE the turbid broth!
    // Soft warm deep-sienna clinging contact shadow (never near-black sticker outline!)
    vec3 submergedLayer = brothLit * (1.0 - subMask * 0.88) + subTex.rgb;
    float subShadow = clamp(1.0 - castShadow * 0.36, 0.58, 1.0);
    vec3 warmShadowCol = mix(uSauceColor * 1.15 + vec3(0.06, 0.012, 0.002), vec3(1.0), subShadow);
    vec3 turbidBed = mix(brothLit, submergedLayer, clamp(subMask * (0.55 + 0.45 * sauceMask), 0.0, 1.0)) * warmShadowCol;

    // --- 4. Crisp Foreground & Shallow-Peeking Haricot Beans (6-tap AO runs ONLY on foreground bean pixels -> saves 12 taps/px elsewhere!) ---
    vec3 beanLit = vec3(0.0);
    if (beanMask > 0.005) {
      float centerH = sampleFrontHeight(vUv);
      float aoOcc = 0.0;
      for (int i = 0; i < 6; i++) {
        float fi = float(i);
        float ang = fi * 1.04719755 + 0.35;
        float rad = (mod(fi, 2.0) < 0.5) ? 6.5 : 14.5;
        vec2 off = vec2(cos(ang), sin(ang)) * uTexelSize * rad;
        float nh = sampleFrontHeight(clamp(vUv + off, vec2(0.002), vec2(0.998)));
        aoOcc += smoothstep(0.020, 0.25, nh - centerH);
      }
      float ao = clamp(1.0 - (aoOcc / 6.0) * 0.66, 0.40, 1.0);
      // Crevices fill with lit sauce, not dark mahogany: no sticker outline around each bean
      vec3 warmCreviceTint = uSauceColor * 1.6 + uSauceScatterColor * 0.30;
      vec3 coloredAO = mix(warmCreviceTint, vec3(1.0), pow(ao, 1.15));
      float NoL = dot(nBean, L);
      float wrapDiff = clamp((NoL + 0.42) / 1.42, 0.0, 1.0);
      float NoV = max(dot(nBean, V), 0.08);

      float termZone = smoothstep(-0.35, 0.35, NoL) * smoothstep(0.75, 0.05, NoL);
      float sssRim = pow(1.0 - NoV, 1.85) * sssFactor * (0.36 + 0.80 * uBacklight);
      vec3 sssCol = mix(beanAlbedo * vec3(1.30, 0.74, 0.40), uSauceScatterColor * 1.15, 0.40) * (sssRim + termZone * 0.34) * 0.52;

      vec3 diffLight = keyLightCol * wrapDiff * mix(0.68, 1.0, dirShadow) + fillLightCol * (0.58 + 0.42 * nBean.y) + uSauceScatterColor * 0.18;
      beanLit = (beanAlbedo * diffLight + sssCol) * coloredAO * macroKey * macroShadowTint;

      // Smooth continuous transition: glass-kissing crowns (beanZ > 0.90) stay luminous creamy ivory-peach;
      // beans just 2-4mm behind front glass (beanZ = 0.62..0.90) glow warmly in translucent honey-apricot tomato glaze!
      float ndotv = max(0.32, nBean.z);
      float crevicePool = (1.0 - ao) * smoothstep(0.12, 0.55, sauceRaw);
      float shallowDip = smoothstep(0.92, 0.62, beanZ) * 0.82;
      // Clinging sauce glaze: every wet bean wears a thin film on its crown that thickens into a
      // wicked meniscus toward the silhouette, so bean edges dissolve into the surrounding sauce.
      float coat = mix(0.45, 1.0, smoothstep(0.10, 0.55, sauceRaw));
      float rimT = pow(clamp(1.0 - nBean.z, 0.0, 1.0), 1.4);
      float glazeFilm = coat * (0.12 + 0.08 * seedVar + 1.05 * rimT);
      float grazingFilm = (0.070 + 0.030 * seedVar) / ndotv + glazeFilm + shallowDip + orbEdgeThick * 0.36 + crevicePool * 0.68;
      grazingFilm *= (1.0 - glassPress * 0.34);

      vec3 trans = exp(-uSauceAbsorption * grazingFilm);
      beanLit = beanLit * trans + uSauceScatterColor * (1.0 - trans.g) * 0.16 * trans.r * macroKey + brothLit * (1.0 - trans.r) * 0.42;
      // Silhouette meniscus: the outermost rim takes on the surrounding broth so bean and sauce share one surface
      beanLit = mix(beanLit, turbidBed, coat * smoothstep(0.45, 0.92, rimT) * 0.55);
    }

    float sauceCov = sauceMask * (1.0 - exp(-sauceThick * 7.5));
    float bedCov = max(sauceCov, subMask * sauceMask);
    bodyCoverage = clamp(max(beanMask, bedCov), 0.0, 1.0);
    vec3 baseBody = mix(turbidBed, beanLit, beanMask);

    // --- 5. World-Locked Glossy Liquid Optics (Bean Crowns + Concave Inter-Bean Meniscus Arcs + 3D Falling Drop + Subtle Open Pool Sheen!) ---
    vec3 R_coat = reflect(-V, nCoat);
    float coatNoV = max(dot(nCoat, V), 0.18);
    float coatFresnel = schlickFresnel(coatNoV, 0.034);

    // Slightly broader on beans: one shared wet sauce film, not hard candy-shell glints per bean
    float wetRough = mix(0.056, 0.042, effGloss) + beanMask * 0.022;
    vec3 jewelRefl = evalStudioEnvReflection(R_coat, L, uWorldUpLocal, wetRough);

    // 5a. Silky curved pure-white liquid meniscus arcs cradling wet bean shoulders inside inter-bean valleys!
    float valleySauce = smoothstep(0.34, 0.76, sauceRaw);
    float valleyFillet = inBeanValley * smoothstep(0.08, 0.34, length(beanMeniscusGrad)) * valleySauce;
    float wingQuiet = smoothstep(0.20, 0.48, nOrb.z);
    // 5b. Crisp 3D curved studio highlight on detached falling tomato droplets & neck drip tips!
    float dropGloss = inFallCol * sauceMask * smoothstep(0.18, 0.50, dropEdge + 0.22) * 0.96;
    float wetCoverage = clamp(max(beanMask * smoothstep(0.58, 0.82, beanZ), max(valleyFillet * wingQuiet * 1.15, dropGloss)), 0.0, 1.0);
    float coatGain = effGloss * wetCoverage * mix(0.66, 1.0, dirShadow) * mix(0.74, 1.06, macroKey) * mix(1.0, 0.78, beanMask);

    // 5c. Living silky liquid sheen across the open sauce pool + flowing ribbon highlights (ZERO matte flat red paper!)
    vec3 poolRefl = evalStudioEnvReflection(reflect(-V, nWet), L, uWorldUpLocal, 0.13);
    float poolNoV = max(dot(nWet, V), 0.22);
    float poolFres = schlickFresnel(poolNoV, 0.036);
    float flowGlow = clamp(length(vel) * 0.35, 0.0, 0.45);
    float topHorizonBand = openSaucePool * smoothstep(0.28, 0.56, sauceRaw) * smoothstep(1.12, 0.56, sauceRaw);
    vec3 openPoolSheen = (poolRefl * (0.055 + 0.42 * poolFres) * openSaucePool * (0.62 + flowGlow)
                        + vec3(1.0, 0.92, 0.84) * topHorizonBand * 0.105 * macroKey) * effGloss;

    litBody = baseBody + jewelRefl * (0.085 + 0.88 * coatFresnel) * coatGain + openPoolSheen * (1.0 - beanMask);
  }

  // --- 6. Cohesive Glossy Falling Viscous Sauce Stream (strictly inside active waist pinch -> zero upper-bulb squiggles!) ---
  float filThick = filTex.r;
  float inStreamZone = smoothstep(0.24, 0.10, abs(p.y)) * smoothstep(0.22, 0.08, abs(p.x));
  if (filThick > 0.025 && inStreamZone > 0.01) {
    vec2 fNxy = filTex.gb / max(filThick, 0.04);
    float fNz = sqrt(max(0.10, 1.0 - clamp(dot(fNxy, fNxy), 0.0, 0.94)));
    vec3 nFil = normalize(vec3(fNxy, fNz));
    float fStretch = clamp(filTex.a / max(filThick, 0.04), 0.0, 1.0);

    float fNoL = clamp((dot(nFil, L) + 0.42) / 1.42, 0.0, 1.0);
    vec3 filBase = mix(uSauceColor * 1.10, uSauceScatterColor * 0.62, (0.28 + 0.42 * fStretch) * (0.55 + 0.75 * uBacklight));
    vec3 filRefl = evalStudioEnvReflection(reflect(-V, nFil), L, uWorldUpLocal, 0.048);
    float filFres = schlickFresnel(fNz, 0.034);
    vec3 filLit = filBase * (keyLightCol * fNoL + fillLightCol * 0.38)
                + uSauceScatterColor * (0.12 + 0.34 * uBacklight) * fStretch
                + filRefl * (0.04 + 0.35 * filFres) * effGloss;

    float filAlpha = clamp(smoothstep(0.04, 0.36, filThick) * (0.78 - 0.35 * fStretch), 0.0, 0.80) * inStreamZone;
    float visFil = filAlpha * (1.0 - beanMask * 0.88);
    if (visFil > 0.005) {
      litBody = mix(litBody, filLit, visFil);
      bodyCoverage = max(bodyCoverage, visFil);
    }
  }

  // --- 7. Organic Watercolor Burnt-Amber Glass Smears (skip dual fbm3 when resFilm is clean!) ---
  vec3 glassFilmCol = vec3(0.0);
  float glassFilmAlpha = 0.0;

  if (resFilm > 0.012) {
    float wcWarp = fbm3(p * 6.5 + vec2(1.4, -2.8));
    float wcDetail = fbm3(p * 15.0 + vec2(wcWarp * 2.2, -wcWarp * 1.6));
    float shapedFilm = resFilm * smoothstep(0.18, 0.78, wcDetail * 0.65 + wcWarp * 0.35);
    float smearMask = smoothstep(0.05, 0.48, shapedFilm);
    float contactEdge = smoothstep(0.03, 0.14, shapedFilm) * smoothstep(0.32, 0.12, shapedFilm);

    if (smearMask > 0.004 || contactEdge > 0.004) {
      vec2 rStep = uTexelSize * 2.8;
      float hR = texture(uResidue, vUv + vec2(rStep.x, 0.0)).r;
      float hL = texture(uResidue, vUv - vec2(rStep.x, 0.0)).r;
      float hU = texture(uResidue, vUv + vec2(0.0, rStep.y)).r;
      float hD = texture(uResidue, vUv - vec2(0.0, rStep.y)).r;
      vec2 filmGrad = vec2(hL - hR, hD - hU);
      float ridgeMag = clamp(length(filmGrad) * 3.6, 0.0, 1.0);
      vec3 nRes = normalize(vec3(filmGrad * 2.0, 1.0));

      float optD = shapedFilm * 0.85 + contactEdge * 0.75 + resEdge * 0.35;
      vec3 smearPigment = mix(uSauceScatterColor * 0.68, uSauceColor * 1.18, clamp(optD * 1.15, 0.0, 1.0));
      float rNoL = clamp((dot(nRes, L) + 0.45) / 1.45, 0.0, 1.0);
      vec3 filmDiff = smearPigment * (0.62 + 0.48 * rNoL + 0.45 * uBacklight) * macroKey;

      vec3 rRefl = evalStudioEnvReflection(reflect(-V, nRes), L, uWorldUpLocal, 0.14);
      float rFres = schlickFresnel(max(nRes.z, 0.15), 0.032);
      vec3 filmSpec = rRefl * (0.008 + 0.08 * rFres) * (0.12 + 0.45 * ridgeMag) * effGloss;

      glassFilmAlpha = clamp(smearMask * 0.20 + contactEdge * 0.22 + ridgeMag * 0.06, 0.0, 0.42);
      glassFilmCol = filmDiff + filmSpec;
    }
  }

  // Delicate warmth-driven inner-glass condensation mist
  float mistAlpha = smoothstep(0.10, 0.86, condMist) * 0.22 * (1.0 - glassFilmAlpha * 0.85);
  if (mistAlpha > 0.004) {
    float microMist = valueNoise(p * 36.0 + vec2(1.7, 5.3));
    vec3 mistCol = mix(vec3(0.22, 0.20, 0.19), vec3(0.95, 0.91, 0.86), 0.35 + 0.65 * uBacklight);
    mistCol *= (0.90 + 0.20 * microMist);
    float tot = clamp(glassFilmAlpha + mistAlpha * (1.0 - glassFilmAlpha), 0.0, 0.54);
    glassFilmCol = mix(mistCol, glassFilmCol, glassFilmAlpha / max(tot, 1e-4));
    glassFilmAlpha = tot;
  }

  float finalAlpha = clamp(bodyCoverage + glassFilmAlpha * (1.0 - bodyCoverage), 0.0, 1.0);
  vec3 finalColor = mix(glassFilmCol, litBody, bodyCoverage);

  // Subtle thick blown-glass contact rim shadow
  float innerRimAO = smoothstep(0.004, -0.052, hgSdf);
  finalColor *= mix(0.76, 1.0, innerRimAO);

  float bleedFade = smoothstep(0.024, 0.012, hgSdf);
  outInterior = vec4(finalColor * finalAlpha * bleedFade, finalAlpha * bleedFade);
}
