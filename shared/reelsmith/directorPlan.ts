// Director mode (RS-1201): the agent's plan for a reel. The user gives a story, media and a song; the agent splits the
// story into sections that follow the song, picks a move (an effect from the moves catalogue) for each section, chooses
// the clips, and writes the on-screen lines. The plan is data only; src/reelsmith/director compiles it to a timeline.
import { isRatioId, type RatioId } from './ratios';

export type PlanValue = string | number | boolean;

/** The reel's voice (the treatment's tone): it sets how things move (motionRules.ts) and which styles suit it. */
export const TONES = ['epic', 'royal', 'hype', 'playful', 'funny', 'emotional', 'calm', 'nostalgic', 'romantic', 'moody'] as const;
export type Tone = (typeof TONES)[number];

export interface PlanSection {
  /** move id from the catalogue (reels_director_options) */
  move: string;
  /** length in beats of the song (0.5 s per beat without a song); or give seconds */
  beats?: number;
  seconds?: number;
  /** asset ids in the order the move uses them; omitted = cast automatically from unused clips */
  clips?: string[];
  /** on-screen line for this section, drawn in textStyle */
  text?: string;
  textStyle?: string;
  params?: Record<string, PlanValue>;
  /** how this section comes in from the one before (a transition id); omitted = a hard cut */
  transition?: string;
  /** clip effects on this section's footage, with their own params and how they move (see PlanEffect) */
  effects?: PlanEffect[];
  /** a look for this section only (overrides the reel's look here) */
  look?: string;
  /** draw this section's line behind the person in the shot (a cut-out of them goes on top) */
  textBehind?: boolean;
  /** sound effects from the sound library placed by hand: beat counted from the section start (default 0) */
  sounds?: Array<{ id: string; beat?: number }>;
  /**
   * RS-1225: the clips' own sound plays here (a shout at the top, a splash, laughter): 'under' dips the song under it,
   * 'solo' stops the song for the section so it comes back on the next section's first beat. talk-zoom is 'under'.
   */
  naturalSound?: NaturalSound;
  /** RS-1249: playback speed of this section's footage (0.25-2; 0.5 = the user's "slow motion 50%"); slowed footage is silent */
  speed?: number;
  /**
   * 'whole' shows this section's footage uncropped over a blurred copy of itself: a landscape group shot in a tall reel,
   * where filling the frame keeps a third of the picture ("a chin and a hat brim", runs of 2026-11-06). Default: fill.
   */
  fit?: 'whole';
  /**
   * RS-1281: who orders the clips of a cut section. Fast cuts (shots under a second) and cast sections are put in the
   * order that flows (the subject where the last one was, movement one way); 'as-listed' keeps the plan's order there,
   * 'flow' lets the build reorder the plan's own clips on slower cuts too.
   */
  order?: 'flow' | 'as-listed';
  /** RS-1310: beats of each shot of a cut section, written by the build (cutPace.ts) so a fix keeps an unchanged section's rhythm */
  pace?: number[];
}

export const NATURAL_SOUNDS = ['under', 'solo'] as const;
export type NaturalSound = (typeof NATURAL_SOUNDS)[number];

/** How a section effect plays: steady all through, fade in and out, punch on every `every` beats, hit once on the
 * section's first beat and fall away (the drop), or build up to the next section. */
export const EFFECT_TIMINGS = ['steady', 'fade', 'beat', 'drop', 'build'] as const;
export type EffectTiming = (typeof EFFECT_TIMINGS)[number];

export interface PlanEffect {
  id: string;
  params?: Record<string, number>;
  /** 0..1, default 1 */
  strength?: number;
  /** only on the person, only behind them, only on the land or only on the sky (default everywhere) */
  region?: 'all' | 'subject' | 'background' | 'land' | 'sky';
  timing?: EffectTiming;
  /** beats between punches for timing 'beat' (default 1) */
  every?: number;
}

/** A line that stays on screen across several sections (a title over a montage). */
export interface PlanOverlay {
  text: string;
  style: string;
  /** section indexes, inclusive */
  from: number;
  to: number;
  params?: Record<string, PlanValue>;
  /** behind the person in the shots it crosses */
  behind?: boolean;
}

/**
 * A drawn graphic over the reel (RS-1213): a route map, chat bubbles, stickers, confetti... It starts `beat` beats into
 * section `from` and lasts `beats` beats, or to the end of section `to`.
 */
export interface PlanGraphic {
  /** graphic id from the catalogue, or custom:gfx-* from reels_custom_graphic */
  graphic: string;
  from: number;
  to: number;
  beat?: number;
  beats?: number;
  /** its words; items split with "/" */
  text?: string;
  params?: Record<string, PlanValue>;
}

export interface PlanLyrics {
  /** caption style id (default lyrics-behind: one huge word at a time, behind the person) */
  style?: string;
  /** the lyrics as the user wrote them, in order; replaces the transcribed words, keeping their timing */
  text?: string;
  /** word colour, #rrggbb (the style's own by default) */
  color?: string;
  /** language the song is sung in, ISO 639-1 (hi, mr, en...); default: hi for Devanagari text, else the app's setting */
  language?: string;
}

export interface ReelPlan {
  version: 1;
  ratio: RatioId;
  /** song asset id; omitted = silent */
  music?: string;
  /** where the song starts: 'firstDownbeat' (default), 'fromStart', or a second of the song */
  musicStart?: 'firstDownbeat' | 'fromStart' | number;
  /**
   * RS-1251: the user's own narration (an audio or video assetId). It is the reel's spine: it plays whole from
   * voiceoverStart at full level, is never ducked, faded or cut short, and its words become the captions. A song
   * (music) plays under it. The sections must add up to at least its length.
   */
  voiceover?: string;
  /** second of the voiceover file it starts from (default 0: from the top) */
  voiceoverStart?: number;
  /** caption style id for the voiceover's words (Reels caption styles; default highlight-word), or false for none */
  captions?: string | false;
  /** RS-1288: 'roman' writes Hindi captions and lyrics in Latin letters (Hinglish: "kya baat hai") */
  captionScript?: 'roman';
  /**
   * RS-1253: the song's sung words on screen, one at a time as they are sung (a lyric video). They come from the song's
   * transcript (transcribed at build in `language`), or from `text` (the lyrics the user gave) laid onto the sung timing.
   */
  lyrics?: PlanLyrics;
  /** a reel look id applied to every shot (reels_apply_look ids) */
  look?: string;
  sections: PlanSection[];
  overlays?: PlanOverlay[];
  graphics?: PlanGraphic[];
  /** sound effects on cuts, drops and builds: 'auto' (default), 'subtle' (quieter) or 'off' */
  sfx?: 'auto' | 'subtle' | 'off';
  /** how things move (RS-1219); the build fills it from the treatment when the plan leaves it out */
  tone?: Tone;
  /** RS-1226: the reel is made to replay: the song does not fade out and the last shot hands back to the first */
  loop?: boolean;
  /**
   * RS-1249: the user gave a shot list (timed shots, their own lines): the build adds no motion of its own (no tone
   * punch-in on plain cuts, no tone push on holds) and the critique checks the build against the list, not taste.
   * The build fills it from the treatment.
   */
  shotList?: boolean;
  /**
   * RS-1282: who should be in the reel, by the people the shot log names (P1, P2... or the names the user gave).
   * everyone: every person of the footage at least once; hero: one person leads (seen most); more: people to show more.
   * The build casts open sections by it and the review flags a person left out.
   */
  people?: PlanPeople;
  /**
   * Set by reels_director_fix, never parsed from the agent (RS-1216): sections to rebuild exactly as last time, with the
   * clips they were cast and the source frame each shot started at, in order. null = build that section afresh.
   */
  keep?: Array<{ clips: string[]; moments: number[] } | null>;
}

export interface PlanPeople { everyone?: boolean; hero?: string; more?: string[] }

export const MAX_SECTIONS = 24;
export const MAX_TEXT = 140;

/** Shape check only (moves, params and clips are checked against the catalogue and the media by the compiler). */
export function parsePlan(raw: unknown): { ok: true; plan: ReelPlan } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  const obj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
  if (!obj(raw)) return { ok: false, errors: ['plan must be an object'] };
  const ratio = raw.ratio ?? '9:16';
  if (!isRatioId(ratio)) errors.push(`ratio must be one of 9:16, 4:5, 1:1, 16:9 (got ${JSON.stringify(raw.ratio)})`);
  if (raw.music !== undefined && typeof raw.music !== 'string') errors.push('music must be a song assetId');
  const ms = raw.musicStart;
  if (ms !== undefined && ms !== 'firstDownbeat' && ms !== 'fromStart' && !(typeof ms === 'number' && ms >= 0)) errors.push('musicStart must be firstDownbeat, fromStart or a number of seconds');
  if (raw.voiceover !== undefined && (typeof raw.voiceover !== 'string' || !raw.voiceover)) errors.push('voiceover must be the assetId of the user\'s narration');
  if (raw.voiceoverStart !== undefined && !(typeof raw.voiceoverStart === 'number' && Number.isFinite(raw.voiceoverStart) && raw.voiceoverStart >= 0)) errors.push('voiceoverStart must be a second of the voiceover (0 or more)');
  if (raw.captions !== undefined && raw.captions !== false && typeof raw.captions !== 'string') errors.push('captions must be a caption style id or false');
  if (raw.captionScript !== undefined && raw.captionScript !== 'roman' && raw.captionScript !== 'devanagari') errors.push("captionScript must be 'roman' (Hindi in Latin letters) or 'devanagari'");
  if (typeof raw.voiceover === 'string' && raw.voiceover === raw.music) errors.push('the voiceover cannot also be the song: leave music out, or give a song to play under the voice');
  const ly = raw.lyrics as Record<string, unknown> | boolean | undefined;
  let lyrics: PlanLyrics | undefined;
  if (ly === true) lyrics = {};
  else if (ly !== undefined && ly !== false) {
    if (typeof ly !== 'object' || ly === null || Array.isArray(ly)) errors.push('lyrics must be true or { style?, text?, color?, language? }');
    else {
      if (!raw.music) errors.push('lyrics need a song: set music');
      for (const k of ['style', 'text', 'color', 'language'] as const) if (ly[k] !== undefined && typeof ly[k] !== 'string') errors.push(`lyrics.${k} must be a string`);
      if (typeof ly.color === 'string' && !/^#[0-9a-f]{6}$/i.test(ly.color)) errors.push('lyrics.color must be #rrggbb');
      if (typeof ly.language === 'string' && !/^[a-z]{2}$/.test(ly.language)) errors.push('lyrics.language must be a two-letter code (hi, mr, en)');
      lyrics = Object.fromEntries((['style', 'text', 'color', 'language'] as const).filter((k) => typeof ly[k] === 'string' && (ly[k] as string).trim()).map((k) => [k, (ly[k] as string).trim()]));
    }
  }
  if (ly === true && !raw.music) errors.push('lyrics need a song: set music');
  if (raw.look !== undefined && typeof raw.look !== 'string') errors.push('look must be a look id');
  if (raw.sfx !== undefined && raw.sfx !== 'auto' && raw.sfx !== 'subtle' && raw.sfx !== 'off') errors.push('sfx must be auto, subtle or off');
  if (raw.tone !== undefined && !(TONES as readonly unknown[]).includes(raw.tone)) errors.push(`tone must be one of ${TONES.join(', ')}`);
  if (raw.loop !== undefined && typeof raw.loop !== 'boolean') errors.push('loop must be true or false');
  if (raw.shotList !== undefined && typeof raw.shotList !== 'boolean') errors.push('shotList must be true or false');
  let people: PlanPeople | undefined;
  if (raw.people !== undefined) {
    const p = raw.people;
    if (!obj(p)) errors.push('people must be { everyone?, hero?, more? }');
    else {
      if (p.everyone !== undefined && typeof p.everyone !== 'boolean') errors.push('people.everyone must be true or false');
      if (p.hero !== undefined && (typeof p.hero !== 'string' || !p.hero.trim())) errors.push('people.hero must be a person (P1 or a name)');
      if (p.more !== undefined && !(Array.isArray(p.more) && p.more.every((x) => typeof x === 'string' && x.trim()))) errors.push('people.more must be a list of people (P1 or names)');
      people = {
        ...(p.everyone === true ? { everyone: true } : {}), ...(typeof p.hero === 'string' && p.hero.trim() ? { hero: p.hero.trim() } : {}),
        ...(Array.isArray(p.more) && p.more.length ? { more: (p.more as unknown[]).filter((x): x is string => typeof x === 'string' && !!x.trim()).map((x) => x.trim()).slice(0, 8) } : {}),
      };
      if (!Object.keys(people).length) people = undefined;
    }
  }
  const params = (v: unknown, where: string) => {
    if (v === undefined) return undefined;
    if (!obj(v)) { errors.push(`${where}.params must be an object`); return undefined; }
    const out: Record<string, PlanValue> = {};
    for (const [k, x] of Object.entries(v)) {
      if (typeof x === 'string' || typeof x === 'number' || typeof x === 'boolean') out[k] = x;
      else errors.push(`${where}.params.${k} must be a string, number or boolean`);
    }
    return out;
  };
  const text = (v: unknown, where: string) => {
    if (v === undefined) return undefined;
    if (typeof v !== 'string') { errors.push(`${where} must be a string`); return undefined; }
    const t = v.replace(/[{}]/g, '').trim();
    if (t.length > MAX_TEXT) errors.push(`${where} is longer than ${MAX_TEXT} characters`);
    return t || undefined;
  };
  const sections: PlanSection[] = [];
  if (!Array.isArray(raw.sections) || !raw.sections.length) errors.push('sections must be a non-empty array');
  else if (raw.sections.length > MAX_SECTIONS) errors.push(`at most ${MAX_SECTIONS} sections`);
  else raw.sections.forEach((s, i) => {
    const w = `sections[${i}]`;
    if (!obj(s)) { errors.push(`${w} must be an object`); return; }
    if (typeof s.move !== 'string' || !s.move) { errors.push(`${w}.move is required`); return; }
    const num = (v: unknown, k: string) => (v === undefined ? undefined : typeof v === 'number' && Number.isFinite(v) && v > 0 && v <= 600 ? v : (errors.push(`${w}.${k} must be a positive number`), undefined));
    const clips = s.clips === undefined ? undefined
      : Array.isArray(s.clips) && s.clips.every((c) => typeof c === 'string') ? s.clips as string[] : (errors.push(`${w}.clips must be an array of assetIds`), undefined);
    const effects: PlanEffect[] = [];
    if (s.effects !== undefined) {
      if (!Array.isArray(s.effects)) errors.push(`${w}.effects must be an array`);
      else s.effects.forEach((e, k) => {
        if (!obj(e) || typeof e.id !== 'string') { errors.push(`${w}.effects[${k}] needs an id`); return; }
        const p: Record<string, number> = {};
        for (const [key, v] of Object.entries(obj(e.params) ? e.params : {})) {
          if (typeof v === 'number' && Number.isFinite(v)) p[key] = v; else errors.push(`${w}.effects[${k}].params.${key} must be a number`);
        }
        const fw = `${w}.effects[${k}]`;
        const strength = e.strength === undefined ? undefined : typeof e.strength === 'number' && e.strength >= 0 && e.strength <= 1 ? e.strength : (errors.push(`${fw}.strength must be 0 to 1`), undefined);
        const region = e.region === undefined ? undefined : ['all', 'subject', 'background', 'land', 'sky'].includes(e.region as string) ? e.region as PlanEffect['region'] : (errors.push(`${fw}.region must be all, subject, background, land or sky`), undefined);
        const timing = e.timing === undefined ? undefined : (EFFECT_TIMINGS as readonly unknown[]).includes(e.timing) ? e.timing as EffectTiming : (errors.push(`${fw}.timing must be one of ${EFFECT_TIMINGS.join(', ')}`), undefined);
        const every = e.every === undefined ? undefined : typeof e.every === 'number' && e.every >= 0.25 && e.every <= 16 ? e.every : (errors.push(`${fw}.every must be 0.25 to 16 beats`), undefined);
        effects.push({
          id: e.id, ...(Object.keys(p).length ? { params: p } : {}), ...(strength !== undefined ? { strength } : {}),
          ...(region ? { region } : {}), ...(timing ? { timing } : {}), ...(every !== undefined ? { every } : {}),
        });
      });
      if (effects.length > 3) errors.push(`${w}: at most 3 effects on a section`);
    }
    const sounds: Array<{ id: string; beat?: number }> = [];
    if (s.sounds !== undefined) {
      if (!Array.isArray(s.sounds) || s.sounds.length > 8) errors.push(`${w}.sounds must be an array of at most 8 sounds`);
      else s.sounds.forEach((x, k) => {
        if (!obj(x) || typeof x.id !== 'string') { errors.push(`${w}.sounds[${k}] needs an id`); return; }
        if (x.beat !== undefined && !(typeof x.beat === 'number' && x.beat >= 0 && x.beat <= 600)) { errors.push(`${w}.sounds[${k}].beat must be a number of beats from the section start`); return; }
        sounds.push({ id: x.id, ...(typeof x.beat === 'number' ? { beat: x.beat } : {}) });
      });
    }
    if (s.order !== undefined && s.order !== 'flow' && s.order !== 'as-listed') errors.push(`${w}.order must be flow or as-listed`);
    const speed = s.speed === undefined ? undefined : typeof s.speed === 'number' && s.speed >= 0.25 && s.speed <= 2 ? s.speed : (errors.push(`${w}.speed must be 0.25 to 2 (0.5 = half speed)`), undefined);
    const natural = s.naturalSound === undefined || s.naturalSound === false ? undefined : s.naturalSound === true ? 'under'
      : (NATURAL_SOUNDS as readonly unknown[]).includes(s.naturalSound) ? s.naturalSound as NaturalSound : (errors.push(`${w}.naturalSound must be under or solo`), undefined);
    sections.push({
      move: s.move, beats: num(s.beats, 'beats'), seconds: num(s.seconds, 'seconds'), clips, text: text(s.text, `${w}.text`),
      textStyle: typeof s.textStyle === 'string' ? s.textStyle : undefined, params: params(s.params, w),
      ...(typeof s.transition === 'string' ? { transition: s.transition } : {}), ...(effects.length ? { effects } : {}),
      ...(typeof s.look === 'string' ? { look: s.look } : {}), ...(sounds.length ? { sounds } : {}), ...(s.textBehind === true ? { textBehind: true } : {}),
      ...(natural ? { naturalSound: natural } : {}), ...(speed !== undefined && speed !== 1 ? { speed } : {}),
      ...(s.fit === 'whole' ? { fit: 'whole' as const } : {}),
      ...(s.order === 'flow' || s.order === 'as-listed' ? { order: s.order } : {}),
      ...(Array.isArray(s.pace) && s.pace.length > 1 && s.pace.length <= 32 && s.pace.every((b) => typeof b === 'number' && b >= 0.5 && b <= 8) ? { pace: s.pace as number[] } : {}),
    });
  });
  const overlays: PlanOverlay[] = [];
  if (raw.overlays !== undefined) {
    if (!Array.isArray(raw.overlays)) errors.push('overlays must be an array');
    else raw.overlays.forEach((o, i) => {
      const w = `overlays[${i}]`;
      if (!obj(o)) { errors.push(`${w} must be an object`); return; }
      const t = text(o.text, `${w}.text`);
      if (!t) { errors.push(`${w}.text is required`); return; }
      if (typeof o.style !== 'string') { errors.push(`${w}.style is required`); return; }
      const from = Number(o.from ?? 0);
      const to = Number(o.to ?? from);
      if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to < from || to >= sections.length) { errors.push(`${w}: from/to must be section indexes, from <= to`); return; }
      overlays.push({ text: t, style: o.style, from, to, params: params(o.params, w), ...(o.behind === true ? { behind: true } : {}) });
    });
  }
  const graphics: PlanGraphic[] = [];
  if (raw.graphics !== undefined) {
    if (!Array.isArray(raw.graphics)) errors.push('graphics must be an array');
    else raw.graphics.forEach((g, i) => {
      const w = `graphics[${i}]`;
      if (!obj(g) || typeof g.graphic !== 'string' || !g.graphic) { errors.push(`${w} needs a graphic id`); return; }
      const from = Number(g.from ?? 0);
      const to = Number(g.to ?? from);
      if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to < from || to >= sections.length) { errors.push(`${w}: from/to must be section indexes, from <= to`); return; }
      const beat = g.beat === undefined ? undefined : typeof g.beat === 'number' && g.beat >= 0 && g.beat <= 600 ? g.beat : (errors.push(`${w}.beat must be beats from the section start`), undefined);
      const beats = g.beats === undefined ? undefined : typeof g.beats === 'number' && g.beats > 0 && g.beats <= 600 ? g.beats : (errors.push(`${w}.beats must be a positive number of beats`), undefined);
      const t = text(g.text, `${w}.text`);
      graphics.push({ graphic: g.graphic, from, to, ...(beat !== undefined ? { beat } : {}), ...(beats !== undefined ? { beats } : {}), ...(t ? { text: t } : {}), ...(g.params !== undefined ? { params: params(g.params, w) } : {}) });
    });
  }
  if (errors.length) return { ok: false, errors };
  return {
    ok: true,
    plan: {
      version: 1, ratio: ratio as RatioId, sections,
      ...(typeof raw.music === 'string' ? { music: raw.music } : {}), ...(ms !== undefined ? { musicStart: ms as ReelPlan['musicStart'] } : {}),
      ...(typeof raw.voiceover === 'string' && raw.voiceover ? { voiceover: raw.voiceover } : {}),
      ...(typeof raw.voiceoverStart === 'number' && raw.voiceoverStart > 0 ? { voiceoverStart: raw.voiceoverStart } : {}),
      ...(raw.captions === false || typeof raw.captions === 'string' ? { captions: raw.captions as string | false } : {}),
      ...(raw.captionScript === 'roman' ? { captionScript: 'roman' as const } : {}),
      ...(lyrics ? { lyrics } : {}),
      ...(typeof raw.look === 'string' ? { look: raw.look } : {}), ...(overlays.length ? { overlays } : {}), ...(graphics.length ? { graphics } : {}),
      ...(raw.sfx === 'auto' || raw.sfx === 'subtle' || raw.sfx === 'off' ? { sfx: raw.sfx } : {}),
      ...((TONES as readonly unknown[]).includes(raw.tone) ? { tone: raw.tone as Tone } : {}),
      ...(raw.loop === true ? { loop: true } : {}),
      ...(raw.shotList === true ? { shotList: true } : {}),
      ...(people ? { people } : {}),
    },
  };
}
