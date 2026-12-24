// RS-1320: an object of a shot, named in words ("the round sign", "red car") and followed through it. The server finds it
// (Grounding DINO) and masks it on every frame (SAM 2.1); the masks are saved in the person mattes' own format, so every
// cut-out effect reads them, and the boxes drive the joins between shots (src/reelsmith/shots/joins.ts).

/** A share of the source picture: x, y (top left), w, h. */
export type ObjectBox = [number, number, number, number];

export interface ObjectTrack {
  /** the masks' index, as a clip's props.rsObjectMatteSrc */
  src: string;
  phrase: string;
  /** masks a source second; boxes[i] is the source at fromFrame + i, in frames of this rate */
  rate: number;
  fromFrame: number;
  boxes: Array<ObjectBox | null>;
  /** how sure the finder was of the words (0..1) */
  score: number;
  /** share of its box the object covers: about 1 for a screen, 0.78 for a round sign */
  fill: number;
}

export interface ObjectTrackRequest { src: string; phrase: string; fromSec: number; toSec: number; rate: number; box?: ObjectBox; atSec?: number }

/** The object's box at a source second: the nearest frame that shows it, within `reach` seconds. */
export function boxAt(track: ObjectTrack, sec: number, reach = 0.4): ObjectBox | null {
  const i = Math.round(sec * track.rate) - track.fromFrame;
  const max = Math.ceil(reach * track.rate);
  for (let d = 0; d <= max; d += 1) {
    const before = track.boxes[i - d], after = track.boxes[i + d];
    if (before) return before;
    if (after) return after;
  }
  return null;
}

/** The box averaged over a few frames each side, so a join that follows it does not tremble with the mask's edge. */
export function steadyBoxAt(track: ObjectTrack, sec: number, spread = 2): ObjectBox | null {
  const at = boxAt(track, sec);
  if (!at) return null;
  const near: ObjectBox[] = [];
  const i = Math.round(sec * track.rate) - track.fromFrame;
  for (let d = -spread; d <= spread; d += 1) { const b = track.boxes[i + d]; if (b) near.push(b); }
  if (near.length < 2) return at;
  return [0, 1, 2, 3].map((k) => near.reduce((n, b) => n + b[k]!, 0) / near.length) as ObjectBox;
}

export type ObjectModelStatus = { state: 'installed' | 'absent' | 'installing' | 'error'; note?: string };
