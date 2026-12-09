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
const TIMEOUT_MS = 15_000;

let detectors: Promise<{ people: ObjectDetector; faces: FaceDetector } | null> | null = null;

function load() {
  detectors ??= (async () => {
    const { FaceDetector, FilesetResolver, ObjectDetector } = await import('@mediapipe/tasks-vision');
    const files = await FilesetResolver.forVisionTasks(WASM_PATH);
    const [people, faces] = await Promise.all([
      ObjectDetector.createFromOptions(files, { baseOptions: { modelAssetPath: PERSON_MODEL, delegate: 'CPU' }, runningMode: 'IMAGE', scoreThreshold: MIN_SCORE, categoryAllowlist: ['person'], maxResults: 10 }),
      FaceDetector.createFromOptions(files, { baseOptions: { modelAssetPath: FACE_MODEL, delegate: 'CPU' }, runningMode: 'IMAGE', minDetectionConfidence: 0.5 }),
    ]);
    return { people, faces };
  })().catch(() => { detectors = null; return null; });
  return detectors;
}

async function frameOf(shot: AimShot, signal: AbortSignal, edge = EDGE): Promise<HTMLCanvasElement> {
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
  const ready = await load();
  if (!ready) return [];
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  return peopleIn(ready, await frameOf(shot, signal, FACE_EDGE));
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

async function peopleIn(ready: { people: ObjectDetector; faces: FaceDetector }, big: HTMLCanvasElement): Promise<FoundPerson[]> {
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
let handDetector: Promise<import('@mediapipe/tasks-vision').HandLandmarker | null> | null = null;

function loadHands() {
  handDetector ??= (async () => {
    const { FilesetResolver, HandLandmarker } = await import('@mediapipe/tasks-vision');
    const files = await FilesetResolver.forVisionTasks(WASM_PATH);
    return HandLandmarker.createFromOptions(files, { baseOptions: { modelAssetPath: HAND_MODEL, delegate: 'CPU' }, runningMode: 'IMAGE', numHands: 6, minHandDetectionConfidence: 0.4 });
  })().catch(() => { handDetector = null; return null; });
  return handDetector;
}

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
  const [ready, hands] = await Promise.all([load(), loadHands()]);
  const canvas = await frameOf(shot, AbortSignal.timeout(TIMEOUT_MS));
  const pixels = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
  const people = ready ? await peopleIn(ready, canvas) : [];
  const found = hands ? handBoxes(hands.detect(canvas).landmarks) : [];
  return { people, hands: found, pixels: { width: pixels.width, height: pixels.height, data: pixels.data } };
}
