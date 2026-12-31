// Shaky clips steadied and slow motion smoothed in a shot plan, as the sections path does (director/finishBuild.ts). Both
// swap a clip for a file made on the server. An object cut-out is looked up by the second of the file it was followed in,
// so a clip carrying masks keeps its own file, and so does the picture under a cut-out: the two would slide apart.
import type { AtomicAction } from '../../editor/reducerActions';
import type { TimelineItem } from '../../editor/types';
import { smoothSlowClips, wantsSmoothing } from '../agent/smoothSlowClips';
import { steadyClips, wantsSteady } from '../agent/steadyClips';
import { objectMatteSrcOf } from '../personMattes';
import type { AnalyzeApi } from '../runRecipe';

type Add = Extract<AtomicAction, { type: 'add' }>;
/** Each pass may take this long (ms); past it the reel is built without, and the copies are ready for the next build. */
export const PASS_MS = 40_000;

const isAdd = (a: AtomicAction): a is Add => a.type === 'add';
const shotOf = (a: Add) => (a.item.props as { rsShot?: number } | undefined)?.rsShot;
const masked = (a: Add) => !!objectMatteSrcOf(a.item as TimelineItem);

/** Runs a pass that swaps items on copies of them, and takes its swaps only when it is done in time. */
async function inTime(all: AtomicAction[], picked: Add[], pass: (copies: AtomicAction[]) => Promise<string[]>, late: string, ms: number): Promise<string[]> {
  if (!picked.length) return [];
  const copies = picked.map((a) => ({ ...a }));
  let timer: ReturnType<typeof setTimeout> | undefined;
  const notes = await Promise.race([pass(copies).catch((e: unknown) => [e instanceof Error ? e.message : String(e)]), new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), ms); })]).finally(() => clearTimeout(timer));
  if (!notes) return [late];
  const swapped = new Map(picked.map((a, i) => [a as AtomicAction, copies[i]!]));
  all.forEach((a, i) => { const b = swapped.get(a); if (b) all[i] = b; });
  return notes;
}

/** A shot is steadied whole or not at all: a piece of it on the steady file beside one on its own would jump. */
export function steadyShots(actions: AtomicAction[], api: Pick<AnalyzeApi, 'stabilize'>, fps: number, onProgress?: (text: string) => void, ms = PASS_MS): Promise<string[]> {
  const adds = actions.filter(isAdd), held = new Set(adds.filter(masked).map(shotOf));
  const picked = api.stabilize ? adds.filter((a) => wantsSteady(a.item as TimelineItem) && !masked(a) && !(shotOf(a) !== undefined && held.has(shotOf(a)))) : [];
  return inTime(actions, picked, (copies) => steadyClips(copies, api, fps, onProgress), 'Shaky clips are as shot: steadying them took too long this time.', ms);
}

/** The slow stretches worth in-between pictures: not masked, and no cut-out of the same shot on top while they play. */
export function slowShots(actions: readonly AtomicAction[]): Add[] {
  const adds = actions.filter(isAdd), cutouts = adds.filter(masked);
  const from = (a: Add) => a.startFrame ?? 0, to = (a: Add) => from(a) + a.item.durationInFrames;
  return adds.filter((a) => wantsSmoothing(a.item as TimelineItem) && !masked(a) && !cutouts.some((c) => shotOf(c) !== undefined && shotOf(c) === shotOf(a) && from(c) < to(a) && from(a) < to(c)));
}

export function smoothShots(actions: AtomicAction[], api: Pick<AnalyzeApi, 'smoothSlow'>, fps: number, onProgress?: (text: string) => void, ms = PASS_MS): Promise<string[]> {
  return inTime(actions, api.smoothSlow ? slowShots(actions) : [], (copies) => smoothSlowClips(copies, { smoothSlow: api.smoothSlow! }, fps, onProgress), 'Slow motion repeats pictures: smoothing it took too long this time.', ms);
}
