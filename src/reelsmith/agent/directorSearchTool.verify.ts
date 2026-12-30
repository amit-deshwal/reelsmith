import assert from 'node:assert/strict';
import type { AgentContext } from '../../agent/context';
import type { MediaAsset } from '../../editor/types';
import { execReelsTool, REELS_TOOL_NAMES, type ReelsDeps } from './reelsTools';

assert.ok(REELS_TOOL_NAMES.has('reels_find_shots'));
const asset = (id: string, kind: MediaAsset['kind'] = 'video'): MediaAsset => ({ id, name: `${id}.mov`, kind, src: `/media/uploads/${id}`, durationInFrames: 300 });
const assets = [asset('lake'), asset('group'), asset('dinner'), asset('song', 'audio')];
const ctx = { getDoc: () => ({ assets }), getProjectId: () => 'p-find', getState: () => ({ fps: 30, items: [] }) } as unknown as AgentContext;
// a toy space: axis 0 = water, 1 = people, 2 = food
const frames = [
  { assetId: 'lake', sampleTime: 1, vector: [1, 0, 0] }, { assetId: 'lake', sampleTime: 8, vector: [0.7, 0.2, 0] },
  { assetId: 'group', sampleTime: 2, vector: [0.1, 1, 0] }, { assetId: 'dinner', sampleTime: 3, vector: [0, 0.1, 1] },
];
// the query 'a tank of tigers' points almost nowhere the frames do
const vectorOf: Record<string, number[]> = { 'a calm lake': [1, 0, 0], 'friends laughing': [0, 1, 0], 'a tank of tigers': [0.3, 0.3, 0.3, 5] };
const deps: ReelsDeps = {
  api: {} as never,
  semantic: async (_id, visual, texts) => {
    assert.deepEqual(visual.map((a) => a.id), ['lake', 'group', 'dinner'], 'only the pictures, in the director\'s order');
    return { frames, queries: texts.map((t) => vectorOf[t] ?? [0.3, 0.3, 0.3]) };
  },
};
const call = (args: Record<string, unknown>, d: ReelsDeps = deps) => execReelsTool('reels_find_shots', args, ctx, d) as Promise<any>;

const out = await call({ queries: ['a calm lake', 'friends laughing'] });
assert.equal(out.results.length, 2);
assert.equal(out.results[0].shots[0].ref, '#1@1', 'the lake is clip #1, at its water frame');
assert.equal(out.results[0].shots[0].shows, 'sure', 'a frame that is exactly the phrase');
assert.equal(out.results[1].shots[0].ref, '#2@2', 'the group is clip #2');
assert.ok(out.results[0].shots.every((s: { ref: string }, i: number, all: Array<{ ref: string }>) => all.findIndex((x) => x.ref.split('@')[0] === s.ref.split('@')[0]) === i), 'one shot per clip');
assert.match(out.note, /shows: sure/);

// a phrase nothing in the footage matches says so
const weak = await call({ queries: ['a tank of tigers'] });
assert.ok(weak.results[0].shots.length > 0);
assert.equal(weak.results[0].shots[0].shows, 'weak');
assert.match(weak.results[0].none, /nothing in the footage shows this/);
assert.equal(out.results[0].none, undefined, 'a phrase that is in the footage has no warning');
// RS-1272 (1): when only some clips were read, a weak match is not "nothing shows this"; under 60% read the search says it is unavailable
{
  const only = (ids: string[]): ReelsDeps => ({ ...deps, semantic: async (_id, _visual, texts) => ({ frames: frames.filter((f) => ids.includes(f.assetId)), queries: texts.map((t) => vectorOf[t] ?? [0.3, 0.3, 0.3]) }) });
  const two = await call({ queries: ['a tank of tigers'] }, only(['lake', 'group']));
  assert.equal(two.results[0].none, undefined);
  assert.match(two.results[0].unsure, /none of the 2 clips read shows this; 1 were not read \(#3\)/);
  assert.equal(two.searchUnavailable, undefined);
  const one = await call({ queries: ['a tank of tigers'] }, only(['lake']));
  assert.match(one.searchUnavailable, /read only 1 of 3 clips/);
}

// limit is clamped; more than eight phrases are cut
const many = await call({ queries: Array.from({ length: 12 }, () => 'a calm lake'), limit: 99 });
assert.equal(many.results.length, 8);
assert.ok(many.results[0].shots.length <= 3, 'three clips, so at most three different shots');

// no phrases, no model, no clips
assert.match((await call({}) as { error: string }).error, /queries is required/);
assert.match((await call({ queries: ['x'] }, { api: {} as never }) as { error: string }).error, /not available/);
assert.match((await call({ queries: ['x'] }, { api: {} as never, semantic: async () => null }) as { error: string }).error, /not installed/);
const empty = { getDoc: () => ({ assets: [asset('song', 'audio')] }), getProjectId: () => 'p-empty', getState: () => ({ fps: 30, items: [] }) } as unknown as AgentContext;
assert.match((await execReelsTool('reels_find_shots', { queries: ['x'] }, empty, deps) as { error: string }).error, /No clips/);
// 2026-12-22: a still cannot tell a jump from people standing in the pool, so an action is never "sure"
{
  vectorOf['jumping into the lake'] = [1, 0, 0];
  const act = await call({ queries: ['jumping into the lake', 'a calm lake'] });
  assert.equal(act.results[0].shots[0].shows, 'maybe');
  assert.match(act.results[0].unseen, /action is not confirmed/);
  assert.equal(act.results[1].shots[0].shows, 'sure');
  assert.equal(act.results[1].unseen, undefined);
}
// a splash heard is a swim as often as a jump: it does not lift the warning, nor stand in for it when the stills say no
{
  const heardClips = [{ n: 1, features: { sounds: [{ tag: 'splash', from: 4, to: 5, peak: 0.8 }] } }];
  vectorOf['jumping into a volcano'] = [0.3, 0.3, 0.3, 5];
  const r = await call({ queries: ['jumping into the lake', 'jumping into a volcano'], heardClips });
  assert.equal(r.results[0].heard.length, 1);
  assert.match(r.results[0].unseen, /the sound does not prove it either/);
  assert.equal(r.results[1].shots[0].shows, 'weak');
  assert.match(r.results[1].unseen, /by ear only/);
  const deaf = await call({ queries: ['jumping into the lake'], heardClips }, { api: {} as never });
  assert.match(deaf.results[0].unseen, /by ear only/);
}
// RS-1332: the shot checker settles an action and a "maybe"; what it did not settle stays as it was
{
  vectorOf['a lake, sort of'] = [0.11, 0, 0, 1];
  const asked: Array<{ src: string; phrase: string; scan?: boolean }> = [];
  const withCheck = (answer: (phrase: string) => unknown): ReelsDeps => ({ ...deps, api: { checkClips: async (items: typeof asked) => { asked.push(...items); return items.map((i) => answer(i.phrase)); } } as never });
  const queries = ['jumping into the lake', 'a lake, sort of', 'a calm lake', 'a tank of tigers'];
  const yes = await call({ queries }, withCheck(() => ({ yes: true, said: 'Yes. A person jumps.', fromSec: 4, toSec: 7.5 })));
  assert.deepEqual(asked.map((a) => [a.phrase, a.scan]), [['jumping into the lake', true], ['a lake, sort of', undefined], ['jumping into the lake', true]], 'an action on its best clips, a maybe on its best; not the sure one, not the weak one');
  assert.equal(yes.results[0].shots[0].shows, 'sure');
  assert.equal(yes.results[0].shots[0].ref, '#1@4', 'an action is pointed at where it was seen');
  assert.match(yes.results[0].looked, /between 4 and 7.5 s/);
  assert.equal(yes.results[0].unseen, undefined);
  assert.equal(yes.results[1].shots[0].ref, '#1@1');
  assert.match(yes.results[1].looked, /confirms it/);
  const no = await call({ queries }, withCheck(() => ({ yes: false, said: 'No. Three men are in the pool.' })));
  assert.equal(no.results[0].shots[0].shows, 'weak');
  assert.match(no.results[0].looked, /does not show this \("Three men are in the pool\."\)/);
  for (const open of [{ error: 'not installed' }, { yes: false, said: 'No.', partly: true }]) {
    const r = await call({ queries }, withCheck(() => open));
    assert.equal(r.results[0].shots[0].shows, 'maybe');
    assert.match(r.results[0].unseen, /action is not confirmed/);
  }
  // the clip with the action ranks second: it is found and comes first
  vectorOf['falling into the water'] = [1, 0.2, 0, 0];
  const second = await call({ queries: ['falling into the water'] }, { ...deps, api: { checkClips: async (items: typeof asked) => items.map((i) => (i.src.endsWith('group') ? { yes: true, said: 'Yes.', fromSec: 0, toSec: 3.5 } : { yes: false, said: 'No.' })) } as never });
  assert.deepEqual(second.results[0].shots.slice(0, 2).map((s: { ref: string; shows: string }) => [s.ref, s.shows]), [['#2@0', 'sure'], ['#1@8', 'weak']]);
  assert.match(second.results[0].looked, /seen in #2/);
  asked.length = 0;
  await call({ queries, withinMs: 3000 }, withCheck(() => ({ error: 'x' })));
  assert.equal(asked.length, 0, 'no time left: not asked');
}
console.log('directorSearchTool.verify: ok');
