// RS-1273: how colourful a timeline's frames are, rendered here as the export draws them (the headless counterpart of
// src/reelsmith/lookColourFrames.ts, for the director and look scripts).
import { execFileSync } from 'node:child_process';
import { renderTimelineStills } from '../../remotion/render.mjs';
import type { TimelineState } from '../../src/editor/types.ts';
import { meanChroma } from '../../shared/reelsmith/shotColor.ts';
import { ffmpegBin } from '../media-binaries.ts';
import { acceptExportSubmission } from '../plugins/export-submission.ts';

/** Mean chroma of one encoded picture. */
export const imageChroma = (image: Buffer): number => meanChroma(execFileSync(ffmpegBin(),
  ['-v', 'error', '-i', 'pipe:0', '-vf', 'scale=90:-2:flags=area', '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { input: image, maxBuffer: 1 << 26 }), 3);

export async function frameChroma(state: TimelineState, frames: number[]): Promise<number[]> {
  const sub = await acceptExportSubmission({ state } as never);
  try {
    const out = await renderTimelineStills({ state: sub.plan.state, project: sub.plan.project, timelineId: sub.plan.timelineId, frames }) as Array<{ frame: number; base64: string }>;
    const byFrame = new Map(out.map((f) => [f.frame, f.base64]));
    return frames.map((f) => imageChroma(Buffer.from(byFrame.get(f)!, 'base64')));
  } finally { await sub.cleanup(); }
}
