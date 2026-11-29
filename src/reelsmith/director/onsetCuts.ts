// RS-1280: cuts on the song's real hits. A `cut` section with `on: "onsets"` cuts where the song hits (drum hits,
// accents) instead of every n beats: the strong hits it can use get a cut, shots never run shorter than about a third of
// a second, and where the music goes sparse the shot holds (up to `hold` beats, then the strongest hit in the gap).
// So a sparse verse holds and a busy chorus bursts, from the song itself.

export interface SongOnsetsData { sec: number[]; strength: number[] }
/** an onset inside a section: its beat counted from the section start (fractional) and how hard it hits (0-1) */
export interface SectionOnset { beat: number; strength: number }

/** Beat b in [lo, hi] where the clock reaches t (the clock rises with b). */
function beatAt(clock: (b: number) => number, t: number, lo: number, hi: number): number {
  for (let i = 0; i < 48; i += 1) { const m = (lo + hi) / 2; if (clock(m) < t) lo = m; else hi = m; }
  return (lo + hi) / 2;
}

/**
 * The song's onsets that fall inside reel beats [b0, b1), as beats from the section start. `clock(b)` is reel seconds
 * of reel beat b and the song plays from `startSec`.
 */
export function sectionOnsets(onsets: SongOnsetsData | undefined, startSec: number, clock: (b: number) => number, b0: number, b1: number): SectionOnset[] {
  if (!onsets?.sec.length) return [];
  const t0 = clock(b0), t1 = clock(b1);
  const out: SectionOnset[] = [];
  onsets.sec.forEach((s, i) => {
    const t = s - startSec;
    if (t <= t0 + 1e-3 || t >= t1 - 1e-3) return;
    out.push({ beat: beatAt(clock, t, b0, b1) - b0, strength: onsets.strength[i] ?? 0 });
  });
  return out;
}

export interface OnsetCutOptions {
  /** shortest shot in seconds */
  minSec?: number;
  /** shortest shot in beats */
  minBeats?: number;
  /** longest hold in beats where the music is sparse */
  hold?: number;
  /** how hard a hit must be to get a cut on its own (0-1) */
  strong?: number;
  /** most cuts in the section */
  max?: number;
}

export const ONSET_DEFAULTS = { minSec: 0.28, minBeats: 0.5, hold: 4, strong: 0.4, max: 32 } as const;

/**
 * Cut beats for a section of `beats` beats from its onsets: always 0 (the section start), then the strongest hits
 * that keep every shot at least minSec and minBeats long; a gap longer than `hold` beats gets its strongest hit (any
 * strength), or a whole beat when it has none. `sec(b)` is the reel second of section beat b.
 */
export function onsetCuts(onsets: readonly SectionOnset[], beats: number, sec: (b: number) => number, o: OnsetCutOptions = {}): number[] {
  const minSec = o.minSec ?? ONSET_DEFAULTS.minSec;
  const minBeats = o.minBeats ?? ONSET_DEFAULTS.minBeats;
  const hold = Math.max(minBeats * 2, o.hold ?? ONSET_DEFAULTS.hold);
  const strong = o.strong ?? ONSET_DEFAULTS.strong;
  const max = Math.max(1, o.max ?? ONSET_DEFAULTS.max);
  const apart = (a: number, b: number) => Math.abs(a - b) >= minBeats - 1e-6 && Math.abs(sec(a) - sec(b)) >= minSec - 1e-6;
  const cuts: number[] = [0];
  const fits = (b: number) => [...cuts, beats].every((c) => apart(b, c));
  const inside = onsets.filter((x) => x.beat > 0 && x.beat < beats);
  for (const x of [...inside].sort((a, b) => b.strength - a.strength || a.beat - b.beat)) {
    if (x.strength < strong) break;
    if (fits(x.beat)) cuts.push(x.beat);
  }
  // holds longer than `hold`: split at the strongest hit in them, else on a whole beat
  for (let guard = 0; guard < 256; guard += 1) {
    const all = [...cuts, beats].sort((a, b) => a - b);
    const k = all.findIndex((c, i) => i > 0 && c - all[i - 1]! > hold + 1e-6);
    if (k < 0) break;
    const a = all[k - 1]!, b = all[k]!;
    const best = inside.filter((x) => x.beat > a && x.beat < b && apart(x.beat, a) && apart(x.beat, b)).sort((p, q) => q.strength - p.strength)[0];
    let at = best?.beat;
    if (at === undefined) {
      const whole = Math.round(a + Math.min(hold, (b - a) / 2));
      at = whole > a && whole < b && apart(whole, a) && apart(whole, b) ? whole : a + (b - a) / 2;
    }
    cuts.push(at);
  }
  cuts.sort((a, b) => a - b);
  // too many: keep the strongest (the section start always stays)
  if (cuts.length > max) {
    const power = (b: number) => (b === 0 ? Infinity : inside.find((x) => x.beat === b)?.strength ?? 0);
    const keep = new Set([...cuts].sort((a, b) => power(b) - power(a)).slice(0, max));
    return cuts.filter((c) => keep.has(c));
  }
  return cuts;
}
