// RS-1330: the footage heard in a shot plan. These reels muted every clip, so a friend laughing into the lens or a dive
// into the pool played silently under the song. The sound is laid as its own audio clip beside the picture: at normal speed
// even when the shot is ramped or slowed, a moment before its cut and a little past its end, with the song down around it.
import { LIVELY, soundCover, soundWord, type SoundMoment, type SoundTag } from '../../../shared/reelsmith/clipSounds';
import { BLACK, type ShotPlan } from '../../../shared/reelsmith/shotPlan';
import type { AtomicAction } from '../../editor/reducerActions';
import { heardStretches, WATER_FLOOR_DB } from '../director/naturalPass';
import { JCUT_LANE, levelNatural, musicUnderVoice, NATURAL_FLOOR_DB, sourceLevel, VOICE_ONLY_PROP, type NaturalWindow } from '../director/naturalSound';
import type { SfxCue, SfxEvent } from '../director/sfx';
import { sourceFrame, type Laid, type LaidShot } from './layoutShots';
import { BURST_BEATS } from './shotEnding';

/** Unasked, at most one sound for this many seconds of reel, and never two this close: past that it is a pumping song. */
const EVERY_SEC = 7;
const APART_SEC = 3;
/** Unasked, a sound has to be this sure (the classifier's best score) and last this long inside its shot. */
const SURE = 0.55;
const LASTS_SEC = 0.4;
/** Room round a sound, as the classifier's windows are a second wide. */
const PAD_SEC = 0.1;
/** Music or surf over this much of a sound spoils it. */
const SPOILT = 0.5;
/** It comes in this long before its cut and leaves this long after, where the source has it. */
const LEAD_SEC = 0.2;
const TAIL_SEC = 0.25;
const WATER: ReadonlySet<SoundTag> = new Set(['splash', 'waves']);
/** Small sounds of the edit that would sit on top of a laugh. */
const SMALL_CUES: ReadonlySet<SfxCue> = new Set(['thud', 'pop', 'whoosh-soft']);

export interface HeardSound { shot: number; what: string; /** reel frames */ from: number; to: number; /** source frame heard at `from` */ src: number; gain: number; songFactor: number; solo: boolean; voiceOnly: boolean; laid: LaidShot }

/**
 * A sound worth hearing unasked in these source seconds: not under music at least as sure as it is (a second song; Goa
 * #14 has a faint tune, 0.50, inside a laugh of 0.75), and no splash that is the surf (#3: both, all through the clip).
 */
function clear(sounds: readonly SoundMoment[], m: SoundMoment, from: number, to: number): boolean {
  const most = SPOILT * (to - from);
  return soundCover(sounds.filter((x) => x.peak >= m.peak), 'music', from, to) < most && (m.tag !== 'splash' || soundCover(sounds, 'waves', from, to) < most);
}

/** Source frame heard at a reel frame: normal speed, together with the picture in the middle of its longest stretch. */
function heardFrame(s: LaidShot): (frame: number) => number {
  const len = s.end - s.start, inside = s.parts.filter((p) => p.at >= 0 && p.at < len);
  const spans = inside.map((p, i) => [Math.max(0, p.at), Math.min(len, inside[i + 1]?.at ?? len)] as const);
  const [a, b] = spans.reduce((best, x) => (x[1] - x[0] > best[1] - best[0] ? x : best), spans[0] ?? [0, len]);
  const mid = s.start + Math.floor((a + b) / 2), src = sourceFrame(s, mid);
  return (frame) => src + frame - mid;
}

/** Shots of a part, up to the next part. */
function partOf(plan: ShotPlan): Array<string | undefined> {
  let now: string | undefined;
  return plan.shots.map((s) => (now = s.part ?? now));
}

/** What is heard, in reel order: the shots the plan asks for, and the clearest lively sounds of the others. */
export function heardSounds(plan: ShotPlan, laid: Laid, fps: number): { heard: HeardSound[]; notes: string[] } {
  const notes: string[] = [], asked: HeardSound[] = [], found: Array<HeardSound & { score: number }> = [];
  const parts = partOf(plan);
  for (const s of laid.shots) {
    const want = s.shot.sound;
    if (s.black || s.shot.clip === BLACK || want === 'off') continue;
    if (s.clip.kind !== 'video') { if (want) notes.push(`shots[${s.index}]: a photo has no sound to hear.`); continue; }
    const a = s.clip.sourceAnalysis, at = heardFrame(s), first = Math.max(0, at(s.start)), last = Math.min(s.clip.durationInFrames, at(s.end));
    if (last - first < 0.25 * fps) continue;
    const one = (from: number, to: number, what: string, voice: boolean): HeardSound => {
      const lv = levelNatural(sourceLevel(a?.windows, from, to));
      const start = Math.max(s.start, Math.round(s.start + from - at(s.start)));
      return { shot: s.index, what, from: start, to: Math.min(s.end, Math.round(s.start + to - at(s.start))), src: Math.round(at(start)), gain: lv.clipGain, songFactor: voice ? lv.songFactor : 1, solo: want === 'solo', voiceOnly: want !== 'solo' && musicUnderVoice(a, from, to, fps), laid: s };
    };
    const over = (m: { from: number; to: number }) => [Math.max(first, (m.from - PAD_SEC) * fps), Math.min(last, (m.to + PAD_SEC) * fps)] as const;
    if (want) {
      const h = want === 'solo' ? { spans: [[first, last] as [number, number]], voice: true } : heardStretches(a, first, last, fps);
      if (h.tooQuiet) notes.push(`shots[${s.index}]: its ${soundWord(h.tooQuiet).replace(/^a /, '')} is too quiet to hear, so the song plays on.`);
      const got = h.spans.map(([x, y]) => one(x, y, 'its own sound', h.voice));
      if (want === 'on' && soundCover(a?.sounds, 'music', first / fps, last / fps) >= (SPOILT * (last - first)) / fps && !got.some((g) => g.voiceOnly)) { notes.push(`shots[${s.index}]: its own sound is music, which would play against the song; it stays silent.`); continue; }
      asked.push(...got);
      continue;
    }
    // unasked: never over the drop (the song's biggest moment) or the fast run, nor over the clip's own music
    if (plan.sound === 'off' || (parts[s.index] === 'burst' && s.shot.beats <= BURST_BEATS) || s.shot.part === 'drop') continue;
    for (const m of a?.sounds ?? []) {
      if (!LIVELY.has(m.tag) || m.peak < SURE) continue;
      const [x, y] = over(m), seen = Math.min(last, m.to * fps) - Math.max(first, m.from * fps);
      if (seen < LASTS_SEC * fps || !clear(a!.sounds!, m, x / fps, y / fps)) continue;
      const level = sourceLevel(a!.windows, x, y);
      if (level !== undefined && level < (WATER.has(m.tag) ? WATER_FLOOR_DB : NATURAL_FLOOR_DB)) continue;
      found.push({ ...one(x, y, soundWord(m.tag), !WATER.has(m.tag)), score: m.peak * Math.min(1.5, seen / fps) });
    }
  }
  const heard: HeardSound[] = [...asked], room = Math.max(1, Math.floor(laid.total / fps / EVERY_SEC));
  let own = 0;
  for (const { score: _score, ...h } of found.sort((x, y) => y.score - x.score || x.from - y.from)) {
    if (own >= room) break;
    if (heard.some((o) => h.from < o.to + APART_SEC * fps && o.from < h.to + APART_SEC * fps)) continue;
    heard.push(h); own += 1;
  }
  return { heard: heard.sort((x, y) => x.from - y.from), notes };
}

/** The clear sounds of the clips a silent reel uses, as places to start a shot: surest first, one a clip. */
export function unheard(laid: Laid, fps: number): string[] {
  const clips = [...new Map(laid.shots.filter((s) => !s.black && s.clip.kind === 'video').map((s) => [s.clip.src, s.clip])).values()];
  return clips.flatMap((c) => {
    const best = (c.sourceAnalysis?.sounds ?? []).filter((m) => LIVELY.has(m.tag) && m.peak >= SURE && m.to - m.from >= 1 && clear(c.sourceAnalysis!.sounds!, m, m.from, m.to))
      .filter((m) => (sourceLevel(c.sourceAnalysis!.windows, m.from * fps, m.to * fps) ?? 0) >= (WATER.has(m.tag) ? WATER_FLOOR_DB : NATURAL_FLOOR_DB)).sort((x, y) => y.peak - x.peak)[0];
    return best ? [{ peak: best.peak, text: `${soundWord(best.tag)} "${c.baseAssetId ?? c.assetId}@${best.from}"` }] : [];
  }).sort((x, y) => y.peak - x.peak).slice(0, 3).map((x) => x.text);
}

/** The audio clips, the stretches the song goes down for, and the sound effects that still fit. */
export function shotSound(plan: ShotPlan, laid: Laid, sfx: readonly SfxEvent[], fps: number, id: (...p: Array<string | number>) => string): { actions: AtomicAction[]; windows: NaturalWindow[]; sfx: SfxEvent[]; notes: string[] } {
  const { heard, notes } = heardSounds(plan, laid, fps);
  const lead = Math.round(LEAD_SEC * fps), tail = Math.round(TAIL_SEC * fps);
  const actions = heard.map((h, i): AtomicAction => {
    const { clip } = h.laid, before = heard[i - 1], after = heard[i + 1];
    // neighbours meet, they do not overlap
    const pre = Math.max(0, Math.min(lead, h.from - (before?.to ?? 0), h.src)), post = Math.max(0, Math.min(tail, (after ? after.from - lead : laid.total) - h.to, Math.floor(clip.durationInFrames - (h.src + h.to - h.from))));
    const len = pre + h.to - h.from + post, rise = Math.max(1, Math.min(pre || 3, Math.floor(len / 3))), fall = Math.max(1, Math.min(post || 3, Math.floor(len / 3)));
    return { type: 'add', startFrame: h.from - pre, item: {
      id: id('heard', h.shot, i), track: JCUT_LANE, kind: 'audio', name: `${clip.name} (${h.what})`, src: clip.src, sourceAssetId: clip.assetId, durationInFrames: len, srcInFrame: h.src - pre, volume: h.gain,
      keyframes: { volume: [{ frame: 0, value: 0 }, { frame: rise, value: h.gain }, { frame: len - fall, value: h.gain }, { frame: len, value: 0 }] },
      props: { rsHeard: h.shot + 1, ...(h.voiceOnly ? { [VOICE_ONLY_PROP]: true } : {}) },
    } } as unknown as AtomicAction;
  });
  const left = heard.length || plan.sound === 'off' ? [] : unheard(laid, fps);
  if (left.length) notes.push(`Nothing of the footage is heard. Clear sounds in these clips: ${left.join(', ')}; a shot of two beats or more that starts there is heard over the song.`);
  if (heard.length) notes.push(`Heard over the song: ${heard.map((h) => `${h.what} in shots[${h.shot}]${h.solo ? ' (the song stops)' : ''}`).join(', ')}.`);
  return { actions, notes, windows: heard.map(({ from, to, solo, songFactor }) => ({ from, to, solo, songFactor })), sfx: sfx.filter((e) => !SMALL_CUES.has(e.cue) || !heard.some((h) => e.frame >= h.from && e.frame < h.to)) };
}
