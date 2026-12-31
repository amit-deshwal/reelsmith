// RS-1320: a shot plan (shared/reelsmith/shotPlan.ts) built and exported headlessly, through the app's own steps.
//   node --import tsx server/reelsmith/shots-reel.mts <clips folder> <song file> <plan.json> <out.mp4>
// Clips are "#n@seconds", numbered in the folder's sorted order (videos and photos). RS_WORK keeps the masks between runs.
import { encodeForInstagram } from './instagramEncode.ts';
import { REEL_PRESETS } from '../../shared/reelsmith/instagramPreset.ts';
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, linkSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, extname, join, resolve } from 'node:path';
import { ffmpegBin, ffprobeBin } from '../media-binaries.ts';
import { HDR_TO_SDR_FILTERS } from '../media-normalization.ts';
import { parseShotPlan } from '../../shared/reelsmith/shotPlan.ts';
import { emptyProjectDoc } from '../../src/app/appShell.ts';
import { historyReduce, type History } from '../../src/editor/reduce.ts';
import { activeTimeline, type MediaAsset } from '../../src/editor/types.ts';
import { acceptExportSubmission } from '../plugins/export-submission.ts';
import { h264RenderOptions, renderTimeline, setUploadsDirProvider } from '../plugins/export-rendering.ts';
import { withExportPermit } from '../plugins/export-runtime.ts';
import { seedKeystore } from '../keystore.ts';
import { analyzeBeats, beatsFromModel, decodeMono } from './beatDetect.ts';
import { CHROMA_HOP_SEC, chromaFrames } from './songChroma.ts';
import { extractClipFeatures } from './clipFeatures.ts';
import { cachedStructure } from './songStructure.ts';
import { bindTracks } from '../../src/reelsmith/trackBinding.ts';
import { withPersonMattes } from '../../src/reelsmith/personMattes.ts';
import { personMatteFor } from './personMatte.ts';
import { buildShots } from '../../src/reelsmith/shots/buildShots.ts';
import { objectTracks } from './objectTrack.ts';
import { clipFaces } from './facePeople.ts';
import { facesTogether, sidewaysSpans, type ClipFaces, type FacesTogether } from '../../shared/reelsmith/facePeople.ts';
import { smoothSlowSpan } from './smoothSlow.ts';
import { steadyWithShake } from './stabilize.ts';
import type { PeopleFinder } from '../../src/reelsmith/director/aimMarkers.ts';
import type { ShotLooker } from '../../src/reelsmith/captionPlace.ts';
import { faceMoments, groupEndings, groupMoments, meanOf } from '../../src/reelsmith/shots/shotEnding.ts';
import { readableMotion } from '../../src/reelsmith/director/stillShots.ts';
import { holdHeavyLock } from './heavyLock.mjs';

const FPS = 30;
const [folderArg, songArg, planArg, outArg] = process.argv.slice(2);
if (!folderArg || !songArg || !planArg || !outArg) throw new Error('usage: shots-reel.mts <clips folder> <song file> <plan.json> <out.mp4>');
await holdHeavyLock('shots-reel');
const media = resolve(process.env.RS_WORK ?? join(tmpdir(), `rs-shots-${process.pid}`));
mkdirSync(media, { recursive: true });
setUploadsDirProvider(() => media);
seedKeystore({ MEDIA_DIR: media });
const t0 = Date.now(), lap = (what: string) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)} s] ${what}`);

const probe = (file: string) => JSON.parse(execFileSync(ffprobeBin(), ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', file], { maxBuffer: 1 << 26 }).toString());
const link = (file: string, safe: string) => { const to = join(media, safe); if (existsSync(to)) return; try { linkSync(file, to); } catch { copyFileSync(file, to); } };
const folder = resolve(folderArg);
const assets: MediaAsset[] = readdirSync(folder).filter((f) => /\.(mov|mp4|m4v|jpe?g|png)$/i.test(f)).sort().map((f, i) => {
  const safe = `c${i}${extname(f).toLowerCase()}`;
  link(join(folder, f), safe);
  const p = probe(join(folder, f));
  const v = p.streams.find((s: { codec_type: string }) => s.codec_type === 'video');
  const rot = Math.abs(Number(v.side_data_list?.find((d: { rotation?: number }) => d.rotation !== undefined)?.rotation ?? 0));
  const [w, h] = rot === 90 || rot === 270 ? [v.height, v.width] : [v.width, v.height];
  const image = /\.(jpe?g|png)$/i.test(f);
  return { id: `clip${i + 1}`, name: f, kind: image ? 'image' : 'video', src: `/media/uploads/${safe}`, durationInFrames: image ? 150 : Math.floor(Number(p.format.duration) * FPS), width: w, height: h } as MediaAsset;
});
const songFile = resolve(songArg), songName = `song${extname(songFile).toLowerCase()}`;
link(songFile, songName);
const song = { id: 'song', name: basename(songFile), kind: 'audio', src: `/media/uploads/${songName}`, durationInFrames: Math.floor(Number(probe(songFile).format.duration) * FPS) } as MediaAsset;
const fileOf = (src: string) => join(media, decodeURIComponent(src.replace('/media/uploads/', '')));
const upload = (name: string) => `/media/uploads/${encodeURIComponent(name)}`;

const raw = JSON.parse(readFileSync(resolve(planArg), 'utf8')) as { shots: Array<{ clip: string }>; layers?: Array<{ clip: string }> };
for (const s of [...raw.shots, ...(raw.layers ?? [])]) s.clip = s.clip.replace(/^#(\d+)/, 'clip$1');
const parsed = parseShotPlan({ ...raw, music: 'song' });
if (!parsed.ok) throw new Error(parsed.errors.join('; '));
lap(`${assets.length} clips read`);
// RS-1328: the friends in each clip; the light of the ones whose features an earlier run kept
const together: FacesTogether = {}, seen = new Map<string, ClipFaces>(), sideways: Record<string, Array<[number, number]>> = {};
for (const a of assets) if (a.kind === 'video') {
  const faces = await clipFaces(fileOf(a.src), a.id), t = facesTogether(faces), turned = sidewaysSpans(faces);
  seen.set(a.src, faces);
  if (t) together[a.id] = t;
  if (turned.length) sideways[a.id] = turned;
}
// the app finds people in the page; here they are the faces read above, at the nearest look, each with a body under it
const findPeople: PeopleFinder = async (shot) => {
  const read = seen.get(shot.src);
  if (!read) return [];
  const near = read.faces.filter((f) => Math.abs(f.t - shot.sec) <= read.step * 0.75), at = near.sort((a, b) => Math.abs(a.t - shot.sec) - Math.abs(b.t - shot.sec))[0]?.t;
  return near.filter((f) => f.t === at).map(({ box: [x, y, w, h] }) => { const left = Math.max(0, x - w), top = Math.max(0, y - h * 0.3); return { x: left, y: top, w: Math.min(1 - left, w * 3), h: 1 - top, score: 1, face: { x, y, w, h } }; });
};
const hdr = new Map<string, boolean>();
const look: ShotLooker = async (shot) => {
  const file = fileOf(shot.src);
  if (!hdr.has(file)) hdr.set(file, ['arib-std-b67', 'smpte2084'].includes(probe(file).streams.find((s: { codec_type: string }) => s.codec_type === 'video')?.color_transfer));
  const w = 360, h = Math.round((360 * shot.height) / shot.width / 2) * 2;
  const data = execFileSync(ffmpegBin(), ['-v', 'error', ...(shot.kind === 'video' ? ['-ss', String(shot.sec)] : []), '-i', file, '-frames:v', '1',
    '-vf', [`scale=${w}:${h}`, ...(hdr.get(file) ? HDR_TO_SDR_FILTERS : []), 'format=rgba'].join(','), '-f', 'rawvideo', '-'], { maxBuffer: 1 << 26 });
  return { people: await findPeople(shot), hands: [], pixels: { width: w, height: h, data } };
};
const read = (id: string) => { const a = assets.find((x) => x.id === id)!, kept = `${fileOf(a.src)}.features-${FPS}.json`; return existsSync(kept) ? JSON.parse(readFileSync(kept, 'utf8')) : undefined; };
const lightOf = (id: string, from: number, to: number) => meanOf(read(id)?.lightCurve, from, to);
const groups = { together, endings: groupEndings(groupMoments(together, lightOf)), faces: faceMoments(together, lightOf, (id, from, to) => { const c = read(id)?.motionCurve; return meanOf(c && { ...c, values: c.values.map(readableMotion) }, from, to); }) };
lap(`the group is together in ${groups.endings.map((g) => `${g.clip}@${g.start} (${g.faces})`).join(', ') || 'no clip'}; faces ${groups.faces.slice(0, 12).map((m) => `${m.clip}@${m.at}`).join(' ')}`);
const built = await buildShots({
  smoothSlow: async (src, startSec, rate, frames, fps) => {
    const r = await smoothSlowSpan(fileOf(src), startSec, rate, frames, fps);
    return 'skipped' in r ? r : { src: upload(r.name), width: r.width, height: r.height, frames: r.frames };
  },
  stabilize: async (src, startSec, seconds) => {
    const r = await steadyWithShake(fileOf(src), startSec, seconds);
    if (!r) return { skipped: 'this ffmpeg has no vidstab' };
    return { src: upload(r.name), width: r.width, height: r.height, frames: r.frames, fps: r.fps, startSec: r.startSec, ...(r.before !== undefined ? { before: r.before } : {}), ...(r.after !== undefined ? { after: r.after } : {}) };
  },
  // read once per clip and kept with the masks: it was 47 s of every run
  clipFeatures: async (a, fps) => {
    const kept = `${fileOf(a.src)}.features-${fps}.json`;
    if (existsSync(kept)) return JSON.parse(readFileSync(kept, 'utf8'));
    const got = await extractClipFeatures(fileOf(a.src), a.id, fps, { maxSec: 90 });
    writeFileSync(kept, JSON.stringify(got));
    return got;
  },
  musicGrid: async (a) => {
    const pcm = await decodeMono(fileOf(a.src));
    const structure = cachedStructure(fileOf(a.src));
    const g = (structure?.beats && structure.downbeats ? beatsFromModel(pcm, structure.beats, structure.downbeats) : null) ?? analyzeBeats(pcm);
    return g ? { durationSec: g.durationSec, beatTimesSec: g.beatTimesSec, beatsPerBar: 4, downbeatIndex: g.downbeatIndex, loudestStartSec: g.loudestStartSec, energyPerBeat: g.energyPerBeat, chroma: { hopSec: CHROMA_HOP_SEC, frames: chromaFrames(pcm) }, ...(structure ? { structure } : {}) } : null;
  },
}, async (requests) => {
  lap(`finding ${requests.map((r) => `"${r.phrase}"`).join(', ')}`);
  const got = await objectTracks(requests, (src) => ({ file: fileOf(src) }), upload);
  got.forEach((t, i) => console.log(`  "${requests[i]!.phrase}": ${'error' in t ? t.error : `sure ${t.score}, box ${t.boxes.find(Boolean)!.map((v) => v.toFixed(2)).join(' ')}, fill ${t.fill}`}`));
  return got;
}, { plan: parsed.plan, assets: [...assets, song], fps: FPS, seed: 7, groups, findPeople, look, sideways });
console.log(`stages (ms): ${JSON.stringify(built.report.ms)}`);
for (const m of built.messages) console.log(`note: ${m}`);
lap(`built ${built.report.seconds.toFixed(1)} s from song second ${built.report.musicStartSec.toFixed(2)}: ${built.report.joins.map((j) => `${j.shot} ${j.type}`).join(', ')}`);
let h: History = { past: [], present: emptyProjectDoc(), future: [] };
h = historyReduce(h, { type: 'batch', label: 'pool', actions: [...assets, song].map((asset) => ({ type: 'addAsset', asset })) } as never);
h = historyReduce(h, bindTracks(built.action, activeTimeline(h.present)));
const doc = h.present, tl = activeTimeline(doc);
const matte = async (_url: string, init: RequestInit) => {
  const req = JSON.parse(String(init.body)) as { src: string; fromSec: number; toSec: number; rate: number };
  const r = await personMatteFor(fileOf(req.src), req.fromSec, req.toSec, req.rate);
  return { ok: true, json: async () => ('error' in r ? { available: false } : { available: true, src: upload(r.name) }) };
};
const state = await withPersonMattes({ ...tl, assets: doc.assets }, matte), project = await withPersonMattes(doc, matte);
const unlevelled = `${resolve(outArg)}.raw.mp4`;
const submission = await acceptExportSubmission({ state, project, timelineId: tl.id, format: 'video', codec: 'h264', resolution: process.env.RS_RES ?? '1080p' } as never);
try {
  const p = submission.plan;
  await withExportPermit(async () => renderTimeline({ state: p.state, project: p.project, timelineId: p.timelineId, outputLocation: unlevelled, codec: p.media.codec, frameRange: p.frameRange, scale: p.scale, videoBitrate: p.videoBitrate, ...(await h264RenderOptions(p.media.codec, { preferSpeed: true })) }));
  // the app's Instagram export levels the sound the same way (a mastered song alone is ~4 dB over Instagram's -14 LUFS)
  await encodeForInstagram(unlevelled, resolve(outArg), Object.values(REEL_PRESETS)[0]!, { copyVideo: true });
  rmSync(unlevelled, { force: true });
} finally { await submission.cleanup(); }
lap(`exported ${resolve(outArg)}`);
process.exit(0);
