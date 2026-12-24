import assert from 'node:assert/strict';
import { headRoll, sidewaysSpans, type ClipFaces } from '../../../shared/reelsmith/facePeople';
import { shotLogLines } from '../director/shotLog';
import { litStart } from './litStretch';
import { sidewaysShare, uprightStart } from './uprightStretch';

// a head's lean from its points: upright, on its side, and too few points to say
assert.equal(headRoll([[0, 0], [10, 0], [5, 5], [2, 10], [8, 10]]), 0);
assert.equal(Math.abs(headRoll([[0, 0], [0, 10], [5, 5], [10, 2], [10, 8]])!), 90);
assert.equal(headRoll([[0, 0]]), undefined);

const faces = (rolls: Array<[number, number]>, seconds = 31, step = 1): ClipFaces => ({ clip: 'c', seconds, step, faces: rolls.map(([t, roll]) => ({ t, roll, box: [0.3, 0.3, 0.2, 0.2], q: 0.3, emb: [] })) });
// the Goa club clip as the face reader saw it (degrees): turned from about 16.5 s to 22 s
const club = faces([[5, -19], [5, -21], [6, -2], [7, -20], [13, 3], [14, -4], [16, -25], [17, -77], [17, -72], [17, -66], [20, -100], [20, -98], [25, 6], [28, 2], [29, -15]]);
assert.deepEqual(sidewaysSpans(club), [[16.5, 22]]);
// one look is somebody leaning in; an upright friend in the picture says the phone is not turned; a misread profile, a face
// read on one side and then the other, and a selfie held at a slant say nothing
assert.deepEqual(sidewaysSpans(faces([[3, 2], [4, 80], [5, 4]])), []);
assert.deepEqual(sidewaysSpans(faces([[3, 80], [3, 2], [4, 85], [4, 1]])), []);
assert.deepEqual(sidewaysSpans(faces([[3, 160], [4, -165]])), []);
assert.deepEqual(sidewaysSpans(faces([[6.8, -79], [9.1, 120]])), []);
assert.deepEqual(sidewaysSpans(faces([[15, 49], [17, 53], [18, 50], [19, 48]])), []);
// a look or two that found nobody do not end it; the end of the clip does
assert.deepEqual(sidewaysSpans(faces([[27, 90], [30, 88]], 30.2)), [[25, 30.2]]);

const clip = (extra: object = {}): any => ({ kind: 'video', durationInFrames: 930, sourceAnalysis: { windows: [], shotBoundariesFrame: [], sideways: [[16.5, 21.5]], ...extra } });
const at = (sec: number, sec2 = 2, i: object = {}) => ({ fps: 30, start: Math.round(sec * 30), frames: sec2 * 30, taken: [], ...i });
assert.equal(sidewaysShare([[16.5, 21.5]], 20.5, 22.5), 0.5);
// a shot from the turned stretch goes to the nearest upright start on either side
assert.equal(uprightStart(clip(), at(17.5)), 435); // 14.5 s, ends at 16.5
assert.equal(uprightStart(clip(), at(20.5)), 645); // 21.5 s
// left alone: upright already, a photo, nothing read, nowhere near enough
assert.equal(uprightStart(clip(), at(5)), 150);
assert.equal(uprightStart({ ...clip(), kind: 'image' }, at(18)), 540);
assert.equal(uprightStart(clip({ sideways: undefined }), at(18)), 540);
assert.equal(uprightStart(clip(), at(18.3, 2, { within: 0.5 })), 549);
assert.equal(uprightStart(clip({ sideways: [[0, 31]] }), at(18)), 540);
// not onto a moment that plays elsewhere, nor over a cut
assert.ok(uprightStart(clip(), at(18.3, 2, { taken: [[380, 500]] })) >= 645);
assert.ok(uprightStart(clip({ shotBoundariesFrame: [480] }), at(17.5)) !== 435);
// a strobing shot does not find its light in the turned stretch
const lit = litStart(clip({ lightCurve: { hz: 15, values: Array.from({ length: 465 }, (_, k) => ((k / 15 >= 17 && k / 15 < 21) || (k / 15 >= 27 && k / 15 < 30) || k % 2 ? 0.3 : 0.02)) } }), at(12));
assert.ok(lit >= 27 * 30 - 6, `lit ${lit}`);

// the shot log says so, and names no moment in it
const w = (from: number, motion: number) => ({ startFrame: from * 30, endFrame: (from + 2) * 30, sharpness: 0.5, exposure: 0.8, motion, subject: 0.3, speech: false });
const log = shotLogLines([{ n: 21, kind: 'video', seconds: 31, sideways: [[16.5, 21.5]], features: { assetId: 'c', dHash: '0'.repeat(16), windows: Array.from({ length: 15 }, (_, k) => w(k * 2, k === 9 ? 0.9 : 0.2)) } }], 30, 4);
assert.match(log.lines[0]!, /sideways 1[67]-2[12]s/);
assert.ok(log.moments.get(21)!.every((t) => t + 1 <= 16.5 || t >= 21.5), JSON.stringify(log.moments.get(21)));
console.log('uprightStretch.verify ok');
