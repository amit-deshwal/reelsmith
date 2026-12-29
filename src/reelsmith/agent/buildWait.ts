import type { MediaAsset } from '../../editor/types';
import type { ClipFeatures } from '../assembler/scoring';
import { within } from './directorOptions';
import type { ReelsDeps } from './reelsTools';

/**
 * RS-1272 (2): the build answers inside the tool call's 180 s. Three Goa builds in a row and a fix came back `cancelled`
 * ("timed out before a terminal result was received") with no reason, and the agent guessed the 3D moves were to blame.
 * What a build waits on longest is the clip analysis (the browser's face finding, the visual model's reading); both are
 * cached by promise, so the build waits for them this long, then answers `building` with what it is waiting for, and
 * the next call with the same plan picks them up where they are. After two such answers it builds with what there is.
 */
// 60 s: a build itself takes up to ~105 s on 26 clips (run A, 2026-12-08), and the tool call ends at 180 s
export const BUILD_WAIT = { analysisMs: 60_000, maxWaits: 2 };
export const buildWaits = new Map<string, number>();

/** How long a late build waits for one clip's faces before it builds on the clip's measurements alone. */
export const LATE_CLIP_MS = 4_000;

/** The analysis client for a build whose waits are spent: a clip whose faces are still being found is read without them. */
export function boundedAnalysis<T extends { clipFeatures: (a: MediaAsset, fps: number) => Promise<ClipFeatures | null>; clipMeasure?: (a: MediaAsset, fps: number) => Promise<ClipFeatures | null> }>(api: T, ms = LATE_CLIP_MS): T {
  if (!api.clipMeasure) return api;
  const measure = api.clipMeasure;
  return {
    ...api,
    clipFeatures: (a: MediaAsset, fps: number) => {
      const full = api.clipFeatures(a, fps);
      let timer: ReturnType<typeof setTimeout> | undefined;
      const late = new Promise<'late'>((resolve) => { timer = setTimeout(() => resolve('late'), ms); });
      return Promise.race([full, late]).then((r) => (r === 'late' ? measure(a, fps) : r)).finally(() => clearTimeout(timer));
    },
  };
}

/** Wait for the analysis the build reads (all of it cached); undefined when ready, else what is still running. */
export async function analysisReady(id: string, visual: readonly MediaAsset[], deps: ReelsDeps, fps: number, budgetMs: number): Promise<string | undefined> {
  if (!deps.api?.clipFeatures) return undefined;
  const videos = visual.filter((a) => a.kind === 'video');
  let next = 0;
  let done = 0;
  const clips = Promise.all(Array.from({ length: Math.min(3, videos.length) }, async () => {
    while (next < videos.length) { await deps.api.clipFeatures(videos[next++]!, fps).catch(() => null); done += 1; }
  }));
  const load = deps.shotTags?.(id);
  let tagsDone = !load;
  const tags = load ? load([...visual]).catch(() => null).finally(() => { tagsDone = true; }) : Promise.resolve(null);
  if (await within(Promise.all([clips, tags]), budgetMs)) return undefined;
  return [done < videos.length ? `the people in ${videos.length - done} of ${videos.length} clips` : '', tagsDone ? '' : 'what the shots show (the visual model reading the clips)'].filter(Boolean).join(' and ') || undefined;
}
