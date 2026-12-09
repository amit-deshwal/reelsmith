// RS-1267: the plan checked against the brief before anything touches the draft. The build used to find a wrong
// length, a cut off the beat or a line under Instagram's buttons only in the critique after a full build and a frame
// render, and spent a fix round on it. These rules are deterministic and need no clip analysis beyond the shot log:
// the brief's song window and length, cuts on whole beats, the shots the user asked for, no shot under 0.5 s outside
// a flash run, lines placed inside the safe area, and no shot shown twice (the same moment, or a near-identical clip).
import type { ReelPlan } from '../../../shared/reelsmith/directorPlan';
import { RATIO_SIZES } from '../../../shared/reelsmith/ratios';
import { groupNearDuplicates, type ClipFeatures } from '../assembler/scoring';
import { safeAreaFor } from '../safeZone';
import { moveById } from './moves';
import { UNSEEN_EXPOSURE, betterStretch, nightClip, stretchOf } from './pickAudit';
import { LONG_SHOT_SEC, LIVELY_MOTION, STILL_MOTION, STILL_TONES, liveliestStart, meanMotion } from './stillShots';
import { COPY_FIX, copiedRun } from './copyLines';
import { freshMoves, repeatsLast } from './moveVariety';
import { HOOK_LINE2_BY_SEC, planHookViolations } from './hookCheck';

export { UNSEEN_EXPOSURE };

/** What the user's brief fixes, written by the agent in the treatment (or passed to reels_validate_plan). */
export interface PlanBrief {
  /** the reel's length the user asked for ("a 15 s reel"), within a beat or a second */
  seconds?: number;
  minSeconds?: number;
  /** "under 20 s" */
  maxSeconds?: number;
  /** the part of the song the user named ("from 0:45 to 1:05"), in the song's own seconds */
  songFrom?: number;
  songTo?: number;
  /** shots the user asked for ("#3", "#5@12" or an assetId) */
  mustUse?: string[];
  /** RS-1273 (1): "use all my clips": every clip a second or longer must be cast */
  useAll?: boolean;
}

export const PLAN_RULES = ['length', 'beats', 'must-use', 'short-shot', 'safe-zone', 'duplicate', 'phrase', 'plain', 'dark', 'bar', 'crop', 'still', 'copy', 'repeat', 'transition', 'hook', 'group', 'hook-words', 'bait', 'hook-fit'] as const;
export type PlanRule = (typeof PLAN_RULES)[number];

export interface PlanViolation { rule: PlanRule; sections?: number[]; issue: string; fix: string }

export interface ValidateInput {
  plan: ReelPlan;
  brief?: PlanBrief;
  /** the song's tempo (no beat rules without one) */
  bpm?: number;
  /** the numbered clip list: n (the "#n"), its length and its features (for near-identical clips) */
  clips: ReadonlyArray<{ n: number; seconds: number; features?: ClipFeatures | null; shape?: 'portrait' | 'landscape' | 'square'; /** the clip shows people (its shot tags, or a face found) */ people?: boolean; /** RS-1271 (5): its shot tags say a group of people (undefined: not tagged) */ group?: boolean; /** too small to fill the frame: the build shows it whole over a blur */ soft?: boolean }>;
  /** the rate the clip features count frames at (the timeline's; default 30) */
  fps?: number;
  /** "#n", "#n@t" or an assetId → its list number */
  clipNumber: (ref: string) => number | undefined;
  /** RS-1268: the song's beat grid (song seconds), for the phrase rule; no phrase rule without it */
  songGrid?: SongBeatGrid;
  /** RS-1271: the user's story (the treatment's), for the copy rule; quoteUser when they asked for their words as the lines */
  story?: string;
  quoteUser?: boolean;
  /** RS-1271 (1): the moves of the project's earlier reels, the last reel last */
  history?: ReadonlyArray<readonly string[]>;
  /** RS-1271 (4): the treatment's parts (their clips), for the hook rule */
  treatmentParts?: ReadonlyArray<{ clips?: readonly string[] }>;
  /** RS-1289: names the hook may speak to (the story, and a promo's brand name and words); set to score the hook's words */
  hookContext?: string;
}

/** RS-1271 (5): a story that names a group of people ("the boys", "my gang", "with friends"). */
export const NAMES_A_GROUP = /\b(boys|guys|gang|squad|crew|friends|girls|bros|homies|buddies|family|team|cousins)\b/i;

export interface SongBeatGrid { beatTimesSec: readonly number[]; downbeatIndex: number; beatsPerBar?: number; dropSec?: number }

/** Bars in a phrase: big changes (a new title, a new place) land every four bars from the first strong beat. */
export const PHRASE_BARS = 4;

/**
 * RS-1268: the reel beats where a 4-bar phrase starts, and the drop's reel beat, counted the way the build counts
 * them (assembleDirector's songStart and beatClock: beat 0 is the song start; when the first beat comes more than
 * 20 ms after it, that beat is reel beat 1).
 */
export function reelPhraseBeats(grid: SongBeatGrid, musicStart: ReelPlan['musicStart'], reelBeats: number): { phrases: number[]; drop?: number } {
  const t = grid.beatTimesSec;
  if (t.length < 2 || !Number.isInteger(grid.downbeatIndex) || grid.downbeatIndex < 0 || grid.downbeatIndex >= t.length) return { phrases: [] };
  const startSec = typeof musicStart === 'number' ? musicStart : musicStart === 'fromStart' ? 0 : t[grid.downbeatIndex]!;
  const startIdx = t.findIndex((x) => x >= startSec - 1e-3);
  if (startIdx < 0) return { phrases: [] };
  const shift = t[startIdx]! - startSec > 0.02 ? 1 : 0;
  const reelBeat = (i: number) => i - startIdx + shift;
  const stride = PHRASE_BARS * (grid.beatsPerBar ?? 4);
  const phrases: number[] = [];
  for (let i = grid.downbeatIndex + Math.max(0, Math.ceil((startIdx - grid.downbeatIndex) / stride)) * stride; i < t.length && reelBeat(i) <= reelBeats; i += stride) phrases.push(reelBeat(i));
  let drop: number | undefined;
  if (grid.dropSec !== undefined && grid.dropSec >= startSec) {
    const k = t.reduce((best, x, i) => (Math.abs(x - grid.dropSec!) < Math.abs(t[best]! - grid.dropSec!) ? i : best), startIdx);
    if (reelBeat(k) > 0 && reelBeat(k) < reelBeats) drop = reelBeat(k);
  }
  return { phrases, ...(drop !== undefined ? { drop } : {}) };
}

/** Moves made of bursts: their half-beat shots are the point. */
export const FLASH_RUN_MOVES = new Set(['flash-cuts', 'zoom-punch', 'match-cut']);
/** The plain moves: a reel made mostly of these looks like every other phone edit. */
export const PLAIN_MOVES = new Set(['cut', 'hold', 'black']);
/** Moves that place each shot in a window of its own, where a landscape picture is not cropped to a sliver. */
const WINDOW_MOVES = new Set(['split', 'pip', 'compare', 'cards-finale', 'postcard-band', 'film-strip', 'photo-stack', 'black']);
/**
 * RS-1272 (5): moves with no full-frame footage at their cuts (their pictures sit in tiles, cards or prints over a
 * background), so a transition into or out of them has nothing to blend and the build leaves a plain cut. Checked
 * against the assembler in assembleDirector.verify.ts.
 */
export const NO_EDGE_MOVES = new Set(['split', 'photo-stack', 'compare', 'cards-finale', 'black']);
/** Not a shot: a beat of black is a pause. */
const NOT_A_SHOT = new Set(['black']);
/** Shorter than this reads as a flicker, not a shot. */
export const MIN_SHOT_SEC = 0.5;
/** A cut further than this from a beat is heard as off the beat. */
export const BEAT_TOLERANCE_SEC = 0.06;
/**
 * Moves that show earlier shots again on purpose: a recap (cards-finale, postcard-band), several at once (split, pip,
 * compare, strips, prints, film frames). Their clips never count as a repeat, nor do a burst's flashes (a moment
 * flashed in a flash run and then held is a creator move), nor does the opening section (a cold open previews a later
 * shot, a loop ends on its first). Found replaying the 112 plans of 46 real director runs (2026-10-19..11-02): without
 * these exceptions 27 of them broke this rule, almost all on purpose.
 */
export const RECAP_MOVES = new Set(['cards-finale', 'postcard-band', 'film-strip', 'photo-stack', 'split', 'pip', 'compare', 'strips-reveal']);
/** With fewer clips than this the footage cannot fill a reel without showing moments again. */
const FEW_CLIPS = 4;
/** Starts closer than this (source seconds) are the same moment. */
const SAME_MOMENT_SEC = 1;
/** A clip this short has one moment: casting it twice without @ shows the same thing twice. */
const ONE_MOMENT_CLIP_SEC = 3;

const list = (ks: number[]) => (ks.length > 4 ? `${ks.slice(0, 4).join(', ')}...` : ks.join(', '));
const fmt = (s: number) => `${Math.round(s * 10) / 10} s`;

/** Each section's length in beats and seconds as the assembler times it (seconds-sections snap to a quarter beat). */
export function sectionTimes(plan: ReelPlan, beatSec: number): Array<{ beats: number; sec: number; endBeat: number }> {
  let pos = 0;
  let meant = 0;
  return plan.sections.map((s) => {
    const move = moveById(s.move);
    let len: number;
    if (s.seconds !== undefined) {
      meant += s.seconds;
      const end = Math.max(pos + 0.25, Math.round((meant / beatSec) * 4) / 4);
      len = end - pos;
    } else {
      const want = s.beats ?? move?.beats.default ?? 4;
      len = move ? Math.min(move.beats.max, Math.max(move.beats.min, want)) : want;
      meant = (pos + len) * beatSec;
    }
    pos += len;
    return { beats: len, sec: len * beatSec, endBeat: pos };
  });
}

/**
 * The section's beats per shot: its `every` param (or the move's default), when that param changes the whole frame
 * (a shot or a photo; not prints piling up, film-strip frames or a world swap's places behind one continuous person).
 */
function beatsPerShot(s: ReelPlan['sections'][number]): number | undefined {
  const p = moveById(s.move)?.params.find((x) => x.id === 'every' && /per (shot|photo)/i.test(x.label));
  if (!p) return undefined;
  const v = s.params?.every;
  // RS-1280: on the song's hits the pace is the song's; the longest a shot runs is `hold` (default 4 beats)
  if (v === 'onsets' || s.params?.on === 'onsets') return typeof s.params?.hold === 'number' ? s.params.hold : 4;
  return typeof v === 'number' && v > 0 ? v : typeof p.default === 'number' ? p.default : undefined;
}

export function validatePlan(input: ValidateInput): PlanViolation[] {
  const { plan, brief = {}, clips, clipNumber } = input;
  const out: PlanViolation[] = [];
  const timed = !!plan.music && !!input.bpm;
  const beatSec = input.bpm ? 60 / input.bpm : 0.5;
  const times = sectionTimes(plan, beatSec);
  const total = times.reduce((a, t) => a + t.sec, 0);
  const last = plan.sections.length - 1;

  // length: the brief's seconds and the song window it named
  {
    const issues: string[] = [];
    const fixes: string[] = [];
    const slack = Math.max(1, beatSec);
    if (brief.seconds !== undefined && Math.abs(total - brief.seconds) > slack) {
      issues.push(`the reel is ${fmt(total)}, the brief asks for ${fmt(brief.seconds)}`);
      fixes.push(`make the sections add up to about ${input.bpm ? `${Math.round(brief.seconds / beatSec)} beats` : fmt(brief.seconds)}`);
    }
    if (brief.maxSeconds !== undefined && total > brief.maxSeconds + 0.05) {
      issues.push(`the reel is ${fmt(total)}, over the brief's ${fmt(brief.maxSeconds)}`);
      fixes.push(`cut ${input.bpm ? `${Math.ceil((total - brief.maxSeconds) / beatSec)} beats` : fmt(total - brief.maxSeconds)}`);
    }
    if (brief.minSeconds !== undefined && total < brief.minSeconds - 0.05) {
      issues.push(`the reel is ${fmt(total)}, under the brief's ${fmt(brief.minSeconds)}`);
      fixes.push(`add ${input.bpm ? `${Math.ceil((brief.minSeconds - total) / beatSec)} beats` : fmt(brief.minSeconds - total)}`);
    }
    if (plan.music && brief.songFrom !== undefined && !(typeof plan.musicStart === 'number' && Math.abs(plan.musicStart - brief.songFrom) <= 0.25)) {
      issues.push(`the song starts at ${typeof plan.musicStart === 'number' ? fmt(plan.musicStart) : plan.musicStart ?? 'firstDownbeat'}, the brief names ${fmt(brief.songFrom)}`);
      fixes.push(`set musicStart to ${brief.songFrom}`);
    }
    if (plan.music && brief.songTo !== undefined) {
      const from = brief.songFrom ?? (typeof plan.musicStart === 'number' ? plan.musicStart : 0);
      const window = brief.songTo - from;
      if (window > 0 && Math.abs(total - window) > Math.max(0.5, beatSec)) {
        issues.push(`the reel is ${fmt(total)} but the song window ${fmt(from)}-${fmt(brief.songTo)} is ${fmt(window)}`);
        fixes.push(`make the sections add up to ${input.bpm ? `${Math.round(window / beatSec)} beats` : fmt(window)}`);
      }
    }
    if (issues.length) out.push({ rule: 'length', issue: issues.join('; '), fix: fixes.join('; ') });
  }

  // beats: every section boundary on a whole beat, and whole beats per shot inside a section (a flash run may halve them)
  if (timed && !plan.shotList) {
    const off: number[] = [];
    times.forEach((t, k) => {
      // the section whose own length is not whole beats (every boundary after it is off too, but the fix is there)
      if (k < last && Math.abs(t.beats - Math.round(t.beats)) * beatSec > BEAT_TOLERANCE_SEC) off.push(k);
      const every = beatsPerShot(plan.sections[k]!);
      if (every !== undefined && !FLASH_RUN_MOVES.has(plan.sections[k]!.move) && Math.abs(every - Math.round(every)) * beatSec > BEAT_TOLERANCE_SEC && !off.includes(k)) off.push(k);
    });
    if (off.length) out.push({ rule: 'beats', sections: off, issue: `section${off.length > 1 ? 's' : ''} ${list(off)} cut off the beat (a length in seconds or a fractional beats or every)`, fix: 'give those sections whole beats (beats, not seconds) and a whole every; half beats only inside flash-cuts or zoom-punch' });
  }

  // RS-1273 (1): "include all my videos": every clip of a second or more is cast somewhere
  if (brief.useAll) {
    const castNs = new Set(plan.sections.flatMap((sec) => (sec.clips ?? []).map((ref) => clipNumber(ref)).filter((n): n is number => n !== undefined)));
    const missing = clips.filter((c) => c.seconds >= 1 && !castNs.has(c.n)).map((c) => `#${c.n}`);
    if (missing.length) out.push({ rule: 'must-use', issue: `the user asked for all their clips and ${missing.length} ${missing.length > 1 ? 'are' : 'is'} not cast: ${missing.slice(0, 20).join(', ')}${missing.length > 20 ? ', …' : ''}`, fix: 'cast every one in a section\'s clips: add flash-cuts or zoom-punch sections (several clips each, half a beat to a beat a shot) or lengthen the reel within the brief; a clip that truly cannot be used (nothing to see) stays out: build again as is and name it in your report' });
  }
  // must-use: the shots the user asked for
  if (brief.mustUse?.length) {
    const cast = plan.sections.flatMap((s) => (s.clips ?? []).map((ref) => ({ n: clipNumber(ref), at: atOf(ref) })));
    const missing = brief.mustUse.filter((want) => {
      const n = clipNumber(want);
      if (n === undefined) return true;
      const at = atOf(want);
      return !cast.some((c) => c.n === n && (at === undefined || c.at === undefined || Math.abs(c.at - at) <= 2));
    });
    if (missing.length) out.push({ rule: 'must-use', issue: `the brief's shot${missing.length > 1 ? 's' : ''} ${missing.join(', ')} ${missing.length > 1 ? 'are' : 'is'} not cast`, fix: 'cast each in a section\'s clips (sections left uncast may not pick it)' });
  }

  // short-shot: under 0.5 s only inside a flash run
  if (!plan.shotList) {
    const short: Array<{ k: number; sec: number }> = [];
    plan.sections.forEach((s, k) => {
      if (FLASH_RUN_MOVES.has(s.move) || NOT_A_SHOT.has(s.move)) return;
      const every = beatsPerShot(s);
      const shot = every !== undefined ? Math.min(times[k]!.sec, every * beatSec) : times[k]!.sec;
      if (shot < MIN_SHOT_SEC - 0.01) short.push({ k, sec: shot });
    });
    if (short.length) out.push({ rule: 'short-shot', sections: short.map((x) => x.k), issue: `shots under ${MIN_SHOT_SEC} s outside a flash run: ${short.slice(0, 4).map((x) => `section ${x.k} (${plan.sections[x.k]!.move}) ${x.sec.toFixed(2)} s`).join(', ')}`, fix: `give them more beats (at least ${Math.ceil(MIN_SHOT_SEC / beatSec - 0.01)} a shot), or make that run a flash-cuts or zoom-punch section` });
  }

  // safe-zone: a line placed by hand (x, y) inside the area Instagram's UI leaves clear
  {
    const size = RATIO_SIZES[plan.ratio] ?? RATIO_SIZES['9:16'];
    const area = safeAreaFor(size);
    if (area.kind !== 'none') {
      const s = area.safe;
      // the bounds as the fix states them (two decimals): checking 0.16 against an unrounded 0.1602 refused a line the
      // agent had placed exactly where the message said (A/B run of 2026-11-07)
      const r2 = (v: number) => Math.round(v * 100) / 100;
      const yMin = r2((s.y + size.height * 0.03) / size.height), yMax = r2((s.y + s.h - size.height * 0.03) / size.height);
      const xMin = r2(s.x / size.width + 0.05), xMax = r2((s.x + s.w) / size.width - 0.05);
      const bad: string[] = [];
      const ks: number[] = [];
      const check = (params: Record<string, unknown> | undefined, what: string, k?: number) => {
        const x = typeof params?.x === 'number' && params.x >= 0 ? params.x : undefined;
        const y = typeof params?.y === 'number' && params.y >= 0 ? params.y : undefined;
        const outX = x !== undefined && (x < xMin - 1e-9 || x > xMax + 1e-9);
        const outY = y !== undefined && (y < yMin - 1e-9 || y > yMax + 1e-9);
        if (outX || outY) { bad.push(what); if (k !== undefined && !ks.includes(k)) ks.push(k); }
      };
      plan.sections.forEach((sec, k) => { if (sec.text) check(sec.params, `section ${k} "${sec.text.slice(0, 24)}"`, k); });
      (plan.overlays ?? []).forEach((o) => check(o.params, `overlay "${o.text.slice(0, 24)}"`, o.from));
      (plan.graphics ?? []).forEach((g) => check(g.params, `graphic ${g.graphic}`, g.from));
      if (bad.length) out.push({ rule: 'safe-zone', sections: ks, issue: `${bad.slice(0, 4).join(', ')} placed under Instagram's UI`, fix: `keep x and y inside the safe area (y ${yMin}-${yMax}, x ${xMin}-${xMax}), or leave them out for the style's own place` });
    }
  }

  // duplicate: the same moment twice, or two near-identical clips
  {
    const cast = clips.length < FEW_CLIPS ? [] : plan.sections.flatMap((s, k) => (RECAP_MOVES.has(s.move) || FLASH_RUN_MOVES.has(s.move) ? [] : (s.clips ?? []).map((ref) => ({ k, ref, n: clipNumber(ref), at: atOf(ref), shot: Math.min(times[k]!.sec, (beatsPerShot(s) ?? Infinity) * beatSec) }))));
    const seconds = (n: number | undefined) => clips.find((c) => c.n === n)?.seconds ?? Infinity;
    const pairs: string[] = [];
    const ks: number[] = [];
    const add = (a: typeof cast[number], b: typeof cast[number], why: string) => {
      pairs.push(`${a.ref} (section ${a.k}) and ${b.ref} (section ${b.k})${why}`);
      for (const k of [a.k, b.k]) if (!ks.includes(k)) ks.push(k);
    };
    const features = clips.flatMap((c) => (c.features?.dHash ? [{ ...c.features, assetId: `#${c.n}` }] : []));
    const groups = groupNearDuplicates(features);
    for (let i = 0; i < cast.length; i++) {
      for (let j = i + 1; j < cast.length; j++) {
        const a = cast[i]!, b = cast[j]!;
        // the opening may preview a later shot (a cold open) or be the shot a loop ends on
        if (a.n === undefined || b.n === undefined || a.k === 0) continue;
        if (a.n === b.n) {
          // the same footage: the two shots overlap in the clip (shots stepped through one take are different footage)
          const same = a.at !== undefined && b.at !== undefined ? Math.abs(a.at - b.at) < Math.min(SAME_MOMENT_SEC, a.shot, b.shot) - 0.01 : a.at === undefined && b.at === undefined && seconds(a.n) < ONE_MOMENT_CLIP_SEC;
          if (same) add(a, b, '');
        } else {
          const ga = groups.get(`#${a.n}`);
          if (ga && ga === groups.get(`#${b.n}`)) add(a, b, ' look the same');
        }
      }
    }
    if (pairs.length) out.push({ rule: 'duplicate', sections: ks.sort((x, y) => x - y), issue: `the same shot twice: ${pairs.slice(0, 3).join('; ')}`, fix: 'cast another clip, or a moment at least 1 s away (@seconds); of two near-identical clips keep the better one' });
  }
  // phrase: a section that brings a new title (a scene change) starts on a 4-bar phrase or on the drop
  if (timed && !plan.shotList && input.songGrid) {
    const total = times.length ? times[times.length - 1]!.endBeat : 0;
    const { phrases, drop } = reelPhraseBeats(input.songGrid, plan.musicStart, total);
    const inside = phrases.filter((b) => b > 0 && b < total);
    const ok = (b: number) => [...inside, ...(drop !== undefined ? [drop] : [])].some((x) => Math.abs(x - b) < 0.01);
    const off: number[] = [];
    const hookLine2 = (k: number) => k === 1 && (times[0]?.sec ?? Infinity) <= HOOK_LINE2_BY_SEC; // the hook's 2nd line
    plan.sections.forEach((sec, k) => { if (k > 0 && sec.text?.trim() && !hookLine2(k) && !ok(times[k - 1]!.endBeat)) off.push(k); });
    if (off.length && inside.length) {
      const at = off.slice(0, 4).map((k) => `section ${k} "${plan.sections[k]!.text!.slice(0, 24)}" on beat ${Math.round(times[k - 1]!.endBeat * 100) / 100}`).join(', ');
      const where = `beat${inside.length > 1 ? 's' : ''} ${inside.join(', ')}${drop !== undefined && !inside.includes(drop) ? ` (or the drop, beat ${drop})` : ''}`;
      out.push({ rule: 'phrase', sections: off, issue: `new titles off a phrase: ${at}; with this song start the 4-bar phrases begin on reel ${where}`, fix: `start each titled section on ${where} by moving beats between the sections around it; when the reel is too short for every title, keep the titles that start a new place and leave the others' text out` });
    }
  }
  // The rules below were critique findings until 2026-11-10: each was seen only after a full build and cost a fix round
  // (24 runs: a plain arc in every one of the last nine, a night clip cast into the hook in three, landscape group
  // shots cropped to a sliver in two). A plan that breaks one is refused once, like the rules above.
  // plain: a reel of four or more sections made mostly of plain cuts and holds
  if (!plan.shotList && !plan.voiceover) {
    const n = plan.sections.length;
    const plain = plan.sections.map((s, k) => (PLAIN_MOVES.has(s.move) ? k : -1)).filter((k) => k >= 0);
    if (n >= 4 && plain.length > n / 2) {
      out.push({ rule: 'plain', sections: plain, issue: `${plain.length} of ${n} sections are plain cuts or holds: it will look like every phone edit`, fix: 'give the hook, the drop or the ending a move of its own (zoom-punch, velocity, break-in, strips-reveal, photo-3d, freeze-intro, match-cut, split, pip, cards-finale), so at most half the sections are cut, hold or black' });
    }
  }
  // dark: a moment the plan names that is nearly black or blown out
  if (!plan.shotList) {
    const fps = input.fps ?? 30;
    const bad: string[] = [];
    const ks: number[] = [];
    plan.sections.forEach((s, k) => {
      const shotSec = Math.max(0.5, Math.min(times[k]!.sec, (beatsPerShot(s) ?? Infinity) * beatSec));
      for (const ref of s.clips ?? []) {
        const at = atOf(ref);
        const features = clips.find((c) => c.n === clipNumber(ref))?.features;
        // no @: the build picks the clip's best moment itself
        if (at === undefined || !features?.windows.length) continue;
        const frames = Math.round(shotSec * fps);
        const stretch = stretchOf(features, Math.round(at * fps), frames);
        if (!stretch || stretch.exposure >= UNSEEN_EXPOSURE) continue;
        const alt = betterStretch(features, frames, 0.6 * stretch.sharpness + 0.4 * stretch.exposure);
        // RS-1270: a clip that is dark from end to end is night footage (a club, a street at 3 am), not a mistake: the rule
        // refused the Goa club shots and cost a build each time. Only a dark moment of a clip that also has a lit one counts.
        if (!alt && nightClip(features)) continue;
        const name = ref.split('@')[0]!;
        bad.push(`${ref} (section ${k}, exposure ${stretch.exposure.toFixed(2)})${alt ? `: ${name}@${Math.round((alt.inFrame / fps) * 10) / 10} is lit` : ''}`);
        if (!ks.includes(k)) ks.push(k);
      }
    });
    if (bad.length) out.push({ rule: 'dark', sections: ks, issue: `nearly black or blown-out moments: ${bad.slice(0, 4).join('; ')}`, fix: 'cast the lit moment named, or another clip; when the dark is the point (a night shot that reads on the sheet), build again as is' });
  }
  // bar: with a song, the reel ends on a bar line so the music resolves
  if (timed && !plan.shotList && !plan.voiceover && times.length) {
    const beats = times[times.length - 1]!.endBeat;
    const bar = input.songGrid?.beatsPerBar ?? 4;
    const whole = Math.abs(beats - Math.round(beats)) < 0.01;
    if (whole && beats > 2 * bar && Math.round(beats) % bar !== 0) {
      const fits = (b: number) => {
        const sec = b * beatSec;
        if (brief.seconds !== undefined && Math.abs(sec - brief.seconds) > Math.max(1, beatSec)) return false;
        if (brief.maxSeconds !== undefined && sec > brief.maxSeconds + 0.05) return false;
        if (brief.minSeconds !== undefined && sec < brief.minSeconds - 0.05) return false;
        return true;
      };
      const options = [Math.floor(beats / bar) * bar, Math.ceil(beats / bar) * bar].filter(fits);
      // a length the brief fixes that no whole bar meets wins over the bar line
      if (options.length) out.push({ rule: 'bar', issue: `the reel is ${Math.round(beats)} beats and ends mid-bar: the music does not resolve`, fix: `make the sections add up to ${options.join(' or ')} beats` });
    }
  }
  // crop: a landscape shot of people filling a tall frame keeps about a third of its width
  {
    const size = RATIO_SIZES[plan.ratio] ?? RATIO_SIZES['9:16'];
    if (size.height > size.width * 1.2 && !plan.shotList) {
      const bad: string[] = [];
      const ks: number[] = [];
      plan.sections.forEach((s, k) => {
        if (WINDOW_MOVES.has(s.move) || s.fit === 'whole') return;
        for (const ref of s.clips ?? []) {
          const clip = clips.find((c) => c.n === clipNumber(ref));
          if (clip?.shape !== 'landscape' || !clip.people) continue;
          bad.push(`${ref} (section ${k})`);
          if (!ks.includes(k)) ks.push(k);
        }
      });
      if (bad.length) out.push({ rule: 'crop', sections: ks, issue: `landscape shots of people fill a tall frame: ${bad.slice(0, 5).join(', ')} would show about a third of the picture (heads and faces cut off)`, fix: 'cast a portrait clip there, or show the shot whole: `fit: "whole"` on the section (the picture over a blurred copy of itself) or a `split` with layout rows; when the sheet shows the person stays in the middle third, build again as is' });
    }
  }
  // still: a long shot of a moment where nothing moves reads as a frozen frame (RS-1271: a 3.8 s hold on a seated crowd)
  if (!plan.shotList && !STILL_TONES.has(plan.tone ?? '')) {
    const bad: string[] = [];
    const ks: number[] = [];
    plan.sections.forEach((s, k) => {
      if (s.move !== 'hold' && s.move !== 'cut') return;
      const every = beatsPerShot(s);
      const shotSec = s.move === 'hold' ? times[k]!.sec : Math.min(times[k]!.sec, (every ?? Infinity) * beatSec);
      if (shotSec < LONG_SHOT_SEC - 0.01 || (s.move === 'cut' && timed && shotSec / beatSec < 4 - 1e-6)) return;
      for (const ref of s.clips ?? []) {
        const clip = clips.find((c) => c.n === clipNumber(ref));
        const curve = clip?.features?.motionCurve;
        if (!clip || !curve) continue;
        const len = Math.min(shotSec, clip.seconds);
        const at = atOf(ref);
        const best = liveliestStart(curve, clip.seconds, len);
        // no @: the build takes the clip's liveliest stretch for a long shot; only a clip still from end to end is a freeze
        const here = at === undefined ? best?.motion : meanMotion(curve, Math.min(at, Math.max(0, clip.seconds - len)), len);
        if (here === undefined || here >= STILL_MOTION) continue;
        const name = ref.split('@')[0]!;
        const alt = at !== undefined && best && best.motion >= LIVELY_MOTION && Math.abs(best.at - at) >= 0.5 ? `: ${name}@${best.at} moves (${best.motion.toFixed(2)})` : at === undefined || !best || best.motion < STILL_MOTION ? ': the clip is still from end to end' : '';
        bad.push(`${ref} (section ${k}, ${fmt(shotSec)}, movement ${here.toFixed(2)})${alt}`);
        if (!ks.includes(k)) ks.push(k);
      }
    });
    if (bad.length) out.push({ rule: 'still', sections: ks, issue: `long shots of moments where nothing moves read as a frozen frame: ${bad.slice(0, 4).join('; ')}`, fix: 'start at the moving moment named, cast a clip that moves there, or keep that shot under 2 beats; when the stillness is the point (a view, a quiet face), build again as is' });
  }
  // copy: a line lifted from the brief is a list of what the footage holds, not a line (RS-1271: four of four lines)
  if (!plan.shotList && !input.quoteUser && input.story?.trim()) {
    const bad: string[] = [];
    const ks: number[] = [];
    const lines = [...plan.sections.map((s, k) => ({ text: s.text, k })), ...(plan.overlays ?? []).map((o) => ({ text: o.text, k: o.from }))];
    for (const { text, k } of lines) {
      const run = text ? copiedRun(text, input.story) : undefined;
      if (!run) continue;
      bad.push(`"${text!.slice(0, 32)}" (section ${k}) copies "${run}"`);
      if (!ks.includes(k)) ks.push(k);
    }
    if (bad.length) out.push({ rule: 'copy', sections: ks.sort((a, b) => a - b), issue: `lines copied from the brief: ${bad.slice(0, 4).join('; ')}`, fix: COPY_FIX });
  }
  // transition: one that cannot play (into or out of a move with no full-frame footage at the cut)
  {
    const bad = plan.sections.map((s, k) => (k > 0 && s.transition && (NO_EDGE_MOVES.has(s.move) || NO_EDGE_MOVES.has(plan.sections[k - 1]!.move)) ? k : -1)).filter((k) => k > 0);
    if (bad.length) {
      const what = bad.slice(0, 3).map((k) => `section ${k}'s ${plan.sections[k]!.transition} (${plan.sections[k - 1]!.move} → ${plan.sections[k]!.move})`).join(', ');
      out.push({ rule: 'transition', sections: bad, issue: `transitions that cannot play: ${what}; ${[...NO_EDGE_MOVES].join(', ')} have no full-frame shot at their cuts, so the build would leave a plain cut`, fix: 'drop the transition there (the move\'s own entrance is the change), or put it on a cut between two full-frame moves' });
    }
  }
  // hook: the treatment's tease of the whole trip, kept (RS-1271: "car, sea, pool, club" was built as four car shots)
  if (!plan.shotList && input.treatmentParts && input.treatmentParts.length > 2 && plan.sections.length > 2) {
    const nums = (refs: readonly string[] | undefined) => new Set((refs ?? []).map((r) => clipNumber(r)).filter((n): n is number => n !== undefined));
    const parts = input.treatmentParts;
    // the later parts the treatment's hook previews
    const partOf = (n: number, from: number) => parts.findIndex((p, i) => i >= from && nums(p.clips).has(n));
    const promised = new Set([...nums(parts[0]!.clips)].map((n) => partOf(n, 1)).filter((i) => i > 0));
    if (promised.size >= 3) {
      const hookNums = [...nums(plan.sections[0]!.clips)];
      // by the treatment's parts first (the plan may split a part in two), else by the plan's own later sections
      const reached = new Set(hookNums.map((n) => { const p = partOf(n, 1); if (p > 0) return `p${p}`; const k = plan.sections.findIndex((s, i) => i > 0 && nums(s.clips).has(n)); return k > 0 ? `s${k}` : ''; }).filter(Boolean));
      if (reached.size < 3) {
        const wanted = [...nums(parts[0]!.clips)].map((n) => `#${n}`).join(', ');
        out.push({ rule: 'hook', sections: [0], issue: `the treatment's hook previews ${promised.size} later parts (${wanted}); the plan's hook shows ${reached.size || 'none'} of them`, fix: `cast the hook from the treatment's tease (${wanted}), one shot from each later part, so the first seconds show the whole story` });
      }
    }
  }
  // RS-1289: the hook's words scored again, and bait in any line (hookCheck.ts)
  out.push(...planHookViolations(plan, times[0]?.sec ?? Infinity, input));
  // group: the story names a group of people and neither the hook nor the ending shows one
  if (!plan.shotList && input.story && NAMES_A_GROUP.test(input.story) && plan.sections.length > 1) {
    const groups = clips.filter((c) => c.group).map((c) => c.n);
    const ends = [plan.sections[0]!, plan.sections[plan.sections.length - 1]!];
    const cast = ends.flatMap((s) => (s.clips ?? []).map((r) => clipNumber(r)));
    if (groups.length && !cast.some((n) => n !== undefined && groups.includes(n))) {
      out.push({ rule: 'group', sections: [0, plan.sections.length - 1], issue: `the story names "${NAMES_A_GROUP.exec(input.story)![1]}" and neither the hook nor the ending shows them together`, fix: `cast a group shot in the hook or the ending (the log tags these as a group: ${groups.slice(0, 6).map((n) => `#${n}`).join(', ')}); a reel about people ends on their faces` });
    }
  }
  // repeat: the last reel's moves again (RS-1271: five Goa runs, one skeleton)
  if (!plan.shotList && input.history?.length) {
    const same = repeatsLast(plan.sections.map((s) => s.move), input.history);
    if (same) {
      const fresh = freshMoves(input.history, { people: clips.some((c) => c.people), photos: false }, plan.sections.map((s) => s.move));
      out.push({ rule: 'repeat', issue: `the same moves as the last reel in this project (${same}): it will look like the reel before`, fix: `swap at least two of them for moves this footage suits${fresh.length ? ` (unused here: ${fresh.join(', ')})` : ''}; when the brief asks for this exact reel again, build again as is` });
    }
  }
  return out;
}

/** "#5@12" → 12; no @ → undefined. */
function atOf(ref: string): number | undefined {
  const m = /@([\d.]+)$/.exec(ref.trim());
  return m ? Number(m[1]) : undefined;
}

/** The brief from loose JSON (the treatment's or the tool's `brief`), or undefined when it sets nothing. */
export function parseBrief(raw: unknown): PlanBrief | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const r = raw as Record<string, unknown>;
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : undefined);
  const brief: PlanBrief = {};
  for (const k of ['seconds', 'minSeconds', 'maxSeconds', 'songFrom', 'songTo'] as const) { const v = num(r[k]); if (v !== undefined) brief[k] = v; }
  const must = Array.isArray(r.mustUse) ? r.mustUse.filter((x): x is string => typeof x === 'string' && !!x.trim()).map((x) => x.trim()) : [];
  if (must.length) brief.mustUse = must;
  if (r.useAll === true) brief.useAll = true;
  return Object.keys(brief).length ? brief : undefined;
}

/** One line per violation, for a refusal or a report. */
export const violationText = (v: PlanViolation) => `[${v.rule}] ${v.issue}: ${v.fix}`;
