//@vert
in vec2 aPos;
out vec2 vUV;
void main() {
  vUV = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}
//@bright
precision highp float;
in vec2 vUV;
uniform sampler2D uTex;
uniform float uThreshold;
out vec4 outColor;
void main() {
  vec4 c = texture(uTex, vUV);
  float l = max(c.r, max(c.g, c.b));
  float k = smoothstep(uThreshold, uThreshold + 0.35, l);
  outColor = vec4(c.rgb * k, c.a * k);
}
//@blur
precision highp float;
in vec2 vUV;
uniform sampler2D uTex;
uniform vec2 uDir;
out vec4 outColor;
void main() {
  vec4 s = texture(uTex, vUV) * 0.227027;
  s += texture(uTex, vUV + uDir * 1.3846154) * 0.3162162;
  s += texture(uTex, vUV - uDir * 1.3846154) * 0.3162162;
  s += texture(uTex, vUV + uDir * 3.2307692) * 0.0702703;
  s += texture(uTex, vUV - uDir * 3.2307692) * 0.0702703;
  outColor = s;
}
//@composite
precision highp float;
in vec2 vUV;
uniform sampler2D uScene;
uniform sampler2D uBloom;
uniform float uBloomStrength;
out vec4 outColor;
void main() {
  vec4 s = texture(uScene, vUV);
  vec4 b = texture(uBloom, vUV) * uBloomStrength;
  vec4 c = s + b;
  // gentle tone map to keep dense additive regions from clipping hard
  vec3 rgb = c.rgb / (1.0 + max(c.r, max(c.g, c.b)) * 0.18);
  outColor = vec4(rgb, clamp(c.a, 0.0, 1.0));
}
