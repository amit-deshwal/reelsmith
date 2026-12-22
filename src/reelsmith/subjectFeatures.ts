import { normalizeSha256Hash } from '../../shared/content-hash';
import { sourceRevisionOf } from '../editor/mediaSourceRevision';
import type { MediaAsset } from '../editor/types';
import type { VisualGeometryAsset } from '../geometry/visual-geometry';
import type { GeomRect } from '../geometry/geometry-math';
import type { ClipFeatures } from './assembler/scoring';
import type { FocusRect } from './cropFocus';
import { groupFocusRect } from './groupFocus';

function area(rect: GeomRect | null): number {
  if (!rect || ![rect.x, rect.y, rect.w, rect.h].every(Number.isFinite)) return 0;
  return Math.max(0, Math.min(1, rect.x + rect.w) - Math.max(0, rect.x))
    * Math.max(0, Math.min(1, rect.y + rect.h) - Math.max(0, rect.y));
}

/** Weight local face/person measurements by overlap with each scoring window. */
export function mergeSubjectFeatures(features: ClipFeatures, geometry: VisualGeometryAsset | null, fps: number): ClipFeatures {
  if (!geometry || geometry.assetId !== features.assetId || !(fps > 0)) return features;
  return { ...features, windows: features.windows.map((window) => {
    const start = window.startFrame / fps; const end = window.endFrame / fps;
    let face = 0; let subject = 0;
    let faceFocus: { rect: FocusRect; overlap: number } | null = null;
    let subjectFocus: { rect: FocusRect; overlap: number } | null = null;
    for (const segment of geometry.segments) {
      const overlap = Math.max(0, Math.min(end, segment.endSec) - Math.max(start, segment.startSec));
      face += overlap * area(segment.zone.face);
      subject += overlap * area(segment.zone.subject);
      if (overlap > 0 && segment.zone.face && (!faceFocus || overlap > faceFocus.overlap)) faceFocus = { rect: segment.zone.face, overlap };
      if (overlap > 0 && segment.zone.subject && (!subjectFocus || overlap > subjectFocus.overlap)) subjectFocus = { rect: segment.zone.subject, overlap };
    }
    const length = end - start;
    return { ...window, face: length > 0 ? Math.min(1, face / length) : 0,
      subject: Math.max(window.subject, length > 0 ? Math.min(1, subject / length) : 0),
      focusRect: faceFocus?.rect ?? subjectFocus?.rect };
  }) };
}

/** Reuse bundled MediaPipe models; failures/timeouts leave the model-free scores usable. */
/**
 * Time for one asset's faces and people. 4 s always ran out on 4K phone clips (12 seeks of a 2160x3840 video and the
 * model take ~11 s), so every face-aware feature silently fell back to the frame's middle. The director warms this while
 * the agent plans (analyzeSubjects caches successes), so the build rarely waits for it.
 */
export const SUBJECT_TIMEOUT_MS = 25_000;
/** How long a failed reading of one asset stands before it is tried again. */
const SUBJECT_RETRY_MS = 10 * 60_000;

/** The id a clip's faces and people are kept under: the file's content hash, or the asset's own id when that is not known. */
export function geometryId(asset: Pick<MediaAsset, 'id' | 'sourceContentHash'>): string {
  const content = normalizeSha256Hash(asset.sourceContentHash);
  return content ? `content-${content}` : asset.id;
}

async function computeSubjects(asset: MediaAsset): Promise<VisualGeometryAsset | null> {
  if (typeof document === 'undefined' || !asset.src.startsWith('/media/uploads/')) return null;
  const signal = AbortSignal.timeout(SUBJECT_TIMEOUT_MS);
  try {
    if (asset.kind === 'video') {
      const { analyzeAssetGeometry } = await import('../geometry/visual-geometry');
      // its reading is kept by asset id and content; with the id taken from the content too, a new project of the same clip
      // finds it (the 25 Goa clips took 75 s of stage 1 again in each new project)
      const geometry = (await analyzeAssetGeometry({ ...asset, id: geometryId(asset) }, signal, { maxSamples: 12 })).geometry;
      return geometry && { ...geometry, assetId: asset.id };
    }
    if (asset.kind !== 'image') return null;
    const { getMediaPipeRuntime, inferFrameFromPixels, INFERENCE_EDGE } = await import('../geometry/mediapipe');
    const { GEOM_GRID_W, GEOM_GRID_H } = await import('../geometry/geometry-math');
    const runtime = await getMediaPipeRuntime(signal);
    if (!runtime) return null;
    const response = await fetch(asset.src, { signal });
    if (!response.ok) return null;
    const bitmap = await createImageBitmap(await response.blob());
    try {
      signal.throwIfAborted();
      const scale = Math.min(1, INFERENCE_EDGE / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      const context = canvas.getContext('2d', { willReadFrequently: true });
      if (!context) return null;
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const image = context.getImageData(0, 0, canvas.width, canvas.height);
      const frame = inferFrameFromPixels(runtime, image);
      // keep a whole group in frame, not just the biggest face
      const focus = groupFocusRect(frame.face, frame.occ, GEOM_GRID_W, GEOM_GRID_H);
      // A still has the same detected face at every source time.
      return { assetId: asset.id, sourceRevision: '', algorithmVersion: 'reels-still-v1', durationSec: 1,
        segments: [{ startSec: 0, endSec: Number.MAX_SAFE_INTEGER, person: 'none', zone: { rects: [], face: focus, subject: null } }] };
    } finally { bitmap.close(); }
  } catch { return null; }
}

const subjectCache = new Map<string, Promise<VisualGeometryAsset | null>>();
/** When an asset's reading last failed: it stands for SUBJECT_RETRY_MS, then the next call reads it again. */
const subjectFailedAt = new Map<string, number>();
export function analyzeSubjects(asset: MediaAsset): Promise<VisualGeometryAsset | null> {
  const key = `${asset.id}:${sourceRevisionOf(asset)}`;
  const failedAt = subjectFailedAt.get(key);
  if (failedAt !== undefined && Date.now() - failedAt > SUBJECT_RETRY_MS) { subjectFailedAt.delete(key); subjectCache.delete(key); }
  const cached = subjectCache.get(key);
  if (cached) return cached;
  // RS-1270: a clip whose faces could not be found (it timed out, or cannot be decoded here) is not tried again for a
  // while: stage 1's repeated calls and the build each paid its 25 s again, three clips at a time
  const work = computeSubjects(asset).then((geometry) => {
    if (!geometry && subjectCache.get(key) === work) subjectFailedAt.set(key, Date.now());
    return geometry;
  });
  if (subjectCache.size >= 300) subjectCache.delete(subjectCache.keys().next().value!);
  subjectCache.set(key, work);
  return work;
}
