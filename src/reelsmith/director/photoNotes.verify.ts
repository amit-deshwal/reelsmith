import assert from 'node:assert/strict';
import type { ClipFeatures } from '../assembler/scoring';
import { photoNotes, photoNoteText } from './photoNotes';
import { shotLogLines } from './shotLog';

const photo = (n: number, dHash: string, w: { focus?: number; sharpness?: number; exposure?: number } = {}) => ({
  n, features: { assetId: `p${n}`, dHash, windows: [{ startFrame: 0, endFrame: 1, sharpness: 0.9, exposure: 0.8, motion: 0, subject: 0, speech: false, ...w }] } as unknown as ClipFeatures,
});
const notes = photoNotes([
  photo(1, 'ffffffffffffffff', { focus: 0.7 }), photo(2, 'fffffffffffffffe', { focus: 0.95 }), photo(3, '0000000000000000', { focus: 0.3 }),
  photo(4, '00000000ffffffff', { focus: 0.9, exposure: 0.05 }), photo(5, 'f0f0f0f0f0f0f0f0', { focus: 0.9 }),
]);
// the sharper of two alike is the one to keep
assert.deepEqual(notes.get(1), { twin: 2 });
assert.equal(notes.get(2), undefined);
assert.deepEqual(notes.get(3), { soft: true });
assert.deepEqual(notes.get(4), { dark: true });
assert.equal(notes.get(5), undefined);
assert.equal(photoNoteText(undefined), '');
const log = shotLogLines([{ n: 1, kind: 'image', seconds: 5, photo: notes.get(1)! }, { n: 2, kind: 'image', seconds: 5 }], 30, 2);
assert.ok(log.lines[0]!.includes('nearly the same picture as #2'));
assert.equal(log.lines[1], '#2 5s photo');
console.log('photoNotes.verify: ok');
