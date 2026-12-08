import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { contentKey, featuresVersion, readFeatures, writeFeatures } from './featureDiskCache.ts';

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
console.log('featureDiskCache ok');
