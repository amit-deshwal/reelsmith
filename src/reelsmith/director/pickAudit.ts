// RS-1255: does the reel show the best of the footage? The build review reads the plan and the song; this reads the
// picks against the clip analysis: a shot placed on a soft, dark or blown-out stretch while a sharper stretch of the
// same clip exists, and strong clips left out while weaker ones play. Pure, so the same footage always gives the same
// findings; the numbers come from the analysis every clip already has.
import { focusOf, isSoft, type ClipFeatures, type WindowFeatures } from '../assembler/scoring';
import { kindWords, textIn } from '../../../shared/reelsmith/footageFlaws';

/** One shot the build placed: which clip, where in it (source frame at the timeline rate) and for how long. */
export interface UsedShot { section: number; assetId: string; inFrame: number; frames: number }
export interface PickFinding { section?: number; issue: string; fix: string }

/**
 * Below this exposure a moment is nearly black or blown out: nothing to see on a phone. RS-1272 (6): this is the one
 * dark threshold. The review used to flag up to 0.3 while the plan rule refused under 0.15, so every hype run paid a
 * refusal and then a fix round for club shots at 0.22-0.30 that read fine on the sheet.
 */
export const UNSEEN_EXPOSURE = 0.15;
/** A clip with no window lit above this is night footage (a club, a street at 3 am): dark is what it is, not a mistake. */
const NIGHT_EXPOSURE = 0.3;

/** The clip is dark from end to end (RS-1270: the Goa club clips): its dark moments are not a casting mistake. */
export const nightClip = (features: ClipFeatures) => features.windows.length > 0 && features.windows.every((w) => w.exposure < NIGHT_EXPOSURE);
/** An alternative must beat the used stretch by this much to be worth naming. */
const BETTER_BY = 0.15;

/** Sharpness and exposure of a window, the two things a viewer cannot forgive. */
const quality = (w: Pick<WindowFeatures, 'sharpness' | 'focus' | 'exposure'>) => 0.6 * focusOf(w) + 0.4 * w.exposure;

/** Mean of the windows a shot overlaps, weighted by how much of the shot each one covers (`sharpness`: focusOf; `soft`: out of focus). */
export function stretchOf(features: ClipFeatures, inFrame: number, frames: number): { sharpness: number; exposure: number; motion: number; soft: boolean } | null {
  let covered = 0; let sharpness = 0; let measured = false; let exposure = 0; let motion = 0;
  for (const w of features.windows) {
    const overlap = Math.min(inFrame + frames, w.endFrame) - Math.max(inFrame, w.startFrame);
    if (overlap <= 0) continue;
    covered += overlap; sharpness += focusOf(w) * overlap; measured ||= w.focus !== undefined; exposure += w.exposure * overlap; motion += w.motion * overlap;
  }
  return covered ? { sharpness: sharpness / covered, exposure: exposure / covered, motion: motion / covered, soft: isSoft({ sharpness: sharpness / covered, ...(measured ? { focus: sharpness / covered } : {}) }) } : null;
}

/** A window whose mean picture is this dark is not "lit", whatever its exposure score: strobes swing it from frame to
 *  frame (the Goa club's #16@33.8, luma 0.09, was named as the lit moment to use). */
const BLACK_LUMA = 0.12;

/** Nothing to see in this window. */
const darkWindow = (w: WindowFeatures) => w.exposure < UNSEEN_EXPOSURE || (!!w.color && w.color.luma < BLACK_LUMA);

/** How much of a shot has nothing to see (0..1), by the windows it overlaps. */
export function darkShare(features: Pick<ClipFeatures, 'windows'>, from: number, frames: number): number {
  let covered = 0, dark = 0;
  for (const w of features.windows) {
    const overlap = Math.min(from + frames, w.endFrame) - Math.max(from, w.startFrame);
    if (overlap > 0) { covered += overlap; if (darkWindow(w)) dark += overlap; }
  }
  return covered ? dark / covered : 0;
}

/**
 * The shot the reel ends on goes black: over 40% of it, or half of its last 0.75 s, which is what the viewer is left with.
 * Its average hides that (run 4 closed on #17@18.9, "lit", and its last frame was nearly black). Against the frames of
 * every 3.84 s stretch of the 26 Goa clips this finds 176 of 199 such stretches, and is wrong only on night clips.
 */
export function endsDark(features: Pick<ClipFeatures, 'windows'>, from: number, frames: number, fps: number): boolean {
  const tail = Math.min(frames, Math.round(0.75 * fps));
  return darkShare(features, from, frames) >= 0.4 || darkShare(features, from + frames - tail, tail) >= 0.5;
}

/** The light swings around this moment (a club strobe): bright and dim windows within a second or so of it. */
export function strobes(features: Pick<ClipFeatures, 'windows'>, from: number, fps: number): boolean {
  const near = features.windows.filter((w) => w.endFrame > from - fps && w.startFrame < from + 1.5 * fps);
  const lumas = near.flatMap((w) => (w.color ? [w.color.luma] : []));
  if (!lumas.length) return false;
  const low = Math.min(...lumas);
  return Math.max(...lumas) - low > 0.1 && (low < 0.25 || near.some(darkWindow));
}

/** For a small move of a shot's start (action fitting): a start that would turn a lit shot nearly black is refused.
 *  Reads the clip as the build has it (its windows' exposure); windows without one are not judged. */
export function staysLit(clip: { windows: ReadonlyArray<{ startFrame: number; endFrame: number; exposure?: number }> } | undefined, from: number, frames: number): (start: number) => boolean {
  const lit = (s: number) => {
    let covered = 0, sum = 0;
    for (const w of clip?.windows ?? []) {
      const overlap = Math.min(s + frames, w.endFrame) - Math.max(s, w.startFrame);
      if (overlap > 0 && w.exposure !== undefined) { covered += overlap; sum += w.exposure * overlap; }
    }
    return !covered || sum / covered >= UNSEEN_EXPOSURE;
  };
  return lit(from) ? lit : () => true;
}

/**
 * The best stretch of a clip that is `frames` long and sharp and well exposed, by start frame; null when none beats `than`.
 * The whole stretch is judged, not the window it was found in: a club strobe is lit for a quarter of a second, and
 * #16@33.8 was named as lit for a half-second shot that began in the black before it (it then opened the first build of
 * run 1, "a murky, nearly black selfie"). `ok` may refuse a start.
 */
export function betterStretch(features: ClipFeatures, frames: number, than: number, ok: (inFrame: number) => boolean = () => true): { inFrame: number; quality: number } | null {
  const end = Math.max(0, ...features.windows.map((w) => w.endFrame));
  let best: { inFrame: number; quality: number } | null = null;
  for (const w of features.windows) {
    for (const start of new Set([w.startFrame, Math.max(0, w.endFrame - frames)])) {
      const len = Math.min(frames, end);
      if (start + len > end) continue;
      const over = features.windows.filter((x) => x.endFrame > start && x.startFrame < start + len);
      // no burned-in text in it, and not black where it cuts in
      if (over.some((x) => x.text || (x.startFrame <= start && darkWindow(x))) || !ok(start)) continue;
      if (quality(stretchOf(features, start, len)!) < than + BETTER_BY) continue;
      // the best is the one with the most to see: a black part shows nothing, however sharp the analysis reads its noise
      const share = (x: WindowFeatures) => Math.min(start + len, x.endFrame) - Math.max(start, x.startFrame);
      const q = over.reduce((n, x) => n + (darkWindow(x) ? 0 : quality(x) * share(x)), 0) / over.reduce((n, x) => n + share(x), 0);
      if (q >= than && (!best || q > best.quality)) best = { inFrame: start, quality: q };
    }
  }
  return best;
}

export interface PickAuditInput {
  used: readonly UsedShot[];
  /** the analysis of every clip the reel could have used (clips without one are skipped) */
  features: ReadonlyMap<string, ClipFeatures>;
  /** how the agent names a clip, e.g. "#4" */
  label: (assetId: string) => string;
  fps: number;
  /** photos have one window and cannot be moved: only a different clip fixes them */
  isImage?: (assetId: string) => boolean;
}

const sec = (frames: number, fps: number) => Math.round((frames / fps) * 10) / 10;

export function auditPicks(r: PickAuditInput): PickFinding[] {
  const out: PickFinding[] = [];
  const seen = new Set<string>();
  for (const shot of r.used) {
    const features = r.features.get(shot.assetId);
    if (!features) continue;
    const stretch = stretchOf(features, shot.inFrame, shot.frames);
    if (!stretch) continue;
    const soft = stretch.soft;
    const dark = stretch.exposure < UNSEEN_EXPOSURE && !nightClip(features);
    if (!soft && !dark) continue;
    const key = `${shot.section}:${shot.assetId}:${Math.round(shot.inFrame / 15)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const name = r.label(shot.assetId);
    const where = r.isImage?.(shot.assetId) ? name : `${name}@${sec(shot.inFrame, r.fps)}`;
    const why = soft && dark ? 'soft and badly exposed' : soft ? 'out of focus' : 'nearly black or blown out';
    const alt = r.isImage?.(shot.assetId) ? null : betterStretch(features, shot.frames, quality(stretch));
    out.push({
      section: shot.section,
      issue: `section ${shot.section} shows ${where}, which is ${why} (sharpness ${stretch.sharpness.toFixed(2)}, exposure ${stretch.exposure.toFixed(2)})`,
      fix: alt ? `use ${name}@${sec(alt.inFrame, r.fps)} instead: the same clip, sharp and well lit there` : 'use another clip for this shot',
    });
  }
  return out.slice(0, 4);
}

/** The sharpest, best-lit clips the reel left out while it shows weaker stretches: the clip and its best moment. */
export function strongLeftOut(
  features: ReadonlyMap<string, ClipFeatures>, usedIds: ReadonlySet<string>, usedShots: readonly UsedShot[], fps: number,
): Array<{ assetId: string; score: number; atSec: number }> {
  // over a second, so one flash of a strobe does not make a black clip the best lit (Goa #15 scored 0.97, 85% black)
  const best = (f: ClipFeatures) => { const b = betterStretch(f, Math.round(fps), 0); return b && { score: b.quality, start: b.inFrame }; };
  // how good the reel's own shots are: the median of its used stretches
  const usedScores = usedShots.flatMap((s) => {
    const f = features.get(s.assetId);
    const stretch = f && stretchOf(f, s.inFrame, s.frames);
    return stretch ? [0.6 * stretch.sharpness + 0.4 * stretch.exposure] : [];
  }).sort((a, b) => a - b);
  const median = usedScores.length ? usedScores[Math.floor(usedScores.length / 2)]! : 0;
  const left: Array<{ assetId: string; score: number; atSec: number }> = [];
  for (const [assetId, f] of features) {
    if (usedIds.has(assetId)) continue;
    const b = best(f);
    if (!b || b.score < 0.72 || b.score < median + 0.1) continue;
    left.push({ assetId, score: Math.round(b.score * 100) / 100, atSec: sec(b.start, fps) });
  }
  return left.sort((a, b) => b.score - a.score || a.assetId.localeCompare(b.assetId)).slice(0, 3);
}

/**
 * RS-1286: shots that show text burned into the clip (a forwarded clip's watermark or handle, a burned-in caption, a
 * screen recording), with a clean stretch of the same clip when there is one.
 */
export function textPicks(r: PickAuditInput): PickFinding[] {
  const out: PickFinding[] = [];
  const seen = new Set<string>();
  for (const shot of r.used) {
    const features = r.features.get(shot.assetId);
    const text = textIn(features?.flaws, shot.inFrame / r.fps, (shot.inFrame + shot.frames) / r.fps);
    if (!features || !text || seen.has(`${shot.section}:${shot.assetId}`)) continue;
    seen.add(`${shot.section}:${shot.assetId}`);
    const name = r.label(shot.assetId);
    const clean = text.kind === 'screen' ? null : features.windows.find((w) => !w.text && w.endFrame - w.startFrame >= Math.min(shot.frames, 12) && quality(w) >= 0.4);
    out.push({
      section: shot.section,
      issue: `section ${shot.section} shows ${name}@${sec(shot.inFrame, r.fps)}, which has a ${kindWords(text.kind)} in the picture ("${text.text}", ${text.from}-${text.to} s of the clip)`,
      fix: clean ? `use ${name}@${sec(clean.startFrame, r.fps)} instead: the same clip without it` : 'use another clip for this shot',
    });
  }
  return out.slice(0, 3);
}

/** Everything the build review says about the picks: text burned in, weak stretches, then the strong clips left out. */
export function pickFindings(r: PickAuditInput & { usedIds: ReadonlySet<string>; clipCount: number }): PickFinding[] {
  const out = [...textPicks(r), ...auditPicks(r)];
  const left = strongLeftOut(r.features, r.usedIds, r.used, r.fps);
  if (left.length && r.clipCount > r.usedIds.size) {
    out.push({
      issue: `the sharpest, best-lit clips left out: ${left.map((l) => `${r.label(l.assetId)}@${l.atSec} (${l.score})`).join(', ')}`,
      fix: 'if one fits a part of the story better than a weaker shot, swap it in; if the story does not need it, leave it out',
    });
  }
  return out;
}
