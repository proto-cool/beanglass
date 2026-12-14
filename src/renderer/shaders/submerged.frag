// Beanglass v3 Continuous Sauce-Gated Volumetric Turbidity Bean Shader:
// Renders mid-depth & deep-submerged 3D haricot beans ONLY where real tomato sauce covers them (uSauceField!),
// with smooth pop-free cross-fade (vOptSub 0.22 -> 0.46) and real 2-pass separable GPU Gaussian turbidity blur!
// ZERO floating blurry red polka-dots in open air, ZERO hard binary depth cliff!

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

uniform sampler2D uSauceField;
uniform float uNeckRadius;
uniform vec3 uBeanBaseColor;
uniform vec3 uBeanStainColor;
uniform vec3 uSauceColor;
uniform vec3 uSauceAbsorption;
uniform vec3 uSauceScatterColor;
uniform vec3 uLightDirLocal;

layout(location = 0) out vec4 outSubmerged;

void main() {
  float hgSdf = sdHourglassInterior(vWorldPos, uNeckRadius);
  if (hgSdf > 0.020) discard;

  // Smooth pop-free entry ramp + strict local sauce gating (airborne beans NEVER render as blurry red dots!)
  float subWeight = smoothstep(0.16, 0.36, vOptSub);
  if (subWeight < 0.004) discard;
  float localSauce = smoothstep(0.20, 0.48, texture(uSauceField, clamp(hgLocalToUV(vWorldPos), vec2(0.002), vec2(0.998))).r);
  if (localSauce < 0.01) discard;

  float h1 = fract(vSeed * 17.31);
  float h2 = fract(vSeed * 41.73);
  float foreshortenPick = smoothstep(0.80, 0.90, fract(vSeed * 53.71));
  float effAspect = mix(clamp(vAspect, 1.50, 1.70), mix(1.18, 1.32, fract(vSeed * 19.37)), foreshortenPick);

  // Matching fat blunt-ended super-ellipse haricot silhouette (p = 2.45)
  float rx = effAspect;
  float nx = vLocalIso.x / max(rx, 0.5);
  float bend = 0.140 + (h1 - 0.5) * 0.050;
  float arcY = bend * (0.50 - nx * nx);
  vec2 q = vec2(vLocalIso.x, vLocalIso.y - arcY);
  float taper = (h2 - 0.5) * 0.075;
  float ry = 1.0 + taper * clamp(nx, -1.0, 1.0);

  vec2 se = abs(vec2(q.x / rx, q.y / ry));
  float ell = pow(pow(se.x, 2.45) + pow(se.y, 2.45), 1.0 / 2.45);
  float sdf = (ell - 1.0) * 0.94;

  // Continuous optical submersion depth: 0.25 = legible warm honey-apricot mid bean -> 1.00 = dreamy deep russet silhouette!
  float optSub = clamp(vOptSub, 0.22, 1.0);
  float isDeep = smoothstep(0.42, 0.94, optSub);

  // Progressive optical turbidity softening: mid beans stay clearly legible (~2px GPU blur), deep beans dissolve softly!
  float aa = max(fwidth(sdf) * 1.35, 0.032) + isDeep * 0.26;
  if (sdf > aa * 0.55) discard;
  float cov = smoothstep(aa * 0.55, -aa * 0.88, sdf);
  if (cov < 0.005) discard;

  float dome = sqrt(max(0.0, 1.0 - clamp(ell * ell, 0.0, 1.0)));

  // Soft low-frequency 3D shading (no sharp per-bean highlights inside turbid sauce!)
  vec2 nLocalXY = clamp(vec2(-q.x / (rx * rx), -q.y / (ry * ry)) * 1.15, vec2(-0.85), vec2(0.85));
  vec2 nWorldXY = vec2(
    vRotCS.x * nLocalXY.x - vRotCS.y * nLocalXY.y,
    vRotCS.y * nLocalXY.x + vRotCS.x * nLocalXY.y
  );
  vec3 nBean = normalize(vec3(nWorldXY, sqrt(max(0.15, 1.0 - dot(nWorldXY, nWorldXY)))));
  vec3 L = normalize(uLightDirLocal);

  // Soft wrap illumination + macro 3D spherical bulb lighting
  vec3 nOrb = evalTwinOrbNormal(vWorldPos, uNeckRadius);
  float macroLight = clamp(dot(nOrb, L) * 0.52 + 0.56, 0.42, 1.10);
  float wrapL = clamp((dot(nBean, L) + 0.55) / 1.55, 0.0, 1.0);

  // Pale creamy bean smoothly attenuated by continuous Beer-Lambert sauce depth behind curved front glass!
  vec3 beanCol = mix(uBeanBaseColor, uBeanStainColor, (1.0 - dome) * 0.55) * (0.90 + 0.20 * h1);
  vec3 litBean = beanCol * (vec3(1.38, 1.28, 1.16) * wrapL + vec3(0.24)) * macroLight;

  // Continuous Beer-Lambert optical path (0.28 honey-apricot -> 0.80 warm amber -> 1.66 moody caramelized russet!)
  float optDepth = mix(0.28, 1.66, smoothstep(0.18, 0.98, optSub)) + (1.0 - dome) * 0.34;
  vec3 trans = exp(-uSauceAbsorption * optDepth);
  vec3 submergedRGB = litBean * trans * 1.24 + uSauceScatterColor * (1.0 - trans.g) * 0.18 * trans.r * macroLight;

  float alpha = cov * subWeight * localSauce * mix(0.96, 0.72, isDeep);
  outSubmerged = vec4(submergedRGB * alpha, alpha);
}
