// RS-1290: text that follows something. The pure track (loss cut, joining the two sides, keyframes that keep the label's
// offset and fade it where the track is lost) and reels_pin_text on a timeline (canvas box → source box through the clip's
// placement, keyframes on the label, one undo step, unpin).
import assert from 'node:assert/strict';
import { emptyProjectDoc } from '../../app/appShell';
import { historyReduce, type History } from '../../editor/reduce';
import { activeTimeline } from '../../editor/types';
import { cutAtLoss, joinSides, pinKeyframes, type NormBox, type PointTrack, type TrackSample } from '../../../shared/reelsmith/pointTrack';
import { parsePinArgs, pinTextTool } from './pinTextTool';

const box = (x: number, y = 0.4, w = 0.2, h = 0.3): NormBox => ({ x, y, w, h });

// loss: low confidence, a jump, a sudden size change; everything after the first bad sample loses its box
{
  const side = (cs: number[], xs: number[], ws?: number[]): TrackSample[] => cs.map((c, i) => ({ t: i / 15, c, box: box(xs[i]!, 0.4, ws?.[i] ?? 0.2) }));
  assert.equal(cutAtLoss(side([1, 0.95, 0.94, 0.93], [0.3, 0.31, 0.32, 0.33])), 4, 'a clear track holds');
  const low = side([1, 0.95, 0.4, 0.95], [0.3, 0.31, 0.32, 0.33]);
  assert.equal(cutAtLoss(low), 2);
  assert.ok(!low[2]!.box && !low[3]!.box && low[1]!.box, 'lost from the unsure sample on');
  assert.equal(cutAtLoss(side([1, 0.95, 0.95], [0.3, 0.31, 0.6])), 2, 'a jump of 0.29 of the frame in one step');
  assert.equal(cutAtLoss(side([1, 0.95, 0.95], [0.3, 0.31, 0.135], [0.2, 0.2, 0.55])), 2, 'the box near tripling in a step, centre still');
}

// two sides join in time order around the chosen frame, with where each was lost
{
  const fwd: TrackSample[] = [0, 1, 2, 3].map((i) => ({ t: 2 + i / 15, c: i === 3 ? 0 : 0.95, box: box(0.3 + i * 0.01) }));
  const back: TrackSample[] = [0, 1, 2].map((i) => ({ t: 2 - i / 15, c: 0.95, box: box(0.3 - i * 0.01) }));
  const t = joinSides(2, back, fwd);
  assert.deepEqual(t.samples.map((s) => +s.t.toFixed(3)), [1.867, 1.933, 2, 2.067, 2.133, 2.2]);
  assert.equal(t.lostBefore, undefined);
  assert.equal(+t.lostAfter!.toFixed(3), 2.2);
}

// keyframes keep the label's offset from the thing; a track lost before the label ends fades it out there
{
  // the thing moves from x 0.3 to 0.6 (centre 0.4 → 0.7) over 3 s of source, steadily
  const samples: TrackSample[] = Array.from({ length: 46 }, (_, i) => ({ t: 1 + i / 15, c: 0.95, box: box(0.3 + (0.3 * i) / 45) }));
  const track: PointTrack = { atSec: 1, samples };
  const identity = (p: { x: number; y: number }) => p;
  // a 90-frame label (30 fps) over a clip showing source 1..4 s; the label sits 10% right and 20% up
  const plan = pinKeyframes(track, 90, (f) => 1 + f / 30, identity, { x: 10, y: -20 });
  assert.ok(!('error' in plan), JSON.stringify(plan));
  if ('error' in plan) throw new Error();
  assert.deepEqual(plan.keys[0], { frame: 0, x: 10, y: -20 });
  const mid = plan.keys.find((k) => k.frame === 44)!;
  // smoothing is centred, so on a straight line it does not lag: 44 frames in = 1.467 s → centre moved 0.147
  assert.ok(Math.abs(mid.x - (10 + 14.67)) < 0.3, `x at frame 44: ${mid.x}`);
  assert.ok(Math.abs(mid.y - -20) < 1e-9, 'it does not move up or down');
  assert.equal(plan.opacity.length, 0, 'held over the whole label: no fade');
  assert.ok(!plan.lostAfter && !plan.lostBefore);

  // lost after 2.5 s of source (last sample 2.467 s, held half a step to 2.5 s = frame 45): keys stop there, the label fades out over 6 frames ending just after
  const cut = { ...track, samples: samples.map((s) => (s.t > 2.5 ? { t: s.t, c: 0 } : s)), lostAfter: 2.533 };
  const lost = pinKeyframes(cut, 90, (f) => 1 + f / 30, identity, { x: 0, y: 0 });
  if ('error' in lost) throw new Error(lost.error);
  assert.ok(lost.lostAfter && lost.followTo === 45, `follows to frame ${lost.followTo}`);
  assert.deepEqual(lost.opacity, [{ frame: 40, value: 1 }, { frame: 46, value: 0 }]);
  assert.ok(lost.keys.every((k) => k.frame <= 45));

  // a label that starts before the clip shows the thing fades in where the track starts
  const late = pinKeyframes(track, 90, (f) => (f < 15 ? null : 1 + (f - 15) / 30), identity, { x: 0, y: 0 });
  if ('error' in late) throw new Error(late.error);
  assert.equal(late.followFrom, 15);
  assert.deepEqual(late.opacity.slice(0, 2), [{ frame: 14, value: 0 }, { frame: 20, value: 1 }]);

  // the thing walks up to the camera: its box doubles about a still centre, so a label 20% above it ends up 40% above;
  // and growing past SIZE_RATIO's 2.5x the offset stops growing
  const grow: TrackSample[] = Array.from({ length: 31 }, (_, i) => { const w = 0.1 * (1 + (2 * i) / 30); return { t: i / 15, c: 0.95, box: { x: 0.5 - w / 2, y: 0.5 - w / 2, w, h: w } }; });
  const up = pinKeyframes({ atSec: 0, samples: grow }, 60, (f) => f / 30, identity, { x: 0, y: -20 });
  if ('error' in up) throw new Error(up.error);
  assert.deepEqual(up.keys[0], { frame: 0, x: 0, y: -20 });
  const twice = up.keys.find((k) => k.frame === 30)!;
  assert.ok(Math.abs(twice.y - -40) < 1, `twice the size, twice the offset: ${twice.y}`);
  // the last frame (59) shows the box at ~2.97x: the offset is held at 2.5x
  assert.ok(Math.abs(up.keys.at(-1)!.y - -50) < 0.1, `capped at 2.5x: ${up.keys.at(-1)!.y}`);

  // nothing tracked at all
  assert.ok('error' in pinKeyframes({ atSec: 1, samples: [{ t: 1, c: 0 }] }, 30, () => 1, identity, { x: 0, y: 0 }));
}

// args
assert.ok('error' in parsePinArgs({ box: box(0.1) }), 'the label must be named');
assert.ok('error' in parsePinArgs({ text: 'rohan' }), 'and the thing to follow');
assert.ok('error' in parsePinArgs({ text: 'rohan', box: { x: 0.1, y: 0.1, w: 2, h: 0.1 } }));
assert.deepEqual(parsePinArgs({ text: 'rohan', point: { x: 0.5, y: 0.5 } }), { off: false, text: 'rohan', box: { x: 0.44, y: 0.46, w: 0.12, h: 0.08 } });
assert.deepEqual(parsePinArgs({ itemIds: ['t'], off: true }), { off: true, itemIds: ['t'] });

// the tool on a timeline
{
  let h: History = { past: [], present: emptyProjectDoc(), future: [] };
  const fps = activeTimeline(h.present).fps;
  const W = activeTimeline(h.present).width, H = activeTimeline(h.present).height;
  // a portrait clip that fills the canvas, scaled 2x about the centre: source (0.5, 0.5) stays put, source 0.25 → canvas 0
  const clip = { id: 'walk', track: 'V1', kind: 'video' as const, name: 'walk', src: '/media/uploads/walk.mov', sourceAssetId: 'a', durationInFrames: 3 * fps, srcInFrame: fps, playbackRate: 1, volume: 1, width: W, height: H, transform: { scale: 2 } };
  h = historyReduce(h, { type: 'add', startFrame: 0, item: clip } as never);
  h = historyReduce(h, { type: 'add', startFrame: fps, item: { id: 'label', track: 'T1', kind: 'text', name: 'Rohan', durationInFrames: 3 * fps, props: { text: 'Rohan' }, transform: { x: 5, y: -10 } } } as never);
  const state = () => activeTimeline(h.present);
  const calls: Array<{ atSec: number; fromSec: number; toSec: number; box: NormBox }> = [];
  // the thing walks right by 0.1 of the source a second from source 2 s; lost at source 3.5 s
  const api = {
    trackPoint: async (_src: string, atSec: number, fromSec: number, toSec: number, b: NormBox): Promise<PointTrack> => {
      calls.push({ atSec, fromSec, toSec, box: b });
      const samples: TrackSample[] = [];
      for (let t = fromSec; t <= toSec + 1e-9; t += 1 / 15) samples.push(t > 3.5 ? { t, c: 0 } : { t, c: 0.95, box: { ...b, x: b.x + 0.1 * (t - atSec) } });
      return { atSec, samples, lostAfter: 3.5 + 1 / 15 };
    },
  };
  const steps = h.past.length;
  // at reel 1 s (source 2 s) the thing is a box at canvas (0.4..0.6, 0.3..0.7)
  const out = await pinTextTool({ text: 'rohan', box: { x: 0.4, y: 0.3, w: 0.2, h: 0.4 } }, state(), api);
  assert.ok(!('error' in out), JSON.stringify(out));
  if ('error' in out) throw new Error();
  assert.equal(out.clipId, 'walk');
  const c = calls[0]!;
  assert.deepEqual([c.atSec, c.fromSec, +c.toSec.toFixed(3)], [2, 2, +(3 + (fps - 1) / fps).toFixed(3)], 'tracked over what the clip shows under the label');
  // canvas 0.4..0.6 through a 2x scale is source 0.45..0.55
  assert.deepEqual(Object.values(c.box).map((v) => +v.toFixed(3)), [0.45, 0.4, 0.1, 0.2]);
  h = historyReduce(h, { type: 'batch', label: out.label, actions: out.actions });
  assert.equal(h.past.length, steps + 1, 'one undo step');
  const label = state().items.find((i) => i.id === 'label')!;
  const xs = label.keyframes!.x!;
  assert.deepEqual(xs[0], { frame: 0, value: 5 });
  // 1 s later the thing moved 0.1 of the source = 0.2 of the canvas (2x): x 5 → 25
  const at1 = xs.find((k) => k.frame === fps)!;
  assert.ok(Math.abs(at1.value - 25) < 0.5, `x after 1 s: ${at1.value}`);
  assert.ok(label.keyframes!.y!.every((k) => Math.abs(k.value - -10) < 1e-6));
  // lost at source 3.5 s = reel 2.5 s = label frame 1.5 s: it fades out there; the clip ends at reel 3 s
  const op = label.keyframes!.opacity!;
  assert.equal(op.at(-1)!.value, 0);
  assert.ok(Math.abs(op.at(-1)!.frame - Math.round(1.5 * fps) - 1) <= 2, `fades out at ${op.at(-1)!.frame}`);
  assert.equal(out.items[0]!.lostAfter, true);
  assert.ok(out.notes.some((n) => /lost at 2\.5\d s/.test(n)), out.notes.join('; '));

  // off: the label stands still again
  const off = await pinTextTool({ text: 'rohan', off: true }, state(), api);
  if ('error' in off) throw new Error(off.error);
  h = historyReduce(h, { type: 'batch', label: off.label, actions: off.actions });
  const still = state().items.find((i) => i.id === 'label')!;
  assert.ok(!still.keyframes?.x?.length && !still.keyframes?.y?.length && !still.keyframes?.opacity?.length);

  // a box over nothing, and a missing line
  assert.match((await pinTextTool({ text: 'nobody', box: box(0.4) }, state(), api) as { error: string }).error, /no line/);
  const gone = await pinTextTool({ text: 'rohan', atSec: 3.5, box: box(0.4) }, state(), api);
  assert.match((gone as { error: string }).error, /no video under the box/);
}

console.log('pinTextTool.verify: ok');
