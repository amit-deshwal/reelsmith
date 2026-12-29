// RS-1298: a reel does not open on a posed photo when a clip shows people doing something. After RS-1297 both
// Ghoradeshwar runs opened on the cave group photo (hookPicture no, stopScroll 3/5 and 2/5) with the push-ups left for
// later. A photo of people as the first picture is refused once (and the treatment check says so first).
// Only photos: a still can be nothing but a pose, while the 'posing' tag also marks Goa clips where people move. The
// tags cannot say it for photos either (a group photo reads 'workout' 0.70), so only videos count as doing something:
// on the two test sets that is the push-ups (0.95) and the trail walk (0.36), and five of the 26 Goa clips.
import type { ReelPlan } from '../../../shared/reelsmith/directorPlan';
import type { PlanViolation } from './validatePlan';
import type { ShotLogClip } from './shotLog';
import { liveliestStart } from './stillShots';

const DOING_TAGS = ['action', 'laughing', 'shouting', 'falling', 'dancing', 'celebrating', 'workout'] as const;
export const DOING = 0.35;
/** A hook's first shot runs about this long (s). */
const SHOT_SEC = 1.5;

/** How much of a video clip is people doing something, by its shot tags (0 for photos and untagged clips). */
export function doingScore(c: Pick<ShotLogClip, 'kind' | 'tags'>): number {
  if (c.kind !== 'video' || !c.tags) return 0;
  return DOING_TAGS.reduce((n, t) => n + (c.tags!.scores[t] ?? 0), 0);
}

/** "start with the group photo", "open on our selfie": the user's own call ("our first trip, photos and clips" is not). */
const ASKS_PHOTO = /\b(?:open|opens|opening|start|starts|starting|begin|begins|first(?=,? (?:the|a|an|our|my|shot|frame|picture|thing)\b)|hook)\b[^.!?\n]{0,40}\b(?:photos?|pics?|pictures?|selfies?|group shot)\b/i;

export interface PosedClip { n: number; kind?: 'video' | 'image'; someone?: boolean; doing?: number; seconds: number; features?: ShotLogClip['features']; /** RS-1307: blown up past 2x to fill the frame */ soft?: boolean }

export function posedHook(first: number | undefined, clips: readonly PosedClip[], o: { story?: string; tone?: string; backs?: readonly number[] } = {}): { issue: string; fix: string } | undefined {
  if (first === undefined || o.tone === 'calm' || ASKS_PHOTO.test(o.story ?? '')) return undefined;
  const c = clips.find((x) => x.n === first);
  if (c?.kind !== 'image' || !c.someone) return undefined;
  // a clip whose lively moment is people's backs is no better opener: hook-behind refuses it, and sent four trek runs of
  // four round in a circle (this rule named #14@0.25, that one the photos; agent eval, 2026-12-29)
  const doing = clips.filter((x) => (x.doing ?? 0) >= DOING && !o.backs?.includes(x.n)).sort((a, b) => Number(!!a.soft) - Number(!!b.soft) || b.doing! - a.doing!).slice(0, 4);
  // RS-1316: nor when all of it is too small to fill the frame: the push-ups (1024x576) as rows and the far hikers opened
  // four trek runs, stopScroll 2/5 each time, and the judge preferred the group photos every time
  if (!doing.some((x) => !x.soft)) return undefined;
  const refs = doing.map((x) => {
    const best = liveliestStart(x.features?.motionCurve, x.seconds, Math.min(SHOT_SEC, x.seconds));
    const ref = best ? `#${x.n}@${best.at}` : `#${x.n}`;
    // RS-1307: a small clip cropped to fill turns blocky (the Ghoradeshwar push-ups, 1024x576: 3.3x); rows keep it sharp
    return x.soft ? `${ref} (small: as a split with layout rows, not cropped to fill)` : ref;
  });
  return {
    issue: `the first picture is a posed photo (#${first}): nothing moves, so nothing stops the scroll`,
    fix: `open on people doing something (${refs.join(', ')}) and let the photo land after it, or keep it for the ending`,
  };
}

/** The plan rule 'hook-posed'. */
export function posedViolations(plan: ReelPlan, input: { story?: string; tone?: string; backs?: readonly number[]; clipNumber: (ref: string) => number | undefined; clips: readonly PosedClip[] }): PlanViolation[] {
  const ref = plan.sections[0]?.clips?.[0];
  if (plan.shotList || plan.sections.length < 2 || ref === undefined) return [];
  const f = posedHook(input.clipNumber(ref), input.clips, input);
  return f ? [{ rule: 'hook-posed', sections: [0], ...f }] : [];
}
