// RS-1285: the sound helper on real audio. A steady tone reads as music through, noise as nothing lively, a file with no
// sound as no moments. Off a Mac (or without the Command Line Tools) the reading is skipped and says why.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ffmpegBin } from '../media-binaries.ts';
import { clipSounds, soundsHelper } from './clipSounds.ts';
import { LIVELY } from '../../shared/reelsmith/clipSounds.ts';

const helper = await soundsHelper();
if ('error' in helper) {
  assert.ok(process.platform !== 'darwin' || /Command Line Tools|turned off|names a missing/.test(helper.error), helper.error);
  assert.equal(await clipSounds('/nonexistent.mp4', 10), undefined);
  console.log(`clipSounds.verify: skipped (${helper.error})`);
} else {
  const dir = mkdtempSync(join(tmpdir(), 'rs-sounds-'));
  const gen = (name: string, args: string[]) => { const out = join(dir, name); execFileSync(ffmpegBin(), ['-v', 'error', '-y', ...args, out]); return out; };
  try {
    const tone = gen('tone.m4a', ['-f', 'lavfi', '-i', 'sine=f=440:d=4']);
    const noise = gen('noise.m4a', ['-f', 'lavfi', '-i', 'anoisesrc=c=pink:d=4:a=0.4']);
    const mute = gen('mute.mp4', ['-f', 'lavfi', '-i', 'color=c=gray:size=64x64:rate=10', '-t', '2', '-pix_fmt', 'yuv420p']);
    const t = await clipSounds(tone, 90);
    assert.ok(t, 'read');
    const music = t!.filter((m) => m.tag === 'music');
    assert.equal(music.length, 1, JSON.stringify(t));
    assert.ok(music[0]!.from === 0 && music[0]!.to >= 3.5, JSON.stringify(music));
    assert.ok(!t!.some((m) => LIVELY.has(m.tag)), 'a tone is not a laugh or a cheer');
    const n = await clipSounds(noise, 90);
    assert.ok(n && !n.some((m) => LIVELY.has(m.tag)), JSON.stringify(n));
    // only the first maxSec are read
    assert.ok((await clipSounds(tone, 2))!.every((m) => m.to <= 2.5));
    assert.deepEqual(await clipSounds(mute, 90), []);
    console.log('clipSounds.verify: ok');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
