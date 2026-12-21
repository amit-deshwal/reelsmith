// RS-1287: what colour a stretch of a clip is, from small RGB frames (the clip analysis decodes 32x32 at 2 a second):
// its mean, the mean of its near-grey pixels (walls, roads, clouds, white shirts: what white balance should make grey)
// and the mean of its skin-coloured pixels (so a correction can be checked against skin). 0..1 display values.

export interface Rgb { r: number; g: number; b: number }
export interface ShotColor extends Rgb {
  /** mean luma (Rec.709 weights on the display values) */
  luma: number;
  /** mean of the near-grey pixels, when at least 4% of the picture is near grey */
  grey?: Rgb;
  /** mean of the skin-coloured pixels and their share of the picture, when at least 2% is skin */
  skin?: Rgb & { share: number };
}

export const lumaOf = (c: Rgb) => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;

/** Skin in YCbCr (8-bit, the usual box: Cb 77-127, Cr 133-173), on a pixel that is neither near black nor blown. */
export function isSkin(r: number, g: number, b: number): boolean {
  const y = 0.299 * r + 0.587 * g + 0.114 * b;
  const cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
  const cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
  return y > 40 && y < 235 && cb >= 77 && cb <= 127 && cr >= 133 && cr <= 173 && r > g && r > b;
}

/** Near grey: low saturation, not too dark or blown (those say nothing about the light's colour). */
const isGrey = (r: number, g: number, b: number) => {
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  return max > 38 && max < 245 && (max - min) / max < 0.16;
};

/** Running sums of the colour readings, so frames and windows add up. */
export interface ColorSums { n: number; r: number; g: number; b: number; gn: number; gr: number; gg: number; gb: number; sn: number; sr: number; sg: number; sb: number }
export const emptySums = (): ColorSums => ({ n: 0, r: 0, g: 0, b: 0, gn: 0, gr: 0, gg: 0, gb: 0, sn: 0, sr: 0, sg: 0, sb: 0 });

/** Add one rgb24 frame to the sums. */
export function addFrame(sums: ColorSums, rgb: Uint8Array): void {
  for (let i = 0; i + 2 < rgb.length; i += 3) {
    const r = rgb[i]!, g = rgb[i + 1]!, b = rgb[i + 2]!;
    sums.n += 1; sums.r += r; sums.g += g; sums.b += b;
    if (isGrey(r, g, b)) { sums.gn += 1; sums.gr += r; sums.gg += g; sums.gb += b; }
    if (isSkin(r, g, b)) { sums.sn += 1; sums.sr += r; sums.sg += g; sums.sb += b; }
  }
}

export function addSums(a: ColorSums, b: ColorSums): ColorSums {
  const out = { ...a };
  for (const k of Object.keys(out) as Array<keyof ColorSums>) out[k] += b[k];
  return out;
}

const r3 = (v: number) => Math.round(v * 1000) / 1000;

export function colorOf(s: ColorSums): ShotColor | undefined {
  if (!s.n) return undefined;
  const mean = { r: r3(s.r / s.n / 255), g: r3(s.g / s.n / 255), b: r3(s.b / s.n / 255) };
  return {
    ...mean, luma: r3(lumaOf(mean)),
    ...(s.gn >= s.n * 0.04 ? { grey: { r: r3(s.gr / s.gn / 255), g: r3(s.gg / s.gn / 255), b: r3(s.gb / s.gn / 255) } } : {}),
    ...(s.sn >= s.n * 0.02 ? { skin: { r: r3(s.sr / s.sn / 255), g: r3(s.sg / s.sn / 255), b: r3(s.sb / s.sn / 255), share: r3(s.sn / s.n) } } : {}),
  };
}

/** Mean of several readings, weighted (e.g. by how much of a shot each window covers). */
export function mixColors(parts: ReadonlyArray<{ color: ShotColor; weight: number }>): ShotColor | undefined {
  const all = parts.filter((p) => p.weight > 0);
  const total = all.reduce((n, p) => n + p.weight, 0);
  if (!total) return undefined;
  const avg = (pick: (c: ShotColor) => Rgb | undefined, w: (c: ShotColor) => number = () => 1) => {
    const xs = all.flatMap((p) => { const v = pick(p.color); return v ? [{ v, w: p.weight * w(p.color) }] : []; });
    const sum = xs.reduce((n, x) => n + x.w, 0);
    return sum ? { r: r3(xs.reduce((n, x) => n + x.v.r * x.w, 0) / sum), g: r3(xs.reduce((n, x) => n + x.v.g * x.w, 0) / sum), b: r3(xs.reduce((n, x) => n + x.v.b * x.w, 0) / sum), cover: sum / total } : undefined;
  };
  const mean = avg((c) => c)!;
  const grey = avg((c) => c.grey);
  const skin = avg((c) => c.skin, (c) => c.skin?.share ?? 0);
  const skinShare = all.reduce((n, p) => n + (p.color.skin?.share ?? 0) * p.weight, 0) / total;
  return {
    r: mean.r, g: mean.g, b: mean.b, luma: r3(lumaOf(mean)),
    ...(grey && grey.cover >= 0.5 ? { grey: { r: grey.r, g: grey.g, b: grey.b } } : {}),
    ...(skin && skinShare >= 0.02 ? { skin: { r: skin.r, g: skin.g, b: skin.b, share: r3(skinShare) } } : {}),
  };
}

/** Mean chroma of 8-bit pixels (distance from grey in CbCr, 0..~180, as ffmpeg's SATAVG); `step` bytes a pixel (3 or 4). */
export function meanChroma(px: ArrayLike<number>, step: 3 | 4): number {
  let sum = 0, n = 0;
  for (let i = 0; i + 2 < px.length; i += step) {
    const r = px[i]!, g = px[i + 1]!, b = px[i + 2]!;
    sum += Math.hypot(-0.168736 * r - 0.331264 * g + 0.5 * b, 0.5 * r - 0.418688 * g - 0.081312 * b); n += 1;
  }
  return n ? sum / n : 0;
}

/** HSV hue in degrees (0..360) of a colour; skin reads about 5-45. */
export function hueOf(c: Rgb): number {
  const max = Math.max(c.r, c.g, c.b), min = Math.min(c.r, c.g, c.b), d = max - min;
  if (d < 1e-6) return 0;
  const h = max === c.r ? ((c.g - c.b) / d) % 6 : max === c.g ? (c.b - c.r) / d + 2 : (c.r - c.g) / d + 4;
  return (h * 60 + 360) % 360;
}

/** Skin hue range a correction must keep skin inside (HSV degrees, across skin tones and warm or cool light). */
export const SKIN_HUE: [number, number] = [4, 48];
export const inSkinRange = (c: Rgb) => { const h = hueOf(c); return h >= SKIN_HUE[0] && h <= SKIN_HUE[1] && c.r > c.g && c.g >= c.b * 0.9; };

/** CIE76 colour difference of two display colours (sRGB, 0..1), for measuring the jump at a cut. */
export function deltaE(a: Rgb, b: Rgb): number {
  const la = labOf(a), lb = labOf(b);
  return Math.hypot(la[0] - lb[0], la[1] - lb[1], la[2] - lb[2]);
}

export function labOf(c: Rgb): [number, number, number] {
  const lin = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  const [r, g, b] = [lin(c.r), lin(c.g), lin(c.b)];
  const x = (0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047;
  const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const z = (0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883;
  const f = (t: number) => (t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116);
  return [116 * f(y) - 16, 500 * (f(x) - f(y)), 200 * (f(y) - f(z))];
}
