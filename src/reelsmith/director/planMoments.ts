// The plan rules about the moments a plan names (validatePlan.ts): dark (nearly black or blown out) and still (a long
// shot where nothing moves). RS-1302: with `input.repaired` (the build) a moment with a better one in the same clip is
// swapped for it and reported, not refused: 20 and 17 of 54 December runs paid a refused build for a fix the rule had
// already named. A moment the swap would repeat (momentTaken) is refused as before.
import type { ReelPlan } from '../../../shared/reelsmith/directorPlan';
import { UNSEEN_EXPOSURE, betterStretch, nightClip, stretchOf } from './pickAudit';
import { LONG_SHOT_SEC, LIVELY_MOTION, STILL_MOTION, STILL_TONES, liveliestStart, meanMotion } from './stillShots';
import type { PlanViolation, ValidateInput } from './validatePlan';

const fmt = (s: number) => `${Math.round(s * 10) / 10} s`;

export function momentViolations(input: ValidateInput, times: ReadonlyArray<{ sec: number }>, beatSec: number, timed: boolean, beatsPerShot: (s: ReelPlan['sections'][number]) => number | undefined): PlanViolation[] {
  const { plan, clips, clipNumber } = input;
  const out: PlanViolation[] = [];
  // dark: a moment the plan names that is nearly black or blown out
  if (!plan.shotList && !input.keepMoments) {
    const fps = input.fps ?? 30;
    const bad: string[] = [];
    const ks: number[] = [];
    plan.sections.forEach((s, k) => {
      const shotSec = Math.max(0.5, Math.min(times[k]!.sec, (beatsPerShot(s) ?? Infinity) * beatSec));
      (s.clips ?? []).forEach((ref, i) => {
        const at = atOf(ref);
        const features = clips.find((c) => c.n === clipNumber(ref))?.features;
        // no @: the build picks the clip's best moment itself
        if (at === undefined || !features?.windows.length) return;
        const frames = Math.round(shotSec * fps);
        const stretch = stretchOf(features, Math.round(at * fps), frames);
        if (!stretch || stretch.exposure >= UNSEEN_EXPOSURE) return;
        const alt = betterStretch(features, frames, 0.6 * stretch.sharpness + 0.4 * stretch.exposure);
        // RS-1270: a clip that is dark from end to end is night footage (a club, a street at 3 am), not a mistake: the rule
        // refused the Goa club shots and cost a build each time. Only a dark moment of a clip that also has a lit one counts.
        if (!alt && nightClip(features)) return;
        const name = ref.split('@')[0]!;
        const lit = alt ? `${name}@${Math.round((alt.inFrame / fps) * 10) / 10}` : '';
        if (alt && input.repaired && !momentTaken(plan, lit)) {
          s.clips![i] = lit;
          input.repaired.push(`[dark] section ${k}: ${ref} is ${stretch.exposure < 0.5 ? 'nearly black' : 'blown out'}, cast ${lit} (lit) instead; when the dark was the point, name the moment again in a fix`);
          return;
        }
        bad.push(`${ref} (section ${k}, exposure ${stretch.exposure.toFixed(2)})${alt ? `: ${lit} is lit` : ''}`);
        if (!ks.includes(k)) ks.push(k);
      });
    });
    if (bad.length) out.push({ rule: 'dark', sections: ks, issue: `nearly black or blown-out moments: ${bad.slice(0, 4).join('; ')}`, fix: 'cast the lit moment named, or another clip; when the dark is the point (a night shot that reads on the sheet), build again as is' });
  }
  // still: a long shot of a moment where nothing moves reads as a frozen frame (RS-1271: a 3.8 s hold on a seated crowd)
  if (!plan.shotList && !input.keepMoments && !STILL_TONES.has(plan.tone ?? '')) {
    const bad: string[] = [];
    const ks: number[] = [];
    plan.sections.forEach((s, k) => {
      if (s.move !== 'hold' && s.move !== 'cut') return;
      const every = beatsPerShot(s);
      const shotSec = s.move === 'hold' ? times[k]!.sec : Math.min(times[k]!.sec, (every ?? Infinity) * beatSec);
      if (shotSec < LONG_SHOT_SEC - 0.01 || (s.move === 'cut' && timed && shotSec / beatSec < 4 - 1e-6)) return;
      (s.clips ?? []).forEach((ref, i) => {
        const clip = clips.find((c) => c.n === clipNumber(ref));
        const curve = clip?.features?.motionCurve;
        if (!clip || !curve) return;
        const len = Math.min(shotSec, clip.seconds);
        const at = atOf(ref);
        const best = liveliestStart(curve, clip.seconds, len);
        // no @: the build takes the clip's liveliest stretch for a long shot; only a clip still from end to end is a freeze
        const here = at === undefined ? best?.motion : meanMotion(curve, Math.min(at, Math.max(0, clip.seconds - len)), len);
        if (here === undefined || here >= STILL_MOTION) return;
        const name = ref.split('@')[0]!;
        const moves = at !== undefined && best && best.motion >= LIVELY_MOTION && Math.abs(best.at - at) >= 0.5;
        if (moves && input.repaired && !momentTaken(plan, `${name}@${best!.at}`)) {
          s.clips![i] = `${name}@${best!.at}`;
          input.repaired.push(`[still] section ${k}: nothing moves at ${ref} for ${fmt(shotSec)}, started at ${name}@${best!.at} where it moves; when the stillness was the point, name the moment again in a fix`);
          return;
        }
        const alt = moves ? `: ${name}@${best!.at} moves (${best!.motion.toFixed(2)})` : at === undefined || !best || best.motion < STILL_MOTION ? ': the clip is still from end to end' : '';
        bad.push(`${ref} (section ${k}, ${fmt(shotSec)}, movement ${here.toFixed(2)})${alt}`);
        if (!ks.includes(k)) ks.push(k);
      });
    });
    if (bad.length) out.push({ rule: 'still', sections: ks, issue: `long shots of moments where nothing moves read as a frozen frame: ${bad.slice(0, 4).join('; ')}`, fix: 'start at the moving moment named, cast a clip that moves there, or keep that shot under 2 beats; when the stillness is the point (a view, a quiet face), build again as is' });
  }
  return out;
}

/** RS-1302: a repair would cast the same shot twice (that clip within 1 s of the moment, anywhere in the plan) */
function momentTaken(plan: ReelPlan, moment: string): boolean {
  const name = moment.split('@')[0]!;
  const at = atOf(moment) ?? 0;
  return plan.sections.some((s) => (s.clips ?? []).some((ref) => ref.split('@')[0] === name && Math.abs((atOf(ref) ?? -99) - at) < 1));
}

export function atOf(ref: string): number | undefined {
  const m = /@([\d.]+)$/.exec(ref.trim());
  return m ? Number(m[1]) : undefined;
}
