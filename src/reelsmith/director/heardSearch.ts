// RS-1285: "friends laughing", "jumping into the pool": a shot search phrase that names a sound is also answered by ear.
// The visual model sees people with open mouths; the clip's own sound says who is actually laughing. The moments come
// from the clip analysis (shared/reelsmith/clipSounds.ts), so this costs nothing at search time.
import { soundCueAt, soundTagsOf, soundWord, type SoundMoment } from '../../../shared/reelsmith/clipSounds';

export interface HeardShot { ref: string; heard: string; peak: number }

export interface HeardClip { n: number; features?: { sounds?: SoundMoment[] } | null }

/** The best moment of each clip whose sound matches the phrase, surest first, as ready "#n@seconds" refs. */
export function heardShots(query: string, clips: readonly HeardClip[], limit = 4): HeardShot[] {
  const tags = soundTagsOf(query);
  if (!tags.length) return [];
  // the sound the phrase names first ("cheering" before the shouts that come with it), then the surest
  const rank = (m: SoundMoment) => (m.tag === tags[0] ? 1 : 0) + m.peak;
  const best: Array<{ n: number; m: SoundMoment }> = [];
  for (const c of clips) {
    const sounds = c.features?.sounds;
    const m = (Array.isArray(sounds) ? sounds : []).filter((x) => tags.includes(x.tag)).sort((a, b) => rank(b) - rank(a))[0];
    if (m) best.push({ n: c.n, m });
  }
  return best.sort((a, b) => rank(b.m) - rank(a.m)).slice(0, limit).map(({ n, m }) => ({
    ref: `#${n}@${soundCueAt(m)}`,
    heard: `${soundWord(m.tag)} ${m.from}-${m.to}s`,
    peak: m.peak,
  }));
}

/** Whether any phrase names a sound (then a search can be answered by ear even without the visual model). */
export const anySoundQuery = (queries: readonly string[]) => queries.some((q) => soundTagsOf(q).length > 0);
