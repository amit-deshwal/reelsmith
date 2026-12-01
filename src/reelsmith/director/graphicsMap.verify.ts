// RS-1284: map graphics in a directed reel: the server-built props go on the graphic, a map that could not be made is
// left out with a warning, a pop lands as the route reaches each stop, and stage 1 says when the maps fit.
import assert from 'node:assert/strict';
import { parsePlan, type ReelPlan } from '../../../shared/reelsmith/directorPlan';
import { prepareTemplate } from '../../template-host';
import { assemble, type AssemblyClip, type AssemblyMusic } from '../assembler';
import { directorRecipe } from './assembleDirector';
import { graphicById } from './graphics';
import { MAP_INTRO_CODE, TREK_ROUTE_CODE, TRIP_ROUTE_CODE } from './graphicsMap';
import { placesNote } from './places';

for (const code of [MAP_INTRO_CODE, TRIP_ROUTE_CODE, TREK_ROUTE_CODE]) await prepareTemplate(code);
for (const id of ['map-intro', 'trip-route', 'trek-route']) assert.equal(graphicById(id)?.geo, true, id);

const fps = 30;
const clip = (id: string): AssemblyClip => ({ assetId: id, name: id, src: `/media/uploads/${id}.mp4`, kind: 'video', width: 1080, height: 1920, durationInFrames: 300, score: 0.5 });
const music: AssemblyMusic = { assetId: 'song', name: 'song', src: '/song.mp3', durationSec: 90, beatTimesSec: Array.from({ length: 180 }, (_, i) => 0.2 + i * 0.5), beatsPerBar: 4, downbeatIndex: 0 };
const raw = {
  ratio: '9:16', music: 'song',
  sections: [{ move: 'hold', beats: 8, clips: ['a'] }, { move: 'hold', beats: 12, clips: ['b'] }, { move: 'hold', beats: 8, clips: ['c'] }],
  graphics: [
    { graphic: 'map-intro', from: 0, text: 'North Goa' },
    { graphic: 'trip-route', from: 1, text: 'Baga / Anjuna / Chapora', params: { tiles: 'street' } },
    { graphic: 'trek-route', from: 2 },
  ],
};
const parsed = parsePlan(raw);
assert.ok(parsed.ok);
const plan = (parsed as { plan: ReelPlan }).plan;
const route = { geo: 'trip-route', map: { src: '/media/uploads/map-1.jpg', width: 1350, height: 2400 }, route: [[0.2, 0.7], [0.5, 0.5], [0.8, 0.3]], along: [0, 5000, 10000], stops: [{ x: 0.2, y: 0.7, at: 0 }, { x: 0.5, y: 0.5, at: 5000 }, { x: 0.8, y: 0.3, at: 10000 }], totalM: 10000, source: 'roads', credit: '© OpenStreetMap contributors' };
const intro = { geo: 'map-intro', layers: [{ src: '/media/uploads/map-a.jpg', z: 3 }, { src: '/media/uploads/map-b.jpg', z: 15 }], z0: 3, z1: 15, coords: '15.58° N · 73.74° E', filmed: '7 FEB 2026 · 2:35 PM', credit: 'Esri' };
// the trek's map could not be made (no GPS): index 2 has no props
const res = assemble({ recipe: directorRecipe(plan), clips: [clip('a'), clip('b'), clip('c')], music, texts: {}, params: {}, seed: 1, plan, geo: { 0: intro, 1: route } });
assert.ok(res.action, res.report.warnings.join('; '));
const gfx = (res.action!.actions as Array<{ type: string; startFrame: number; item: { kind: string; props?: Record<string, unknown>; durationInFrames: number } }>)
  .filter((a) => a.type === 'add' && a.item.props?.rsGraphic);
assert.deepEqual(gfx.map((g) => g.item.props!.rsGraphic), ['map-intro', 'trip-route']);
assert.match(res.report.warnings.join('\n'), /graphics\[2\] \(trek-route\): left out: its map could not be made/);
const trip = gfx[1]!.item.props!;
assert.equal(trip.geo, 'trip-route');
assert.deepEqual(trip.map, route.map, 'the picture, not the "tiles" param');
assert.equal(trip.tiles, 'street');
assert.deepEqual(trip.items, ['Baga', 'Anjuna', 'Chapora']);
assert.deepEqual((gfx[0]!.item.props!.layers as unknown[]).length, 2);

// a pop as the route reaches each stop after the first, in order, inside the graphic
const def = graphicById('trip-route')!;
const total = gfx[1]!.item.durationInFrames / fps;
const pops = def.sounds!({ items: [], params: {}, total, beatSec: (b) => b * 0.5, geo: route }).filter((s) => s.cue === 'pop');
assert.equal(pops.length, 2);
assert.ok(pops[0]!.sec > 0.5 && pops[0]!.sec < pops[1]!.sec && pops[1]!.sec < total, JSON.stringify(pops));
// the middle stop is half way along: the eased draw passes it half way between its start and end
const tA = Math.min(0.45, total * 0.12), tB = Math.max(tA + 0.6, total - Math.min(0.35, total * 0.15) - Math.min(0.9, total * 0.22));
assert.ok(Math.abs(pops[0]!.sec - 0.05 - (tA + tB) / 2) < 0.01);

// stage 1's line
assert.equal(placesNote(null), undefined);
assert.equal(placesNote({ withGps: 0, stops: 0, spreadKm: 0, days: 0 }), undefined);
assert.match(placesNote({ withGps: 25, stops: 13, spreadKm: 22.3, days: 3, climbM: 178 })!, /^25 clips have GPS: 13 stops over 22.3 km across 3 days; the phones' heights differ by 178 m\. map-intro and trip-route fit/);
assert.match(placesNote({ withGps: 4, stops: 1, spreadKm: 0.2, days: 1 })!, /all at one place\. map-intro fits/);

console.log('graphicsMap.verify: ok');
