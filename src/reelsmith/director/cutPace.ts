// RS-1310: a run of plain cuts with a rhythm of its own. `every: 2` gave every shot of a journey the same length (all
// five of run 1's, all eight of run 3's on 2026-12-22 lasted 0.95-0.97 s): a metronome, whatever was in the picture. An
// editor holds a wide view or a shot under a new line until it is read, and flicks past a close one. So neighbours that
// differ trade a beat (2+2 becomes 3+1; 4+4 becomes 6+2): the section keeps its length and its shots, every cut stays on
// a beat, and the cut after each pair is back where it was.
import type { PlanValue, Tone } from '../../../shared/reelsmith/directorPlan';
import type { AssemblyClip } from '../assembler/types';
import { focusForRange } from '../titleClear';
import { STILL_TONES } from './stillShots';

/** A shot this short still reads as a shot (one beat at 125 bpm is 0.48 s). */
const MIN_SEC = 0.45;
/** How much more there must be to read in one of a pair before it takes a beat from the other. */
const MIN_DIFF = 0.4;
/** A subject this tall in the frame is a close shot, this short a wide one. */
const CLOSE = 0.4, WIDE = 0.18;
const WIDE_TAGS: ReadonlySet<string> = new Set(['scenery', 'water', 'city', 'sunrise', 'forest', 'people']);
const CLOSE_TAGS: ReadonlySet<string> = new Set(['portrait', 'food', 'detail']);

/** How long a shot takes to read: 1 a wide view, 0 a close one, 0.5 between or unknown. */
export function toRead(clip: AssemblyClip, fps: number): number {
  // people in a wide place read by the place, so the tag speaks before the box found in the frame
  if (clip.shot && WIDE_TAGS.has(clip.shot.top)) return 1;
  if (clip.shot && CLOSE_TAGS.has(clip.shot.top)) return 0;
  const from = clip.pinnedStartFrame ?? clip.bestStartFrame ?? 0;
  const h = focusForRange(clip, from, from + fps)?.h;
  return h === undefined || h > 0.95 ? 0.5 : h >= CLOSE ? 0 : h <= WIDE ? 1 : 0.5;
}

/**
 * Beats of each shot of a plain cut section, or undefined to keep the even count: a steady pace was asked for
 * (`on` given), the tone is a still one, the section has fewer than three shots or repeats its clips, or its shots are alike.
 */
export function variedCuts(o: {
  beats: number; given?: Record<string, PlanValue>; every: PlanValue | undefined; clips: readonly AssemblyClip[]; fps: number; tone?: Tone;
  /** the section brings a line: its first shot is read with it */
  line: boolean;
  /** seconds from the section start to its beat b */
  sec: (b: number) => number;
}): number[] | undefined {
  const every = typeof o.every === 'number' ? o.every : 2;
  if (o.given?.on !== undefined || o.given?.every === 'onsets' || (o.tone && STILL_TONES.has(o.tone)) || !Number.isInteger(every) || every < 2) return undefined;
  const n = o.beats / every;
  if (!Number.isInteger(n) || n < 3 || n > o.clips.length) return undefined;
  const move = every >= 4 ? 2 : 1;
  if (o.sec(every - move) < MIN_SEC) return undefined;
  const need = o.clips.slice(0, n).map((c, k) => toRead(c, o.fps) + (k === 0 && o.line ? 0.5 : 0));
  const pairs = need.slice(1).map((b, k) => ({ k, diff: need[k]! - b })).filter((p) => Math.abs(p.diff) >= MIN_DIFF).sort((a, b) => Math.abs(b.diff) - Math.abs(a.diff) || a.k - b.k);
  const out = Array.from({ length: n }, () => every);
  // one pair in every four shots: a change of pace is heard against an even one
  let left = Math.max(1, Math.floor(n / 4));
  for (const { k, diff } of pairs) {
    if (!left) break;
    if (out[k] !== every || out[k + 1] !== every) continue;
    const d = Math.sign(diff) * move;
    out[k]! += d; out[k + 1]! -= d;
    left -= 1;
  }
  return left === Math.max(1, Math.floor(n / 4)) ? undefined : out;
}
