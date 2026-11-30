import assert from 'node:assert/strict';
import { withFaceFocus } from './faceFocus.ts';
import type { ClipFeatures } from '../../src/reelsmith/assembler/scoring.ts';

const win = (startFrame: number, endFrame: number, extra = {}) => ({ startFrame, endFrame, sharpness: 0.5, exposure: 0.5, motion: 0.1, subject: 0.2, speech: false, ...extra });
const features: ClipFeatures = { assetId: 'a', dHash: '0'.repeat(16), windows: [win(0, 60), win(60, 120), win(120, 180, { focusRect: { x: 0.4, y: 0.4, w: 0.2, h: 0.2 } }), win(180, 240)] };
const face = (t: number, box: [number, number, number, number]) => ({ t, box, q: 0.5, emb: [] });
const out = withFaceFocus(features, { clip: 'a', seconds: 8, step: 1, faces: [face(0.5, [0.1, 0.2, 0.1, 0.1]), face(1, [0.6, 0.2, 0.2, 0.25]), face(4.2, [0.7, 0.1, 0.1, 0.1])] }, 30);
// the largest face in the window (the one at 1 s is inside the first window's half-step slack too, and bigger)
assert.deepEqual(out.windows[0]!.focusRect, { x: 0.6, y: 0.2, w: 0.2, h: 0.25 });
assert.deepEqual(out.windows[1]!.focusRect, { x: 0.7, y: 0.1, w: 0.1, h: 0.1 }, 'a face half a step past the window counts (2-4 s, face at 4.2)');
assert.deepEqual(out.windows[2]!.focusRect, { x: 0.4, y: 0.4, w: 0.2, h: 0.2 }, 'a focus rect from the page is kept');
assert.equal(out.windows[3]!.focusRect, undefined, 'no face near 6-8 s');
assert.equal(withFaceFocus(features, null, 30), features);
console.log('faceFocus.verify: ok');
