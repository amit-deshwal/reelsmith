// RS-1320: words of a shot plan kept off faces ("3:28 AM" sat on a forehead in the first agent run, 2026-12-25). The pass
// is the one the sections path uses; it reads a clip's fixed transform, and here every clip is placed by keyframes, so it
// is shown each shot as framed at its middle. Words meant to go behind a thing stay where the plan put them.
import type { AtomicAction } from '../../editor/reducerActions';
import type { Keyframe } from '../../editor/types';
import type { PeopleFinder } from '../director/aimMarkers';
import { clearCaptionsOfPeople, type ShotAsset } from '../director/clearOfPeople';

type Add = Extract<AtomicAction, { type: 'add' }>;
function valueAt(keys: readonly Keyframe[] | undefined, frame: number, fallback: number): number {
  if (!keys?.length) return fallback;
  const b = keys.find((k) => k.frame >= frame) ?? keys.at(-1)!, a = [...keys].reverse().find((k) => k.frame <= frame) ?? b;
  return a.frame === b.frame ? a.value : a.value + ((b.value - a.value) * (frame - a.frame)) / (b.frame - a.frame);
}

/** `lines`: ids of the text items that may move. Moves them in place; returns the pass's notes. */
export async function textOffFaces(actions: AtomicAction[], lines: ReadonlySet<string>, assets: readonly ShotAsset[], canvas: { width: number; height: number }, fps: number, find: PeopleFinder): Promise<string[]> {
  if (!lines.size) return [];
  const seen = actions.flatMap((a): AtomicAction[] => {
    if (a.type !== 'add') return [];
    if (lines.has(a.item.id)) return [a];
    if (a.item.track !== 'V2') return [];
    const k = a.item.keyframes as Record<string, Keyframe[]> | undefined, mid = Math.floor(a.item.durationInFrames / 2);
    // a mirrored shot is looked at unmirrored: heights, which is what the pass moves words by, are the same
    return [{ ...a, item: { ...a.item, keyframes: undefined, transform: { x: valueAt(k?.x, mid, 0), y: valueAt(k?.y, mid, 0), scale: valueAt(k?.scaleY, mid, 1) } } } as Add];
  });
  const r = await clearCaptionsOfPeople(seen, assets, canvas, fps, find);
  return [...r.stuck, ...r.notes];
}
