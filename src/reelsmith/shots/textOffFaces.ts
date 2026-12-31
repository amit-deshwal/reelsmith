// RS-1320: words of a shot plan kept off faces ("3:28 AM" sat on a forehead in the first agent run, 2026-12-25). The pass
// is the one the sections path uses; it reads a clip's fixed transform, and here every clip is placed by keyframes, so it
// is shown each shot as framed at its middle. Words meant to go behind a thing stay where the plan put them.
import type { AtomicAction } from '../../editor/reducerActions';
import type { Keyframe } from '../../editor/types';
import type { ShotLooker } from '../captionPlace';
import type { PeopleFinder } from '../director/aimMarkers';
import { clearCaptionsOfPeople, type ShotAsset } from '../director/clearOfPeople';
import { blocksOf } from '../director/lineBlocks';
import { layoutLines } from '../director/lineLayout';
import { safeAreaFor } from '../safeZone';
import type { RunStage } from './stageTimes';
import { isWords, valueAt } from './wordBox';

type Add = Extract<AtomicAction, { type: 'add' }>;

/** Words the plan put under Instagram's header or its caption move just inside, whole; how wide they run is the plan's. */
export function wordsInSafeArea(actions: AtomicAction[], lines: ReadonlySet<string>, canvas: { width: number; height: number }): void {
  const area = safeAreaFor(canvas);
  if (area.kind !== 'reel') return;
  const top = area.safe.y / canvas.height, bottom = (area.safe.y + area.safe.h) / canvas.height;
  for (const b of blocksOf(actions.filter((a) => a.type === 'add' && isWords(a.item) && lines.has(a.item.id)), canvas)) {
    if (2 * b.half > bottom - top) continue;
    const at = Math.min(bottom - b.half, Math.max(top + b.half, b.centre));
    if (Math.abs(at - b.centre) > 1e-6) b.place(at);
  }
}

/** `lines`: ids of the text items that may move. Moves them in place; returns the pass's notes. */
export async function textOffFaces(actions: AtomicAction[], lines: ReadonlySet<string>, assets: readonly ShotAsset[], canvas: { width: number; height: number }, fps: number, find: PeopleFinder, look?: ShotLooker, timed: RunStage = (_stage, work) => work()): Promise<string[]> {
  if (!lines.size) return [];
  const seen = actions.flatMap((a): AtomicAction[] => {
    if (a.type !== 'add') return [];
    if (lines.has(a.item.id)) return [a];
    if (a.item.track !== 'V2') return [];
    const k = a.item.keyframes as Record<string, Keyframe[]> | undefined, mid = Math.floor(a.item.durationInFrames / 2);
    // a mirrored shot is looked at unmirrored: heights, which is what the pass moves words by, are the same
    return [{ ...a, item: { ...a.item, keyframes: undefined, transform: { x: valueAt(k?.x, mid, 0), y: valueAt(k?.y, mid, 0), scale: valueAt(k?.scaleY, mid, 1) } } } as Add];
  });
  const r = await timed('faces', () => clearCaptionsOfPeople(seen, assets, canvas, fps, find));
  if (!look) return [...r.stuck, ...r.notes];
  // off each other and readable over the picture; words behind a thing stay, and the others keep off them
  const all = [...seen, ...actions.filter((a) => a.type === 'add' && (a.item.kind === 'text' || a.item.kind === 'motion-graphic') && !lines.has(a.item.id))];
  const only = new Set<unknown>(seen.filter((a) => a.type === 'add' && lines.has(a.item.id)));
  return [...r.stuck, ...r.notes, ...await timed('layout', () => layoutLines(all, assets, canvas, fps, look, only)).catch(() => [])];
}
