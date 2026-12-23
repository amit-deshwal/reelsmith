import assert from 'node:assert/strict';
import { blackShare, litStart } from './litStretch';

// 10 s of club light at 15 samples a second: a strobe (every other sample black) but for a lit stretch at 6-8 s
const strobe = (lit: ReadonlyArray<readonly [number, number]>) => ({ hz: 15, values: Array.from({ length: 150 }, (_, i) => (lit.some(([a, b]) => i / 15 >= a && i / 15 < b) || i % 2 ? 0.3 : 0.02)) });
const clip = (lit: ReadonlyArray<readonly [number, number]>, extra: object = {}): any => ({ kind: 'video', durationInFrames: 300, sourceAnalysis: { windows: [], shotBoundariesFrame: [], lightCurve: strobe(lit), ...extra } });
const shot = { fps: 30, start: 60, frames: 30, taken: [] as Array<readonly [number, number]> };

const curve = strobe([[6, 8]]);
assert.equal(blackShare(undefined, 0, 1), undefined);
assert.equal(blackShare(curve, 20, 21), undefined, 'past what was read');
assert.equal(blackShare(curve, 6, 8), 0);
assert.ok(Math.abs(blackShare(curve, 0, 2)! - 0.5) < 0.01);

const lit = (c: any, i: object = {}) => { const s = litStart(c, { ...shot, ...i }); return [s, blackShare(c.sourceAnalysis.lightCurve, s / 30, (s + 30) / 30)] as const; };
// a strobing shot moves to the lit stretch
const [s, dark] = lit(clip([[6, 8]]));
assert.ok(s >= 174 && s <= 212, `start ${s}`);
assert.ok(dark! <= 0.1);
// the nearest lit moment wins over a further one
const [near] = lit(clip([[3, 4.5], [7, 9]]));
assert.ok(near >= 84 && near <= 105, `start ${near}`);
// left alone: lit already, all strobe, a photo, a light that was not read, a lit stretch out of reach
assert.equal(lit(clip([[6, 8]]), { start: 190 })[0], 190);
assert.equal(lit(clip([]))[0], 60);
assert.equal(litStart({ ...clip([[6, 8]]), kind: 'image' }, shot), 60);
assert.equal(litStart({ ...clip([]), sourceAnalysis: undefined }, shot), 60);
assert.equal(lit(clip([[6, 8]]), { within: 0.5 })[0], 60);
// not onto a stretch that plays elsewhere, over a cut, or onto burned-in text
assert.equal(litStart(clip([[6, 8]]), { ...shot, taken: [[170, 245]] }), 60);
const cutAt = litStart(clip([[6, 8]], { shotBoundariesFrame: [205] }), shot);
assert.ok(cutAt + 30 <= 205 || cutAt >= 205, `start ${cutAt}`);
assert.equal(litStart(clip([[6, 8]], { windows: [{ startFrame: 170, endFrame: 245, text: true }] }), shot), 60);
// it never runs past the end of the clip
assert.ok(lit(clip([[9, 10]]))[0] <= 270);
console.log('litStretch.verify ok');
