// RS-1280: the song's real hits (drum hits, accents), for cuts that land on them instead of on a fixed beat grid.
// Log-magnitude spectral flux on short windows (512 samples at 11025 Hz, a 64-sample hop: ~6 ms steps, so an onset is
// placed well inside one video frame), peak-picked against its own neighbourhood. Each onset carries a strength scaled
// to the song's own strong hits (its 95th percentile = 1), so "strong" means the same in a quiet song and a loud one.
import { fft } from './songChroma.ts';

const SR = 11025;
const N = 512;
const HOP = 64;
const LAG = 2; // compare with the window two hops back: one hop is too alike to show a hit
/** the flux of window t peaks when a hit sits about here in it (measured on clicks: songOnsets.verify.ts) */
const LATENCY = 400;
const PEAK_SEC = 0.05; // one onset per 50 ms at most
const HANN = Float64Array.from({ length: N }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (N - 1)));

export interface SongOnsets {
  /** song seconds of each onset, ascending */
  sec: number[];
  /** 0-1: the hit's flux against the song's strong hits (95th percentile = 1, capped) */
  strength: number[];
}

/**
 * Onset curves of mono PCM at 11025 Hz, one value per HOP samples: `env` on log magnitudes (finds soft hits as well as
 * loud ones) and `lin` on plain magnitudes (how hard the hit is: the log squeezed an 18 dB quieter hit to half).
 */
export function onsetCurve(pcm: Float32Array): { env: Float64Array; lin: Float64Array; level: Float64Array } {
  const frames = Math.max(0, Math.floor((pcm.length - N) / HOP) + 1);
  const bins = N / 2;
  const mags: Float64Array[] = [];
  const raw: Float64Array[] = [];
  const env = new Float64Array(frames);
  const lin = new Float64Array(frames);
  const level = new Float64Array(frames);
  const re = new Float64Array(N), im = new Float64Array(N);
  for (let t = 0; t < frames; t += 1) {
    const at = t * HOP;
    for (let i = 0; i < N; i += 1) { re[i] = pcm[at + i]! * HANN[i]!; im[i] = 0; }
    fft(re, im);
    const m = new Float64Array(bins), r = new Float64Array(bins);
    for (let k = 1; k < bins; k += 1) { r[k] = Math.hypot(re[k]!, im[k]!); m[k] = Math.log1p(100 * r[k]!); }
    mags.push(m); raw.push(r);
    for (let k = 1; k < bins; k += 1) level[t]! += r[k]!;
    const prev = mags[t - LAG], prevRaw = raw[t - LAG];
    if (prev && prevRaw) {
      let s = 0, l = 0;
      for (let k = 1; k < bins; k += 1) {
        const d = m[k]! - prev[k]!; if (d > 0) s += d;
        const e = r[k]! - prevRaw[k]!; if (e > 0) l += e;
      }
      env[t] = s; lin[t] = l;
    }
    if (t >= LAG) { mags[t - LAG] = undefined as never; raw[t - LAG] = undefined as never; } // keep memory flat
  }
  return { env, lin, level };
}

/** The song's onsets: peaks of the log flux that stand out from the 0.2 s around them, scored by how hard they hit. */
export function songOnsets(pcm: Float32Array): SongOnsets {
  const { env, lin, level } = onsetCurve(pcm);
  const hopSec = HOP / SR;
  const w = Math.max(1, Math.round(PEAK_SEC / hopSec));
  const avg = Math.max(1, Math.round(0.1 / hopSec));
  // running sum for the local mean
  const cum = new Float64Array(env.length + 1);
  for (let i = 0; i < env.length; i += 1) cum[i + 1] = cum[i]! + env[i]!;
  const sorted = Float64Array.from(env).sort();
  const floor = sorted.length ? sorted[Math.floor(sorted.length * 0.5)]! : 0;
  const peaks: Array<[number, number]> = [];
  for (let t = 1; t < env.length - 1; t += 1) {
    const v = env[t]!;
    if (v <= 0) continue;
    let top = true;
    for (let j = Math.max(0, t - w); j <= Math.min(env.length - 1, t + w) && top; j += 1) if (env[j]! > v || (env[j] === v && j < t)) top = false;
    if (!top) continue;
    const a = Math.max(0, t - avg), b = Math.min(env.length, t + avg + 1);
    const mean = (cum[b]! - cum[a]!) / (b - a);
    const rise = v - mean;
    if (rise <= Math.max(0.05 * v, floor * 0.5) || rise <= 1e-6) continue;
    // how hard: the plain-magnitude flux at the hit against the 0.2 s around it
    let hard = 0, around = 0;
    for (let j = Math.max(0, t - w); j <= Math.min(lin.length - 1, t + w); j += 1) hard = Math.max(hard, lin[j]!);
    for (let j = a; j < b; j += 1) around += lin[j]!;
    peaks.push([(t * HOP + LATENCY) / SR, Math.max(0, hard - around / (b - a))]);
  }
  const rises = peaks.map((p) => p[1]).sort((x, y) => x - y);
  // a song with no hits (a pad, a drone) must not scale its ripples up to "strong": the floor is a quarter of the
  // song's typical spectrum, which a real hit's rise reaches and a ripple never does
  const levels = Float64Array.from(level).sort();
  const typical = levels.length ? levels[Math.floor(levels.length / 2)]! : 0;
  const ref = Math.max(rises.length ? rises[Math.min(rises.length - 1, Math.floor(rises.length * 0.95))]! : 0, 0.25 * typical, 1e-9);
  const out: SongOnsets = { sec: [], strength: [] };
  for (const [sec, rise] of peaks) {
    const s = Math.min(1, rise / ref);
    if (s < 0.05) continue; // ripples
    out.sec.push(Math.round(sec * 1000) / 1000);
    out.strength.push(Math.round(s * 100) / 100);
  }
  return out;
}
