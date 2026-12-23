// Flash cuts dim their white over darker moments (2026-12-08: a club shot took a 70% flash and read as a white frame).
import assert from 'node:assert/strict';
import { flashFor, lumaAt } from './moves';
import type { AssemblyClip } from '../assembler/types';

assert.deepEqual(flashFor(undefined, 5), { opacity: 0.7, frames: 5 });
assert.deepEqual(flashFor(0.8, 5), { opacity: 0.7, frames: 5 });
assert.deepEqual(flashFor(0.1, 5), { opacity: 0.25, frames: 3 });
const mid = flashFor(0.35, 5);
assert.ok(mid.opacity > 0.25 && mid.opacity < 0.7, String(mid.opacity));
assert.equal(flashFor(0.1, 2).frames, 2);

const col = (luma: number) => ({ r: luma, g: luma, b: luma, luma });
const clip = {
  assetId: 'a', name: 'a', src: '/a.mp4', kind: 'video', durationInFrames: 300, score: 0.5,
  sourceAnalysis: { minShotFrames: 10, shotBoundariesFrame: [], windows: [
    { startFrame: 0, endFrame: 60, score: 0.5, color: col(0.8) },
    { startFrame: 60, endFrame: 120, score: 0.5, color: col(0.2) },
  ] },
} as AssemblyClip;
assert.equal(lumaAt(clip, 70, 20), 0.2);
assert.equal(lumaAt(clip, 50, 20), 0.5);
assert.equal(lumaAt({ ...clip, sourceAnalysis: undefined, color: { r: 1, g: 1, b: 1 } }, 0, 10), 1);
assert.equal(lumaAt({ ...clip, sourceAnalysis: undefined }, 0, 10), undefined);
console.log('flashCuts ok');

// RS-1313: a section a transition brings in has no flash on its first cut (white over a lens cover's black is flat grey)
{
  const { parsePlan } = await import('../../../shared/reelsmith/directorPlan');
  const { assemble } = await import('../assembler');
  const { directorRecipe } = await import('./assembleDirector');
  const reel = (transition?: string) => {
    const parsed = parsePlan({ ratio: '9:16', music: 'song', sections: [{ move: 'hold', beats: 4, clips: ['a'] }, { move: 'flash-cuts', beats: 2, clips: ['b', 'a', 'b', 'a'], ...(transition ? { transition } : {}) }, { move: 'hold', beats: 4, clips: ['b'] }] });
    assert.ok(parsed.ok, JSON.stringify(parsed));
    const r = assemble({ recipe: directorRecipe(parsed.plan), clips: [clip, { ...clip, assetId: 'b', name: 'b', src: '/b.mp4' }].map((c) => ({ ...c, width: 1080, height: 1920 })), texts: {}, params: {}, seed: 7, plan: parsed.plan,
      music: { assetId: 'song', name: 'song', src: '/s.mp3', durationSec: 60, beatTimesSec: Array.from({ length: 120 }, (_, i) => i * 0.5), beatsPerBar: 4, downbeatIndex: 0 } } as never);
    return (r.action!.actions as any[]).filter((a) => a.type === 'add' && a.item.name === 'Flash').map((a) => a.startFrame).sort((a, b) => a - b);
  };
  const plain = reel(), entered = reel('lens-cover');
  assert.equal(plain.length, 4);
  assert.deepEqual(entered, plain.slice(1));
}
console.log('flashCuts transition ok');
