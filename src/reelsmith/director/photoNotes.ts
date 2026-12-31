// What stage 1 can say about a photo before it is planned: nearly black, out of focus, or nearly the same picture as an
// earlier one. Said in the shot log only; the plan rules judge videos.
import { focusOf, groupNearDuplicates, isSoft, type ClipFeatures } from '../assembler/scoring';
import { UNSEEN_EXPOSURE } from './pickAudit';

export interface PhotoNote { dark?: true; soft?: true; /** the number of the sharpest photo of the same picture */ twin?: number }

/** The notes by clip number; a photo with nothing to say has none. */
export function photoNotes(photos: ReadonlyArray<{ n: number; features: ClipFeatures }>): Map<number, PhotoNote> {
  const out = new Map<number, PhotoNote>();
  const groups = groupNearDuplicates(photos.map((p) => p.features));
  // the one of a group to keep: the sharpest, the first of equals
  const keep = new Map<string, { n: number; focus: number }>();
  for (const { n, features } of photos) {
    const g = groups.get(features.assetId), focus = features.windows[0] ? focusOf(features.windows[0]) : 0;
    if (g && focus > (keep.get(g)?.focus ?? -1)) keep.set(g, { n, focus });
  }
  for (const { n, features } of photos) {
    const w = features.windows[0], g = groups.get(features.assetId), best = g ? keep.get(g)!.n : n;
    const note: PhotoNote = {
      ...(w && w.exposure < UNSEEN_EXPOSURE ? { dark: true as const } : {}), ...(w && isSoft(w) ? { soft: true as const } : {}), ...(best !== n ? { twin: best } : {}),
    };
    if (Object.keys(note).length) out.set(n, note);
  }
  return out;
}

export const photoNoteText = (note: PhotoNote | undefined): string => (note ? [
  note.dark ? 'too dark or blown out' : '', note.soft ? 'out of focus' : '', note.twin ? `nearly the same picture as #${note.twin}: use one` : '',
].filter(Boolean).join(' · ') : '');
