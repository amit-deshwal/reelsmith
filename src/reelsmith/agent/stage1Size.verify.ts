// Run: node --import tsx src/reelsmith/agent/stage1Size.verify.ts
import assert from 'node:assert/strict';
import { TOOL_ARTIFACT_THRESHOLD } from '../../agent/runtime-ledger-serialization';
import { fitStage1, stage1Chars, STAGE1_MAX_CHARS } from './stage1Size';

const line = (n: number) => `#${n} WhatsApp Video 2026-11-30 at 21.14.${n}.mp4 24.1s video portrait · person moving, wide scenery · with Rohan (close), P2 (small) · filmed day 2 · 6:05 am · best @12.4 @3.1 @18 @21.7 · moving 8-14s 16-18s 20-22s · talking 0-3s 5-9s · heard laughter 9-11s, shouting 12-13s · sideways 16-22s (phone turned: not usable) · soft/dark 18-20s 22-23s · cuts at 4.1s 9.3s 14.2s`;
const song = (id: string) => ({ assetId: id, name: `${id}.mp3`, seconds: 214, bpm: 98, suggest: { musicStart: 57.11, beatsForReel: 48, energy: 'bars 1-4 quiet, 5-12 loud', phrases: { fourBar: [{ songSec: 57.11, reelBeat: 0 }], songFourBarSec: Array.from({ length: 24 }, (_, i) => i * 9.8), energyByBeat: Array(56).fill(3) }, sections: 'x'.repeat(500), note: 'musicStart 57.11; about 48 beats' } });
const result = (clips: number) => ({
  __images: ['x'.repeat(50_000)],
  clips: Array.from({ length: clips }, (_, i) => line(i + 1)), shotLogNote: 'n'.repeat(330), sheetNote: 's'.repeat(260),
  shots: { results: Array.from({ length: 8 }, (_, i) => ({ query: `thing ${i}`, shots: Array.from({ length: 4 }, (_, k) => ({ ref: `#${k + 1}@12.5`, shows: 'maybe', match: 0.112 })) })), note: 'n'.repeat(500) },
  people: Array.from({ length: 12 }, (_, i) => `P${i + 1}: #1 (close), #4, #9`), peopleHint: 'p'.repeat(480), footageFit: Array(14).fill('one person big in frame, steady: #12@3 #14@4'),
  songs: [song('a'), song('b')], libraryMusic: Array.from({ length: 6 }, (_, i) => ({ assetId: `lib${i}`, name: 'Stock', seconds: 90 })),
  songHint: `Use each song. Phrases give boundaries; for any other start, use songFourBarSec. ${'h'.repeat(900)}`, timelineIsEmpty: true, next: 'k'.repeat(600),
});

// what fits comes back untouched
const small = { clips: [line(1)], next: 'go' };
assert.equal(fitStage1(small), small);

assert.ok(STAGE1_MAX_CHARS < TOOL_ARTIFACT_THRESHOLD);
for (const n of [26, 35, 45, 60]) {
  const full = result(n), out = fitStage1(full) as typeof full & { shortened?: string };
  assert.ok(stage1Chars(out) <= STAGE1_MAX_CHARS, `${n} clips: ${stage1Chars(out)} of ${stage1Chars(full)}`);
  assert.equal(out.clips.length, n, 'every clip is still listed');
  assert.ok(out.clips.every((c, i) => c.startsWith(`#${i + 1} `)));
  assert.equal(out.__images, full.__images);
  assert.equal(out.next, full.next);
  assert.ok(out.songs[0]!.suggest.phrases.energyByBeat, 'the first song keeps its energy');
  if (n === 60) {
    assert.ok(stage1Chars(full) > TOOL_ARTIFACT_THRESHOLD && out.shortened);
    assert.ok(out.clips.every((c) => /best @12\.4/.test(c)), out.clips[0]);
    assert.doesNotMatch(out.songHint, /songFourBarSec/);
  }
}
console.log('stage1Size: ok');
