//@vert
in vec3 aPos;
in float aAlpha;
uniform mat4 uView;
uniform mat4 uProj;
uniform float uPointSize;
out float vAlpha;
void main() {
  vAlpha = aAlpha;
  gl_Position = uProj * uView * vec4(aPos, 1.0);
  gl_PointSize = uPointSize;
}
//@frag
precision highp float;
in float vAlpha;
uniform vec3 uColor;
uniform float uAlpha;
uniform bool uRound;
out vec4 outColor;
void main() {
  float a = vAlpha * uAlpha;
  if (uRound) {
    vec2 d = gl_PointCoord - 0.5;
    a *= 1.0 - smoothstep(0.2, 0.5, length(d));
  }
  if (a < 0.002) discard;
  outColor = vec4(uColor * a, a);
}
