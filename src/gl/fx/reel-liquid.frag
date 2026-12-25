#version 300 es
precision highp float;
// Liquid colour (RS-1323): oily, iridescent colours that swirl and move, tinted by the light of the picture under them.
uniform sampler2D u_input;
uniform float u_time;
uniform float u_scale;
uniform float u_speed;
uniform float u_intensity;
uniform vec2 u_resolution;
in vec2 v_texCoord;
out vec4 fragColor;
void main() {
  vec4 src = texture(u_input, v_texCoord);
  float t = u_time * u_speed;
  vec2 p = (v_texCoord - 0.5) * vec2(u_resolution.x / max(u_resolution.y, 1.0), 1.0) * u_scale;
  // the plane folded into itself a few times: each fold bends the next
  for (int i = 1; i < 6; i++) {
    float k = float(i);
    p += vec2(0.7 / k * sin(k * p.y + t + 0.3 * k), 0.7 / k * cos(k * p.x + t * 0.8 + 1.7 * k));
  }
  float f = 0.5 + 0.5 * sin(p.x + p.y);
  vec3 c = 0.62 + 0.38 * cos(6.2832 * (f * 1.3 + p.x * 0.08 + vec3(0.0, 0.36, 0.62)));
  float sheen = pow(0.5 + 0.5 * sin((p.x - p.y) * 2.0), 6.0);
  c = mix(c, vec3(1.0), sheen * 0.55);
  float l = dot(src.rgb, vec3(0.2126, 0.7152, 0.0722));
  c *= 0.55 + 0.6 * l;
  fragColor = vec4(mix(src.rgb, c, u_intensity), src.a);
}
