import assert from 'node:assert/strict';
import { muffleSong, muffleSpan } from './songBuild';

const plan = (o: object = {}): any => ({ sections: [], tone: 'hype', ...o });
const o = { drops: [34] as Array<number | undefined>, startSec: 30, clock: (b: number) => b * 0.5, sectionBeats: [{ b0: 0 }, { b0: 4 }, { b0: 8 }], fps: 30, quiet: [] as Array<{ from: number; to: number }> };
assert.deepEqual(muffleSpan(plan(), o), { fromSec: 33, toSec: 34 }, 'the two beats before the section on the drop, in song seconds');
assert.equal(muffleSpan(plan(), { ...o, drops: [33.5] }), undefined, 'no section starts on the drop');
assert.equal(muffleSpan(plan(), { ...o, drops: [undefined] }), undefined);
assert.deepEqual(muffleSpan(plan(), { ...o, drops: [33.5, 34] }), { fromSec: 33, toSec: 34 }, 'the chorus, when the detected drop is elsewhere');
assert.equal(muffleSpan(plan(), { ...o, drops: [32] }), undefined, 'a drop 2 s in has no build');
assert.equal(muffleSpan(plan({ tone: 'calm' }), o), undefined);
assert.equal(muffleSpan(plan({ sfx: 'off' }), o), undefined);
assert.equal(muffleSpan(plan({ shotList: true }), o), undefined);
assert.equal(muffleSpan(plan(), { ...o, quiet: [{ from: 60, to: 100 }] }), undefined, 'the clips are heard there');

const song = (): any => ({ type: 'add', startFrame: 0, item: { id: 'm', kind: 'audio', src: '/media/uploads/s.mp3', props: { rsMuffle: { fromSec: 33, toSec: 34 } } } });
const acts = [song()];
const notes = await muffleSong(acts, { songMuffle: async (src, a, b) => { assert.deepEqual([src, a, b], ['/media/uploads/s.mp3', 33, 34]); return { src: '/media/uploads/s.muffle.wav' }; } });
assert.equal(acts[0].item.src, '/media/uploads/s.mp3', 'the item stays the song');
assert.equal(acts[0].item.denoisedSrc, '/media/uploads/s.muffle.wav');
assert.equal(notes.length, 1);
const failed = [song()];
assert.match((await muffleSong(failed, { songMuffle: async () => ({ error: 'no' }) }))[0]!, /not muffled.*no/);
assert.equal(failed[0].item.denoisedSrc, undefined);
assert.deepEqual(await muffleSong([song()], {}), []);
console.log('songBuild: ok');
