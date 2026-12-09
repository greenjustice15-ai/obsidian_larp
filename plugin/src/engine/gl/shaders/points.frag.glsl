precision highp float;
in vec4 vColor;
in vec2 vUV;
in float vCore;
in float vRing;
in float vGlow;
uniform int uSprite;        // 0 soft, 1 hard, 2 ring, 3 diamond, 4 cross
uniform float uGlowIntensity;
uniform float uCoreBright;
uniform bool uAdditive;
out vec4 outColor;

void main() {
  float r = length(vUV);
  if (r > 1.0) discard;
  float rc = r / vCore;
  vec2 q = abs(vUV) / vCore;
  float c;
  if (uSprite == 0) c = exp(-rc * rc * 3.2);
  else if (uSprite == 1) c = 1.0 - smoothstep(0.8, 1.0, rc);
  else if (uSprite == 2) c = smoothstep(0.45, 0.62, rc) * (1.0 - smoothstep(0.82, 1.0, rc));
  else if (uSprite == 3) c = 1.0 - smoothstep(0.75, 1.0, q.x + q.y);
  else c = max(1.0 - smoothstep(0.12, 0.25, q.x), 1.0 - smoothstep(0.12, 0.25, q.y)) * (1.0 - smoothstep(0.8, 1.0, max(q.x, q.y)));
  float glow = exp(-r * r * 5.0) * uGlowIntensity * 0.45 * vGlow * (1.0 - smoothstep(0.7, 1.0, r));
  float ring = vRing > 0.0 ? (smoothstep(0.62, 0.72, r) * (1.0 - smoothstep(0.78, 0.9, r))) * vRing : 0.0;
  float v = c * uCoreBright + glow + ring;
  float a = v * vColor.a;
  if (a < 0.002) discard;
  if (uAdditive) {
    outColor = vec4(vColor.rgb * a, a);
  } else {
    float aa = clamp(a, 0.0, 1.0);
    outColor = vec4(vColor.rgb * aa, aa);
  }
}
