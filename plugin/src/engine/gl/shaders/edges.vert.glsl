in vec2 aSeg;   // x = t (0..1 along the curve), y = side (-1 / 1)
in vec4 aEdge;  // from, to, kind, weight (0..1)
in float aSeed;

uniform mat4 uView;
uniform mat4 uProj;
uniform vec2 uViewport;
uniform float uWidth;
uniform float uOpacity;
uniform int uColorMode;      // 0 gradient, 1 uniform, 2 by kind, 3 by cluster
uniform vec3 uEdgeColor;
uniform vec3 uKindColor[5];
uniform float uKindAlpha[5];
uniform int uCurve;          // 0 straight, 1 arc, 2 bundled
uniform float uCurveAmt;
uniform int uFocus;
uniform float uDimAlpha;
uniform bool uOnlyActive;
uniform float uHighlight;
uniform float uDepthFade;
uniform vec2 uDepthRange;
uniform float uBrightness;

out vec4 vColor;
out float vSide;
out float vT;
out float vSeed;

vec3 bez(vec3 a, vec3 c, vec3 b, float t) {
  float u = 1.0 - t;
  return u * u * a + 2.0 * u * t * c + t * t * b;
}

void main() {
  vec4 pa = nodePos(aEdge.x);
  vec4 pb = nodePos(aEdge.y);
  float fa = floor(texelFetch(uState, texc(aEdge.x), 0).r * 255.0 + 0.5);
  float fb = floor(texelFetch(uState, texc(aEdge.y), 0).r * 255.0 + 0.5);
  int kind = int(aEdge.z + 0.5);
  bool hidden = flag(fa, 8.0) || flag(fb, 8.0);
  float g = min(pa.w, pb.w);
  bool isActive = flag(fa, 1.0) || flag(fb, 1.0) || flag(fa, 2.0) || flag(fb, 2.0);
  bool matched = flag(fa, 4.0) && flag(fb, 4.0);
  float alpha = uOpacity * uKindAlpha[kind] * (0.45 + 0.55 * aEdge.w);
  if (uOnlyActive && !isActive) alpha = 0.0;
  if (uFocus == 1 && !(matched || isActive)) alpha *= uDimAlpha;
  if (isActive) alpha = max(alpha, uHighlight);
  alpha *= g;
  if (hidden || alpha < 0.002) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  vec3 a = pa.xyz;
  vec3 b = pb.xyz;
  vec3 mid = (a + b) * 0.5;
  vec3 c = mid;
  float l = length(b - a);
  if (uCurve == 1) c = mid + normalize(mid + vec3(1e-4, 2e-4, 0.0)) * l * uCurveAmt * 0.5;
  else if (uCurve == 2) c = mid * (1.0 - uCurveAmt);
  float t = aSeg.x;
  vec3 p = bez(a, c, b, t);
  vec3 p2 = bez(a, c, b, min(t + 0.02, 1.0));
  vec3 p0 = bez(a, c, b, max(t - 0.02, 0.0));
  vec4 cp = uProj * uView * vec4(p, 1.0);
  vec4 c2 = uProj * uView * vec4(p2, 1.0);
  vec4 c0 = uProj * uView * vec4(p0, 1.0);
  vec2 s2 = c2.xy / max(c2.w, 1e-4) * uViewport;
  vec2 s0 = c0.xy / max(c0.w, 1e-4) * uViewport;
  vec2 dir = s2 - s0;
  dir = length(dir) > 1e-5 ? normalize(dir) : vec2(1.0, 0.0);
  vec2 perp = vec2(-dir.y, dir.x);
  float depth = max(-(uView * vec4(p, 1.0)).z, 1e-3);
  float dn = clamp((depth - uDepthRange.x) / max(uDepthRange.y - uDepthRange.x, 1e-3), 0.0, 1.0);
  alpha *= mix(1.0, 1.0 - uDepthFade, dn);

  vec3 ca = nodeStyle(aEdge.x).rgb;
  vec3 cb = nodeStyle(aEdge.y).rgb;
  vec3 col;
  if (uColorMode == 0) col = mix(ca, cb, t);
  else if (uColorMode == 1) col = uEdgeColor;
  else if (uColorMode == 2) col = uKindColor[kind];
  else col = ca;
  if (isActive) col = mix(col, vec3(1.0), 0.25);
  vColor = vec4(col * uBrightness, alpha);
  vSide = aSeg.y;
  vT = t;
  vSeed = aSeed;
  float w = uWidth * (isActive ? 1.6 : 1.0) + 1.0; // +1px for antialiasing
  gl_Position = cp + vec4(perp * aSeg.y * w / uViewport * cp.w, 0.0, 0.0);
}
