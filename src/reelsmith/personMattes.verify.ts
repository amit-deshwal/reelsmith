// RS-1274: which clips get saved person mattes, the span and rate they ask for, and an export's state carrying them.
import assert from 'node:assert/strict';
import type { TimelineItem } from '../editor/types';
import { personMatteRequestFor, portalTails, requestPersonMatte, wantsPersonMatte, withPersonMatte, withPersonMattes, PERSON_MATTE_PROP } from './personMattes';

const sticker = [{ id: 'fx1', assetId: 'builtin:fx-sticker', overrides: {} }];
const video = { id: 'v1', track: 'V1', kind: 'video', name: 'walk', src: '/media/uploads/walk.mov', startFrame: 0, durationInFrames: 90, srcInFrame: 45, effects: sticker } as unknown as TimelineItem;
const photo = { ...video, id: 'p1', kind: 'image', src: '/media/uploads/me.jpg' } as unknown as TimelineItem;
const grain = { ...video, id: 'v2', effects: [{ id: 'g', assetId: 'builtin:fx-film-grain', overrides: {} }] } as unknown as TimelineItem;
// an ordinary effect kept to the background reads the person matte too
const background = { ...grain, id: 'v3', effects: [{ id: 'g', assetId: 'builtin:fx-film-grain', overrides: {}, mix: { region: 'background' } }] } as unknown as TimelineItem;

assert.ok(wantsPersonMatte(video));
assert.ok(wantsPersonMatte(background));
assert.ok(!wantsPersonMatte(grain));
assert.ok(!wantsPersonMatte(photo), 'a photo is segmented once in the page: nothing to save');

// the span the clip shows, in source seconds, at the reel's rate
assert.deepEqual(personMatteRequestFor(video, 30), { src: '/media/uploads/walk.mov', fromSec: 1.5, toSec: 4.467, rate: 30 });
// slowed to half speed it shows twice the source frames a second; sped up it shows every other one (the reel's rate is enough)
assert.deepEqual(personMatteRequestFor({ ...video, playbackRate: 0.5 }, 30), { src: '/media/uploads/walk.mov', fromSec: 1.5, toSec: 2.983, rate: 60 });
assert.equal(personMatteRequestFor({ ...video, playbackRate: 2 }, 30)!.rate, 30);
assert.equal(personMatteRequestFor({ ...video, playbackRate: 0.25 }, 30)!.rate, 60, 'at most 60');
assert.equal(personMatteRequestFor({ ...video, playbackRate: 0.5 }, 24)!.rate, 48);
// a transition out of the clip shows its frames past its end
assert.equal(personMatteRequestFor(video, 30, 9)!.toSec, 4.767);
assert.equal(personMatteRequestFor(photo, 30), null);

const asked: Array<{ src: string; fromSec: number; toSec: number; rate: number }> = [];
const fetcher = async (_url: string, init: RequestInit) => {
  const body = JSON.parse(String(init.body)) as (typeof asked)[number];
  asked.push(body);
  return { ok: true, json: async () => (body.src.includes('nohelper') ? { available: false } : { available: true, src: `${body.src}.matte-r${body.rate}.json` }) };
};

// the clip carries its index; asking for the same span twice asks the server once
const withMattes = await withPersonMatte(video, 30, fetcher);
assert.equal(withMattes.props?.[PERSON_MATTE_PROP], '/media/uploads/walk.mov.matte-r30.json');
assert.equal(await withPersonMatte(withMattes, 30, fetcher), withMattes, 'already carried: the same clip');
assert.equal(asked.length, 1);
assert.equal(await withPersonMatte(grain, 30, fetcher), grain);
// no helper: nothing attached, a carried index dropped (MediaPipe draws those frames), and asked again next time
const nohelper = { ...video, id: 'v4', src: '/media/uploads/nohelper.mov' } as unknown as TimelineItem;
assert.equal(await withPersonMatte(nohelper, 30, fetcher), nohelper);
const stale = { ...nohelper, props: { [PERSON_MATTE_PROP]: '/media/uploads/nohelper.mov.matte-r30.json', keep: 1 } } as unknown as TimelineItem;
assert.deepEqual((await withPersonMatte(stale, 30, fetcher)).props, { keep: 1 });
asked.length = 0;
await requestPersonMatte({ src: '/media/uploads/nohelper.mov', fromSec: 1.5, toSec: 4.467, rate: 30 }, fetcher);
assert.equal(asked.length, 1);

// the silhouette portal reads the outgoing clip's matte: that clip gets mattes up to half the transition past its end
const plainOut = { ...grain, id: 'out', src: '/media/uploads/out.mov', srcInFrame: 0 } as unknown as TimelineItem;
const portal = { id: 't1', type: 'silhouette-portal', durationInFrames: 15, outgoingItemId: 'out', incomingItemId: 'v1', trackId: 'V1' };
const fade = { ...portal, id: 't2', type: 'fade', outgoingItemId: 'v2' };
assert.deepEqual([...portalTails({ transitions: [portal, fade, { ...portal, id: 't3', outgoingItemId: 'v3', enabled: false }] })], [['out', 8]]);
assert.deepEqual([...portalTails({})], []);

// an export's state: the timeline and its nested sequences; untouched parts keep their identity
asked.length = 0;
const nested = { id: 's1', fps: 25, items: [{ ...video, id: 'v5', src: '/media/uploads/nested.mov' }] };
const state = { fps: 30, items: [plainOut, grain, video], transitions: [portal, fade], sequenceTimelines: { s1: nested }, captions: { lines: [] } };
const out = await withPersonMattes(state, fetcher);
assert.notEqual(out, state);
assert.equal(out.captions, state.captions);
assert.equal(out.items[1], grain, 'no person effect, no portal: unchanged');
assert.equal(out.items[0]!.props?.[PERSON_MATTE_PROP], '/media/uploads/out.mov.matte-r30.json');
assert.equal(out.items[2]!.props?.[PERSON_MATTE_PROP], '/media/uploads/walk.mov.matte-r30.json');
assert.equal((out.sequenceTimelines.s1.items[0] as TimelineItem).props?.[PERSON_MATTE_PROP], '/media/uploads/nested.mov.matte-r25.json', "at the sequence's own rate");
assert.deepEqual(asked.find((a) => a.src.endsWith('out.mov')), { src: '/media/uploads/out.mov', fromSec: 0, toSec: 3.233, rate: 30 }, 'through the transition');
const none = { fps: 30, items: [grain] };
assert.equal(await withPersonMattes(none, fetcher), none);

console.log('personMattes.verify: ok');
