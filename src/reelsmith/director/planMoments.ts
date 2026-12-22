// The plan rules about the moments a plan names (validatePlan.ts): dark (nearly black or blown out) and still (a long
// shot where nothing moves). RS-1302: with `input.repaired` (the build) a moment with a better one in the same clip is
// swapped for it and reported, not refused: 20 and 17 of 54 December runs paid a refused build for a fix the rule had
// already named. A moment the swap would repeat (momentTaken) is refused as before.
import type { ReelPlan } from '../../../shared/reelsmith/directorPlan';
import { UNSEEN_EXPOSURE, betterStretch, endsDark, nightClip, stretchOf, strobes } from './pickAudit';
import { LIVELY } from '../../../shared/reelsmith/clipSounds';
import { LONG_SHOT_SEC, LIVELY_MOTION, STILL_MOTION, STILL_TONES, liveliestStart, meanMotion } from './stillShots';
import type { PlanViolation, ValidateInput } from './validatePlan';

const fmt = (s: number) => `${Math.round(s * 10) / 10} s`;

export function momentViolations(input: ValidateInput, times: ReadonlyArray<{ sec: number }>, beatSec: number, timed: boolean, beatsPerShot: (s: ReelPlan['sections'][number]) => number | undefined): PlanViolation[] {
  const { plan, clips, clipNumber } = input;
  const out: PlanViolation[] = [];
  // dark: a moment the plan names that is nearly black or blown out
  // (a fix round: only in the sections it wrote anew. 2026-12-22: a fix put #21@28, exposure 0.10, into the reel)
  const written = (k: number) => !input.keepMoments || (!!input.repaired && !!plan.keep && !plan.keep[k]);
  if (!plan.shotList) {
    const fps = input.fps ?? 30;
    const bad: string[] = [];
    const ks: number[] = [];
    const lastK = plan.sections.length - 1;
    let ends = '';
    plan.sections.forEach((s, k) => {
      if (!written(k)) return;
      const shotSec = Math.max(0.5, Math.min(times[k]!.sec, (beatsPerShot(s) ?? Infinity) * beatSec));
      (s.clips ?? []).forEach((ref, i) => {
        const at = atOf(ref);
        const features = clips.find((c) => c.n === clipNumber(ref))?.features;
        // no @: the build picks the clip's best moment itself
        if (at === undefined || !features?.windows.length) return;
        const frames = Math.round(shotSec * fps);
        const stretch = stretchOf(features, Math.round(at * fps), frames);
        if (!stretch) return;
        // the reel's last shot is judged to its last frame, not by its average
        const isEnd = k === lastK && i === s.clips!.length - 1;
        const fades = isEnd && stretch.exposure >= UNSEEN_EXPOSURE && endsDark(features, Math.round(at * fps), frames, fps);
        if (stretch.exposure >= UNSEEN_EXPOSURE && !fades) return;
        const moment = (inFrame: number) => `${ref.split('@')[0]!}@${Math.round((inFrame / fps) * 10) / 10}`;
        const closes = (inFrame: number) => !isEnd || !endsDark(features, inFrame, frames, fps);
        const than = fades ? 0 : 0.6 * stretch.sharpness + 0.4 * stretch.exposure;
        const alt = betterStretch(features, frames, than, closes);
        // RS-1270: a clip that is dark from end to end is night footage (a club, a street at 3 am), not a mistake: the rule
        // refused the Goa club shots and cost a build each time. Only a dark moment of a clip that also has a lit one counts.
        if (!alt && nightClip(features)) return;
        const lit = alt ? moment(alt.inFrame) : '';
        if (alt && input.repaired && !momentTaken(plan, lit, ref)) {
          s.clips![i] = lit;
          input.repaired.push(`[dark] section ${k}: ${ref} is ${fades ? 'nearly black by its end, the last picture of the reel' : 'nearly black'}, cast ${lit} (lit) instead; only a fix in the user's own words (userRequest) keeps a black shot`);
          return;
        }
        bad.push(`${ref} (section ${k}, exposure ${stretch.exposure.toFixed(2)}${fades ? ', nearly black by its end' : ''})${alt ? `: ${lit} is lit` : ''}`);
        if (isEnd && !alt) ends = endingShots(input, frames, fps);
        if (!ks.includes(k)) ks.push(k);
      });
    });
    if (bad.length) out.push({ rule: 'dark', sections: ks, issue: `nearly black or blown-out moments: ${bad.slice(0, 4).join('; ')}`, fix: `${ends ? `end on people in steady light (${ends}); elsewhere ` : ''}cast the lit moment named, or another clip; when the dark is the point (a night shot that reads on the sheet), build again as is` });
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
        // people laughing where they stand is what this shot is for: the build threw out the very reaction the treatment's
        // finding had named, #18@51.2, for a second swim (run 5, 2026-12-22)
        const sounds = clip.features?.sounds;
        if (s.naturalSound && at !== undefined && Array.isArray(sounds) && sounds.some((m) => LIVELY.has(m.tag) && Math.min(m.to, at + len) - Math.max(m.from, at) >= 0.3)) return;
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

/** Up to four moments of people, lit from end to end and in steady light, that the plan does not show: something to end on. */
function endingShots(input: ValidateInput, frames: number, fps: number): string {
  return input.clips.filter((c) => c.someone && c.kind !== 'image' && c.features?.windows.length).flatMap((c) => {
    const shown = input.plan.sections.flatMap((s) => (s.clips ?? []).filter((r) => input.clipNumber(r) === c.n).map((r) => atOf(r) ?? -99));
    const best = betterStretch(c.features!, frames, 0.3, (x) => !endsDark(c.features!, x, frames, fps) && !strobes(c.features!, x, fps) && shown.every((t) => Math.abs(t - x / fps) >= 1));
    return best ? [{ ref: `#${c.n}@${Math.round((best.inFrame / fps) * 10) / 10}`, doing: c.doing ?? 0, q: best.quality }] : [];
  }).sort((a, b) => b.doing - a.doing || b.q - a.q).slice(0, 4).map((x) => x.ref).join(', ');
}

/** RS-1302: a repair would cast the same shot twice (that clip within 1 s of the moment, anywhere in the plan but the shot it stands in for, `instead`) */
function momentTaken(plan: ReelPlan, moment: string, instead?: string): boolean {
  const name = moment.split('@')[0]!;
  const at = atOf(moment) ?? 0;
  return plan.sections.some((s) => (s.clips ?? []).some((ref) => ref !== instead && ref.split('@')[0] === name && Math.abs((atOf(ref) ?? -99) - at) < 1));
}

export function atOf(ref: string): number | undefined {
  const m = /@([\d.]+)$/.exec(ref.trim());
  return m ? Number(m[1]) : undefined;
}
