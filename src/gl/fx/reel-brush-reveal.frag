#version 300 es
precision highp float;
// Brush reveal (RS-1334): the picture painted on in dry strokes that start in the middle and run out to both sides.
uniform sampler2D u_input;
uniform float u_time;
uniform float u_center_x;
uniform float u_center_y;
uniform float u_wide;
uniform float u_tall;
uniform float u_length;
uniform float u_strokes;
in vec2 v_texCoord;
out vec4 fragColor;
float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
}
void main() {
  // the part of the layer the frame shows, 0 to 1
  vec2 uv = (v_texCoord - vec2(u_center_x, u_center_y)) / vec2(u_wide, u_tall) + 0.5;
  float p = clamp(u_time / max(u_length, 0.001), 0.0, 1.0);
  float n = max(1.0, floor(u_strokes)), m = 0.0;
  for (int k = -2; k <= 2; k++) {
    // strokes lie a little askew and over each other
    float y = uv.y * n + (uv.x - 0.5) * 1.6 + (noise(vec2(uv.x * 4.0, uv.y * 3.0)) - 0.5) * 0.5;
    float row = floor(y) + float(k);
    float far = clamp(abs(row + 0.5 - n * 0.5) / (n * 0.5), 0.0, 1.0);
    float t = clamp((p - far * 0.5) / 0.45, 0.0, 1.0);
    t = 1.0 - (1.0 - t) * (1.0 - t);
    float mid = 0.5 + (hash(vec2(row, 3.0)) - 0.5) * 0.5;
    float side = uv.x < mid ? 1.0 : 2.0;
    // bristles: long thin streaks that end at their own length
    float bristle = noise(vec2(y * 7.0, row * 5.0 + side * 17.0)) * 0.5 + noise(vec2(y * 30.0, side * 9.0)) * 0.5;
    float reach = t * 1.25 * (0.2 + 0.8 * mix(bristle, 1.0, t * t));
    float across = abs(y - row - 0.5) - (0.95 * sqrt(max(0.0, 1.0 - 0.75 * abs(uv.x - mid) / max(reach, 0.001))) + 0.3 * (noise(vec2(uv.x * 14.0, row * 11.0)) - 0.5));
    m = max(m, step(0.001, t) * smoothstep(0.012, -0.012, abs(uv.x - mid) - reach) * smoothstep(0.03, -0.03, across));
  }
  m = max(m, smoothstep(0.96, 1.0, p));
  vec4 src = texture(u_input, v_texCoord);
  fragColor = vec4(src.rgb, src.a * m);
}
