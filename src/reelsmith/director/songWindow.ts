// RS-1278: the best part of the song for a reel of a given length. The song used to start at its first downbeat (or 8
// beats before a detected drop) unless the agent guessed a number. Like viral-video-edit-skills' choose_viral_window and
// GLANCE, every window of the reel's length that starts on a bar line is scored on what makes a part of a song work
// under a reel: the chorus (the part that repeats, from chroma self-similarity, and is loud), a build into a drop inside
// it, its strongest moment coming soon after the start (the reel starts on the downbeat just before it), a sung line
// near the start (when the song was transcribed) and, for a loop reel, an end that flows back into the start.
// Pure: the song's beats, loudness per beat and chroma frames (server/reelsmith/songChroma.ts) in, windows out.
import type { ReelPlan } from '../../../shared/reelsmith/directorPlan';
import type { AssemblyMusic } from '../assembler/types';

export interface SongWindowSong {
  beatTimesSec: readonly number[];
  downbeatIndex: number;
  beatsPerBar?: number;
  durationSec: number;
  energyPerBeat?: readonly number[];
  /** chroma frames every `hopSec` of the song (12 values each) */
  chroma?: { hopSec: number; frames: ReadonlyArray<readonly number[]> };
  /** song seconds where a sung phrase starts (from its transcript) */
  vocalStartsSec?: readonly number[];
}

export interface SongWindowParts {
  /** 0..1 each */
  chorus: number; drop: number; peakSoon: number; loud: number; vocal?: number; loop: number;
}

export interface SongWindow {
  /** song second the reel starts at (a bar line) */
  startSec: number;
  /** song second it ends at */
  endSec: number;
  /** index in beatTimesSec of the start */
  startBeat: number;
  score: number;
  parts: SongWindowParts;
  /** short reasons, for the agent */
  why: string[];
}

const clamp01 = (x: number) => Math.max(0, Math.min(1, x));
const mean = (xs: readonly number[]) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : 0);
export const mmss = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;

export function cosine(a: readonly number[] | undefined, b: readonly number[] | undefined): number {
  if (!a || !b) return 0;
  let ab = 0, aa = 0, bb = 0;
  for (let i = 0; i < a.length; i += 1) { ab += a[i]! * b[i]!; aa += a[i]! * a[i]!; bb += b[i]! * b[i]!; }
  return aa > 0 && bb > 0 ? ab / Math.sqrt(aa * bb) : 0;
}

/** Mean chroma of song seconds [t0, t1) (null when there are no frames there or they are silent). */
function chromaOver(c: NonNullable<SongWindowSong['chroma']>, t0: number, t1: number): number[] | null {
  const from = Math.max(0, Math.round(t0 / c.hopSec)), to = Math.min(c.frames.length, Math.max(from + 1, Math.round(t1 / c.hopSec)));
  const v = new Array<number>(12).fill(0);
  let n = 0;
  for (let i = from; i < to; i += 1) { const f = c.frames[i]; if (!f) continue; for (let k = 0; k < 12; k += 1) v[k] += f[k] ?? 0; n += 1; }
  return n && v.some((x) => x > 0) ? v.map((x) => x / n) : null;
}

/**
 * Robust 0..1 scale between the 10th and 90th percentile. `minSpan` (a share of the 90th percentile) keeps a flat
 * song flat: small wobbles in a song without quiet and loud parts must not read as a verse and a chorus.
 */
function scaler(xs: readonly number[], minSpan = 0): (x: number) => number {
  const s = [...xs].filter(Number.isFinite).sort((a, b) => a - b);
  if (!s.length) return () => 0;
  const lo = s[Math.floor(s.length * 0.1)]!, hi = s[Math.min(s.length - 1, Math.floor(s.length * 0.9))]!;
  const span = Math.max(hi - lo, minSpan * Math.abs(hi));
  return span > 0 ? (x) => clamp01((x - lo) / span) : () => 0.5;
}

/** Bars of the song from its first downbeat: start second, end second, loudness and chroma. */
export function songBars(g: SongWindowSong) {
  const bpb = g.beatsPerBar ?? 4;
  const t = g.beatTimesSec;
  const bars: Array<{ beat: number; t0: number; t1: number; energy: number; chroma: number[] | null }> = [];
  for (let i = Math.max(0, g.downbeatIndex); i + bpb < t.length; i += bpb) {
    const e = g.energyPerBeat ? mean(g.energyPerBeat.slice(i, i + bpb)) : NaN;
    bars.push({ beat: i, t0: t[i]!, t1: t[i + bpb]!, energy: e, chroma: g.chroma ? chromaOver(g.chroma, t[i]!, t[i + bpb]!) : null });
  }
  return bars;
}

const REPEAT_RUN = 4; // a chorus is a run of bars that comes back (4 bars = a phrase)
const REPEAT_GAP = 8; // ... at least 8 bars later or earlier (not just the next phrase of the same section)

/**
 * The windows of `seconds` (rounded to whole bars) across the song, best first, at least half a window apart. Empty
 * when the song has no usable grid or is not longer than the reel.
 */
export function songWindows(g: SongWindowSong, opts: { seconds: number; loop?: boolean; top?: number }): SongWindow[] {
  const bpb = g.beatsPerBar ?? 4;
  const bars = songBars(g);
  if (bars.length < 4) return [];
  const barSec = mean(bars.map((b) => b.t1 - b.t0));
  const W = Math.max(2, Math.round(opts.seconds / barSec));
  if (W >= bars.length) return [];
  const hasEnergy = bars.every((b) => Number.isFinite(b.energy));
  const hasChroma = bars.filter((b) => b.chroma).length >= bars.length * 0.6;
  const eN = scaler(bars.map((b) => b.energy), 0.4);
  const e = bars.map((b) => (hasEnergy ? eN(b.energy) : 0.5));

  // repetition: for each bar, how alike the next REPEAT_RUN bars are to the best run elsewhere in the song
  const rep = bars.map(() => 0);
  const repAt: Array<number | undefined> = bars.map(() => undefined);
  if (hasChroma) {
    for (let i = 0; i + REPEAT_RUN <= bars.length; i += 1) {
      let best = 0, at: number | undefined;
      for (let j = 0; j + REPEAT_RUN <= bars.length; j += 1) {
        if (Math.abs(i - j) < REPEAT_GAP) continue;
        let s = 0;
        for (let k = 0; k < REPEAT_RUN; k += 1) s += cosine(bars[i + k]!.chroma ?? undefined, bars[j + k]!.chroma ?? undefined);
        s /= REPEAT_RUN;
        if (s > best) { best = s; at = j; }
      }
      rep[i] = best; repAt[i] = at;
    }
  }
  // repetition counts above the song's typical bar (chords in one key always look a little alike): its median is 0,
  // its most repeated runs 1
  const repN = (() => {
    const xs = rep.slice(0, Math.max(1, bars.length - REPEAT_RUN + 1)).sort((a, b) => a - b);
    const mid = xs[Math.floor(xs.length / 2)]!, top = xs[Math.min(xs.length - 1, Math.floor(xs.length * 0.9))]!;
    return top > mid ? (x: number) => clamp01((x - mid) / (top - mid)) : () => 0.5;
  })();
  // a chorus is both repeated and loud; without chroma, loud alone
  const chorusAt = bars.map((_, i) => {
    const loud = mean(e.slice(i, i + REPEAT_RUN));
    return hasChroma ? Math.sqrt(repN(rep[i]!) * loud) : loud;
  });
  // a lift: the 2 bars from here are clearly louder than the 2 bars before (1.15x is nothing, 1.6x is a drop)
  const raw = bars.map((b) => b.energy);
  const liftAt = bars.map((_, i) => {
    if (i < 2 || !hasEnergy) return 0;
    const before = mean(raw.slice(i - 2, i)), after = mean(raw.slice(i, i + 2));
    const lift = before > 0 ? clamp01((after / before - 1.15) / 0.45) : after > 0 ? 1 : 0;
    // a lift into the part that comes back (a chorus, an EDM drop) is the drop; into a verse that never returns, half
    return hasChroma ? lift * (0.5 + 0.5 * repN(rep[i] ?? 0)) : lift;
  });
  const vocals = g.vocalStartsSec?.length ? g.vocalStartsSec : undefined;

  const all: SongWindow[] = [];
  for (let s = 0; s + W <= bars.length; s += 1) {
    const endSec = s + W < bars.length ? bars[s + W]!.t0 : bars[s + W - 1]!.t1;
    if (endSec > g.durationSec + 0.05) break;
    // the chorus: its best run starting inside the window, in full as much of it as the window holds (a phrase)
    let chorus = 0, chorusBar = s;
    for (let i = s; i <= s + W - 2; i += 1) {
      const c = chorusAt[i]! * Math.min(1, (s + W - i) / REPEAT_RUN);
      if (c > chorus) { chorus = c; chorusBar = i; }
    }
    let drop = 0, dropBar = -1;
    for (let i = s + 1; i <= s + W - 2; i += 1) if (liftAt[i]! > drop) { drop = liftAt[i]!; dropBar = i; }
    // the strongest moment: the drop when there is a clear one, else the chorus; best 1-2 bars in (the reel rises into
    // it), fine on the first bar, weaker the later it comes
    // (a drop into something other than the chorus, like a verse kicking in, is not the strongest moment)
    const peakBar = drop >= 0.6 && chorusAt[dropBar]! >= 0.8 * chorus ? dropBar : chorusBar;
    const p = peakBar - s;
    const peakSoon = p >= 1 && p <= 2 ? 1 : p === 0 ? 0.8 : clamp01(1 - (p - 2) / Math.max(2, W * 0.6));
    const loud = mean(e.slice(s, s + W));
    // a sung line in the first 2.5 s
    const t0 = bars[s]!.t0;
    const vocal = vocals ? (vocals.some((v) => v >= t0 - 0.1 && v <= t0 + 2.5) ? 1 : vocals.some((v) => v > t0 + 2.5 && v <= t0 + opts.seconds * 0.3) ? 0.5 : 0) : undefined;
    // loopable: what would follow the end sounds like the start, at a like loudness
    const next = bars[s + W] ?? bars[s + W - 1]!;
    const like = hasChroma ? clamp01((cosine(next.chroma ?? undefined, bars[s]!.chroma ?? undefined) - 0.6) / 0.35) : 0.5;
    const loop = like * (1 - Math.min(1, Math.abs(e[s + W - 1]! - e[s]!)));
    // the end should not fade into silence (the song's outro)
    const endsQuiet = hasEnergy && e[s + W - 1]! < 0.05 && loud < 0.4;
    const w = { chorus: 0.45, drop: 0.15, peakSoon: 0.15, loud: 0.15, vocal: vocal !== undefined ? 0.1 : 0, loop: opts.loop ? 0.3 : 0.05 };
    const sumW = w.chorus + w.drop + w.peakSoon + w.loud + w.vocal + w.loop;
    const score = (w.chorus * chorus + w.drop * drop + w.peakSoon * peakSoon + w.loud * loud + w.vocal * (vocal ?? 0) + w.loop * loop) / sumW - (endsQuiet ? 0.15 : 0);
    const why: string[] = [];
    const beatOf = (bar: number) => (bar - s) * bpb;
    if (chorus >= 0.5) {
      const again = repAt[chorusBar];
      why.push(`${hasChroma ? 'chorus' : 'loudest part'} at ${mmss(bars[chorusBar]!.t0)}${hasChroma && again !== undefined ? ` (it comes back at ${mmss(bars[again]!.t0)})` : ''}, reel beat ${beatOf(chorusBar)}`);
    }
    if (drop >= 0.6) why.push(`builds into a drop at ${mmss(bars[dropBar]!.t0)}, reel beat ${beatOf(dropBar)}`);
    if (vocal === 1) why.push('a sung line starts in the first 2.5 s');
    if (opts.loop && loop >= 0.6) why.push('its end flows back into its start (loops)');
    if (endsQuiet) why.push('ends as the song fades');
    if (!why.length) why.push(loud >= 0.6 ? 'a steady loud stretch' : 'a quieter stretch');
    all.push({ startSec: Math.round(t0 * 100) / 100, endSec: Math.round(endSec * 100) / 100, startBeat: bars[s]!.beat, score: Math.round(score * 1000) / 1000,
      parts: { chorus: r2(chorus), drop: r2(drop), peakSoon: r2(peakSoon), loud: r2(loud), ...(vocal !== undefined ? { vocal } : {}), loop: r2(loop) }, why });
  }
  // best first, each pick at least half a window from the ones before it
  const picked: SongWindow[] = [];
  const minGap = (W * barSec) / 2;
  for (const c of [...all].sort((a, b) => b.score - a.score || a.startSec - b.startSec)) {
    if (picked.every((p) => Math.abs(p.startSec - c.startSec) >= minGap - 1e-6)) picked.push(c);
    if (picked.length >= (opts.top ?? 3)) break;
  }
  return picked;
}

const r2 = (x: number) => Math.round(x * 100) / 100;

/** One line per window for the agent: "45.2 s to 63.1 s: chorus at 0:47 (it comes back at 1:52), reel beat 4". */
export function songWindowText(w: SongWindow): string {
  return `${w.startSec} s to ${w.endSec} s: ${w.why.join('; ')}`;
}

/**
 * Where the song starts. A number or 'fromStart' as the plan says, 'firstDownbeat' its first downbeat; left out, the
 * best window of the reel's length (RS-1278) when the song was analysed for it and is longer than the reel, else the
 * first downbeat.
 */
export function songStart(plan: ReelPlan, music: AssemblyMusic): number {
  if (typeof plan.musicStart === 'number') return Math.min(plan.musicStart, Math.max(0, music.durationSec - 1));
  if (plan.musicStart === 'fromStart') return 0;
  const first = music.beatTimesSec[music.downbeatIndex] ?? music.beatTimesSec[0] ?? 0;
  if (plan.musicStart === undefined && music.chroma) {
    const best = songWindows(music, { seconds: planSeconds(plan, music), ...(plan.loop ? { loop: true } : {}), top: 1 })[0];
    if (best) return best.startSec;
  }
  return first;
}

/** About how long the plan runs, for choosing the part of the song (beats at the song's median beat, plus seconds). */
function planSeconds(plan: ReelPlan, music: AssemblyMusic): number {
  const t = music.beatTimesSec;
  const gaps = t.slice(1).map((x, i) => x - t[i]!).filter((x) => x > 0.15 && x < 2).sort((a, b) => a - b);
  const beat = gaps.length ? gaps[Math.floor(gaps.length / 2)]! : 0.5;
  return plan.sections.reduce((s, x) => s + (x.seconds ?? (x.beats ?? 4) * beat), 0);
}
