// RS-1274: the person matte pre-pass end to end. A stand-in helper (OPENCHATCUT_MATTE) writes each frame's brightness as
// its matte, on a clip whose brightness counts its frames, so the saved tile of frame i must be the source at i / rate.
// Chunks are made only for the span asked, kept, made again when the source changes, and served by the route. Then,
// on a Mac, the real helper (Apple Vision) runs once on the same clip.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdtempSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { ffmpegBin } from '../media-binaries.ts';
import { seedKeystore } from '../keystore.ts';
import { matteChunkName, matteTile } from '../../shared/reelsmith/personMatte.ts';
import { chunkAtlas, personMatteFor } from './personMatte.ts';
import { resetPersonMatteHelper } from './personMatteHelper.ts';
import { reelsmithAnalyzePlugin } from './analyze-plugin.ts';
import { loadSharp } from './depthMap.ts';

// chunk atlases: tile i at column i % 8, row i / 8; a short last chunk leaves the rest black
{
  const tiles = Array.from({ length: 10 }, (_, i) => new Uint8Array(4 * 2).fill(i + 1));
  const { data, width, height } = chunkAtlas(tiles, 4, 2);
  assert.deepEqual([width, height], [32, 16]);
  assert.equal(data[0], 1);
  assert.equal(data[7 * 4], 8, 'tile 7 ends the first row');
  assert.equal(data[2 * width], 9, 'tile 8 starts the second row');
  assert.equal(data[2 * width + 4], 10);
  assert.equal(data[4 * width], 0, 'no tile 16');
}

const work = mkdtempSync(join(tmpdir(), 'rs-person-matte-'));
const saved = process.env.OPENCHATCUT_MATTE;
try {
  // 4 s at 30 fps (120 frames), 180x320, each frame as bright as its number (luma 16 + 1.5 n)
  const clip = join(work, 'count.mp4');
  execFileSync(ffmpegBin(), ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=black:s=180x320:r=30:d=4',
    '-vf', "geq=lum='16+N*1.5':cb=128:cr=128,format=yuv420p", '-c:v', 'libx264', '-qp', '0', '-color_range', 'tv', clip]);
  const fake = join(work, 'fake-matte.mjs');
  writeFileSync(fake, `#!${process.execPath}
// stand-in for rs-matte: each matte is filled with its frame's mean blue
const [w, h, ow, oh] = process.argv.slice(2).map(Number);
if (process.argv[2] === '--probe') { console.log('{"supported":true}'); process.exit(0); }
const size = w * h * 4;
let buf = Buffer.alloc(0);
process.stdin.on('data', (c) => {
  buf = Buffer.concat([buf, c]);
  while (buf.length >= size) {
    let sum = 0;
    for (let i = 0; i < size; i += 4) sum += buf[i];
    process.stdout.write(Buffer.alloc(ow * oh, Math.round(sum / (w * h))));
    buf = buf.subarray(size);
  }
});
`);
  chmodSync(fake, 0o755);
  process.env.OPENCHATCUT_MATTE = fake;
  resetPersonMatteHelper();
  const sharp = await loadSharp();
  const tileValue = async (index: string, frame: number) => {
    const meta = JSON.parse(execFileSync('cat', [index]).toString());
    const t = matteTile(meta, frame);
    const { data, info } = await sharp(matteChunkName(index, t.chunk)).raw().toBuffer({ resolveWithObject: true });
    return data[((t.y + (t.h >> 1)) * info.width + t.x + (t.w >> 1)) * info.channels]!;
  };
  // what each frame looks like decoded straight through (frame n of the whole clip), as the stand-in sees it
  const raw = execFileSync(ffmpegBin(), ['-v', 'error', '-i', clip, '-vf', 'format=bgra', '-f', 'rawvideo', 'pipe:1'], { maxBuffer: 1 << 30 });
  const frameBytes = 180 * 320 * 4;
  const reference = Array.from({ length: raw.length / frameBytes }, (_, n) => {
    let sum = 0;
    for (let i = n * frameBytes; i < (n + 1) * frameBytes; i += 4) sum += raw[i]!;
    return Math.round(sum / (180 * 320));
  });
  assert.equal(reference.length, 120);
  const expect = (frame: number) => reference[frame]!;

  // a span inside the first chunk makes only that chunk
  const a = await personMatteFor(clip, 0.5, 1.5, 30);
  assert.ok(!('error' in a), JSON.stringify(a));
  assert.equal(a.name, 'count.mp4.matte-r30.json');
  assert.deepEqual([a.meta.rate, a.meta.frames, a.meta.tileWidth, a.meta.tileHeight], [30, 120, 288, 512]);
  assert.deepEqual(a.made, [0]);
  const index = join(work, a.name);
  for (const f of [0, 1, 15, 45, 63]) assert.ok(Math.abs(await tileValue(index, f) - expect(f)) <= 1, `frame ${f}: ${await tileValue(index, f)} vs ${expect(f)}`);
  const chunk0 = statSync(matteChunkName(index, 0)).mtimeMs;

  // the rest of the clip adds chunk 1 (frames 64-119: the source from 64/30 s, decoded from there), chunk 0 is kept
  const b = await personMatteFor(clip, 2.5, 3.96, 30);
  assert.ok(!('error' in b));
  assert.deepEqual(b.made, [1]);
  assert.deepEqual(b.meta.chunks, [0, 1]);
  assert.equal(statSync(matteChunkName(index, 0)).mtimeMs, chunk0);
  for (const f of [64, 65, 100, 119]) assert.ok(Math.abs(await tileValue(index, f) - expect(f)) <= 1, `frame ${f}: ${await tileValue(index, f)} vs ${expect(f)}`);

  // asked again: nothing made
  const c = await personMatteFor(clip, 0, 3.9, 30);
  assert.ok(!('error' in c));
  assert.deepEqual(c.made, []);

  // a 15-a-second rate takes every other frame; a rate above the source's is the source's
  const half = await personMatteFor(clip, 0, 3.9, 15);
  assert.ok(!('error' in half));
  assert.equal(half.name, 'count.mp4.matte-r15.json');
  assert.equal(half.meta.frames, 60);
  for (const f of [0, 10, 59]) assert.ok(Math.abs(await tileValue(join(work, half.name), f) - expect(2 * f)) <= 1, `15/s frame ${f}`);
  const over = await personMatteFor(clip, 0, 1, 60);
  assert.ok(!('error' in over));
  assert.equal(over.meta.rate, 30);
  assert.deepEqual(over.made, []);

  // a changed source makes its mattes again
  const later = new Date(Date.now() + 5000);
  utimesSync(clip, later, later);
  const d = await personMatteFor(clip, 0.5, 1, 30);
  assert.ok(!('error' in d));
  assert.deepEqual(d.made, [0]);
  assert.deepEqual(d.meta.chunks, [0], 'the old chunks no longer count');

  // the route: a span of an upload, its index src; without a helper { available: false }
  seedKeystore({ MEDIA_DIR: work });
  const handlers = new Map<string, (req: IncomingMessage, res: ServerResponse) => Promise<void>>();
  reelsmithAnalyzePlugin().configureServer!({ middlewares: { use: (path: string, h: never) => handlers.set(path, h) }, config: { logger: { error: () => {} } } } as never, undefined as never);
  const post = async (body: unknown) => {
    const req = Readable.from([Buffer.from(JSON.stringify(body))]) as unknown as IncomingMessage;
    req.method = 'POST';
    req.headers = { 'content-type': 'application/json' };
    let status = 0, text = '';
    const res = { statusCode: 200, setHeader() {}, writeHead(s: number) { status = s; return res; }, end(t: string) { text = t; if (!status) status = res.statusCode; } } as unknown as ServerResponse;
    await handlers.get('/api/reelsmith/person-matte')!(req, res);
    return { status, body: JSON.parse(text) as Record<string, unknown> };
  };
  const ok = await post({ src: '/media/uploads/count.mp4', fromSec: 0, toSec: 1, rate: 30 });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.deepEqual([ok.body.available, ok.body.src, ok.body.rate], [true, '/media/uploads/count.mp4.matte-r30.json', 30]);
  assert.equal((await post({ src: '/media/uploads/count.mp4', fromSec: 2, toSec: 1 })).status, 400);
  assert.equal((await post({ src: '/elsewhere/count.mp4', fromSec: 0, toSec: 1 })).status, 400);
  process.env.OPENCHATCUT_MATTE = 'off';
  resetPersonMatteHelper();
  const off = await post({ src: '/media/uploads/count.mp4', fromSec: 0, toSec: 1, rate: 30 });
  assert.equal(off.body.available, false);
  assert.match(String(off.body.reason), /turned off/);

  // the real helper (Apple Vision) on this clip: no person, so an empty matte, and quick
  if (process.platform === 'darwin') {
    if (saved === undefined) delete process.env.OPENCHATCUT_MATTE; else process.env.OPENCHATCUT_MATTE = saved;
    resetPersonMatteHelper();
    const real = await personMatteFor(clip, 0, 1, 30, join(work), 'real.mp4');
    if ('error' in real) console.log(`personMatte.verify: real helper skipped (${real.error})`);
    else {
      assert.deepEqual(real.made, [0]);
      assert.equal(await tileValue(join(work, real.name), 10), 0, 'nobody in a grey frame');
    }
  }
} finally {
  if (saved === undefined) delete process.env.OPENCHATCUT_MATTE; else process.env.OPENCHATCUT_MATTE = saved;
  rmSync(work, { recursive: true, force: true });
}
console.log('personMatte.verify: ok');
