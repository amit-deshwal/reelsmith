// RS-1297: a reel does not open on people's backs. The Ghoradeshwar hook after RS-1296 was three walkers from behind in a
// bare wood (hookPicture no, stopScroll 2/5 in both runs). The face readers cannot tell (they find no face in most of
// those clips, push-ups included) and the clips' stored samples miss it (the walkers are gone after 0.8 s of a 5.8 s
// clip), so the local visual model looks at the one frame the plan opens on.
import type { ReelPlan } from '../../../shared/reelsmith/directorPlan';
import type { PlanViolation } from './validatePlan';
import { planEndsViolations } from './endsCheck';
import { otherOpeners, type HookClip } from './hookRepair';
import { atOf } from './planMoments';

export const BACK_PROMPTS = ['a man walking away, seen from behind', 'the back of a hiker with a backpack', 'people walking away from the camera'];
export const FRONT_PROMPTS = ['a person facing the camera', 'a face looking at the camera'];
/** Close enough to the back prompts, and closer to them than to the front ones by this much. Measured with SigLIP 2 on
 *  both test sets: the trail walkers 0.112-0.116 and 0.029-0.034, a Goa balance board from behind up to 0.122 and 0.041.
 *  Under either line sit push-ups in a row (up to 0.111, 0.031), a man walking past side on (0.109, 0.022), a dance floor
 *  (0.108, 0.021). A narrow gap, but the shot checker (RS-1332) is no better at it: 10 right of 14. */
const BACK_MIN = 0.1115;
const BACK_MARGIN = 0.028;

const dot = (a: ArrayLike<number>, b: ArrayLike<number>) => { let s = 0, x = 0, y = 0; for (let i = 0; i < a.length; i++) { s += a[i]! * b[i]!; x += a[i]! ** 2; y += b[i]! ** 2; } return s / (Math.sqrt(x * y) || 1); };

/** The people in this picture have their backs to the camera. */
export function fromBehind(image: ArrayLike<number>, back: ReadonlyArray<ArrayLike<number>>, front: ReadonlyArray<ArrayLike<number>>): boolean {
  const near = (list: ReadonlyArray<ArrayLike<number>>) => Math.max(...list.map((p) => dot(image, p)));
  const b = near(back);
  return b >= BACK_MIN && b - near(front) >= BACK_MARGIN;
}

/** "open with us walking away", "from behind": the user's own call. */
const ASKS_BEHIND = /\b(?:from behind|walk(?:s|ing)? (?:away|off|into)|our backs)\b/i;

/** The clip and second the reel opens on, when the plan pins one ("#14@0.5") and the rule applies to it. */
export function openingMoment(plan: ReelPlan, input: { story?: string; tone?: string; clipNumber: (ref: string) => number | undefined }): { n: number; atSec: number } | undefined {
  if (plan.shotList || plan.sections.length < 2 || input.tone === 'calm' || ASKS_BEHIND.test(input.story ?? '')) return undefined;
  const ref = plan.sections[0]!.clips?.[0];
  const n = ref === undefined ? undefined : input.clipNumber(ref);
  const at = /@(\d+(?:\.\d+)?)/.exec(ref ?? '');
  return n !== undefined && at ? { n, atSec: Number(at[1]) } : undefined;
}

/** The plan rule 'hook-behind', for a first picture that is people's backs, when other clips show people. */
export function behindViolation(n: number, clips: ReadonlyArray<{ n: number; someone?: boolean; soft?: boolean }>): PlanViolation | undefined {
  const others = clips.filter((c) => c.someone && c.n !== n).sort((a, b) => Number(!!a.soft) - Number(!!b.soft)).slice(0, 6).map((c) => `#${c.n}`);
  if (!others.length) return undefined;
  return { rule: 'hook-behind', sections: [0], issue: `the first picture is people seen from behind (#${n})`, fix: `open on faces, or on people doing something (${others.join(', ')} show people), and let this shot come after it` };
}

type OpeningClip = Omit<HookClip, 'seconds'> & { group?: boolean };
/** A build waits for each look: the opener our own repair chose is changed at most this many times. */
const OTHER_LOOKS = 3;

/**
 * The frame the reel opens on, looked at once by the visual model (`look`: people from behind in it?). People's backs are
 * refused once (hook-behind). RS-1307: people in it means it is no empty view either: the shot tags missed the hiker on the
 * Ghoradeshwar trail (forest, no face), so 'ends' refused the same frame as "nobody in it" through four fix rounds while
 * hook-behind called it people from behind. The 'ends' rule is then judged with that clip as someone's.
 * With `repaired` (the build) and an opener that is not the plan's own (`named`, before the repairs), the repair chose
 * those backs: the next lit hook shot opens instead, and the plan is refused only when every one of them is backs too.
 */
export async function lookAtOpening(
  violations: readonly PlanViolation[], plan: ReelPlan,
  input: { story?: string; tone?: string; clipNumber: (ref: string) => number | undefined; clips: readonly OpeningClip[]; refused: readonly string[]; fps?: number; named?: string; repaired?: string[] },
  look: (n: number, atSec: number) => Promise<boolean | undefined>,
): Promise<PlanViolation[]> {
  const opening = openingMoment(plan, input);
  if (!opening) return [...violations];
  const clips = plan.sections[0]!.clips!, first = clips[0]!;
  const ours = !!input.repaired && !plan.keep?.[0] && input.named !== undefined && input.named !== first;
  const endsHook = violations.some((v) => v.rule === 'ends' && v.sections?.includes(0)) && input.clips.find((c) => c.n === opening.n)?.view === true;
  const behind = input.refused.includes('hook-behind') ? undefined : behindViolation(opening.n, input.clips);
  if (!endsHook && !behind && !ours) return [...violations];
  if (!await look(opening.n, opening.atSec)) return [...violations];
  let mended = false;
  for (const ref of ours ? otherOpeners(plan, input).slice(0, OTHER_LOOKS) : []) {
    if (await look(input.clipNumber(ref)!, atOf(ref)!)) continue;
    clips.splice(clips.indexOf(ref), 1);
    clips.unshift(ref);
    input.repaired!.push(`[hook] ${first} shows people from behind, so the hook opens on ${ref}`);
    mended = true;
    break;
  }
  const out = endsHook
    ? [...violations.filter((v) => v.rule !== 'ends'), ...planEndsViolations(plan, { ...input, clips: input.clips.map((c) => (c.n === opening.n ? { ...c, view: false, someone: true } : c)) }).filter((v) => v.rule === 'ends')]
    : [...violations];
  return behind && !mended ? [...out, behind] : out;
}
