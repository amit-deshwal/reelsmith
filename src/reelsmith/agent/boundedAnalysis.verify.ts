import assert from 'node:assert/strict';
import { boundedAnalysis } from './directorTools';
import type { ClipFeatures } from '../assembler/scoring';
import type { MediaAsset } from '../../editor/types';
type Read = (a: MediaAsset, fps: number) => Promise<ClipFeatures | null>;

const asset = { id: 'a' } as never;
const full: ClipFeatures = { assetId: 'a', dHash: 'full', windows: [] };
const measured: ClipFeatures = { assetId: 'a', dHash: 'measured', windows: [] };
// faces found in time: the full reading
const quick = boundedAnalysis({ clipFeatures: (async () => full) as Read, clipMeasure: (async () => measured) as Read }, 50);
assert.equal((await quick.clipFeatures(asset, 30))?.dHash, 'full');
// faces still being found: the measurements alone, without waiting for them
const slow = boundedAnalysis({ clipFeatures: (() => new Promise((r) => setTimeout(() => r(full), 1000))) as Read, clipMeasure: (async () => measured) as Read }, 50);
const t0 = Date.now();
assert.equal((await slow.clipFeatures(asset, 30))?.dHash, 'measured');
assert.ok(Date.now() - t0 < 500);
// no measuring route: unchanged
const plain = { clipFeatures: (async () => full) as Read };
assert.equal(boundedAnalysis(plain), plain);
console.log('boundedAnalysis ok');
