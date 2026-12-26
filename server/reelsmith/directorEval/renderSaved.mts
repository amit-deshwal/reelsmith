// Exports a reel saved in a dev profile (an agent run's result) without opening the app.
//   node --import tsx server/reelsmith/directorEval/renderSaved.mts <profile dir> <project id> <out.mp4>
import { encodeForInstagram } from '../instagramEncode.ts';
import { REEL_PRESETS } from '../../../shared/reelsmith/instagramPreset.ts';
import { execFileSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { activeTimeline } from '../../../src/editor/types.ts';
import { withPersonMattes } from '../../../src/reelsmith/personMattes.ts';
import { personMatteFor } from '../personMatte.ts';
import { acceptExportSubmission } from '../../plugins/export-submission.ts';
import { h264RenderOptions, renderTimeline, setUploadsDirProvider } from '../../plugins/export-rendering.ts';
import { withExportPermit } from '../../plugins/export-runtime.ts';
import { seedKeystore } from '../../keystore.ts';
import { holdHeavyLock } from '../heavyLock.mjs';

const [profile, id, out] = process.argv.slice(2);
if (!profile || !id || !out || !/^[\w-]+$/.test(id)) throw new Error('usage: renderSaved.mts <profile dir> <project id> <out.mp4>');
await holdHeavyLock('renderSaved');
const media = join(profile, 'media', 'uploads');
setUploadsDirProvider(() => media);
seedKeystore({ MEDIA_DIR: media });
const doc = JSON.parse(execFileSync('sqlite3', ['-readonly', join(profile, 'project-store-v1.sqlite3'), `select v from kv where k='project:${id}'`], { maxBuffer: 1 << 28 }).toString());
const tl = activeTimeline(doc);
const matte = async (_url: string, init: RequestInit) => {
  const q = JSON.parse(String(init.body)) as { src: string; fromSec: number; toSec: number; rate: number };
  const r = await personMatteFor(join(media, decodeURIComponent(q.src.replace('/media/uploads/', ''))), q.fromSec, q.toSec, q.rate);
  return { ok: true, json: async () => ('error' in r ? { available: false } : { available: true, src: `/media/uploads/${encodeURIComponent(r.name)}` }) };
};
const project = await withPersonMattes(doc, matte), state = await withPersonMattes({ ...tl, assets: doc.assets }, matte);
const raw = `${resolve(out)}.raw.mp4`;
const submission = await acceptExportSubmission({ state, project, timelineId: tl.id, format: 'video', codec: 'h264', resolution: '1080p' } as never);
try {
  const p = submission.plan;
  await withExportPermit(async () => renderTimeline({ state: p.state, project: p.project, timelineId: p.timelineId, outputLocation: raw, codec: p.media.codec, frameRange: p.frameRange, scale: p.scale, videoBitrate: p.videoBitrate, ...(await h264RenderOptions(p.media.codec, { preferSpeed: true })) }));
  // the app's Instagram export levels the sound the same way (a mastered song alone is ~4 dB over Instagram's -14 LUFS)
  await encodeForInstagram(raw, resolve(out), Object.values(REEL_PRESETS)[0]!, { copyVideo: true });
  rmSync(raw, { force: true });
} finally { await submission.cleanup(); }
process.exit(0);
