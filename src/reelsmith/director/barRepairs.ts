// Three more plan repairs whose fix is arithmetic (planRepairs.ts has the rest), found by replaying the real briefs in
// the agent eval (server/reelsmith/agentEval, 2026-12-29):
//   room      a move asked for fewer beats than its minimum was stretched in silence, so a plan that added up to 40
//             beats became 42, every later line slid off its bar, and the build refused the plan for it ([phrase], [bar])
//   the bar   a line starting a beat or two off its bar: the sections either side trade the beats, as the refusal asked
//   short     a run of cuts under half a second that is not a flash run by name becomes one
import type { ReelPlan } from '../../../shared/reelsmith/directorPlan';
import { HOOK_LINE2_BY_SEC } from './hookCheck';
import { moveById } from './moves';
import { holdsClips, kept, pace, shotsIn, whole, type RepairClock } from './planRepairs';
import { readingFinding } from './review';
import { lineBeats, reelPhraseBeats, type ValidateInput } from './validatePlan';

type Section = ReelPlan['sections'][number];
/** Beats in a bar: a move given its minimum gets a whole bar when its neighbours can spare it. */
const BAR = 4;
/** A line further than this from a bar was meant for another place. */
const NEAR_BEATS = 3;
const MIN_SHOT_SEC = 0.5;
/** A burst longer than this is a stretch of its own, not a flash run. */
const RUN_BEATS = 8;

const least = (s: Section) => Math.max(2, moveById(s.move)?.beats.min ?? 1);
const reads = (s: Section, beats: number, clock: RepairClock) => !s.text || !readingFinding(s.text, s.params?.kicker, beats * clock.beatSec);

/** The section at `beats` instead of `was`: its new pace (undefined: as it is), or null when it cannot take it. */
function resized(s: Section, was: number, beats: number, clock: RepairClock): { every?: number } | null {
  const move = moveById(s.move);
  if (!move || s.seconds !== undefined || beats < least(s) || beats > move.beats.max) return null;
  if (beats < was) return (reads(s, beats, clock) || !reads(s, was, clock)) && holdsClips({ ...s, beats: was }, beats, clock) ? {} : null;
  const every = pace(s, was, beats, clock);
  return every === null ? null : every === undefined ? {} : { every };
}
function resize(s: Section, beats: number, r: { every?: number }): void {
  s.beats = beats;
  if (r.every !== undefined) s.params = { ...s.params, every: r.every };
}

/** A move under its minimum gets the beats from a neighbour, so nothing after it moves; with none to spare, a move that fits. */
export function roomForMoves(plan: ReelPlan, clock: RepairClock, notes: string[]): void {
  plan.sections.forEach((s, k) => {
    const min = moveById(s.move)?.beats.min;
    if (min === undefined || s.beats === undefined || s.seconds !== undefined || s.beats >= min || kept(plan, k)) return;
    const was = s.beats;
    for (const to of [...new Set([Math.ceil(min / BAR) * BAR, min])]) {
      for (const j of [k + 1, k - 1]) {
        const from = plan.sections[j];
        // earlier beats come from before the cut into this section: only when no line is waiting on that cut
        if (!from || from.beats === undefined || kept(plan, j) || (j < k && s.text)) continue;
        const left = from.beats - (to - was), r = left >= least(from) ? resized(from, from.beats, left, clock) : null;
        if (!r) continue;
        notes.push(`[beats] section ${k}: ${s.move} needs ${min} beats, so it has ${to}, not ${was}; section ${j} gives them (${left}, not ${from.beats}) and nothing else moves`);
        resize(from, left, r);
        s.beats = to;
        return;
      }
    }
    const beside = [plan.sections[k - 1]?.move, plan.sections[k + 1]?.move];
    const other = ['zoom-punch', 'cut'].find((id) => !beside.includes(id) && was >= (moveById(id)?.beats.min ?? 1));
    if (!other || !s.clips?.length) return;
    notes.push(`[beats] section ${k}: ${s.move} needs ${min} beats and has ${was}, with none to spare beside it: it plays as ${other} (its beats and clips kept)`);
    s.move = other;
    s.params = { every: Math.max(1, Math.floor(was / s.clips.length)) };
  });
}

/** phrase: a line a beat or two off its bar moves onto it, the two sections at that cut trading the beats. */
export function linesOnTheBar(plan: ReelPlan, input: ValidateInput, clock: RepairClock, notes: string[]): void {
  if (!input.songGrid || plan.sections.some((s) => s.seconds !== undefined)) return;
  const times = clock.times(plan), ends = times.map((t) => t.endBeat), total = ends.at(-1) ?? 0;
  if (!ends.every(whole)) return;
  const { phrases, drop } = reelPhraseBeats(input.songGrid, plan.musicStart, total);
  const bars = lineBeats(phrases, total, input.songGrid.beatsPerBar);
  const allowed = [...new Set([...bars, ...(drop !== undefined ? [drop] : [])])];
  if (!bars.length) return;
  const on = (b: number) => allowed.some((x) => Math.abs(x - b) < 0.01);
  plan.sections.forEach((s, k) => {
    const cut = ends[k - 1];
    if (!k || cut === undefined || !s.text?.trim() || on(cut) || kept(plan, k) || kept(plan, k - 1)) return;
    if (k === 1 && times[0]!.sec <= HOOK_LINE2_BY_SEC) return; // the hook's second line
    const before = plan.sections[k - 1]!, start = ends[k - 2] ?? 0;
    for (const to of allowed.filter((b) => Math.abs(b - cut) <= NEAR_BEATS).sort((a, b) => Math.abs(a - cut) - Math.abs(b - cut) || b - a)) {
      // the cut into the section before keeps its place, and so does the one after this section
      const a = resized(before, cut - start, to - start, clock), b = resized(s, ends[k]! - cut, ends[k]! - to, clock);
      if (!a || !b) continue;
      resize(before, to - start, a);
      resize(s, ends[k]! - to, b);
      ends[k - 1] = to;
      notes.push(`[phrase] "${s.text.slice(0, 24)}" (section ${k}) starts on beat ${to}, not ${cut}, with the bar; section ${k - 1} is ${to - start} beats, section ${k} ${ends[k]! - to}`);
      return;
    }
  });
}

/** short-shot: a short run of cuts under half a second is a flash run, so it plays as one. */
export function shortShots(plan: ReelPlan, clock: RepairClock, notes: string[]): void {
  const times = clock.times(plan);
  plan.sections.forEach((s, k) => {
    const every = clock.beatsPerShot(s), len = times[k]!.beats;
    if (s.move !== 'cut' || kept(plan, k) || typeof every !== 'number' || every * clock.beatSec >= MIN_SHOT_SEC - 0.01) return;
    if (s.params?.on === 'onsets' || len > RUN_BEATS || (s.clips?.length ?? 0) < 2 || shotsIn(len, every) < 2) return;
    const beside = [plan.sections[k - 1]?.move, plan.sections[k + 1]?.move];
    if (beside.includes('zoom-punch')) return;
    s.move = 'zoom-punch';
    s.params = { ...s.params, every };
    for (const key of Object.keys(s.params)) if (key === 'transition' || key === 'hold' || key === 'on') delete s.params[key];
    notes.push(`[short-shot] section ${k}: shots of ${(every * clock.beatSec).toFixed(2)} s are a flash run, so it plays as zoom-punch (same clips, same beats)`);
  });
}
