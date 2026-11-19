// RS-1274: the saved Apple Vision mattes of a video clip (shared/reelsmith/personMatte.ts) as the person matte the
// effects read: the frame's tile is placed like the picture (same fit and crop), then made into the matte texture and the
// subject box exactly as a MediaPipe matte is (matteFromConfidence), so the effects cannot tell them apart.
// A clip carries its mattes (props.rsPersonMatteSrc, filled in before a server export); the Player and the browser
// export ask for them. Frames without a matte (no helper, not made) are segmented with MediaPipe, as before.
import { useEffect, useMemo, useState } from 'react';
import type { TimelineItem } from '../editor/types';
import { matteChunkName, matteFrameAt, matteTile, parsePersonMatteMeta, type PersonMatteMeta } from '../../shared/reelsmith/personMatte';
import { personMatteRequestFor, personMatteSrcOf, requestPersonMatte } from '../reelsmith/personMattes';
import { LruCache } from './frameCache';
import { matteFromConfidence } from './personMaskMath';
import { fullFrameMask, loadPersonMask, type PersonMaskFrame, type PersonMaskProvider, type PersonModel } from './personMask';

export interface MatteTrack { src: string; meta: PersonMatteMeta }
type TileRect = { x: number; y: number; w: number; h: number };
export type TilePlacer = (ctx: CanvasRenderingContext2D, atlas: HTMLImageElement, rect: TileRect) => void;

const metas = new Map<string, Promise<MatteTrack | null>>();

/** The index of saved mattes, or null when it cannot be read. */
export function loadMatteTrack(src: string): Promise<MatteTrack | null> {
  let pending = metas.get(src);
  if (!pending) {
    pending = (async () => {
      try {
        const res = await fetch(src, { cache: 'no-store' });
        const meta = res.ok ? parsePersonMatteMeta(await res.json()) : null;
        return meta ? { src, meta } : null;
      } catch {
        return null;
      }
    })();
    metas.set(src, pending);
    // an index grows as more of the source is made: read again next time
    void pending.finally(() => metas.delete(src));
  }
  return pending;
}

// a chunk's atlas is 64 frames (about 2 s at 30 fps); a few stay loaded for the clips on screen and the echo trails
const chunks = new LruCache<HTMLImageElement>(8);
const chunkLoads = new Map<string, Promise<void>>();
const failedChunks = new Set<string>();

/** The chunk's atlas when loaded; undefined while it loads (the load is started), null when it cannot be loaded. */
export function matteChunk(track: MatteTrack, chunk: number): HTMLImageElement | null | undefined {
  if (!track.meta.chunks.includes(chunk)) return null;
  const url = matteChunkName(track.src, chunk);
  const ready = chunks.get(url);
  if (ready) return ready;
  if (failedChunks.has(url)) return null;
  if (!chunkLoads.has(url)) {
    chunkLoads.set(url, new Promise<void>((resolve) => {
      const image = new Image();
      image.onload = () => { chunks.set(url, image); chunkLoads.delete(url); resolve(); };
      image.onerror = () => { console.warn('[person-matte] chunk failed to load:', url); failedChunks.add(url); chunkLoads.delete(url); resolve(); };
      image.src = url;
    }));
  }
  return undefined;
}

/** Whether the frame at `sourceSec` can be drawn now: 'ready', 'loading' (its chunk load is started), or null when the
 *  mattes do not hold it. */
export function matteReady(track: MatteTrack, sourceSec: number): 'ready' | 'loading' | null {
  const atlas = matteChunk(track, matteTile(track.meta, matteFrameAt(track.meta, sourceSec)).chunk);
  return atlas === undefined ? 'loading' : atlas ? 'ready' : null;
}

/** Long edge of the matte the effects get (as MediaPipe's segmenter input). */
const MATTE_EDGE = 512;
let work: HTMLCanvasElement | null = null;
let matte: HTMLCanvasElement | null = null;

/**
 * The person matte of the frame at `sourceSec` for a picture of `width` x `height`, the tile placed by `place` (the same
 * fit and crop as the picture). 'loading' while its chunk loads; null when the mattes do not hold that frame.
 * The returned canvas is reused by the next call (clone it to keep it), as MediaPipe's is.
 */
export function trackMaskFrame(
  track: MatteTrack,
  sourceSec: number,
  width: number,
  height: number,
  place: TilePlacer,
): PersonMaskFrame | 'loading' | null {
  const frame = matteFrameAt(track.meta, sourceSec);
  const { chunk, ...rect } = matteTile(track.meta, frame);
  const atlas = matteChunk(track, chunk);
  if (atlas === undefined) return 'loading';
  if (!atlas) return null;
  const scale = MATTE_EDGE / Math.max(1, width, height);
  const w = Math.max(2, Math.round(width * scale)), h = Math.max(2, Math.round(height * scale));
  work ??= document.createElement('canvas');
  if (work.width !== w || work.height !== h) { work.width = w; work.height = h; }
  const ctx = work.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.clearRect(0, 0, w, h);
  place(ctx, atlas, rect);
  const pixels = ctx.getImageData(0, 0, w, h).data;
  const conf = new Float32Array(w * h);
  for (let i = 0; i < conf.length; i++) conf[i] = pixels[i * 4]! / 255;
  const { rgba, subject } = matteFromConfidence(conf, w, h);
  matte ??= document.createElement('canvas');
  if (matte.width !== w || matte.height !== h) { matte.width = w; matte.height = h; }
  matte.getContext('2d')?.putImageData(new ImageData(rgba as Uint8ClampedArray<ArrayBuffer>, w, h), 0, 0);
  return { mask: matte, subject };
}

/**
 * The saved mattes of a video clip that reads the person matte: undefined while they are asked for or loading, null when
 * there are none (MediaPipe then segments every frame). A server render reads only mattes the clip carries (it cannot
 * ask; the Player and the browser export can). `tailFrames`: frames after the clip's end it shows (a transition out).
 */
export function usePersonMatteTrack(item: TimelineItem | null | undefined, fps: number, wanted: boolean, isRendering: boolean, tailFrames = 0): MatteTrack | null | undefined {
  const carried = item ? personMatteSrcOf(item) : undefined;
  const req = wanted && item && !carried && !isRendering ? personMatteRequestFor(item, fps, tailFrames) : null;
  const key = !wanted || item?.kind !== 'video' ? '' : carried ? `c|${carried}` : req ? `r|${req.src}|${req.fromSec}|${req.toSec}|${req.rate}` : '';
  const [state, setState] = useState<{ key: string; track: MatteTrack | null } | undefined>(undefined);
  useEffect(() => {
    if (!key) return;
    let alive = true;
    void (async () => {
      const src = carried ?? (req ? await requestPersonMatte(req) : null);
      const track = src ? await loadMatteTrack(src) : null;
      if (alive) setState({ key, track });
    })();
    return () => { alive = false; };
    // key names everything this loads
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  if (!key) return null;
  return state?.key === key ? state.track : undefined;
}

export interface PersonMattes {
  /** the saved mattes: undefined while asked for, null when there are none */
  track: MatteTrack | null | undefined;
  /** MediaPipe, loaded only without saved mattes or once a frame they do not hold comes up: undefined while loading */
  segmenter: PersonMaskProvider | null | undefined;
  /** true while a frame showing these source frames must wait (mattes asked for, a chunk or MediaPipe loading) */
  waiting: (sourceSecs: number[]) => boolean;
  /** the matte of the frame at `sourceSec` drawn into `picture` (placed by `place`): the saved one, else MediaPipe's
   *  segmentation of the picture, else the whole frame */
  frameAt: (sourceSec: number, picture: HTMLCanvasElement, width: number, height: number, place: TilePlacer) => PersonMaskFrame;
}

/** Everything a GL pass needs for a clip's person matte: its saved mattes, and MediaPipe as the fallback. */
export function usePersonMattes(item: TimelineItem | null | undefined, fps: number, wanted: boolean, trackWanted: boolean, isRendering: boolean, model: PersonModel, tailFrames = 0): PersonMattes {
  const track = usePersonMatteTrack(item, fps, wanted && trackWanted, isRendering, tailFrames);
  const [missed, setMissed] = useState(false);
  const needsSegmenter = wanted && (track === null || missed);
  const [segmenter, setSegmenter] = useState<PersonMaskProvider | null | undefined>(undefined);
  useEffect(() => {
    if (!needsSegmenter) return;
    let alive = true;
    setSegmenter(undefined);
    void loadPersonMask(model).then((provider) => { if (alive) setSegmenter(provider); });
    return () => { alive = false; };
  }, [needsSegmenter, model]);
  return useMemo(() => ({ track, segmenter, waiting: (sourceSecs: number[]) => {
    if (!wanted) return false;
    if (track === undefined || (needsSegmenter && segmenter === undefined)) return true;
    if (!track) return false;
    const probes = sourceSecs.map((sec) => matteReady(track, sec));
    if (probes.includes('loading')) return true;
    // a frame the mattes do not hold: MediaPipe draws it (loaded first)
    if (probes.includes(null) && !needsSegmenter) { setMissed(true); return true; }
    return false;
  }, frameAt: (sourceSec, picture, width, height, place) => {
    const saved = track ? trackMaskFrame(track, sourceSec, width, height, place) : null;
    if (saved && saved !== 'loading') return saved;
    return segmenter ? segmenter.frameFor(picture) : fullFrameMask();
  } }), [track, segmenter, wanted, needsSegmenter]);
}
