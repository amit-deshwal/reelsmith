// RS-1274: Apple Vision person mattes for video clips with a person cut-out effect (or an effect kept to the person or
// the background). The server makes them once per source and saves them beside it (`/api/reelsmith/person-matte`,
// server/reelsmith/personMatte.ts); the clip carries the index as `props.rsPersonMatteSrc`. The Player and the browser
// export ask for a missing one by themselves; a server export fills them in first, because the render page cannot ask.
// Without the helper (not a Mac) the effects keep segmenting each frame with MediaPipe.
import type { TimelineItem } from '../editor/types';
import type { TransitionItem } from '../editor/transitionTypes';
import { sourceFrameAt } from '../editor/sourceLimit';
import { glEffects } from '../gl/clipEffects';
import { isPersonRegion } from './effectMix';
import { mapExportItems } from './exportItems';
import { withDepthMaps } from './depthMaps';
import { MAX_MATTE_RATE } from '../../shared/reelsmith/personMatte';

export const PERSON_MATTE_PROP = 'rsPersonMatteSrc';
/** RS-1320: the saved masks of an object named in words (server/reelsmith/objectTrack.ts); the clip's cut-outs read these
 *  in place of the person's. */
export const OBJECT_MATTE_PROP = 'rsObjectMatteSrc';
export const objectMatteSrcOf = (item: MatteItem): string | undefined => {
  const v = item.props?.[OBJECT_MATTE_PROP];
  return typeof v === 'string' && v ? v : undefined;
};

/** A clip, placed on the timeline or not yet (a build's add actions carry no startFrame). */
type MatteItem = Omit<TimelineItem, 'startFrame'>;
type Fetcher = (input: string, init: RequestInit) => Promise<Pick<Response, 'ok' | 'json'>>;

export interface PersonMatteRequest { src: string; fromSec: number; toSec: number; rate: number }

/** A video clip with an effect that reads the person matte. */
export function wantsPersonMatte(item: MatteItem): boolean {
  return item.kind === 'video' && !!item.src
    && glEffects(item as TimelineItem).some(({ def, fx }) => def.needsMask || isPersonRegion(fx.mix?.region));
}

export function personMatteSrcOf(item: MatteItem): string | undefined {
  const object = objectMatteSrcOf(item);
  if (object) return object;
  const v = item.props?.[PERSON_MATTE_PROP];
  return typeof v === 'string' && v ? v : undefined;
}

/** The source span a video clip shows (source seconds) and the matte rate that gives each frame it shows its own matte
 *  (a slowed clip shows more source frames a second; the server caps it at the source's own rate). `tailFrames`: frames
 *  after the clip's end it also shows (the outgoing side of a transition). */
export function personMatteRequestFor(item: MatteItem, fps: number, tailFrames = 0): PersonMatteRequest | null {
  if (item.kind !== 'video' || !item.src) return null;
  const sec = (f: number) => Math.round((f / Math.max(1, fps)) * 1000) / 1000;
  const a = sec(sourceFrameAt(item, 0)), b = sec(sourceFrameAt(item, Math.max(0, item.durationInFrames - 1 + Math.max(0, tailFrames))));
  const speed = Number(item.playbackRate) > 0 ? Number(item.playbackRate) : 1;
  return { src: item.src, fromSec: Math.min(a, b), toSec: Math.max(a, b), rate: Math.min(MAX_MATTE_RATE, Math.ceil(fps / Math.min(1, speed) - 1e-6)) };
}

const requests = new Map<string, Promise<string | null>>();

/** The mattes' index (a /media/uploads path) covering the span, or null without the helper. */
export function requestPersonMatte(req: PersonMatteRequest, fetcher: Fetcher = (i, init) => fetch(i, init)): Promise<string | null> {
  const key = `${req.src}|${req.fromSec}|${req.toSec}|${req.rate}`;
  let pending = requests.get(key);
  if (!pending) {
    pending = (async () => {
      try {
        const res = await fetcher('/api/reelsmith/person-matte', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(req) });
        const body = await res.json() as { available?: boolean; src?: string };
        return res.ok && body.available && typeof body.src === 'string' ? body.src : null;
      } catch {
        return null;
      }
    })();
    requests.set(key, pending);
    // a miss is asked again next time (the helper may be set up since)
    void pending.then((src) => { if (!src) requests.delete(key); });
  }
  return pending;
}

/** The clip with its mattes made and attached (unchanged when it needs none or none can be made). The span is asked for
 *  even when the clip carries an index: a trim since may show frames not made yet (a made span answers at once). */
export async function withPersonMatte<T extends MatteItem>(item: T, fps: number, fetcher?: Fetcher, portalTail?: number): Promise<T> {
  if (objectMatteSrcOf(item)) return item;
  const portal = portalTail !== undefined && item.kind === 'video' && !!item.src;
  if (!wantsPersonMatte(item) && !portal) return item;
  const req = personMatteRequestFor(item, fps, portalTail ?? 0);
  const src = req ? await requestPersonMatte(req, fetcher) : null;
  if (!src) {
    if (!personMatteSrcOf(item)) return item;
    // a carried index that cannot be confirmed (the helper is gone) is dropped: MediaPipe draws those frames
    const { [PERSON_MATTE_PROP]: _drop, ...props } = item.props ?? {};
    return { ...item, props };
  }
  return personMatteSrcOf(item) === src ? item : { ...item, props: { ...item.props, [PERSON_MATTE_PROP]: src } };
}

/** Transitions that read the outgoing clip's person matte (RS-1262's silhouette portal). */
export const MATTE_TRANSITIONS: readonly string[] = ['silhouette-portal'];

/** The clips leaving through a transition that reads their person matte, with how far into the transition they run. */
export function portalTails(timeline: { transitions?: unknown }): Map<string, number> {
  const out = new Map<string, number>();
  for (const t of Array.isArray(timeline.transitions) ? timeline.transitions as TransitionItem[] : []) {
    if (t && t.enabled !== false && MATTE_TRANSITIONS.includes(t.type)) out.set(t.outgoingItemId, Math.max(out.get(t.outgoingItemId) ?? 0, Math.ceil(t.durationInFrames / 2)));
  }
  return out;
}

/** A copy of an export's state where every clip that reads the person matte (its own effects, or a transition out of
 *  it) carries its mattes. */
export function withPersonMattes<S>(state: S, fetcher?: Fetcher): Promise<S> {
  return mapExportItems(state, (item, fps, timeline) => withPersonMatte(item, fps, fetcher, portalTails(timeline).get(item.id)));
}

/** What a server export fills in before rendering: depth and sky maps (RS-1238/1261), then person mattes. */
export async function withRenderMaps<S>(state: S): Promise<S> {
  return withPersonMattes(await withDepthMaps(state));
}
