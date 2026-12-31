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
// the song's lift lands on the drop through the tool: stage 1's own start used to be filled in and turned that off
{
  const energy = Array.from({ length: 128 }, (_, i) => (i >= 60 && i < 64 ? 0.05 : i >= 64 ? 0.4 : 0.28));
  const grid = { durationSec: 64, beatTimesSec: energy.map((_, i) => i * 0.5), beatsPerBar: 4, downbeatIndex: 0, energyPerBeat: energy };
  const song = { ...asset('tune', 'audio'), durationInFrames: 1920 };
  const reel = async (project: string, session: object, shots: unknown[], more: object = {}, beats: object = grid) => {
    updateDirectorSession(project, { song: { assetId: 'tune', musicStart: 10 }, ...session });
    let built: any;
    const ctx = { getDoc: () => ({ assets: [...assets, song] }), getProjectId: () => project, getState: () => ({ fps: 30, width: 1080, height: 1920, items: [], tracks: {} }), commands: { batch: (actions: any) => { built = actions; } } } as unknown as AgentContext;
    const out = await execReelsTool('reels_shots_build', { story: 'the boys in "PURE BLISS"', plan: { music: 'tune', shots, ...more } }, ctx, { api: { clipFeatures: async () => null, musicGrid: async () => beats } } as never) as any;
    assert.equal(out.ok, true, JSON.stringify(out));
    return { out, music: built.find((a: any) => a.item?.kind === 'audio' && a.item.track.startsWith('A') && a.item.sourceAssetId === 'tune')?.item, plan: built.find((a: any) => a.item?.props?.rsShotPlan)?.item.props.rsShotPlan };
  };
  const shots = [{ clip: '#1@1', beats: 8 }, { clip: '#2@1', beats: 8, part: 'drop' }];
  const r = await reel('p-drop', {}, shots);
  assert.equal(r.out.song.startsAtSec, 28); assert.equal(r.out.song.dropAtSongSec, 32); assert.equal(r.out.song.risesAtDrop, true);
  assert.equal(r.music.srcInFrame, 28 * 30, 'the song on the timeline starts there too');
  assert.equal(r.plan.musicStart, undefined, 'the saved plan does not pin the start');
  const asked = await reel('p-drop-asked', { songFromAsked: true }, shots);
  assert.equal(asked.out.song.startsAtSec, 10); assert.equal(asked.out.song.risesAtDrop, false); assert.match(asked.out.notes.join(), /does not get louder/);
  assert.equal((await reel('p-drop-none', {}, [shots[0], { clip: '#2@1', beats: 8 }])).out.song.startsAtSec, 10, 'no drop: stage 1 decides');
  assert.equal((await reel('p-drop-flat', {}, shots, {}, { ...grid, energyPerBeat: undefined })).out.song.startsAtSec, 10, 'no place found: stage 1 decides');
  const half = await reel('p-drop-half', {}, [{ clip: '#1@1', beats: 8.5 }, shots[1]], { words: [{ text: 'GOA', beat: 8.5, beats: 2 }, { text: 'PURE BLISS', beat: 11, beats: 2 }, { text: 'making memories', beat: 13, beats: 2 }] });
  assert.equal(half.out.song.dropAtSongSec, 32); assert.equal(half.out.song.risesAtDrop, true); assert.equal(half.plan.words[0].beat, 9);
  assert.match(half.out.notes.join(), /"making memories" could sit on any reel/); assert.doesNotMatch(half.out.notes.join(), /"PURE BLISS"/);
}
console.log('shotTools: ok');
