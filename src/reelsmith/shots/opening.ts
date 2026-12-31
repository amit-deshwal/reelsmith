// The first second of a shot plan. A reel opened on a face that had left the frame by half a second, and what was left was
// a shirt (goa-v7). The first picture is looked at as it starts, at half a second and just before one: when its face goes,
// the shot starts a little earlier or later in the clip, or the agent is told what else could open the reel.
import type { ShotPlan } from '../../../shared/reelsmith/shotPlan';
import type { PeopleFinder } from '../director/aimMarkers';
import { sidewaysShare } from '../assembler/uprightStretch';
import { sourceSec, tiedToThing, type Laid } from './layoutShots';

const LOOKS_SEC = [0, 0.5, 0.9];
/** Smaller than this (share of the picture's height) is somebody in the background. */
const FACE_LEAST = 0.06;
/** Where else in the clip the shot may start (s from where it is), nearest first. */
const SHIFTS = [-0.5, 0.5, -1, 1, -1.5];

export interface Opening { plan: ShotPlan; moved: boolean; note?: string }

export async function keepOpeningFace(plan: ShotPlan, laid: Laid, fps: number, find: PeopleFinder, refs: readonly string[] = []): Promise<Opening> {
  const s = laid.shots[0], clip = s?.clip;
  if (!s || s.black || !clip || clip.kind !== 'video' || !clip.width || !clip.height) return { plan, moved: false };
  // the seconds of the clip on screen at each look
  const at = LOOKS_SEC.map((t) => s.start + Math.round(t * fps)).filter((fr) => fr < s.end).map((fr) => sourceSec(s, fr, fps));
  const face = async (sec: number) => (await find({ src: clip.src, kind: 'video', sec, width: clip.width!, height: clip.height! }).catch(() => [])).some((p) => (p.face?.h ?? 0) >= FACE_LEAST);
  if (at.length < 2 || !await face(at[0]!)) return { plan, moved: false };
  const stays = async (secs: readonly number[]) => { for (const x of secs) if (!await face(x)) return false; return true; };
  if (await stays(at.slice(1))) return { plan, moved: false };
  const others = refs.filter((r) => r.split('@')[0] !== plan.shots[0]!.clip.split('@')[0]).slice(0, 3), instead = others.length ? `; ${others.join(', ')} could open it` : '';
  const from = at[0]!.toFixed(1);
  if (tiedToThing(plan, 0)) return { plan, moved: false, note: `The reel opens on a face that leaves within a second ("${clip.name}" at ${from} s), and a join, word or accent hangs on that second: find it in a second where the face stays${instead}.` };
  const last = clip.durationInFrames / fps, reach = Math.max(...at) - Math.min(...at), spans = clip.sourceAnalysis?.sideways;
  for (const d of SHIFTS) {
    const secs = at.map((x) => x + d);
    if (Math.min(...secs) < 0 || Math.max(...secs) + 0.2 > last || sidewaysShare(spans, Math.min(...secs), Math.min(...secs) + Math.max(0.1, reach)) > 0) continue;
    if (!await stays(secs)) continue;
    const start = Math.max(0, s.inFrame / fps + d), id = plan.shots[0]!.clip.split('@')[0]!;
    return { plan: { ...plan, shots: plan.shots.map((x, i) => (i ? x : { ...x, clip: `${id}@${Math.round(start * 100) / 100}` })) }, moved: true, note: `The face in the first shot left within a second at ${from} s of "${clip.name}", so it starts ${Math.abs(d)} s ${d < 0 ? 'earlier' : 'later'}, where it stays.` };
  }
  return { plan, moved: false, note: `The reel opens on a face that leaves within a second ("${clip.name}" at ${from} s)${instead}.` };
}
