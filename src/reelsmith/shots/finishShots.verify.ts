import assert from 'node:assert/strict';
import type { AtomicAction } from '../../editor/reducerActions';
import { OBJECT_MATTE_PROP } from '../personMattes';
import { smoothShots, steadyShots } from './finishShots';
import { stageClock } from './stageTimes';

const item = (id: string, at: number, o: { shot?: number; rate?: number; matte?: boolean; shaky?: boolean } = {}): AtomicAction => ({ type: 'add', startFrame: at, item: { id, track: 'V2', kind: 'video', src: `/m/${id}`, name: id, durationInFrames: 30, srcInFrame: 60, width: 1080, height: 1920, ...(o.rate ? { playbackRate: o.rate } : {}), props: { ...(o.shot ? { rsShot: o.shot } : {}), ...(o.matte ? { [OBJECT_MATTE_PROP]: '/mask' } : {}), ...(o.shaky ? { rsShaky: 3 } : {}) } } } as never);
const src = (list: AtomicAction[]) => list.map((a: any) => a.item.src);
const smoothSlow = async (s: string, _from: number, _rate: number, frames: number) => ({ src: `${s}.smooth`, width: 1080, height: 1920, frames }) as never;
{
  // plain slow: smoothed; masked, or under its own shot's cut-out: its own file; the cut-out of another moment does not matter
  const list = [item('plain', 0, { shot: 1, rate: 0.5 }), item('masked', 30, { shot: 2, rate: 0.5, matte: true }), item('under', 60, { shot: 3, rate: 0.5 }), item('over', 60, { shot: 3, rate: 0.5, matte: true }), item('later', 90, { shot: 3, rate: 0.5 }), item('fast', 120, { shot: 4, rate: 2 })];
  assert.deepEqual(await smoothShots(list, { smoothSlow }, 30), []);
  assert.deepEqual(src(list), ['/m/plain.smooth', '/m/masked', '/m/under', '/m/over', '/m/later.smooth', '/m/fast']);
}
{
  const list = [item('a', 0, { shot: 1, shaky: true }), item('b', 0, { shot: 2, shaky: true }), item('b2', 30, { shot: 2, matte: true, shaky: true })];
  const stabilize = async (s: string) => ({ src: `${s}.steady`, width: 1080, height: 1920, frames: 90, fps: 30, before: 3, after: 1 }) as never;
  await steadyShots(list, { stabilize }, 30);
  assert.deepEqual(src(list), ['/m/a.steady', '/m/b', '/m/b2'], 'a shot with masks is left whole');
}
{
  // too slow: the reel goes on as it was, and a late answer changes nothing
  const list = [item('a', 0, { shot: 1, rate: 0.5 })];
  const notes = await smoothShots(list, { smoothSlow: async (...a) => { await new Promise((r) => setTimeout(r, 40)); return smoothSlow(a[0], a[1], a[2], a[3]); } }, 30, undefined, 5);
  assert.match(notes[0]!, /too long/);
  await new Promise((r) => setTimeout(r, 60)); assert.deepEqual(src(list), ['/m/a']);
}
{
  let t = 0; const c = stageClock(() => t);
  await c.run('tracking', async () => { t += 50; }); await c.run('tracking', async () => { t += 20; });
  assert.deepEqual(c.done(), { tracking: 70, total: 70 });
}
console.log('finishShots: ok');
