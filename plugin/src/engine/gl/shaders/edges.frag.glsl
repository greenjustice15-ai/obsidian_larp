precision highp float;
in vec4 vColor;
in float vSide;
in float vT;
in float vSeed;
uniform float uTime;
uniform bool uPulses;
uniform float uPulseSpeed;
uniform float uPulseDensity;
uniform float uPulseLen;
uniform float uWidth;
uniform bool uAdditive;
out vec4 outColor;

void main() {
  float w = uWidth + 1.0;
  float edge = 1.0 - smoothstep(max(uWidth / w, 0.2), 1.0, abs(vSide));
  float a = vColor.a * edge;
  vec3 col = vColor.rgb;
  if (uPulses) {
    float ph = fract(vT * uPulseDensity - uTime * uPulseSpeed + vSeed * 7.0);
    float p = smoothstep(1.0 - uPulseLen, 1.0, ph);
    a += p * 0.6 * min(1.0, vColor.a * 6.0);
    col = mix(col, vec3(1.0), p * 0.4);
  }
  if (a < 0.001) discard;
  if (uAdditive) outColor = vec4(col * a, a);
  else outColor = vec4(col * clamp(a, 0.0, 1.0), clamp(a, 0.0, 1.0));
}
