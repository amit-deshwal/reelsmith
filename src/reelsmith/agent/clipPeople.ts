import type { ClipFeatures } from '../assembler/scoring';
import { RATIO_SIZES } from '../../../shared/reelsmith/ratios';
import { UPSCALE_SOFT } from '../qualityLint';

/** Tags that mean people fill the shot, for the crop rule (a landscape view with a small figure in it is not one). */
const PEOPLE_TAGS = ['people', 'portrait', 'posing', 'laughing', 'celebrating'] as const;
/** RS-1271 (5): the clip's tags say a group: friends together, a cheer (the mirror selfies and the gang selfie of the Goa trip). */
export function showsGroup(tags: { scores: Record<string, number> }): boolean {
  return (tags.scores.people ?? 0) >= 0.18 || (tags.scores.celebrating ?? 0) >= 0.18;
}

/** The clip shows people: its shot tags say so, or (without tags) a face was found in it. */
export function showsPeople(clip: { tags?: { scores: Record<string, number> }; features?: ClipFeatures | null } | undefined): boolean {
  if (clip?.tags) return PEOPLE_TAGS.some((t) => (clip.tags!.scores[t] ?? 0) >= 0.18);
  return !!clip?.features?.windows.some((w) => (w.face ?? 0) > 0.01);
}

/**
 * The clip is too small to fill the reel's frame sharply (enlarged more than UPSCALE_SOFT), so the build shows it whole
 * over a blurred copy (fit 'auto', runRecipe.usesBlurFit): a 1024x576 WhatsApp video in 9:16 needs 3.3x.
 */
export function showsSoft(a: { width?: number; height?: number }, ratio: string | undefined): boolean {
  const size = RATIO_SIZES[ratio ?? '9:16'] ?? RATIO_SIZES['9:16']!;
  return !!(a.width && a.height) && Math.max(size.width / a.width, size.height / a.height) > UPSCALE_SOFT;
}
