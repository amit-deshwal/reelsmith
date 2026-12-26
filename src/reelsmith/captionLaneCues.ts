// What the timeline's caption lane needs to know about each cue: its page, the hand-typed cue behind it (if any) and what
// selecting it selects. Depends only on the captions and the clips, so the lane works it out once per edit, not per render.
import { buildCues } from '../captions/captionCues';
import { findCaptionPreviewTarget } from '../captions/captionPreviewTarget';
import { captionSelectionKey, captionSelectionRef, type CaptionSelectionRef } from '../captions/captionSelection';
import { captionPages } from '../captions/exportCaptions';
import type { CaptionPage, CaptionsData } from '../captions/types';
import { manualCueTargets, type ManualCueTarget } from '../captions/useCaptionCueGestures';
import type { TimelineItem, TrackId } from '../editor/types';

export interface CaptionLaneCue {
  page: CaptionPage;
  target?: ManualCueTarget;
  key: string;
  selectionRef: CaptionSelectionRef | null;
  selectionKey: string | null;
}

export function captionLaneCues(
  captions: CaptionsData | null, items: TimelineItem[], fps: number, trackId: TrackId,
): CaptionLaneCue[] {
  if (!captions) return [];
  const targets = manualCueTargets(captions);
  // Built once for the whole lane: left out, findCaptionPreviewTarget builds every cue again for each cue.
  const rows = buildCues(captions, items, fps);
  return captionPages(captions, items, fps).map((page, index) => {
    const cueId = page.words.length === 1 ? page.words[0]?.id : undefined;
    const target = cueId ? targets.get(cueId) : undefined;
    const previewTarget = target ? null : findCaptionPreviewTarget(captions, items, fps, (page.start + page.end) / 2, rows);
    const selectionRef = target && cueId
      ? { trackId, kind: 'manual' as const, laneId: target.laneId, cueId }
      : previewTarget ? captionSelectionRef(trackId, previewTarget) : null;
    return {
      page, target, selectionRef,
      key: target ? `${target.laneId}:${cueId}` : `${page.start}:${index}`,
      selectionKey: captionSelectionKey(selectionRef),
    };
  });
}
