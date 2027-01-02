#version 300 es
precision highp float;
// Torn photo (RS-1334): the picture as a piece of paper ripped out by hand: a ragged white paper edge and a soft shadow.
uniform sampler2D u_input;
uniform float u_width;
uniform float u_height;
uniform float u_center_x;
uniform float u_center_y;
uniform float u_wide;
uniform float u_tall;
uniform float u_rough;
uniform float u_seed;
in vec2 v_texCoord;
out vec4 fragColor;
float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
}
float rip(vec2 p) { return noise(p * 5.0) * 0.6 + noise(p * 19.0) * 0.28 + noise(p * 70.0) * 0.12; }
void main() {
  vec2 res = vec2(u_width, u_height);
  vec2 box = vec2(u_wide, u_tall) * res;
  float unit = min(box.x, box.y);
  // pixels from the nearest side, in shares of the short side; over 0 inside
  vec2 q = (v_texCoord - vec2(u_center_x, u_center_y)) * res;
  vec2 d = box * 0.5 - abs(q);
  float inside = min(d.x, d.y) / unit;
  vec2 at = q / unit + u_seed * 7.3;
  float paper = inside - u_rough * rip(at);
  float print = paper - u_rough * (0.1 + 0.45 * rip(at * 1.3 + 31.0));
  float px = 1.5 / unit;
  float body = smoothstep(-px, px, paper);
  float shade = smoothstep(-0.02, 0.01, paper) * 0.4;
  vec4 src = texture(u_input, v_texCoord);
  vec3 sheet = vec3(0.97, 0.96, 0.93) * (0.9 + 0.1 * noise(at * 90.0));
  vec3 col = mix(sheet, src.rgb, smoothstep(-px, px, print));
  float a = max(body, shade);
  fragColor = vec4(mix(vec3(0.0), col, body / max(a, 0.001)), a * src.a);
}
