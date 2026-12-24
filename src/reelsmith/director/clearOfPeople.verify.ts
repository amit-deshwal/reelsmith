import assert from 'node:assert/strict';
import type { AtomicAction } from '../../editor/reducerActions';
import type { FoundPerson } from './aimMarkers';
import { clearCaptionsOfPeople } from './clearOfPeople';

// The selfie under "bro said it's a simple trek" (1080x1920): the selfie-taker in front with his face found, bro behind
// in a balaclava (body box only). The same boxes as aimMarkers.verify.ts.
const me: FoundPerson = { x: 0.5, y: 0.45, w: 0.5, h: 0.55, score: 0.91, face: { x: 0.68, y: 0.55, w: 0.36, h: 0.2 } };
const bro: FoundPerson = { x: 0.18, y: 0.64, w: 0.41, h: 0.24, score: 0.76 };
const canvas = { width: 1080, height: 1920 };
const assets = [{ id: 'selfie', src: '/media/uploads/selfie.mov', kind: 'video', width: 1080, height: 1920 }];
const clip = { type: 'add', startFrame: 0, item: { id: 'v', track: 'V1', kind: 'video', name: 'selfie', src: '/s', sourceAssetId: 'selfie', srcInFrame: 30, durationInFrames: 90, width: 1080, height: 1920 } } as unknown as AtomicAction;
const line = (id: string, text: string, y: number, extra: Record<string, unknown> = {}) =>
  ({ type: 'add', startFrame: 0, item: { id, track: 'T1', kind: 'text', name: id, durationInFrames: 60, props: { text, fontSize: 96, ...extra }, transform: { y } } }) as unknown as AtomicAction;
const yOf = (a: AtomicAction) => ((a as { item: { transform: { y: number } } }).item.transform.y);

const calls: number[] = [];
const find = async (shot: { sec: number }) => { calls.push(shot.sec); return [me, bro]; };

// the caption on bro's head moves above both heads, still inside the safe area
const onBro = line('t1', "bro said it's a simple trek", 16);
const again = line('t2', "bro said it's a simple trek", 16);
const kept = line('t3', 'day 1', -30);
const behind = line('t4', 'TREK', 16, { rsBehind: true });
const actions = [clip, onBro, again, kept, behind];
assert.deepEqual(await clearCaptionsOfPeople(actions, assets, canvas, 30, find), { moved: 2, stuck: [], notes: [] });
const c = 0.5 + yOf(onBro) / 100, half = (96 * 1.2) / 2 / 1920;
assert.ok(c + half <= 0.55 - 0.02 + 1e-9, `clear above the selfie-taker's face and bro's head (centre ${c.toFixed(3)})`);
assert.ok(c - half >= 250 / 1920, 'inside the safe area');
assert.equal(yOf(kept), -30, 'a line already clear of everyone stays');
assert.equal(yOf(behind), 16, 'a line behind the person is laid across them on purpose');
assert.deepEqual(calls, [1, 1.5, 2.5], 'the first frame of the reel, then a look a second, spread over the line: 0.5 and 1.5 s into the shot, which starts 1 s into the source');

// a head off to the side of a short line is not under it
const short = line('t5', 'hi', 16);
await clearCaptionsOfPeople([clip, short], assets, canvas, 30, async () => [{ x: 0.0, y: 0.6, w: 0.15, h: 0.3, score: 0.8 }]);
assert.equal(yOf(short), 16, 'a short centred line misses a person at the edge');

// nobody found, or the detector failing, changes nothing
const lone = line('t6', "bro said it's a simple trek", 16);
await clearCaptionsOfPeople([clip, lone], assets, canvas, 30, async () => { throw new Error('no wasm'); });
assert.equal(yOf(lone), 16);

// A line drawn by the text engine (rise-lines, typewriter, shine...: a motion graphic placed by props.x/y) is moved the
// same way. Before 2026-11-10 only plain text items were, so most director lines stayed on heads.
import { TEXT_GRAPHIC_CODE } from './textGraphic';
const engine = (id: string, y: number, extra: Record<string, unknown> = {}) =>
  ({ type: 'add', startFrame: 0, item: { id, track: 'T1', kind: 'motion-graphic', name: id, code: TEXT_GRAPHIC_CODE, durationInFrames: 60, width: 1080, height: 1920, props: { text: 'slipped on every single rock\non the way up', fontSize: 100, align: 'left', x: 0.08, y, maxWidth: 0.84, ...extra } } }) as unknown as AtomicAction;
const pY = (a: AtomicAction) => (a as unknown as { item: { props: { y: number } } }).item.props.y;
const rise = engine('g1', 0.66), placed = engine('g2', 0.66, { rsFixedPosition: true }), other = { ...engine('g3', 0.66), item: { ...(engine('g3', 0.66) as { item: object }).item, code: 'const X = () => null;' } } as unknown as AtomicAction;
const pinnedRun = await clearCaptionsOfPeople([clip, rise, placed, other], assets, canvas, 30, find);
assert.equal(pinnedRun.moved, 2);
assert.match(pinnedRun.notes[0]!, /was placed on a head; it moved to y 0\.\d\d/);
const gh = (2 * 100 * 1.08) / 2 / 1920;
assert.ok(pY(rise) + gh <= 0.55 - 0.02 + 1e-9 && pY(rise) - gh >= 250 / 1920, `the engine line clears both heads inside the safe area (y ${pY(rise).toFixed(3)})`);
assert.equal(pY(placed), pY(rise), 'a line the plan placed on a head moves like any other (the agent cannot see the zoomed frame)');
const pinnedClear = engine('g4', 0.2, { rsFixedPosition: true });
await clearCaptionsOfPeople([clip, pinnedClear], assets, canvas, 30, find);
assert.equal(pY(pinnedClear), 0.2, 'a placed line clear of everyone stays where the plan put it');
assert.equal(pY(other), 0.66, 'another motion graphic is not a line');

// a line over a run of cuts sits on several shots: the heads of each are cleared, not only the longest shot's
const second = { type: 'add', startFrame: 40, item: { id: 'v2', track: 'V1', kind: 'video', name: 'top', src: '/media/uploads/top.mov', sourceAssetId: 'top', srcInFrame: 0, durationInFrames: 20, width: 1080, height: 1920 } } as unknown as AtomicAction;
const firstShot = { ...clip, item: { ...(clip as { item: object }).item, durationInFrames: 40 } } as unknown as AtomicAction;
const both = [...assets, { id: 'top', src: '/media/uploads/top.mov', kind: 'video', width: 1080, height: 1920 }];
const tall: FoundPerson = { x: 0.3, y: 0.1, w: 0.4, h: 0.8, score: 0.9, face: { x: 0.4, y: 0.14, w: 0.2, h: 0.12 } };
const over = line('t7', "bro said it's a simple trek", -30);
const perShot = async (shot: { src: string }) => (shot.src.includes('top') ? [tall] : [me, bro]);
assert.equal((await clearCaptionsOfPeople([firstShot, second, over], both, canvas, 30, perShot)).moved, 1, 'the head in the shorter second shot counts');
const oc = 0.5 + yOf(over) / 100;
assert.ok(oc - half >= 0.26 + 0.02 - 1e-9 && oc + half <= 0.55 - 0.02 + 1e-9, `between the tall person's face and the selfie heads (centre ${oc.toFixed(3)})`);

// no height clear of everyone: the line stays and the build is told
const crowd: FoundPerson[] = Array.from({ length: 8 }, (_, i) => ({ x: 0.1, y: 0.1 + i * 0.09, w: 0.8, h: 0.09, score: 0.9, face: { x: 0.2, y: 0.1 + i * 0.09, w: 0.6, h: 0.08 } }));
const jammed = line('t8', "bro said it's a simple trek", 0);
const jam = await clearCaptionsOfPeople([clip, jammed], assets, canvas, 30, async () => crowd);
assert.equal(jam.moved, 0);
assert.equal(yOf(jammed), 0);
assert.match(jam.stuck[0]!, /"bro said it's a simple trek" at 0\.0 s covers a head/);
// RS-1271 (7): a hook line over a burst of five equal shots: the head in the fourth (the Goa car selfie) is looked at
{
  const burst = [0, 1, 2, 3, 4].map((k) => ({ type: 'add', startFrame: k * 12, item: { id: `b${k}`, track: 'V1', kind: 'video', name: 'selfie', src: '/s', sourceAssetId: 'selfie', srcInFrame: 30 * k, durationInFrames: 12, width: 1080, height: 1920 } }) as unknown as AtomicAction);
  const hook = line('hook', 'GOA TRIP WITH THE BOYS', 16);
  const looked: number[] = [];
  const r = await clearCaptionsOfPeople([...burst, hook], assets, canvas, 30, async (shot: { sec: number }) => { looked.push(shot.sec); return shot.sec >= 3 && shot.sec < 4 ? [me] : []; });
  assert.equal(looked.length, 6, 'every shot of the burst, and its first frame');
  assert.equal(r.moved, 1);
  assert.notEqual(yOf(hook), 16);
}
// 2026-12-22: punch captions draw themselves and were never moved: "BOYS NEVER SLEPT?" crossed the driver's eyes
import { punchCaps, punchBox } from './punchCaps';
const punch = (text: string, frames = 60) => { const out: AtomicAction[] = []; punchCaps.build({ W: 1080, H: 1920, fps: 30, start: 0, end: frames, beats: 4, beatFrame: (b: number) => b * 15, seed: 1, text, params: { kicker: '4:24 am' }, id: (...p: Array<string | number>) => p.join('-'), lane: () => 'T1', emit: (a: AtomicAction) => out.push(a), warn: () => {} } as never); return out[0]!; };
const driver: FoundPerson = { x: 0.3, y: 0.3, w: 0.5, h: 0.7, score: 0.9, face: { x: 0.4, y: 0.36, w: 0.25, h: 0.14 } };
const boxOf = (a: AtomicAction) => punchBox((a as { item: { props: object } }).item.props, 1080, 1920);
const loud = punch('BOYS NEVER *SLEPT*?');
assert.ok(boxOf(loud).centre + boxOf(loud).half > 0.36, 'its own place is on the face');
assert.equal((await clearCaptionsOfPeople([clip, loud], assets, canvas, 30, async () => [driver])).moved, 1);
const lb = boxOf(loud);
assert.ok(lb.centre + lb.half <= 0.36 - 0.02 + 1e-9 || lb.centre - lb.half >= 0.5 + 0.02 - 1e-9, `clear of the driver's face (${(lb.centre - lb.half).toFixed(2)}-${(lb.centre + lb.half).toFixed(2)})`);
assert.ok(lb.centre - lb.half >= 250 / 1920 - 1e-9, 'inside the safe area');
const lp = (loud as unknown as { item: { props: { lines: Array<Array<{ w: string }>>; starts: number[]; text: string } } }).item.props;
assert.deepEqual(lp.lines.flat().map((w) => w.w), ['BOYS', 'NEVER', 'SLEPT?'], 'every word kept, in order');
assert.equal(lp.starts.length, 3);
assert.equal(lp.text, lp.lines.map((l) => l.map((w) => w.w).join(' ')).join('\n'));

// people who walk under a held line are seen: nobody at the middle of the shot, a face there at the end
const held = punch('SAME TIME NEXT YEAR.', 90);
const walksIn = async (shot: { sec: number }) => (shot.sec > 3 ? [driver] : []);
assert.equal((await clearCaptionsOfPeople([clip, held], assets, canvas, 30, walksIn)).moved, 1);

// no height is clear for the whole shot (a face low, then one high for a moment): the line goes where it covers least, and
// the agent is told only when it still sits on someone
const low: FoundPerson = { x: 0.2, y: 0.3, w: 0.6, h: 0.5, score: 0.9, face: { x: 0.2, y: 0.3, w: 0.6, h: 0.45 } };
const high: FoundPerson = { x: 0.2, y: 0.1, w: 0.6, h: 0.2, score: 0.9, face: { x: 0.2, y: 0.08, w: 0.6, h: 0.1 } };
const between = punch('SAME BOYS. SAME TIME NEXT YEAR.', 90);
const least = await clearCaptionsOfPeople([clip, between], assets, canvas, 30, async (shot) => (shot.sec < 1.6 ? [low, high] : [low]));
assert.equal(least.moved, 1);
assert.deepEqual(least.stuck, []);
assert.ok(boxOf(between).centre + boxOf(between).half < 0.36, `above the face that stays (${boxOf(between).centre.toFixed(2)})`);
console.log('clearOfPeople.verify: ok');

// Ghoradeshwar cave photo (2026-12-09): two rows of faces, the man in front's face ends at 0.648. With a 2% margin the
// hook line went to 0.72 and its top sat on his chin; with room for chin and neck it goes lower.
{
  const front: FoundPerson = { x: 0.3, y: 0.55, w: 0.4, h: 0.45, score: 0.9, face: { x: 0.42, y: 0.578, w: 0.15, h: 0.07 } };
  const back: FoundPerson = { x: 0.2, y: 0.42, w: 0.6, h: 0.3, score: 0.9, face: { x: 0.3, y: 0.45, w: 0.4, h: 0.06 } };
  const hook = { ...engine('cave', 0.6), item: { ...(engine('cave', 0.6) as { item: { props: object } }).item, props: { text: 'Sunday: no\nbunking', fontSize: 89, align: 'center', x: 0.5, y: 0.6, maxWidth: 0.8 } } } as unknown as AtomicAction;
  assert.equal((await clearCaptionsOfPeople([clip, hook], assets, canvas, 30, async () => [front, back])).moved, 1);
  const half = (2 * 89 * 1.08) / 2 / 1920;
  assert.ok(pY(hook) - half >= 0.648 + 0.6 * 0.07 - 1e-9, `the line clears the front man's chin and neck (y ${pY(hook).toFixed(3)})`);
  assert.ok(pY(hook) + half <= 1 - 360 / 1920, 'inside the safe area');
}
// no height with that room but one with the tight margin: the line takes the tight one rather than staying on a face
{
  const upper: FoundPerson = { x: 0.1, y: 0.1, w: 0.8, h: 0.4, score: 0.9, face: { x: 0.1, y: 0.13, w: 0.8, h: 0.3 } };
  const lower: FoundPerson = { x: 0.1, y: 0.56, w: 0.8, h: 0.4, score: 0.9, face: { x: 0.1, y: 0.56, w: 0.8, h: 0.24 } };
  const squeezed = line('sq', "bro said it's a simple trek", 10);
  const r = await clearCaptionsOfPeople([clip, squeezed], assets, canvas, 30, async () => [upper, lower]);
  assert.deepEqual(r, { moved: 1, stuck: [], notes: [] });
  const sc = 0.5 + yOf(squeezed) / 100;
  assert.ok(sc - half >= 0.45 - 1e-9 && sc + half <= 0.54 + 1e-9, `in the tight gap between the faces (centre ${sc.toFixed(3)})`);
  // already clear by the tight margin and nowhere roomier: it stays
  const stays = line('st', "bro said it's a simple trek", 0);
  assert.deepEqual(await clearCaptionsOfPeople([clip, stays], assets, canvas, 30, async () => [upper, lower]), { moved: 0, stuck: [], notes: [] });
}
// the closing group photo zoomed in (Ghoradeshwar 2026-12-09): the blue-shirt man's face is 0.15 of the frame and ends
// at 0.70, faces above fill the rest. Two lines of 89 px have no room under his chin inside the safe area; one line does.
{
  const blue: FoundPerson = { x: 0.35, y: 0.55, w: 0.4, h: 0.45, score: 0.9, face: { x: 0.42, y: 0.553, w: 0.2, h: 0.15 } };
  const rows: FoundPerson[] = [0.15, 0.27, 0.4].map((y) => ({ x: 0.1, y, w: 0.8, h: 0.1, score: 0.9, face: { x: 0.1, y, w: 0.8, h: 0.09 } }));
  const close = { ...engine('close', 0.6), item: { ...(engine('close', 0.6) as { item: { props: object } }).item, props: { text: 'same time\nnext Sunday?', fontSize: 89, align: 'center', x: 0.5, y: 0.6, maxWidth: 0.8 } } } as unknown as AtomicAction;
  const r = await clearCaptionsOfPeople([clip, close], assets, canvas, 30, async () => [blue, ...rows]);
  assert.deepEqual(r.stuck, []);
  const props = (close as unknown as { item: { props: { text: string; fontSize: number; y: number } } }).item.props;
  assert.equal(props.text, 'same time next Sunday?', 'set on one line');
  assert.ok(props.fontSize < 89 && props.fontSize >= 60, `sized to the width (${props.fontSize} px)`);
  const half = (props.fontSize * 1.08) / 2 / 1920;
  assert.ok(props.y - half >= 0.703 + 0.045 - 1e-9, `clear of his chin with room (y ${props.y.toFixed(3)})`);
  assert.ok(props.y + half <= 1 - 360 / 1920 + 1e-9, 'inside the safe area');
}
// a photo stack: six photos dropped in under one line, the last held shortest; its head is looked at too
{
  const stack = [0, 1, 2, 3, 4, 5].map((k) => ({ type: 'add', startFrame: k * 10, item: { id: `ps${k}`, track: 'V1', kind: 'image', name: 'p', src: `/media/uploads/p${k}.jpg`, sourceAssetId: `p${k}`, durationInFrames: 120 - k * 10, width: 1080, height: 1920 } }) as unknown as AtomicAction);
  const photos = [0, 1, 2, 3, 4, 5].map((k) => ({ id: `p${k}`, src: `/media/uploads/p${k}.jpg`, kind: 'image', width: 1080, height: 1920 }));
  const top = line('stack', 'same time next Sunday?', -20);
  const r = await clearCaptionsOfPeople([...stack, top], photos, canvas, 30, async (shot: { src: string }) => (shot.src.includes('p5') ? [{ x: 0.3, y: 0.25, w: 0.4, h: 0.6, score: 0.9, face: { x: 0.42, y: 0.27, w: 0.16, h: 0.06 } }] : []));
  assert.equal(r.moved, 1, 'the last photo of the stack counts');
}
