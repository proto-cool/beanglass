in vec2 vUv;

uniform sampler2D uSource;
uniform vec2 uTexelStep;

layout(location = 0) out vec4 outBlur;

void main() {
  // Exact 9-tap separable Gaussian in 5 hardware-bilinear fetches (44% fewer texture reads, identical output!)
  vec4 acc = texture(uSource, vUv) * 0.2270270;
  vec2 off1 = uTexelStep * 1.3846154;
  vec2 off2 = uTexelStep * 3.2307692;
  acc += (texture(uSource, vUv + off1) + texture(uSource, vUv - off1)) * 0.3162162;
  acc += (texture(uSource, vUv + off2) + texture(uSource, vUv - off2)) * 0.0702700;
  outBlur = acc;
}
