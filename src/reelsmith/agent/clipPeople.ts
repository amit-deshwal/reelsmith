import type { ClipFeatures } from '../assembler/scoring';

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
