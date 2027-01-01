// RS-1325: the shape of a shot plan: where the song has to start for its lift to fall on the drop, and what the plan
// leaves out between its joins (the first reels had the joins of the reference edit and nothing for the seconds between).
import { BLACK, type ShotPlan } from '../../../shared/reelsmith/shotPlan';
import type { AssemblyMusic } from '../assembler/types';
import { beatClock } from '../director/directorClock';

/** Beats of the reel before the shot marked as the drop; null without one. */
export function dropBeat(plan: ShotPlan): number | null {
  const i = plan.shots.findIndex((s) => s.part === 'drop');
  return i < 0 ? null : plan.shots.slice(0, i).reduce((n, s) => n + s.beats, 0);
}

/**
 * The song second the reel starts at so that the song lifts on the drop: the downbeat with the largest step from the
 * four beats before it (a title pause sits on those) to the eight after, with room for the reel on both sides. Null
 * when the plan names its own start or has no drop, or the song's beats were not measured.
 */
export function dropStart(plan: ShotPlan, m: AssemblyMusic): number | null {
  const lead = dropBeat(plan), e = m.energyPerBeat, t = m.beatTimesSec;
  if (lead === null || !e?.length || (plan.musicStart !== undefined && plan.musicStart !== 'drop')) return null;
  const after = plan.shots.reduce((n, s) => n + s.beats, 0) - lead;
  const mean = (a: number, b: number) => { const xs = e.slice(Math.max(0, a), b); return xs.length ? xs.reduce((n, x) => n + x, 0) / xs.length : 0; };
  const top = Math.max(...e.map((_, i) => mean(i, i + 8)));
  let best = -1, score = 0;
  for (let i = m.downbeatIndex; i < t.length; i += m.beatsPerBar) {
    if (i < lead || i + after > t.length) continue;
    const step = (mean(i, i + 8) - mean(i - 4, i)) / Math.max(1e-6, top) + 0.3 * (mean(i, i + 16) / Math.max(1e-6, top));
    if (step > score + 1e-9) { score = step; best = i; }
  }
  if (best < 0) return null;
  return t[best - Math.round(lead)]!;
}

/**
 * The plan with its drop on a whole beat: the song starts on a beat, so a drop after 4.5 beats always landed half a beat
 * off the song's. The shot before it takes the difference; words and layers from the drop on keep to their pictures.
 */
export function wholeDrop(plan: ShotPlan): ShotPlan {
  const lead = dropBeat(plan), k = plan.shots.findIndex((s) => s.part === 'drop') - 1;
  if (lead === null || k < 0 || Math.abs(lead - Math.round(lead)) < 0.01 || (plan.musicStart !== undefined && plan.musicStart !== 'drop')) return plan;
  const down = Math.floor(lead) - lead, up = Math.ceil(lead) - lead, by = Math.abs(down) < up && plan.shots[k]!.beats + down >= 0.5 ? down : up;
  const move = <T extends { beat: number }>(x: T): T => (x.beat >= lead - 0.01 ? { ...x, beat: x.beat + by } : x);
  return { ...plan, shots: plan.shots.map((s, i) => (i === k ? { ...s, beats: s.beats + by } : s)), ...(plan.words ? { words: plan.words.map(move) } : {}), ...(plan.layers ? { layers: plan.layers.map(move) } : {}) };
}

/** Whether the song gets louder where the drop lands: the four beats before it against the eight after. */
export function dropLift(plan: ShotPlan, m: AssemblyMusic, startSec: number): { reelSec: number; songSec: number; rises: boolean } | null {
  const lead = dropBeat(plan), e = m.energyPerBeat, t = m.beatTimesSec;
  if (lead === null || !e?.length) return null;
  const reelSec = beatClock(m, startSec)(lead), songSec = startSec + reelSec, i = t.findIndex((x) => x >= songSec - 0.12);
  const mean = (xs: number[]) => (xs.length ? xs.reduce((n, x) => n + x, 0) / xs.length : 0);
  return { reelSec, songSec, rises: i >= 0 && mean(e.slice(i, i + 8)) > mean(e.slice(Math.max(0, i - 4), i)) * 1.1 };
}

/** Longest stretch (beats) a reel of this kind goes without anything new on screen. */
const QUIET = 3;

/** What the plan is short of, in plain words, for the agent's next round. */
export function shapeNotes(plan: ShotPlan): string[] {
  const out: string[] = [], events: number[] = [];
  let beat = 0;
  const lastSeen = plan.shots.findLastIndex((s) => s.clip !== BLACK);
  plan.shots.forEach((s, i) => { if (s.clip === BLACK && s.beats > 1 && i < lastSeen) out.push(`shots[${i}] is ${s.beats} beats of plain black in the middle of the reel: put the title over a wide, calm shot of the place instead (sky, sea or road, nobody close, not used elsewhere).`); });
  for (const s of plan.shots) {
    const b0 = beat, long = s.clip === BLACK;
    events.push(b0, ...(s.accents ?? []).map((a) => b0 + a.beat), ...(s.join?.moves ?? []).map((m) => b0 + m.beat));
    if (s.ramp) events.push(b0 + s.beats / 2);
    // a pause on black is meant to wait
    if (long) for (let k = 1; k < s.beats; k += 1) events.push(b0 + k);
    beat += s.beats;
  }
  for (const w of plan.words ?? []) { const n = w.text.split('|').filter((x) => x.trim()).length; for (let k = 0; k < n; k += 1) events.push(w.beat + (w.hits?.[k] ?? k * Math.min(1, w.beats / (n + 1)))); for (const m of w.moves ?? []) events.push(w.beat + m.beat); if (w.sub?.beat) events.push(w.beat + w.sub.beat); }
  for (const l of plan.layers ?? []) { events.push(l.beat, l.beat + l.beats); for (const m of l.moves ?? []) events.push(l.beat + m.beat); }
  const sorted = [...new Set(events.filter((b) => b <= beat)), beat].sort((a, b) => a - b), gaps = sorted.slice(1).flatMap((b, i) => (b - sorted[i]! > QUIET ? [`beats ${sorted[i]} to ${b}`] : []));
  if (gaps.length) out.push(`Nothing new happens on ${gaps.slice(0, 4).join(', ')}: put a word, a layer, an accent or a cut there.`);
  if (beat >= 32) {
    const lack = [...(plan.shots.some((s) => s.part === 'drop') ? [] : ['a drop (part "drop")']), ...((plan.words ?? []).length >= 3 ? [] : ['words as a layer (at least three lines)']), ...((plan.layers ?? []).length + plan.shots.filter((s) => s.join?.type === 'card').length >= 2 ? [] : ['layers that stay over several shots']), ...((plan.shots.flatMap((s) => s.accents ?? []).some((a) => a.on || a.around)) ? [] : ['an effect on one thing only (`on`, `around`)'])];
    if (lack.length) out.push(`The plan has no ${lack.join(', no ')}.`);
  }
  return out;
}
