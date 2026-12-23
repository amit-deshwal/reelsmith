// Stickers kept off heads: the Ghoradeshwar cave photo (2026-12-09), "NEXT SUNDAY?" on the head of the man at the back.
import assert from 'node:assert/strict';
import type { AtomicAction } from '../../editor/reducerActions';
import type { FoundPerson } from './aimMarkers';
import { clearCaptionsOfPeople } from './clearOfPeople';
import { clearStickerSpots, stickerHalf, stickerSpot, type HeadRect } from './stickerSpots';

const canvas = { width: 1080, height: 1920 };
const safe = { top: 250 / 1920, bottom: 1 - 360 / 1920, left: 0.04, right: 0.9 };
const overlaps = (c: readonly number[], half: readonly number[], h: HeadRect) => !(c[0]! + half[0]! <= h.x[0] || c[0]! - half[0]! >= h.x[1] || c[1]! + half[1]! <= h.y[0] || c[1]! - half[1]! >= h.y[1]);

// the graphic's own spots, as it draws them
assert.deepEqual(stickerSpot({}, 0), [0.74, 0.27]);
assert.deepEqual(stickerSpot({ seed: 1 }, 0), [0.25, 0.35]);
assert.deepEqual(stickerSpot({ x: 0.5 }, 0), [0.5, 0.27]);
assert.deepEqual(stickerSpot({ spots: [[0.3, 0.7]] }, 0), [0.3, 0.7]);
const [ww, wh] = stickerHalf('NEXT SUNDAY?', {}, canvas), [ew, eh] = stickerHalf('🙌', {}, canvas);
assert.ok(ww > 0.25 && ww < 0.4 && wh > 0.02 && wh < 0.05, `a 12-letter word sticker is about two thirds of the width (${ww.toFixed(3)} x ${wh.toFixed(3)})`);
assert.ok(ew > 0.08 && ew < 0.12 && eh > 0.04 && eh < 0.07, 'an emoji is a square about a sixth of the width');

// the man at the back: his head under the first spot. The word moves off it, the emoji (clear) stays
const man: HeadRect = { x: [0.55, 0.8], y: [0.2, 0.33] };
const r = clearStickerSpots(['NEXT SUNDAY?', '🙌'], {}, [man], canvas, safe);
assert.ok(r.spots, 'a sticker moved');
assert.deepEqual(r.stuck, []);
assert.ok(!overlaps(r.spots![0]!, [ww, wh], man), `"NEXT SUNDAY?" is off his head (${r.spots![0]})`);
assert.ok(r.spots![0]![1] - wh >= safe.top - 1e-9 && r.spots![0]![0] + ww <= safe.right + 1e-9, 'inside the safe area');
assert.deepEqual(r.spots![1], [0.25, 0.35], 'the clear emoji keeps its spot');
// nobody under them: nothing moves
assert.deepEqual(clearStickerSpots(['NEXT SUNDAY?', '🙌'], {}, [], canvas, safe), { spots: null, stuck: [] });
// a frame full of heads: the sticker stays and is named
const wall: HeadRect[] = [{ x: [0, 1], y: [0, 1] }];
assert.deepEqual(clearStickerSpots(['OMG'], {}, wall, canvas, safe), { spots: null, stuck: ['OMG'] });
// stickers moved do not land on each other
const two = clearStickerSpots(['WOW', 'OMG'], { spots: [[0.5, 0.5], [0.5, 0.5]] }, [{ x: [0.3, 0.7], y: [0.45, 0.55] }], canvas, safe);
const [a, b] = two.spots!;
assert.ok(Math.abs(a![0] - b![0]) >= 2 * stickerHalf('WOW', {}, canvas)[0] || Math.abs(a![1] - b![1]) >= 2 * stickerHalf('WOW', {}, canvas)[1], 'two stickers do not overlap');

// through the build's face pass: the sticker graphic over the cave photo gets spots, the found head is cleared
{
  const assets = [{ id: 'cave', src: '/media/uploads/cave.jpg', kind: 'image', width: 1080, height: 1920 }];
  const photo = { type: 'add', startFrame: 0, item: { id: 'p', track: 'V1', kind: 'image', name: 'cave', src: '/c', sourceAssetId: 'cave', durationInFrames: 120, width: 1080, height: 1920 } } as unknown as AtomicAction;
  const sticker = { type: 'add', startFrame: 30, item: { id: 's', track: 'G1', kind: 'motion-graphic', name: 'Stickers', code: '', durationInFrames: 60, width: 1080, height: 1920, props: { rsGraphic: 'sticker', items: ['NEXT SUNDAY?', '🙌'] } } } as unknown as AtomicAction;
  const back: FoundPerson = { x: 0.55, y: 0.2, w: 0.25, h: 0.3, score: 0.9, face: { x: 0.62, y: 0.22, w: 0.12, h: 0.07 } };
  const res = await clearCaptionsOfPeople([photo, sticker], assets, canvas, 30, async () => [back]);
  assert.equal(res.moved, 1);
  const spots = (sticker as unknown as { item: { props: { spots: number[][] } } }).item.props.spots;
  const head: HeadRect = { x: [0.62, 0.74], y: [0.22 - 0.02, 0.29 + 0.6 * 0.07] };
  assert.ok(!overlaps(spots[0]!, [ww, wh], head), `the word sticker is off the found head (${spots[0]})`);
}
console.log('stickerSpots.verify: ok');
