import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { contentKey, featuresVersion, keptByContent, readFeatures, withoutEncoderNote, writeFeatures } from './featureDiskCache.ts';

const dir = mkdtempSync(join(tmpdir(), 'rs-feat-'));
const a = join(dir, 'a.mp4'); const b = join(dir, 'b.mp4'); const c = join(dir, 'c.mp4');
writeFileSync(a, 'same bytes'); writeFileSync(b, 'same bytes'); writeFileSync(c, 'other bytes');
// a re-imported copy (another upload name) has the same key; other content does not
assert.equal(await contentKey(a), await contentKey(b));
assert.notEqual(await contentKey(a), await contentKey(c));
assert.match(featuresVersion(), /^[0-9a-f]{12}$/);

const store = join(dir, 'store');
const key = await contentKey(a);
const full = { assetId: 'x', dHash: '0', windows: [], sounds: [], flaws: {} } as never;
assert.equal(await readFeatures(key, 30, false, store), null);
assert.equal(await writeFeatures(key, 30, false, full, store), true);
assert.deepEqual(await readFeatures(key, 30, false, store), full);
// another rate is another reading
assert.equal(await readFeatures(key, 60, false, store), null);
// a reading without the sound or flaw helpers is not kept
assert.equal(await writeFeatures(await contentKey(c), 30, false, { assetId: 'y', dHash: '0', windows: [] } as never, store), false);
assert.equal(readdirSync(store).length, 1);

// two imports of one clip: the conversion's bytes are the same but for two in the encoder's note (as measured on
// 2026-12-22: `… 0000443e0c0391470180` against `… 000052ee0c0391470180`); any other byte still counts
const note = (counter: string) => Buffer.from(`0000003506052d47564adc5c4c433f94efc5113cd143a80100000300040300000300030200ec972d0b0000030000030000${counter}0c0391470180`, 'hex');
const clip = (counter: string, picture = 'picture') => Buffer.concat([Buffer.from('moov and samples '), note(counter), Buffer.from(picture), note(counter), Buffer.from('the end')]);
const [i1, i2, i3] = ['i1.mp4', 'i2.mp4', 'i3.mp4'].map((n) => join(dir, n)) as [string, string, string];
writeFileSync(i1, clip('443e')); writeFileSync(i2, clip('52ee')); writeFileSync(i3, clip('443e', 'Picture'));
assert.equal(await contentKey(i1), await contentKey(i2), 'a new import of the same clip has the same key');
assert.notEqual(await contentKey(i1), await contentKey(i3), 'another picture of the same size does not');
// only the note is blanked: what is around it stays, and an id that is not in a note is left alone
const blanked = withoutEncoderNote(clip('443e'));
assert.equal(blanked.length, clip('443e').length);
assert.ok(blanked.includes('moov and samples ') && blanked.includes('picture') && blanked.includes('the end'));
const loose = Buffer.concat([Buffer.from('no note here: '), Buffer.from('47564adc5c4c433f94efc5113cd143a8', 'hex'), Buffer.from('kept')]);
assert.deepEqual(withoutEncoderNote(Buffer.from(loose)), loose);
// a note cut by the end of the head, or an id at its start, does not throw
withoutEncoderNote(note('443e').subarray(0, 30)); withoutEncoderNote(note('443e').subarray(7));

// other readings kept by content: made once for every import of the file, again for another variant, null never kept
let made = 0;
const read = (file: string, variant = '') => keptByContent('grid', file, ['featureDiskCache.ts'], async () => { made += 1; return { made }; }, { variant, dir: store });
assert.deepEqual(await read(i1), { made: 1 });
assert.deepEqual(await read(i2), { made: 1 });
assert.deepEqual(await read(i2, 'with sections'), { made: 2 });
assert.deepEqual(await read(i3), { made: 3 });
let nulls = 0;
for (let k = 0; k < 2; k += 1) assert.equal(await keptByContent('none', i1, ['featureDiskCache.ts'], async () => { nulls += 1; return null; }, { dir: store }), null);
assert.equal(nulls, 2);
console.log('featureDiskCache ok');
