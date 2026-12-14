in vec2 vQuad;
in vec2 vVel;
in float vSeed;
in float vWeight;

layout(location = 0) out vec4 outField;

void main() {
  float r2 = dot(vQuad, vQuad);
  if (r2 >= 1.0) discard;

  // Smooth C2 quartic metaball kernel for velvety continuous sauce surface
  float k = 1.0 - r2;
  float w = k * k * k * vWeight;

  // Additive accumulation: (thickness, vx*w, vy*w, seed*w)
  outField = vec4(w, vVel.x * w, vVel.y * w, vSeed * w);
}
