// RS-1292: V11. The verdict on the helper's report, then (on a Mac) the helper itself on a file ffmpeg decodes cleanly
// but AVFoundation cannot: the parameter sets also travel in the stream (dump_extra), and the copy in the MP4's avcC is
// garbled, which is the shape of a file that passes every ffmpeg check and freezes in QuickTime.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { REEL_PRESETS } from '../../shared/reelsmith/instagramPreset.ts';
import { appleDecodeCheck, appleDecodeHelper, appleDecodeVerdict, type AppleDecodeReport } from './appleDecode.ts';
import { validateReel } from './exportValidate.ts';
import { finalizeForInstagram } from './instagramFinalize.ts';

const base: AppleDecodeReport = {
  playable: true, decodable: true, frames: 90, firstPts: 0, lastPts: 2.9667, gaps: [], backwards: 0,
  audioSeconds: 3, slowestSec: 0.01, slowAt: 1, error: '',
};
const v = (r: Partial<AppleDecodeReport>, audioSeconds: number | 'none' = 3) =>
  appleDecodeVerdict({ ...base, ...r }, { frames: 90, ...(audioSeconds === 'none' ? {} : { audioSeconds }) });

assert.equal(v({}).status, 'PASS');
assert.match(v({}).detail, /all 90 frames and the sound/);
assert.match(v({}, 'none').detail, /all 90 frames\)/);
const err = v({ error: 'Cannot Decode (-11821)', frames: 0, lastPts: -1 });
assert.equal(err.status, 'FAIL');
assert.match(err.detail, /Cannot Decode.*0 of 90/);
assert.doesNotMatch(err.detail, /stops after/, 'nothing decoded: no stop time');
assert.match(v({ error: 'x', frames: 40, lastPts: 1.3 }).detail, /40 of 90 frames, stops after 1\.30 s/);
assert.match(v({ frames: 60, lastPts: 1.97 }).detail, /60 of 90/);
assert.equal(v({ playable: false }).status, 'FAIL');
assert.match(v({ gaps: [[1.5, 3], [2, 1]] }).detail, /4 frames missing after 1\.50 s, 2\.00 s/);
assert.match(v({ backwards: 1 }).detail, /1 frame out of order/);
assert.match(v({ audioSeconds: 1.2 }).detail, /sound stops at 1\.20 s of 3\.00 s/);
assert.equal(v({ audioSeconds: 2.95 }).status, 'PASS', 'AAC frame rounding is not a stop');
assert.equal(v({ audioSeconds: 0 }, 'none').status, 'PASS', 'no audio expected');
const slow = v({ slowestSec: 0.8, slowAt: 2.1 });
assert.equal(slow.status, 'WARN');
assert.match(slow.detail, /2\.10 s took 0\.80 s/);

/** Garbles the SPS inside the first avcC box (same length, so every offset in the file stays right). */
function garbleAvcC(src: string, out: string) {
  const d = readFileSync(src);
  const at = d.indexOf('avcC', 0, 'latin1');
  assert.ok(at > 0, 'the file has an avcC box');
  const p = at + 4;
  const spsLen = d.readUInt16BE(p + 6);
  for (let k = 6; k < spsLen; k++) d[p + 8 + k]! ^= 0x5a;
  writeFileSync(out, d);
}

const helper = await appleDecodeHelper();
if ('off' in helper) {
  console.log(`appleDecode.verify: helper checks skipped (${helper.off})`);
} else {
  assert.ok('bin' in helper, `the helper builds: ${'error' in helper ? helper.error : ''}`);
  const dir = mkdtempSync(join(tmpdir(), 'rs-avcheck-'));
  const ff = (...a: string[]) => execFileSync('ffmpeg', ['-v', 'error', '-y', ...a]);
  try {
    const good = join(dir, 'good.mp4');
    ff('-f', 'lavfi', '-i', 'testsrc2=size=1080x1920:rate=30', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000', '-t', '3',
      '-c:v', 'libx264', '-profile:v', 'high', '-pix_fmt', 'yuv420p', '-g', '30', '-bsf:v', 'dump_extra=freq=keyframe',
      '-c:a', 'aac', '-ar', '48000', '-ac', '2', '-movflags', '+faststart', good);
    const ok = await appleDecodeCheck(good, 30, { frames: 90, audioSeconds: 3 });
    assert.equal(ok?.status, 'PASS', ok?.detail);

    const bad = join(dir, 'bad.mp4');
    garbleAvcC(good, bad);
    // ffmpeg reads the in-band parameter sets and decodes it cleanly (V5 passes) ...
    const preset = REEL_PRESETS['instagram-reel']!;
    const report = await validateReel(bad, { preset, intendedBlack: [] });
    const byId = (id: string) => report.checks.find((c) => c.id === id);
    assert.equal(byId('V5')?.status, 'PASS', 'ffmpeg does not see the problem');
    // ... and Apple's player cannot
    assert.equal(byId('V11')?.status, 'FAIL', byId('V11')?.detail);
    assert.match(byId('V11')!.detail, /0 of 90 frames/);
    assert.equal(report.ok, false, 'a V11 failure fails the export check, so finalize re-encodes it');
    // the safe encoder writes fresh parameter sets, and the delivered file plays
    const fin = await finalizeForInstagram(bad, preset);
    assert.equal(fin.ok, true, JSON.stringify(fin.second?.checks));
    assert.equal(fin.reencoded, true);
    assert.equal(fin.second?.checks.find((c) => c.id === 'V11')?.status, 'PASS');

    // the good file passes the whole validation with V11 in it
    const all = await validateReel(good, { preset, intendedBlack: [] });
    assert.equal(all.checks.find((c) => c.id === 'V11')?.status, 'PASS');
    // quick runs leave it out
    const quick = await validateReel(good, { preset, quick: true });
    assert.equal(quick.checks.some((c) => c.id === 'V11'), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
console.log('appleDecode.verify: ok');
