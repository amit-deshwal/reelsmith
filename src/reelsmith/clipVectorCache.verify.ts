import assert from 'node:assert/strict';
import type { MediaAsset } from '../editor/types';
import { clipReadingKey, keepClipVectors, keptClipVectors, phraseVectors, type ReadingStore } from './clipVectorCache';

const memory = (): ReadingStore & { size: () => number } => {
  const m = new Map<string, unknown>();
  return { get: async (k) => structuredClone(m.get(k)), put: async (k, v) => { m.set(k, structuredClone(v)); }, size: () => m.size };
};
const clip = (id: string, hash?: string): MediaAsset => ({ id, name: `${id}.mov`, kind: 'video', src: `/media/uploads/${id}.mp4`, durationInFrames: 300, ...(hash ? { sourceContentHash: hash } : {}) });
const A = 'a1'.repeat(32), B = 'b2'.repeat(32);

// a clip read in one project is found in the next one, under that project's own ids, with the same vectors
const store = memory();
const record = (sampleTime: number, vector: number[]) => ({ scopeId: 'p1', assetId: 'one', sourceRevision: 'r1', sampleTime, vector: new Float32Array(vector) });
await keepClipVectors(clip('one', A), [record(1.5, [0.25, 0.5]), record(7, [1, 0])], store);
const kept = await keptClipVectors('p2', clip('two', A), 'r2', store);
assert.deepEqual(kept?.map((r) => [r.scopeId, r.assetId, r.sourceRevision, r.sampleTime, [...r.vector as Float32Array]]), [
  ['p2', 'two', 'r2', 1.5, [0.25, 0.5]], ['p2', 'two', 'r2', 7, [1, 0]],
]);
// other content is not; a file whose content is not known is neither kept nor found; nothing read is not kept
assert.equal(await keptClipVectors('p2', clip('two', B), 'r2', store), null);
assert.equal(clipReadingKey(clip('x')), undefined);
await keepClipVectors(clip('x'), [record(0, [1, 0])], store);
await keepClipVectors(clip('y', B), [], store);
assert.equal(store.size(), 1);

// phrases: the model is asked only for the new ones, in one go, and the order is the caller's
const asked: string[][] = [];
const embed = async (texts: string[]) => { asked.push(texts); return texts.map((t) => [t.length, 1]); };
assert.deepEqual(await phraseVectors(['pool', 'the sea', 'pool'], embed, store), [[4, 1], [7, 1], [4, 1]]);
assert.deepEqual(await phraseVectors(['the sea', 'club', 'pool'], embed, store), [[7, 1], [4, 1], [4, 1]]);
await phraseVectors(['pool', 'club'], embed, store);
assert.deepEqual(asked, [['pool', 'the sea'], ['club']]);

// a store that fails only means the model reads it
const broken: ReadingStore = { get: async () => { throw new Error('no'); }, put: async () => { throw new Error('no'); } };
assert.deepEqual(await phraseVectors(['pool'], embed, broken), [[4, 1]]);
assert.equal(await keptClipVectors('p2', clip('two', A), 'r2', broken), null);
await keepClipVectors(clip('one', A), [record(0, [1, 0])], broken);
console.log('clipVectorCache.verify: ok');
