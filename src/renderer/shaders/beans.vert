// Instanced hyperrealistic 3D-depth cooked haricot bean vertex shader
// Per-instance attributes:
// aCenterAngle: (bx, by, cosA, sinA)
// aShape:       (hl_persp, hw_persp, glassDepth[0=frontGlass..1=backWall], rollPhase)
// aTraits:      (seed, softSquash[0..1], sauceImmersion[0..1], optSubmersion[0=crisp..1=deep])

layout(location = 0) in vec4 aCenterAngle;
layout(location = 1) in vec4 aShape;
layout(location = 2) in vec4 aTraits;

out vec2 vLocalIso;
out vec2 vWorldPos;
out vec2 vRotCS;
out float vAspect;
out float vGlassDepth;
out float vRollPhase;
out float vSeed;
out float vSquash;
out float vImmersion;
out float vOptSub;

const vec2 QUAD[6] = vec2[6](
  vec2(-1.0, -1.0),
  vec2( 1.0, -1.0),
  vec2( 1.0,  1.0),
  vec2(-1.0, -1.0),
  vec2( 1.0,  1.0),
  vec2(-1.0,  1.0)
);

void main() {
  vec2 q = QUAD[gl_VertexID];
  float hl = aShape.x;
  float hw = aShape.y;
  float aspect = hl / max(hw, 1e-4);

  // Authentic tender cooked-bean viscoelastic give (soft 10.5% volume-preserving bulge under squeeze/impact!)
  float sq = clamp(aTraits.y, 0.0, 1.0) * 0.105;
  float blurPad = clamp(aTraits.w, 0.0, 1.0) * 0.44;
  float padX = (aspect * 0.66 + 1.26 + blurPad);
  float padY = (1.46 + blurPad);

  vec2 localIso = vec2(q.x * padX, q.y * padY);
  // Apply soft cooked-bean compression squash directly in metric space so silhouette smoothly widens/flattens!
  vec2 localMetric = vec2(localIso.x * (1.0 + sq), localIso.y * (1.0 - sq * 0.62)) * hw;

  float c = aCenterAngle.z;
  float s = aCenterAngle.w;
  vec2 worldPos = aCenterAngle.xy + vec2(
    c * localMetric.x - s * localMetric.y,
    s * localMetric.x + c * localMetric.y
  );

  vec2 ndc = vec2(worldPos.x / FBO_HALF_W, worldPos.y / FBO_HALF_H);
  gl_Position = vec4(ndc, 0.0, 1.0);

  vLocalIso = localIso;
  vWorldPos = worldPos;
  vRotCS = vec2(c, s);
  vAspect = aspect;
  vGlassDepth = aShape.z;
  vRollPhase = aShape.w;
  vSeed = aTraits.x;
  vSquash = aTraits.y;
  vImmersion = aTraits.z;
  vOptSub = aTraits.w;
}
