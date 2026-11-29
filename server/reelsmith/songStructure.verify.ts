import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseStructure } from '../../shared/reelsmith/songStructure.ts';
import { cachedStructure, songModelDirs, songModelInstalled, songModelStatus, structureCacheFile } from './songStructure.ts';

// the model's json (allin1 struct/<name>.json, as written on this Mac for Char Baj Gaye, trimmed): silence labels and
// slivers are dropped, beats kept
const raw = {
  path: '/x/song.wav', bpm: 125, beats: [0.46, 0.95, 1.43], downbeats: [0.46, 2.38],
  segments: [{ start: 0, end: 0.4, label: 'start' }, { start: 0.4, end: 22.1, label: 'intro' }, { start: 22.1, end: 37.4, label: 'chorus' }, { start: 37.4, end: 37.6, label: 'verse' }, { start: 37.6, end: 229, label: 'verse' }, { start: 229, end: 233, label: 'end' }],
};
const s = parseStructure(raw)!;
assert.deepEqual(s.segments.map((x) => x.label), ['intro', 'chorus', 'verse']);
assert.equal(s.bpm, 125);
assert.deepEqual(s.downbeats, [0.46, 2.38]);
assert.equal(parseStructure({ segments: [{ start: 0, end: 3, label: 'end' }] }), null, 'only silence');
assert.equal(parseStructure(null), null);
assert.equal(parseStructure({ bpm: 120 }), null);

// its own folder: nothing installed, nothing cached
const root = mkdtempSync(join(tmpdir(), 'rs-structure-verify-'));
try {
  const d = songModelDirs(root);
  assert.equal(songModelInstalled(d), false);
  assert.equal(songModelStatus(d).state, 'absent');
  const song = join(root, 'song.mp3');
  writeFileSync(song, 'not really a song');
  assert.equal(cachedStructure(song, d), null);
  // a cached result is read back, also for a copy of the file elsewhere (by its bytes); an edited file is a new key
  mkdirSync(d.cache, { recursive: true });
  const key = structureCacheFile(song, d);
  writeFileSync(key, JSON.stringify(s));
  assert.deepEqual(cachedStructure(song, d)?.segments.map((x) => x.label), ['intro', 'chorus', 'verse']);
  const copy = join(root, 'copy.mp3');
  writeFileSync(copy, 'not really a song');
  utimesSync(copy, new Date(), new Date(Date.now() + 60_000));
  assert.equal(structureCacheFile(copy, d), key, 'a copy is the same song');
  writeFileSync(song, 'a different song');
  assert.notEqual(structureCacheFile(song, d), key);
  assert.equal(cachedStructure(song, d), null);
  // installed only with the marker the install writes last (a half-done install is not used)
  mkdirSync(join(d.venv, 'bin'), { recursive: true });
  writeFileSync(d.python, '');
  assert.equal(songModelInstalled(d), false);
  writeFileSync(join(root, 'installed.json'), '{}');
  assert.equal(songModelInstalled(d), true);
  assert.equal(songModelStatus(d).state, 'installed');
  assert.equal(songModelStatus(d).songs, 1);
  // switched off: not installed, nothing cached
  process.env.OPENCHATCUT_SONG_MODEL = 'off';
  assert.equal(songModelInstalled(d), false);
  delete process.env.OPENCHATCUT_SONG_MODEL;
} finally { rmSync(root, { recursive: true, force: true }); }

console.log('songStructure.verify: ok');

// the grid from the model's beats: its beats as given, the bar from its first downbeat, the tempo from its median gap
{
  const { beatsFromModel } = await import('./beatDetect.ts');
  const sr = 11025; // beatDetect's rate
  const pcm = new Float32Array(sr * 20);
  for (let i = 0; i < pcm.length; i += 1) pcm[i] = Math.sin(i / 10) * (Math.floor(i / (sr * 0.48)) % 4 === 0 ? 0.8 : 0.2);
  const beats = Array.from({ length: 40 }, (_, i) => 0.3 + i * 0.48 + (i % 2 ? 0.01 : 0));
  const g = beatsFromModel(pcm, beats, [beats[2]!, beats[6]!])!;
  assert.equal(g.beatTimesSec.length, 40);
  assert.equal(g.downbeatIndex, 2);
  assert.ok(Math.abs(g.bpm - 125) < 2, `bpm ${g.bpm}`);
  assert.equal(g.energyPerBeat.length, 40);
  assert.equal(beatsFromModel(pcm, beats.slice(0, 5), []), null, 'too few beats');
}
console.log('songStructure.verify: grid ok');
