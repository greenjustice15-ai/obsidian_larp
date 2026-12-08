// Shared by point and edge vertex shaders: morphing, growth, state lookups.
uniform highp sampler2D uPosA;   // xyz = from position, w = stagger
uniform highp sampler2D uPosB;   // xyz = to position,   w = birth (0..1)
uniform highp sampler2D uStyle;  // rgb = colour, a = size
uniform highp sampler2D uStyleOld;
uniform highp sampler2D uState;  // r = flags, g = heat, b = age fade
uniform int uTexW;
uniform float uMorph;
uniform float uStaggerAmt;
uniform float uSwirl;
uniform int uEase;
uniform float uGrow;
uniform float uGrowWin;
uniform vec3 uGrowOrigin;
uniform float uStyleMix;

ivec2 texc(float i) {
  int ii = int(i + 0.5);
  return ivec2(ii % uTexW, ii / uTexW);
}

float easeF(float t) {
  if (uEase == 0) return t;
  if (uEase == 1) return t < 0.5 ? 4.0 * t * t * t : 1.0 - pow(-2.0 * t + 2.0, 3.0) / 2.0;
  if (uEase == 2) return t < 0.5 ? 16.0 * t * t * t * t * t : 1.0 - pow(-2.0 * t + 2.0, 5.0) / 2.0;
  return -(cos(3.14159265 * t) - 1.0) / 2.0;
}

vec3 morphPos(vec3 a, vec3 b, float s) {
  float t = clamp((uMorph - s * uStaggerAmt) / max(1.0 - uStaggerAmt, 1e-3), 0.0, 1.0);
  t = easeF(t);
  vec3 p = mix(a, b, t);
  vec3 d = b - a;
  float l = length(d);
  if (uSwirl > 0.0 && l > 1e-4) {
    vec3 side = normalize(cross(d / l, vec3(0.0, 1.0, 0.0)) + vec3(1e-4));
    p += side * sin(3.14159265 * t) * uSwirl * l * 0.5;
  }
  return p;
}

float growK(float birth) {
  if (uGrow >= 1.0) return 1.0;
  return clamp((uGrow * (1.0 + uGrowWin) - birth) / max(uGrowWin, 1e-3), 0.0, 1.0);
}

vec3 growPos(vec3 p, float g) {
  float e = 1.0 - pow(1.0 - g, 3.0);
  return mix(uGrowOrigin, p, e);
}

bool flag(float flags, float bit) {
  return mod(floor(flags / bit), 2.0) > 0.5;
}

// Node position at the current morph/growth state. w = growth (0 = unborn).
vec4 nodePos(float idx) {
  vec4 pa = texelFetch(uPosA, texc(idx), 0);
  vec4 pb = texelFetch(uPosB, texc(idx), 0);
  vec3 p = morphPos(pa.xyz, pb.xyz, pa.w);
  float g = growK(pb.w);
  return vec4(growPos(p, g), g);
}

vec4 nodeStyle(float idx) {
  return mix(texelFetch(uStyleOld, texc(idx), 0), texelFetch(uStyle, texc(idx), 0), uStyleMix);
}
