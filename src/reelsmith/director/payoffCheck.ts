// RS-1279: the treatment's payoff against the song's named sections (split from treatment.ts, which re-exports it).
import type { Treatment, TreatmentContext, TreatmentFinding } from './treatment';

/**
 * RS-1279: the part the reel builds to (its drop, else its peak, else its payoff) should start where the song's chorus
 * or drop comes in (payoffAtBeat, from the named sections), within a beat. Left to the drop check when the song's one
 * detected drop is the same moment.
 */
export function payoffOffSong(t: Pick<Treatment, 'parts'>, song: TreatmentContext['song']): TreatmentFinding | undefined {
  const at = song?.payoffAtBeat;
  if (at === undefined || at <= 0) return undefined;
  if (song?.dropAtBeat !== undefined && Math.abs(song.dropAtBeat - at) <= 1) return undefined;
  const total = t.parts.reduce((s, p) => s + p.beats, 0);
  if (at >= total) return undefined;
  const k = ['drop', 'peak', 'payoff'].map((r) => t.parts.findIndex((p, i) => i > 0 && p.role === r)).find((i) => i > 0);
  if (k === undefined) return undefined;
  const start = t.parts.slice(0, k).reduce((s, p) => s + p.beats, 0);
  if (Math.abs(start - at) <= 1) return undefined;
  const role = t.parts[k]!.role;
  return {
    issue: `the ${role} (part ${k}) starts on beat ${start}, but the song's ${song!.reelSections ? 'chorus or drop' : 'payoff'} comes in on beat ${at}${song!.reelSections ? ` (${song!.reelSections})` : ''}: the ${role} misses it`,
    fix: `make part ${k} start on beat ${at} by changing the beats of the parts before it (the build runs into it), or move the ${role} role to the part that starts there`,
  };
}
