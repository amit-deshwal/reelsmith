// RS-1286: shaky clips from other phones steadied in a director build. The compile stamps a clip whose source measured
// shaky (and is not from an iPhone, which steadies its own video) with `props.rsShaky`; before the build is committed,
// each one is swapped for a steadied copy of the span it plays plus a second either side (server/reelsmith/stabilize.ts),
// played at its own speed from the same moment. Place, look, effects, keyframes and the cover crop stay (the copy keeps
// the source's size). The clip remembers what it played before (`props.rsSteady`). Runs before rewinds and smooth slow
// motion, so those copies are made from the steadied picture.
import { createMediaSourceRevision } from '../../editor/mediaSourceRevision';
import type { AtomicAction } from '../../editor/reducerActions';
import type { TimelineItem } from '../../editor/types';
import type { AnalyzeApi } from '../runRecipe';

type Add = Extract<AtomicAction, { type: 'add' }>;

/** Seconds steadied either side of the span a clip plays (vidstab needs the path around it). */
export const STEADY_MARGIN_SEC = 1;

export interface SteadiedFrom { src: string; srcInFrame?: number; shake?: number; after?: number }

export const steadiedFrom = (item: Pick<TimelineItem, 'props'>): SteadiedFrom | undefined => item.props?.rsSteady as SteadiedFrom | undefined;

/** A video clip the compile marked shaky, not steadied yet. */
export const wantsSteady = (item: Pick<TimelineItem, 'kind' | 'src' | 'props'>) =>
  item.kind === 'video' && !!item.src && typeof item.props?.rsShaky === 'number' && !steadiedFrom(item);

/** The span of the source (seconds) a clip plays, with the margin either side; never before 0. */
export function steadySpan(item: Pick<TimelineItem, 'srcInFrame' | 'durationInFrames' | 'playbackRate'>, fps: number): { startSec: number; seconds: number } {
  const from = (item.srcInFrame ?? 0) / fps;
  const to = from + (item.durationInFrames * (item.playbackRate ?? 1)) / fps;
  const startSec = Math.max(0, from - STEADY_MARGIN_SEC);
  return { startSec: Math.round(startSec * 1000) / 1000, seconds: Math.round((to + STEADY_MARGIN_SEC - startSec) * 1000) / 1000 };
}

/** The clip playing its steadied copy from the same moment (the copy starts `startSec` into the source). */
export function steadiedItem<T extends TimelineItem>(item: T, copy: { src: string; width: number; height: number; frames: number; fps: number; after?: number }, startSec: number, fps: number): T {
  const shake = typeof item.props?.rsShaky === 'number' ? item.props.rsShaky : undefined;
  const from: SteadiedFrom = { src: item.src!, srcInFrame: item.srcInFrame, ...(shake !== undefined ? { shake } : {}), ...(copy.after !== undefined ? { after: copy.after } : {}) };
  return {
    ...item, src: copy.src, srcInFrame: Math.max(0, (item.srcInFrame ?? 0) - Math.round(startSec * fps)),
    sourceRevision: createMediaSourceRevision({ src: copy.src, kind: 'video', durationInFrames: Math.round((copy.frames / copy.fps) * fps), width: copy.width, height: copy.height }),
    sourceFilename: decodeURIComponent(copy.src.split('/').pop() ?? ''),
    props: { ...item.props, rsSteady: from },
  };
}

/** Swap every shaky clip in `actions` (in place) for its steadied copy. Returns notes for the build report. */
export async function steadyClips(actions: AtomicAction[], api: Pick<AnalyzeApi, 'stabilize'>, fps: number, onProgress?: (msg: string) => void): Promise<string[]> {
  if (!api.stabilize) return [];
  const jobs = actions.filter((a): a is Add => a.type === 'add' && wantsSteady(a.item as TimelineItem));
  if (!jobs.length) return [];
  onProgress?.(`Steadying ${jobs.length === 1 ? 'a shaky clip' : `${jobs.length} shaky clips`}`);
  const done: string[] = [];
  const failed: string[] = [];
  let skipped: string | null = null;
  for (const a of jobs) {
    if (skipped) break;
    const item = a.item as TimelineItem;
    const span = steadySpan(item, fps);
    const r = await api.stabilize(item.src!, span.startSec, span.seconds).catch((e: unknown) => ({ error: e instanceof Error ? e.message : String(e) }));
    if ('skipped' in r) { skipped = r.skipped; break; }
    if ('error' in r) { failed.push(`${item.name ?? 'a clip'} stays shaky: ${r.error}`); continue; }
    a.item = steadiedItem(item, r, span.startSec, fps) as Add['item'];
    done.push(`${item.name ?? 'a clip'}${r.before !== undefined && r.after !== undefined ? ` (shake ${r.before} -> ${r.after})` : ''}`);
  }
  return [
    ...(done.length ? [`Steadied ${done.length === 1 ? 'a shaky clip' : `${done.length} shaky clips`} from another phone: ${done.join(', ')}.`] : []),
    ...(skipped ? [`shaky clips stay shaky: ${skipped}`] : []),
    ...failed,
  ];
}
