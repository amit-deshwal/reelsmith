// The kept grid is the grid as read, for a new copy of the song too, and new sections make a new one.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ffmpegBin } from '../media-binaries.ts';
import { songGridOf } from './songGrid.ts';

const dir = mkdtempSync(join(tmpdir(), 'rs-grid-'));
try {
  const song = join(dir, 'song.wav'), copy = join(dir, 'copy.wav'), store = join(dir, 'store');
  // 24 s of a kick every half second (120 bpm) over a tone
  execFileSync(ffmpegBin(), ['-v', 'error', '-f', 'lavfi', '-i', "aevalsrc=exprs='0.7*sin(2*PI*60*t)*exp(-14*mod(t,0.5))+0.05*sin(2*PI*440*t)':s=22050:d=24", song]);
  copyFileSync(song, copy);
  const first = await songGridOf(song, null, store);
  assert.ok(first && Math.abs(first.bpm - 120) < 3, `bpm ${first?.bpm}`);
  assert.equal(readdirSync(store).length, 1);
  // what a page gets is JSON either way: the kept grid is the same
  assert.deepEqual(await songGridOf(copy, null, store), JSON.parse(JSON.stringify(first)));
  assert.equal(readdirSync(store).length, 1, 'a new import of the song is not another reading');
  // the song model's sections arrive later: the grid is read again with them
  const structure = { bpm: 120, model: 'x', beats: Array.from({ length: 46 }, (_, i) => 0.5 + i * 0.5), downbeats: [1, 3, 5], segments: [{ start: 0, end: 24, label: 'chorus' }] } as never;
  const withSections = await songGridOf(copy, structure, store);
  assert.deepEqual(withSections?.structure, structure);
  assert.equal(withSections?.beatTimesSec[0], 0.5);
  assert.equal(readdirSync(store).length, 2);
} finally { rmSync(dir, { recursive: true, force: true }); }
console.log('songGrid.verify: ok');
