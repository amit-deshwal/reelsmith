// RS-1320: the plan of the rewritten director. A reel is a chain of shots, and what matters is how one becomes the next:
// each shot names its join, tied to a thing in the picture (the toy plane becomes the real one; the last shot shrinks into
// a round sign). The old plan (directorPlan.ts) was a row of sections that never shared the frame, so none of this fitted.
import { isRatioId, type RatioId } from './ratios';
import type { ObjectBox } from './objectTrack';

export const JOINS = {
  cut: 'A hard cut on the beat.',
  'match-zoom': 'Dives into a thing in the last shot and comes out of a like thing in this one, at the same place and size (toy plane to real plane, sign to mirror). Needs `from` and `to`.',
  'pop-in': 'This shot\'s subject pops into the last shot first, as a white silhouette then in colour, and on the beat its own scene fills in behind it. Needs `to`.',
  'out-of': 'The last shot turns out to be playing inside a thing in this one (a sign, a mirror, a screen) as the camera pulls back. Needs `to`.',
  into: 'This shot is already playing inside a thing in the last one (a phone, a car screen, a window) and the camera dives into it. Needs `from`.',
  card: 'The last shot shrinks to a small card that stays, over this shot and over later ones when `beats` is longer than it, then drops away. `at`, `size` and `moves` place it.',
  pieces: 'This shot arrives over the last one in pieces, one a half beat: its ground, then its trees, then its sky, until it is whole. Needs `parts`, in the order they land.',
  torn: 'This shot is first a torn photo lying on the last one, then grows to fill the frame. `at`, `size` and `turn` place it.',
  brush: 'This shot is painted over the last one in dry brush strokes from the middle out.',
  whip: 'A whip pan: the last shot is thrown off one side, blurred, and this one lands from the other.',
} as const;
export type JoinType = keyof typeof JOINS;
export const JOIN_TYPES = Object.keys(JOINS) as JoinType[];

export const ACCENTS = {
  negative: 'the picture flips to its negative for three frames',
  red: 'a red and black print for three frames',
  outline: 'glowing white outlines on black for four frames',
  glitch: 'torn slices and split colours for a quarter second',
  punch: 'the frame jumps closer and settles',
  shake: 'the frame shakes with the hit',
  ink: 'a hard black and white print',
  paint: 'a red and teal painting, moving',
  grey: 'black and white',
  print: 'black and white halftone dots',
  liquid: 'oily colours swirl and move',
  recolour: 'the colours change to blue, orange and pink in turn',
  blur: 'out of focus',
  spin: 'the thing alone turns round once (needs `on`; made for round signs, wheels, plates)',
} as const;
export type AccentType = keyof typeof ACCENTS;
export const ACCENT_TYPES = Object.keys(ACCENTS) as AccentType[];
/** Accents that are a state, not a hit: they last (a beat or more) when no length is given. */
export const LONG_ACCENTS: Partial<Record<AccentType, number>> = { grey: 2, print: 2, liquid: 2, recolour: 1.5, blur: 2, spin: 1.5 };
export const CAMERAS = ['push', 'pull', 'left', 'right', 'up', 'down', 'still'] as const;
export type Camera = (typeof CAMERAS)[number];
export const RAMPS = {
  in: 'arrives racing and settles to normal speed',
  out: 'normal, then races away into the next shot',
  slow: 'races, slow motion for the middle, races on',
  stutter: 'the same moment starts again on each half beat, three times, then plays on',
} as const;
export type RampType = keyof typeof RAMPS;
export const RAMP_TYPES = Object.keys(RAMPS) as RampType[];
/** RS-1330: a shot's own sound. Without it the build lets the clearest laughs, cheers and splashes be heard by itself. */
export const SHOT_SOUNDS = {
  on: 'heard, with the song low under it',
  solo: 'the song stops for this shot and only it is heard',
  off: 'silent',
} as const;
export type ShotSound = keyof typeof SHOT_SOUNDS;
export const PARTS = ['intro', 'title', 'drop', 'body', 'burst', 'end'] as const;
export type Part = (typeof PARTS)[number];
/** The clip of a shot with no picture: a title pause or an end card. */
export const BLACK = 'black';
/** A place in the frame: shares of its width and height, from the top left, of the layer's middle. */
export type Spot = [number, number];
/** A layer's next place, reached on this beat (from the layer's start) in a quick move. */
export interface LayerMove { beat: number; at?: Spot; size?: number; turn?: number }

export const WORD_LOOKS = {
  white: 'heavy condensed white capitals with a hard red edge',
  yellow: 'the same in yellow',
  small: 'a small yellow caption',
  name: 'a handwritten orange name, for a place',
  tag: 'a tiny quiet white label ("📍 Goa") low in the frame, for the whole reel',
} as const;
export type WordLook = keyof typeof WORD_LOOKS;
/** Words on their own layer: they start and stop on beats of the reel, whatever shots play under them. */
export interface WordLayer {
  /** "|" splits it into parts that land one after another: "PAR|TY" */
  text: string;
  /** beats from the reel's start */
  beat: number;
  beats: number;
  /** the beat of each part from the words' start (default: one a beat, or closer when the words are short-lived) */
  hits?: number[];
  /** build: parts add up to the whole line; swap: each part takes the last one's place */
  parts?: 'build' | 'swap';
  look?: WordLook;
  color?: string;
  font?: string;
  at?: Spot;
  /** the widest line's share of the frame's width */
  size?: number;
  turn?: number;
  /** a second line under it, in another size or language */
  sub?: { text: string; look?: WordLook; color?: string; beat?: number };
  /** the thing the words go behind: in every shot they cross, or shot by shot */
  behind?: string | Array<{ shot: number; thing: string }>;
  moves?: LayerMove[];
}

export const LAYER_KINDS = { card: 'a clip in a small frame', circle: 'a clip in a round frame', cutout: 'one thing of a clip, cut out of its scene (needs `thing`)' } as const;
export type LayerKind = keyof typeof LAYER_KINDS;
export const ENTERS = ['pop', 'white', 'slide', 'cut'] as const;
export const LEAVES = ['drop', 'pop', 'cut'] as const;
/** A clip over the shots, on its own time. */
export interface ClipLayer {
  clip: string;
  as: LayerKind;
  thing?: string;
  box?: ObjectBox;
  beat: number;
  beats: number;
  at?: Spot;
  /** its width as a share of the frame's width */
  size?: number;
  turn?: number;
  speed?: number;
  enter?: (typeof ENTERS)[number];
  leave?: (typeof LEAVES)[number];
  /** over the words instead of under them */
  front?: boolean;
  moves?: LayerMove[];
}

export interface ShotJoin {
  type: JoinType;
  /** the thing in the shot before, in words */
  from?: string;
  /** the thing in this shot, in words */
  to?: string;
  /** pieces: the things of this shot in the order they land, in words; "all but windscreen" is everything except that thing */
  parts?: string[];
  /** where the thing is, when words are not enough (shares of the source picture) */
  fromBox?: ObjectBox;
  toBox?: ObjectBox;
  /** beats the join takes on its moving side (default per join) */
  beats?: number;
  /** card: where it sits, how wide, and its later places */
  at?: Spot;
  size?: number;
  /** torn: degrees it lies askew */
  turn?: number;
  moves?: LayerMove[];
}
export interface ShotAccent {
  type: AccentType;
  /** beats from the shot's start */
  beat: number;
  /** how long it lasts (default: a few frames for a flash, LONG_ACCENTS for a state) */
  beats?: number;
  /** only on this thing of the shot */
  on?: string;
  /** on everything but this thing */
  around?: string;
}
export interface ShotText { text: string; style: string; params?: Record<string, string | number | boolean>; /** a thing of this shot the words go behind ("man", "tower") */ behind?: string }
/** `beats` after the shot's end (default: to the end of the next shot). */
export interface ShotStay { thing: string; beats?: number }
export interface Shot {
  /** the clip and the source second it starts at: "assetId@4.5"; "black" for a title pause */
  clip: string;
  beats: number;
  /** which part of the reel it opens or belongs to; the song is started so its lift falls on the drop */
  part?: Part;
  speed?: number;
  ramp?: RampType;
  camera?: Camera;
  /** mirrored, so two like things face the same way */
  flip?: boolean;
  join?: ShotJoin;
  accents?: ShotAccent[];
  sound?: ShotSound;
  text?: ShotText;
  /** RS-1334: this thing of the shot stays where it is, cut out, over the shots that follow */
  stay?: ShotStay;
}
export interface ShotPlan {
  version: 2;
  ratio: RatioId;
  music?: string;
  musicStart?: 'firstDownbeat' | 'fromStart' | 'drop' | number;
  look?: string;
  sfx?: 'auto' | 'subtle' | 'off';
  /** off: no clip is heard unless its shot asks for it */
  sound?: 'auto' | 'off';
  shots: Shot[];
  words?: WordLayer[];
  layers?: ClipLayer[];
}

/** Most pieces one scene arrives in. */
export const MAX_PARTS = 6;
/** A piece as it is looked for: "all but the windscreen" finds the windscreen and shows the rest. */
export function partOf(said: string): { thing: string; rest: boolean } {
  const m = /^(?:all|everything) but\s+(.+)$/i.exec(said.trim());
  return m ? { thing: m[1]!, rest: true } : { thing: said.trim(), rest: false };
}
export const MAX_SHOTS = 80;
export const MAX_LAYERS = 40;
/** The look of a shot plan that names none: one contrast and one vignette make clips of any light one film. */
export const SHOT_LOOK = 'travel-punch';
const NEEDS: Partial<Record<JoinType, Array<'from' | 'to'>>> = { 'match-zoom': ['from', 'to'], 'pop-in': ['to'], 'out-of': ['to'], into: ['from'] };
const rec = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const within = (v: unknown, lo: number, hi: number) => finite(v) && v >= lo && v <= hi;
const said = (v: unknown): v is string => typeof v === 'string' && !!v.trim();
const isBox = (v: unknown) => Array.isArray(v) && v.length === 4 && v.every((x) => within(x, 0, 1));

/** What a layer, a card or words say about their place. */
function checkPlace(at: string, o: Record<string, unknown>, errors: string[]): void {
  if (o.at !== undefined && !(Array.isArray(o.at) && o.at.length === 2 && o.at.every((v) => within(v, -0.5, 1.5)))) errors.push(`${at}.at must be [x, y], shares of the frame from its top left`);
  if (o.size !== undefined && !within(o.size, 0.03, 3)) errors.push(`${at}.size must be 0.03 to 3 (share of the frame's width)`);
  if (o.turn !== undefined && !within(o.turn, -360, 360)) errors.push(`${at}.turn must be degrees`);
  if (o.moves === undefined) return;
  if (!Array.isArray(o.moves)) { errors.push(`${at}.moves must be a list`); return; }
  o.moves.forEach((m, k) => { if (!rec(m) || !within(m.beat, 0, 400)) errors.push(`${at}.moves[${k}] needs a beat from the layer's start`); else checkPlace(`${at}.moves[${k}]`, { ...m, moves: undefined }, errors); });
}
function checkTime(at: string, o: Record<string, unknown>, errors: string[]): void {
  if (!within(o.beat, 0, 1000)) errors.push(`${at}.beat must be a beat of the reel, 0 or later`);
  if (!within(o.beats, 0.25, 64)) errors.push(`${at}.beats must be 0.25 to 64`);
}
function checkWords(raw: unknown, errors: string[]): void {
  if (raw === undefined) return;
  if (!Array.isArray(raw) || raw.length > MAX_LAYERS) { errors.push(`words must be a list of at most ${MAX_LAYERS}`); return; }
  raw.forEach((w, i) => {
    const at = `words[${i}]`;
    if (!rec(w)) { errors.push(`${at} must be an object`); return; }
    if (!said(w.text) || !w.text.replace(/\|/g, '').trim()) errors.push(`${at}.text is missing`);
    checkTime(at, w, errors); checkPlace(at, w, errors);
    if (w.look !== undefined && !(w.look as string in WORD_LOOKS)) errors.push(`${at}.look must be ${Object.keys(WORD_LOOKS).join(', ')}`);
    if (w.parts !== undefined && w.parts !== 'build' && w.parts !== 'swap') errors.push(`${at}.parts must be build or swap`);
    if (w.hits !== undefined && !(Array.isArray(w.hits) && w.hits.every((h, k, all) => finite(h) && h >= 0 && (k === 0 || h > (all[k - 1] as number))))) errors.push(`${at}.hits must be rising beats from the words' start`);
    if (w.sub !== undefined && (!rec(w.sub) || !said(w.sub.text) || (w.sub.look !== undefined && !(w.sub.look as string in WORD_LOOKS)))) errors.push(`${at}.sub needs text, and a look that exists`);
    if (w.behind !== undefined && !said(w.behind) && !(Array.isArray(w.behind) && w.behind.every((b) => rec(b) && finite(b.shot) && said(b.thing)))) errors.push(`${at}.behind must be a thing, or a list of { shot, thing }`);
  });
}
function checkLayers(raw: unknown, errors: string[]): void {
  if (raw === undefined) return;
  if (!Array.isArray(raw) || raw.length > MAX_LAYERS) { errors.push(`layers must be a list of at most ${MAX_LAYERS}`); return; }
  raw.forEach((l, i) => {
    const at = `layers[${i}]`;
    if (!rec(l)) { errors.push(`${at} must be an object`); return; }
    if (!said(l.clip)) errors.push(`${at}.clip is missing`);
    if (typeof l.as !== 'string' || !(l.as in LAYER_KINDS)) errors.push(`${at}.as must be ${Object.keys(LAYER_KINDS).join(', ')}`);
    if (l.as === 'cutout' && !said(l.thing)) errors.push(`${at} (cutout) needs \`thing\`, in words`);
    if (l.box !== undefined && !isBox(l.box)) errors.push(`${at}.box must be [x, y, w, h], shares of the picture`);
    if (l.speed !== undefined && !within(l.speed, 0.25, 4)) errors.push(`${at}.speed must be 0.25 to 4`);
    if (l.enter !== undefined && !ENTERS.includes(l.enter as never)) errors.push(`${at}.enter must be ${ENTERS.join(', ')}`);
    if (l.leave !== undefined && !LEAVES.includes(l.leave as never)) errors.push(`${at}.leave must be ${LEAVES.join(', ')}`);
    checkTime(at, l, errors); checkPlace(at, l, errors);
  });
}

/** The plan checked, every problem named in plain words. */
export function parseShotPlan(raw: unknown): { ok: true; plan: ShotPlan } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  if (!rec(raw)) return { ok: false, errors: ['the plan must be an object'] };
  const ratio = raw.ratio ?? '9:16';
  if (typeof ratio !== 'string' || !isRatioId(ratio)) errors.push(`ratio "${String(ratio)}" is not one of the app's ratios`);
  if (raw.musicStart !== undefined && !finite(raw.musicStart) && raw.musicStart !== 'firstDownbeat' && raw.musicStart !== 'fromStart' && raw.musicStart !== 'drop') errors.push('musicStart must be a second of the song, "drop", "firstDownbeat" or "fromStart"');
  if (raw.musicStart === 'drop' && !(Array.isArray(raw.shots) && raw.shots.some((s) => rec(s) && s.part === 'drop'))) errors.push('musicStart "drop" needs a shot with part "drop"');
  if (raw.sfx !== undefined && !['auto', 'subtle', 'off'].includes(raw.sfx as string)) errors.push('sfx must be auto, subtle or off');
  if (raw.sound !== undefined && raw.sound !== 'auto' && raw.sound !== 'off') errors.push('sound must be auto or off');
  const shots = Array.isArray(raw.shots) ? raw.shots : [];
  if (!shots.length) errors.push('the plan needs shots');
  if (shots.length > MAX_SHOTS) errors.push(`at most ${MAX_SHOTS} shots`);
  shots.forEach((s, i) => {
    const at = `shots[${i}]`;
    if (!rec(s)) { errors.push(`${at} must be an object`); return; }
    if (typeof s.clip !== 'string' || !s.clip) errors.push(`${at}.clip is missing`);
    if (!finite(s.beats) || s.beats < 0.25 || s.beats > 32) errors.push(`${at}.beats must be 0.25 to 32`);
    if (s.speed !== undefined && (!finite(s.speed) || s.speed < 0.25 || s.speed > 4)) errors.push(`${at}.speed must be 0.25 to 4`);
    if (s.ramp !== undefined && !RAMP_TYPES.includes(s.ramp as RampType)) errors.push(`${at}.ramp must be ${RAMP_TYPES.join(', ')}`);
    if (s.sound !== undefined && !(typeof s.sound === 'string' && Object.hasOwn(SHOT_SOUNDS, s.sound))) errors.push(`${at}.sound must be ${Object.keys(SHOT_SOUNDS).join(', ')}`);
    if (s.part !== undefined && !PARTS.includes(s.part as Part)) errors.push(`${at}.part must be ${PARTS.join(', ')}`);
    if (s.clip === BLACK && s.join !== undefined && (!rec(s.join) || s.join.type !== 'cut')) errors.push(`${at}: a black shot can only be cut to`);
    if (s.camera !== undefined && !CAMERAS.includes(s.camera as Camera)) errors.push(`${at}.camera must be ${CAMERAS.join(', ')}`);
    if (s.join !== undefined) {
      const j = s.join;
      if (!rec(j) || !JOIN_TYPES.includes(j.type as JoinType)) errors.push(`${at}.join.type must be one of ${JOIN_TYPES.join(', ')}`);
      else {
        if (i === 0 && j.type !== 'cut') errors.push(`${at}: the first shot has nothing to join from`);
        for (const side of NEEDS[j.type as JoinType] ?? []) if (typeof j[side] !== 'string' || !(j[side] as string).trim()) errors.push(`${at}.join (${String(j.type)}) needs \`${side}\`: the thing in ${side === 'from' ? 'the shot before' : 'this shot'}, in words`);
        for (const side of ['fromBox', 'toBox']) if (j[side] !== undefined && !isBox(j[side])) errors.push(`${at}.join.${side} must be [x, y, w, h], shares of the picture`);
        if (j.beats !== undefined && (!finite(j.beats) || j.beats <= 0 || j.beats > (j.type === 'card' ? 32 : 8))) errors.push(`${at}.join.beats must be over 0, at most ${j.type === 'card' ? 32 : 8}`);
        checkPlace(`${at}.join`, j, errors);
        if (j.type === 'pieces' && !(Array.isArray(j.parts) && j.parts.length >= 1 && j.parts.length <= MAX_PARTS && j.parts.every(said))) errors.push(`${at}.join (pieces) needs \`parts\`: one to ${MAX_PARTS} things of this shot, in words, in the order they land`);
        if (i > 0 && rec(shots[i - 1]) && (shots[i - 1] as Record<string, unknown>).clip === BLACK && !['cut', 'pop-in', 'pieces', 'torn', 'brush'].includes(j.type as string)) errors.push(`${at}: from black, only cut, pop-in, pieces, torn or brush`);
      }
    }
    if (s.stay !== undefined && (!rec(s.stay) || !said(s.stay.thing) || (s.stay.beats !== undefined && !within(s.stay.beats, 0.25, 32)))) errors.push(`${at}.stay needs \`thing\`, one thing of this shot in words, and may have beats (0.25 to 32)`);
    else if (s.stay !== undefined && (s.clip === BLACK || i === shots.length - 1)) errors.push(`${at}.stay needs a picture, and a shot after it`);
    if (s.accents !== undefined && !Array.isArray(s.accents)) errors.push(`${at}.accents must be a list`);
    else (s.accents as unknown[] | undefined)?.forEach((a, k) => { if (!rec(a) || !ACCENT_TYPES.includes(a.type as AccentType) || !finite(a.beat) || a.beat < 0) errors.push(`${at}.accents[${k}] needs a type (${ACCENT_TYPES.join(', ')}) and a beat from the shot's start`);
      else if (a.type === 'spin' && !said(a.on)) errors.push(`${at}.accents[${k}] (spin) needs \`on\`: the thing that turns`);
      else if ((a.on !== undefined && !said(a.on)) || (a.around !== undefined && !said(a.around)) || (a.on && a.around)) errors.push(`${at}.accents[${k}]: give \`on\` or \`around\`, one thing in words`);
      else if (a.beats !== undefined && !within(a.beats, 0.1, 32)) errors.push(`${at}.accents[${k}].beats must be 0.1 to 32`); });
    if (s.text !== undefined && (!rec(s.text) || typeof s.text.text !== 'string' || !s.text.text.trim() || typeof s.text.style !== 'string')) errors.push(`${at}.text needs text and style`);
  });
  checkWords(raw.words, errors);
  checkLayers(raw.layers, errors);
  return errors.length ? { ok: false, errors } : { ok: true, plan: { ...(raw as object), version: 2, ratio } as ShotPlan };
}
