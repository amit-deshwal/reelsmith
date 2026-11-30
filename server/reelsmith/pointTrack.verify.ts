// RS-1290: the point tracker end to end on a made clip: a textured square moves right at a known speed over a noisy
// background and is gone after 2.5 s. Tracked both ways from 1 s, its centre must stay within 1.5% of the frame width of
// where it was drawn, and the track must be lost when the square goes. Runs the real helper (Apple Vision); skipped where
// there is none (not a Mac, no Command Line Tools).
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ffmpegBin } from '../media-binaries.ts';
import { smoothCentres } from '../../shared/reelsmith/pointTrack.ts';
import { trackHelper } from './pointTrackHelper.ts';
import { trackPoint, trackSize } from './pointTrack.ts';

assert.deepEqual(trackSize(2160, 3840), { w: 360, h: 640 });
assert.deepEqual(trackSize(1920, 1080), { w: 640, h: 360 });
assert.deepEqual(trackSize(200, 300), { w: 200, h: 300 }, 'never larger than the source');

const helper = await trackHelper();
if ('error' in helper) {
  console.log(`pointTrack.verify: skipped the tracker (${helper.error})`);
} else {
  const work = mkdtempSync(join(tmpdir(), 'rs-point-track-'));
  try {
    // 4 s, 720x1280, 30 fps; the square (a checker patch, 160 px) starts at x 100 and moves 120 px a second; gone at 2.5 s
    const clip = join(work, 'square.mp4');
    execFileSync(ffmpegBin(), ['-v', 'error', '-y',
      '-f', 'lavfi', '-i', 'color=c=0x406080:s=720x1280:r=30:d=4',
      '-f', 'lavfi', '-i', 'testsrc2=s=160x160:r=30:d=4',
      '-filter_complex', "[0]noise=alls=25:allf=t[bg];[bg][1]overlay=x='100+t*120':y=500:enable='lt(t,2.5)',format=yuv420p",
      '-c:v', 'libx264', '-crf', '18', clip]);
    const drawn = (t: number) => ({ x: (100 + t * 120 + 80) / 720, y: (500 + 80) / 1280 });
    const at = 1;
    const box = { x: (100 + at * 120) / 720, y: 500 / 1280, w: 160 / 720, h: 160 / 1280 };
    const r = await trackPoint({ file: clip, atSec: at, fromSec: 0, toSec: 3.5, box });
    let worst = 0;
    for (const c of smoothCentres(r)) worst = Math.max(worst, Math.abs(c.x - drawn(c.t).x), Math.abs(c.y - drawn(c.t).y) * 1280 / 720);
    assert.ok(worst < 0.015, `the square's centre off by ${(worst * 100).toFixed(1)}% of the frame width`);
    const kept = r.samples.filter((s) => s.box);
    assert.ok(kept[0]!.t < 0.1, `tracked back to the start (from ${kept[0]!.t.toFixed(2)} s)`);
    assert.ok(r.lostAfter !== undefined && r.lostAfter >= 2.45 && r.lostAfter <= 2.75, `lost when the square goes (at ${r.lostAfter})`);
    assert.ok(r.lostBefore === undefined);
    console.log(`pointTrack.verify: ok (worst ${(worst * 100).toFixed(2)}%, lost at ${r.lostAfter!.toFixed(2)} s, ${r.ms} ms)`);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}
