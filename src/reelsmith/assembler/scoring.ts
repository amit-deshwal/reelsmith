// RS-105: clip scoring, near-duplicate grouping and best-window selection.
// Pure functions over precomputed features. Feature extraction (ffmpeg / scene detection) feeds these.
import type { AssemblyClip } from './types';
import type { LightCurve } from './litStretch';
import type { SoundMoment } from '../../../shared/reelsmith/clipSounds';
import type { FaceLook } from '../../../shared/reelsmith/reactionFaces';
import type { FootageFlaws } from '../../../shared/reelsmith/footageFlaws';
import type { ShotColor } from '../../../shared/reelsmith/shotColor';
import { focusRetention, type FocusRect } from '../cropFocus';

/** Per-window measurements, each normalised to 0..1 by the extractor. */
export interface WindowFeatures {
  startFrame: number;
  endFrame: number;
  sharpness: number;
  /** how sharp its frames are at 480 px, against the clip's own best (server/reelsmith/frameFocus.ts); absent in older readings. Read it through focusOf */
  focus?: number;
  /** 1 = well exposed, 0 = crushed or blown out */
  exposure: number;
  /** 0 = static, 1 = lots of motion */
  motion: number;
  /** size of the largest face/salient region, 0..1 of frame area */
  subject: number;
  speech: boolean;
  /**
   * RS-1258: how loud the clip's own sound gets in this window: dBFS of its 300-3400 Hz band (voices, laughter, a shout),
   * the 90th percentile of 20 ms steps. Phone clips read -9 (a shout at the mic) to -35 (distant talk); absent when silent.
   */
  level?: number;
  /** Locally detected face area, distinct from the model-free saliency proxy. */
  face?: number;
  /** Detected face, or subject when no face is available, in source-frame coordinates. */
  focusRect?: FocusRect;
  /** RS-1286: text is burned into the picture here (a watermark, a forwarded clip's caption): avoided when casting */
  text?: boolean;
  /** RS-1287: the window's colour (mean, near-grey pixels, skin), for matching shots to each other */
  color?: ShotColor;
}

export interface ClipFeatures {
  assetId: string;
  /** 64-bit difference hash as 16 hex chars, of a representative frame */
  dHash: string;
  captureTimeMs?: number;
  /** RS-1287: the camera that filmed it (make and model), when the file says */
  camera?: string;
  /** mean display colour of the clip (0..1), for matching shots to each other */
  color?: { r: number; g: number; b: number };
  /** shot boundaries split the clip; windows never cross them */
  windows: WindowFeatures[];
  /** source frames where a new shot starts (hard cuts inside the clip) */
  shotBoundariesFrame?: number[];
  /** M12: how much the picture changes at each of `hz` samples a second (0..1), to fit a whole action inside a shot */
  motionCurve?: MotionCurve;
  /** RS-1281: where the picture moves at each sample (0..1 of the frame's width and height, + = right and down), 0 where unread */
  panCurve?: PanCurve;
  /** RS-1313: how bright the picture is at each of `hz` samples a second, fine enough to see a strobe go black */
  lightCurve?: LightCurve;
  /** RS-1285: what is heard in the clip's own sound (laughter, cheering, a splash...), source seconds; absent when not read */
  sounds?: SoundMoment[];
  /** RS-1314: the faces around its laughs, cheers and shouts, looked at five times a second; absent when not read */
  reactionFaces?: FaceLook[];
  /** RS-1286: text burned in, bars around the picture, camera shake; absent when not read */
  flaws?: FootageFlaws;
}

/** A window's sharpness, 0..1: the measure that sees blur, where the clip was read with it. */
export const focusOf = (w: Pick<WindowFeatures, 'sharpness' | 'focus'>): number => w.focus ?? w.sharpness;
/** Below these a window is out of focus on a phone. Of 104 Goa frames, 0.5 names 1 as filmed (it is blurred) and 103 of the same ones blurred (sigma 4 at 1080 px). */
const SOFT_FOCUS = 0.5, SOFT_SHARPNESS = 0.3;
export const isSoft = (w: Pick<WindowFeatures, 'sharpness' | 'focus'>): boolean => (w.focus !== undefined ? w.focus < SOFT_FOCUS : w.sharpness < SOFT_SHARPNESS);

/** RS-1286: a window with text burned into it keeps this much of its score, so a clean stretch of any clip beats it. */
export const TEXT_PENALTY = 0.2;

export interface MotionCurve { hz: number; values: number[] }
export interface PanCurve { hz: number; dx: number[]; dy: number[] }

export interface ScoreWeights { sharpness: number; exposure: number; motion: number; subject: number; speech: number }
export const DEFAULT_WEIGHTS: ScoreWeights = { sharpness: 0.3, exposure: 0.25, motion: 0.15, subject: 0.2, speech: 0.1 };

export function scoreWindow(w: WindowFeatures, weights: ScoreWeights = DEFAULT_WEIGHTS, shape?: { width: number; height: number; targetAspect: number }): number {
  const total = weights.sharpness + weights.exposure + weights.motion + weights.subject + weights.speech;
  const retention = shape ? focusRetention(shape.width, shape.height, shape.targetAspect, w.focusRect) : 1;
  const sum = focusOf(w) * weights.sharpness + w.exposure * weights.exposure + w.motion * weights.motion
    + Math.min(1, Math.max(w.subject, w.face ?? 0) * 3) * weights.subject * (0.5 + 0.5 * retention) + (w.speech ? weights.speech : 0);
  return Math.max(0, Math.min(1, (sum / total) * (w.text ? TEXT_PENALTY : 1)));
}

/** Highest-scoring window whose length is at least `minFrames` (falls back to the longest). */
export function bestWindow(features: ClipFeatures, minFrames: number, weights?: ScoreWeights, shape?: { width: number; height: number; targetAspect: number }): WindowFeatures | undefined {
  const fits = features.windows.filter((w) => w.endFrame - w.startFrame >= minFrames);
  const pool = fits.length ? fits : [...features.windows].sort((a, b) => (b.endFrame - b.startFrame) - (a.endFrame - a.startFrame)).slice(0, 1);
  return pool.reduce<WindowFeatures | undefined>((best, w) =>
    (!best || scoreWindow(w, weights, shape) > scoreWindow(best, weights, shape) ? w : best), undefined);
}

function popcount16hex(hex: string): number {
  let n = 0;
  for (const ch of hex) { let v = parseInt(ch, 16); while (v) { n += v & 1; v >>= 1; } }
  return n;
}

export function hammingDistance(a: string, b: string): number {
  if (!/^[0-9a-f]{16}$/i.test(a) || !/^[0-9a-f]{16}$/i.test(b)) return 64;
  let d = 0;
  for (let i = 0; i < a.length; i += 1) d += popcount16hex((parseInt(a[i]!, 16) ^ parseInt(b[i]!, 16)).toString(16));
  return d;
}

/** Union-find grouping: clips within `maxDistance` bits (and `maxGapMs` of capture time, when known) share a group. */
export function groupNearDuplicates(
  items: ReadonlyArray<ClipFeatures>, maxDistance = 6, maxGapMs = 10 * 60_000,
): Map<string, string> {
  const parent = items.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i]!)));
  for (let i = 0; i < items.length; i += 1) {
    for (let j = i + 1; j < items.length; j += 1) {
      const a = items[i]!; const b = items[j]!;
      const gap = a.captureTimeMs !== undefined && b.captureTimeMs !== undefined ? Math.abs(a.captureTimeMs - b.captureTimeMs) : 0;
      if (gap <= maxGapMs && hammingDistance(a.dHash, b.dHash) <= maxDistance) parent[find(j)] = find(i);
    }
  }
  const sizes = new Map<number, number>();
  items.forEach((_, i) => sizes.set(find(i), (sizes.get(find(i)) ?? 0) + 1));
  const out = new Map<string, string>();
  items.forEach((it, i) => {
    const root = find(i);
    if (sizes.get(root)! > 1) out.set(it.assetId, `g-${items[root]!.assetId}`);
  });
  return out;
}

/** Turn features into AssemblyClips ready for the picker. */
export function toAssemblyClips(
  base: ReadonlyArray<Omit<AssemblyClip, 'score' | 'groupId' | 'bestStartFrame' | 'captureTimeMs'>>,
  features: ReadonlyArray<ClipFeatures>,
  minShotFrames: number,
  weights?: ScoreWeights,
  targetAspect?: number,
): AssemblyClip[] {
  const byId = new Map(features.map((f) => [f.assetId, f]));
  const groups = groupNearDuplicates(features);
  return base.flatMap((c) => {
    const f = byId.get(c.assetId);
    if (!f) return { ...c, score: 0 };
    const cuts = [0, ...(f.shotBoundariesFrame ?? []), c.durationInFrames].sort((a, b) => a - b);
    if (c.kind === 'video' && !cuts.some((end, i) => i > 0 && end - cuts[i - 1]! >= minShotFrames)) return [];
    const shape = c.width && c.height && targetAspect ? { width: c.width, height: c.height, targetAspect } : undefined;
    const win = bestWindow(f, minShotFrames, weights, shape);
    return {
      ...c,
      score: win ? scoreWindow(win, weights, shape) : 0,
      ...(win ? { sharpness: focusOf(win) } : {}),
      groupId: groups.get(c.assetId),
      captureTimeMs: f.captureTimeMs,
      ...(f.camera ? { camera: f.camera } : {}),
      bestStartFrame: win?.startFrame,
      sourceAnalysis: {
        minShotFrames,
        windows: f.windows.map((w) => ({ startFrame: Math.max(0, w.startFrame), endFrame: Math.min(c.durationInFrames, w.endFrame), score: scoreWindow(w, weights, shape), exposure: w.exposure, focusRect: w.focusRect, ...(w.speech ? { speech: true } : {}), ...(w.level !== undefined ? { level: w.level } : {}), ...(w.text ? { text: true } : {}), ...(w.color ? { color: w.color } : {}) }))
          .filter((w) => w.endFrame > w.startFrame).sort((a, b) => a.startFrame - b.startFrame),
        shotBoundariesFrame: [...(f.shotBoundariesFrame ?? [])],
        ...(f.motionCurve ? { motionCurve: f.motionCurve } : {}), ...(f.panCurve ? { panCurve: f.panCurve } : {}), ...(f.lightCurve ? { lightCurve: f.lightCurve } : {}), ...(f.sounds?.length ? { sounds: f.sounds } : {}),
        ...(f.flaws ? { flaws: f.flaws } : {}),
      },
    };
  });
}
