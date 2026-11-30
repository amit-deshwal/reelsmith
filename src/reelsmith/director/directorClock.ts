// director@1's clock and recipe (RS-1201): the built-in recipe a director run goes through, the song's beat clock from
// where the reel starts it, and a section's footage at its own speed. Split from assembleDirector.ts (RS-1281).
import type { Recipe } from '../../../shared/reelsmith/recipe';
import { RATIO_SIZES } from '../../../shared/reelsmith/ratios';
import type { ReelPlan } from '../../../shared/reelsmith/directorPlan';
import type { AssemblyMusic } from '../assembler/types';

/** The built-in recipe director runs go through (analysis, crop focus, track binding, one undo step). */
export function directorRecipe(plan: Pick<ReelPlan, 'ratio' | 'look'>): Recipe {
  const size = RATIO_SIZES[plan.ratio];
  return {
    schemaVersion: 1, id: 'director', version: '1.0.0', name: 'Director', category: 'other',
    description: 'A reel the agent directs from your story, media and song.',
    canvas: { width: size.width, height: size.height, fps: { num: 30, den: 1 } },
    inputs: [
      { id: 'clips', kind: 'media', accept: ['video', 'image'], min: 1, max: 200, label: 'Clips and photos' },
      { id: 'music', kind: 'media', accept: ['audio'], min: 0, max: 1, label: 'Song' },
    ],
    params: [],
    music: { inputId: 'music', required: false, startPolicy: 'firstDownbeat', endPolicy: 'fadeOut', fadeOutSec: 0.6, gainDb: 0, clipAudioGainDb: -96, duckUnderSpeech: false },
    assembler: { strategy: 'director@1', aiSelection: 'off' },
    structure: [],
    styles: {},
    ...(plan.look ? { look: { reelLook: plan.look } } : {}),
  } as Recipe;
}

/** Seconds from the reel start of fractional beat b; past the song's last beat the grid continues at its tempo. */
export function beatClock(music: AssemblyMusic | undefined, startSec: number): (b: number) => number {
  const rel = (music?.beatTimesSec ?? []).filter((t) => t >= startSec - 1e-3).map((t) => t - startSec);
  if (rel.length < 2) return (b) => b * 0.5;
  // the first beat may come a moment after the song starts: count from the reel start
  const grid = rel[0]! > 0.02 ? [0, ...rel] : rel;
  const period = (grid[grid.length - 1]! - grid[0]!) / (grid.length - 1);
  const at = (i: number) => (i < grid.length ? grid[i]! : grid[grid.length - 1]! + (i - grid.length + 1) * period);
  return (b) => { const i = Math.floor(b); return at(i) + (b - i) * (at(i + 1) - at(i)); };
}

/** RS-1249: a section's footage at its own speed ("slow motion 50%"): video plays at speed x its rate; slowed sound is muted. */
export function withSpeed<T extends { kind?: string }>(item: T, speed: number | undefined): T {
  if (speed === undefined || speed === 1 || item.kind !== 'video') return item;
  const v = item as T & { playbackRate?: number; volume?: number };
  return { ...v, playbackRate: Math.round((v.playbackRate ?? 1) * speed * 1000) / 1000, ...(speed < 1 ? { volume: 0 } : {}) };
}
