// RS-1314: the faces in the picture while somebody laughs, cheers or shouts. The clip's stored faces come from about 12
// looks a clip, spread over the seconds between them, so an opener was named by its sound and a face that was no longer
// there: 3 of the 4 openers of the Goa footage opened on a car roof, the driver's back and heads across a pool, and both
// app runs of 2026-12-23 spent a fix round on the first of them. These moments are looked at five times a second.
import type { SoundMoment, SoundTag } from './clipSounds';

/** One look: the second, the largest readable face (share of the frame's height, 0 for none), how many, Vision's quality. */
export interface FaceLook { t: number; h: number; n: number; q: number }

export const REACTIONS: ReadonlySet<SoundTag> = new Set<SoundTag>(['laughter', 'cheering', 'shouting']);
export const LOOK_HZ = 5;
/** A laugh is on the face before the classifier's window hears it, and stays a little after (s). */
export const BEFORE = 1;
export const AFTER = 0.7;
/** The strongest reactions of a clip that are looked at, and how much of each (s): a cheering club can be one long roar. */
const MOMENTS = 4;
const MOMENT_SEC = 5;

/** The stretches of a clip to look at: around its strongest reactions, overlapping ones joined. */
export function reactionSpans(sounds: readonly SoundMoment[] | undefined, seconds: number): Array<{ from: number; to: number }> {
  const spans = (sounds ?? []).filter((m) => REACTIONS.has(m.tag)).sort((a, b) => b.peak - a.peak || a.from - b.from).slice(0, MOMENTS)
    .map((m) => ({ from: Math.max(0, m.from - BEFORE), to: Math.min(seconds, m.to + AFTER, m.from + MOMENT_SEC) }))
    .filter((s) => s.to > s.from).sort((a, b) => a.from - b.from);
  const out: Array<{ from: number; to: number }> = [];
  for (const s of spans) { const last = out.at(-1); if (last && s.from <= last.to) last.to = Math.max(last.to, s.to); else out.push({ ...s }); }
  return out;
}
