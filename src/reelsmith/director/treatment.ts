// Director stage 2 (RS-1214): the treatment. Before any plan, the agent decides what the reel is: two concepts and the
// one it picks, the tone, the hero shots, the arc on the song (hook, build, drop, payoff, ending), one signature moment
// and a small kit (text styles, transitions, effects, graphics, look). Planning everything in one hidden pass gave
// plain reels ("this looks so basic", AMK run of 2026-10-21) and styles that fought the story (slam and sparkles on a
// feat the user wanted to feel royal). This checks the treatment against the footage, the song and the tone, and
// returns the full catalogue entries for the kit it chose.
import type { FitLine } from './footageFit';
import { REEL_LOOKS } from '../looks';
import { catalogKind } from './catalogText';
import { motionAt, type ShotLogClip } from './shotLog';
import { PERSON } from './review';
import { missingThingQuestion, missingThings } from './storyThings';
import type { ReferenceProfile } from './reference';
import { NAMES_A_GROUP, PLAIN_MOVES, parseBrief, type PlanBrief } from './validatePlan';
import { COPY_FIX, copiedRun } from './copyLines';
import { varietyFinding } from './moveVariety';
import { baitFinding, hookFinding } from './hookCheck';
import { hookSpanFinding } from './hookSpan';
import { UNSEEN_EXPOSURE, betterStretch, nightClip, stretchOf } from './pickAudit';

export { PLAIN_MOVES };

import { TONES, type Tone } from '../../../shared/reelsmith/directorPlan';
import { tasteBreaks, type TasteRule } from '../../../shared/reelsmith/taste';
import { payoffOffSong } from './payoffCheck';

export { payoffOffSong };

export { TONES, type Tone };

export const ROLES = ['hook', 'build', 'journey', 'drop', 'peak', 'payoff', 'ending'] as const;

export interface TreatmentPart {
  role: string; beats: number; move: string; clips?: string[]; line?: string; idea?: string;
  /** RS-1218: why the part exists, what the viewer knows or feels after it that they did not before */
  purpose?: string;
}

/** RS-1217: what the agent learned from the reference reel; the build and critique hold the reel to it. */
export interface StyleGuide { pacing: string; palette: string; type?: string; motion: string; texture?: string; doNotCopy: string }

export interface Treatment {
  story: string;
  concepts: Array<{ name: string; idea: string }>;
  chosen: number;
  tone: Tone;
  heroes: string[];
  parts: TreatmentPart[];
  signature: string;
  textStyles: string[];
  transitions: string[];
  effects: string[];
  graphics: string[];
  look?: string;
  /** @deprecated before RS-1271 lines were the user's words unless this was set; the director now writes its own lines */
  ownWords?: boolean;
  /** RS-1271: the user asked for their own words as the lines ("use my words", a caption they wrote) */
  quoteUser?: boolean;
  styleGuide?: StyleGuide;
  /** RS-1249: the user gave a shot list (timed shots, their own lines): build it as written; see isShotList */
  shotList?: boolean;
  /** RS-1267: what the user's brief fixes (length, song window, shots to use); every build is checked against it */
  brief?: PlanBrief;
}

export interface TreatmentFinding { issue: string; fix: string; /** a question for the user: stop and ask it before planning */ ask?: string }

// What each tone wants and what breaks it. Words and effects carry a voice: a bouncing pop caption on a summit the
// user called "a big feat for us" read as childish, sparkles as cheap.
const PLAYFUL_TEXT = ['pop-words', 'wave', 'highlight', 'draw-on'];
const GLITCHY = ['glitch', 'neon', 'glitch-cut', 'chroma-glitch', 'pixelate', 'rgb-split', 'vhs', 'crt', 'prism-flash'];
const CARTOONY = ['cartoon', 'crayon', 'crayon-doodles', 'cut-paper', 'sticker', 'scrapbook-paper', 'halftone', 'posterize', 'riso', 'kaleidoscope', 'mirror', 'thermal', 'predator', 'bounce', 'sparkle'];
const PARTY = ['confetti', 'loading-bar'];
const BOUNCY = ['tile-pop', 'page-curl', 'slide-over', 'cube-turn'];

export const TONE_KIT: Record<Tone, { prefer: string[]; avoid: string[] }> = {
  royal: {
    prefer: ['cinematic-title', 'tracking-in', 'shine', 'rise-lines', 'landscape-title', 'big-title', 'light-dissolve', 'blur-focus', 'dipToBlack', 'zoom-through', 'light-leak', 'film-burn', 'light-rays', 'flare-sweep', 'anamorphic-flare', 'bloom', 'cinema-bars', 'soft-vignette', 'velocity', 'photo-3d', 'photo-parallax', 'hold', 'cards-finale'],
    avoid: [...PLAYFUL_TEXT, ...GLITCHY, ...CARTOONY, ...PARTY, ...BOUNCY, 'slam', 'words-on-beat', 'caption'],
  },
  epic: {
    prefer: ['cinematic-title', 'landscape-title', 'slam', 'punch-caps', 'rise-lines', 'tracking-in', 'split-reveal', 'zoom-through', 'whip-blur', 'impact-shake', 'radial-blur', 'flash', 'dipToBlack', 'zoom-blur', 'shake', 'light-rays', 'cinema-bars', 'anamorphic-flare', 'velocity', 'speed-ramp', 'strips-reveal', 'zoom-punch'],
    avoid: [...PLAYFUL_TEXT, ...CARTOONY, ...PARTY, ...BOUNCY, 'caption'],
  },
  hype: {
    prefer: ['punch-caps', 'rewind', 'slam', 'words-on-beat', 'glitch', 'title-shuffle', 'split-reveal', 'neon', 'glitch-cut', 'flash', 'spin-zoom', 'prism-flash', 'impact-shake', 'zoom-through', 'whip-blur', 'rgb-split', 'zoom-blur', 'shake', 'bounce', 'blackout', 'flash-cuts', 'zoom-punch', 'velocity'],
    avoid: ['crossfade', 'light-dissolve', 'pro-mist', 'typewriter', 'watercolor', 'pencil-sketch'],
  },
  playful: {
    prefer: ['pop-words', 'highlight', 'wave', 'rewind', 'follow-tag', 'draw-on', 'words-on-beat', 'sticker', 'annotate', 'chat-bubbles', 'notification', 'slide-over', 'tile-pop', 'whip-blur', 'zoomIn', 'bounce', 'subject-pop', 'freeze-intro', 'photo-stack'],
    avoid: ['cinema-bars', 'film-grain', 'moody-bleach', 'dipToBlack'],
  },
  funny: {
    prefer: ['pop-words', 'highlight', 'follow-tag', 'caption', 'rewind', 'slam', 'annotate', 'sticker', 'chat-bubbles', 'notification', 'loading-bar', 'freeze-intro', 'zoom-punch', 'whip-blur', 'impact-shake', 'bounce', 'subject-pop'],
    avoid: ['cinema-bars', 'light-dissolve', 'crossfade', 'pro-mist', 'moody-bleach'],
  },
  emotional: {
    prefer: ['typewriter', 'rise-lines', 'tracking-in', 'cinematic-title', 'crossfade', 'light-leak', 'blur-focus', 'light-dissolve', 'dipToWhite', 'pro-mist', 'halation', 'soft-vignette', 'fine-grain', 'hold', 'photo-drift', 'photo-parallax', 'photo-3d'],
    avoid: ['rewind', ...PLAYFUL_TEXT, ...GLITCHY, ...CARTOONY, ...PARTY, ...BOUNCY, 'slam', 'words-on-beat', 'flash-cuts', 'zoom-punch', 'shake'],
  },
  calm: {
    prefer: ['typewriter', 'rise-lines', 'tracking-in', 'cinematic-title', 'landscape-title', 'crossfade', 'light-dissolve', 'blur-focus', 'light-leak', 'soft-vignette', 'fine-grain', 'hold', 'photo-drift', 'photo-parallax'],
    avoid: [...PLAYFUL_TEXT, ...GLITCHY, ...CARTOONY, ...PARTY, ...BOUNCY, 'slam', 'words-on-beat', 'flash-cuts', 'zoom-punch', 'shake', 'impact-shake'],
  },
  nostalgic: {
    prefer: ['typewriter', 'draw-on', 'rise-lines', 'camcorder', 'film-burn', 'light-leak', 'dipToWhite', 'blur-focus', 'film-grain', 'sepia', 'vhs', 'film-damage', 'pro-mist', 'photo-stack', 'film-strip', 'photo-drift'],
    avoid: ['glitch', 'neon', 'glitch-cut', 'prism-flash', 'chroma-glitch', ...CARTOONY, ...PARTY, 'slam'],
  },
  romantic: {
    prefer: ['typewriter', 'rise-lines', 'tracking-in', 'shine', 'cinematic-title', 'light-leak', 'crossfade', 'blur-focus', 'light-dissolve', 'pro-mist', 'halation', 'bloom', 'photo-3d', 'hold'],
    avoid: [...GLITCHY, ...CARTOONY, 'loading-bar', ...BOUNCY, 'slam', 'flash-cuts', 'shake'],
  },
  moody: {
    prefer: ['cinematic-title', 'tracking-in', 'typewriter', 'dipToBlack', 'luma-blend', 'blur-focus', 'film-burn', 'film-grain', 'vignette', 'cinema-bars', 'duotone', 'silhouette'],
    avoid: [...PLAYFUL_TEXT, ...CARTOONY, ...PARTY, ...BOUNCY],
  },
};

/** Moves that carry a drop. */
const PEAK_MOVES = new Set(['flash-cuts', 'zoom-punch', 'velocity', 'speed-ramp', 'match-cut', 'break-in', 'strips-reveal']);
/** Moves that make a reel memorable (one is the signature). */
const SIGNATURE_MOVES = new Set(['velocity', 'photo-3d', 'freeze-intro', 'match-cut', 'strips-reveal', 'cards-finale', 'break-in', 'speed-ramp', 'rewind']);

const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
const strs = (v: unknown) => (Array.isArray(v) ? v.map(str).filter(Boolean) : []);

export function parseTreatment(raw: unknown): { ok: true; treatment: Treatment } | { ok: false; errors: string[] } {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const errors: string[] = [];
  const concepts = (Array.isArray(r.concepts) ? r.concepts : []).map((c) => ({ name: str((c as Record<string, unknown>)?.name), idea: str((c as Record<string, unknown>)?.idea) })).filter((c) => c.name && c.idea);
  // RS-1249: a shot list is the user's own edit: one concept (theirs), no signature of ours
  const shotList = r.shotList === true || isShotList(str(r.story));
  if (concepts.length < (shotList ? 1 : 2)) errors.push('concepts: give at least two different concepts ({ name, idea }) before choosing one');
  const chosen = typeof r.chosen === 'number' ? Math.round(r.chosen) : 0;
  if (chosen < 0 || chosen >= Math.max(1, concepts.length)) errors.push(`chosen: an index into concepts (0-${concepts.length - 1})`);
  const tone = str(r.tone) as Tone;
  if (!TONES.includes(tone)) errors.push(`tone: one of ${TONES.join(', ')}`);
  const parts = (Array.isArray(r.parts) ? r.parts : []).map((p) => {
    const o = (p ?? {}) as Record<string, unknown>;
    return {
      role: str(o.role), beats: Number(o.beats), move: str(o.move), ...(strs(o.clips).length ? { clips: strs(o.clips) } : {}),
      ...(str(o.line) ? { line: str(o.line) } : {}), ...(str(o.idea) ? { idea: str(o.idea) } : {}), ...(str(o.purpose) ? { purpose: str(o.purpose) } : {}),
    };
  });
  if (parts.length < 3) errors.push('parts: the arc as at least three parts ({ role, beats, move, clips, line?, idea })');
  parts.forEach((p, i) => {
    if (!p.move) errors.push(`parts[${i}].move is missing`);
    if (!(p.beats > 0)) errors.push(`parts[${i}].beats must be a positive number`);
  });
  if (!str(r.signature) && !shotList) errors.push('signature: the one moment people will remember, and where it is');
  if (!str(r.story)) errors.push('story: the user\'s story, in their words');
  const sg = (r.styleGuide && typeof r.styleGuide === 'object' ? r.styleGuide : undefined) as Record<string, unknown> | undefined;
  const styleGuide: StyleGuide | undefined = sg ? {
    pacing: str(sg.pacing), palette: str(sg.palette), motion: str(sg.motion), doNotCopy: str(sg.doNotCopy),
    ...(str(sg.type) ? { type: str(sg.type) } : {}), ...(str(sg.texture) ? { texture: str(sg.texture) } : {}),
  } : undefined;
  if (styleGuide && (!styleGuide.pacing || !styleGuide.palette || !styleGuide.motion || !styleGuide.doNotCopy)) errors.push('styleGuide: pacing, palette, motion and doNotCopy, each in concrete words');
  if (errors.length) return { ok: false, errors };
  return {
    ok: true,
    treatment: {
      story: str(r.story), concepts, chosen, tone, heroes: strs(r.heroes), parts, signature: str(r.signature),
      textStyles: strs(r.textStyles), transitions: strs(r.transitions), effects: strs(r.effects), graphics: strs(r.graphics),
      ...(str(r.look) ? { look: str(r.look) } : {}), ...(r.quoteUser === true ? { quoteUser: true } : {}), ...(styleGuide ? { styleGuide } : {}),
      ...(shotList ? { shotList: true } : {}), ...(parseBrief(r.brief) ? { brief: parseBrief(r.brief)! } : {}),
    },
  };
}

/**
 * RS-1230: the treatment as the user reads it at the approval gate, before anything is built: the concept, the tone,
 * each part with its seconds on the song and why it is there, the hero shots and the signature. Written by code so the
 * card shows what was sent, not the agent's retelling of it.
 */
export function treatmentCard(t: Treatment, bpm?: number): string {
  const beatSec = bpm ? 60 / bpm : 0.5;
  const concept = t.concepts[t.chosen];
  let at = 0;
  const parts = t.parts.map((p, i) => {
    const from = at;
    at += p.beats * beatSec;
    const bits = [p.line ? `"${p.line}"` : '', p.purpose ?? p.idea ?? ''].filter(Boolean).join(': ');
    return `${i + 1}. ${from.toFixed(1)}-${at.toFixed(1)} s · ${p.role} · ${p.move}${bits ? ` · ${bits}` : ''}`;
  });
  const kit = [...t.textStyles, ...t.transitions, ...t.effects, ...t.graphics, ...(t.look ? [`look ${t.look}`] : [])];
  return [
    `**${concept?.name ?? 'Concept'}** (${t.tone}, about ${at.toFixed(0)} s): ${concept?.idea ?? ''}`,
    ...parts,
    `Signature: ${t.signature}`,
    ...(t.heroes.length ? [`Hero shots: ${t.heroes.join(', ')}`] : []),
    ...(t.brief?.mustUse?.length ? [`Must use: ${t.brief.mustUse.join(', ')}`] : []),
    ...(t.brief?.useAll ? ['Use all the clips: every clip of a second or more is cast'] : []),
    ...(kit.length ? [`Kit: ${kit.join(', ')}`] : []),
    `Other idea: ${t.concepts.filter((_, i) => i !== t.chosen).map((c) => `${c.name} (${c.idea})`).join('; ')}`,
  ].join('\n');
}

/** Every catalogue id the treatment names (its parts' moves and its kit). */
export function treatmentIds(t: Treatment): string[] {
  return [...new Set([...t.parts.map((p) => p.move), ...t.textStyles, ...t.transitions, ...t.effects, ...t.graphics, ...(t.look ? [t.look] : [])])];
}

const words = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').split(/[^\p{L}\p{N}']+/u).filter(Boolean);

/** Kit items whose voice fights the tone, as "id" list. */
export function toneClashes(tone: Tone, ids: readonly string[]): string[] {
  const avoid = new Set(TONE_KIT[tone].avoid);
  return ids.filter((id) => avoid.has(id));
}

export interface TreatmentContext {
  clips: readonly ShotLogClip[];
  fps: number;
  /** phraseBeats: reel beats where a 4-bar phrase starts (RS-1268), so the titles are planned where the build allows them */
  song?: { bpm?: number; beatsFor18s?: number; dropAtBeat?: number; phraseBeats?: readonly number[]; payoffAtBeat?: number; reelSections?: string };
  reference?: ReferenceProfile;
  /** RS-1239: a promo reel's brand kit: its words count as the user's, and the reel ends asking for its one action */
  brand?: { name: string; words: string; action?: string };
  /** RS-1240: clock times the clips were filmed at ("#3 4:12 am"), for time labels that are true */
  clock?: boolean;
  /** RS-1271 (1): the moves of the project's earlier reels, the last reel last */
  history?: ReadonlyArray<readonly string[]>;
  /** RS-1275: the user's taste rules, from every reel they made */
  taste?: readonly TasteRule[];
  /** 2026-12-08: what the footage can carry (stage 1's footageFit) */
  fit?: readonly FitLine[];
}

const STOP = new Set(['the', 'a', 'an', 'and', 'of', 'to', 'it', 'is', 'in', 'on', 'we', 'they', 'that', 'this', 'their', 'our', 'viewer', 'viewers', 'see', 'sees', 'now', 'knows', 'know', 'feel', 'feels']);
/** Two purposes say the same thing when most of their words match. */
export function samePurpose(a: string, b: string): boolean {
  const wa = new Set(words(a).filter((w) => !STOP.has(w))), wb = new Set(words(b).filter((w) => !STOP.has(w)));
  if (!wa.size || !wb.size) return a.trim().toLowerCase() === b.trim().toLowerCase();
  const shared = [...wa].filter((w) => wb.has(w)).length;
  return shared / Math.min(wa.size, wb.size) >= 0.7;
}

const clipOf = (ref: string, clips: readonly ShotLogClip[]) => {
  const m = /^#(\d+)(?:@([\d.]+))?$/.exec(ref.trim());
  const clip = m ? clips.find((c) => c.n === Number(m[1])) : undefined;
  return clip ? { clip, at: Number(m![2] ?? 0) } : undefined;
};

/**
 * RS-1249: a brief written as a shot list (the kind other AI editors take): three or more timed shots ("0.0-3.0s",
 * "8.0–9.5s", "14.0s"). The user has made the creative calls; the director builds it as written.
 */
export function isShotList(story: string): boolean {
  const ranges = story.match(/\b\d{1,3}(?:[.:]\d{1,2})?\s*(?:s|sec)?\s*[-–—]\s*\d{1,3}(?:[.:]\d{1,2})?\s*(?:s|sec)\b/gi) ?? [];
  return ranges.length >= 3;
}

/** What still matters in a shot list: catalogue mistakes, unreadable lines, too many typefaces and what no clip shows. */
const SHOT_LIST_KEEPS = [/^not in the catalogue/, /text styles$/, /^part \d+: ".*" is \d+ words in/, /^the story names ".*" and no clip seems to show it/];

/** Titled parts (after the hook) that would start off a 4-bar phrase or the drop, with where titles can go instead. */
export function phraseTitles(t: Pick<Treatment, 'parts'>, song: TreatmentContext['song']): TreatmentFinding | undefined {
  const total = t.parts.reduce((s, p) => s + p.beats, 0);
  const inside = (song?.phraseBeats ?? []).filter((b) => b > 0 && b < total);
  if (!inside.length) return undefined;
  const allowed = [...new Set([...inside, ...(song?.dropAtBeat !== undefined && song.dropAtBeat > 0 && song.dropAtBeat < total ? [song.dropAtBeat] : [])])].sort((a, b) => a - b);
  const off: string[] = [];
  let titled = 0;
  let at = 0;
  t.parts.forEach((p, i) => {
    if (i > 0 && p.line?.trim()) { titled += 1; if (!allowed.includes(at)) off.push(`part ${i} "${p.line.trim().slice(0, 24)}" on beat ${at}`); }
    at += p.beats;
  });
  if (!off.length) return undefined;
  const where = `beat${allowed.length > 1 ? 's' : ''} ${allowed.join(', ')}`;
  const fit = titled > allowed.length ? `; only ${allowed.length} line${allowed.length > 1 ? 's' : ''} after the hook fit${allowed.length > 1 ? '' : 's'}, so keep the ones that start a new place and give the others no line` : '';
  return { issue: `the build refuses a new line off a 4-bar phrase: ${off.slice(0, 4).join(', ')}`, fix: `start each part with a line on ${where} (the hook's line starts at 0) by moving beats between parts${fit}` };
}

export function checkTreatment(t: Treatment, ctx: TreatmentContext): TreatmentFinding[] {
  const found = checkTreatmentAll(t, ctx);
  // RS-1249: the user's own structure, lengths, moves and lines are not ours to second-guess
  return t.shotList ? found.filter((f) => SHOT_LIST_KEEPS.some((re) => re.test(f.issue))) : found;
}

function checkTreatmentAll(t: Treatment, ctx: TreatmentContext): TreatmentFinding[] {
  const out: TreatmentFinding[] = [];
  const beatSec = ctx.song?.bpm ? 60 / ctx.song.bpm : 0.5;
  const unknown = treatmentIds(t).filter((id) => !catalogKind(id));
  if (unknown.length) out.push({ issue: `not in the catalogue: ${unknown.join(', ')}`, fix: 'use ids from the menu in the skill (or a custom id you made with reels_custom_shader / reels_custom_graphic)' });
  const kinds = (k: string) => treatmentIds(t).filter((id) => catalogKind(id) === k);
  // the voice
  const clashes = toneClashes(t.tone, [...t.parts.map((p) => p.move), ...t.textStyles, ...t.transitions, ...t.effects, ...t.graphics]);
  if (clashes.length) {
    const prefer = TONE_KIT[t.tone].prefer.filter((id) => catalogKind(id) !== 'move').slice(0, 10);
    out.push({ issue: `${clashes.join(', ')} fight the ${t.tone} tone (they read as ${t.tone === 'royal' || t.tone === 'emotional' || t.tone === 'calm' ? 'cheap or childish' : 'off-key'} here)`, fix: `swap them for what suits ${t.tone}: ${prefer.join(', ')}` });
  }
  if (new Set(kinds('style')).size > 3 || t.textStyles.length > 3) out.push({ issue: `${t.textStyles.length} text styles`, fix: 'two typefaces, three at most: one for the voice, one for the title or punchline' });
  if (!t.textStyles.length && t.parts.some((p) => p.line)) out.push({ issue: 'lines with no text styles chosen', fix: 'pick one or two styles that fit the tone' });
  // the arc
  const total = t.parts.reduce((s, p) => s + p.beats, 0);
  const seconds = total * beatSec;
  // RS-1243: a promo reel tells a little story and ends on a held card: about 27 s (Kino's better cut ran 30 s, ours 17.5 s)
  // RS-1247: with 16+ videos a promo has the footage for about 36 s (the Torna promo used 21 of 26 clips in 21 s); without
  // a song the target is counted on the 0.5 s clock
  const videos = ctx.clips.filter((c) => c.kind === 'video').length;
  const promoScale = ctx.brand ? (videos >= 16 ? 2 : 1.5) : 1;
  const base = ctx.song?.beatsFor18s ?? (ctx.brand ? Math.round(18 / beatSec) : 0);
  const target = base ? Math.round((base * promoScale) / 4) * 4 : 0;
  // RS-1267: a length the user asked for replaces our target
  const b = t.brief;
  const want = b?.seconds ?? (b?.songTo !== undefined && b.songFrom !== undefined ? b.songTo - b.songFrom : undefined);
  const slack = Math.max(1, beatSec);
  if (want !== undefined && Math.abs(seconds - want) > slack) {
    out.push({ issue: `the arc is ${total} beats (${seconds.toFixed(1)} s), the brief asks for ${want.toFixed(1)} s`, fix: `make the parts add up to ${Math.round(want / beatSec)} beats` });
  } else if (b?.maxSeconds !== undefined && seconds > b.maxSeconds + 0.05) {
    out.push({ issue: `the arc is ${total} beats (${seconds.toFixed(1)} s), over the brief's ${b.maxSeconds} s`, fix: `make the parts add up to at most ${Math.floor(b.maxSeconds / beatSec)} beats` });
  } else if (b?.minSeconds !== undefined && seconds < b.minSeconds - 0.05) {
    out.push({ issue: `the arc is ${total} beats (${seconds.toFixed(1)} s), under the brief's ${b.minSeconds} s`, fix: `make the parts add up to at least ${Math.ceil(b.minSeconds / beatSec)} beats` });
  } else if (want === undefined && b?.maxSeconds === undefined && b?.minSeconds === undefined && target && (total < target * (ctx.brand ? 0.8 : 0.6) || total > target * (ctx.brand ? 1.3 : 1.6))) {
    out.push({ issue: `the arc is ${total} beats (${seconds.toFixed(1)} s)`, fix: `aim near ${target} beats (about ${Math.round(target * beatSec)} s) unless the user asked for a length` });
  }
  const plain = t.parts.filter((p) => PLAIN_MOVES.has(p.move)).length;
  const distinct = new Set(t.parts.map((p) => p.move)).size;
  if (t.parts.length >= 4 && (plain > t.parts.length / 2 || distinct < 3)) {
    out.push({ issue: `${plain} of ${t.parts.length} parts are plain cuts or holds (${distinct} different moves): it will look like every phone edit`, fix: 'give the build, the drop and the ending their own moves (break-in, zoom-punch, velocity, strips-reveal, cards-finale, photo-3d, split...) and keep plain cuts for the journey' });
  }
  const twice = t.parts.findIndex((p, i) => i > 0 && p.move === t.parts[i - 1]!.move);
  if (twice > 0) out.push({ issue: `parts ${twice - 1} and ${twice} are both ${t.parts[twice]!.move}`, fix: 'never the same move twice in a row: merge them into one, or give one its own move (zoom-punch, photo-3d, break-in, a cut of 1-2 beats)' });
  if (!t.transitions.length && t.parts.length >= 4) out.push({ issue: 'no transitions in the kit', fix: `choose one family of 1-3 that suits ${t.tone} (they mark the hook, the drop and the change of place, not every cut)` });
  if (!t.parts.some((p) => SIGNATURE_MOVES.has(p.move)) && !t.effects.length) out.push({ issue: `no signature move or effect in the arc ("${t.signature}" is not built from anything)`, fix: 'make the signature a move (velocity, photo-3d, freeze-intro, strips-reveal, match-cut) or one effect timed to the drop' });
  // the hook: the first second decides if people stay
  const hook = t.parts[0]!;
  const hookSec = hook.beats * beatSec;
  const hookWords = hook.line ? words(hook.line).length : 0;
  if (hookSec > 3.5 && PLAIN_MOVES.has(hook.move)) out.push({ issue: `the hook is ${hookSec.toFixed(1)} s of one ${hook.move}`, fix: 'open in under 2-3 s with movement or a reveal (strips-reveal, flash-cuts, a moving hero shot), and put the setup line on that' });
  if (!hookWords && (t.story.trim() || ctx.brand)) out.push({ issue: 'the hook has no words', fix: 'most people scroll with the sound off: put 2-5 words on the first second (the sharpest part of their story, a question it raises, or the payoff it promises), big and centred' });
  // RS-1245: a lively reel opens on a burst of shots. Our Pune Trekkers promo opened on one 360 shot held 1.9 s (motion
  // per second 6 and 4) where Kino's cut five shots in 2.5 s (13-19): the first seconds were the calmest of the reel.
  const LIVELY = new Set(['hype', 'epic', 'playful', 'funny']);
  const BURST = new Set(['flash-cuts', 'zoom-punch', 'strips-reveal', 'velocity', 'speed-ramp', 'rewind', 'match-cut', 'freeze-intro']);
  const slowOpen = /\bslow(ly)?\b|build-?up|cinematic/i.test(t.story);
  if ((ctx.brand || LIVELY.has(t.tone)) && !slowOpen && !BURST.has(hook.move) && (hook.clips?.length ?? 0) < 3) {
    const shotsN = Math.max(1, hook.clips?.length ?? 1);
    out.push({ issue: `the hook is ${shotsN} shot${shotsN === 1 ? '' : 's'} of ${hook.move} for ${hookSec.toFixed(1)} s in a ${ctx.brand ? 'promo' : t.tone} reel`, fix: 'open on a burst: flash-cuts or zoom-punch through 4-5 of the best moving shots (every 0.5-1 beat) under the hook line for about 2 s, then let the build breathe' });
  }
  // RS-1271 (4): a hook of several shots teases the whole trip. Four app runs of the Goa brief opened on the road trip and
  // the beach and never showed the pool or the club; the plan's `hook` rule only holds the plan to what this promises.
  const spanFinding = hookSpanFinding(t.parts, (ref) => clipOf(ref, ctx.clips)?.clip.n);
  if (spanFinding) out.push(spanFinding);
  // RS-1289: five tests on the hook's words (the user's own words are theirs to keep)
  const hookScore = t.quoteUser ? undefined : hookFinding(hook.line, `${t.story}\n${ctx.brand ? `${ctx.brand.name}\n${ctx.brand.words}` : ''}`);
  if (hookScore && hookWords <= 7) out.push(hookScore);
  const bait = baitFinding(t.parts.map((p) => p.line));
  if (bait) out.push(bait);
  if (hookWords > 7) out.push({ issue: `the hook line is ${hookWords} words`, fix: 'open on 2-5 words (the sharpest part of their sentence); put the rest of it in the next part' });
  const first = hook.clips?.[0] ? clipOf(hook.clips[0], ctx.clips) : undefined;
  if (first && hook.move === 'hold' && motionAt(first.clip, first.at, ctx.fps, ctx.clips) === 'still') {
    const moving = ctx.clips.filter((c) => c.kind === 'video' && c.features && motionAt(c, c.seconds / 2, ctx.fps, ctx.clips) === 'moving').slice(0, 4).map((c) => `#${c.n}`);
    out.push({ issue: `the hook holds a still moment (${hook.clips![0]})`, fix: `open on movement${moving.length ? ` (${moving.join(', ')} move)` : ''}, or keep this shot under 1.5 s` });
  }
  // RS-1245: parts of one length tick like a metronome (11 parts of 4 beats in the agent's promo); Kino's ran 0.5 s shots
  // in the hook, 1.5-3 s in the story and a long held card
  if (t.parts.length >= 6) {
    const counts = new Map<number, number>();
    for (const p of t.parts) counts.set(p.beats, (counts.get(p.beats) ?? 0) + 1);
    const [len, n] = [...counts].sort((a, b) => b[1] - a[1])[0]!;
    if (n / t.parts.length >= 0.75) out.push({ issue: `${n} of ${t.parts.length} parts are ${len} beats long: the reel ticks like a metronome`, fix: 'vary the lengths with the story: a short burst for the hook, 2 beats for quick beats of the day, 6-8 for the payoff view and the proof, a long held ending; keep part changes on bar lines where the song asks for it' });
  }
  // RS-1247: a reel that is fast end to end has no drop. The Torna promo cut every 0.5-1 s from the first frame to the
  // card (four zoom-punch parts, flash-cuts and flash transitions): the drop at the top hit no harder than the climb.
  const PUNCH = new Set(['flash-cuts', 'zoom-punch', 'velocity', 'speed-ramp']);
  const flashes = t.parts.filter((p) => p.move === 'flash-cuts').length;
  if (flashes > 1) out.push({ issue: `${flashes} parts are flash-cuts`, fix: 'flash-cuts once, on the drop (2-4 beats); a hook burst uses zoom-punch' });
  const punches = t.parts.filter((p) => PUNCH.has(p.move)).length;
  // RS-1270: the limit is the number the fix names (3 of 6 was refused under "two or three at most"), and the fix names
  // the picture moves too: "the rest on cuts and holds" sent the plan into the build's plain rule (at most half)
  const punchLimit = Math.max(t.parts.length >= 6 ? 3 : 2, Math.round(t.parts.length / 3));
  if (t.parts.length >= 5 && punches > punchLimit) {
    out.push({ issue: `${punches} of ${t.parts.length} parts are punch moves (${t.parts.filter((p) => PUNCH.has(p.move)).map((p) => p.move).join(', ')})`, fix: `${punchLimit} at most here: the hook and the drop${punchLimit > 2 ? ' and one hit later' : ''}; the other parts on cuts and holds, with one or two picture moves among them (split, break-in, photo-3d, freeze-intro, match-cut, pip) so no more than half the reel is plain cuts and holds` });
  }
  let dropAt = -1;
  if (ctx.song?.dropAtBeat !== undefined) { let at = 0; dropAt = t.parts.findIndex((p) => { const hit = ctx.song!.dropAtBeat! < at + p.beats; at += p.beats; return hit; }); }
  if (dropAt < 0) dropAt = t.parts.findIndex((p) => p.role === 'drop');
  if (dropAt > 1) {
    const before = t.parts.slice(1, dropAt);
    const beats = before.reduce((n, p) => n + p.beats, 0);
    const shots = before.reduce((n, p) => n + Math.max(1, p.clips?.length ?? 1), 0);
    const shotSec = (beats * beatSec) / shots;
    if (before.every((p) => PUNCH.has(p.move)) || shotSec < 1.5) {
      out.push({ issue: `before the drop (parts 1-${dropAt - 1}) a shot lasts ${shotSec.toFixed(1)} s: as fast as the drop, so the drop does not land`, fix: `let the build breathe: 2-3 s shots (cut with every ${Math.round(2 / beatSec)}-${Math.round(3 / beatSec)}, or a hold), no punch moves, so part ${dropAt} is the first fast part` });
    }
  }
  // RS-1245: a big line needs one clean picture under it; "~2,300 TREKKERS" sat on a split grid filling tile by tile
  const BUSY = new Set(['split', 'break-in', 'postcard-band', 'photo-stack', 'cards-finale', 'strips-reveal', 'film-strip', 'pip']);
  const busy = t.textStyles.some((x) => ['punch-caps', 'slam', 'big-title', 'type-stack'].includes(x)) ? t.parts.map((p, i) => (p.line && BUSY.has(p.move) && p.role !== 'hook' ? i : -1)).filter((i) => i >= 0) : [];
  if (busy.length) out.push({ issue: `part${busy.length > 1 ? 's' : ''} ${busy.join(', ')} put${busy.length > 1 ? '' : 's'} a big line over a multi-picture move (${busy.map((i) => t.parts[i]!.move).join(', ')})`, fix: 'a big line reads on one full-frame shot: use cut, zoom-punch or hold under it, and keep grids and collages for parts without words' });
  // the drop
  if (ctx.song?.dropAtBeat !== undefined) {
    let at = 0;
    const k = t.parts.findIndex((p) => { const hit = ctx.song!.dropAtBeat! >= at && ctx.song!.dropAtBeat! < at + p.beats; at += p.beats; return hit; });
    const part = t.parts[k];
    let start = 0; for (let i = 0; i < k; i += 1) start += t.parts[i]!.beats;
    if (part && (!PEAK_MOVES.has(part.move) || Math.abs(start - ctx.song.dropAtBeat) > 1)) {
      out.push({ issue: `the drop is beat ${ctx.song.dropAtBeat}; it lands ${start === ctx.song.dropAtBeat ? 'on' : 'inside'} part ${k} (${part.move})`, fix: `make a part start on beat ${ctx.song.dropAtBeat} with a peak move (velocity, zoom-punch, flash-cuts, speed-ramp, strips-reveal) and a drop-timed effect` });
    }
  }
  // RS-1279: the payoff on the song's chorus or drop (when the drop check above did not already say it)
  const payoffFinding = payoffOffSong(t, ctx.song);
  if (payoffFinding) out.push(payoffFinding);
  // RS-1267/1268: the build refuses a new title off a 4-bar phrase (validatePlan's `phrase` rule), which cost every
  // trek run a turn (2026-11-07/08: "early start" on beat 4 with phrases on 12 and 28). Said here, the plan is written
  // right the first time: where the titles may start, and how many of them fit.
  const phraseFinding = phraseTitles(t, ctx.song);
  if (phraseFinding) out.push(phraseFinding);
  // reading speed
  t.parts.forEach((p, i) => {
    const n = p.line ? words(p.line).length : 0;
    if (n && n / (p.beats * beatSec) > 3) out.push({ issue: `part ${i}: "${p.line}" is ${n} words in ${(p.beats * beatSec).toFixed(1)} s`, fix: i === 0 ? 'give the hook more beats, or drop a second line at 0.8-1.3 s (a 2-beat first section with line 1, line 2 on the next); keep what makes it a hook (a question it leaves, someone it speaks to, a tension word or number): the plan is scored again' : 'fewer words or more beats (about 3 words a second at most)' });
  });
  // the user's words
  // RS-1243: a promo reel is copywriting: lines of the director's own, but every number and claim from the page or the user
  if (ctx.brand) {
    const known = `${t.story} ${ctx.brand.words}`;
    const numbers = t.parts.flatMap((p) => (p.line ?? '').match(/\d[\d,.]*\+?%?/g) ?? []).filter((n) => !known.includes(n.replace(/[+%]$/, '')) && !(ctx.clock && /^\d{1,2}[:.]\d{2}$/.test(n)));
    if (numbers.length) out.push({ issue: `numbers the page and the user never gave: ${[...new Set(numbers)].join(', ')}`, fix: 'use only the brand kit\'s facts and the user\'s numbers; clock times only from the log\'s "filmed" times' });
    const bare = t.parts.map((p, i) => (p.line || p.role === 'ending' ? -1 : i)).filter((i) => i >= 0);
    if (bare.length) out.push({ issue: `part${bare.length > 1 ? 's' : ''} ${bare.join(', ')} carr${bare.length > 1 ? 'y' : 'ies'} no line`, fix: 'a promo reel has a short punch-caps line on every part (one beat of the story each: the problem, the alternative, the day, a joke, the payoff, the proof, the price, the ask); a part with nothing to say is cut' });
  }
  if (t.quoteUser && !ctx.brand) {
    // RS-1239/1240: a promo reel's page and the clips' own filming times are the user's words too
    const said = new Set([...words(t.story), ...(ctx.clock ? ['am', 'pm', 'day'] : [])]);
    const added = t.parts.flatMap((p) => (p.line ? words(p.line).filter((w) => !said.has(w)) : []));
    if (added.length) out.push({ issue: `words the user did not write: ${[...new Set(added)].join(', ')}`, fix: 'they asked for their own words: quote their phrases as written (trim, never reword)' });
  } else if (!ctx.brand) {
    // RS-1271 (2): the director writes the lines; the brief is what the footage holds, not on-screen copy
    const copied = t.parts.flatMap((p, i) => { const run = p.line ? copiedRun(p.line, t.story) : undefined; return run ? [`part ${i} "${p.line}" copies "${run}"`] : []; });
    if (copied.length) out.push({ issue: `lines copied from the brief: ${copied.slice(0, 4).join('; ')}`, fix: COPY_FIX });
    // names and numbers stay the user's: a line may not invent a fact
    const numbers = t.parts.flatMap((p) => (p.line ?? '').match(/\d[\d,.]*\+?%?/g) ?? []).filter((n) => !t.story.includes(n.replace(/[+%]$/, '')) && !(ctx.clock && /^\d{1,2}[:.]\d{2}$/.test(n)));
    if (numbers.length) out.push({ issue: `numbers the user never gave: ${[...new Set(numbers)].join(', ')}`, fix: 'write the line without them, or use only the user\'s numbers (clock times only from the log\'s "filmed" times)' });
  }
  // RS-1218: every part earns its place; a part that only repeats the one before is filler
  const aimless = t.parts.map((p, i) => (p.purpose ? -1 : i)).filter((i) => i >= 0);
  if (aimless.length) out.push({ issue: `part${aimless.length > 1 ? 's' : ''} ${aimless.join(', ')} ha${aimless.length > 1 ? 've' : 's'} no purpose`, fix: 'give each part a purpose: what the viewer knows or feels after it that they did not before ("they see the climb is brutal"); a part you cannot say that for does not belong in the reel' });
  t.parts.forEach((p, i) => {
    const prev = t.parts[i - 1];
    if (i > 0 && p.purpose && prev?.purpose && samePurpose(p.purpose, prev.purpose)) out.push({ issue: `parts ${i - 1} and ${i} have the same purpose ("${p.purpose}")`, fix: 'merge them into one part, or give the second something new to show (a turn, a payoff, a new place)' });
  });
  // RS-1221: what the story names and the footage does not show is a question, not a stand-in shot
  for (const m of missingThings(t.story, ctx.clips)) out.push({ issue: `the story names "${m.word}" and no clip seems to show it`, fix: 'ask the user before planning; never put that line over a shot of something else', ask: missingThingQuestion(m) });
  // RS-1271 (1): the last reel's moves again, or the stock arc every brief got
  {
    const people = ctx.clips.some((c) => (c.features?.windows ?? []).some((w) => (w.face ?? 0) > 0.01) || ['people', 'portrait', 'posing', 'laughing', 'celebrating'].some((tag) => ((c.tags?.scores as Record<string, number> | undefined)?.[tag] ?? 0) >= 0.18));
    const v = varietyFinding(t.parts.map((p) => p.move), ctx.history ?? [], { people, photos: ctx.clips.some((c) => c.kind === 'image') });
    if (v) out.push(v);
  }
  // RS-1275: the kit uses something a rule of the user's says no to
  for (const b of tasteBreaks(ctx.taste ?? [], treatmentIds(t))) out.push({ issue: `${b.id} is in the kit and the user said "${b.rule.rule}"${b.rule.reason ? ` (${b.rule.reason})` : ''}`, fix: `leave ${b.id} out, or keep it only where the rule does not reach` });
  // RS-1271 (5): the story names a group and the arc never shows them together where it counts
  if (NAMES_A_GROUP.test(t.story) && ctx.clips.some((c) => c.tags)) {
    const groups = ctx.clips.filter((c) => c.tags && ((c.tags.scores.people ?? 0) >= 0.18 || (c.tags.scores.celebrating ?? 0) >= 0.18)).map((c) => c.n);
    const ends = [t.parts[0]!, t.parts[t.parts.length - 1]!].flatMap((p) => (p.clips ?? []).map((r) => clipOf(r, ctx.clips)?.clip.n));
    if (groups.length && !ends.some((n) => n !== undefined && groups.includes(n))) {
      out.push({ issue: `the story names "${NAMES_A_GROUP.exec(t.story)![1]}" and neither the hook nor the ending shows them together`, fix: `put a group shot in the hook or the ending (${groups.slice(0, 6).map((n) => `#${n}`).join(', ')} show a group); a squad intro (freeze-intro, one per person) or ending on their faces makes it theirs` });
    }
  }
  // RS-1272 (6): a hero or a cast moment the plan rule will refuse as dark (#26@9.6 at exposure 0.05 was a hero in both runs)
  {
    const dark: string[] = [];
    for (const ref of new Set([...t.heroes, ...t.parts.flatMap((p) => p.clips ?? [])])) {
      const hit = clipOf(ref, ctx.clips);
      const f = hit?.clip.features;
      if (!hit || !f?.windows.length || !/@/.test(ref) || nightClip(f)) continue;
      const frame = Math.round(hit.at * ctx.fps);
      const stretch = stretchOf(f, frame, Math.round(ctx.fps));
      if (!stretch || stretch.exposure >= UNSEEN_EXPOSURE) continue;
      const lit = betterStretch(f, Math.round(ctx.fps), 0.6 * stretch.sharpness + 0.4 * stretch.exposure);
      dark.push(`${ref} (exposure ${stretch.exposure.toFixed(2)}${lit ? `; #${hit.clip.n}@${Math.round((lit.inFrame / ctx.fps) * 10) / 10} is lit` : ''})`);
    }
    if (dark.length) out.push({ issue: `nearly black moments named: ${dark.slice(0, 4).join(', ')}`, fix: 'name the lit moment of that clip, or another clip: the build refuses a dark moment' });
  }
  // RS-1217: a reference the agent was given is studied before it is followed
  if (ctx.reference && !t.styleGuide) out.push({ issue: `there is a reference reel (${ctx.reference.name}) and no styleGuide`, fix: 'write styleGuide from its measurements and sheet: pacing (seconds or beats a shot), palette (its colours in words), type, motion (snap, glide, hold), texture, and doNotCopy (its subjects, words and logos)' });
  // RS-1239: a promo reel asks for one thing at the end, and says who made it
  if (ctx.brand) {
    if (!t.graphics.includes('cta-card')) out.push({ issue: `a promo reel for ${ctx.brand.name} with no end card`, fix: `add cta-card to the graphics on the ending: "${ctx.brand.name} / ${ctx.brand.action ?? '<one action from the brand kit>'} / link in bio", about 3 s` });
    if (!t.graphics.includes('handle-tag') && t.parts.length >= 4) out.push({ issue: `nothing names ${ctx.brand.name} until the end`, fix: 'a handle-tag (the @handle or the name) from the part after the hook to the end card' });
  }
  out.push(...kitFindings(t, ctx));
  // who the story names
  if (PERSON.test(t.story) && !t.graphics.includes('annotate') && !t.textStyles.includes('follow-tag') && !t.parts.some((p) => p.move === 'freeze-intro')) {
    out.push({ issue: `the story names "${PERSON.exec(t.story)![1]}" and nothing shows who that is`, fix: 'an annotate arrow labelled with their word on a calm shot of them, a follow-tag, or a freeze-intro' });
  }
  return out;
}

const LOUD_TONES: ReadonlySet<string> = new Set(['hype']);
const PLACES_STORY = /\b(trip|road ?trip|drive|drove|route|journey|travel(?:led|ed)?|visited|went to|places|stops?|from \w+ to \w+)\b/i;
const MAPS = ['map-intro', 'trip-route', 'trek-route', 'route-map', 'boarding-pass'];

/**
 * 2026-12-08: the kit, against the footage and itself. The review of 43 runs found the same kit on almost every reel
 * (punch-caps 66% of lines, zoom-blur 61% of effects, no graphic in 39 of 43, a map never unasked although stage 1 said
 * the GPS fit in 31), and a look stacked on its own effects (halation on the cinematic-travel look washed the sea out).
 */
export function kitFindings(t: Treatment, ctx: Pick<TreatmentContext, 'fit' | 'brand'>): TreatmentFinding[] {
  const out: TreatmentFinding[] = [];
  const offer = (lines: readonly FitLine[]) => lines.slice(0, 3).map((l) => `${l.features.slice(0, 3).join('/')} (${l.fits}: ${l.refs.slice(0, 2).join(' ')})`).join('; ');
  // punch-caps outside a hype or promo reel
  if (t.textStyles.includes('punch-caps') && !LOUD_TONES.has(t.tone) && !ctx.brand && !t.shotList) {
    const own = TONE_KIT[t.tone].prefer.filter((id) => catalogKind(id) === 'style').slice(0, 4);
    out.push({ issue: `punch-caps in a ${t.tone} reel: it is the hype and promo voice, and nearly every reel has had it`, fix: `speak in the ${t.tone} reel's own styles: ${own.join(', ')}` });
  }
  // nothing in the kit uses what this footage is good for
  const fit = (ctx.fit ?? []).filter((l) => !/^GPS/.test(l.fits));
  if (fit.length) {
    const kit = new Set(treatmentIds(t).concat(t.parts.map((p) => p.move)));
    const used = fit.filter((l) => l.features.some((f) => kit.has(f.split(' ')[0]!)));
    if (!used.length) out.push({ issue: 'the kit uses none of what this footage is good for (stage 1\'s footageFit)', fix: `make one of them the signature or the ending: ${offer(fit)}` });
  }
  // a trip across places with GPS, and no map
  const gps = (ctx.fit ?? []).find((l) => /^GPS/.test(l.fits));
  if (gps && PLACES_STORY.test(t.story) && !t.graphics.some((g) => MAPS.includes(g))) {
    out.push({ issue: 'a trip across places, the clips carry GPS, and the reel never shows where', fix: `a map from the clips' GPS: ${gps.features.join(', ')}, 5-8 beats after the hook or as the opener, with the user's place names` });
  }
  // a look already carries these effects: the same effect twice washes the picture out
  const look = t.look ? REEL_LOOKS.find((l) => l.id === t.look) : undefined;
  if (look) {
    const inLook = new Set(look.steps.map((x) => x.assetId.replace(/^builtin:fx-/, '')));
    const twice = t.effects.filter((e) => inLook.has(e));
    if (twice.length) out.push({ issue: `${twice.join(', ')} ${twice.length > 1 ? 'are' : 'is'} already in the ${look.id} look: stacked twice it washes the picture out`, fix: `drop ${twice.join(', ')} from the effects (the look has ${twice.length > 1 ? 'them' : 'it'}), or drop the look` });
  }
  return out;
}

/** What the agent needs to turn a treatment into a plan: the catalogue slice and how to cast and write. */
export const PLAN_BRIEF = [
  'Stage 3: the plan. Turn each part into one or two sections ({ move, beats, clips, text, textStyle, params, transition, effects }); keep the beats of the arc.',
  'A plan is refused once when it breaks a rule: most sections plain cuts or holds, a moment the log marks dark, a reel that ends mid-bar, a landscape shot of people filling a tall frame (give that section fit "whole", or a split in rows), a hold or long cut on a moment where nothing moves (it looks frozen), a line copied from the brief.',
  'Casting: name clips by number in the order the move uses them; start each at its best moment from the shot log ("#5@12"); the hook and the drop get the moving, sharp moments, the ending the most beautiful one; never the same moment in neighbouring sections; leave a shot\'s length after its start.',
  'Words: write the lines yourself (a hook that makes people stay, a joke, a claim or a kicker, in the voice of the tone); never copy three words of the brief in a row (the build refuses it once) unless the user asked for their own words (quoteUser) or quoted them; names, places and numbers only as they gave them; one line per section at most, 3 words a second at most; keep to the kit styles (a place, a number or a punchline may take its own); style params go in the section\'s params.',
  'The drop gets everything at once: the peak move, a drop-timed effect and its hit; the section before it may build. Transitions from your kit only where something changes (the hook, the drop, a new place, the ending).',
  'Effects move with the song: timing beat/drop/build/fade at strength 0.5-0.8, region background to keep a person natural.',
  'Graphics from the treatment on calm shots: annotate on a hold or slow cut where the person is clear (who: front/back/left/right/middle as seen on the sheet).',
  'Pace with the song\'s energy line: longer shots on quiet bars, faster as it builds, the fastest on loud bars; part changes on a bar line. One moment heard over the song (naturalSound under or solo) when the log has a shout, a splash or a line said; loop true when the last shot can hand back to the first.',
  'Then call reels_director_build with the plan.',
].join('\n');
