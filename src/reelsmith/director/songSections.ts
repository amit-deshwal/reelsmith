// RS-1279: the song's sections, named. Claude cannot hear the song, so the song map used to be a loudness per bar and
// one drop. Like CutClaw's and GLANCE's section labels, this finds where the song changes (its harmony and loudness
// over the bars on either side, preferring the song's own 4-bar phrase grid), groups the parts that come back (the same
// chords bar by bar at a like loudness) and names them: the loudest part that repeats is the chorus, a quiet opening
// the intro, a quiet close the outro, a rising part into the chorus the build, a part heard once between choruses the
// bridge, the rest verses. A chorus (or any loud part) the song jumps into is marked as a drop. No model: the beat grid,
// the loudness per beat and the chroma frames already measured for RS-1278.
import { cosine, songBars, type SongWindowSong } from './songWindow';
import type { SongStructure } from '../../../shared/reelsmith/songStructure';

export const SECTION_NAMES = ['intro', 'verse', 'build', 'chorus', 'bridge', 'instrumental', 'break', 'outro'] as const;
export type SectionName = (typeof SECTION_NAMES)[number];

export interface SongSection {
  name: SectionName;
  /** song seconds */
  startSec: number;
  endSec: number;
  /** index in beatTimesSec of its first beat */
  startBeat: number;
  bars: number;
  /** the song jumps into it (a drop) */
  drop?: boolean;
  /** loudness, 1 (the song's quiet parts) to 5 (its loud parts) */
  level: number;
  /** which part it is ('A', 'B', ...): sections with one letter are the same music */
  part: string;
}

const mean = (xs: readonly number[]) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : 0);
const mmss = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
const r2 = (x: number) => Math.round(x * 100) / 100;

function meanChroma(rows: ReadonlyArray<number[] | null>): number[] | null {
  const v = new Array<number>(12).fill(0);
  let n = 0;
  for (const r of rows) { if (!r) continue; for (let k = 0; k < 12; k += 1) v[k] += r[k]!; n += 1; }
  return n ? v.map((x) => x / n) : null;
}

const MIN_BARS = 4; // a section is at least a phrase (a 2-bar intro joins what follows; the last bars may be an outro)
const WIN = 4; // bars compared on either side of a possible boundary

/**
 * The song's sections from its first downbeat, in order. Null when the song has no chroma (an old analysis), too few
 * bars, or no change anywhere (a loop, a drone).
 */
export function songSections(g: SongWindowSong): SongSection[] | null {
  const raw = songBars(g);
  const n = raw.length;
  if (n < MIN_BARS * 3 || !g.chroma) return null;
  if (raw.filter((b) => b.chroma).length < n * 0.6) return null;
  // each pitch class against the song's own mean and spread: a real mix rings in every class (any two bars of a song
  // read 0.97 alike raw), and the parts differ in what is above or below that
  const rows = raw.flatMap((b) => (b.chroma ? [b.chroma] : []));
  const mu = Array.from({ length: 12 }, (_, k) => mean(rows.map((r) => r[k]!)));
  const sd0 = Array.from({ length: 12 }, (_, k) => Math.sqrt(mean(rows.map((r) => (r[k]! - mu[k]!) ** 2))));
  // a class that barely moves (noise around a note the song never plays) is not blown up to the size of the others
  const sdFloor = Math.max(1e-9, 0.5 * mean(sd0));
  const sd = sd0.map((x) => Math.max(x, sdFloor));
  const bars = raw.map((b) => ({ ...b, chroma: b.chroma ? b.chroma.map((x, k) => (x - mu[k]!) / sd[k]!) : null }));
  const hasEnergy = bars.every((b) => Number.isFinite(b.energy));
  const energy = bars.map((b) => (hasEnergy ? b.energy : 1));

  // novelty at each bar line: how different the bars after are from the bars before, in harmony and in loudness
  const nov = new Array<number>(n + 1).fill(0);
  const harm = new Array<number>(n + 1).fill(0), loud = new Array<number>(n + 1).fill(0), seq = new Array<number>(n + 1).fill(0);
  for (let i = 2; i <= n - 2; i += 1) {
    const L = Math.min(WIN, i, n - i);
    const a = meanChroma(bars.slice(i - L, i).map((b) => b.chroma)), b = meanChroma(bars.slice(i, i + L).map((x) => x.chroma));
    harm[i] = a && b ? 1 - cosine(a, b) : 0;
    // two parts in one key can share their chords overall; bar by bar (the next bars against the same bars of the
    // phrase before) a section repeats its own progression and a new one does not
    let c = 0;
    if (L === WIN) for (let k = 0; k < L; k += 1) c += cosine(bars[i - L + k]!.chroma ?? undefined, bars[i + k]!.chroma ?? undefined);
    seq[i] = L === WIN ? 1 - c / L : 0;
    const L2 = Math.min(2, L);
    const before = mean(energy.slice(i - L2, i)), after = mean(energy.slice(i, i + L2));
    loud[i] = before > 0 && after > 0 ? Math.abs(Math.log(after / before)) : 0;
  }
  const top = (xs: number[]) => { const s = xs.filter((x) => x > 0).sort((p, q) => p - q); return s.length ? s[Math.floor(s.length * 0.9)]! : 0; };
  const hTop = top(harm), sTop = top(seq), lTop = top(loud);
  // a flat song: no change in harmony or loudness stands out
  if (hTop < 0.01 && sTop < 0.02 && lTop < 0.08) return null;
  const h = harm.map((x, i) => Math.min(1.5, Math.max(hTop > 0 ? x / hTop : 0, sTop > 0 ? seq[i]! / sTop : 0)));
  for (let i = 0; i <= n; i += 1) nov[i] = 0.6 * h[i]! + 0.4 * (lTop > 0.08 ? Math.min(1.5, loud[i]! / lTop) : 0);

  // the song's phrase grid: the bar phase (0-3) where its changes of harmony peak most (inside the song: its ends and
  // a fade-out are loudness changes that say nothing about the grid); boundaries on it count more
  let phase = 0, best = -1;
  for (let p = 0; p < 4; p += 1) {
    let s = 0;
    for (let i = p; i <= n; i += 4) if (i >= WIN && i <= n - WIN && h[i]! >= h[i - 1]! && h[i]! >= h[i + 1]!) s += h[i]!;
    if (s > best) { best = s; phase = p; }
  }
  const score = nov.map((x, i) => x * ((i - phase) % 4 === 0 ? 1.3 : (i - phase) % 2 === 0 ? 0.9 : 0.7));
  const sorted = score.filter((x) => x > 0).sort((a, b) => a - b);
  const med = sorted[Math.floor(sorted.length / 2)] ?? 0, max = sorted.at(-1) ?? 0;
  const threshold = Math.max(0.35, med + 0.3 * (max - med));
  // the strongest changes first, each at least a phrase from the others and from the song's ends
  const cuts: number[] = [];
  const order = score.map((x, i) => [x, i] as const).filter(([x, i]) => x >= threshold && i >= MIN_BARS && i <= n - 2).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  for (const [, i] of order) if (cuts.every((c) => Math.abs(c - i) >= MIN_BARS)) cuts.push(i);
  cuts.sort((a, b) => a - b);
  const edges = [0, ...cuts, n];
  const segs = edges.slice(0, -1).map((b0, k) => ({ b0, b1: edges[k + 1]! }));
  if (segs.length < 2) return null;

  // loudness of each section on the song's own scale (10th to 90th percentile bar)
  const eSorted = [...energy].sort((a, b) => a - b);
  const lo = eSorted[Math.floor(n * 0.1)]!, hi = eSorted[Math.min(n - 1, Math.floor(n * 0.9))]!;
  const eN = (x: number) => (hasEnergy && hi > lo ? Math.max(0, Math.min(1, (x - lo) / (hi - lo))) : 0.5);
  const segE = segs.map((s) => eN(mean(energy.slice(s.b0, s.b1))));

  // the parts that come back: the same chords bar by bar from their starts, clearly more alike than any two bars of
  // the song are (one key makes every bar a little alike), at a like loudness
  const pairs: number[] = [];
  for (let i = 0; i < n; i += 3) for (let j = i + 5; j < n; j += 7) pairs.push(cosine(bars[i]!.chroma ?? undefined, bars[j]!.chroma ?? undefined));
  pairs.sort((a, b) => a - b);
  const base = pairs[Math.floor(pairs.length / 2)] ?? 0.5;
  // bar by bar from their starts, letting the other's start slide up to a phrase (a boundary found a bar or a phrase
  // off on one of them must not hide the repeat)
  const alike = (a: { b0: number; b1: number }, b: { b0: number; b1: number }) => {
    const len = Math.min(a.b1 - a.b0, b.b1 - b.b0, 8);
    let best = -1;
    for (let d = -WIN; d <= WIN; d += 1) {
      const j0 = b.b0 + d;
      if (j0 < 0 || j0 + len > n || Math.abs(j0 - a.b0) < len) continue;
      let s = 0;
      for (let k = 0; k < len; k += 1) s += cosine(bars[a.b0 + k]!.chroma ?? undefined, bars[j0 + k]!.chroma ?? undefined);
      best = Math.max(best, (s / len) * (d === 0 ? 1 : 0.97));
    }
    return best;
  };
  const sameBar = base + 0.55 * (1 - base);
  // a sung part rarely repeats bar for bar in a real mix (the singer varies it), so also: each bar's best 4-bar match
  // elsewhere in the song (8+ bars away). Where the matches of neighbouring bars run along together (bar i finds j,
  // bar i+1 finds j+1) and are better than the song's typical best match, the music there comes back at j.
  const RUN = 4, GAP = 8;
  const rep = new Array<number>(n).fill(-1), repAt = new Array<number>(n).fill(-1);
  for (let i = 0; i + RUN <= n; i += 1) {
    for (let j = 0; j + RUN <= n; j += 1) {
      if (Math.abs(i - j) < GAP) continue;
      let c = 0;
      for (let k = 0; k < RUN; k += 1) c += cosine(bars[i + k]!.chroma ?? undefined, bars[j + k]!.chroma ?? undefined);
      if (c / RUN > rep[i]!) { rep[i] = c / RUN; repAt[i] = j; }
    }
  }
  const repSorted = rep.filter((x) => x > -1).sort((x, y) => x - y);
  const repMid = repSorted[Math.floor(repSorted.length / 2)] ?? 1;
  const diagonal = (i: number) => rep[i]! > repMid && ((i > 0 && repAt[i - 1] === repAt[i]! - 1) || (i + 1 < n && repAt[i + 1] === repAt[i]! + 1));
  const segOf = (bar: number) => segs.findIndex((x) => bar >= x.b0 && bar < x.b1);
  const votes = (k: number, j: number) => {
    let v = 0;
    for (let i = segs[k]!.b0; i < segs[k]!.b1; i += 1) if (repAt[i]! >= 0 && diagonal(i) && segOf(repAt[i]!) === j) v += 1;
    return v;
  };
  const enough = (k: number) => Math.max(2, Math.ceil(0.3 * (segs[k]!.b1 - segs[k]!.b0)));
  const rawE = (x: number) => mean(energy.slice(segs[x]!.b0, segs[x]!.b1));
  const likeLoud = (j: number, k: number) => Math.max(rawE(j), rawE(k)) / Math.max(1e-9, Math.min(rawE(j), rawE(k))) < 1.5;
  const part: number[] = [];
  let parts = 0;
  segs.forEach((s, k) => {
    const like = segs.slice(0, k).map((t, j) => ({ j, sim: alike(s, t), v: votes(k, j) + votes(j, k) }))
      .filter(({ j, sim, v }) => (sim >= sameBar || v >= enough(k)) && likeLoud(j, k))
      .sort((x, y) => y.sim - x.sim || y.v - x.v)[0];
    part[k] = like ? part[like.j]! : parts++;
  });
  // a part sung twice in a row (a chorus line repeated) comes back inside its own section
  const selfRepeat = segs.map((_, k) => votes(k, k) >= enough(k));
  // one part all through (a loop, a drone): nothing to name
  if (parts < 2) return null;
  const count = (p: number) => part.filter((x) => x === p).length + (part.some((x, k) => x === p && selfRepeat[k]) ? 1 : 0);
  const partE = (p: number) => mean(segE.filter((_, k) => part[k] === p));

  // the chorus: the loudest part that comes back; with none coming back, the loudest clearly loud part
  const repeated = [...new Set(part)].filter((p) => count(p) >= 2);
  let chorus: number | undefined = repeated.sort((a, b) => partE(b) - partE(a))[0];
  if (chorus !== undefined && partE(chorus) < 0.45) chorus = undefined;
  if (chorus === undefined) {
    const k = segE.indexOf(Math.max(...segE));
    if (segE[k]! >= 0.7 && segE.filter((x) => x >= segE[k]! - 0.15).length === 1) chorus = part[k];
  }
  const chorusE = chorus !== undefined ? partE(chorus) : 1;
  const firstChorus = chorus !== undefined ? part.indexOf(chorus) : -1, lastChorus = chorus !== undefined ? part.lastIndexOf(chorus) : -1;
  const last = segs.length - 1;
  const names: SectionName[] = segs.map((s, k) => {
    const len = s.b1 - s.b0;
    const e = segE[k]!;
    if (part[k] === chorus) return 'chorus';
    // a quiet opening (heard again, if at all, only as the close: songs often end on their intro)
    const onlyEnds = part.every((p, j) => p !== part[k] || j === 0 || j === last);
    if (k === 0 && e < chorusE - 0.2 && (onlyEnds || e < 0.25)) return 'intro';
    if (k === last && e < chorusE - 0.2 && (onlyEnds || e < 0.25)) return 'outro';
    // into the chorus, rising (or a short part only heard there)
    if (part[k + 1] === chorus && chorus !== undefined) {
      const head = mean(energy.slice(s.b0, s.b0 + 2)), tail = mean(energy.slice(s.b1 - 2, s.b1));
      if (tail > head * 1.2 || (len <= 4 && segs.every((_, j) => part[j] !== part[k] || part[j + 1] === chorus))) return 'build';
    }
    // heard once, after the second chorus and before another
    const secondChorus = part.indexOf(chorus ?? -1, firstChorus + 1);
    if (count(part[k]!) === 1 && secondChorus >= 0 && k > secondChorus && k < lastChorus) return 'bridge';
    return 'verse';
  });
  // a drop: the song jumps into its chorus (its first 2 bars clearly louder than the 2 before); in a song without one,
  // into a loud part (a verse kicking in under a chorus is a lift, not the drop)
  const drops = segs.map((s, k) => {
    if (k === 0 || !hasEnergy) return false;
    const before = mean(energy.slice(Math.max(0, s.b0 - 2), s.b0)), after = mean(energy.slice(s.b0, s.b0 + 2));
    const jump = before > 0 ? after / before : 2;
    return names[k] === 'chorus' ? jump >= 1.35 : chorus === undefined && segE[k]! >= 0.7 && jump >= 1.6;
  });
  const level = (e: number) => Math.round(1 + 4 * e);
  const letter = (p: number) => String.fromCharCode(65 + (p % 26));
  return segs.map((s, k) => ({
    name: names[k]!, startSec: r2(bars[s.b0]!.t0), endSec: r2(s.b1 < n ? bars[s.b1]!.t0 : bars[n - 1]!.t1),
    startBeat: bars[s.b0]!.beat, bars: s.b1 - s.b0, ...(drops[k] ? { drop: true } : {}), level: level(segE[k]!), part: letter(part[k]!),
  }));
}

/** RS-1294: the song model's labels (Harmonix set) as the director's names. */
const MODEL_NAMES: Record<string, SectionName> = { intro: 'intro', verse: 'verse', chorus: 'chorus', bridge: 'bridge', outro: 'outro', inst: 'instrumental', solo: 'instrumental', break: 'break' };

/**
 * RS-1294: the song model's sections on our beat grid: each starts on the grid's beat nearest the model's boundary, with
 * its loudness from our per-beat energy and a drop where the song jumps into a chorus (the same rule as songSections).
 * Labels the director does not know are left out (they join the section before). Null when nothing is left.
 */
export function modelSections(st: SongStructure, g: SongWindowSong): SongSection[] | null {
  const t = g.beatTimesSec;
  if (t.length < 8) return null;
  const nearest = (x: number) => { let k = 0; for (let i = 1; i < t.length; i += 1) if (Math.abs(t[i]! - x) < Math.abs(t[k]! - x)) k = i; return k; };
  const bpb = g.beatsPerBar ?? 4;
  const named = st.segments.flatMap((s) => (MODEL_NAMES[s.label] ? [{ ...s, name: MODEL_NAMES[s.label]! }] : []));
  const starts = named.map((s) => nearest(s.start));
  const raw: SongSection[] = [];
  named.forEach((s, k) => {
    const b0 = starts[k]!, b1 = k + 1 < starts.length ? starts[k + 1]! : Math.max(b0 + 1, nearest(s.end));
    if (b1 <= b0) return;
    const prev = raw.at(-1);
    if (prev && prev.startBeat === b0) return;
    raw.push({ name: s.name, startSec: r2(t[b0]!), endSec: r2(b1 < t.length ? t[b1]! : s.end), startBeat: b0, bars: Math.max(1, Math.round((b1 - b0) / bpb)), level: 3, part: '' });
  });
  if (!raw.length) return null;
  const e = g.energyPerBeat;
  if (e?.length) {
    const xs = [...e].sort((a, b) => a - b);
    const lo = xs[Math.floor(xs.length * 0.1)]!, hi = xs[Math.min(xs.length - 1, Math.floor(xs.length * 0.9))]!;
    const level = (x: number) => Math.round(1 + 4 * (hi > lo ? Math.max(0, Math.min(1, (x - lo) / (hi - lo))) : 0.5));
    raw.forEach((s, k) => {
      const b1 = raw[k + 1]?.startBeat ?? Math.min(e.length, s.startBeat + s.bars * bpb);
      s.level = level(mean(e.slice(s.startBeat, Math.max(s.startBeat + 1, b1))));
      if (k > 0 && s.name === 'chorus') {
        const before = mean(e.slice(Math.max(0, s.startBeat - 2 * bpb), s.startBeat)), after = mean(e.slice(s.startBeat, s.startBeat + 2 * bpb));
        if (before > 0 ? after / before >= 1.35 : after > 0) s.drop = true;
      }
    });
  }
  const letters = new Map<string, string>();
  for (const s of raw) { if (!letters.has(s.name)) letters.set(s.name, String.fromCharCode(65 + letters.size)); s.part = letters.get(s.name)!; }
  return raw;
}

/** The song's sections: the song model's when it has analysed the song (RS-1294), else the repetition and energy rule. */
export function namedSections(g: SongWindowSong & { structure?: SongStructure }): { sections: SongSection[]; source: 'model' | 'rule' } | null {
  const fromModel = g.structure ? modelSections(g.structure, g) : null;
  if (fromModel) return { sections: fromModel, source: 'model' };
  const rule = songSections(g);
  return rule ? { sections: rule, source: 'rule' } : null;
}

const label = (s: { name: SectionName; drop?: boolean }) => `${s.name}${s.drop ? ' (drop)' : ''}`;

/** The song map the agent reads: "0:00 intro, 0:14 verse, 0:42 chorus (drop), ...". */
export function songSectionsText(sections: readonly SongSection[]): string {
  return sections.map((s) => `${mmss(s.startSec)} ${label(s)}`).join(', ');
}

export interface ReelSection { beat: number; name: SectionName; drop?: boolean; songSec: number }

/**
 * The sections a reel from song second `musicStart` plays, as reel beats (the first is beat 0, the section the reel
 * starts inside), up to `beats` beats; beats come from the song's beat grid.
 */
export function reelSections(sections: readonly SongSection[], beatTimesSec: readonly number[], musicStart: number, beats: number): ReelSection[] {
  let startIdx = beatTimesSec.findIndex((t) => t >= musicStart - 0.05);
  if (startIdx < 0) return [];
  const out: ReelSection[] = [];
  for (const s of sections) {
    if (s.endSec <= musicStart + 0.05) continue;
    const beat = Math.max(0, s.startBeat - startIdx);
    if (beat >= beats) break;
    out.push({ beat, name: s.name, ...(s.drop ? { drop: true } : {}), songSec: s.startSec });
  }
  if (out[0]) out[0].beat = 0;
  return out;
}

/** Where a reel's payoff belongs: the first chorus or drop it reaches after its start (beat > 0), drops first. */
export function heroSection(inReel: readonly ReelSection[]): ReelSection | undefined {
  const later = inReel.filter((s) => s.beat > 0);
  return later.find((s) => s.drop) ?? later.find((s) => s.name === 'chorus');
}

/** One line for the reel: "beat 0 verse (0:56), beat 8 chorus (drop) (1:00)". */
export function reelSectionsText(inReel: readonly ReelSection[]): string {
  return inReel.map((s) => `beat ${s.beat} ${label(s)} (${mmss(s.songSec)})`).join(', ');
}
