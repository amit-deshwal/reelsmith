import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ffmpegBin } from '../media-binaries.ts';
import { checkClips, checkDirs, checkModelInstalled, type ModelAnswer, type ModelAsk } from './clipCheck.ts';

const root = mkdtempSync(join(tmpdir(), 'clip-check-verify-'));
try {
  const dirs = checkDirs(join(root, 'checker'));
  const file = join(root, 'a.mp4');
  execFileSync(ffmpegBin(), ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=s=320x240:r=30:d=10', '-pix_fmt', 'yuv420p', file]);

  assert.equal(checkModelInstalled(dirs), false);
  assert.deepEqual(await checkClips([{ file, phrase: 'x', atSec: 1 }], { dirs }), [{ error: 'the shot checker is not installed' }]);

  let runs = 0;
  const infer = (answer: ModelAnswer) => async (asks: ModelAsk[]) => {
    runs += 1;
    assert.ok(asks.every((a) => a.windows.every((w) => w.length > 0 && w.every((f) => existsSync(f)))), 'every frame is on disk while the model looks');
    return asks.map(() => answer);
  };
  // an HDR clip whose small frame comes out at an odd size (406x720 -> 253x448) is still read
  const hdr = join(root, 'hdr.mp4');
  execFileSync(ffmpegBin(), ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=s=406x720:r=30:d=3', '-vf', 'format=yuv420p,setparams=color_primaries=bt2020:color_trc=arib-std-b67:colorspace=bt2020nc:range=tv', '-color_primaries', 'bt2020', '-color_trc', 'arib-std-b67', '-colorspace', 'bt2020nc', hdr]);
  assert.deepEqual(await checkClips([{ file: hdr, phrase: 'x', atSec: 1 }], { dirs: checkDirs(join(root, 'hdr')), infer: async (asks) => asks.map(() => ({ yes: true, said: 'Yes.', window: 0, looked: 1 })) }), [{ yes: true, said: 'Yes.', fromSec: 0, toSec: 2.95 }].map((a) => ({ ...a, toSec: 3 })));
  const jump = { file, phrase: 'Jumping in', atSec: 9, scan: true };
  // out of time after one stretch: said, but not kept
  assert.deepEqual(await checkClips([jump], { dirs, infer: infer({ yes: false, said: 'No.', window: -1, looked: 1 }) }), [{ yes: false, said: 'No.', partly: true }]);
  // the yes names the stretch it was seen in, and is kept
  const yes = [{ yes: true, said: 'Yes.', fromSec: 4, toSec: 7.5 }];
  assert.deepEqual(await checkClips([jump], { dirs, infer: infer({ yes: true, said: 'Yes.', window: 1, looked: 2 }) }), yes);
  assert.equal(runs, 2);
  assert.deepEqual(await checkClips([jump], { dirs, infer: infer({ yes: false, said: '', window: -1, looked: 9 }) }), yes);
  assert.equal(runs, 2, 'a settled answer is not asked again');
  // one bad file does not lose the others
  const mixed = await checkClips([{ file: join(root, 'gone.mp4'), phrase: 'a', atSec: 0 }, { file, phrase: 'a', atSec: 5 }], { dirs, infer: infer({ yes: false, said: 'No.', window: -1, looked: 1 }) });
  assert.ok('error' in mixed[0]!);
  assert.deepEqual(mixed[1], { yes: false, said: 'No.' });
  assert.equal(readdirSync(dirs.answers).length, 2);
} finally { rmSync(root, { recursive: true, force: true }); }
console.log('clipCheck server verify: ok');
