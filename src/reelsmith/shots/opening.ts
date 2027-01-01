// The first second of a shot plan. A reel opened on a face that had left the frame by half a second, and what was left was
// a shirt (goa-v7). The first picture is looked at as it starts, at half a second and just before one: when its face goes,
// the shot starts a little earlier or later in the clip, or the agent is told what else could open the reel.
import type { ShotPlan } from '../../../shared/reelsmith/shotPlan';
import type { PeopleFinder } from '../director/aimMarkers';
import { sidewaysShare } from '../assembler/uprightStretch';
import { sourceSec, tiedToThing, type Laid } from './layoutShots';

const LOOKS_SEC = [0, 0.5, 0.9];
/** With a line over it, the first second is looked at this often: a friend leaned into the camera between two looks, and the
 *  line crossed his forehead (Goa v4, 2027-01-01). */
const LINE_LOOKS_SEC = [0, 0.15, 0.3, 0.45, 0.6, 0.75, 0.9];
/** A face this tall (share of the picture) leaves no height for a line: with its hair and chin it fills the frame. */
const FACE_FILLS = 0.3;
/** Smaller than this (share of the picture's height) is somebody in the background. */
const FACE_LEAST = 0.06;
/** Where else in the clip the shot may start (s from where it is), nearest first. */
const SHIFTS = [-0.5, 0.5, -1, 1, -1.5];

export interface Opening { plan: ShotPlan; moved: boolean; note?: string }

export async function keepOpeningFace(plan: ShotPlan, laid: Laid, fps: number, find: PeopleFinder, refs: readonly string[] = []): Promise<Opening> {
  const s = laid.shots[0], clip = s?.clip;
  if (!s || s.black || !clip || clip.kind !== 'video' || !clip.width || !clip.height) return { plan, moved: false };
  // the seconds of the clip on screen at each look
  const lined = plan.words?.some((w) => w.beat < 1 && !w.behind) ?? false;
  const at = (lined ? LINE_LOOKS_SEC : LOOKS_SEC).map((t) => s.start + Math.round(t * fps)).filter((fr) => fr < s.end).map((fr) => sourceSec(s, fr, fps));
  const seen = new Map<number, number>();
  /** the tallest face at a second of the clip; 0 when there is none */
  const face = async (sec: number) => {
    const key = Math.round(sec * 100);
    if (!seen.has(key)) seen.set(key, Math.max(0, ...(await find({ src: clip.src, kind: 'video', sec, width: clip.width!, height: clip.height! }).catch(() => [])).map((p) => p.face?.h ?? 0)));
    return seen.get(key)!;
  };
  if (at.length < 2 || await face(at[0]!) < FACE_LEAST) return { plan, moved: false };
  const stays = async (secs: readonly number[]) => { for (const x of secs) if (await face(x) < FACE_LEAST) return false; return true; };
  const fills = async (secs: readonly number[]) => { if (lined) for (const x of secs) if (await face(x) >= FACE_FILLS) return true; return false; };
  // whether the face stays is settled by three looks: one between them may only have missed a turned head
  const main = (secs: readonly number[]) => (lined ? secs.filter((_, i) => i % 3 === 0) : secs);
  const here = await stays(main(at)), close = await fills(at);
  if (here && !close) return { plan, moved: false };
  const others = refs.filter((r) => r.split('@')[0] !== plan.shots[0]!.clip.split('@')[0]).slice(0, 3), instead = others.length ? `; ${others.join(', ')} could open it` : '';
  const from = at[0]!.toFixed(1);
  const filled = `The face in the first shot fills the frame within a second ("${clip.name}" at ${from} s), so the opening line has no height clear of it: open on a wider shot, where the faces stay small${instead}.`;
  if (here && tiedToThing(plan, 0)) return { plan, moved: false, note: filled };
  if (tiedToThing(plan, 0)) return { plan, moved: false, note: `The reel opens on a face that leaves within a second ("${clip.name}" at ${from} s), and a join, word or accent hangs on that second: find it in a second where the face stays${instead}.` };
  const last = clip.durationInFrames / fps, reach = Math.max(...at) - Math.min(...at), spans = clip.sourceAnalysis?.sideways;
  // a start where the face stays and leaves the line room; else, when it leaves now, one where it stays
  for (const roomy of lined ? [true, false] : [false]) for (const d of SHIFTS) {
    if (here && !roomy) break;
    const secs = at.map((x) => x + d);
    if (Math.min(...secs) < 0 || Math.max(...secs) + 0.2 > last || sidewaysShare(spans, Math.min(...secs), Math.min(...secs) + Math.max(0.1, reach)) > 0) continue;
    // all the looks here: in a fast pan the finder now and then sees a face in a blurred windscreen
    if (!await stays(secs) || (roomy && await fills(secs))) continue;
    const start = Math.max(0, s.inFrame / fps + d), id = plan.shots[0]!.clip.split('@')[0]!;
    return { plan: { ...plan, shots: plan.shots.map((x, i) => (i ? x : { ...x, clip: `${id}@${Math.round(start * 100) / 100}` })) }, moved: true, note: `The face in the first shot ${here ? 'filled the frame under the opening line' : 'left within a second'} at ${from} s of "${clip.name}", so it starts ${Math.abs(d)} s ${d < 0 ? 'earlier' : 'later'}, ${here ? 'where the line has room' : 'where it stays'}.${lined && !roomy ? ` ${filled}` : ''}` };
  }
  if (here) return { plan, moved: false, note: filled };
  return { plan, moved: false, note: `The reel opens on a face that leaves within a second ("${clip.name}" at ${from} s)${instead}.` };
}
