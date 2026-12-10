// RS-1297: a reel does not open on people's backs. The Ghoradeshwar hook after RS-1296 was three walkers from behind in a
// bare wood (hookPicture no, stopScroll 2/5 in both runs). The face readers cannot tell (they find no face in most of
// those clips, push-ups included) and the clips' stored samples miss it (the walkers are gone after 0.8 s of a 5.8 s
// clip), so the local visual model looks at the one frame the plan opens on.
import type { ReelPlan } from '../../../shared/reelsmith/directorPlan';
import type { PlanViolation } from './validatePlan';

// Chinese, like the shot tags' prompts (the model's text tower is Chinese-RoBERTa)
export const BACK_PROMPTS = ['人的背影', '几个人背对镜头走路', '背着背包的人的背影'];
export const FRONT_PROMPTS = ['人的正面', '几个人面对镜头', '看着镜头的人脸'];
/** Close enough to the back prompts, and closer to them than to the front ones by this much. Measured every half second
 *  on both test sets: the trail walkers 0.47 and 0.077-0.093, a Goa balance board from behind 0.40-0.435 and up to 0.052.
 *  Under either line sit a man facing the camera in front of a wide view (0.396, 0.036), a tiny far walker (0.389,
 *  0.041), a dance floor and a driver (up to 0.421, 0.032). */
const BACK_MIN = 0.4;
const BACK_MARGIN = 0.035;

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
export function behindViolation(n: number, clips: ReadonlyArray<{ n: number; someone?: boolean }>): PlanViolation | undefined {
  const others = clips.filter((c) => c.someone && c.n !== n).slice(0, 6).map((c) => `#${c.n}`);
  if (!others.length) return undefined;
  return { rule: 'hook-behind', sections: [0], issue: `the first picture is people seen from behind (#${n})`, fix: `open on faces, or on people doing something (${others.join(', ')} show people), and let this shot come after it` };
}
