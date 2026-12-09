// Stage 1's footage fit and the treatment's kit findings (2026-12-08 review of 43 director runs).
import assert from 'node:assert/strict';
import { footageFit, footageFitText } from './footageFit';
import { kitFindings, parseTreatment, type Treatment } from './treatment';
import type { ShotLogClip } from './shotLog';
import type { WindowFeatures } from '../assembler/scoring';

const fps = 30;
const win = (startSec: number, w: Partial<WindowFeatures>): WindowFeatures => ({ startFrame: startSec * fps, endFrame: (startSec + 2) * fps, sharpness: 0.7, exposure: 0.7, motion: 0.2, subject: 0.1, speech: false, ...w });
const tags = (s: Record<string, number>) => ({ scores: s as never, top: 'scenery' as const, confidence: 0.5, samples: 4 });
const clips: ShotLogClip[] = [
  // a portrait, one friend big and still at 3 s
  { n: 1, kind: 'video', seconds: 10, features: { assetId: 'a', dHash: '0', windows: [win(0, { motion: 0.8 }), win(3, { face: 0.06 })] } },
  // a sea view under a white sky, nobody in it
  { n: 2, kind: 'video', seconds: 10, tags: tags({ scenery: 0.4, water: 0.3 }), features: { assetId: 'b', dHash: '0', windows: [win(5, { color: { r: 0.8, g: 0.8, b: 0.8, luma: 0.8, grey: { r: 0.9, g: 0.9, b: 0.9 } } })] } },
  // someone talking to the camera
  { n: 3, kind: 'video', seconds: 10, features: { assetId: 'c', dHash: '0', windows: [win(1, { speech: true, face: 0.04 })] } },
  // a dark, soft clip: nothing
  { n: 4, kind: 'video', seconds: 10, features: { assetId: 'd', dHash: '0', windows: [win(0, { exposure: 0.1, sharpness: 0.1, face: 0.05 })] } },
];
const people = new Map([[1, [{ id: 'P1', share: 0.8, size: 0.3, spans: [[2, 6]] as Array<[number, number]> }]], [2, []], [3, [{ id: 'P1', share: 1, size: 0.2, spans: [[0, 10]] as Array<[number, number]> }]], [4, []]]);
const fit = footageFit({ clips, peopleByN: people, withGps: 12, stops: 5 }, fps);
const line = (re: RegExp) => fit.find((l) => re.test(l.fits));
assert.deepEqual(line(/one person/)?.refs.slice(0, 1), ['#1@3']);
assert.ok(!line(/one person/)!.refs.includes('#4@0'), 'a dark shot carries nothing');
assert.deepEqual(line(/open view/)?.refs, ['#2@5']);
assert.deepEqual(line(/white sky/)?.refs, ['#2@5']);
assert.ok(line(/white sky/)!.features.includes('sky-recover'));
assert.deepEqual(line(/talking/)?.refs, ['#3@1']);
assert.ok(line(/^GPS/)!.features.some((f) => f.startsWith('trip-route')));
assert.equal(line(/night/), undefined, 'no line without a shot for it');
// 2026-12-09: a hazy sunrise scores 'night' too (Ghoradeshwar): only a dark picture is night lights
{
  const dark = { r: 0.1, g: 0.1, b: 0.15, luma: 0.12 };
  const dawn = { r: 0.8, g: 0.55, b: 0.4, luma: 0.6 };
  const nightOf = (c: ShotLogClip[]) => footageFit({ clips: c }, fps).find((l) => /night/.test(l.fits))?.refs;
  assert.deepEqual(nightOf([{ n: 5, kind: 'video', seconds: 10, tags: tags({ night: 0.5 }), features: { assetId: 'e', dHash: '0', windows: [win(0, { exposure: 0.4, color: dark })] } }]), ['#5@0']);
  assert.equal(nightOf([{ n: 6, kind: 'video', seconds: 10, tags: tags({ night: 0.4, sunrise: 0.2 }), features: { assetId: 'f', dHash: '0', windows: [win(0, { color: dawn })] } }]), undefined, 'a bright dawn is not night lights');
  assert.equal(nightOf([{ n: 7, kind: 'video', seconds: 10, tags: tags({ night: 0.3, sunrise: 0.4 }), features: { assetId: 'g', dHash: '0', windows: [win(0, { exposure: 0.4, color: dark })] } }]), undefined, 'a dark sunrise is a sunrise');
}
assert.match(footageFitText(fit)[0]!, /→ .*: #/);

// the kit findings
const treat = (over: Record<string, unknown>) => {
  const r = parseTreatment({ story: 'Goa road trip: Anjuna, Vagator, Chapora', concepts: [{ name: 'a', idea: 'x' }, { name: 'b', idea: 'y' }], chosen: 0, tone: 'playful', heroes: ['#1@3'], parts: ['hook', 'build', 'ending'].map((role) => ({ role, beats: 8, move: 'cut', clips: ['#1@3'], line: 'x', idea: 'i', purpose: `p ${role}` })), signature: 's', textStyles: ['punch-caps'], transitions: [], effects: ['zoom-blur'], graphics: [], ...over });
  assert.ok(r.ok, JSON.stringify(r));
  return (r as { ok: true; treatment: Treatment }).treatment;
};
const found = kitFindings(treat({}), { fit });
assert.ok(found.some((f) => /punch-caps in a playful reel/.test(f.issue)));
assert.ok(found.some((f) => /none of what this footage is good for/.test(f.issue)));
assert.ok(found.some((f) => /never shows where/.test(f.issue)));
// a hype reel keeps punch-caps; a kit using a fit feature and a map is fine
const fine = kitFindings(treat({ tone: 'hype', graphics: ['trip-route'], effects: ['sky-recover'] }), { fit });
assert.deepEqual(fine, []);
// an effect the look already has
const look = kitFindings(treat({ tone: 'calm', textStyles: ['cinematic-title'], look: 'cinematic-travel', effects: ['halation'], graphics: ['map-intro'] }), { fit });
assert.ok(look.some((f) => /halation is already in the cinematic-travel look/.test(f.issue)), JSON.stringify(look));
console.log('footageFit ok');
