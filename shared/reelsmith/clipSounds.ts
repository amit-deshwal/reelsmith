// RS-1285: what is heard in a clip's own sound (laughter, cheering, a splash, a shout), read locally by Apple's built-in
// sound classifier (SoundAnalysis, 303 labels, no download; server/reelsmith/clipSounds.ts). The classifier scores
// every 1 s window (0.5 s apart) per label; this file groups its labels into the few that matter in a reel and turns
// runs of windows into moments. Shared so the server, the shot log, the shot search and the review read the same way.

export type SoundTag = 'laughter' | 'cheering' | 'applause' | 'shouting' | 'splash' | 'waves' | 'wind' | 'fireworks' | 'music' | 'talking';

/** A stretch of a clip where a sound is heard, in source seconds; `peak` is the classifier's best score in it (0..1). */
export interface SoundMoment { tag: SoundTag; from: number; to: number; peak: number }

/** One classifier window: its start (source seconds) and the scores of the labels it heard. */
export interface SoundWindow { t: number; c: Record<string, number> }

/** The classifier's labels behind each tag (Apple's `SNClassifierIdentifier.version1` names). */
export const SOUND_LABELS: Record<SoundTag, readonly string[]> = {
  laughter: ['laughter', 'giggling', 'snicker', 'belly_laugh', 'chuckle_chortle', 'baby_laughter'],
  cheering: ['cheering'], // and a shouting crowd (crowdRoar)
  applause: ['applause', 'clapping'],
  shouting: ['shout', 'yell', 'screaming', 'battle_cry', 'children_shouting'],
  splash: ['liquid_splashing', 'liquid_sloshing', 'water'],
  waves: ['ocean', 'sea_waves', 'waterfall', 'stream_burbling'],
  wind: ['wind', 'wind_noise_microphone', 'wind_rustling_leaves'],
  fireworks: ['fireworks', 'firecracker'],
  music: ['music'],
  // RS-1293: someone talking (scored only where it outscores singing: see talkingScore)
  talking: ['speech'],
};

export const ALL_SOUND_LABELS = [...new Set([...Object.values(SOUND_LABELS).flat(), 'crowd', 'singing'])];

/**
 * A run of windows scoring at least `on` is one moment, kept when its best window reaches `keep`. Set on the 20 Goa clips
 * (2026-11-30): the pool clip's laughs read 0.52-0.92 and its splashes 0.56-0.74 (the classifier's plain "water" carries
 * them) with the picture showing both, while a parked car read "water" 0.47, so a splash needs 0.5; stray laughter in talk
 * and car music stays under 0.35; wind on the beach clip reads 0.41 and nothing else there passes 0.3.
 * Music is a bed, not a moment: it needs 0.5 to count, so a passing tune in the background is not "music".
 */
const ON = 0.3;
const KEEP: Record<SoundTag, number> = { laughter: 0.45, cheering: 0.45, applause: 0.45, shouting: 0.5, splash: 0.5, waves: 0.45, wind: 0.4, fireworks: 0.5, music: 0.5, talking: 0.5 };
/** Each window is this long (the helper's request). */
export const SOUND_WINDOW_SEC = 1;

const r2 = (x: number) => Math.round(x * 100) / 100;

/**
 * A crowd that shouts is cheering: the club's roar on a drop reads `crowd` 0.5-0.76 with `battle_cry`/`shout` 0.6-0.9 and
 * `cheering` itself only 0.2-0.4. A crowd alone (people talking in a room) is not.
 */
const crowdRoar = (w: SoundWindow) => Math.min(w.c.crowd ?? 0, Math.max(w.c.shout ?? 0, w.c.battle_cry ?? 0, w.c.yell ?? 0));

/**
 * RS-1293: talking, for the voice split. The clip analysis' own speech finder (syllable-rate loudness) hears nothing under a
 * car stereo or a café's music; the classifier's `speech` does (Goa clips 2026-12-01: talking over the car's music reads
 * 0.55-0.71, a clean talking clip 0.9+). Friends singing along read as speech too (0.5-0.85, with `singing` as high), so
 * a window counts only where speech outscores singing. A club's crowd can still read 0.5-0.67.
 */
const talkingScore = (w: SoundWindow) => ((w.c.speech ?? 0) > (w.c.singing ?? 0) ? (w.c.speech ?? 0) : 0);

/** The moments heard in a clip's windows (in time order), for every tag. */
export function soundMoments(windows: readonly SoundWindow[]): SoundMoment[] {
  const out: SoundMoment[] = [];
  for (const tag of Object.keys(SOUND_LABELS) as SoundTag[]) {
    const labels = SOUND_LABELS[tag];
    const on = tag === 'music' ? KEEP.music : tag === 'talking' ? 0.4 : ON;
    let run: SoundMoment | null = null;
    const close = () => { if (run && run.peak >= KEEP[tag]) out.push({ ...run, peak: r2(run.peak) }); run = null; };
    for (const w of [...windows].sort((a, b) => a.t - b.t)) {
      const score = tag === 'talking' ? talkingScore(w) : Math.max(0, ...labels.map((l) => w.c[l] ?? 0), tag === 'cheering' ? crowdRoar(w) : 0);
      if (score < on) { if (run && w.t >= run.to) close(); continue; }
      const to = r2(w.t + SOUND_WINDOW_SEC);
      if (run && w.t <= run.to) { run.to = Math.max(run.to, to); run.peak = Math.max(run.peak, score); } else { close(); run = { tag, from: r2(w.t), to, peak: score }; }
    }
    close();
  }
  return out.sort((a, b) => a.from - b.from || a.tag.localeCompare(b.tag));
}

/** Sounds worth hearing in a reel: what people do, and what the water does. */
export const LIVELY: ReadonlySet<SoundTag> = new Set(['laughter', 'cheering', 'applause', 'shouting', 'splash', 'fireworks']);

const WORD: Record<SoundTag, string> = { laughter: 'laughter', cheering: 'cheering', applause: 'applause', shouting: 'a shout', splash: 'splashing', waves: 'waves', wind: 'wind', fireworks: 'fireworks', music: 'music', talking: 'talking' };
export const soundWord = (tag: SoundTag) => WORD[tag];

/** Seconds of [from, to) covered by moments of `tag`. */
export function soundCover(moments: readonly SoundMoment[] | undefined, tag: SoundTag, from: number, to: number): number {
  let s = 0;
  for (const m of moments ?? []) if (m.tag === tag) s += Math.max(0, Math.min(to, m.to) - Math.max(from, m.from));
  return s;
}

/**
 * The shot log's words for a clip's sound: the lively moments (best first, at most three, then in time order), wind
 * and waves when nothing livelier is there, and "own sound is music" when music plays through most of it (a car stereo,
 * the club): its sound under the song would be two songs at once.
 */
export function soundLogText(moments: readonly SoundMoment[] | undefined, seconds: number): string {
  if (!moments?.length) return '';
  const span = (m: SoundMoment) => `${soundWord(m.tag)} ${Math.round(m.from)}-${Math.max(Math.round(m.from) + 1, Math.round(Math.min(seconds || m.to, m.to)))}s`;
  const lively = moments.filter((m) => LIVELY.has(m.tag)).sort((a, b) => b.peak - a.peak).slice(0, 3).sort((a, b) => a.from - b.from);
  const calm = lively.length ? [] : moments.filter((m) => m.tag === 'wind' || m.tag === 'waves').sort((a, b) => b.peak - a.peak).slice(0, 1);
  const parts = [...lively, ...calm].map(span);
  const music = seconds > 0 && soundCover(moments, 'music', 0, seconds) >= seconds * 0.5;
  return [parts.length ? `heard ${parts.join(', ')}` : '', music ? 'own sound is music' : ''].filter(Boolean).join(' · ');
}

/** Words in a shot search phrase that name a sound, and the tags they mean. */
const QUERY_WORDS: Array<[RegExp, SoundTag[]]> = [
  [/\blaugh|giggl|chuckl|\bhaha|\bhas(na|te|ti)\b/i, ['laughter']],
  [/\bcheer|\bwhoop|\bhoot|celebrat|\bchant/i, ['cheering', 'shouting']],
  [/\bapplau|\bclap/i, ['applause']],
  [/\bshout|\bscream|\byell|\bsquea?l/i, ['shouting']],
  [/\bsplash|\bdiv(e|es|ing)\b|jump\w* in(to)?\b|\bcannonball/i, ['splash']],
  [/\bwaves?\b|\bwaterfall|\bstream\b/i, ['waves']],
  [/\bfirework|\bcrackers?\b|\bpatak/i, ['fireworks']],
];

export function soundTagsOf(query: string): SoundTag[] {
  return [...new Set(QUERY_WORDS.flatMap(([re, tags]) => (re.test(query) ? tags : [])))];
}

/**
 * Where to start a shot to catch a moment: a little before it, so the sound (and what makes it) is inside the shot and a
 * J-cut has something to lead in with.
 */
export const soundCueAt = (m: SoundMoment) => r2(Math.max(0, m.from - 0.3));
