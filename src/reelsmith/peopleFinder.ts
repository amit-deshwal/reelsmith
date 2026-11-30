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

async function frameOf(shot: AimShot, signal: AbortSignal): Promise<HTMLCanvasElement> {
  const scale = Math.min(1, EDGE / Math.max(shot.width, shot.height));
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
  return peopleIn(ready, await frameOf(shot, signal));
}

async function peopleIn(ready: { people: ObjectDetector; faces: FaceDetector }, canvas: HTMLCanvasElement): Promise<FoundPerson[]> {
  const W = canvas.width, H = canvas.height;
  const faces = ready.faces.detect(canvas).detections.flatMap((d) => (d.boundingBox ? [{ x: d.boundingBox.originX / W, y: d.boundingBox.originY / H, w: d.boundingBox.width / W, h: d.boundingBox.height / H }] : []));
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
