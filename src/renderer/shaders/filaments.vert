// Instanced quadratic-Bezier stretchy viscous sauce filament vertex shader
// aEndPts:  (p0x, p0y, p1x, p1y)
// aMidMeta: (midX, midY, waistThick, stretch)

layout(location = 0) in vec4 aEndPts;
layout(location = 1) in vec4 aMidMeta;

out vec2 vPos;
out vec2 vP0;
out vec2 vP1;
out vec2 vMid;
out float vThick;
out float vStretch;

const vec2 QUAD[6] = vec2[6](
  vec2(0.0, 0.0),
  vec2(1.0, 0.0),
  vec2(1.0, 1.0),
  vec2(0.0, 0.0),
  vec2(1.0, 1.0),
  vec2(0.0, 1.0)
);

void main() {
  vec2 q = QUAD[gl_VertexID];
  vec2 p0 = aEndPts.xy;
  vec2 p1 = aEndPts.zw;
  vec2 mid = aMidMeta.xy;
  float thick = aMidMeta.z;

  float pad = thick * 3.2 + 0.015;
  vec2 bMin = min(min(p0, p1), mid) - vec2(pad);
  vec2 bMax = max(max(p0, p1), mid) + vec2(pad);
  vec2 localPos = mix(bMin, bMax, q);

  vec2 ndc = vec2(localPos.x / FBO_HALF_W, localPos.y / FBO_HALF_H);
  gl_Position = vec4(ndc, 0.0, 1.0);

  vPos = localPos;
  vP0 = p0;
  vP1 = p1;
  vMid = mid;
  vThick = thick;
  vStretch = aMidMeta.w;
}
