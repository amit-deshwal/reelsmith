// RS-1288: the caption block moves off faces and hands, and the scrim follows the picture under each page.
import assert from 'node:assert/strict';
import type { CaptionsData } from '../captions/types';
import type { TimelineItem } from '../editor/types';
import { captionsFor } from './captionStyles';
import { drawnRect, placeSmartCaptions, shotAt, withSmartPlacement, type ShotLook, type ShotLooker } from './captionPlace';
import { captionBox } from './qaReport';
import { safeRect } from './safeZone';
import type { Pixels } from './captionScrim';

const fps = 30, canvas = { width: 1080, height: 1920 };
const shot = (id: string, from: number, to: number, extra: Partial<TimelineItem> = {}): TimelineItem =>
  ({ id, kind: 'video', track: 'V1', src: `/${id}.mp4`, width: 1080, height: 1920, startFrame: from * fps, durationInFrames: (to - from) * fps, ...extra }) as TimelineItem;
const said = (text: string, at = 0) => text.split(' ').map((t, i) => ({ id: `w${at}-${i}`, text: t, start: at + i * 400, end: at + i * 400 + 300 }));
const flat = (v: number): Pixels => ({ width: 36, height: 64, data: new Uint8ClampedArray(36 * 64 * 4).fill(v) });
const captions = { enabled: true, ...captionsFor('clean-white'), sourceMode: 'item', words: said('we drove down to goa and the sea was right there'), offsetFrames: 0 } as CaptionsData;
const frac = (r: { y: number; h: number }) => [r.y / canvas.height, (r.y + r.h) / canvas.height];

// geometry: a 16:9 clip contain-fitted on 9:16 sits in the middle third; scaled 3.2x it covers the height
assert.deepEqual(drawnRect({ width: 1920, height: 1080 }, canvas), { x: 0, y: 656.25, w: 1080, h: 607.5 });
assert.equal(Math.round(drawnRect({ width: 1920, height: 1080, transform: { scale: 3.2 } }, canvas)!.h), 1944);
// the shot on screen: the latest started full picture, never the black canvas
assert.equal(shotAt([shot('base', 0, 9), shot('broll', 2, 4), shot('canvas', 0, 9, { props: { rsSection: 'canvas' } })], 90)!.id, 'broll');

const where = frac(captionBox(captions, 'we drove down', canvas));
// a hand right where the words sit, in every shot (someone pointing at the sea)
const handOnWords: ShotLooker = async () => ({ people: [], hands: [{ x: 0.35, y: where[0]! - 0.02, w: 0.3, h: 0.1 }], pixels: flat(110) });
const items = [shot('a', 0, 3), shot('b', 3, 6)];
const moved = await placeSmartCaptions(captions, items, canvas, fps, handOnWords);
assert.ok(moved?.moved, 'the block moves off the hand');
const placed = withSmartPlacement(captions, moved);
const safe = safeRect(canvas);
for (const text of ['we drove down', 'to goa and the sea was right there']) {
  const box = captionBox(placed, text, canvas);
  const [top, bottom] = frac(box);
  assert.ok(bottom! <= where[0]! - 0.02 + 0.001 || top! >= where[0]! + 0.08 - 0.001, `"${text}" clear of the hand (${top}-${bottom})`);
  assert.ok(box.y >= safe.y - 1 && box.y + box.h <= safe.y + safe.h + 1, 'inside the safe area');
}
// the nearest clear height: the block moves up, just over the hand, not to the top of the frame
assert.ok(frac(captionBox(placed, 'we drove down', canvas))[1]! > where[0]! - 0.1);

// a face high in the frame and no hands: the block stays where it is
const faceUp: ShotLooker = async () => ({ people: [{ x: 0.3, y: 0.2, w: 0.4, h: 0.5, score: 0.9, face: { x: 0.4, y: 0.22, w: 0.2, h: 0.12 } }], hands: [], pixels: flat(110) });
const stay = await placeSmartCaptions(captions, items, canvas, fps, faceUp);
assert.equal(stay?.moved, false);
assert.equal(withSmartPlacement(captions, stay).layout, captions.layout);

// scrim: bright picture under shot a, a dark plain one under shot b → only the pages over shot a
const byShot: ShotLooker = async (s): Promise<ShotLook> => ({ people: [], hands: [], pixels: flat(s.src === '/a.mp4' ? 235 : 60) });
const lit = await placeSmartCaptions(captions, items, canvas, fps, byShot);
assert.ok(lit!.scrimAt.length >= 1);
assert.ok(lit!.scrimAt.every(([from]) => from < 3000), JSON.stringify(lit!.scrimAt));
// a boxed style has its own background: no scrim
const boxed = { ...captions, ...captionsFor('boxed') } as CaptionsData;
assert.deepEqual((await placeSmartCaptions(boxed, items, canvas, fps, byShot))!.scrimAt, []);
// behind-the-person captions keep their place; captions without rsSmart are not touched
assert.equal(await placeSmartCaptions({ ...captions, ...captionsFor('behind-speaker') } as CaptionsData, items, canvas, fps, handOnWords), null);
assert.equal(await placeSmartCaptions({ ...captions, rsSmart: undefined }, items, canvas, fps, handOnWords), null);
// a looker that fails leaves everything as it was
const broken = await placeSmartCaptions(captions, items, canvas, fps, async () => { throw new Error('no detector'); });
assert.equal(broken?.moved, false);
assert.deepEqual(broken?.scrimAt, []);
console.log('captionPlace.verify: ok');
