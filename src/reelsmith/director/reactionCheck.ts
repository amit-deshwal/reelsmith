// RS-1312: someone reacts. All three Goa runs of 2026-12-22 built to the pool and cut from it to beer mugs or strobes,
// though the same clip has the friends laughing and clapping twenty seconds later (0.92, the clearest laugh of the
// trip). A big moment lands on the faces that saw it; the sound analysis knows where they are.
import { soundCueAt, soundWord, type SoundMoment, type SoundTag } from '../../../shared/reelsmith/clipSounds';
import type { ShotLogClip } from './shotLog';

interface Part { role: string; beats: number; move: string; clips?: string[] }
const ACTION: ReadonlySet<string> = new Set(['velocity', 'rewind', 'speed-ramp']);
const REACTS: ReadonlySet<SoundTag> = new Set(['laughter', 'cheering', 'applause', 'shouting']);
/** Surer than a moment needs to be to go in the log: this one is recommended by name. */
const SURE = 0.6;

const parseRef = (r: string) => { const m = /^#(\d+)(?:@([\d.]+))?/.exec(r.trim()); return m ? { n: Number(m[1]), at: Number(m[2] ?? 0) } : undefined; };
const reactions = (c: ShotLogClip | undefined): SoundMoment[] => (Array.isArray(c?.features?.sounds) ? c.features.sounds : []).filter((m) => REACTS.has(m.tag));
const score = (c: ShotLogClip | undefined, tag: string) => (c?.tags?.scores as Record<string, number> | undefined)?.[tag] ?? 0;

/** A shot that opens on something heard within a second and a half (a shout, a laugh, a word): it can carry a hook alone. */
export function opensOnSound(ref: string | undefined, clips: readonly ShotLogClip[]): boolean {
  const r = ref ? parseRef(ref) : undefined;
  const c = r && clips.find((x) => x.n === r.n);
  return !!r && reactions(c).some((m) => m.tag !== 'applause' && m.to > r.at + 0.3 && m.from < r.at + 1.5);
}

/** The biggest action of the arc with nobody reacting in it or right after it, and the reaction the footage has. */
export function reactionFinding(parts: readonly Part[], clips: readonly ShotLogClip[], secOf: (beats: number) => number): { issue: string; fix: string } | undefined {
  const k = parts.findIndex((p, i) => i > 0 && i < parts.length - 1 && ACTION.has(p.move) && p.clips?.length);
  if (k < 0) return undefined;
  const reacting = (p: Part | undefined) => (p?.clips ?? []).some((r) => {
    const x = parseRef(r);
    const c = x && clips.find((q) => q.n === x.n);
    if (!x || !c) return false;
    const len = secOf(p!.beats) / Math.max(1, p!.clips!.length);
    return reactions(c).some((m) => Math.min(m.to, x.at + len) - Math.max(m.from, x.at) >= 0.3) || score(c, 'laughing') >= 0.18 || score(c, 'celebrating') >= 0.18;
  });
  if (reacting(parts[k]) || reacting(parts[k + 1])) return undefined;
  const act = parseRef(parts[k]!.clips![0]!)!;
  const time = (n: number) => clips.find((c) => c.n === n)?.features?.captureTimeMs;
  const cast = new Set(parts.flatMap((p) => p.clips ?? []).flatMap((r) => { const x = parseRef(r); return x ? [`${x.n}:${Math.round(x.at)}`] : []; }));
  const near = (n: number) => { const a = time(act.n), b = time(n); return n === act.n ? 0 : a && b ? Math.abs(a - b) / 3_600_000 : 48; };
  const best = clips.filter((c) => c.kind === 'video').flatMap((c) => reactions(c).filter((m) => m.peak >= SURE && soundCueAt(m) + 1 < c.seconds && !cast.has(`${c.n}:${Math.round(soundCueAt(m))}`)).map((m) => ({ c, m })))
    // the people who were there: the same clip, else filmed within three hours of it
    .filter((x) => near(x.c.n) <= 3).sort((a, b) => near(a.c.n) - near(b.c.n) || b.m.peak - a.m.peak)[0];
  if (!best) return undefined;
  const where = best.c.n === act.n ? 'the same clip' : 'filmed around then';
  return { issue: `nobody reacts to the big moment (part ${k}, ${parts[k]!.move} on ${parts[k]!.clips![0]})`, fix: `take 2-4 of its beats for the faces right after it: #${best.c.n}@${soundCueAt(best.m)} (${soundWord(best.m.tag)}, ${where}), a hold with naturalSound "under"` };
}
