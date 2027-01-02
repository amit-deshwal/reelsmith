// Run: node --import tsx src/reelsmith/shots/reshapeShots.verify.ts
import assert from 'node:assert/strict';
import type { ObjectTrack } from '../../../shared/reelsmith/objectTrack';
import { parseShotPlan, type ShotPlan } from '../../../shared/reelsmith/shotPlan';
import { RATIO_IDS, RATIO_SIZES, type RatioId } from '../../../shared/reelsmith/ratios';
import type { AssemblyClip } from '../assembler/types';
import { compileShots } from './compileShots';
import { layoutShots, type Tracks } from './layoutShots';
import { keepBehind, resizeShotPlan, sizeChange } from './reshapeShots';

for (const a of RATIO_IDS) for (const b of RATIO_IDS) assert.ok(Math.abs(sizeChange(a, b) * sizeChange(b, a) - 1) < 1e-9, `${a} to ${b} and back`);
assert.ok(sizeChange('9:16', '16:9') < sizeChange('9:16', '4:5') && sizeChange('9:16', '4:5') < 1);

const plan: ShotPlan = { version: 2, ratio: '9:16', shots: [{ clip: 'a@2', beats: 8 }], words: [{ text: 'GOA', beat: 1, beats: 5, at: [0.5, 0.3], behind: 'man' }, { text: 'hello', look: 'small', beat: 1, beats: 2, at: [0.5, 0.7] }], layers: [{ clip: 'a@5', as: 'card', beat: 0, beats: 2 }, { clip: 'a@5', as: 'cutout', thing: 'man', beat: 0, beats: 2, size: 0.6 }] };
const fps = 30, clips = [{ assetId: 'a', name: 'a.mov', src: '/m/a', kind: 'video', width: 1080, height: 1920, durationInFrames: 600 } as AssemblyClip];
const at = (p: ShotPlan) => {
  const laid = layoutShots(p, clips, (b) => b * 0.5, fps), tracks: Tracks = new Map(), f = { W: RATIO_SIZES[p.ratio].width, H: RATIO_SIZES[p.ratio].height };
  for (const n of laid.needs) tracks.set(n.key, { src: '/mask', phrase: n.phrase, rate: fps, fromFrame: Math.round(n.fromSec * fps), boxes: Array.from({ length: Math.round((n.toSec - n.fromSec) * fps) + 1 }, () => [0.3, 0.42, 0.4, 0.5]), score: 0.9, fill: 0.8 } as ObjectTrack);
  return { laid, f, thingAt: compileShots(laid, tracks, f, fps, 1).thingAt };
};
for (const ratio of ['4:5', '1:1', '16:9'] as RatioId[]) {
  const sized = resizeShotPlan(plan, ratio);
  assert.ok(parseShotPlan(sized).ok); assert.equal(sized.ratio, ratio); assert.deepEqual(sized.shots, plan.shots);
  assert.ok(sized.words![0]!.size! < 0.86 && sized.layers![0]!.size! < 0.44);
  // a cut-out keeps its share of the height
  const tall = (r: RatioId, size: number) => (size * RATIO_SIZES[r].width) / RATIO_SIZES[r].height;
  assert.ok(Math.abs(tall(ratio, sized.layers![1]!.size!) - tall('9:16', 0.6)) < 1e-3);
  const kept = keepBehind(sized, at(plan), at(sized)).plan.words!;
  assert.ok(kept[0]!.at!.every((v) => v > 0 && v < 1)); assert.deepEqual(kept[1], sized.words![1], 'a line in front stays');
  const head = (p: ShotPlan) => { const x = at(p); return x.thingAt(0, 'man', 50)!.y / x.f.H; };
  // the line was over the head; where the crop leaves it there, it still is
  if (head(sized) > 0.3) assert.ok(kept[0]!.at![1] < head(sized), `${ratio}: ${kept[0]!.at![1]} over ${head(sized)}`);
}
console.log('reshapeShots: ok');
