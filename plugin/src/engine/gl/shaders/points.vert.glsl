in vec2 aCorner;
in vec4 aPosA;   // dust only: xyz from, w stagger
in vec3 aPosB;   // dust only: xyz to
in float aOwner; // node index (dust: owner node)
in float aSeed;  // 0..1
in float aKind;  // 0 node, 1 dust, 2 sub-point

uniform bool uNodePass;
uniform mat4 uView;
uniform mat4 uProj;
uniform vec2 uViewport;
uniform float uPxScale;
uniform bool uOrtho;
uniform float uSizeScale;
uniform float uMinPx;
uniform float uMaxPx;
uniform float uDustSize;
uniform float uDustAlpha;
uniform float uSubSize;
uniform float uGlowRadius;
uniform float uTime;
uniform float uTwinkle;
uniform float uDepthFade;
uniform float uDepthSize;
uniform vec2 uDepthRange;
uniform int uFocus;          // 1 = something is highlighted, dim the rest
uniform float uDimAlpha;
uniform float uHoverScale;
uniform float uHeatGlow;
uniform float uHeatPulse;
uniform float uFadeOld;
uniform float uBrightness;
uniform float uSaturation;
uniform float uContrast;
uniform vec3 uHoverColor;
uniform float uSelectRing;
uniform float uBaseSize;
uniform float uDustVar;

out vec4 vColor;
out vec2 vUV;
out float vCore;
out float vRing;
out float vGlow;  // 0..1: halo on this point (glow mode "hubs only" zeroes non-hubs)

vec3 adjust(vec3 c) {
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = mix(vec3(l), c, uSaturation);
  c = (c - 0.5) * uContrast + 0.5;
  return max(c * uBrightness, 0.0);
}

void main() {
  vec4 sty = nodeStyle(aOwner);
  vec4 st = texelFetch(uState, texc(aOwner), 0);
  float flags = floor(st.r * 255.0 + 0.5);
  bool hidden = flag(flags, 8.0);
  bool isNode = aKind < 0.5;
  vec3 p;
  float g;
  if (uNodePass) {
    vec4 np = nodePos(aOwner);
    p = np.xyz;
    g = np.w;
  } else {
    vec3 m = morphPos(aPosA.xyz, aPosB, aPosA.w);
    float birth = texelFetch(uPosB, texc(aOwner), 0).w + aSeed * 0.01;
    g = growK(birth);
    p = growPos(m, g);
  }
  if (hidden || g <= 0.0) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  vec4 vp = uView * vec4(p, 1.0);
  vec4 clip = uProj * vp;
  float depth = max(-vp.z, 1e-3);
  float dn = clamp((depth - uDepthRange.x) / max(uDepthRange.y - uDepthRange.x, 1e-3), 0.0, 1.0);

  bool hover = flag(flags, 1.0);
  bool sel = flag(flags, 2.0);
  bool match = flag(flags, 4.0);
  bool nb = flag(flags, 32.0);

  float size = isNode ? sty.a * uSizeScale : uBaseSize * uSizeScale;
  float minPx = uMinPx;
  float alpha = 1.0;
  if (aKind > 1.5) {
    size *= uSubSize * (0.7 + 0.6 * aSeed);
    alpha = min(1.0, uDustAlpha * 2.0);
    minPx *= 0.75;
  } else if (aKind > 0.5) {
    size *= uDustSize * (0.55 + 0.9 * aSeed);
    alpha = uDustAlpha;
    minPx *= 0.6;
  }
  float px = uOrtho ? size * uPxScale : size * uPxScale / depth;
  px *= mix(1.0, 1.0 - uDepthSize, dn);
  px = clamp(px, minPx, uMaxPx);
  if (isNode && (hover || sel)) px *= uHoverScale;

  alpha *= mix(1.0, 1.0 - uDepthFade, dn);
  if (uFocus == 1 && !(match || hover || sel || nb)) alpha *= uDimAlpha;
  float heat = st.g;
  float bright = 1.0 + heat * uHeatGlow * (1.0 + uHeatPulse * 0.6 * sin(uTime * 3.0 + aSeed * 6.2831));
  alpha *= 1.0 - st.b * uFadeOld;
  if (uTwinkle > 0.0) alpha *= 1.0 - uTwinkle * 0.5 * (1.0 + sin(uTime * (1.2 + aSeed * 2.4) + aSeed * 40.0));
  bright *= 1.0 + (1.0 - g) * 1.8;

  vec3 col = adjust(sty.rgb) * bright;
  if (!isNode) col *= 1.0 + (aSeed - 0.5) * 2.0 * uDustVar;
  if (isNode && hover) col = mix(col, uHoverColor, 0.35) * 1.4;
  vColor = vec4(col, alpha);
  vRing = (isNode && sel) ? uSelectRing : 0.0;
  vGlow = st.a;

  float quad = px * (1.0 + uGlowRadius);
  vCore = 1.0 / (1.0 + uGlowRadius);
  vUV = aCorner;
  gl_Position = clip + vec4(aCorner * quad / uViewport * clip.w, 0.0, 0.0);
}
