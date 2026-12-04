// Director eval: one image per section of a directed reel (three frames side by side at 20%, 55% and 85% of the section),
// rendered by the app's own export renderer from the saved project, for the judge. Headless: the face placement the app
// did is already in the saved transforms, so the frames show what an export shows.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ffmpegBin } from '../../media-binaries.ts';
import { acceptExportSubmission } from '../../plugins/export-submission.ts';
import { setUploadsDirProvider } from '../../plugins/export-rendering.ts';
import { seedKeystore } from '../../keystore.ts';
import { renderTimelineStills } from '../../../remotion/render.mjs';
import { directedReel } from './checks.ts';

export const SHOT_POINTS = [0.2, 0.55, 0.85] as const;
/** The hook strip: what a viewer scrolling sees in the first 2.5 s (frame 0 is the autoplay's first picture). */
export const HOOK_SECONDS = [0, 0.5, 1, 1.5, 2.5] as const;

/** `section` 0 is the hook strip; 1.. are the director's sections. */
export interface SectionSheet { section: number; from: number; to: number; times: number[]; jpeg: Buffer }

/** `uploadsDir` is the profile's media/uploads folder that the project's `/media/uploads/...` sources point into. */
export async function sectionSheets(project: any, uploadsDir: string, tileWidth = 360): Promise<SectionSheet[]> {
  const reel = directedReel(project);
  if (!reel?.spans.length) return [];
  setUploadsDirProvider(() => uploadsDir);
  seedKeystore({ MEDIA_DIR: uploadsDir });
  const { timeline, spans } = reel;
  const fps = timeline.fps;
  const last = Math.max(0, Math.round(reel.seconds * fps) - 1);
  const groups = [
    { from: 0, to: Math.min(reel.seconds, HOOK_SECONDS.at(-1)!), frames: [...new Set(HOOK_SECONDS.map((t) => Math.min(last, Math.round(t * fps))))] },
    ...spans.map((s) => ({ from: s.from, to: s.to, frames: SHOT_POINTS.map((p) => Math.min(last, Math.round((s.from + (s.to - s.from) * p) * fps))) })),
  ];
  const wanted = groups.map((g) => g.frames);
  // stills carry no sound: leave the audio out so a song file that was cleaned away does not stop the frames
  const silent = { ...timeline, items: timeline.items.filter((i) => i.kind !== 'audio') };
  const doc = { ...project, timelines: project.timelines.map((t: any) => (t === timeline ? silent : t)) };
  const sub = await acceptExportSubmission({ state: { ...silent, assets: project.assets }, project: doc, timelineId: (timeline as any).id, format: 'video', codec: 'h264', resolution: '1080p' } as never);
  const work = mkdtempSync(join(tmpdir(), 'rs-dir-eval-'));
  try {
    // the renderer draws at most 16 stills a call
    const all = [...new Set(wanted.flat())];
    const byFrame = new Map<number, string>();
    for (let i = 0; i < all.length; i += 16) {
      const stills = await renderTimelineStills({ state: sub.plan.state, project: sub.plan.project, timelineId: sub.plan.timelineId, frames: all.slice(i, i + 16) }) as Array<{ frame: number; base64: string }>;
      for (const s of stills) byFrame.set(s.frame, s.base64);
    }
    const missing = all.filter((f) => !byFrame.get(f));
    if (missing.length) throw new Error(`frames did not render: ${missing.join(', ')}`);
    return groups.map((s, i) => {
      const files = wanted[i]!.map((f, k) => {
        const file = join(work, `s${i}-${k}.jpg`);
        writeFileSync(file, Buffer.from(byFrame.get(f) ?? '', 'base64'));
        return file;
      });
      const out = join(work, `s${i}.jpg`);
      execFileSync(ffmpegBin(), ['-y', '-v', 'error', ...files.flatMap((f) => ['-i', f]), '-filter_complex',
        `${files.map((_, k) => `[${k}:v]scale=${tileWidth}:-2[t${k}]`).join(';')};${files.map((_, k) => `[t${k}]`).join('')}hstack=inputs=${files.length}`,
        '-frames:v', '1', '-q:v', '3', out]);
      return { section: i, from: s.from, to: s.to, times: wanted[i]!.map((f) => f / fps), jpeg: readFileSync(out) };
    });
  } finally {
    await sub.cleanup();
    rmSync(work, { recursive: true, force: true });
  }
}
