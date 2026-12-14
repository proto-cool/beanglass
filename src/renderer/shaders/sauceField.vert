// Sauce v2 Anisotropic Velocity-Stretched Fluid Parcel Vertex Shader
// Stretching moving fluid parcels along their velocity vector transforms pouring/falling sauce
// from discrete polka-dots into continuous, silky, tapering ribbons & teardrop streams!
// aData0: (localX, localY, vx, vy)
// aData1: (radius, seed, weight, coatFlag)

layout(location = 0) in vec4 aData0;
layout(location = 1) in vec4 aData1;

out vec2 vQuad;
out vec2 vVel;
out float vSeed;
out float vWeight;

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
  float r = aData1.x;
  vec2 vel = aData0.zw;
  float spd = length(vel);

  // Volume-preserving anisotropic velocity stretch:
  // Free SPH sauce parcels (aData1.w < 0.5) elongate into silky continuous pouring ribbons;
  // bean crevice coats (aData1.w >= 0.5) stay snug around their bean without creating air comet tails!
  vec2 dir = spd > 0.04 ? vel / spd : vec2(0.0, -1.0);
  vec2 perp = vec2(-dir.y, dir.x);
  float isBeanCoat = step(0.5, aData1.w);
  float stretch = mix(1.0 + clamp(spd * 0.90, 0.0, 2.40), 1.0 + clamp(spd * 0.22, 0.0, 0.38), isBeanCoat);
  float narrow = 1.0 / sqrt(stretch);

  vec2 offset = dir * (q.x * r * stretch) + perp * (q.y * r * narrow);
  vec2 localPos = aData0.xy + offset;

  vec2 ndc = vec2(localPos.x / FBO_HALF_W, localPos.y / FBO_HALF_H);
  gl_Position = vec4(ndc, 0.0, 1.0);

  vQuad = q;
  vVel = vel;
  vSeed = aData1.y;
  vWeight = aData1.z;
}
