// RS-1287: phones matched to each other within a scene, tinted greys and off brightness evened out beyond a dead zone,
// before the look; skin kept skin; night shots and a consistent single-phone set left alone.
import assert from 'node:assert/strict';
import { colorMatchNote, planColorMatch, SCENE_GAP_SEC, type MatchShot } from './colorMatch';
import { deltaE, inSkinRange, lumaOf, type Rgb, type ShotColor } from '../../shared/reelsmith/shotColor';
import { MATCH_EFFECT_ID } from './shotMatch';
import { withCropFocus } from './runRecipe';

const col = (c: Rgb, grey?: Rgb, skin?: Rgb & { share: number }): ShotColor => ({ ...c, luma: lumaOf(c), ...(grey ? { grey } : {}), ...(skin ? { skin } : {}) });
const shot = (key: string, color: ShotColor, quality = 0.6, minute = 0, camera?: string): MatchShot => ({ key, color, quality, captureTimeMs: Date.UTC(2026, 1, 7, 10, minute), ...(camera ? { camera } : {}) });
const apply = (c: Rgb, g?: readonly number[]) => (g ? { r: c.r * g[0]!, g: c.g * g[1]!, b: c.b * g[2]! } : c);

// two phones in one scene: one warm and bright (it filmed the sharp reference), one blue and dark; the jump between them
// drops by 40%+, and the blue phone's shots move toward the warm one's
{
  const warm = { r: 0.52, g: 0.45, b: 0.38 }, warmGrey = { r: 0.62, g: 0.6, b: 0.56 };
  const blue = { r: 0.3, g: 0.34, b: 0.42 }, blueGrey = { r: 0.5, g: 0.55, b: 0.66 };
  const plan = planColorMatch([shot('a', col(warm, warmGrey), 0.9, 0, 'Apple iPhone 15'), shot('b', col(blue, blueGrey), 0.5, 3, 'Samsung SM-S918B'), shot('c', col(warm, warmGrey), 0.7, 5, 'Apple iPhone 15')]);
  const before = deltaE(warm, blue);
  const after = deltaE(apply(warm, plan.get('a')?.gain), apply(blue, plan.get('b')?.gain));
  assert.ok(after <= before * 0.6, `jump ${before.toFixed(1)} -> ${after.toFixed(1)}`);
  assert.equal(plan.get('b')!.ref, 'a');
  assert.equal(plan.get('b')!.camera, true);
  assert.ok(plan.get('b')!.warmer > 1 && plan.get('b')!.brighter > 1, JSON.stringify(plan.get('b')));
  for (const c of plan.values()) for (const g of c.gain) assert.ok(g >= 0.7 && g <= 1.4);
  const note = colorMatchNote(plan, (k) => `#${k}`)!;
  assert.match(note, /^Colour matched \d shots? before the look \(greys balanced, brightness evened out within each scene, 1 moved to the main phone's colour; 1 scene\): #b brighter \d+%, warmer \d+%/);
}

// one phone: a shot much darker than the rest of its scene is brightened, with no colour change from the phone's own
// slight tint (inside the dead zone); the others are left alone
{
  const tint = (k: string, l: number, m: number) => shot(k, col({ r: 0.47 * l, g: 0.42 * l, b: 0.38 * l }, { r: 0.61 * l, g: 0.6 * l, b: 0.59 * l }), 0.6, m, 'Apple iPhone 14 Pro');
  const plan = planColorMatch([tint('s1', 1, 0), tint('s2', 1.02, 2), tint('s3', 0.98, 4), tint('dark', 0.6, 6)]);
  assert.deepEqual([...plan.keys()], ['dark']);
  const g = plan.get('dark')!.gain;
  assert.ok(g[0] > 1.3 && Math.abs(g[0] - g[2]) < 0.01, JSON.stringify(g));
}

// scenes: a shot filmed hours later is not matched to the morning's reference
{
  const bright = col({ r: 0.6, g: 0.55, b: 0.5 }), dark = col({ r: 0.3, g: 0.32, b: 0.38 });
  const plan = planColorMatch([shot('m1', bright, 0.9, 0), shot('m2', dark, 0.5, 10), shot('eve', dark, 0.4, 300)]);
  assert.ok(300 * 60 > SCENE_GAP_SEC);
  assert.equal(plan.get('m2')?.ref, 'm1');
  assert.ok(plan.get('m2')!.brighter > 1.2);
  // alone in its scene, the evening shot is its own middle: left as it is
  assert.equal(plan.has('eve'), false);
}

// skin: a correction that would push a face out of the skin range keeps only the brightness
{
  const face = { r: 0.6, g: 0.45, b: 0.36, share: 0.2 };
  assert.ok(inSkinRange(face));
  // a scene whose reference is very blue would drag this warm shot blue
  const plan = planColorMatch([shot('ref', col({ r: 0.3, g: 0.4, b: 0.55 }, { r: 0.55, g: 0.6, b: 0.62 }), 0.95, 0), shot('f', col({ r: 0.5, g: 0.42, b: 0.35 }, { r: 0.66, g: 0.6, b: 0.5 }, face), 0.4, 2)]);
  const c = plan.get('f');
  if (c) assert.ok(inSkinRange(apply(face, c.gain)), JSON.stringify(c));
}

// night shots are left alone; a consistent set (one phone, one light) changes little
{
  assert.equal(planColorMatch([shot('n', col({ r: 0.08, g: 0.07, b: 0.1 }), 0.9), shot('d', col({ r: 0.42, g: 0.42, b: 0.42 }), 0.5, 1)]).has('n'), false);
  const same = (k: string, d: number, m: number) => shot(k, col({ r: 0.46 + d, g: 0.42 + d, b: 0.38 + d }, { r: 0.6 + d, g: 0.6 + d, b: 0.6 + d }), 0.6, m);
  const plan = planColorMatch([same('s1', 0, 0), same('s2', 0.01, 2), same('s3', -0.01, 4)]);
  for (const c of plan.values()) for (const g of c.gain) assert.ok(Math.abs(g - 1) < 0.06, JSON.stringify(c));
}

// wired into the build: each shot gets its own correction, first in its effects, before a look already on it
{
  const win = (color: ShotColor) => ({ startFrame: 0, endFrame: 60, score: 0.7, color });
  const clip = (id: string, color: ShotColor, minute: number) => ({ assetId: id, name: id, src: `/${id}`, kind: 'video' as const, width: 1080, height: 1920, durationInFrames: 60, score: 0.7,
    captureTimeMs: Date.UTC(2026, 1, 7, 10, minute), sourceAnalysis: { minShotFrames: 10, windows: [win(color)], shotBoundariesFrame: [] } });
  const clips = [clip('warm', col({ r: 0.52, g: 0.45, b: 0.38 }, { r: 0.62, g: 0.6, b: 0.56 }), 0), clip('blue', col({ r: 0.3, g: 0.34, b: 0.42 }, { r: 0.5, g: 0.55, b: 0.66 }), 2)];
  const look = { id: 'look_teal', assetId: 'builtin:fx-color-grade' };
  const notes: string[] = [];
  const out = withCropFocus(clips.map((c) => ({ type: 'add' as const, startFrame: 0, item: { id: `i-${c.assetId}`, track: 'V1', kind: 'video' as const, name: c.name, src: c.src, sourceAssetId: c.assetId, durationInFrames: 60, effects: [look] } })), clips, { width: 1080, height: 1920 }, 'fill', notes);
  const fx = (id: string) => { const a = out.find((x) => x.type === 'add' && x.item.id === id); return a && a.type === 'add' ? a.item.effects : undefined; };
  assert.deepEqual(fx('i-blue')?.map((e) => e.id), [MATCH_EFFECT_ID, 'look_teal']);
  assert.equal(notes.length, 1);
  assert.match(notes[0]!, /Colour matched/);
}
console.log('colorMatch.verify: ok');
