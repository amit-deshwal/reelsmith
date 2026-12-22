// RS-1309: where the song dips for the footage's own sound. It used to dip for the whole section: on the Goa reel of
// 2026-12-22 a rewind on the chorus played 3.9 s about 20 dB down for a splash that filled part of it and was itself too
// quiet to hear (the reversed copy is silent too), so the reel's biggest moment had no sound. Now the song dips where the
// analysis hears something in the shot, and not at all for a splash or waves too quiet to carry the moment.
import type { AtomicAction } from '../../editor/reducerActions';
import type { AssemblyClip } from '../assembler/types';
import { LIVELY, soundWord, type SoundTag } from '../../../shared/reelsmith/clipSounds';
import type { Tone } from '../../../shared/reelsmith/directorPlan';
import { continuingSound, heardClip, jCutLeadIn, levelNatural, musicUnderVoice, sourceLevel, VOICE_ONLY_PROP, type NaturalWindow } from './naturalSound';
import { STILL_TONES } from './stillShots';

type Analysis = AssemblyClip['sourceAnalysis'];
const VOICE_TAGS: ReadonlySet<SoundTag> = new Set(['talking', 'laughter', 'cheering', 'shouting']);
/** Room around a sound, so the dip is down before it and up after it. */
const PAD_SEC = 0.2;
/** Sounds closer than this share one dip (a song pumping up and down between two laughs is worse than one dip). */
const JOIN_SEC = 0.8;
/** A shot heard for this much of its length is heard whole. */
const WHOLE = 0.7;
/**
 * A splash or waves under this level (dBFS, as NATURAL_TARGET_DB) stay under the dipped song even raised 6 dB: by that
 * calibration -32 sits about 4 dB below it. A voice may be quieter: the song dips further for it.
 */
export const WATER_FLOOR_DB = -32;

export interface HeardStretches {
  /** source frames to dip for; [from, to] of the shot when it is heard whole */
  spans: Array<[number, number]>;
  /** someone is heard (the song may dip further under a quiet voice) */
  voice: boolean;
  /** the sound that is there but too quiet to dip for */
  tooQuiet?: SoundTag;
}

/** What of the source stretch [from, to) is worth dipping the song for. Not measured, or nothing named: the whole shot. */
export function heardStretches(a: Analysis | undefined, from: number, to: number, fps: number): HeardStretches {
  const whole: HeardStretches = { spans: [[from, to]], voice: true };
  if (!a?.sounds) return whole;
  const level = sourceLevel(a.windows, from, to);
  const moments = a.sounds.filter((m) => (LIVELY.has(m.tag) || m.tag === 'talking' || m.tag === 'waves') && Math.min(to, m.to * fps) - Math.max(from, m.from * fps) >= 0.25 * fps);
  const speech = a.windows.filter((w) => w.speech && w.endFrame > from && w.startFrame < to);
  if (!moments.length && !speech.length) return whole;
  const voice = speech.length > 0 || moments.some((m) => VOICE_TAGS.has(m.tag));
  if (!voice && level !== undefined && level < WATER_FLOOR_DB) return { spans: [], voice, tooQuiet: moments[0]!.tag };
  const pad = PAD_SEC * fps;
  const raw = [...moments.map((m): [number, number] => [m.from * fps, m.to * fps]), ...speech.map((w): [number, number] => [w.startFrame, w.endFrame])]
    .map(([x, y]): [number, number] => [Math.max(from, Math.round(x - pad)), Math.min(to, Math.round(y + pad))]).sort((x, y) => x[0] - y[0]);
  const spans: Array<[number, number]> = [];
  for (const s of raw) { const last = spans.at(-1); if (last && s[0] - last[1] <= JOIN_SEC * fps) last[1] = Math.max(last[1], s[1]); else spans.push([...s]); }
  return spans.reduce((n, [x, y]) => n + y - x, 0) >= (to - from) * WHOLE ? { spans: [[from, to]], voice } : { spans, voice };
}

type Base = { startFrame: number; item: { id: string; kind: string; durationInFrames: number; props?: Record<string, unknown>; sourceAssetId?: string; srcInFrame?: number; playbackRate?: number } };

/**
 * One heard section: its clips get their sound back, a J-cut leads into it, and the song's dips are returned (reel
 * frames). `solo` stops the song for the whole section. `actions` is edited in place; `bases` are its base-lane shots.
 */
export function hearSection(actions: AtomicAction[], bases: readonly Base[], o: {
  mode: 'under' | 'solo'; from: number; to: number; clips: readonly AssemblyClip[]; fps: number; tone?: Tone; id: string; where: string; warn: (m: string) => void;
}): NaturalWindow[] {
  const { fps } = o;
  const solo = o.mode === 'solo';
  const windows: NaturalWindow[] = [];
  const add = (from: number, to: number, songFactor = 1) => { windows.push({ from: Math.max(o.from, from), to: Math.max(from + 1, Math.min(o.to, to)), solo, songFactor }); };
  let any = false;
  let first: Base | undefined;
  let quiet: SoundTag | undefined;
  for (const base of bases) {
    const it = base.item;
    if (it.kind !== 'video' || it.props?.rsRewind) continue;
    any = true;
    const clip = o.clips.find((x) => x.assetId === it.sourceAssetId);
    const rate = it.playbackRate ?? 1, from = it.srcInFrame ?? 0, to = from + it.durationInFrames * rate;
    // RS-1258: a quiet clip is raised toward a voice close to the phone, and the song dips further under it
    const lv = levelNatural(sourceLevel(clip?.sourceAnalysis?.windows, from, to));
    const heard = heardClip(it, lv.clipGain);
    // RS-1293: talking over the clip's own music under the song: only the voice plays (split before the commit)
    const item = !solo && musicUnderVoice(clip?.sourceAnalysis, from, to, fps) ? { ...heard, props: { ...heard.props, [VOICE_ONLY_PROP]: true } } : heard;
    const next = { ...base, item };
    actions[actions.indexOf(base as never)] = next as never;
    if (base === bases[0]) first = next;
    if (solo) continue;
    // a calm reel is heard shot by shot: a dip that comes and goes inside one would be the busiest thing in it
    const h = STILL_TONES.has(o.tone ?? '') ? { spans: [[from, to] as [number, number]], voice: true } : heardStretches(clip?.sourceAnalysis, from, to, fps);
    if (h.tooQuiet) quiet = h.tooQuiet;
    for (const [a, b] of h.spans) add(Math.round(base.startFrame + (a - from) / rate), Math.round(base.startFrame + (b - from) / rate), h.voice ? lv.songFactor : 1);
  }
  if (solo) add(o.from, o.to);
  if (!any) { o.warn(`${o.where}: naturalSound needs video footage; its photos have no sound.`); return solo ? windows : []; }
  if (!windows.length && quiet) o.warn(`${o.where}: its ${soundWord(quiet).replace(/^a /, '')} is too quiet to hear, so the song plays on instead of dipping for it.`);
  // RS-1258: a J-cut: the first clip's sound comes in a moment before its picture (the song is already down for it)
  const opens = windows.find((w) => w.from <= o.from + 1);
  const lead = first && opens ? jCutLeadIn(first as never, fps, o.id) : null;
  if (first && opens && lead) {
    actions[actions.indexOf(first as never)] = { ...first, item: continuingSound(first.item as never) } as never;
    // the lead-in plays the same sound as its clip (its voice only, when the clip has it)
    if (first.item.props?.[VOICE_ONLY_PROP]) lead.item.props = { ...(lead.item.props as Record<string, unknown>), [VOICE_ONLY_PROP]: true };
    actions.push(lead as unknown as AtomicAction);
    if (!solo) opens.from = lead.startFrame;
  }
  return windows;
}
