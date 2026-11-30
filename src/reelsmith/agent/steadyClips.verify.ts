// RS-1286: shaky clips marked by the compile are swapped for a steadied copy of the span they play (plus a second
// either side), from the same moment, at the same speed; other clips and already steadied ones are left alone.
import assert from 'node:assert/strict';
import type { AtomicAction } from '../../editor/reducerActions';
import { STEADY_MARGIN_SEC, steadyClips, steadySpan, wantsSteady } from './steadyClips';

const fps = 30;
const add = (id: string, props: Record<string, unknown>, srcInFrame = 120, playbackRate?: number): AtomicAction => ({
  type: 'add', startFrame: 0,
  item: { id, kind: 'video', name: `${id}.mp4`, src: `/media/uploads/${id}.mp4`, durationInFrames: 90, srcInFrame, width: 1080, height: 1920, trackId: 'v1', props, ...(playbackRate ? { playbackRate } : {}) } as never,
});

// the span: 4 s in, 3 s long, plus a second either side; at 2x it plays 6 s of source; never before the start of the clip
assert.deepEqual(steadySpan({ srcInFrame: 120, durationInFrames: 90 }, fps), { startSec: 3, seconds: 5 });
assert.deepEqual(steadySpan({ srcInFrame: 120, durationInFrames: 90, playbackRate: 2 }, fps), { startSec: 3, seconds: 8 });
assert.deepEqual(steadySpan({ srcInFrame: 10, durationInFrames: 30 }, fps), { startSec: 0, seconds: 2.333 });
assert.equal(STEADY_MARGIN_SEC, 1);

const actions = [add('shaky', { rsShaky: 1.7 }), add('calm', {}), add('done', { rsShaky: 1.2, rsSteady: { src: 'x' } })];
assert.deepEqual(actions.map((a) => wantsSteady((a as Extract<AtomicAction, { type: 'add' }>).item as never)), [true, false, false]);

const asked: Array<[string, number, number]> = [];
const notes = await steadyClips(actions, {
  stabilize: async (src, startSec, seconds) => {
    asked.push([src, startSec, seconds]);
    return { src: '/media/uploads/shaky.steady-3000-5000.mp4', width: 1080, height: 1920, frames: 300, fps: 60, before: 1.7, after: 0.15 };
  },
}, fps);
assert.deepEqual(asked, [['/media/uploads/shaky.mp4', 3, 5]]);
const item = (actions[0] as Extract<AtomicAction, { type: 'add' }>).item;
// the copy starts 3 s into the source: the clip starts 1 s into the copy, same length and speed
assert.equal(item.src, '/media/uploads/shaky.steady-3000-5000.mp4');
assert.equal(item.srcInFrame, 30);
assert.equal(item.durationInFrames, 90);
assert.deepEqual(item.props?.rsSteady, { src: '/media/uploads/shaky.mp4', srcInFrame: 120, shake: 1.7, after: 0.15 });
assert.equal((actions[1] as Extract<AtomicAction, { type: 'add' }>).item.src, '/media/uploads/calm.mp4');
assert.deepEqual(notes, ['Steadied a shaky clip from another phone: shaky.mp4 (shake 1.7 -> 0.15).']);

// without vidstab the clips stay as they are and the report says why
{
  const again = [add('shaky', { rsShaky: 1.7 })];
  const n = await steadyClips(again, { stabilize: async () => ({ skipped: 'this ffmpeg has no vidstab' }) }, fps);
  assert.equal((again[0] as Extract<AtomicAction, { type: 'add' }>).item.src, '/media/uploads/shaky.mp4');
  assert.deepEqual(n, ['shaky clips stay shaky: this ffmpeg has no vidstab']);
}

console.log('steadyClips.verify: ok');
