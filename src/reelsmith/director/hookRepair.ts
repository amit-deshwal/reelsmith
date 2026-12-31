// The hook of a plan, mended before the build (three Goa runs, 2026-12-22). Two of the three opened with four club
// shots, on a frame too dark to read, though the trip had a road trip, a beach and a pool in daylight. The tease check
// (hookSpan.ts) reads only the treatment, and the plan rule `hook` only holds a plan to a treatment that teased; a fix
// round could still turn a good hook into four club shots. Like the dark and still rules (RS-1302) this changes the plan
// and says so: a refusal would cost a model turn for a fix that is already worked out.
import type { ReelPlan } from '../../../shared/reelsmith/directorPlan';
import { focusOf, isSoft, type ClipFeatures, type WindowFeatures } from '../assembler/scoring';
import { atOf } from './planMoments';
import { strobes } from './pickAudit';
import { DOING } from './posedHook';
import { strongerOpening } from './openers';
import { STILL_TONES } from './stillShots';
import { soundWord } from '../../../shared/reelsmith/clipSounds';

export interface HookClip { n: number; seconds: number; features?: ClipFeatures | null; kind?: 'video' | 'image'; someone?: boolean; people?: boolean; soft?: boolean; view?: boolean; shape?: 'portrait' | 'landscape' | 'square'; doing?: number; /** the seconds filmed with the phone turned */ sideways?: Array<[number, number]> }
export interface HookRepairInput {
  clips: readonly HookClip[];
  clipNumber: (ref: string) => number | undefined;
  fps?: number;
  /** the song's tempo (0.5 s a beat without one), for how long a later shot plays */
  bpm?: number;
  story?: string;
  tone?: string;
  brief?: { mustUse?: readonly string[]; useAll?: boolean };
  /** the clips of the treatment's hook, when the treatment has a spine: an opening chosen for its idea */
  plannedHook?: readonly string[];
  /** a fix round (validatePlan's keepMoments) */
  keepMoments?: boolean;
}

/** Clips filmed further apart than this are different scenes of the trip (the beach day, that night's club). */
const SCENE_GAP_MS = 3 * 3_600_000;
/** Before this a clip's clock was never set (a camera reset to 1904, 1970 or 1980): no time at all. */
const REAL_TIME_MS = Date.UTC(1995, 0, 1);
/** A hook of this many shots is a tease; it should show this many scenes when the reel has them. */
const TEASE = 3;
/** Mean picture brightness: below DIM a frame is murky on a phone, from LIT it reads at once (the club openings measured
 *  0.04-0.19, the car, beach and promenade shots 0.40-0.58). */
const DIM = 0.25;
const LIT = 0.35;
/** Below this there is nothing to see; a murky shot of people above it is not swapped for a lit one of nobody. */
const BLACK = 0.12;
/** The opening frame is what a scroller sees: this much of the first shot is judged (s). */
const OPENING_SEC = 0.5;
/** A teased moment starts at least this far from one the reel shows (s). */
const APART_SEC = 1;
/**
 * "open with the club", "start the reel on the beach", "use the pool as the hook": the user's own call. The bare words
 * are not one: "an open Thar", "the trip starts in Pune" and "give it a strong hook" each turned the repair off.
 */
const ASKS_OPENING = new RegExp([
  String.raw`(?<!\b(?:trip|day|night|journey|holiday|vacation|drive|morning|evening|party|weekend|we)\s)\b(?:open|opens|opening|start|starts|starting|begin|begins|beginning)\s+(?:(?:it|this|the (?:reel|video|edit|cut))\s+)?(?:on|with|in|at|inside|from)\b(?!\s+(?:(?:an?|the|some)\s+)?(?:\w+\s+)?(?:hook|bang|punch|energy)\b)`,
  String.raw`\b(?:first|opening) (?:shot|frame|clip|picture|scene)\b`,
  String.raw`\b(?:hook|opening|opener)\s*(?::|=|(?:is|should be|must be|shows?|on|of)\b)`,
  String.raw`\b(?:as|for) (?:the|a|my|our) (?:hook|opening|opener)\b`,
].join('|'), 'i');
const CLOCK = /\b\d{1,2}[:.]\d{2}\s*(?:am|pm)?\b|\b\d{1,2}\s*(?:am|pm)\b/i;

/** Each clip's scene, by when it was filmed; clips without a time have none. */
export function scenesOf(clips: readonly HookClip[]): Map<number, number> {
  const timed = clips.flatMap((c) => (typeof c.features?.captureTimeMs === 'number' && c.features.captureTimeMs >= REAL_TIME_MS ? [{ n: c.n, t: c.features.captureTimeMs }] : [])).sort((a, b) => a.t - b.t);
  const out = new Map<number, number>();
  let scene = 0;
  timed.forEach((c, i) => { if (i && c.t - timed[i - 1]!.t > SCENE_GAP_MS) scene += 1; out.set(c.n, scene); });
  return out;
}

/** The scenes of `among` other than `from`, each next one the furthest in time from those before it. */
function spreadScenes(clips: readonly HookClip[], scenes: ReadonlyMap<number, number>, from: ReadonlySet<number>, among: ReadonlySet<number>): number[] {
  const at = (scene: number) => { const ts = clips.flatMap((c) => (scenes.get(c.n) === scene ? [c.features!.captureTimeMs!] : [])); return ts.reduce((a, b) => a + b, 0) / ts.length; };
  const left = [...among].filter((s) => !from.has(s));
  const taken = [...from].map(at);
  const out: number[] = [];
  const far = (s: number) => Math.min(...taken.map((t) => Math.abs(t - at(s))));
  while (left.length) {
    left.sort((a, b) => far(b) - far(a) || a - b);
    const next = left.shift()!;
    out.push(next);
    taken.push(at(next));
  }
  return out;
}

const overlapping = (f: ClipFeatures, from: number, to: number) => f.windows.filter((w) => w.endFrame > from && w.startFrame < to);

/** How bright the picture is at a moment (0..1, the darkest window it opens on); undefined when it was not measured. */
export function openingLuma(clip: Pick<HookClip, 'features'> | undefined, atSec: number, fps: number): number | undefined {
  const lumas = clip?.features ? overlapping(clip.features, atSec * fps, (atSec + OPENING_SEC) * fps).flatMap((w) => (w.color ? [w.color.luma] : [])) : [];
  return lumas.length ? Math.min(...lumas) : undefined;
}

/** Moves that play their clips one after another, so the first clip named is the first picture (not a split, not a world swap). */
const IN_TURN = new Set(['cut', 'flash-cuts', 'zoom-punch', 'match-cut', 'break-in']);

/** The clip's best lit, sharp, lively moment away from the stretches already used (from, to), in seconds; in a clip with
 *  no room left, one that at least does not start where they do. */
function teaseMoment(clip: HookClip, used: ReadonlyArray<readonly [number, number]>, fps: number): { at: number; seen: boolean } | undefined {
  const score = (w: WindowFeatures) => 0.5 * focusOf(w) + 0.3 * w.exposure + 0.2 * w.motion;
  const at = (w: WindowFeatures) => w.startFrame / fps;
  const ok = (clip.features?.windows ?? []).filter((w) => !w.text && !isSoft(w) && w.exposure >= 0.35 && (w.color?.luma ?? 0) >= LIT
    && used.every(([from]) => Math.abs(at(w) - from) >= APART_SEC) && at(w) <= clip.seconds - OPENING_SEC);
  const unseen = ok.filter((w) => used.every(([from, to]) => at(w) + OPENING_SEC <= from || at(w) >= to));
  const best = (unseen.length ? unseen : ok).sort((a, b) => score(b) - score(a) || a.startFrame - b.startFrame)[0];
  return best && { at: Math.round(at(best) * 10) / 10, seen: !unseen.length };
}

/** About how long each clip a section names plays (s): all of it for one clip, its share for several. */
function shotSec(s: ReelPlan['sections'][number], beatSec: number): number {
  const sec = s.seconds ?? (s.beats ?? 4) * beatSec;
  return sec / Math.max(1, s.clips?.length ?? 1);
}

/** Its tags show people doing something. */
const acts = (c: Pick<HookClip, 'doing'> | undefined) => Number((c?.doing ?? 0) >= DOING);

const clipOf = (ref: string, input: OpenerInput) => input.clips.find((c) => c.n === input.clipNumber(ref));
type OpenerInput = Pick<HookRepairInput, 'clipNumber' | 'fps'> & { clips: ReadonlyArray<Omit<HookClip, 'seconds'>> };
const openerLuma = (ref: string, input: OpenerInput) => { const c = clipOf(ref, input); return c?.kind === 'image' ? undefined : openingLuma(c, atOf(ref) ?? 0, input.fps ?? 30); };
// a club strobe is bright in one window and black in the next: no one reading of it says what the first frame shows
// (run 4 opened on #21@0.3 and then #21@12.5, both read as 0.46: "a washed-out green haze, no clear face")
const strobeAt = (ref: string, input: OpenerInput) => { const f = clipOf(ref, input)?.features, fps = input.fps ?? 30; return !!f && strobes(f, (atOf(ref) ?? 0) * fps, fps); };

/** The hook shots after the first that could open the reel (lit, in steady light), best first, as places in `refs`. */
function litOpeners(refs: readonly string[], input: OpenerInput, facing: (ref: string) => number = () => 0): number[] {
  const clip = refs.map((r) => clipOf(r, input)), luma = refs.map((r) => openerLuma(r, input));
  // unknown (an untagged clip) counts as someone: only a clip known to show nobody waits
  const people = (i: number) => Number(!!(clip[i]?.someone ?? clip[i]?.people ?? true));
  const cap = (i: number) => Math.min(luma[i]!, 0.6);
  return refs.map((_, i) => i).filter((i) => i > 0 && (luma[i] ?? 0) >= LIT && !strobeAt(refs[i]!, input)
    // an empty view first is refused by the rule `ends`; nobody at all beats only a frame with nothing to see
    && !clip[i]?.view && (people(i) || !people(0) || (luma[0] ?? 1) < BLACK))
    .sort((a, b) => Number(!!clip[a]?.soft) - Number(!!clip[b]?.soft) || people(b) - people(a) || facing(refs[b]!) - facing(refs[a]!) || acts(clip[b]) - acts(clip[a]) || cap(b) - cap(a) || a - b);
}

/** Other hook shots to open on when the mended opener turns out to be people's backs, a face in the picture first. */
export function otherOpeners(plan: ReelPlan, input: OpenerInput): string[] {
  const hook = plan.sections[0], fps = input.fps ?? 30;
  if (!hook?.clips || !IN_TURN.has(hook.move)) return [];
  const face = (ref: string) => Number(overlapping(clipOf(ref, input)!.features!, (atOf(ref) ?? 0) * fps, ((atOf(ref) ?? 0) + OPENING_SEC) * fps).some((w) => (w.face ?? 0) > 0.01));
  return litOpeners(hook.clips, input, face).map((i) => hook.clips![i]!).filter((r) => atOf(r) !== undefined);
}

/** Mends the plan's hook in place; returns what it changed, for the build's notes. */
export function repairHook(plan: ReelPlan, input: HookRepairInput): string[] {
  const hook = plan.sections[0];
  // a hook a fix round kept is replayed from its clips and moments, and was mended when it was built
  if (plan.shotList || plan.keep?.[0] || !hook?.clips || hook.clips.length < 2 || plan.sections.length < 4) return [];
  if (!input.story || input.tone === 'calm' || ASKS_OPENING.test(input.story)) return [];
  const fps = input.fps ?? 30;
  const byN = new Map(input.clips.map((c) => [c.n, c]));
  const num = input.clipNumber;
  const refs = [...hook.clips];
  const notes: string[] = [];
  const recast = !!input.keepMoments && hook.order === 'as-listed';

  // the tease: a hook of one or two scenes (four club shots; three and the dinner before it), in a reel that goes on to
  // three or more
  const scenes = scenesOf(input.clips);
  const sceneOf = (ref: string) => scenes.get(num(ref) ?? -1);
  const mine = refs.map(sceneOf);
  const mineScenes = new Set(mine.filter((s): s is number => s !== undefined));
  // the first shot of each scene stays; the ones after it say the same thing again
  const again = refs.map((_, i) => i).filter((i) => mine.indexOf(mine[i]) < i);
  const rest = plan.sections.slice(1);
  const later = rest.flatMap((s) => s.clips ?? []);
  const laterScenes = new Set(later.map(sceneOf).filter((s): s is number => s !== undefined));
  // a car, a beach and a pool filmed on one day are one scene by the clock and still preview three parts of the reel
  const previews = new Set(refs.map((r) => rest.findIndex((s) => (s.clips ?? []).some((x) => num(x) === num(r)))).filter((k) => k >= 0)).size;
  // an opening somebody meant is not a corner of the trip shown by accident (run 5, 2026-12-22: "4:24 AM, STILL OUT" over
  // four club shots, the reel's whole idea, was given a parked car, a blurred table and a beach in daylight, and given
  // them again when a fix put the club back): one a fix wrote out, one whose line is a clock time (true of these shots
  // only), and one the treatment planned in as few scenes
  const planned = (input.plannedHook ?? []).map(sceneOf);
  const meant = recast || CLOCK.test(hook.text ?? '') || (planned.length > 0 && planned.every((s) => s !== undefined && mineScenes.has(s)));
  if (!meant && refs.length >= TEASE && mine.every((s) => s !== undefined) && mineScenes.size < TEASE && previews < TEASE && laterScenes.size >= TEASE) {
    const beatSec = input.bpm ? 60 / input.bpm : 0.5;
    const shown = plan.sections.flatMap((s) => (s.clips ?? []).map((r) => ({ n: num(r), from: atOf(r) ?? 0, sec: shotSec(s, beatSec) })));
    const usedAt = (n: number) => shown.filter((x) => x.n === n).map((x) => [x.from, x.from + x.sec] as const);
    // a landscape shot of people fills a tall frame with a third of itself: the plan rule `crop` would refuse it
    const cropped = (c: HookClip) => !!plan.ratio && plan.ratio === '9:16' && c.shape === 'landscape' && !!c.people && (c.doing ?? 0) < DOING;
    const hasPeople = (c: HookClip) => Number(!!(c.someone ?? c.people));
    // the section that tells a scene shows it best: the beach day by its cafe section, not by the one drive of that
    // morning in a section of drives
    const told = (n: number, scene: number) => Math.max(0, ...rest.filter((s) => (s.clips ?? []).some((r) => num(r) === n)).map((s) => s.clips!.filter((r) => sceneOf(r) === scene).length));
    // each scene's shot to come: people before places, doing something before standing about
    const shots = new Map<number, { ref: string; seen: boolean }>();
    for (const scene of laterScenes) {
      if (mineScenes.has(scene)) continue;
      const moments = [...new Set(later.filter((r) => sceneOf(r) === scene).map((r) => num(r)!))].flatMap((n) => byN.get(n) ?? [])
        .filter((c) => c.kind !== 'image' && !cropped(c)).sort((a, b) => Number(!!a.soft) - Number(!!b.soft) || hasPeople(b) - hasPeople(a) || acts(b) - acts(a) || told(b.n, scene) - told(a.n, scene))
        .flatMap((c) => { const m = teaseMoment(c, usedAt(c.n), fps); return m ? [{ ref: `#${c.n}@${m.at}`, seen: m.seen }] : []; });
      const best = moments.find((m) => !m.seen) ?? moments[0];
      if (best) shots.set(scene, best);
    }
    // the scenes furthest apart in time first (three drives of one day are three scenes by the clock, and teased neither
    // the beach nor the pool); one whose only good moment plays later anyway waits for those with a moment to spare (run 1
    // teased the toast its ending holds on for four seconds)
    const spread = (seen: boolean) => spreadScenes(input.clips, scenes, mineScenes, new Set([...shots].filter(([, m]) => m.seen === seen).map(([scene]) => scene)));
    const teased = [...spread(false), ...spread(true)].map((scene) => shots.get(scene)!.ref);
    // from the back; a shot the brief needs and no later part shows stays too
    const must = (input.brief?.mustUse ?? []).map((r) => ({ n: num(r), at: atOf(r) }));
    const needed = (ref: string) => {
      const n = num(ref), at = atOf(ref);
      const elsewhere = (when?: number) => later.some((r) => num(r) === n && (when === undefined || atOf(r) === undefined || Math.abs(atOf(r)! - when) <= 2));
      if (input.brief?.useAll && !elsewhere()) return true;
      // the brief's moment, as the rule must-use reads it (within 2 s): the same clip elsewhere is not that shot
      return must.some((m) => m.n === n && (m.at === undefined || at === undefined || Math.abs(m.at - at) <= 2) && !elsewhere(m.at));
    };
    const free = [...again].reverse().filter((i) => !needed(refs[i]!));
    const slots = free.slice(0, teased.length).sort((a, b) => a - b);
    if (mineScenes.size + slots.length >= TEASE) {
      slots.forEach((slot, k) => { refs[slot] = teased[k]!; });
      notes.push(`[hook] the hook showed only ${mineScenes.size === 1 ? 'one part' : 'two parts'} of the trip; ${slots.map((s) => refs[s]).join(', ')} now show${slots.length > 1 ? '' : 's'} what is to come`);
    }
  }

  // the opening frame: a lit hook shot first when the one named is murky
  const luma = openerLuma(refs[0]!, input);
  const murky = luma !== undefined && luma < DIM;
  // a fix round that recast the hook "as-listed" chose its opener (run 4 named #16@33.8 and got #21@12.5 back, twice):
  // only a frame with nothing to see is changed there
  const chosen = recast && luma !== undefined && luma >= BLACK;
  if (!chosen && IN_TURN.has(hook.move) && atOf(refs[0]!) !== undefined && luma !== undefined && (murky || strobeAt(refs[0]!, input))) {
    const lit = litOpeners(refs, input)[0];
    if (lit !== undefined) {
      notes.push(`[hook] the first frame (#${num(refs[0]!)}@${atOf(refs[0]!)}) ${murky ? 'is too dark to read on a phone' : 'is under a strobe and reads as a haze'}, so the hook opens on #${num(refs[lit]!)}${atOf(refs[lit]!) === undefined ? '' : `@${atOf(refs[lit]!)}`}`);
      const [shot] = refs.splice(lit, 1);
      refs.unshift(shot!);
    }
  }
  // RS-1313: a quiet first picture (two friends sitting in a car) gives way to a face shouting or laughing (openers.ts);
  // a line that is a clock time belongs to the shots it was written over, and a fix round has seen its opening
  if (!input.keepMoments && IN_TURN.has(hook.move) && !STILL_TONES.has(input.tone ?? '') && !CLOCK.test(hook.text ?? '')) {
    const must = (input.brief?.mustUse ?? []).map(num);
    const shownLater = (n?: number) => later.some((r) => num(r) === n);
    const loud = strongerOpening({ ...plan, sections: [{ ...hook, clips: refs }, ...rest] }, { clips: input.clips, clipNumber: num, fps }, (r) => (must.includes(num(r)) || !!input.brief?.useAll) && !shownLater(num(r)));
    if (loud) {
      notes.push(`[hook] nobody reacts in the first picture (${refs[0]}), so the hook opens on ${loud.first} (${soundWord(loud.tag)}, a face in the picture); to keep the quiet one first, name it in a fix with order "as-listed"`);
      refs.splice(0, refs.length, ...loud.clips);
    }
  }
  if (!notes.length) return [];
  hook.clips = refs;
  // a clock time was true of the shot it was written for, not of the new ones ("4:24 am" over a car in daylight)
  if (typeof hook.params?.kicker === 'string' && CLOCK.test(hook.params.kicker)) {
    notes.push(`the time tag "${hook.params.kicker}" was left off: it is not when the new hook shots were filmed`);
    hook.params = { ...hook.params, kicker: '' };
  }
  return notes;
}
