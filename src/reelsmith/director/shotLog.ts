// Director stage 1 (RS-1214): what the footage holds, in words the agent plans from. The build already measures every
// 2 s window of every clip (sharpness, exposure, motion, subject, faces, speech) and tags what each clip shows; the
// agent used to see only four frames at fixed points and guessed its "#n@seconds". Now each clip gets one log line
// (its best moments, where it moves, talks or goes soft) and the contact sheet cells are taken at those best moments.
import { focusOf, isSoft, type ClipFeatures, type WindowFeatures } from '../assembler/scoring';
import type { ClipShotTags, ShotTag } from '../shotTags';
import { SHOT_TAG_INFO } from '../shotTags';
import { sidewaysShare } from '../assembler/uprightStretch';
import { photoNoteText, type PhotoNote } from './photoNotes';
import { nightClip, stretchOf, UNSEEN_EXPOSURE } from './pickAudit';
import { panSpeed, SLOW_PAN, stillThroughout } from './stillShots';
import { soundLogText } from '../../../shared/reelsmith/clipSounds';
import { flawsLogText } from '../../../shared/reelsmith/footageFlaws';

export interface ShotLogClip {
  /** number in the director's list (#n) */
  n: number;
  kind: 'video' | 'image';
  seconds: number;
  shape?: 'portrait' | 'landscape' | 'square';
  features?: ClipFeatures | null;
  tags?: ClipShotTags;
  /** RS-1240: when it was filmed, on the local clock ("4:12 am", "day 2 · 6:05 am" over several days) */
  filmedAt?: string;
  /** RS-1316: how far it is enlarged to fill a 9:16 frame, when that is 2x or more */
  enlarged?: number;
  /** RS-1282: who is in it ("with Rohan (close), P2 (small)") */
  who?: string;
  /** RS-1319: the seconds filmed with the phone turned (everybody lies on their side) */
  sideways?: Array<[number, number]>;
  /** a photo that is dark, soft or nearly the same as another (photoNotes.ts) */
  photo?: PhotoNote;
}

/**
 * RS-1240: the local clock time each clip was filmed (from its own metadata), for time labels that are true ("4:12 am"
 * over the night start, as Kino's run guessed at). Days are counted from the first clip's day when the clips span more
 * than one; clips without a time stay unlabelled. Fewer than two timed clips say nothing worth a label.
 */
export function filmedLabels(times: ReadonlyArray<number | undefined>, tzOffsetMin: number): Array<string | undefined> {
  const valid = times.filter((t): t is number => typeof t === 'number' && Number.isFinite(t) && t > 946_684_800_000).sort((a, b) => a - b);
  // the shoot is the largest run of clips with no gap over 36 h: an edited copy (a 360 camera's export, a re-saved clip)
  // carries the day it was saved, two days after the trek on the AMK clips (2026-10-12 for a 2026-10-10 climb)
  const runs: number[][] = [];
  for (const t of valid) { const run = runs.at(-1); if (run && t - run.at(-1)! <= 36 * 3_600_000) run.push(t); else runs.push([t]); }
  const known = runs.reduce<number[]>((best, r) => (r.length > best.length ? r : best), []);
  if (known.length < 2) return times.map(() => undefined);
  const dayOf = (t: number) => Math.floor((t + tzOffsetMin * 60_000) / 86_400_000);
  const first = Math.min(...known.map(dayOf));
  const days = new Set(known.map(dayOf)).size;
  return times.map((t) => {
    if (typeof t !== 'number' || !known.includes(t)) return undefined;
    const d = new Date(t + tzOffsetMin * 60_000);
    const h = d.getUTCHours(), m = d.getUTCMinutes();
    const clock = `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`;
    return days > 1 ? `day ${dayOf(t) - first + 1} · ${clock}` : clock;
  });
}

/** Project-wide thresholds, so "moving" and "soft" mean the same across clips shot on different phones. */
interface Scale { motionHi: number; motionLo: number; sharpLo: number; stillOk: boolean }

const quantile = (xs: number[], q: number) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.floor(q * (s.length - 1))))]!;
};

function scaleOf(clips: readonly ShotLogClip[]): Scale {
  const ws = clips.flatMap((c) => (c.kind === 'video' ? c.features?.windows ?? [] : []));
  const motion = ws.map((w) => w.motion);
  const lo = quantile(motion, 0.25), med = quantile(motion, 0.5);
  // the top third and half again above the median, so ordinary handheld wobble is not "moving"; when most clips move
  // alike (nothing is above that) the median itself counts, as long as it is clearly above the quiet quarter
  let hi = Math.max(quantile(motion, 0.66), med * 1.5, 1e-3);
  if (!motion.some((m) => m >= hi) && med >= lo * 3 && med > 1e-3) hi = med;
  return {
    motionHi: hi, motionLo: lo,
    stillOk: lo < med * 0.8 || lo < 1e-3, sharpLo: quantile(ws.map(focusOf), 0.5) * 0.5,
  };
}

/** Out of focus: by the measure that sees blur, else against the project's own clips (the 64 px sharpness). */
const softIn = (w: WindowFeatures, s: Scale) => (w.focus !== undefined ? isSoft(w) : w.sharpness < s.sharpLo);

/** What makes a moment worth casting: sharp, well exposed, a subject in it, and some life (motion or a face). */
function momentScore(w: WindowFeatures, s: Scale): number {
  const sharp = softIn(w, s) ? 0 : 1;
  const life = Math.min(1, w.motion / Math.max(1e-6, s.motionHi));
  const subject = Math.min(1, Math.max(w.subject, w.face ?? 0) * 3);
  // RS-1270: a nearly black or blown-out moment is never a best moment: the plan check refuses it (validatePlan's dark
  // rule), and the log named #30@16.9 (exposure 0.14) as that clip's best while a lit moment was in the same clip
  const unseen = w.exposure < UNSEEN_EXPOSURE ? 0.5 : 0;
  return 0.35 * sharp + 0.2 * w.exposure + 0.25 * life + 0.2 * subject - unseen;
}

const r1 = (x: number) => Math.round(x * 10) / 10;
const mid = (w: WindowFeatures, fps: number) => (w.startFrame + w.endFrame) / 2 / fps;

/** Runs of windows meeting a test, as "a-b s" spans (merged when they touch). */
function spans(ws: readonly WindowFeatures[], fps: number, test: (w: WindowFeatures) => boolean): string[] {
  const out: Array<[number, number]> = [];
  for (const w of ws) {
    if (!test(w)) continue;
    const a = w.startFrame / fps, b = w.endFrame / fps;
    const last = out.at(-1);
    if (last && a - last[1] < 0.6) last[1] = b; else out.push([a, b]);
  }
  return out.map(([a, b]) => `${Math.round(a)}-${Math.round(b)}s`);
}

/** The plan rule 'dark' would refuse a shot from here: judged as it does, over the whole shot, for a flash and for a
 *  longer shot. (A clip dark from end to end is night footage and has no better moment: the rule lets it be.) */
function refusedDark(features: ClipFeatures, atSec: number, fps: number): boolean {
  return !nightClip(features) && [0.5, 2].some((len) => (stretchOf(features, Math.round(atSec * fps), Math.round(len * fps))?.exposure ?? 1) < UNSEEN_EXPOSURE);
}

/**
 * The k best moments of a clip (source seconds), spread out: at least a fifth of the clip apart, in time order.
 * Without features (analysis failed or still running) they are the old fixed points.
 */
export function bestMoments(clip: ShotLogClip, k: number, fps: number, scale?: Scale): number[] {
  // a moment is where a shot starts: leave about two seconds after it (a 1-beat flash still fits in a short clip)
  const latest = Math.max(0, clip.seconds - Math.min(2, clip.seconds / 3));
  const fixed = () => [...new Set((k === 1 ? [0.5] : Array.from({ length: k }, (_, j) => 0.1 + (0.8 * j) / (k - 1))).map((p) => r1(Math.min(latest, p * clip.seconds))))];
  const ws = clip.features?.windows ?? [];
  if (clip.kind === 'image') return [0];
  if (ws.length < 2) return fixed();
  const s = scale ?? scaleOf([clip]);
  const gap = Math.max(1, clip.seconds / (k + 1));
  const picked: number[] = [];
  // 9 of 10 moments refused as dark (2026-12-22) were ones this log had named: a window's middle, or a fixed point, can be
  // lit where the shot that starts there is not
  // RS-1319: nor is a second filmed with the phone turned
  const lit = (t: number) => !refusedDark(clip.features!, r1(Math.min(latest, t)), fps) && sidewaysShare(clip.sideways, Math.min(latest, t), Math.min(latest, t) + 1) <= 0;
  const ranked = [...ws].sort((a, b) => momentScore(b, s) - momentScore(a, s));
  for (const w of ranked) {
    const t = [mid(w, fps), w.startFrame / fps].find(lit);
    if (t !== undefined && picked.every((p) => Math.abs(p - t) >= gap)) picked.push(t);
    if (picked.length === k) break;
  }
  // a clip with few long windows: fill with the fixed points that are far enough from the picks
  for (const t of fixed()) if (picked.length < k && lit(t) && picked.every((p) => Math.abs(p - t) >= gap / 2)) picked.push(t);
  // lit only in flashes too short for any shot: its best window all the same, so the clip still has a cell on the sheet
  if (!picked.length) picked.push(mid(ranked[0]!, fps));
  return [...new Set(picked.map((t) => r1(Math.min(latest, t))))].sort((a, b) => a - b);
}

const tagWords = (tags?: ClipShotTags) => {
  if (!tags) return '';
  const top = (Object.entries(tags.scores) as Array<[ShotTag, number]>).filter(([, v]) => v >= 0.18).sort((a, b) => b[1] - a[1]).slice(0, 2);
  return top.map(([t]) => SHOT_TAG_INFO[t].label).join(', ');
};

/** One line per clip, e.g. "#5 24.1s video portrait · person moving · best @12 @3 · moving 8-14s · talking 0-3s · heard laughter 9-11s · soft 18-20s". */
export function shotLogLines(clips: readonly ShotLogClip[], fps: number, k: number): { lines: string[]; moments: Map<number, number[]> } {
  const scale = scaleOf(clips);
  const moments = new Map<number, number[]>();
  const lines = clips.map((c) => {
    const head = `#${c.n} ${r1(c.seconds)}s ${c.kind === 'image' ? 'photo' : 'video'}${c.shape ? ` ${c.shape}` : ''}`;
    const tags = [tagWords(c.tags), c.who ?? '', c.filmedAt ? `filmed ${c.filmedAt}` : '', c.enlarged ? `low resolution (${c.enlarged}x to fill the frame, soft): a split row, a photo-stack or under a second` : ''].filter(Boolean).join(' · ');
    if (c.kind === 'image') { moments.set(c.n, [0]); return [head, tags, photoNoteText(c.photo)].filter(Boolean).join(' · '); }
    const best = bestMoments(c, k, fps, scale);
    moments.set(c.n, best);
    const ws = c.features?.windows ?? [];
    if (!ws.length) return [head, tags, 'not analysed: judge from the sheet'].filter(Boolean).join(' · ');
    const ranked = [...best].sort((a, b) => {
      const at = (t: number) => ws.find((w) => t * fps >= w.startFrame && t * fps <= w.endFrame);
      return momentScore(at(b) ?? ws[0]!, scale) - momentScore(at(a) ?? ws[0]!, scale);
    });
    const moving = spans(ws, fps, (w) => w.motion >= scale.motionHi);
    // RS-1271: the shake-compensated curve when there is one (the window motion saturates on handheld phone footage)
    const still = c.features?.motionCurve ? stillThroughout(c.features.motionCurve, c.seconds) : scale.stillOk && ws.every((w) => w.motion <= scale.motionLo);
    const panning = still && panSpeed(c.features?.panCurve, c.seconds) >= SLOW_PAN;
    const talking = spans(ws, fps, (w) => w.speech);
    // RS-1272 (6): "dark" means what the plan rule and the review mean by it
    const soft = spans(ws, fps, (w) => softIn(w, scale) || w.exposure < UNSEEN_EXPOSURE);
    const face = ws.some((w) => (w.face ?? 0) > 0.01);
    const cuts = (c.features?.shotBoundariesFrame ?? []).map((f) => `${r1(f / fps)}s`);
    return [
      head, tags, `best @${ranked.join(' @')}`,
      panning ? 'slow camera pan (moves, though nothing in it does)' : still ? 'still throughout (a long shot of it looks frozen)' : moving.length ? `moving ${moving.slice(0, 3).join(' ')}` : '',
      face && !c.who ? 'face' : '', talking.length ? `talking ${talking.slice(0, 2).join(' ')}` : '',
      // RS-1285: what is heard in it, for a naturalSound moment chosen by what is in it, not only how loud it is
      soundLogText(c.features?.sounds, c.seconds),
      // RS-1286: a watermark or burned-in text to keep out of the reel, bars that get cropped, a shaky phone clip
      flawsLogText(c.features?.flaws),
      // RS-1319: the build moves a shot off these; said so the agent does not plan on what is in them
      c.sideways?.length ? `sideways ${c.sideways.slice(0, 3).map(([a, b]) => `${Math.round(a)}-${Math.round(b)}s`).join(' ')} (phone turned: not usable)` : '',
      soft.length ? `soft/dark ${soft.slice(0, 2).join(' ')}` : '', cuts.length ? `cuts at ${cuts.slice(0, 3).join(' ')}` : '',
    ].filter(Boolean).join(' · ');
  });
  return { lines, moments };
}

/** Motion of a clip at a source second, against the project's scale: "moving", "still" or "some". */
export function motionAt(clip: ShotLogClip, atSec: number, fps: number, all: readonly ShotLogClip[]): 'moving' | 'still' | 'some' | undefined {
  const ws = clip.features?.windows ?? [];
  if (clip.kind === 'image') return 'still';
  const w = ws.find((x) => atSec * fps >= x.startFrame && atSec * fps < x.endFrame) ?? ws.at(-1);
  if (!w) return undefined;
  const s = scaleOf(all);
  return w.motion >= s.motionHi ? 'moving' : s.stillOk && w.motion <= s.motionLo ? 'still' : 'some';
}
