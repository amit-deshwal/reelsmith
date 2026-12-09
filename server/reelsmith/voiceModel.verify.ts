// RS-1295: the local voice model. Always: status in an empty folder, the file name per script. With the model installed
// on this machine (~/.reelsmith/voice), a real two-voice script: the file, every script word timed in order, the line
// starts on the sound (measured from the decoded audio), the same script found again, a changed line made alone.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ffmpegBin } from '../media-binaries.ts';
import { speakVoiceover, voiceModelDirs, voiceModelInstalled, voiceModelStatus, voiceoverName } from './voiceModel.ts';

const empty = mkdtempSync(join(tmpdir(), 'rs-voice-verify-'));
try {
  const d = voiceModelDirs(empty);
  assert.equal(voiceModelInstalled(d), false);
  assert.equal(voiceModelStatus(d).state, 'absent');
  await assert.rejects(speakVoiceover([{ text: 'Hi.', voice: 'jahnavi' }], { gap: 0.3, outDir: empty }, d), /not installed/);
} finally { rmSync(empty, { recursive: true, force: true }); }

const a = voiceoverName([{ text: 'Hi.', voice: 'jahnavi' }], 'calm', 0.3);
assert.match(a, /^voiceover-[0-9a-f]{16}\.m4a$/);
assert.equal(voiceoverName([{ text: 'Hi.', voice: 'jahnavi' }], 'calm', 0.3), a);
assert.notEqual(voiceoverName([{ text: 'Hi.', voice: 'siddhant' }], 'calm', 0.3), a, 'another voice is another file');
assert.notEqual(voiceoverName([{ text: 'Hi.', voice: 'jahnavi' }], 'excited', 0.3), a, 'another style is another file');

if (!voiceModelInstalled()) {
  console.log('voiceModel ok (model not installed here: the real synthesis was skipped)');
} else {
  const out = mkdtempSync(join(tmpdir(), 'rs-voice-out-'));
  // its own line cache: the shared one already holds these lines after a first run, and then nothing is made
  const dirs = { ...voiceModelDirs(), lines: join(out, 'lines') };
  try {
    const lines = [
      { text: 'Pune has a trekking community that is completely free.', voice: 'jahnavi' },
      { text: 'No joining fee, only ₹500 for the bus.', voice: 'siddhant' },
      { text: 'See you on the trail!', voice: 'jahnavi' },
    ];
    const r = await speakVoiceover(lines, { gap: 0.5, outDir: out }, dirs);
    assert.equal(r.cached, false);
    assert.ok(existsSync(join(out, r.name)));
    assert.ok(r.seconds > 5 && r.seconds < 15, `length ${r.seconds}`);
    // every script word, in order, timed inside the file, never overlapping; the amount keeps its spelling
    const want = lines.flatMap((l) => l.text.split(' '));
    assert.deepEqual(r.words.map((w) => w.text), want);
    r.words.forEach((w, k) => {
      assert.ok(w.end > w.start, w.text);
      if (k) assert.ok(w.start >= r.words[k - 1]!.end);
    });
    assert.ok(r.words.at(-1)!.end <= r.seconds * 1000);
    // lines in order with the gap between them
    for (let k = 1; k < r.lines.length; k++) assert.ok(r.lines[k]!.start - r.lines[k - 1]!.end >= 0.4, 'the pause between lines');
    // each line starts where its sound does (10 ms loudness from the decoded file), within 100 ms
    const pcm = execFileSync(ffmpegBin(), ['-v', 'error', '-i', join(out, r.name), '-f', 's16le', '-ac', '1', '-ar', '16000', '-'], { maxBuffer: 64 << 20 });
    const samples = new Int16Array(pcm.buffer, pcm.byteOffset, pcm.length >> 1);
    const hop = 160;
    const db = Array.from({ length: Math.floor(samples.length / hop) }, (_, i) => {
      let s = 0;
      for (let j = i * hop; j < (i + 1) * hop; j++) s += (samples[j]! / 32768) ** 2;
      return 10 * Math.log10(s / hop + 1e-12);
    });
    const peak = Math.max(...db);
    for (const l of r.lines) {
      const from = Math.max(0, Math.floor((l.start - 0.3) * 100));
      const onset = db.findIndex((v, i) => i >= from && v > peak - 35) / 100;
      assert.ok(Math.abs(onset - l.start) <= 0.1, `"${l.text}" starts at ${l.start.toFixed(2)} s, its sound at ${onset.toFixed(2)} s`);
    }
    const again = await speakVoiceover(lines, { gap: 0.5, outDir: out }, dirs);
    assert.equal(again.cached, true);
    assert.equal(again.name, r.name);
    assert.deepEqual(again.words, r.words);
    // one line changed: the other two come from the line cache, so only one line is made (and the model loaded once)
    const made = () => readdirSync(dirs.lines).filter((f) => f.endsWith('.wav')).length;
    assert.equal(made(), 3, 'three lines made');
    const edited = await speakVoiceover([lines[0]!, lines[1]!, { text: 'Link in bio, see you on the trail!', voice: 'jahnavi' }], { gap: 0.5, outDir: out }, dirs);
    assert.equal(edited.cached, false);
    assert.deepEqual(edited.words.slice(0, 15), r.words.slice(0, 15), 'the kept lines keep their times');
    assert.equal(made(), 4, 'only the changed line is made again');
    console.log(`voiceModel ok (${r.seconds.toFixed(1)} s spoken in ${r.ms} ms)`);
  } finally { rmSync(out, { recursive: true, force: true }); }
}
