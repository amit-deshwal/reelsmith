// Every person in one picture: MediaPipe's object detector (EfficientDet-Lite0, "person" only) for a box per body,
// which still finds someone whose face is covered or who stands behind another, and the face detector to put the
// head on the face when it shows. Browser only; lazy, and anything failing returns no people (the marker keeps the
// face the build found). WASM and models are self-hosted under /mediapipe (scripts/sync-mediapipe.mjs).
import type { FaceDetector, ObjectDetector } from '@mediapipe/tasks-vision';
import type { AimShot } from './director/graphics';
import type { FoundPerson } from './director/aimMarkers';

const WASM_PATH = '/mediapipe/wasm';
const PERSON_MODEL = '/mediapipe/efficientdet_lite0.tflite';
const FACE_MODEL = '/mediapipe/blaze_face_short_range.tflite';
/** Long edge of the picture handed to the detectors; small people at the back need more than the models' 320 px. */
const EDGE = 640;
/**
 * The short-range face model (BlazeFace, made for faces near the camera) finds no face in a group photo at the caves:
 * eight people, 0 faces at 640 px (Ghoradeshwar, 2026-12-09). Run on a 4x4 grid of overlapping crops of the picture at
 * up to 1280 px, where each face is four times bigger to the model, it found seven, about 100 ms a picture.
 */
const FACE_EDGE = 1280;
const TILES = 4;
const MIN_SCORE = 0.3;
/** A video that shows no picture in this long is given up (looks of a shot plan hung 15 s each, and then found nobody:
 *  162 s of a 299 s build, 2027-01-01). ffmpeg reads the frame well before that, see frameOf. */
const VIDEO_MS = 3_000;
const TIMEOUT_MS = 15_000;

/**
 * The detectors read a picture through a WebGL context even on the CPU. Chrome keeps about 16 a page and drops the oldest
 * without an error, and a finished reel's preview opens many: every picture then showed nobody, or the same thirteen
 * people. Each detector gets a canvas of our own, so a dropped one is noticed and made again.
 */
export interface Guarded<T> { lost: () => boolean; tasks: T }
const ownCanvas = () => { const canvas = new OffscreenCanvas(1, 1); return { canvas, lost: () => !!(canvas.getContext('webgl2') as WebGL2RenderingContext | null)?.isContextLost() }; };

/** `work` on the loaded detectors; when their context was dropped (before it or during it) they are made again, once. */
export async function onLiveDetectors<T, R>(load: () => Promise<Guarded<T> | null>, drop: () => void, work: (tasks: T) => R): Promise<R | null> {
  for (let i = 0; i < 2; i += 1) {
    const ready = await load();
    if (!ready) return null;
    if (!ready.lost()) {
      const found = work(ready.tasks);
      if (!ready.lost()) return found;
    }
    drop();
  }
  throw new Error('the page keeps dropping the detectors');
}

type Detectors = { people: ObjectDetector; faces: FaceDetector };
let detectors: Promise<Guarded<Detectors> | null> | null = null;

function load() {
  detectors ??= (async () => {
    const { FaceDetector, FilesetResolver, ObjectDetector } = await import('@mediapipe/tasks-vision');
    const files = await FilesetResolver.forVisionTasks(WASM_PATH);
    const a = ownCanvas(), b = ownCanvas();
    const [people, faces] = await Promise.all([
      ObjectDetector.createFromOptions(files, { baseOptions: { modelAssetPath: PERSON_MODEL, delegate: 'CPU' }, runningMode: 'IMAGE', scoreThreshold: MIN_SCORE, categoryAllowlist: ['person'], maxResults: 10, canvas: a.canvas }),
      FaceDetector.createFromOptions(files, { baseOptions: { modelAssetPath: FACE_MODEL, delegate: 'CPU' }, runningMode: 'IMAGE', minDetectionConfidence: 0.5, canvas: b.canvas }),
    ]);
    return { tasks: { people, faces }, lost: () => a.lost() || b.lost() };
  })().catch(() => { detectors = null; return null; });
  return detectors;
}
const dropDetectors = () => { const old = detectors; detectors = null; void old?.then((d) => { try { d?.tasks.people.close(); d?.tasks.faces.close(); } catch { /* its context is gone */ } }); };

/** How long the page's own video has the field to itself (it takes 20-150 ms), and how long a slow one is remembered. */
const HEAD_START_MS = 500, STALL_MEMORY_MS = 60_000;
let stalledAt = -Infinity;

/** `first`, or `second` when first fails or has not answered after `headStartMs`: whichever is ready sooner. */
export async function firstReady<T>(first: () => Promise<T>, second: () => Promise<T>, headStartMs: number): Promise<{ by: 'first' | 'second'; value: T }> {
  const a = first().then((value) => ({ by: 'first' as const, value }));
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<'late'>((resolve) => { timer = setTimeout(() => resolve('late'), headStartMs); });
  const early = await Promise.race([a, late]).catch(() => 'late' as const).finally(() => clearTimeout(timer));
  if (early !== 'late') return early;
  return Promise.any([a, second().then((value) => ({ by: 'second' as const, value }))]);
}

async function frameOf(shot: AimShot, edge = EDGE): Promise<HTMLCanvasElement> {
  if (shot.kind === 'image') return drawnFrame(shot, AbortSignal.timeout(TIMEOUT_MS), edge);
  const stop = new AbortController();
  const signal = AbortSignal.any([stop.signal, AbortSignal.timeout(VIDEO_MS)]);
  const won = await firstReady(() => drawnFrame(shot, signal, edge), () => serverFrame(shot, edge), performance.now() - stalledAt < STALL_MEMORY_MS ? 0 : HEAD_START_MS);
  stop.abort();
  if (won.by === 'second') stalledAt = performance.now();
  return won.value;
}

/** The frame as ffmpeg reads it. */
async function serverFrame(shot: AimShot, edge: number): Promise<HTMLCanvasElement> {
  const response = await fetch('/api/reelsmith/frame-jpeg', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ src: shot.src, atSec: shot.sec }), signal: AbortSignal.timeout(TIMEOUT_MS) });
  const read = await response.json() as { base64?: string };
  if (!read.base64) throw new Error('no frame');
  return drawnFrame({ ...shot, kind: 'image', src: `data:image/jpeg;base64,${read.base64}` }, AbortSignal.timeout(TIMEOUT_MS), edge);
}

async function drawnFrame(shot: AimShot, signal: AbortSignal, edge: number): Promise<HTMLCanvasElement> {
  const scale = Math.min(1, edge / Math.max(shot.width, shot.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(2, Math.round(shot.width * scale));
  canvas.height = Math.max(2, Math.round(shot.height * scale));
  const ctx = canvas.getContext('2d')!;
  if (shot.kind === 'image') {
    const response = await fetch(shot.src, { signal });
    const bitmap = await createImageBitmap(await response.blob());
    try { ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height); } finally { bitmap.close(); }
    return canvas;
  }
  const video = document.createElement('video');
  video.muted = true;
  video.preload = 'auto';
  video.src = shot.src;
  try {
    const once = (event: string) => new Promise<void>((resolve, reject) => {
      video.addEventListener(event, () => resolve(), { once: true });
      video.addEventListener('error', () => reject(new Error('video failed')), { once: true });
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    });
    await once('loadeddata');
    video.currentTime = Math.max(0, Math.min(shot.sec, (video.duration || shot.sec) - 0.05));
    await once('seeked');
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    return canvas;
  } finally {
    video.removeAttribute('src');
    video.load();
  }
}

/** The people in the shot's picture, biggest box first, as fractions of the picture. */
export async function findPeople(shot: AimShot): Promise<FoundPerson[]> {
  if (typeof document === 'undefined') return [];
  if (!await load()) return [];
  const frame = await frameOf(shot, FACE_EDGE);
  return await onLiveDetectors(load, dropDetectors, (ready) => peopleIn(ready, frame)) ?? [];
}

type Box = { x: number; y: number; w: number; h: number };

/** Faces in the whole picture and in a TILES x TILES grid of overlapping crops, duplicates merged (best score kept). */
export function facesInTiles(canvas: HTMLCanvasElement, detect: (c: HTMLCanvasElement) => Array<Box & { score: number }>): Box[] {
  const all = detect(canvas);
  const tw = 1.6 / (TILES + 0.6);
  for (let i = 0; i < TILES; i++) for (let j = 0; j < TILES; j++) {
    const x0 = (i * (1 - tw)) / (TILES - 1), y0 = (j * (1 - tw)) / (TILES - 1);
    const tile = document.createElement('canvas');
    tile.width = Math.max(2, Math.round(canvas.width * tw));
    tile.height = Math.max(2, Math.round(canvas.height * tw));
    tile.getContext('2d')!.drawImage(canvas, x0 * canvas.width, y0 * canvas.height, tw * canvas.width, tw * canvas.height, 0, 0, tile.width, tile.height);
    for (const f of detect(tile)) all.push({ x: x0 + f.x * tw, y: y0 + f.y * tw, w: f.w * tw, h: f.h * tw, score: f.score });
  }
  return mergeFaces(all);
}

/** One box per face: a box whose centre lies in a better-scored kept box is the same face. */
export function mergeFaces(faces: ReadonlyArray<Box & { score: number }>): Box[] {
  const kept: Array<Box & { score: number }> = [];
  for (const f of [...faces].sort((a, b) => b.score - a.score)) {
    const cx = f.x + f.w / 2, cy = f.y + f.h / 2;
    if (kept.some((k) => cx >= k.x && cx <= k.x + k.w && cy >= k.y && cy <= k.y + k.h)) continue;
    kept.push(f);
  }
  return kept.map(({ x, y, w, h }) => ({ x, y, w, h }));
}

function peopleIn(ready: Detectors, big: HTMLCanvasElement): FoundPerson[] {
  const faces = facesInTiles(big, (c) => ready.faces.detect(c).detections.flatMap((d) => (d.boundingBox
    ? [{ x: d.boundingBox.originX / c.width, y: d.boundingBox.originY / c.height, w: d.boundingBox.width / c.width, h: d.boundingBox.height / c.height, score: d.categories[0]?.score ?? 0 }] : [])));
  // the person detector reads the picture at EDGE
  const k = Math.min(1, EDGE / Math.max(big.width, big.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(2, Math.round(big.width * k));
  canvas.height = Math.max(2, Math.round(big.height * k));
  canvas.getContext('2d')!.drawImage(big, 0, 0, canvas.width, canvas.height);
  const W = canvas.width, H = canvas.height;
  const people = ready.people.detect(canvas).detections.flatMap((d) => {
    const b = d.boundingBox;
    return b ? [{ x: b.originX / W, y: b.originY / H, w: b.width / W, h: b.height / H, score: d.categories[0]?.score ?? 0 }] : [];
  }).sort((a, b) => b.w * b.h - a.w * a.h);
  // each face goes to the smallest box whose top half holds its centre (the face of the person at the back, not the one in front)
  const used = new Set<number>();
  const out: FoundPerson[] = people.map((p) => ({ ...p }));
  for (const [i, p] of [...out.entries()].reverse()) {
    const k = faces.findIndex((f, j) => !used.has(j) && f.x + f.w / 2 >= p.x && f.x + f.w / 2 <= p.x + p.w && f.y + f.h / 2 >= p.y && f.y + f.h / 2 <= p.y + p.h * 0.6);
    if (k >= 0) { used.add(k); out[i] = { ...p, face: faces[k]! }; }
  }
  // a face with no body box (cropped out of frame, a close selfie) is a person too
  for (const [j, f] of faces.entries()) if (!used.has(j)) out.push({ x: f.x - f.w * 0.5, y: f.y, w: f.w * 2, h: Math.min(1 - f.y, f.h * 4), score: 0.5, face: f });
  return out.sort((a, b) => b.w * b.h - a.w * a.h);
}

// ---- RS-1288: hands, for keeping captions off them (captionPlace.ts) ----

const HAND_MODEL = '/mediapipe/hand_landmarker.task';
let handDetector: Promise<Guarded<import('@mediapipe/tasks-vision').HandLandmarker> | null> | null = null;

function loadHands() {
  handDetector ??= (async () => {
    const { FilesetResolver, HandLandmarker } = await import('@mediapipe/tasks-vision');
    const files = await FilesetResolver.forVisionTasks(WASM_PATH);
    const own = ownCanvas();
    const tasks = await HandLandmarker.createFromOptions(files, { baseOptions: { modelAssetPath: HAND_MODEL, delegate: 'CPU' }, runningMode: 'IMAGE', numHands: 6, minHandDetectionConfidence: 0.4, canvas: own.canvas });
    return { tasks, lost: own.lost };
  })().catch(() => { handDetector = null; return null; });
  return handDetector;
}
const dropHands = () => { const old = handDetector; handDetector = null; void old?.then((d) => { try { d?.tasks.close(); } catch { /* its context is gone */ } }); };

/** Each hand's box (its 21 points, grown by a fifth), as fractions of the picture. */
export function handBoxes(hands: ReadonlyArray<ReadonlyArray<{ x: number; y: number }>>): Array<{ x: number; y: number; w: number; h: number }> {
  return hands.filter((pts) => pts.length).map((pts) => {
    const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    const gx = (x1 - x0) * 0.1, gy = (y1 - y0) * 0.1;
    return { x: Math.max(0, x0 - gx), y: Math.max(0, y0 - gy), w: Math.min(1, x1 + gx) - Math.max(0, x0 - gx), h: Math.min(1, y1 + gy) - Math.max(0, y0 - gy) };
  });
}

/** One look at a shot for the captions: the people, their hands and the pixels (one decoded frame for all three). */
export async function lookAtShot(shot: AimShot): Promise<{ people: FoundPerson[]; hands: Array<{ x: number; y: number; w: number; h: number }>; pixels: { width: number; height: number; data: Uint8ClampedArray } } | null> {
  if (typeof document === 'undefined') return null;
  await Promise.all([load(), loadHands()]);
  const canvas = await frameOf(shot);
  const pixels = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
  const people = await onLiveDetectors(load, dropDetectors, (ready) => peopleIn(ready, canvas)) ?? [];
  const found = await onLiveDetectors(loadHands, dropHands, (hands) => handBoxes(hands.detect(canvas).landmarks)) ?? [];
  return { people, hands: found, pixels: { width: pixels.width, height: pixels.height, data: pixels.data } };
}
