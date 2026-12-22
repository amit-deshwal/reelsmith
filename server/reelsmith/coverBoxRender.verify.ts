// RS-1304, rendered: on the director's contain-fit canvas a full-frame shot of another shape is zoomed once (the fill
// transform) round its subject, and a split tile shows the part of the picture its subject is in. With the canvas cover-
// fit (until 2026-12-12) a 4:3 shot showed 1.4 of 8 stripes instead of 3.4, and a 3:4 photo in the top row its middle.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { emptyProjectDoc } from '../../src/app/appShell.ts';
import { historyReduce, type History } from '../../src/editor/reduce.ts';
import { activeTimeline } from '../../src/editor/types.ts';
import { fillTransformForFocus } from '../../src/reelsmith/cropFocus.ts';
import { coverBox } from '../../src/reelsmith/director/coverBox.ts';
import { acceptExportSubmission } from '../plugins/export-submission.ts';
import { setUploadsDirProvider } from '../plugins/export-rendering.ts';
import { seedKeystore } from '../keystore.ts';
import { ffmpegBin } from '../media-binaries.ts';
// @ts-expect-error — plain .mjs render pipeline has no .d.ts
import { renderTimelineStills } from '../../remotion/render.mjs';

const W = 360, H = 640;
const STRIPES = ['red', 'orange', 'yellow', 'green', 'cyan', 'blue', 'purple', 'white'];
const RGB: Record<string, [number, number, number]> = { red: [255, 0, 0], orange: [255, 165, 0], yellow: [255, 255, 0], green: [0, 128, 0], cyan: [0, 255, 255], blue: [0, 0, 255], purple: [128, 0, 128], white: [255, 255, 255], black: [0, 0, 0] };
const work = mkdtempSync(join(tmpdir(), 'rs-cover-render-'));
try {
  const media = join(work, 'media');
  mkdirSync(media);
  setUploadsDirProvider(() => media);
  seedKeystore({ MEDIA_DIR: media });
  const ff = (args: string[]) => execFileSync(ffmpegBin(), ['-v', 'error', '-y', ...args]);
  // a 4:3 landscape of eight stripes, and a 3:4 portrait: red top quarter, green, blue bottom quarter
  ff([...STRIPES.flatMap((c) => ['-f', 'lavfi', '-i', `color=c=${c}:s=50x300`]), '-filter_complex', `${STRIPES.map((_, i) => `[${i}]`).join('')}hstack=inputs=8`, '-frames:v', '1', join(media, 'wide.png')]);
  ff(['-f', 'lavfi', '-i', 'color=c=red:s=300x100', '-f', 'lavfi', '-i', 'color=c=green:s=300x200', '-f', 'lavfi', '-i', 'color=c=blue:s=300x100', '-filter_complex', '[0][1][2]vstack=inputs=3', '-frames:v', '1', join(media, 'tall.png')]);

  const still = async (file: string, width: number, height: number, transform: object): Promise<Buffer> => {
    const asset = { id: 'a', name: file, kind: 'image' as const, src: `/media/uploads/${file}`, durationInFrames: 60, width, height };
    const item = { id: 'i', track: 'V1', kind: 'image', name: 'a', src: asset.src, sourceAssetId: 'a', durationInFrames: 60, width, height, transform };
    let h: History = { past: [], present: emptyProjectDoc(), future: [] };
    h = historyReduce(h, { type: 'addAsset', asset } as never);
    h = historyReduce(h, { type: 'batch', label: 'setup', actions: [{ type: 'setCanvas', width: W, height: H, fit: 'contain' }, { type: 'add', startFrame: 0, item }] } as never);
    const tl = activeTimeline(h.present);
    const sub = await acceptExportSubmission({ state: { ...tl, assets: h.present.assets }, project: h.present, timelineId: tl.id, format: 'video', codec: 'h264' } as never);
    try {
      const [s] = await renderTimelineStills({ state: sub.plan.state, project: sub.plan.project, timelineId: sub.plan.timelineId, frames: [5] }) as Array<{ base64: string }>;
      return execFileSync(ffmpegBin(), ['-v', 'error', '-i', 'pipe:0', '-vf', `scale=${W}:${H},format=rgb24`, '-f', 'rawvideo', '-'], { input: Buffer.from(s!.base64, 'base64') });
    } finally {
      await sub.cleanup();
    }
  };
  const colourAt = (img: Buffer, x: number, y: number) => {
    const i = (Math.round(y * (H - 1)) * W + Math.round(x * (W - 1))) * 3;
    const px = [img[i]!, img[i + 1]!, img[i + 2]!];
    return Object.entries(RGB).sort(([, a], [, b]) => a.reduce((s, v, k) => s + Math.abs(v - px[k]!), 0) - b.reduce((s, v, k) => s + Math.abs(v - px[k]!), 0))[0]![0];
  };

  // full frame, the subject on the left: red, orange, yellow, green from the left edge, ~3.4 stripes in all
  const f = fillTransformForFocus(400, 300, W, H, { x: 0, y: 0.3, w: 0.2, h: 0.2 })!;
  const full = await still('wide.png', 400, 300, { scale: f.scale, scaleX: f.scale, scaleY: f.scale, x: f.x, y: f.y });
  const across = [0.05, 0.4, 0.7, 0.95].map((x) => colourAt(full, x, 0.5));
  assert.deepEqual(across, ['red', 'orange', 'yellow', 'green'], `zoomed once, from the left (${across})`);

  // the top row of a three-row split: the photo's top (red) and its full width; nothing drawn below the row
  const top = await still('tall.png', 300, 400, coverBox({ x: 0, y: 0, w: 1, h: 1 / 3 }, { width: 300, height: 400 }, { width: W, height: H }, { x: 0.3, y: 0, w: 0.4, h: 0.2 }));
  assert.equal(colourAt(top, 0.5, 0.03), 'red', 'the top of the photo, where the heads are');
  assert.equal(colourAt(top, 0.02, 0.2), colourAt(top, 0.98, 0.2), 'the row is filled edge to edge');
  assert.equal(colourAt(top, 0.5, 0.6), 'black', 'only the row is drawn');

  // the middle row with a 4:3 group: every stripe, the whole group
  const mid = await still('wide.png', 400, 300, coverBox({ x: 0, y: 1 / 3, w: 1, h: 1 / 3 }, { width: 400, height: 300 }, { width: W, height: H }, { x: 0, y: 0.2, w: 1, h: 0.6 }));
  assert.deepEqual([0.03, 0.97].map((x) => colourAt(mid, x, 0.5)), ['red', 'white'], 'from the first stripe to the last');

  // 2026-12-22: a shader transition keeps each shot's own framing. It drew them fitted only, so two 3:4 shots that fill
  // the frame had black bars above and below for its whole length.
  {
    const asset = { id: 'a', name: 'tall.png', kind: 'image' as const, src: '/media/uploads/tall.png', durationInFrames: 60, width: 300, height: 400 };
    const fill = fillTransformForFocus(300, 400, W, H, { x: 0.4, y: 0.4, w: 0.2, h: 0.2 })!;
    const shot = (id: string) => ({ id, track: 'V1', kind: 'image', name: id, src: asset.src, sourceAssetId: 'a', durationInFrames: 30, width: 300, height: 400, transform: { scale: fill.scale, scaleX: fill.scale, scaleY: fill.scale, x: fill.x, y: fill.y } });
    let h: History = { past: [], present: emptyProjectDoc(), future: [] };
    h = historyReduce(h, { type: 'addAsset', asset } as never);
    h = historyReduce(h, { type: 'batch', label: 'setup', actions: [{ type: 'setCanvas', width: W, height: H, fit: 'contain' }, { type: 'add', startFrame: 0, item: shot('i1') }, { type: 'add', startFrame: 30, item: shot('i2') }, { type: 'addTransition', transType: 'luma-blend', outgoingItemId: 'i1', incomingItemId: 'i2', durationInFrames: 12 }] } as never);
    const tl = activeTimeline(h.present);
    assert.equal(tl.transitions?.length, 1, 'the transition is on the timeline');
    const sub = await acceptExportSubmission({ state: { ...tl, assets: h.present.assets }, project: h.present, timelineId: tl.id, format: 'video', codec: 'h264' } as never);
    try {
      for (const s of await renderTimelineStills({ state: sub.plan.state, project: sub.plan.project, timelineId: sub.plan.timelineId, frames: [10, 32, 36] }) as Array<{ base64: string }>) {
        const img = execFileSync(ffmpegBin(), ['-v', 'error', '-i', 'pipe:0', '-vf', `scale=${W}:${H},format=rgb24`, '-f', 'rawvideo', '-'], { input: Buffer.from(s.base64, 'base64') });
        assert.deepEqual([0.03, 0.5, 0.97].map((y) => colourAt(img, 0.5, y)), ['red', 'green', 'blue'], 'full frame before, in and after the transition');
      }
    } finally {
      await sub.cleanup();
    }
  }
  console.log('coverBoxRender.verify: ok');
} finally {
  rmSync(work, { recursive: true, force: true });
}
