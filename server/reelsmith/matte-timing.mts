// RS-1274: export timing for person-matte effects. Builds a reel of 5 s shots from the given clips (1080x1920, 30 fps),
// every other shot (and the first) with a cut-out effect, and exports it through the app's export renderer. With
// --mattes the clips carry Apple Vision mattes first (as the app's export fills them in); without, the effects segment
// each frame with MediaPipe in the renderer. --sheet=<out.jpg> also renders a contact sheet of stills of every effect shot.
//   node --import tsx server/reelsmith/matte-timing.mts <out.mp4> <clip> [clip ...] [--mattes] [--sheet=out.jpg] [--shot=5]
//     [--fx=sticker,blackout] [--region=background] [--all] [--in=0,10.5,...] [--detect=1] [--plain]
// --fx: the effects in turn (default five cut-outs); --region keeps them to the person or the background (blackout with
// --region=background shows the matte itself); --all puts one on every shot; --in: where each clip starts (seconds);
// --plain: no effects (the reel's own cost). OPENCHATCUT_MATTE=off with --mattes checks the fallback.
import { execFileSync } from 'node:child_process';
import { copyFileSync, linkSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import { ffmpegBin, ffprobeBin } from '../media-binaries.ts';
import { emptyProjectDoc } from '../../src/app/appShell.ts';
import { historyReduce, type History } from '../../src/editor/reduce.ts';
import { activeTimeline, type MediaAsset } from '../../src/editor/types.ts';
import { acceptExportSubmission } from '../plugins/export-submission.ts';
import { h264RenderOptions, renderTimeline, setUploadsDirProvider } from '../plugins/export-rendering.ts';
import { withExportPermit } from '../plugins/export-runtime.ts';
import { seedKeystore } from '../keystore.ts';
import { renderTimelineStills } from '../../remotion/render.mjs';
import { withPersonMattes } from '../../src/reelsmith/personMattes.ts';
import { personMatteFor } from './personMatte.ts';
import { holdHeavyLock } from './heavyLock.mjs';

const args = process.argv.slice(2);
const flags = Object.fromEntries(args.filter((a) => a.startsWith('--')).map((a) => { const [k, v] = a.slice(2).split('='); return [k!, v ?? '1']; }));
const pos = args.filter((a) => !a.startsWith('--'));
const outArg = pos[0] ? resolve(pos[0]) : '';
const clips = pos.slice(1).map((c) => resolve(c));
if (!outArg || !clips.length) throw new Error('usage: matte-timing.mts <out.mp4> <clip> [clip ...] [--mattes] [--sheet=out.jpg]');
await holdHeavyLock('matte-timing');
const FPS = 30;
const SHOT = Math.round(Number(flags.shot ?? 5) * FPS);
const EFFECTS = flags.fx ? flags.fx.split(',').map((x) => `builtin:fx-${x}`) : ['builtin:fx-mixmedia-cutout', 'builtin:fx-subject-pop', 'builtin:fx-double-exposure', 'builtin:fx-glass-person', 'builtin:fx-sticker'];
const work = mkdtempSync(join(tmpdir(), 'rs-matte-timing-'));
const media = join(work, 'media');
mkdirSync(media);
setUploadsDirProvider(() => media);
seedKeystore({ MEDIA_DIR: media });

const assets: MediaAsset[] = clips.map((clip, i) => {
  const safe = `c${i}${extname(clip).toLowerCase()}`;
  try { linkSync(clip, join(media, safe)); } catch { copyFileSync(clip, join(media, safe)); }
  const p = JSON.parse(execFileSync(ffprobeBin(), ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', clip]).toString());
  const v = p.streams.find((s: { codec_type: string }) => s.codec_type === 'video');
  const rot = Math.abs(Number(v.side_data_list?.find((d: { rotation?: number }) => d.rotation !== undefined)?.rotation ?? 0));
  const [w, h] = rot === 90 || rot === 270 ? [v.height, v.width] : [v.width, v.height];
  return { id: `a${i}`, name: `clip${i}`, kind: 'video', src: `/media/uploads/${safe}`, durationInFrames: Math.floor(Number(p.format.duration) * FPS), width: w, height: h } as MediaAsset;
});

let hist: History = { past: [], present: emptyProjectDoc(), future: [] };
for (const asset of assets) hist = historyReduce(hist, { type: 'addAsset', asset } as never);
hist = historyReduce(hist, { type: 'setCanvas', width: 1080, height: 1920, fit: 'cover' } as never);
const inSec = (flags.in ?? '').split(',').map(Number);
const shots = assets.map((asset, i) => ({ id: `v${i}`, asset, start: i * SHOT, fx: flags.all || i % 2 === 0 || i === assets.length - 1 ? EFFECTS[(i / 2 | 0) % EFFECTS.length]! : null }));
for (const s of shots) {
  const srcIn = Math.round((inSec[Number(s.id.slice(1))] || 0) * FPS);
  const len = Math.min(SHOT, s.asset.durationInFrames - srcIn);
  hist = historyReduce(hist, { type: 'add', startFrame: s.start, item: { id: s.id, track: 'V1', kind: 'video', name: s.asset.name, src: s.asset.src, durationInFrames: len, sourceAssetId: s.asset.id, srcInFrame: srcIn } } as never);
  if (s.fx && !flags.plain) hist = historyReduce(hist, { type: 'setEffects', id: s.id, effects: [{ id: `fx_${s.id}`, assetId: s.fx, overrides: flags.detect ? { detect: Number(flags.detect) } : {}, ...(flags.region ? { mix: { region: flags.region } } : {}) }], defs: [] } as never);
}
const doc = hist.present;
const tl = activeTimeline(doc);
console.log(`${shots.length} shots, ${shots.filter((s) => s.fx).length} with a cut-out effect: ${shots.map((s) => s.fx?.replace('builtin:fx-', '') ?? '-').join(', ')}`);

let state: unknown = { ...tl, assets: doc.assets };
let project: unknown = doc;
const started = performance.now();
if (flags.mattes) {
  const fetcher = async (_url: string, init: RequestInit) => {
    const req = JSON.parse(String(init.body)) as { src: string; fromSec: number; toSec: number; rate: number };
    const r = await personMatteFor(join(media, decodeURIComponent(req.src.replace('/media/uploads/', ''))), req.fromSec, req.toSec, req.rate);
    if ('error' in r) return { ok: true, json: async () => ({ available: false, reason: r.error }) };
    return { ok: true, json: async () => ({ available: true, src: `/media/uploads/${encodeURIComponent(r.name)}` }) };
  };
  [state, project] = await Promise.all([withPersonMattes(state, fetcher), withPersonMattes(project, fetcher)]);
  console.log(`mattes: ${((performance.now() - started) / 1000).toFixed(1)} s`);
}
const submission = await acceptExportSubmission({ state, project, timelineId: tl.id, format: 'video', codec: 'h264', resolution: '1080p' } as never);
try {
  const p = submission.plan;
  const renderStart = performance.now();
  const opts = await h264RenderOptions(p.media.codec, { preferSpeed: true });
  await withExportPermit(() => renderTimeline({ state: p.state, project: p.project, timelineId: p.timelineId, outputLocation: outArg, codec: p.media.codec, frameRange: p.frameRange, scale: p.scale, videoBitrate: p.videoBitrate, ...opts }));
  console.log(`render: ${((performance.now() - renderStart) / 1000).toFixed(1)} s; total ${((performance.now() - started) / 1000).toFixed(1)} s`);
  if (flags.sheet) {
    const frames = shots.filter((s) => s.fx).map((s) => s.start + Math.round(SHOT / 2));
    const r = await renderTimelineStills({ state: p.state, project: p.project, timelineId: p.timelineId, frames }) as Array<{ frame: number; base64: string }>;
    const files = r.map((x, i) => { const f = join(work, `s${i}.jpg`); writeFileSync(f, Buffer.from(x.base64, 'base64')); return f; });
    execFileSync(ffmpegBin(), ['-y', '-v', 'error', ...files.flatMap((f) => ['-i', f]), '-filter_complex', `${files.map((_, k) => `[${k}:v]scale=360:-2[s${k}]`).join(';')};${files.map((_, k) => `[s${k}]`).join('')}hstack=inputs=${files.length}`, '-frames:v', '1', resolve(flags.sheet)]);
    console.log(`sheet: ${resolve(flags.sheet)} (frames ${frames.join(', ')})`);
  }
} finally {
  await submission.cleanup();
  rmSync(work, { recursive: true, force: true });
}
