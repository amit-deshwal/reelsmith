// Does a plan start the song where the user asked? Split out of validatePlan.ts.
import type { SongBeatGrid } from './validatePlan';

/**
 * The song starts where the user asked: within half a beat, or on the beat stage 1 snaps that second to (the nearest one
 * from the first downbeat on). A quarter of a second refused stage 1's own start below 120 bpm.
 */
export function startsWhereAsked(musicStart: number, songFrom: number, beatSec: number, grid?: SongBeatGrid): boolean {
  if (Math.abs(musicStart - songFrom) <= Math.max(0.25, beatSec / 2) + 0.02) return true;
  const beats = grid?.beatTimesSec.slice(grid.downbeatIndex) ?? [];
  if (!beats.length) return false;
  const snapped = beats.reduce((a, b) => (Math.abs(b - songFrom) < Math.abs(a - songFrom) ? b : a));
  return Math.abs(musicStart - snapped) <= 0.02;
}
