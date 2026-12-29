// RS-1296: who the reel opens and ends on. The Ghoradeshwar trek (2026-12-08/09, every run) opened on a hazy valley and
// ended on the same views with the cave group photos and the push-ups in the middle: "an establishing view, nothing
// moves" (hookPicture no, payoff no, stopScroll 2/5). How washed out a view looks does not separate (its luma spread
// reads like good Goa clips); that nobody is in it does, from the shot tags: on the two test sets the rule below marks
// seven clips as empty views, all of them right. Also the RS-1271 (5) rule for a story that names a group.
import type { ReelPlan } from '../../../shared/reelsmith/directorPlan';
import type { PlanViolation } from './validatePlan';
import type { ShotLogClip } from './shotLog';
import { DOING, doingScore } from './posedHook';

/** RS-1271 (5): a story that names a group of people ("the boys", "my gang", "with friends"). */
export const NAMES_A_GROUP = /\b(boys|guys|gang|squad|crew|friends|girls|bros|homies|buddies|family|team|cousins)\b/i;

const VIEW_TAGS = ['scenery', 'water', 'sunrise', 'forest'] as const;
const SOMEONE_TAGS = ['people', 'portrait', 'action', 'laughing', 'shouting', 'falling', 'dancing', 'celebrating', 'posing', 'workout'] as const;
const SOMEONE = 0.18;
const VIEW = 0.6;

type Tagged = Pick<ShotLogClip, 'tags' | 'features' | 'who'>;
const score = (c: Tagged, tags: readonly string[]) => tags.reduce((n, t) => n + ((c.tags?.scores as Record<string, number> | undefined)?.[t] ?? 0), 0);

/** Someone to look at: the shot tags say people, or they are doing something. */
export const showsSomeone = (c: Tagged) => SOMEONE_TAGS.some((t) => score(c, [t]) >= SOMEONE);
/** A view with nobody in it (by its tags; an untagged clip is never called one). */
export const isEmptyView = (c: Tagged) => score(c, VIEW_TAGS) >= VIEW && !showsSomeone(c) && !c.who && !(c.features?.windows ?? []).some((w) => (w.face ?? 0) > 0.01);

export interface EndsInput {
  /** clip numbers of the first part, in order, and of the last */
  hook: readonly number[];
  ending: readonly number[];
  clips: ReadonlyArray<{ n: number; kind?: 'video' | 'image'; view?: boolean; someone?: boolean; soft?: boolean; doing?: number }>;
  story?: string;
  tone?: string;
  /** clips that open on people's backs, and the openers stage 1 looked at (openingChoices.ts) */
  backs?: readonly number[];
  openers?: string;
}

const VIEW_WORD = '(?:sunrise|sunset|views?|sky|scenery|landscape|sea|beach|ocean|lake|valley|mountains?|waterfall|clouds|nature)';
/** What starts or ends in "the trek starts at the beach": the day, not the reel. */
const NOT_THE_DAY = String.raw`(?<!\b(?:trip|trek|hike|climb|walk|ride|road|trail|day|night|journey|holiday|vacation|drive|morning|evening|party|weekend|we|it all)\s)`;
const PART_OF_REEL = '(?:shot|frame|clip|picture|scene|thing)';
/** Asked of the reel, with a view named soon after (hookRepair.ts and posedHook.ts read their openings the same way): the
 *  bare words turned the rule off for "our first trip to the beach", "the last day at the lake" and "close to the sea". */
const asks = (verbs: string, order: string, nouns: string) => new RegExp(String.raw`(?:${NOT_THE_DAY}\b(?:${verbs})\s+(?:(?:it|this|the (?:reel|video|edit|cut))\s+)?(?:on|with|in|from|at the)\b|\b${order}(?=,? (?:(?:the|a|an|our|my) |${PART_OF_REEL}\b))|\b(?:${nouns})(?: ${PART_OF_REEL})?\s*(?::|=|(?:is|should be|must be|shows?|on|of|with)\b))[^.!?\n]{0,40}\b${VIEW_WORD}\b`, 'i');
/** "open on the sunrise", "end with the view": the user's own call. */
const ASKS_OPEN = asks('open|opens|opening|start|starts|starting|begin|begins|beginning', 'first', 'hook|opening|opener');
const ASKS_END = asks('end|ends|ending|finish|finishes|finishing|close|closes|closing', '(?<!\\bat )last', 'ending|closer|finale');

/** Fewer clips of people than this and the footage is about the place. */
const ENOUGH_PEOPLE = 2;

/** The reel's first picture, or everything in its last part, is an empty view while clips with people in them exist. */
export function emptyEnds(r: EndsInput): { ends: Array<'hook' | 'ending'>; issue: string; fix: string } | undefined {
  // a calm reel may open and close on the place
  if (r.tone === 'calm') return undefined;
  const by = new Map(r.clips.map((c) => [c.n, c]));
  // sharp moving clips first: a hook wants them (RS-1307: a clip blown up past 2x to fill the frame last)
  const people = [...r.clips].filter((c) => c.someone).sort((a, b) => Number(!!a.soft) - Number(!!b.soft) || Number(a.kind === 'image') - Number(b.kind === 'image') || a.n - b.n).map((c) => c.n);
  if (people.length < ENOUGH_PEOPLE) return undefined;
  const view = (n: number | undefined) => n !== undefined && by.get(n)?.view === true;
  const story = r.story ?? '';
  const open = view(r.hook[0]) && !ASKS_OPEN.test(story);
  const close = r.ending.length > 0 && r.ending.every(view) && !ASKS_END.test(story);
  if (!open && !close) return undefined;
  // the hook-posed rule refuses a photo of people first when a clip shows them doing something: naming the photos here
  // sent two runs of 2026-12-16 from this refusal straight into that one
  const moving = r.clips.some((c) => (c.doing ?? 0) >= DOING && !c.soft && !r.backs?.includes(c.n)) ? people.filter((n) => by.get(n)?.kind !== 'image') : [];
  const name = (ns: readonly number[]) => [...new Set(ns)].slice(0, 6).map((n) => `#${n}`).join(', ');
  return {
    ends: [...(open ? ['hook' as const] : []), ...(close ? ['ending' as const] : [])],
    issue: [open ? `the first picture is a view with nobody in it (#${r.hook[0]})` : '', close ? `the reel ends on views with nobody in them (${name(r.ending)})` : ''].filter(Boolean).join(', and '),
    fix: [
      open ? (r.openers ? `open on people (${r.openers}) and let the view come after it` : `open on people doing something or reacting (${name(moving.length ? moving : people)} show people) and let the view come after it`) : '',
      close ? `end on the people together (${name(people)}); the view can lead into it` : '',
    ].filter(Boolean).join('; '),
  };
}

type PlanEndsInput = { story?: string; tone?: string; backs?: readonly number[]; openers?: string; clipNumber: (ref: string) => number | undefined; clips: ReadonlyArray<{ n: number; kind?: 'video' | 'image'; group?: boolean; view?: boolean; someone?: boolean; soft?: boolean; doing?: number }> };

/** The plan rules 'group' and 'ends' (one of them: a group shot at an end answers both). */
export function planEndsViolations(plan: ReelPlan, input: PlanEndsInput): PlanViolation[] {
  if (plan.shotList || plan.sections.length < 2) return [];
  const last = plan.sections.length - 1;
  const cast = (k: number) => (plan.sections[k]!.clips ?? []).map((r) => input.clipNumber(r)).filter((n): n is number => n !== undefined);
  if (input.story && NAMES_A_GROUP.test(input.story)) {
    const groups = input.clips.filter((c) => c.group).map((c) => c.n);
    if (groups.length && ![...cast(0), ...cast(last)].some((n) => groups.includes(n))) {
      return [{ rule: 'group', sections: [0, last], issue: `the story names "${NAMES_A_GROUP.exec(input.story)![1]}" and neither the hook nor the ending shows them together`, fix: `cast a group shot in the hook or the ending (the log tags these as a group: ${groups.slice(0, 6).map((n) => `#${n}`).join(', ')}); a reel about people ends on their faces` }];
    }
  }
  const e = emptyEnds({ hook: cast(0), ending: cast(last), clips: input.clips, ...(input.backs ? { backs: input.backs } : {}), ...(input.openers ? { openers: input.openers } : {}), ...(input.story ? { story: input.story } : {}), ...(input.tone ? { tone: input.tone } : {}) });
  return e ? [{ rule: 'ends', sections: e.ends.map((x) => (x === 'hook' ? 0 : last)), issue: e.issue, fix: e.fix }] : [];
}

interface EndsPart { clips?: string[] }

/** Mean luma an ending below this reads as a black screen on a phone, and a clip of people above BRIGHT is there to use. */
const DIM = 0.3, BRIGHT = 0.42;

/** The mean luma of a clip at a second of it (its whole mean without one), or undefined when its colours were not read. */
export function lumaAt(c: Pick<ShotLogClip, 'features'>, sec: number | undefined, fps: number): number | undefined {
  const ws = (c.features?.windows ?? []).filter((w) => w.color);
  if (!ws.length) return undefined;
  const at = sec === undefined ? [] : ws.filter((w) => w.endFrame > sec * fps && w.startFrame < (sec + 2) * fps);
  const use = at.length ? at : ws;
  return use.reduce((n, w) => n + w.color!.luma, 0) / use.length;
}

/**
 * RS-1316: a reel that ends in the dark. Five Goa runs: the three that closed on a dim club selfie (mean luma 0.22 to
 * 0.26) all failed "payoff", the two on a daylight group shot (0.65) passed. Said on the treatment only, so it costs no
 * refused plan. A story about the night keeps it: the same club selfie did pay off "we must see the club" (share 0.89).
 */
export function darkEnding(refs: readonly string[], story: string, clips: readonly ShotLogClip[], clipOf: (ref: string) => { n: number; at?: number } | undefined, fps: number): { issue: string; fix: string } | undefined {
  if (!refs.length || /\b(nights?|nightlife|clubs?|clubbing|dark|party|parties|partying|concert|gig)\b/i.test(story)) return undefined;
  const lumas = refs.map((r) => { const m = clipOf(r); const c = m && clips.find((x) => x.n === m.n); return c && lumaAt(c, m!.at, fps); });
  if (!lumas.every((l) => l !== undefined && l < DIM)) return undefined;
  const bright = clips.filter((c) => showsSomeone(c) && (lumaAt(c, undefined, fps) ?? 0) >= BRIGHT);
  if (!bright.length) return undefined;
  return { issue: `the reel ends in the dark (${refs.join(', ')}): the last picture is a dim screen, and nothing pays off on it`, fix: `keep the night for the peak and end on people you can see (${bright.slice(0, 6).map((c) => `#${c.n}`).join(', ')}), on the moment that answers the hook` };
}

/** The same two checks on the treatment, before the plan is written. */
export function treatmentEnds(t: { story: string; tone: string; parts: readonly EndsPart[] }, clips: readonly ShotLogClip[], clipNumber: (ref: string) => number | undefined, seen: { backs?: readonly number[]; openers?: string } = {}): { issue: string; fix: string } | undefined {
  const cast = (p: EndsPart | undefined) => (p?.clips ?? []).map(clipNumber).filter((n): n is number => n !== undefined);
  const hook = cast(t.parts[0]), ending = cast(t.parts.at(-1));
  if (NAMES_A_GROUP.test(t.story) && clips.some((c) => c.tags)) {
    const groups = clips.filter((c) => c.tags && ((c.tags.scores.people ?? 0) >= SOMEONE || (c.tags.scores.celebrating ?? 0) >= SOMEONE)).map((c) => c.n);
    if (groups.length && ![...hook, ...ending].some((n) => groups.includes(n))) {
      return { issue: `the story names "${NAMES_A_GROUP.exec(t.story)![1]}" and neither the hook nor the ending shows them together`, fix: `put a group shot in the hook or the ending (${groups.slice(0, 6).map((n) => `#${n}`).join(', ')} show a group); a squad intro (freeze-intro, one per person) or ending on their faces makes it theirs` };
    }
  }
  const e = emptyEnds({ hook, ending, ...seen, story: t.story, tone: t.tone, clips: clips.map((c) => ({ n: c.n, kind: c.kind, view: isEmptyView(c), someone: showsSomeone(c), doing: doingScore(c), ...(c.enlarged ? { soft: true } : {}) })) });
  return e && { issue: e.issue, fix: e.fix };
}
