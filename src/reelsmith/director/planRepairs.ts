// Plan rules and build findings whose fix is arithmetic, mended before the rules read the plan (audit of the 32 director
// runs of 2026-12-08..22). Like the dark and still moments (RS-1302, planMoments.ts) and the hook (hookRepair.ts), each
// repair changes the plan and says so in the build's notes: refusing one, or naming it in the critique, costs a model turn
// for a fix that is already worked out. What they mend, by how often the runs paid for it:
//   hook time   the hook's line up too briefly to read, in 20 of 28 first builds; the section after it had beats to give
//   hook flash  a white flash over the reel's first frame, named by the critic in 8 runs
//   transition  one beside a flash cut plays 2-7 frames and reads as a glitch
//   safe zone   a line 0.02 below the line Instagram covers: three refused fixes
//   crop, fit   a landscape shot of people cut to a third of its width, and a hook shown small between blurred bands
//   beats, bar  a fractional `every` or section length; a reel two beats short of its bar
// Never touched: a shot list, a section a fix round kept, the words, and (no `repaired` list) a fix in the user's words.
import type { ReelPlan } from '../../../shared/reelsmith/directorPlan';
import { RATIO_SIZES } from '../../../shared/reelsmith/ratios';
import { safeAreaFor } from '../safeZone';
import { RECIPE_TRANSITIONS } from '../assembler/transitions';
import type { ClipFeatures, WindowFeatures } from '../assembler/scoring';
import { moveById } from './moves';
import { betterStretch, endsDark, stretchOf, UNSEEN_EXPOSURE } from './pickAudit';
import { atOf } from './planMoments';
import { DOING } from './posedHook';
import { readingFinding } from './review';
import { linesOnTheBar, roomForMoves, shortShots } from './barRepairs';
import type { PlanBrief, ValidateInput } from './validatePlan';

type Section = ReelPlan['sections'][number];
export interface RepairClock {
  beatSec: number;
  /** a song with a tempo: the beat rules apply */
  timed: boolean;
  times: (plan: ReelPlan) => ReadonlyArray<{ beats: number; sec: number; endBeat: number }>;
  beatsPerShot: (s: Section) => number | undefined;
  /** moves with no full-frame shot at their cuts: the transition rule answers for those */
  noEdge: ReadonlySet<string>;
  /** reel beats a section may be pinned to: the song's 4-bar phrases and its drop */
  pinned: (plan: ReelPlan) => { beats: readonly number[]; drop?: number };
}

/** Moves that may cut on half beats. */
const BURSTS = new Set(['flash-cuts', 'zoom-punch', 'match-cut']);
const PEAKS = new Set(['flash-cuts', 'zoom-punch', 'velocity', 'speed-ramp', 'match-cut', 'break-in', 'rewind']);
/** Moves whose first and last shot are as long as `every` says (or the whole section). */
const PLAIN_SHOTS = new Set(['hold', 'cut', 'flash-cuts', 'zoom-punch', 'photo-drift', 'photo-parallax']);
/** A velocity edit starts and ends on slices of about a tenth of a second (creatorMoves.ts). */
const VELOCITY_EDGE_SEC = 0.1;
/** The most beats a hook is given for its line. */
const HOOK_GAIN = 4;
export const whole = (b: number) => Math.abs(b - Math.round(b)) < 0.01;
export const kept = (plan: ReelPlan, k: number) => !!plan.keep?.[k];
export const shotsIn = (beats: number, every: number) => Math.ceil(beats / every - 1e-6);

/** Where a line placed by hand may go (0..1 of the frame), as the safe-zone rule states it; undefined without a safe area. */
export function safeBounds(ratio: ReelPlan['ratio']): { xMin: number; xMax: number; yMin: number; yMax: number } | undefined {
  const size = RATIO_SIZES[ratio] ?? RATIO_SIZES['9:16'];
  const area = safeAreaFor(size);
  if (area.kind === 'none') return undefined;
  const s = area.safe;
  // two decimals, as the fix states them: checking 0.16 against an unrounded 0.1602 refused a line the agent had placed
  // exactly where the message said (A/B run of 2026-11-07)
  const r2 = (v: number) => Math.round(v * 100) / 100;
  return { yMin: r2((s.y + size.height * 0.03) / size.height), yMax: r2((s.y + s.h - size.height * 0.03) / size.height), xMin: r2(s.x / size.width + 0.05), xMax: r2((s.x + s.w) / size.width - 0.05) };
}

/** The whole-bar lengths nearest a reel that ends mid-bar, that the brief allows. */
export function barOptions(beats: number, bar: number, beatSec: number, brief: PlanBrief): number[] {
  if (!whole(beats) || beats <= 2 * bar || Math.round(beats) % bar === 0) return [];
  const fits = (b: number) => {
    const sec = b * beatSec;
    if (brief.seconds !== undefined && Math.abs(sec - brief.seconds) > Math.max(1, beatSec)) return false;
    if (brief.maxSeconds !== undefined && sec > brief.maxSeconds + 0.05) return false;
    return !(brief.minSeconds !== undefined && sec < brief.minSeconds - 0.05);
  };
  return [Math.floor(beats / bar) * bar, Math.ceil(beats / bar) * bar].filter(fits);
}

/** Mends the plan in place, before the rules read it; returns what it changed. */
export function repairPlan(plan: ReelPlan, input: ValidateInput, clock: RepairClock): string[] {
  if (plan.shotList) return [];
  const notes: string[] = [];
  placeInside(plan, notes);
  wholePicture(plan, input, notes);
  photosOnce(plan, input, clock, notes);
  if (clock.timed && !plan.voiceover) {
    roomForMoves(plan, clock, notes);
    wholeBeats(plan, input, clock, notes);
    wholeBar(plan, input, clock, notes);
    linesOnTheBar(plan, input, clock, notes);
    hookTime(plan, clock, notes);
  }
  shortShots(plan, clock, notes);
  hookFlash(plan, input, notes);
  shortTransitions(plan, clock, notes);
  return notes;
}

const PHOTO_RUNS = new Set(['cut', 'flash-cuts', 'zoom-punch', 'photo-drift', 'photo-parallax']);

/**
 * RS-1316: a run of photos shows each one once. Four photos in a flash-cuts of eight slots came round twice, 0.8 s apart
 * (Ghoradeshwar, 2026-12-24): a clip can show another moment the second time, a photo cannot.
 */
function photosOnce(plan: ReelPlan, input: ValidateInput, clock: RepairClock, notes: string[]): void {
  const times = clock.times(plan);
  plan.sections.forEach((s, k) => {
    const named = (s.clips ?? []).map((r) => input.clipNumber(r));
    if (kept(plan, k) || !PHOTO_RUNS.has(s.move) || named.length < 2 || !named.every((n) => input.clips.find((c) => c.n === n)?.kind === 'image')) return;
    const len = times[k]?.beats, every = clock.beatsPerShot(s);
    if (!len || !every || shotsIn(len, every) <= named.length) return;
    // the shortest half beat that uses the section up with these photos
    const to = Math.ceil((len / named.length) * 2 - 1e-6) / 2;
    s.params = { ...s.params, every: to };
    notes.push(`[repeat] section ${k}: ${named.length} photos, one every ${to} beats, so none comes round again`);
  });
}

/** safe-zone: a hand-placed line just under Instagram's UI goes to the nearest clear place. */
function placeInside(plan: ReelPlan, notes: string[]): void {
  const b = safeBounds(plan.ratio);
  if (!b) return;
  const mend = (params: Record<string, unknown> | undefined, what: string) => {
    if (!params) return;
    const moved: string[] = [];
    for (const [axis, lo, hi] of [['x', b.xMin, b.xMax], ['y', b.yMin, b.yMax]] as const) {
      const v = params[axis];
      if (typeof v !== 'number' || v < 0 || (v >= lo - 1e-9 && v <= hi + 1e-9)) continue;
      params[axis] = Math.min(hi, Math.max(lo, v));
      moved.push(`${axis} ${v} -> ${params[axis] as number}`);
    }
    if (moved.length) notes.push(`[safe-zone] ${what} moved clear of Instagram's UI (${moved.join(', ')})`);
  };
  plan.sections.forEach((s, k) => { if (s.text && !kept(plan, k)) mend(s.params, `section ${k} "${s.text.slice(0, 24)}"`); });
  (plan.overlays ?? []).forEach((o) => mend(o.params, `overlay "${o.text.slice(0, 24)}"`));
  (plan.graphics ?? []).forEach((g) => mend(g.params, `graphic ${g.graphic}`));
}

/** Moves whose shots can be shown whole over a blurred copy of themselves (the ones the runs used it on). */
const WHOLE_MOVES = new Set(['cut', 'hold', 'zoom-punch', 'photo-drift', 'flash-cuts', 'velocity', 'speed-ramp']);
/** Runs of shots that can become stacked rows (RS-1316). */
const ROW_MOVES = new Set(['cut', 'zoom-punch', 'photo-drift', 'flash-cuts']);
const ROWS: Record<number, string> = { 2: 'split2v', 3: 'split3v' };
const ROWS_MIN_BEATS = 4;

/**
 * crop and hook-fit, by the fix each names: a landscape shot of people after the hook is shown whole, and the hook fills
 * the frame. A hook on a landscape group that would lose its heads is left to the rules: it needs another clip.
 */
function wholePicture(plan: ReelPlan, input: ValidateInput, notes: string[]): void {
  const size = RATIO_SIZES[plan.ratio] ?? RATIO_SIZES['9:16'];
  const tall = size.height > size.width * 1.2;
  const cropped = (s: Section) => (tall ? (s.clips ?? []).filter((ref) => { const c = input.clips.find((x) => x.n === input.clipNumber(ref)); return c?.shape === 'landscape' && c.people && (s !== plan.sections[0] || (c.doing ?? 0) < DOING); }) : []);
  plan.sections.forEach((s, k) => {
    if (kept(plan, k)) return;
    const cut = cropped(s);
    // RS-1316: two or three wide group shots in a row fill a tall frame as stacked rows; one by one, each is a strip
    // between two blurred bands (the trek reel of 2026-12-24 had five such shots)
    const clips = s.clips ?? [];
    const beside = [plan.sections[k - 1], plan.sections[k + 1]].some((x) => x?.move === 'split');
    if (k > 0 && ROWS[clips.length] && cut.length === clips.length && ROW_MOVES.has(s.move) && !s.text && !beside && (s.beats ?? 0) >= ROWS_MIN_BEATS && new Set(clips.map((r) => input.clipNumber(r))).size === clips.length) {
      notes.push(`[crop] section ${k}: ${s.move} of ${cut.join(', ')} is now a split in rows: wide group shots stacked fill the frame, one by one they are strips between blurred bands`);
      s.move = 'split';
      s.params = { layout: ROWS[clips.length]! };
      delete s.fit;
      return;
    }
    if (k === 0 && s.fit === 'whole' && !cut.length) {
      delete s.fit;
      notes.push('[hook-fit] the hook fills the frame (fit "whole" dropped there: a small picture between blurred bands stops no one)');
    } else if (k > 0 && cut.length && s.fit !== 'whole' && WHOLE_MOVES.has(s.move)) {
      s.fit = 'whole';
      notes.push(`[crop] section ${k}: ${cut.join(', ')} shown whole (fit "whole"): filling the frame would keep a third of the picture and cut people off`);
    }
  });
}

/** beats: a length in seconds or a fraction of a beat goes to the nearest whole beat, a fractional `every` to a whole one. */
function wholeBeats(plan: ReelPlan, input: ValidateInput, clock: RepairClock, notes: string[]): void {
  const last = plan.sections.length - 1;
  const times = clock.times(plan);
  if (times.some((t, k) => k < last && !whole(t.beats)) && !plan.sections.some((_, k) => kept(plan, k))) {
    const ends = times.map((t) => Math.round(t.endBeat));
    const beats = ends.map((e, k) => e - (ends[k - 1] ?? 0));
    const total = (ends.at(-1) ?? 0) * clock.beatSec;
    const brief = input.brief ?? {};
    const fits = beats.every((b, k) => { const m = moveById(plan.sections[k]!.move); return b >= Math.max(1, m?.beats.min ?? 1) && b <= (m?.beats.max ?? 64); })
      && !(brief.maxSeconds !== undefined && total > brief.maxSeconds + 0.05) && !(brief.minSeconds !== undefined && total < brief.minSeconds - 0.05);
    if (fits) {
      const changed = times.flatMap((t, k) => (Math.abs(t.beats - beats[k]!) > 0.01 ? [`section ${k} ${Math.round(t.beats * 100) / 100} -> ${beats[k]}`] : []));
      plan.sections.forEach((s, k) => { delete s.seconds; s.beats = beats[k]!; });
      notes.push(`[beats] section lengths set to whole beats so every cut lands: ${changed.join(', ')}`);
    }
  }
  const now = clock.times(plan);
  plan.sections.forEach((s, k) => {
    const every = s.params?.every;
    if (kept(plan, k) || BURSTS.has(s.move) || typeof every !== 'number' || whole(every) || clock.beatsPerShot(s) !== every) return;
    const len = now[k]!.beats;
    const to = [Math.floor(every), Math.ceil(every)].filter((e) => e >= 1).sort((a, b) => Number(len % a !== 0) - Number(len % b !== 0) || a - b)[0]!;
    // a longer shot leaves room for fewer shots: every clip named still plays
    const fit = (s.clips?.length ?? 0) > shotsIn(len, to) && shotsIn(len, every) >= (s.clips?.length ?? 0) ? Math.max(1, Math.floor(every)) : to;
    s.params = { ...s.params, every: fit };
    notes.push(`[beats] section ${k}: cuts every ${fit} beats, not ${every}, so each lands on the beat`);
  });
}

/** bar: the last section gives or takes the beats that end the reel on a bar line. */
function wholeBar(plan: ReelPlan, input: ValidateInput, clock: RepairClock, notes: string[]): void {
  const last = plan.sections.length - 1;
  const s = plan.sections[last];
  if (!s || s.seconds !== undefined || kept(plan, last)) return;
  const times = clock.times(plan);
  const total = times[last]!.endBeat;
  const options = barOptions(total, input.songGrid?.beatsPerBar ?? 4, clock.beatSec, input.brief ?? {});
  const move = moveById(s.move);
  for (const to of [...options].reverse()) {
    const beats = times[last]!.beats + to - Math.round(total);
    if (!move || beats < move.beats.min || beats > move.beats.max || !holdsClips(s, beats, clock)) continue;
    if (s.text && readingFinding(s.text, s.params?.kicker, beats * clock.beatSec)) continue;
    // a longer ending holds its one shot longer; one made of several would show a shot again
    if (to > total && clock.beatsPerShot(s) !== undefined && shotsIn(beats, clock.beatsPerShot(s)!) > Math.max(1, s.clips?.length ?? 0)) continue;
    notes.push(`[bar] the last section is ${beats} beats, not ${times[last]!.beats}, so the reel is ${to} beats and ends on the bar`);
    s.beats = beats;
    return;
  }
}

/** Every clip the section names still plays in this many beats. */
export const holdsClips = (s: Section, beats: number, clock: RepairClock) => {
  const every = clock.beatsPerShot(s);
  const n = s.clips?.length ?? 0;
  return every === undefined ? n <= 1 : shotsIn(beats, every) >= Math.min(n, shotsIn(s.beats ?? beats, every));
};

/** The hook's line up long enough to read: beats from the section after it, when nothing is pinned to the cut between them. */
function hookTime(plan: ReelPlan, clock: RepairClock, notes: string[]): void {
  const [a, b] = plan.sections;
  if (!a?.text || !b || a.seconds !== undefined || b.seconds !== undefined || kept(plan, 0) || kept(plan, 1)) return;
  // a line of its own on the second section is timed to the cut (a second hook line, a title on its phrase)
  if (b.text || (plan.overlays ?? []).some((o) => o.from === 1 || o.to === 0)) return;
  const times = clock.times(plan);
  const cut = times[0]!.endBeat, donor = times[1]!.beats;
  if (!whole(cut) || !whole(donor) || !readingFinding(a.text, a.params?.kicker, cut * clock.beatSec)) return;
  const pinned = clock.pinned(plan);
  if ([...pinned.beats, ...(pinned.drop !== undefined ? [pinned.drop] : [])].some((x) => Math.abs(x - cut) < 0.01)) return;
  const move = moveById(a.move), next = moveById(b.move);
  if (!move || !next) return;
  for (let gain = cut % 2 ? 1 : 2; gain <= HOOK_GAIN; gain += 2) {
    const beats = cut + gain, left = donor - gain;
    if (beats > move.beats.max || left < Math.max(2, next.beats.min)) return;
    if (readingFinding(a.text, a.params?.kicker, beats * clock.beatSec) || !holdsClips({ ...b, beats: donor }, left, clock)) continue;
    if ((plan.graphics ?? []).some((g) => g.from === 1 && g.to === 1 && (g.beat ?? 0) + (g.beats ?? 0) > left)) return;
    const every = pace(a, cut, beats, clock);
    if (every === null) continue;
    a.beats = beats;
    b.beats = left;
    if (every !== undefined) a.params = { ...a.params, every };
    notes.push(`[hook time] the hook is ${beats} beats, not ${cut} (${(beats * clock.beatSec).toFixed(1)} s, long enough to read its line)${every !== undefined ? `, a shot every ${every}` : ''}; section 1 gives them (${left}, not ${donor}), so nothing after it moves`);
    return;
  }
}

/** The longer hook's beats per shot, so no shot plays twice: undefined keeps it as it is, null when no even pace fits. */
export function pace(s: Section, was: number, beats: number, clock: RepairClock): number | undefined | null {
  const every = clock.beatsPerShot(s);
  const n = s.clips?.length ?? 0;
  if (every === undefined || !n) return undefined;
  if (typeof s.params?.on === 'string' && s.params.on === 'onsets') return undefined;
  if (shotsIn(beats, every) <= n) return undefined;
  const shots = Math.min(n, shotsIn(was, every));
  const to = beats / shots;
  const max = moveById(s.move)?.params.find((p) => p.id === 'every')?.max ?? 8;
  return to <= max && whole(BURSTS.has(s.move) ? to * 2 : to) ? to : null;
}

/** The first frame is what a scroller sees: a flash run in the hook cuts hard unless the plan (or the user) asks for flashes. */
function hookFlash(plan: ReelPlan, input: ValidateInput, notes: string[]): void {
  const hook = plan.sections[0];
  if (hook?.move !== 'flash-cuts' || hook.params?.flash !== undefined || kept(plan, 0) || /\bflash/i.test(input.story ?? '')) return;
  hook.params = { ...hook.params, flash: false };
  notes.push('[hook flash] the hook cuts hard, without the white flash that washed out the first frame; params.flash true brings it back');
}

/** A transition gets half the shorter shot beside it (assembler/transitions.ts fitTransition): one that would play as a glitch goes. */
function shortTransitions(plan: ReelPlan, clock: RepairClock, notes: string[]): void {
  const times = clock.times(plan);
  const drop = clock.pinned(plan).drop;
  plan.sections.forEach((s, k) => {
    const spec = s.transition ? RECIPE_TRANSITIONS[s.transition] : undefined;
    if (!k || !spec || kept(plan, k) || clock.noEdge.has(s.move) || clock.noEdge.has(plan.sections[k - 1]!.move)) return;
    const edge = (j: number, end: 'first' | 'last') => {
      const x = plan.sections[j]!;
      if (x.move === 'velocity') return VELOCITY_EDGE_SEC;
      if (!PLAIN_SHOTS.has(x.move) || x.params?.on === 'onsets') return Infinity;
      const len = times[j]!.beats, every = Math.min(len, clock.beatsPerShot(x) ?? len);
      return (end === 'first' ? every : len - every * (shotsIn(len, every) - 1)) * clock.beatSec;
    };
    const plays = Math.min(edge(k - 1, 'last'), edge(k, 'first')) / 2;
    if (!(plays < spec.seconds * 0.6 && plays < 0.25)) return;
    // on the drop it may be the only thing that marks it
    if (drop !== undefined && Math.abs(times[k - 1]!.endBeat - drop) < 0.01 && !PEAKS.has(s.move) && !(s.effects ?? []).some((e) => e.timing === 'drop' || e.timing === 'beat')) return;
    notes.push(`[transition] section ${k}: ${s.transition} dropped (beside a shot this short it would play ${plays.toFixed(2)} s of ${spec.seconds} s and read as a glitch; the cut is the change)`);
    delete s.transition;
  });
}

/**
 * For a long hold in a clip that is lit only in parts: the stretch with the most light that the dark rule itself passes
 * and that cuts in on a lit picture.
 */
function leastDark(features: ClipFeatures, starts: readonly WindowFeatures[], frames: number, than: number): { inFrame: number } | null {
  const end = Math.max(0, ...features.windows.map((w) => w.endFrame));
  let best: { inFrame: number; exposure: number } | null = null;
  for (const w of starts) {
    if (w.text || w.exposure < UNSEEN_EXPOSURE || w.startFrame + Math.min(frames, end) > end) continue;
    const exposure = stretchOf(features, w.startFrame, frames)!.exposure;
    if (exposure >= Math.max(UNSEEN_EXPOSURE, than + 0.05) && (!best || exposure > best.exposure)) best = { inFrame: w.startFrame, exposure };
  }
  return best;
}

/**
 * dark, once planMoments.ts has cast the lit moment it can: a second dark moment of the same clip takes the next best lit
 * one, a second away from every other shot of it; with none left, a flash run goes on without that shot.
 */
export function repairDark(plan: ReelPlan, input: ValidateInput, clock: RepairClock): string[] {
  // a fix round: only the sections it wrote anew, as the rule itself does
  if (plan.shotList || (input.keepMoments && !plan.keep)) return [];
  const notes: string[] = [];
  const fps = input.fps ?? 30;
  const times = clock.times(plan);
  plan.sections.forEach((s, k) => {
    if (kept(plan, k)) return;
    const frames = Math.round(Math.max(0.5, Math.min(times[k]!.sec, (clock.beatsPerShot(s) ?? Infinity) * clock.beatSec)) * fps);
    for (const ref of [...(s.clips ?? [])]) {
      const at = atOf(ref), n = input.clipNumber(ref);
      const features = input.clips.find((c) => c.n === n)?.features;
      const here = at !== undefined && features?.windows.length ? stretchOf(features, Math.round(at * fps), frames) : null;
      if (!features || !here || here.exposure >= UNSEEN_EXPOSURE) continue;
      const last = k === plan.sections.length - 1 && ref === s.clips!.at(-1);
      const used = plan.sections.flatMap((x) => (x.clips ?? []).filter((r) => r !== ref && input.clipNumber(r) === n).map((r) => atOf(r) ?? 0));
      const free = { ...features, windows: features.windows.filter((w) => used.every((u) => Math.abs(w.startFrame / fps - u) >= 1 && Math.abs(Math.max(0, Math.min(w.startFrame, w.endFrame - frames)) / fps - u) >= 1)) };
      const alt = betterStretch(free, frames, 0.6 * here.sharpness + 0.4 * here.exposure, (x) => !last || !endsDark(features, x, frames, fps))
        // the reel's last picture is not patched with a half-dark stretch: the rule names lit endings to choose from
        ?? (last ? null : leastDark(features, free.windows, frames, here.exposure));
      const i = s.clips!.indexOf(ref);
      if (alt) {
        s.clips![i] = `${ref.split('@')[0]}@${Math.round((alt.inFrame / fps) * 10) / 10}`;
        notes.push(`[dark] section ${k}: ${ref} is ${here.exposure < 0.5 ? 'nearly black' : 'blown out'}, cast ${s.clips![i]} (${'quality' in alt ? 'lit' : 'the lightest stretch that long'}) instead`);
        continue;
      }
      const wanted = input.brief?.useAll || (input.brief?.mustUse ?? []).some((r) => input.clipNumber(r) === n);
      if (s.move !== 'flash-cuts' || wanted || s.clips!.length <= 3) continue;
      s.clips!.splice(i, 1);
      notes.push(`[dark] section ${k}: ${ref} is nearly black and its clip has no other lit moment free, so the flash run goes on without it`);
    }
  });
  return notes;
}
