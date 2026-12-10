import assert from 'node:assert/strict';
import { actionSounds } from './actionSounds';

const fps = 30;
const hype = { tone: 'hype' } as const;
// a 10 s clip that moves once, at sample 13 (3.125 s)
const curve = (at: number, peak = 0.7, usual = 0.05) => ({ hz: 4, values: Array.from({ length: 40 }, (_, i) => (i === at ? peak : usual)) });
const clip = (id: string, at: number, peak?: number, usual?: number, scores: Record<string, number> = {}): any => ({ assetId: id, sourceAnalysis: { motionCurve: curve(at, peak, usual) }, shot: { scores } });
const shot = (id: string, startFrame: number, srcInFrame: number, durationInFrames: number, o: object = {}): any => ({ startFrame, item: { kind: 'video', sourceAssetId: id, srcInFrame, durationInFrames, ...o } });
const o = { fps, total: 900, taken: [] as number[], quiet: [] as Array<{ from: number; to: number }> };

assert.deepEqual(actionSounds(hype, [shot('a', 100, 60, 90)], [clip('a', 13)], o), [{ frame: 134, cue: 'action' }], 'the moment 3.125 s into the clip, shown from 2 s');
assert.deepEqual(actionSounds(hype, [shot('a', 100, 60, 90)], [clip('a', 13, 0.7, 0.05, { falling: 0.35 })], o).map((e) => e.cue), ['thud']);
// half speed: the moment comes twice as late
assert.equal(actionSounds(hype, [shot('a', 100, 60, 180, { playbackRate: 0.5 })], [clip('a', 13)], o)[0]!.frame, 168);
const none = (shots: any[], clips: any[], x = {}) => assert.deepEqual(actionSounds(hype, shots, clips, { ...o, ...x }), []);
none([shot('a', 100, 60, 40)], [clip('a', 13)]); // too close to the cut out
none([shot('a', 100, 60, 90)], [clip('a', 13)], { taken: [128] });
none([shot('a', 100, 60, 90)], [clip('a', 13)], { quiet: [{ from: 90, to: 200 }] });
none([shot('a', 100, 60, 90)], [clip('a', 13, 0.9, 0.35)]); // busy all through
none([shot('a', 100, 60, 90)], [clip('a', 13, 0.45)]); // a pan, in a clip not tagged as action
assert.equal(actionSounds(hype, [shot('a', 100, 60, 90)], [clip('a', 13, 0.45, 0.05, { action: 0.4 })], o).length, 1);
none([shot('a', 100, 60, 90, { playbackRate: 3 })], [clip('a', 13)]);
none([shot('a', 100, 60, 90, { props: { rsFront: true } })], [clip('a', 13)]);
none([{ ...shot('a', 100, 60, 90), item: { ...shot('a', 100, 60, 90).item, kind: 'image' } }], [clip('a', 13)]);
// at most four a reel, two seconds apart
const many = actionSounds(hype, Array.from({ length: 8 }, (_, i) => shot('a', i * 90, 60, 90)), [clip('a', 13)], o);
assert.equal(many.length, 4);
assert.ok(many.every((e, i) => i === 0 || e.frame - many[i - 1]!.frame >= 60));
assert.deepEqual(actionSounds({ tone: 'calm' }, [shot('a', 100, 60, 90)], [clip('a', 13)], o), []);
console.log('actionSounds: ok');
