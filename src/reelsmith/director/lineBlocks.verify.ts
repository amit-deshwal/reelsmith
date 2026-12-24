// Every text style and graphic the director can use is either kept off faces or listed with the reason it is not. A new
// one in neither list, or one whose box the passes cannot see, fails here: punch captions slipped through until 2026-12-22.
import assert from 'node:assert/strict';
import type { AtomicAction } from '../../editor/reducerActions';
import type { PlanValue } from '../../../shared/reelsmith/directorPlan';
import type { FoundPerson } from './aimMarkers';
import { resolveParams, tagLine } from './assembleDirector';
import { clearCaptionsOfPeople } from './clearOfPeople';
import { buildGraphics, GRAPHICS } from './graphics';
import { blocksOf, GRAPHIC_PLACING, stripOf, lineBox, TEXT_PLACING, variants, type Block } from './lineBlocks';
import { layoutLines } from './lineLayout';
import { TEXT_STYLES } from './moves';
import { bandLine } from './bandText';
import { punchBox, punchSmaller, punchWords } from './punchCaps';
import { stickerHalf, stickerSpot } from './stickerSpots';
import { lookFrames, looksUnder, picturesOf, type Add } from './underLine';
import { withTitleClear } from '../titleClear';
import { drawnRect } from '../captionPlace';

const fps = 30;
const CANVASES = [{ width: 1080, height: 1920 }, { width: 1920, height: 1080 }, { width: 1080, height: 1350 }, { width: 1080, height: 1080 }];
const shotOf = (canvas: { width: number; height: number }, extra: Record<string, unknown> = {}) =>
  ({ type: 'add', startFrame: 0, item: { id: 'v', track: 'V2', kind: 'video', name: 'c', src: '/c.mp4', sourceAssetId: 'c', srcInFrame: 0, durationInFrames: 180, ...canvas, ...extra } }) as unknown as AtomicAction;
const assetsOf = (canvas: { width: number; height: number }) => [{ id: 'c', src: '/c.mp4', kind: 'video', ...canvas }];
const built = (style: string, text: string, canvas: { width: number; height: number }, given: Record<string, PlanValue> = {}) => {
  const def = TEXT_STYLES.find((s) => s.id === style)!, out: AtomicAction[] = [];
  def.build({ W: canvas.width, H: canvas.height, fps, start: 0, end: 150, beats: 10, beatFrame: (b) => Math.round(b * 15), seed: 1, text, params: resolveParams(def.params, given, '', []),
    id: (...p) => p.join('-'), lane: (n) => `T${n + 1}`, emit: (a) => out.push(tagLine(a, 's1', text, style)), warn: () => {} });
  return out;
};
const WORDS: Record<string, string> = {
  'route-map': 'Mumbai / Lonavala', 'boarding-pass': 'Delhi / Goa', 'chat-bubbles': 'are we there yet / 2 more hours', notification: 'Mom / where are you??', sticker: 'OMG',
  countdown: '3 / 2 / 1', 'hud-stats': 'ALT 1424 m / DIST 18 km', 'loading-bar': 'loading weekend... / 100% vacation', 'cta-card': 'PUNE TREKKERS / Join free', 'type-stack': 'ONE / LAST / TRIP', 'handle-tag': '@club',
};
const graphic = (id: string, canvas: { width: number; height: number }, params: Record<string, PlanValue> = {}) => {
  const out: AtomicAction[] = [];
  buildGraphics([{ graphic: id, text: WORDS[id], from: 0, to: 0, params } as never], { W: canvas.width, H: canvas.height, fps, clock: (b) => b * 0.5, sectionBeats: [{ b0: 0, b1: 10 }], focusAt: () => undefined, geoProps: () => ({}),
    resolveParams, id: (...p) => p.join('-'), emit: (a) => out.push(a), sound: () => {}, warn: () => {} });
  return out;
};
const top = (b: Block) => b.centre - b.half, bottom = (b: Block) => b.centre + b.half;
const only = (actions: AtomicAction[], canvas: { width: number; height: number }) => { const b = blocksOf(actions, canvas); assert.equal(b.length, 1); return b[0]!; };
/** Someone whose face is on this box, in the middle of it. */
const faceOn = (b: Block): FoundPerson => { const x = (b.x0 + b.x1) / 2 - 0.04, y = b.centre - 0.01; return { x, y, w: 0.08, h: 0.2, score: 0.9, face: { x, y, w: 0.08, h: 0.02 } }; };
const known = (id: string, list: Record<string, unknown>, what: string) => assert.ok(list[id], `${what} "${id}" is new: in lineBlocks.ts, give it a box the passes can move ('moved') or say why it stays on whoever is under it`);

for (const canvas of CANVASES) {
  const size = `${canvas.width}x${canvas.height}`;
  for (const { id } of TEXT_STYLES) {
    known(id, TEXT_PLACING, 'the text style');
    const items = built(id, 'never slept', canvas);
    if (TEXT_PLACING[id] !== 'moved') { assert.ok(blocksOf(items, canvas).every((b) => b.fixed), `${id} is listed as staying but would be moved`); continue; }
    assert.ok(items.length, `${id} builds a line`);
    for (const a of items) assert.ok(lineBox((a as Add).item, canvas), `${id} (${size}): an item the passes cannot see (${(a as Add).item.name})`);
    const before = only(items, canvas), man = faceOn(before);
    assert.equal((await clearCaptionsOfPeople([shotOf(canvas), ...items], assetsOf(canvas), canvas, fps, async () => [man])).moved, 1, `${id} (${size}) is moved off a face`);
    const after = only(items, canvas);
    assert.ok(bottom(after) <= man.face!.y - 0.02 + 1e-6 || top(after) >= man.face!.y + 0.02 + 0.02 - 1e-6, `${id} (${size}) is clear of the face (${top(after).toFixed(3)}-${bottom(after).toFixed(3)}, face ${man.face!.y.toFixed(3)})`);
  }
  for (const { id } of GRAPHICS) {
    known(id, GRAPHIC_PLACING, 'the graphic');
    const items = graphic(id, canvas);
    if (GRAPHIC_PLACING[id] !== 'moved') { assert.deepEqual(blocksOf(items, canvas), [], `${id} is listed as staying but would be moved`); continue; }
    if (id === 'sticker') {
      const props = (items[0] as Add).item.props as Record<string, unknown>, [x, y] = stickerSpot(props, 0);
      const man: FoundPerson = { x: x - 0.04, y, w: 0.08, h: 0.2, score: 0.9, face: { x: x - 0.04, y, w: 0.08, h: 0.02 } };
      await clearCaptionsOfPeople([shotOf(canvas), ...items], assetsOf(canvas), canvas, fps, async () => [man]);
      const now = (items[0] as Add).item.props as Record<string, unknown>, half = stickerHalf('OMG', now, canvas);
      const [nx, ny] = stickerSpot(now, 0);
      assert.ok(Math.abs(nx - x) >= half[0] + 0.04 || Math.abs(ny - (y + 0.01)) >= half[1] + 0.01, `sticker (${size}) is clear of the face`);
      continue;
    }
    const before = only(items, canvas), height = 2 * before.half;
    // on the face it covers (at its lower edge, so a tall card has room above it)
    const man = { ...faceOn(before), face: { ...faceOn(before).face!, y: bottom(before) - 0.03 } };
    await clearCaptionsOfPeople([shotOf(canvas), ...items], assetsOf(canvas), canvas, fps, async () => [man]);
    const after = only(items, canvas);
    assert.ok(Math.abs(2 * after.half - height) < 1e-6, `${id} (${size}): the component's own y moves its box, nothing else`);
    assert.ok(bottom(after) <= man.face.y - 0.02 + 1e-6 || top(after) >= man.face.y + 0.04 - 1e-6, `${id} (${size}) is clear of the face (${top(after).toFixed(3)}-${bottom(after).toFixed(3)}, face ${man.face.y.toFixed(3)})`);
  }
}
for (const [list, ids] of [[TEXT_PLACING, TEXT_STYLES.map((s) => s.id)], [GRAPHIC_PLACING, GRAPHICS.map((g) => g.id)]] as const) assert.deepEqual(Object.keys(list).filter((k) => !ids.includes(k)), [], 'no entry for a style that is gone');
// a card that covers no picture stays
const tall = CANVASES[0]!;
assert.deepEqual(blocksOf(graphic('cta-card', tall, { solid: true }), tall), []);
assert.deepEqual(blocksOf(graphic('route-map', tall, { full: true }), tall), []);

// the handle tag: inside the safe area, under the chapter bars when both are on, and lines keep off it
{
  const tag = stripOf((graphic('handle-tag', tall)[0] as Add).item, tall)!;
  assert.ok(tag.y[0] >= 250 / 1920, `the tag starts at ${tag.y[0]}`);
  for (const canvas of CANVASES) {
    const out: AtomicAction[] = [];
    buildGraphics([{ graphic: 'chapter-bar', text: 'Day 1', from: 0, to: 0 }, { graphic: 'handle-tag', text: '@club', from: 0, to: 0 }] as never, { W: canvas.width, H: canvas.height, fps, clock: (b) => b * 0.5, sectionBeats: [{ b0: 0, b1: 10 }], focusAt: () => undefined,
      resolveParams, id: (...p) => p.join('-'), emit: (a) => out.push(a), sound: () => {}, warn: () => {} });
    const [bars, t] = out.map((a) => stripOf((a as Add).item, canvas)!);
    assert.ok(t!.y[0] > bars!.y[1], 'the tag is under the chapter bars');
  }
  const items = [...graphic('handle-tag', tall), ...built('slam', 'one more', tall, { y: 0.16, x: 0.3 })];
  await layoutLines(items, [], tall, fps, async () => null);
  assert.ok(top(only(items, tall)) >= tag.y[1], 'the line makes way for the tag');
}
// the title band never wraps by itself: measured widths of Inter 700 (CoreText, 2026-12-22)
for (const [text, em] of [['WWW MMM WOW', 9.23], ['when mom swims with mango women', 18.53], ['PUNE TRAFFIC ONLY CHILLS AFTER MIDNIGHT', 22.91]] as const) {
  for (const { width, height } of CANVASES) {
    const b = bandLine(text, width, height);
    if (!b.text.includes('\n')) assert.ok(em * b.fontSize <= width - 192, `"${text}" at ${b.fontSize} px on ${width}x${height}`);
  }
}
{
  const long = bandLine('when you finally plan the trip and every single friend says yes to it', 1080, 1920);
  assert.equal(long.text.split('\n').length, 2, 'a long line is set on two rather than tiny');
  assert.ok(long.fontSize >= 34, `${long.fontSize} px`);
}

// the shuffling title and its small words move as one; so do the words of a line on the beat
{
  const items = built('title-shuffle', 'GOA', tall);
  const ys = () => items.map((a) => ((a as Add).item.transform as { y: number }).y);
  const was = ys();
  const looked: number[] = [];
  const r = await clearCaptionsOfPeople([shotOf(tall), ...items], assetsOf(tall), tall, fps, async (s) => { looked.push(s.sec); return [{ x: 0.4, y: 0.5, w: 0.2, h: 0.4, score: 0.9, face: { x: 0.4, y: 0.5, w: 0.2, h: 0.05 } }]; });
  assert.equal(r.moved, 1);
  const by = ys().map((y, i) => y - was[i]!);
  assert.ok(Math.abs(by[0]!) > 1 && by.every((d) => Math.abs(d - by[0]!) < 1e-9), `every part by the same step (${by.slice(0, 4).map((d) => d.toFixed(2)).join(', ')})`);
  assert.ok(looked.length <= 5, `one line, not one look per scrambled letter state (${looked.length})`);
  // and the layout pass does not take the small words for another line in the title's way
  const again = ys();
  await layoutLines([shotOf(tall), ...items], assetsOf(tall), tall, fps, async () => null);
  assert.deepEqual(ys(), again);
  const words = built('words-on-beat', 'we never slept', tall);
  const walker = async (s: { sec: number }) => (s.sec < 1.5 ? [{ x: 0.4, y: 0.48, w: 0.2, h: 0.4, score: 0.9, face: { x: 0.4, y: 0.48, w: 0.2, h: 0.05 } }] : []);
  await clearCaptionsOfPeople([shotOf(tall), ...words], assetsOf(tall), tall, fps, walker);
  assert.equal(new Set(words.map((a) => ((a as Add).item.transform as { y: number }).y.toFixed(6))).size, 1, 'one height for every word');
  // each word is judged against the shot it shows over: a face under the third word only, beside the first two
  const face = (y: number, h: number, x = 0.35, w = 0.3): FoundPerson => ({ x, y, w, h: 0.4, score: 0.9, face: { x, y, w, h } });
  const run = async (at: (sec: number) => FoundPerson[]) => {
    const line = built('words-on-beat', 'boys, never slept', tall);
    const res = await clearCaptionsOfPeople([shotOf(tall), ...line], assetsOf(tall), tall, fps, async (s) => at(s.sec));
    return { res, y: line.map((a) => 0.5 + ((a as Add).item.transform as { y: number }).y / 100) };
  };
  // words show for 0-0.5, 0.5-1 and 1-5 s; the "BOYS," shot has a man at its left edge, clear of the word
  const edge = await run((sec) => (sec < 0.5 ? [face(0.48, 0.05, 0, 0.1)] : []));
  assert.deepEqual([edge.res.moved, ...edge.y], [0, 0.5, 0.5, 0.5]);
  // like the run of 2026-12-22 (read off its frame by eye): a selfie face from 0.57 down, its hair from 0.453, and "SLEPT" at 0.484. All three words go up together
  const slept = await run((sec) => (sec > 1 ? [face(0.57, 0.26)] : []));
  assert.equal(slept.res.moved, 1);
  assert.ok(slept.y.every((y) => y === slept.y[0]) && slept.y[0]! + 0.036 <= 0.453, `clear of the hair (${slept.y.map((y) => y.toFixed(3)).join(', ')})`);
  // a face high under one word and low under another, no height free for both: each word keeps off its own
  const own = await run((sec) => (sec < 0.5 ? [face(0.14, 0.38)] : sec > 1 ? [face(0.5, 0.35)] : []));
  assert.ok(own.y[0]! - 0.036 >= 0.52 && own.y[2]! + 0.036 <= 0.5, own.y.map((y) => y.toFixed(3)).join(', '));
  assert.deepEqual(own.res.stuck, []);
  // titleClear.ts, before it: the small words were moved off the face alone, away from their title
  const clip = { assetId: 'c', kind: 'video', durationInFrames: 180, sourceAnalysis: { windows: [{ startFrame: 0, endFrame: 180, focusRect: { x: 0.3, y: 0.4, w: 0.4, h: 0.1 } }] } } as never;
  const fresh = built('title-shuffle', 'GOA', tall);
  assert.deepEqual(withTitleClear([shotOf(tall), ...fresh], [clip], tall).slice(1), fresh);
}

// punch captions: the box is what is drawn. Measured in headless Chrome on 9:16 at 140 px: two lines with a tag 0.302-0.498
{
  const props = { lines: [[{ w: 'BOYS', hi: false }, { w: 'NEVER', hi: false }], [{ w: 'SLEPT?', hi: true }]], fontSize: 140, kicker: '4:24 am' };
  const b = punchBox(props, 1080, 1920);
  assert.ok(Math.abs(b.centre - b.half - 0.302) < 0.002 && Math.abs(b.centre + b.half - 0.498) < 0.002);
  // a tag wider than its one-word line
  const go = { lines: [[{ w: 'GO', hi: false }]], fontSize: 140, kicker: 'somewhere above Lonavala' };
  assert.ok(punchBox(go, 1080, 1920).x1 - punchBox(go, 1080, 1920).x0 > 0.45);
  assert.ok(punchBox({ ...go, kicker: '' }, 1080, 1920).x1 - punchBox({ ...go, kicker: '' }, 1080, 1920).x0 < 0.2);
  // smaller, the writer's own "/" break is tried before a new wrap
  const lines = punchWords('LEGS: DEAD. / MOOD: *ELITE*.');
  assert.deepEqual(punchSmaller({ lines, fontSize: 100 }, 0.8, 1080, false).lines, lines);
  assert.ok(blocksOf(built('punch-caps', 'GO', tall, { y: 0.2 }), tall)[0]!.pinned, 'a height the plan gave is the plan\'s');
}
// nowhere clear: letters are not shrunk for a small gain, and the plan is told
{
  const wall: FoundPerson = { x: 0, y: 0, w: 1, h: 1, score: 0.9, face: { x: 0, y: 0.05, w: 1, h: 0.9 } };
  const loud = built('punch-caps', 'BOYS NEVER *SLEPT*?', tall);
  const size = () => ((loud[0] as Add).item.props as { fontSize: number }).fontSize, was = size();
  const r = await clearCaptionsOfPeople([shotOf(tall), ...loud], assetsOf(tall), tall, fps, async () => [wall]);
  assert.equal(size(), was);
  assert.equal(r.moved, 0);
  assert.equal(r.stuck.length, 1);
}
// smaller ways of a line made of parts keep the parts in their order
assert.ok(variants(only(built('title-shuffle', 'GOA', tall), tall), tall).every((v) => v.half < only(built('title-shuffle', 'GOA', tall), tall).half));

// looks: inside the shot; the file the clip plays; people in a window graphic
{
  assert.deepEqual(lookFrames(10, 11, 30), [10]);
  assert.deepEqual(lookFrames(1, 301, 30).length, 4);
  // RS-1319: the reel's first frame is looked at as well: the camera swung off a face before the middle of the shot
  assert.deepEqual(lookFrames(0, 30, 30), [0, 15]);
  assert.deepEqual(lookFrames(0, 1, 30), [0]);
  // a rewound clip has a file of its own and no asset
  const rewound = shotOf(tall, { src: '/c-reversed.mp4', sourceAssetId: undefined });
  const [look] = looksUnder([rewound as Add], new Map(), tall, fps, 0, 30, 8);
  assert.equal(look!.shot.src, '/c-reversed.mp4');
  const { graphic: windowed } = await import('./moveKit');
  const out: AtomicAction[] = [];
  const source = (src: string) => ({ src, kind: 'video' as const, width: 1080, height: 1920, inSec: 2, fromSec: 0 });
  windowed({ W: 1080, H: 1920, fps, id: (...p: unknown[]) => p.join('-'), layer: () => 'V2', emit: (a: AtomicAction) => out.push(a) } as never, 0, ['w'], 'halves', 0, 60, { a: source('/a.mp4'), b: source('/b.mp4') }, [
    { s: 'a', from: 0, to: 2, cover: 'frame', keys: [{ t: 0, win: [0, 0, 1080, 1920] }] },
    { s: 'b', from: 0, to: 2, cover: 'frame', keys: [{ t: 0, win: [540, 0, 540, 1920], anchor: [0, 0, 1080, 1920] }] },
  ]);
  const looks = looksUnder(picturesOf(out), new Map(), tall, fps, 0, 30, 8);
  assert.deepEqual(looks.map((l) => l.key), ['/a.mp4@2.0', '/b.mp4@2.0', '/a.mp4@2.5', '/b.mp4@2.5']);
  assert.deepEqual(looks[1]!.on({ x: 0.4, y: 0.4, w: 0.2, h: 0.1 })!.x.map((v) => Math.round(v * 100)), [50, 60], 'only what the window shows');
  assert.equal(looks[1]!.on({ x: 0.1, y: 0.4, w: 0.2, h: 0.1 }), null);
  const line = built('caption', 'one more time', tall);
  const man: FoundPerson = { x: 0.3, y: 0.7, w: 0.4, h: 0.3, score: 0.9, face: { x: 0.4, y: 0.7, w: 0.2, h: 0.05 } };
  assert.equal((await clearCaptionsOfPeople([...out, ...line], [], tall, fps, async () => [man])).moved, 1, 'a line over before / after leaves the face in it');
}

// a line keeps off the heads clearOfPeople saw, in shots the layout pass does not look at, when it leaves another line
{
  const shots = [0, 1, 2, 3, 4, 5].map((k) => ({ ...shotOf(tall, { id: `v${k}`, src: `/c${k}.mp4`, sourceAssetId: `c${k}`, durationInFrames: 20 }), startFrame: k * 20 }) as unknown as AtomicAction);
  const assets = [0, 1, 2, 3, 4, 5].map((k) => ({ id: `c${k}`, src: `/c${k}.mp4`, kind: 'video', ...tall }));
  // only the last shot has a face, right above the two lines
  const people = async (s: { src: string }): Promise<FoundPerson[]> => (s.src === '/c5.mp4' ? [{ x: 0.3, y: 0.3, w: 0.4, h: 0.4, score: 0.9, face: { x: 0.3, y: 0.3, w: 0.4, h: 0.12 } }] : []);
  const first = built('caption', 'the first line here', tall, { y: 0.5 }), second = built('caption', 'the other line here', tall, { y: 0.49 }).map((a) => tagLine(a, 's2', 'other', 'caption'));
  const all = [...shots, ...first, ...second];
  await clearCaptionsOfPeople(all, assets, tall, fps, people);
  await layoutLines(all, assets, tall, fps, async (s) => ({ people: await people(s), hands: [], pixels: null }));
  const [a, b] = blocksOf([...first, ...second], tall);
  assert.ok(top(a!) >= bottom(b!) || top(b!) >= bottom(a!), 'off each other');
  for (const l of [a!, b!]) assert.ok(top(l) >= 0.42 || bottom(l) <= 0.3, `off the face in the last shot (${top(l).toFixed(3)}-${bottom(l).toFixed(3)})`);
}
// a title band keeps its strip; a line laid over a card moves off it
{
  const band = built('top-band', 'the joke of the reel', tall), at = JSON.stringify(band);
  const pass = built('caption', 'delhi to goa', tall, { y: 0.62 }).map((a) => tagLine(a, 's2', 'delhi to goa', 'caption')), card = graphic('boarding-pass', tall);
  await layoutLines([shotOf(tall), ...graphic('chapter-bar', tall), ...band, ...pass, ...card], assetsOf(tall), tall, fps, async () => null);
  assert.equal(JSON.stringify(band), at);
  const line = only(pass, tall), c = only(card, tall);
  assert.ok(bottom(line) <= top(c) || top(line) >= bottom(c));
}
// a pushed-in 16:9 clip fills the frame: its scale is in its keyframes (it was taken for a strip across the middle)
assert.equal(Math.round(drawnRect({ width: 1920, height: 1080, keyframes: { scale: [{ frame: 0, value: 3.2 }, { frame: 60, value: 3.2 }] } } as never, tall)!.h), 1944);
// RS-1316: a two-line hook that has to give way tries the biggest letters first, not one long small line
{
  const line = blocksOf(built('pop-words', '1:57 pm. still presentable.', tall), tall)[0]!;
  const sizes = variants(line, tall).map((v) => { v.place(v.centre); return Number((line.adds[0]!.item.props as { fontSize: number }).fontSize); });
  assert.equal(sizes.length, 3);
  assert.deepEqual(sizes, [...sizes].sort((a, b) => b - a), `biggest first (${sizes.join(', ')})`);
  assert.ok(sizes[0]! > 60, `${sizes[0]} px`);
}
console.log('lineBlocks.verify: ok');
