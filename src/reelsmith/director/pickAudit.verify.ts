import assert from 'node:assert/strict';
import { toAssemblyClips } from '../assembler/scoring';
import type { ClipFeatures, WindowFeatures } from '../assembler/scoring';
import { staysLit, auditPicks, betterStretch, stretchOf, strongLeftOut, type UsedShot, darkShare, endsDark, strobes } from './pickAudit';

const fps = 30;
const win = (startSec: number, endSec: number, sharpness: number, exposure = 0.7, motion = 0.3): WindowFeatures => ({
  startFrame: startSec * fps, endFrame: endSec * fps, sharpness, exposure, motion, subject: 0.2, speech: false,
});
const clip = (assetId: string, windows: WindowFeatures[]): ClipFeatures => ({ assetId, dHash: '0'.repeat(16), windows });
// #1: soft first 4 s, sharp after; #2: nearly black for 4 s, lit after; #3: fine; #4: a strong clip nobody used
const features = new Map<string, ClipFeatures>([
  ['a', clip('a', [win(0, 2, 0.1), win(2, 4, 0.15), win(4, 6, 0.8), win(6, 8, 0.75)])],
  ['b', clip('b', [win(0, 2, 0.6, 0.1), win(2, 4, 0.6, 0.12), win(4, 6, 0.6, 0.8)])],
  ['c', clip('c', [win(0, 2, 0.7), win(2, 4, 0.72)])],
  ['d', clip('d', [win(0, 2, 0.95, 0.9), win(2, 4, 0.9, 0.85)])],
]);
const label = (id: string) => `#${'abcd'.indexOf(id) + 1}`;

// the mean of the windows a shot covers, weighted by overlap
const s = stretchOf(features.get('a')!, 1 * fps, 2 * fps)!;
assert.ok(s.sharpness > 0.1 && s.sharpness < 0.2, 'covers the first two soft windows');
assert.equal(stretchOf(features.get('a')!, 100 * fps, fps), null, 'a shot past the analysis has no stretch');

// a better stretch of the same clip, but only when it is clearly better
const alt = betterStretch(features.get('a')!, 2 * fps, 0.2)!;
assert.equal(alt.inFrame, 4 * fps, 'the sharp part of the clip');
assert.equal(betterStretch(features.get('c')!, 2 * fps, 0.7), null, 'a clip that is good everywhere has nothing better');

// the audit names the soft shot with a fix, the dark one with "another clip", and leaves the good one alone
const used: UsedShot[] = [
  { section: 1, assetId: 'a', inFrame: 0, frames: 2 * fps },
  { section: 2, assetId: 'b', inFrame: 0, frames: 2 * fps },
  { section: 3, assetId: 'c', inFrame: 0, frames: 2 * fps },
];
const findings = auditPicks({ used, features, label, fps });
assert.equal(findings.length, 2);
assert.match(findings[0]!.issue, /section 1 shows #1@0, which is out of focus/);
assert.match(findings[0]!.fix, /use #1@4 instead/);
assert.match(findings[1]!.issue, /section 2 shows #2@0, which is nearly black or blown out/);
assert.match(findings[1]!.fix, /use #2@4 instead/);
// RS-1272 (6): one dark threshold with the plan rule (0.15): a dim 0.22 stretch passes, and so does a clip dark from end
// to end (night footage: a club)
const dim = new Map([['e', clip('e', [win(0, 2, 0.7, 0.22), win(2, 4, 0.7, 0.8)])], ['f', clip('f', [win(0, 2, 0.7, 0.05), win(2, 4, 0.7, 0.25)])]]);
assert.deepEqual(auditPicks({ used: [{ section: 0, assetId: 'e', inFrame: 0, frames: 2 * fps }, { section: 1, assetId: 'f', inFrame: 0, frames: 2 * fps }], features: dim, label: (id) => id, fps }), []);

// the same shot used twice is named once; photos get no moment in their name
const twice = auditPicks({ used: [used[0]!, { ...used[0]!, section: 1 }], features, label, fps });
assert.equal(twice.length, 1);
const photo = auditPicks({ used: [{ section: 0, assetId: 'a', inFrame: 0, frames: 90 }], features, label, fps, isImage: () => true });
assert.match(photo[0]!.issue, /shows #1, which/);
assert.match(photo[0]!.fix, /another clip/);

// clips with no analysis are skipped, never a crash
assert.deepEqual(auditPicks({ used: [{ section: 0, assetId: 'zzz', inFrame: 0, frames: 30 }], features, label, fps }), []);

// strong clips left out while weaker ones play
const left = strongLeftOut(features, new Set(['a', 'b', 'c']), used, fps);
assert.deepEqual(left.map((l) => l.assetId), ['d'], 'the sharp, well-lit clip nobody used');
assert.ok(left[0]!.score >= 0.72);
assert.deepEqual(strongLeftOut(features, new Set(['a', 'b', 'c', 'd']), used, fps), [], 'nothing left out');
// 2026-12-22: action fitting moved a lit club shot 0.4 s into black, and a strobe frame of luma 0.09 was named "lit"
{
  const f = { windows: [win(0, 2, 0.9, 0.8), win(2, 4, 0.9, 0.05)] };
  assert.equal(staysLit(f, 0, fps)(fps), true);
  assert.equal(staysLit(f, 0, fps)(2 * fps), false);
  assert.equal(staysLit(f, 2 * fps, fps)(2 * fps + 5), true, 'a shot dark from the start may move');
  assert.equal(staysLit(undefined, 0, fps)(9), true);
  const strobe = { assetId: 's', dHash: '0', windows: [win(0, 2, 0.5, 0.05), { ...win(2, 4, 1, 0.8), color: { luma: 0.09 } }] } as never;
  assert.equal(betterStretch(strobe, fps, 0.3), null);
}
// 2026-12-22: the build's clips carry each window's exposure. They did not, so staysLit judged nothing in a real build and
// #17@19.8 was moved to 20.2 (exposure 0.07) in run 1's second fix
{
  const [built] = toAssemblyClips([{ assetId: 'c', name: 'c', src: '', kind: 'video', durationInFrames: 120 }], [{ assetId: 'c', dHash: '0'.repeat(16), windows: [win(0, 2, 0.9, 0.8), win(2, 4, 0.9, 0.05)] }], 10);
  assert.equal(built!.sourceAnalysis!.windows[1]!.exposure, 0.05);
  assert.equal(staysLit(built!.sourceAnalysis, 0, fps)(2 * fps), false);
}
// a strobe's lit quarter of a second is not a lit half second: the stretch that is lit all through is named, and no
// stretch that opens on black
{
  const f = { assetId: 's', dHash: '0', windows: [win(0, 1, 0.6, 0.6), win(1, 2, 0.9, 0.02), win(2, 2.2, 1, 1), win(2.2, 3.2, 0.9, 0.02)] } as never;
  assert.deepEqual(betterStretch(f, fps / 2, 0)?.inFrame, 0);
  assert.equal(betterStretch(f, fps, 0.55), null, 'nothing else is lit for a second');
  assert.equal(strongLeftOut(new Map([['s', f]]), new Set(), [], fps).length, 0, 'one flash does not make it a strong clip');
}
// run 4: the last shot is judged to its end, where its average reads as lit; a dip in the middle is not an ending
{
  const lit = (from: number, to: number, luma = 0.5) => ({ ...win(from, to, 0.9, 0.6), color: { luma } });
  const f = (...windows: unknown[]) => ({ assetId: 'e', dHash: '0', windows }) as never;
  const fades = f(lit(0, 3), lit(3, 4, 0.05));
  assert.equal(darkShare(fades, 0, 4 * fps), 0.25);
  assert.equal(endsDark(fades, 0, 4 * fps, fps), true, 'the last second is black');
  assert.equal(endsDark(fades, 0, 3 * fps, fps), false, 'cut before the fade');
  assert.equal(endsDark(f(lit(0, 1), lit(1, 2, 0.05), lit(2, 4)), 0, 4 * fps, fps), false, 'a dip in the middle');
  assert.equal(endsDark(f(lit(0, 1), lit(1, 2.8, 0.05), lit(2.8, 4)), 0, 4 * fps, fps), true, 'dark for 45% of it');
  // a caller may refuse a start: here the fading one is the sharpest
  const two = f(lit(0, 3), lit(3, 4, 0.05), lit(4, 8, 0.4));
  assert.ok(betterStretch(two, 4 * fps, 0.2, (x) => !endsDark(two, x, 4 * fps, fps))!.inFrame === 4 * fps);
  assert.equal(betterStretch(two, 4 * fps, 0.2, () => false), null);
  // steady dim light and a bright cut are no strobe; bright and black windows beside each other are
  assert.equal(strobes(f(lit(0, 1, 0.46), lit(1, 2, 0.08), lit(2, 3, 0.46)), 0, fps), true);
  assert.equal(strobes(f(lit(0, 1, 0.2), lit(1, 2, 0.24)), 0, fps), false);
  assert.equal(strobes(f(lit(0, 1, 0.4), lit(1, 2, 0.6)), 0, fps), false);
  assert.equal(strobes(f(lit(0, 1, 0.46), lit(1, 5, 0.46), lit(5, 6, 0.05)), 0, fps), false, 'the black is four seconds away');
}
// out of focus by the 480 px measure, where the thumbnail's says sharp; without it, by the thumbnail's
{
  const win = (w: Partial<WindowFeatures>): ClipFeatures => ({ assetId: 'x', dHash: '0', windows: [{ startFrame: 0, endFrame: 60, sharpness: 1, exposure: 0.8, motion: 0.2, subject: 0, speech: false, ...w }] });
  assert.equal(stretchOf(win({ focus: 0.4 }), 0, 60)!.soft, true);
  assert.equal(stretchOf(win({ focus: 0.7 }), 0, 60)!.soft, false);
  assert.equal(stretchOf(win({}), 0, 60)!.soft, false);
  assert.equal(stretchOf(win({ sharpness: 0.2 }), 0, 60)!.soft, true);
}
console.log('pickAudit.verify: ok');
