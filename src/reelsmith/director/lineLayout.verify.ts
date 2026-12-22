import assert from 'node:assert/strict';
import type { AtomicAction } from '../../editor/reducerActions';
import type { FoundPerson } from './aimMarkers';
import { BODY_SHARE, chapterBand, colourLuma, layoutLines, placeLine, readableProps, shareOn } from './lineLayout';
import { TEXT_GRAPHIC_CODE } from './textGraphic';
import type { Pixels } from '../captionScrim';

const canvas = { width: 1080, height: 1920 };
const safe = { top: 250 / 1920, bottom: 1 - 360 / 1920 };

// placeLine, pure
{
  const b = { x0: 0.1, x1: 0.9, half: 0.03, centre: 0.5, pinned: false };
  assert.equal(placeLine(b, [], [], safe), null, 'nothing on screen with it: stays');
  const other = { x: [0.1, 0.9] as const, y: [0.48, 0.55] as const };
  const off = placeLine(b, [other], [], safe);
  assert.ok(off && 'centre' in off && (off.centre + 0.03 <= 0.48 || off.centre - 0.03 >= 0.55), 'off the other line');
  assert.ok(off && 'centre' in off && Math.abs(off.centre - 0.5) < 0.07, 'to the nearest clear height');
  // a group across the middle of the frame (bodies 0.4-0.8, heads 0.4-0.48): the line in the middle goes above them
  const body = { x: [0.05, 0.95] as const, y: [0.4, 0.8] as const };
  const head = { x: [0.2, 0.3] as const, y: [0.38, 0.47] as const };
  const r = placeLine({ ...b, centre: 0.6 }, [head], [body], safe);
  assert.ok(r && 'centre' in r && r.centre + 0.03 <= 0.38, `above the group (${r && 'centre' in r ? r.centre.toFixed(3) : r})`);
  assert.equal(placeLine({ ...b, centre: 0.6, pinned: true }, [head], [body], safe), null, 'a line the plan placed is left on bodies');
  // bodies everywhere (a selfie): no height is off them, the line stays
  assert.equal(placeLine({ ...b, centre: 0.6 }, [], [{ x: [0, 1], y: [0, 1] }], safe), null);
  // off a line but nowhere to go
  assert.deepEqual(placeLine(b, [{ x: [0, 1], y: [0, 1] }], [], safe), { stuck: true });
  // a pinned line still leaves another line
  assert.ok(placeLine({ ...b, pinned: true }, [other], [], safe));
  assert.ok(shareOn(b, 0.6, [body]) > BODY_SHARE && shareOn(b, 0.2, [body]) === 0);
}

// colours and what a picture needs
{
  assert.ok(Math.abs(colourLuma('#fff')! - 1) < 1e-9);
  assert.equal(colourLuma('#000000'), 0);
  assert.ok(Math.abs(colourLuma('rgba(255, 0, 0, 0.5)')! - 0.2126) < 1e-6);
  assert.equal(colourLuma('var(--x)'), undefined);
  const engine = { kind: 'motion-graphic', props: { color: '#111111', fontSize: 96, fontWeight: 400 } } as never;
  assert.deepEqual(readableProps(engine, { luma: 0.2, bright: 0, texture: 0.02 })?.change, 'white', 'black words on a dimmed row');
  assert.equal(readableProps(engine, { luma: 0.8, bright: 0.9, texture: 0.02 }), null, 'black words on a bright sky read');
  const white = { kind: 'motion-graphic', props: { color: '#ffffff', fontSize: 100, fontWeight: 300 } } as never;
  const fixed = readableProps(white, { luma: 0.75, bright: 0.7, texture: 0.03 });
  assert.equal(fixed?.change, 'outline', 'thin white type on bright sand');
  assert.deepEqual(fixed?.props.stroke, { width: 5, color: '#000000cc' });
  assert.equal(fixed?.props.fontWeight, 700);
  assert.equal(readableProps({ kind: 'motion-graphic', props: fixed!.props } as never, { luma: 0.75, bright: 0.7, texture: 0.03 }), null, 'once is enough');
  assert.equal(readableProps(white, { luma: 0.2, bright: 0, texture: 0.01 }), null, 'white on a dark wall reads');
  const item = readableProps({ kind: 'text', props: { color: 'white', fontSize: 80 } } as never, { luma: 0.3, bright: 0.1, texture: 0.12 });
  assert.equal(item?.props.strokeWidth, 4);
  assert.ok(item?.props.shadow);
}

// a colour somebody chose stays: the red title gets a light outline where it is lost, nothing where it reads
{
  const red = { kind: 'text', props: { color: '#ff0000', fontSize: 200 } } as never;
  const lost = readableProps(red, { luma: 0.4, bright: 0, texture: 0.02 });
  assert.equal(lost?.change, 'light-outline');
  assert.equal(lost?.props.color, '#ff0000');
  assert.equal(lost?.props.strokeWidth, 10);
  assert.equal(readableProps(red, { luma: 0.1, bright: 0, texture: 0.02 }), null, 'red on near black reads');
  assert.equal(readableProps({ kind: 'text', props: lost!.props } as never, { luma: 0.4, bright: 0, texture: 0.02 }), null, 'once is enough');
  const green = readableProps({ kind: 'motion-graphic', props: { color: '#006400', fontSize: 100 } } as never, { luma: 0.2, bright: 0, texture: 0.02 });
  assert.equal(green?.change, 'light-outline');
  assert.ok(green?.props.stroke);
  assert.equal(readableProps({ kind: 'motion-graphic', props: { color: '#222831', fontSize: 100 } } as never, { luma: 0.2, bright: 0, texture: 0.02 })?.change, 'white', 'a blueish near-black is black');
}

// the pass: a group photo across the middle, a hook line on their chests, a date line on it, chapter bars at the top
{
  const group: FoundPerson[] = [0.1, 0.4, 0.7].map((x) => ({ x, y: 0.42, w: 0.2, h: 0.45, score: 0.9, face: { x: x + 0.05, y: 0.43, w: 0.1, h: 0.06 } }));
  // a bright picture (sand) everywhere
  const pixels: Pixels = { width: 54, height: 96, data: new Uint8ClampedArray(54 * 96 * 4).fill(235) };
  const assets = [{ id: 'photo', src: '/p.jpg', kind: 'image', width: 1080, height: 1920 }];
  const shot = { type: 'add', startFrame: 0, item: { id: 'v', track: 'V1', kind: 'image', name: 'p', src: '/p.jpg', sourceAssetId: 'photo', durationInFrames: 90, width: 1080, height: 1920 } } as unknown as AtomicAction;
  const engine = (id: string, text: string, y: number, from = 0, extra: Record<string, unknown> = {}) =>
    ({ type: 'add', startFrame: from, item: { id, track: 'T1', kind: 'motion-graphic', name: id, code: TEXT_GRAPHIC_CODE, durationInFrames: 60, width: 1080, height: 1920, props: { text, fontSize: 90, align: 'center', x: 0.5, y, maxWidth: 0.84, color: '#ffffff', ...extra } } }) as unknown as AtomicAction;
  const hook = engine('hook', 'push-ups at the top', 0.62);
  const date = engine('date', '12 DEC', 0.62, 10);
  const chapter = { type: 'add', startFrame: 0, item: { id: 'c', track: 'T2', kind: 'motion-graphic', name: 'c', code: 'x', durationInFrames: 90, props: { rsGraphic: 'chapter-bar' } } } as unknown as AtomicAction;
  const place = engine('place', 'Ghoradeshwar', 0.17, 0, { rsFixedPosition: true });
  let looked = 0;
  const notes = await layoutLines([shot, chapter, hook, date, place], assets, canvas, 30, async () => { looked++; return { people: group, hands: [], pixels }; });
  const y = (a: AtomicAction) => (a as unknown as { item: { props: { y: number } } }).item.props.y;
  const half = (90 * 1.08) / 2 / 1920;
  assert.ok(y(hook) + half <= 0.42 || y(hook) - half >= 0.87, `hook off the bodies (${y(hook).toFixed(3)})`);
  assert.ok(Math.abs(y(date) - y(hook)) >= 2 * half, `date line off the hook (${y(date).toFixed(3)} vs ${y(hook).toFixed(3)})`);
  const ch = chapterBand(canvas);
  assert.ok(y(place) - half >= ch.y[1] || y(place) + half <= ch.y[0], `the placed line leaves the chapter label (${y(place).toFixed(3)})`);
  assert.deepEqual((hook as unknown as { item: { props: { stroke: unknown } } }).item.props.stroke, { width: 5, color: '#000000cc' }, 'white on bright sand gets an outline');
  assert.equal(looked, 1, 'one look for the one picture');
  assert.ok(notes.some((n) => /moved off people's bodies/.test(n)) && notes.some((n) => /moved off another line, a graphic or the chapter bars/.test(n)) && notes.some((n) => /^outline and shadow/.test(n)), notes.join(' | '));
  // nothing looked at (no document, a failing detector): lines still leave each other, nothing else changes
  const a = engine('a', 'one', 0.5), b = engine('b', 'two', 0.5);
  await layoutLines([shot, a, b], assets, canvas, 30, async () => null);
  assert.equal(y(a), 0.5);
  assert.notEqual(y(b), 0.5);
  assert.equal((b as unknown as { item: { props: { stroke?: unknown } } }).item.props.stroke, undefined);
}
console.log('lineLayout.verify: ok');
