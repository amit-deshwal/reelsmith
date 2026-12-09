import assert from 'node:assert/strict';
import type { AtomicAction } from '../editor/reducerActions';
import { focusBand, withTitleClear } from './titleClear';
import { withCropFocus } from './runRecipe';

const canvas = { width: 1080, height: 1920 };
// a portrait photo filling the canvas with a face in the upper-middle of the picture (y 0.40..0.50)
const face = { x: 0.35, y: 0.4, w: 0.3, h: 0.1 };
const clip = { assetId: 'p', name: 'p', src: '/p', kind: 'image' as const, width: 1080, height: 1920, durationInFrames: 90, score: 1,
  sourceAnalysis: { minShotFrames: 15, shotBoundariesFrame: [], windows: [{ startFrame: 0, endFrame: 90, score: 1, focusRect: face }] } };
const band = focusBand({ width: 1080, height: 1920 }, canvas, face)!;
assert.ok(Math.abs(band[0] - 0.4) < 1e-9 && Math.abs(band[1] - 0.5) < 1e-9, 'a full-canvas picture maps the face straight through');
// a cover-scaled landscape (2x, panned) shifts it
const scaled = focusBand({ width: 1920, height: 1080, transform: { scale: 3.16, y: 0 } }, canvas, { x: 0, y: 0.4, w: 0.1, h: 0.2 })!;
assert.ok(scaled[0] > 0.4 && scaled[1] < 0.7, 'band stays centred around the middle for a centre-pan cover');

const photo = { type: 'add', startFrame: 0, item: { id: 'v', track: 'V1', kind: 'image', name: 'p', src: '/p', sourceAssetId: 'p', durationInFrames: 90 } } as AtomicAction;
const title = (y: number) => ({ type: 'add', startFrame: 0, item: { id: 't', track: 'V2', kind: 'text', name: 't', durationInFrames: 90, props: { text: 'GOA', fontSize: 120 }, transform: { y } } }) as AtomicAction;
const yOf = (a: AtomicAction[]) => { const t = a.find((x) => x.type === 'add' && x.item.id === 't'); return t && t.type === 'add' ? (t.item.transform as { y: number }).y : NaN; };

// a title centred on the face (y = -5 puts the centre at 0.45) moves clear of it and stays in the safe area
const moved = yOf(withTitleClear(withCropFocus([photo, title(-5)], [clip], canvas), [clip], canvas));
const c = 0.5 + moved / 100;
const half = (120 * 1.25) / 2 / 1920;
assert.ok(c + half <= 0.4 - 0.02 + 1e-9 || c - half >= 0.5 + 0.02 - 1e-9, 'title no longer overlaps the face band');
assert.ok(c - half >= 250 / 1920 && c + half <= 1 - 360 / 1920, 'and stays inside the safe area');
// a title already clear of the face is untouched
assert.equal(yOf(withTitleClear(withCropFocus([photo, title(30)], [clip], canvas), [clip], canvas)), 30);
// no analysis, no change
const bare = { ...clip, sourceAnalysis: undefined };
assert.equal(yOf(withTitleClear(withCropFocus([photo, title(-5)], [bare], canvas), [bare], canvas)), -5);
// 2026-12-09: a zooming shot keeps its cover scale in keyframes (fillPlacement): the face band spans the whole zoom
{
  const { focusBand } = await import('./titleClear');
  const face = { x: 0.4, y: 0.3, w: 0.2, h: 0.2 };
  const at = (scale: number) => focusBand({ width: 1920, height: 1080, transform: { scale, y: 0 } }, canvas, face)!;
  const zoom = focusBand({ width: 1920, height: 1080, transform: { y: 0 }, keyframes: { scale: [{ value: 1.33 }, { value: 1.52 }] } } as never, canvas, face)!;
  assert.deepEqual(zoom.map((v) => v.toFixed(4)), [Math.min(at(1.33)[0], at(1.52)[0]), Math.max(at(1.33)[1], at(1.52)[1])].map((v) => v.toFixed(4)));
  assert.notDeepEqual(zoom, at(1), 'not read as scale 1');
  const mid = focusBand({ width: 1920, height: 1080, transform: { y: 0 }, keyframes: { scale: [{ value: 1.33 }, { value: 1.53 }] } } as never, canvas, face, false)!;
  assert.deepEqual(mid.map((v) => v.toFixed(4)), at(1.43).map((v) => v.toFixed(4)), 'a line across the person aims at the middle of the zoom');
}
// 2026-12-09: a director section with fit 'whole' (rsFit blur) on V2, over the black canvas on V1, draws its blur fill
{
  const { isBackgroundFillActive } = await import('../editor/backgroundFill');
  const wide = { ...clip, assetId: 'w', kind: 'video' as const, width: 1024, height: 576 };
  const shot = { type: 'add', startFrame: 0, item: { id: 'b', track: 'V2', kind: 'video', name: 'w', src: '/w', sourceAssetId: 'w', durationInFrames: 90, props: { rsFit: 'blur' } } } as AtomicAction;
  const out = withCropFocus([shot], [wide], canvas).find((a) => a.type === 'add' && a.item.id === 'b') as Extract<AtomicAction, { type: 'add' }>;
  assert.equal(out.item.backgroundFill, true);
  assert.equal(out.item.transform, undefined, 'shown whole, not cover-scaled');
  const state = { tracks: { V1: { kind: 'video' }, V2: { kind: 'video' } }, trackOrder: ['V2', 'V1'], items: [] } as never;
  assert.ok(isBackgroundFillActive(state, { ...out.item, startFrame: 0 } as never), 'the fill draws on V2');
  assert.ok(!isBackgroundFillActive(state, { ...out.item, startFrame: 0, props: {} } as never), 'an unmarked overlay on V2 still cannot');
}
console.log('titleClear.verify: ok');
