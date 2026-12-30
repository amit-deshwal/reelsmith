import assert from 'node:assert/strict';
import type { AgentContext } from '../../agent/context';
import type { MediaAsset } from '../../editor/types';
import { updateDirectorSession } from '../director/directorSession';
import { REELS_EDIT_TOOL_NAMES } from './reelsToolSchemas';
import { execReelsTool, REELS_TOOL_NAMES, type ReelsDeps } from './reelsTools';

for (const n of ['reels_find_objects', 'reels_shots_build']) assert.ok(REELS_TOOL_NAMES.has(n));
assert.ok((REELS_EDIT_TOOL_NAMES as readonly string[]).includes('reels_shots_build'));
const asset = (id: string, kind: MediaAsset['kind'] = 'video'): MediaAsset => ({ id, name: `${id}.mov`, kind, src: `/media/uploads/${id}`, durationInFrames: 300 });
const assets = [asset('sign'), asset('mirror')];
const ctxWith = (items: unknown[]) => ({ getDoc: () => ({ assets }), getProjectId: () => 'p-shots', getState: () => ({ fps: 30, items }) }) as unknown as AgentContext;
const asked: unknown[] = [];
const deps: ReelsDeps = { api: { lookFor: async (looks: Array<{ phrases: string[] }>) => { asked.push(...looks); return looks.map((l) => l.phrases.flatMap((p) => (p === 'yeti' ? [] : [{ phrase: p, score: 0.9, box: [0.1, 0.2, 0.5, 0.4] }]))); } } as never };
const call = (name: string, args: Record<string, unknown>, items: unknown[] = [], d = deps) => execReelsTool(name, args, ctxWith(items), d) as Promise<any>;

const seen = await call('reels_find_objects', { looks: [{ ref: '#2@1.5', things: ['round mirror', 'yeti'] }] });
assert.deepEqual(asked[0], { src: '/media/uploads/mirror', atSec: 1.5, phrases: ['round mirror', 'yeti'] });
assert.equal(seen.looks[0].things[0].size, '20% of the picture');
assert.equal(seen.looks[0].things[1].notFound, true);
assert.match((await call('reels_find_objects', { looks: [{ ref: '#9@1', things: ['x'] }] })).error, /#1-#2/);
assert.match((await call('reels_find_objects', { looks: [{ ref: '#1', things: ['x'] }] }, [], { api: {} as never })).error, /not installed/);

assert.match((await call('reels_shots_build', {})).error, /plan is required/);
assert.match((await call('reels_shots_build', { plan: { shots: [{ clip: '#7', beats: 2 }] } })).error, /no clip #7/);
assert.match((await call('reels_shots_build', { plan: { shots: [{ clip: '#1', beats: 2 }] } }, [{ id: 'x' }])).error, /already has items/);
assert.match((await call('reels_shots_build', { plan: { music: 'nope', shots: [{ clip: '#1', beats: 2 }] } })).error, /unknown music/);
assert.match((await call('reels_shots_build', { plan: { shots: [{ clip: '#1', beats: 2 }, { clip: '#2', beats: 2, join: { type: 'pop-in', to: 'man' } }] } })).error, /not installed/);
// layers name clips too; a thing in any part of the plan needs the model; a black shot is no clip
const planOf = (more: object, shot: object = {}) => call('reels_shots_build', { plan: { shots: [{ clip: '#1', beats: 2, ...shot }, { clip: 'black', beats: 2 }], ...more } });
assert.match((await planOf({ layers: [{ clip: '#7', as: 'card', beat: 0, beats: 2 }] })).error, /no clip #7/);
assert.match((await planOf({ layers: [{ clip: '#2', as: 'cutout', thing: 'man', beat: 0, beats: 2 }] })).error, /not installed/);
assert.match((await planOf({ words: [{ text: 'GOA', beat: 0, beats: 2, behind: 'man' }] })).error, /not installed/);
assert.match((await planOf({}, { accents: [{ type: 'grey', beat: 0, beats: 1, on: 'man' }] })).error, /not installed/);
const saved = { version: 2, shots: [] };
assert.deepEqual((await call('reels_shots_build', {}, [{ id: 'bg', props: { rsShotPlan: saved } }])).plan, saved);
// the clips are read after the timeline takes the footage's rate, so their lengths are in its frames
{
  const order: string[] = [];
  let fps = 30;
  updateDirectorSession('p-shots', { timelineFps: 60 });
  const ctx = { getDoc: () => { order.push(`doc${fps}`); return { assets }; }, getProjectId: () => 'p-shots', getState: () => ({ fps, items: [] }), commands: { setProjectFps: (v: number) => { fps = v; } } } as unknown as AgentContext;
  await execReelsTool('reels_shots_build', { plan: { music: 'nope', shots: [{ clip: '#1', beats: 2 }] } }, ctx, deps);
  assert.equal(fps, 60); assert.equal(order.at(-1), 'doc60');
}
// RS-1316 on shot plans: a place the user never named is refused once, and the story is needed to tell
{
  updateDirectorSession('p-shots', { timelineFps: undefined });
  const tag = (text: string) => ({ shots: [{ clip: '#1', beats: 2 }], music: 'nope', words: [{ text: 'WELCOME TO', beat: 0, beats: 2, sub: { text, look: 'name' } }] });
  assert.match((await call('reels_shots_build', { plan: tag('Anjuna, Goa') })).error, /send `story`/);
  assert.match((await call('reels_shots_build', { story: 'our Goa trip', plan: tag('Anjuna, Goa') })).error, /never named.*"Anjuna"/);
  // once only, and the story is kept: the next call goes on to the song
  assert.match((await call('reels_shots_build', { plan: tag('Anjuna, Goa') })).error, /unknown music/);
  assert.match((await call('reels_shots_build', { plan: tag('Baga') })).error, /never named.*"Baga"/);
  assert.match((await call('reels_shots_build', { plan: tag('Goa') })).error, /unknown music/);
}
console.log('shotTools: ok');
