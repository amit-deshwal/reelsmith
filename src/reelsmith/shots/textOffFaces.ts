// RS-1320: words of a shot plan kept off faces ("3:28 AM" sat on a forehead in the first agent run, 2026-12-25). The pass
// is the one the sections path uses; it reads a clip's fixed transform, and here every clip is placed by keyframes, so it
// is shown each shot in half-second pieces, each as framed at its own middle. Words meant to go behind a thing stay where the plan put them.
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

/** In a shape with no Instagram buttons over it, words keep this far from the top and bottom (share of the frame). */
const EDGE = 0.03;

/** Words the plan put under Instagram's header or its caption, or over the frame's edge, move just inside, whole; how wide they run is the plan's. */
export function wordsInSafeArea(actions: AtomicAction[], lines: ReadonlySet<string>, canvas: { width: number; height: number }): void {
  const area = safeAreaFor(canvas);
  const [top, bottom] = area.kind === 'reel' ? [area.safe.y / canvas.height, (area.safe.y + area.safe.h) / canvas.height] : [EDGE, 1 - EDGE];
  for (const b of blocksOf(actions.filter((a) => a.type === 'add' && isWords(a.item) && lines.has(a.item.id)), canvas)) {
    if (2 * b.half > bottom - top) continue;
    const at = Math.min(bottom - b.half, Math.max(top + b.half, b.centre));
    if (Math.abs(at - b.centre) > 1e-6) b.place(at);
  }
}

/** A punch and a camera move bring a face a long way in one shot: framed by the shot's middle, "3 DAYS. NO SLEEP?" was
 *  clear of a face that filled the frame half a second later (goa-v3, 2027-01-01). */
const PIECE_SEC = 0.5;

/** The shot from `from`, `frames` long, as framed halfway through: a clip with a fixed transform. */
function framed(a: Add, from: number, frames: number): Add {
  const k = a.item.keyframes as Record<string, Keyframe[]> | undefined, mid = from + Math.floor(frames / 2);
  // a mirrored shot is looked at unmirrored: heights, which is what the pass moves words by, are the same
  return { ...a, startFrame: (a.startFrame ?? 0) + from, item: { ...a.item, durationInFrames: frames, srcInFrame: (a.item.srcInFrame ?? 0) + from * (a.item.playbackRate ?? 1), keyframes: undefined, transform: { x: valueAt(k?.x, mid, 0), y: valueAt(k?.y, mid, 0), scale: valueAt(k?.scaleY, mid, 1) } } } as Add;
}
function inPieces(a: Add, fps: number): Add[] {
  const all = a.item.durationInFrames, n = a.item.kind === 'video' || a.item.kind === 'image' ? Math.max(1, Math.round(all / (fps * PIECE_SEC))) : 1;
  return Array.from({ length: n }, (_, i) => { const from = Math.round((i * all) / n); return framed(a, from, Math.round(((i + 1) * all) / n) - from); });
}

/** `lines`: ids of the text items that may move. Moves them in place; returns the pass's notes. */
export async function textOffFaces(actions: AtomicAction[], lines: ReadonlySet<string>, assets: readonly ShotAsset[], canvas: { width: number; height: number }, fps: number, find: PeopleFinder, look?: ShotLooker, timed: RunStage = (_stage, work) => work()): Promise<string[]> {
  if (!lines.size) return [];
  const shown = (shot: (a: Add) => Add[]) => actions.flatMap((a): AtomicAction[] => (a.type !== 'add' ? [] : lines.has(a.item.id) ? [a] : a.item.track === 'V2' ? shot(a) : []));
  const r = await timed('faces', () => clearCaptionsOfPeople(shown((a) => inPieces(a, fps)), assets, canvas, fps, find));
  // (that pass looks at a few pictures a line, so it gets each shot whole; it keeps off the heads found here)
  const seen = shown((a) => [framed(a, 0, a.item.durationInFrames)]);
  if (!look) return [...r.stuck, ...r.notes];
  // off each other and readable over the picture; words behind a thing stay, and the others keep off them
  const all = [...seen, ...actions.filter((a) => a.type === 'add' && (a.item.kind === 'text' || a.item.kind === 'motion-graphic') && !lines.has(a.item.id))];
  const only = new Set<unknown>(seen.filter((a) => a.type === 'add' && lines.has(a.item.id)));
  return [...r.stuck, ...r.notes, ...await timed('layout', () => layoutLines(all, assets, canvas, fps, look, only)).catch(() => [])];
}
