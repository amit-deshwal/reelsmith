#version 300 es
precision highp float;
// Retouch (CapCut's Retouch, Edits' "Smooth"): skin on the people in the shot is smoothed and evened, while eyes, brows, hair,
// lips' edges and everything behind them stay sharp. Only pixels that are inside the person matte AND skin-coloured are
// touched, so sand, wood or a tan wall behind someone is never smoothed. The smoothing is an edge-preserving average (a
// bilateral filter over a golden-angle disc of taps), weighted by how skin-like each tap is so a dark brow never bleeds
// into the forehead; part of the fine detail is added back so skin keeps its pores instead of turning to plastic.
uniform sampler2D u_input;
uniform sampler2D u_mask;
uniform vec2 u_resolution;
uniform float u_smooth;  // 0..1: how much
uniform float u_texture; // 0..1: share of the fine detail kept
uniform float u_even;    // 0..1: red patches calmed toward the skin's own tone
uniform float u_glow;    // 0..1: skin lifted a little brighter
in vec2 v_texCoord;
out vec4 fragColor;

const int TAPS = 24;

vec3 toYcc(vec3 c) {
  float y = dot(c, vec3(0.299, 0.587, 0.114));
  return vec3(y, (c.b - y) * 0.564 + 0.5, (c.r - y) * 0.713 + 0.5);
}
vec3 fromYcc(vec3 q) {
  float r = q.x + (q.z - 0.5) / 0.713;
  float b = q.x + (q.y - 0.5) / 0.564;
  return vec3(r, (q.x - 0.299 * r - 0.114 * b) / 0.587, b);
}
// The skin cluster in CbCr (Chai & Ngan: Cb 77..127, Cr 133..173 of 255; it holds pale to dark skin alike), widened toward
// red so faces under warm club or sunset light still count (the person matte keeps the room out), soft-edged, with deep
// shadow and blown highlights left out.
float skinOf(vec3 c) {
  vec3 q = toYcc(c);
  vec2 d = (q.yz - vec2(0.40, 0.62)) / vec2(0.11, 0.10);
  return (1.0 - smoothstep(0.85, 1.3, length(d))) * smoothstep(0.06, 0.16, q.x) * (1.0 - smoothstep(0.93, 0.99, q.x));
}

void main() {
  vec2 uv = v_texCoord;
  vec4 src = texture(u_input, uv);
  vec3 c = src.rgb;
  float person = smoothstep(0.3, 0.6, texture(u_mask, uv).r);
  float skin = skinOf(c) * person;
  if (skin < 0.004 || u_smooth + u_even + u_glow < 0.001) { fragColor = src; return; }

  // radius in pixels: ~4..16 px on a 1080x1920 frame (a blemish on a close face), scaled with the frame
  float radius = mix(4.0, 16.0, clamp(u_smooth, 0.0, 1.0)) * u_resolution.y / 1920.0;
  vec2 px = radius / max(u_resolution, vec2(1.0));
  float sigma = mix(0.04, 0.11, clamp(u_smooth, 0.0, 1.0));
  float k = 1.0 / (2.0 * sigma * sigma);
  vec3 sum = c;
  float wsum = 1.0;
  // the colour of the skin around (twice as wide, skin taps only), for evening out blotches without moving the skin's tone
  vec2 around = toYcc(c).yz;
  float aroundW = 1.0;
  for (int i = 0; i < TAPS; i++) {
    float fi = float(i) + 0.5;
    float r = sqrt(fi / float(TAPS));
    float a = fi * 2.399963;
    vec3 s = texture(u_input, clamp(uv + vec2(cos(a), sin(a)) * r * px, 0.0, 1.0)).rgb;
    vec3 dc = s - c;
    float w = exp(-dot(dc, dc) * k) * mix(0.15, 1.0, skinOf(s));
    sum += s * w;
    wsum += w;
    vec3 s2 = texture(u_input, clamp(uv + vec2(cos(a + 1.3), sin(a + 1.3)) * r * px * 2.5, 0.0, 1.0)).rgb;
    float w2 = skinOf(s2);
    around += toYcc(s2).yz * w2;
    aroundW += w2;
  }
  around /= aroundW;
  vec3 smoothed = sum / wsum;
  vec3 retouched = smoothed + (c - smoothed) * clamp(u_texture, 0.0, 1.0);

  // even out blotches (a red patch, a shadowed cheek's colour) toward the skin around it, and lift the skin a touch
  vec3 q = toYcc(retouched);
  q.yz = mix(q.yz, around, 0.7 * clamp(u_even, 0.0, 1.0));
  q.x += (1.0 - q.x) * 0.07 * u_glow;
  retouched = clamp(fromYcc(q), 0.0, 1.0);

  float amount = skin * smoothstep(0.0, 0.15, u_smooth + u_even + u_glow);
  fragColor = vec4(mix(c, retouched, amount), src.a);
}
