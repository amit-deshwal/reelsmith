// RS-1286: footage that should not be used, and shaky shots. Pure readings over frames the server decodes
// (server/reelsmith/footageFlaws.ts): text burned into the picture (a forwarded clip's watermark or handle, a burned-in
// caption, a screen recording), bars around the picture (letterbox or pillarbox padding) and how much the camera shakes.

/** One line of text Apple Vision read in a frame; box is x, y, w, h in 0..1 of the frame, top-left origin. */
export interface TextLine { s: string; c: number; box: [number, number, number, number] }
export interface TextFrame { t: number; lines: TextLine[] }

/** A stretch of the clip with text burned into the picture, source seconds. */
export interface BurnedText {
  from: number; to: number;
  /** the text as read (the clearest reading) */
  text: string;
  /** watermark: small, at an edge or corner; caption: burned-in subtitle or title; screen: a screen recording, text everywhere */
  kind: 'watermark' | 'caption' | 'screen';
  box: [number, number, number, number];
}

/** The picture inside its bars, 0..1 of the frame. */
export interface ContentRect { x: number; y: number; w: number; h: number }

export interface FootageFlaws {
  text?: BurnedText[];
  /** the picture area when the clip has bars around it (absent when it fills the frame) */
  content?: ContentRect;
  /** camera shake: jitter of the camera path, in % of the frame's width (RMS); absent when not measured */
  shake?: number;
  /** shot on an iPhone (its own stabilisation is good: never stabilised again) */
  iphone?: boolean;
}

/** Shake above this (RMS % of the width) reads as shaky on a phone screen; iPhone clips measured 0.05-0.35. */
export const SHAKY = 0.6;

const centre = (b: TextLine['box']) => [b[0] + b[2] / 2, b[1] + b[3] / 2] as const;
const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}@#]+/gu, '');

/** Similarity of two readings, 0..1 (shared characters in order over the longer one), so "@rohan_k" ~ "@rohan k". */
export function textSimilarity(a: string, b: string): number {
  const x = norm(a), y = norm(b);
  if (!x.length || !y.length) return 0;
  const prev = new Array<number>(y.length + 1).fill(0);
  for (let i = 1; i <= x.length; i += 1) {
    let diag = 0;
    for (let j = 1; j <= y.length; j += 1) {
      const up = prev[j]!;
      prev[j] = x[i - 1] === y[j - 1] ? diag + 1 : Math.max(prev[j]!, prev[j - 1]!);
      diag = up;
    }
  }
  return prev[y.length]! / Math.max(x.length, y.length);
}

/** A burned-in overlay does not move: the same text stays within this of where it was (scene text on a phone drifts more). */
const STILL = 0.012;
/** At least this long on screen to count (s). */
const MIN_TEXT_SEC = 2;
/** A frame with this many lines of text is a screen, a document or a chat: a screen recording when most frames are. */
const SCREEN_LINES = 6;

interface Track { first: number; last: number; seen: number; best: TextLine; box: TextLine['box'] }

/**
 * Stretches of burned-in text. A line counts when the same text stays at the same place (within STILL of the frame)
 * for MIN_TEXT_SEC or more; a gap of one sample is allowed (Vision misses a line now and then on busy pictures).
 * `step` is the seconds between samples.
 */
export function burnedText(frames: readonly TextFrame[], step: number): BurnedText[] {
  const readable = (l: TextLine) => l.c >= 0.4 && norm(l.s).length >= 2;
  const screenFrames = frames.filter((f) => f.lines.filter(readable).length >= SCREEN_LINES).length;
  if (frames.length >= 2 && screenFrames >= Math.max(2, frames.length * 0.5)) {
    const all = frames.flatMap((f) => f.lines.filter(readable));
    const best = [...all].sort((a, b) => b.c * b.s.length - a.c * a.s.length)[0]!;
    return [{ from: frames[0]!.t, to: frames[frames.length - 1]!.t + step, text: best.s.slice(0, 40), kind: 'screen', box: [0, 0, 1, 1] }];
  }
  const open: Track[] = [];
  const done: Track[] = [];
  frames.forEach((f, i) => {
    for (const l of f.lines.filter(readable)) {
      const [cx, cy] = centre(l.box);
      const t = open.find((k) => k.last >= i - 2 && k.last < i && Math.hypot(centre(k.box)[0] - cx, centre(k.box)[1] - cy) <= STILL
        && Math.abs(k.box[3] - l.box[3]) <= Math.max(0.006, k.box[3] * 0.3) && textSimilarity(k.best.s, l.s) >= 0.6);
      if (t) { t.last = i; t.seen += 1; if (l.c > t.best.c) t.best = l; }
      else open.push({ first: i, last: i, seen: 1, best: l, box: l.box });
    }
    for (let k = open.length - 1; k >= 0; k -= 1) if (open[k]!.last < i - 1) done.push(...open.splice(k, 1));
  });
  done.push(...open);
  const out: BurnedText[] = [];
  for (const k of done) {
    const from = frames[k.first]!.t, to = frames[k.last]!.t + step;
    if (to - from < MIN_TEXT_SEC || k.seen < 2) continue;
    const [x, y, w, h] = k.box;
    const edge = y < 0.16 || y + h > 0.84 || x + w < 0.3 || x > 0.7;
    // a burned-in subtitle or title is centred and readable on a phone; small text off-centre that holds still is the
    // scene itself (a car's odometer filmed from the seat)
    const kind: BurnedText['kind'] | null = edge && h < 0.06 && w < 0.5 ? 'watermark' : Math.abs(x + w / 2 - 0.5) < 0.06 && h >= 0.025 ? 'caption' : null;
    if (!kind) continue;
    out.push({ from: round1(from), to: round1(to), text: k.best.s.slice(0, 40), kind, box: [x, y, w, h].map(round3) as BurnedText['box'] });
  }
  return mergeStretches(out);
}

/** Lines of one overlay (a two-line watermark, a handle under a logo) side by side become one stretch per kind. */
function mergeStretches(xs: BurnedText[]): BurnedText[] {
  const sorted = [...xs].sort((a, b) => a.from - b.from);
  const out: BurnedText[] = [];
  for (const x of sorted) {
    const prev = out.find((o) => o.kind === x.kind && x.from <= o.to + 0.5 && x.to >= o.from - 0.5);
    if (prev) { prev.from = Math.min(prev.from, x.from); prev.to = Math.max(prev.to, x.to); if (!prev.text.includes(x.text) && prev.text.length < 30) prev.text = `${prev.text} / ${x.text}`.slice(0, 40); }
    else out.push({ ...x });
  }
  return out;
}

const round1 = (v: number) => Math.round(v * 10) / 10;
const round3 = (v: number) => Math.round(v * 1000) / 1000;

/** Grey frames (one byte a pixel, w x h) of a clip, to find bars and shake in. */
export interface GrayFrames { w: number; h: number; frames: readonly Uint8Array[] }

/** A bar is at least this much of the frame on each side (smaller is a camera's own edge, not padding). */
const MIN_BAR = 0.03;

/**
 * The picture inside bars around it (padding of a forwarded or re-shared video), or undefined when it fills the frame.
 * A bar line (a row for letterbox, a column for pillarbox) is flat across the frame and the same in every sample; bars
 * come in pairs of nearly the same size (padding is centred), so a black night sky over a lit street is not a bar.
 */
export function contentRect(g: GrayFrames): ContentRect | undefined {
  const { w, h, frames } = g;
  if (frames.length < 2 || w < 16 || h < 16) return undefined;
  const line = (horizontal: boolean, k: number) => {
    // mean and spread along the line, per frame; flat in every frame and the same mean throughout
    const n = horizontal ? w : h;
    const means: number[] = [];
    for (const f of frames) {
      let s = 0, sq = 0;
      for (let j = 0; j < n; j += 1) { const v = f[horizontal ? k * w + j : j * w + k]!; s += v; sq += v * v; }
      const m = s / n;
      if (Math.sqrt(Math.max(0, sq / n - m * m)) > 4) return null;
      means.push(m);
    }
    return Math.max(...means) - Math.min(...means) <= 4 ? means.reduce((a, b) => a + b, 0) / means.length : null;
  };
  const run = (horizontal: boolean, fromEnd: boolean) => {
    const n = horizontal ? h : w;
    let k = 0, colour: number | null = null;
    while (k < n / 2) {
      const m = line(horizontal, fromEnd ? n - 1 - k : k);
      if (m === null || (colour !== null && Math.abs(m - colour) > 6)) break;
      colour ??= m;
      k += 1;
    }
    return { size: k / n, colour };
  };
  const pair = (horizontal: boolean) => {
    const a = run(horizontal, false), b = run(horizontal, true);
    if (a.size < MIN_BAR || b.size < MIN_BAR || Math.abs(a.size - b.size) > 0.02 || a.colour === null || b.colour === null || Math.abs(a.colour - b.colour) > 8) return [0, 0] as const;
    return [a.size, b.size] as const;
  };
  const [top, bottom] = pair(true);
  const [left, right] = pair(false);
  if (!top && !left) return undefined;
  const rect = { x: round3(left), y: round3(top), w: round3(1 - left - right), h: round3(1 - top - bottom) };
  // a frame that is all bar (a black clip) has no picture to keep
  return rect.w > 0.2 && rect.h > 0.2 ? rect : undefined;
}

/** Best whole-frame shift (dx, dy in pixels) from a to b within `reach`, around (gx, gy), and its mean difference. */
function bestShift(a: Uint8Array, b: Uint8Array, w: number, h: number, reach: number, gx = 0, gy = 0): { dx: number; dy: number; err: number; costs: Map<string, number> } {
  const m = reach + Math.max(Math.abs(gx), Math.abs(gy)) + 1;
  let best = { dx: gx, dy: gy, err: Infinity };
  const costs = new Map<string, number>();
  for (let dy = gy - reach; dy <= gy + reach; dy += 1) {
    for (let dx = gx - reach; dx <= gx + reach; dx += 1) {
      let d = 0, n = 0;
      for (let y = m; y < h - m; y += 2) {
        const ra = y * w, rb = (y + dy) * w + dx;
        for (let x = m; x < w - m; x += 2) { d += Math.abs(a[ra + x]! - b[rb + x]!); n += 1; }
      }
      const err = d / Math.max(1, n);
      costs.set(`${dx},${dy}`, err);
      if (err < best.err) best = { dx, dy, err };
    }
  }
  return { ...best, costs };
}

/** Sub-pixel refinement of a minimum from its two neighbours (a parabola through three costs). */
const refine = (lo: number | undefined, mid: number, hi: number | undefined) => {
  if (lo === undefined || hi === undefined) return 0;
  const den = lo - 2 * mid + hi;
  return den > 1e-6 ? Math.max(-0.5, Math.min(0.5, (lo - hi) / (2 * den))) : 0;
};

const half = (f: Uint8Array, w: number, h: number) => {
  const hw = w >> 1, hh = h >> 1;
  const out = new Uint8Array(hw * hh);
  for (let y = 0; y < hh; y += 1) for (let x = 0; x < hw; x += 1) {
    const i = 2 * y * w + 2 * x;
    out[y * hw + x] = (f[i]! + f[i + 1]! + f[i + w]! + f[i + w + 1]!) >> 2;
  }
  return out;
};

/** How far the camera may move between two samples, in pixels of the half-size frame (8 of 96: 8% of the width). */
const COARSE_REACH = 8;

/** The camera's movement between samples (pixels of the grey frame), coarse to fine; null for a step across a cut. */
export function cameraSteps(g: GrayFrames): Array<{ dx: number; dy: number } | null> {
  const { w, h, frames } = g;
  const halves = frames.map((f) => half(f, w, h));
  const out: Array<{ dx: number; dy: number } | null> = [];
  for (let i = 1; i < frames.length; i += 1) {
    const coarse = bestShift(halves[i - 1]!, halves[i]!, w >> 1, h >> 1, COARSE_REACH);
    const fine = bestShift(frames[i - 1]!, frames[i]!, w, h, 2, coarse.dx * 2, coarse.dy * 2);
    // a cut or a flash (nothing lines up), or a swing faster than the search reaches: not measured
    if (fine.err > 28 || Math.max(Math.abs(fine.dx), Math.abs(fine.dy)) >= COARSE_REACH * 2 + 1) { out.push(null); continue; }
    const c = (dx: number, dy: number) => fine.costs.get(`${dx},${dy}`);
    out.push({
      dx: fine.dx + refine(c(fine.dx - 1, fine.dy), fine.err, c(fine.dx + 1, fine.dy)),
      dy: fine.dy + refine(c(fine.dx, fine.dy - 1), fine.err, c(fine.dx, fine.dy + 1)),
    });
  }
  return out;
}

/**
 * Camera shake in % of the frame's width: the camera path (the steps added up) minus its own moving average over
 * `smoothSamples`, so a slow pan or a walk forward is not shake and the jitter on top of it is. The RMS of that is taken
 * per stretch of `perSec` samples (a second) and the median stretch is the clip's shake: a shaky phone shakes
 * throughout, while one swing or a moment of fast action is a stretch or two. Stretches across a cut or a swing too fast
 * to follow are left out. Undefined when there is too little to measure.
 */
export function shakeOf(g: GrayFrames, smoothSamples = 9, perSec = 12): number | undefined {
  const steps = cameraSteps(g);
  const runs: Array<Array<[number, number]>> = [[[0, 0]]];
  let x = 0, y = 0;
  for (const s of steps) {
    if (!s) { runs.push([[0, 0]]); x = 0; y = 0; continue; }
    x += s.dx; y += s.dy;
    runs[runs.length - 1]!.push([x, y]);
  }
  const r = smoothSamples >> 1;
  const stretches: number[] = [];
  for (const path of runs) {
    let sq = 0, n = 0;
    for (let i = r; i < path.length - r; i += 1) {
      let mx = 0, my = 0;
      for (let k = i - r; k <= i + r; k += 1) { mx += path[k]![0]; my += path[k]![1]; }
      mx /= smoothSamples; my /= smoothSamples;
      sq += (path[i]![0] - mx) ** 2 + (path[i]![1] - my) ** 2; n += 1;
      if (n === perSec) { stretches.push(Math.sqrt(sq / n)); sq = 0; n = 0; }
    }
    // the end of a run counts when it is half a stretch or more (a 2-3 s shot is one or two stretches)
    if (n >= perSec / 2) stretches.push(Math.sqrt(sq / n));
  }
  if (!stretches.length) return undefined;
  const sorted = stretches.sort((p, q) => p - q);
  return Math.round((sorted[Math.floor(sorted.length / 2)]! / g.w) * 10000) / 100;
}

/** Does a stretch of source seconds overlap text burned into the clip? The first such text, or undefined. */
export function textIn(flaws: FootageFlaws | undefined, fromSec: number, toSec: number): BurnedText | undefined {
  return flaws?.text?.find((t) => t.from < toSec && t.to > fromSec);
}

const KIND_WORDS: Record<BurnedText['kind'], string> = { watermark: 'watermark', caption: 'text burned in', screen: 'screen recording' };

/** The shot log's words, e.g. `watermark "@rohan" 0-12s · bars (picture 100x56%) · shaky (1.2)`. */
export function flawsLogText(flaws: FootageFlaws | undefined): string {
  if (!flaws) return '';
  const parts = (flaws.text ?? []).slice(0, 2).map((t) => `${KIND_WORDS[t.kind]} "${t.text.slice(0, 18)}" ${Math.round(t.from)}-${Math.round(t.to)}s`);
  if (flaws.content) parts.push(`bars around the picture (cropped off)`);
  // an iPhone steadies its own video (and night or fast action reads high here): only other phones' shake is named
  if (isShaky(flaws)) parts.push('shaky (steadied in the build)');
  return parts.join(' · ');
}

/** A clip from another phone that shakes: the build steadies the part it plays. */
export const isShaky = (flaws: FootageFlaws | undefined) => !!flaws && !flaws.iphone && (flaws.shake ?? 0) >= SHAKY;

export const kindWords = (kind: BurnedText['kind']) => KIND_WORDS[kind];
