// What the built shots do to the viewer's eye and ear, measured for the review. RS-1228 eye trace (Murch's fourth
// rule): on a fast cut the eye is still where the last subject was, so a subject on the far side of the frame is lost.
// RS-1225: a shot where someone talks most of the time while their sound is off under the song reads as a mistake.
// RS-1285: the same for a laugh, a cheer or a splash on screen, and a heard shot whose own sound is a second song.
import type { AssemblyClip } from '../assembler/types';
import { focusForRange } from '../titleClear';
import { LIVELY, soundCover, soundWord } from '../../../shared/reelsmith/clipSounds';
import { heardStretches } from './naturalPass';
import { flips as turnsRound, flowEnd, subjectOnCanvas } from './shotFlow';

/** Shots this short (seconds) are fast cuts, where eye trace matters. */
const FAST_CUT_SEC = 0.9;

export { subjectOnCanvas };

export interface TracedShot {
  startFrame: number;
  item: { kind: string; sourceAssetId?: string; srcInFrame?: number; durationInFrames: number; playbackRate?: number; volume?: number; props?: Record<string, unknown> };
}

export interface ShotTrace {
  eyeJumps: Array<{ section: number; at: number; jump: number }>;
  /** RS-1281: fast cuts where the movement turns round (both shots clearly moving sideways, opposite ways) */
  flips: Array<{ section: number; at: number }>;
  voices: Array<{ section: number; at: number; seconds: number }>;
  /** RS-1285: a laugh, cheer, shout or splash the shot shows while its sound is off under the song (reel seconds) */
  heard: Array<{ section: number; at: number; sound: string; peak: number }>;
  /** RS-1285: heard shots whose own sound is mostly music (a car stereo, the club): two songs at once under the song */
  musicHeard: Array<{ section: number; at: number }>;
}

/**
 * The frames where a new shot starts. A cut is a new shot on the base lane (V2); a velocity or speed ramp splits one shot
 * into rate segments that carry on in the same clip, which is not a cut.
 */
export function newShots(base: readonly TracedShot[], fps: number): number[] {
  const cuts: number[] = [];
  base.forEach((a, k) => {
    const prev = base[k - 1]?.item;
    const carriesOn = prev && base[k - 1]!.startFrame + prev.durationInFrames === a.startFrame && prev.sourceAssetId === a.item.sourceAssetId
      && Math.abs((prev.srcInFrame ?? 0) + prev.durationInFrames * (prev.playbackRate ?? 1) - (a.item.srcInFrame ?? 0)) < fps * 0.5;
    if (!carriesOn && cuts.at(-1) !== a.startFrame) cuts.push(a.startFrame);
  });
  return cuts;
}

/** Eye jumps at fast cuts and muted voices, over the base-lane shots in time order (`cuts`: frames where a new shot starts). */
export function traceShots(base: readonly TracedShot[], cuts: readonly number[], clips: readonly AssemblyClip[], o: { fps: number; W: number; H: number; music: boolean }): ShotTrace {
  const { fps } = o;
  const clipOf = (a: TracedShot) => clips.find((x) => x.assetId === a.item.sourceAssetId);
  const sectionOf = (a: TracedShot) => Number(String(a.item.props?.rsSection ?? '').split('-')[0]) - 1;
  const span = (a: TracedShot) => { const from = a.item.srcInFrame ?? 0; return { from, to: from + Math.round(a.item.durationInFrames * (a.item.playbackRate ?? 1)) }; };
  const sec = (f: number) => Math.round((f / fps) * 10) / 10;
  const subjectAt = (a: TracedShot, atEnd: boolean) => {
    const c = clipOf(a);
    if (!c?.width || !c.height) return undefined;
    const { from, to } = span(a);
    const src = atEnd ? Math.max(from, to - Math.round(fps * 0.5)) : from;
    const rect = focusForRange(c, src, src + Math.round(fps * 0.5));
    return rect ? subjectOnCanvas(rect, { width: c.width, height: c.height }, o.W, o.H) : undefined;
  };
  const eyeJumps: ShotTrace['eyeJumps'] = [];
  const flips: ShotTrace['flips'] = [];
  const half = Math.round(fps * 0.5);
  base.forEach((a, k) => {
    const prev = base[k - 1];
    if (!prev || !cuts.includes(a.startFrame) || prev.startFrame + prev.item.durationInFrames !== a.startFrame) return;
    if (Math.min(prev.item.durationInFrames, a.item.durationInFrames) > fps * FAST_CUT_SEC) return;
    const p = subjectAt(prev, true), q = subjectAt(a, false);
    const section = sectionOf(a);
    if (section < 0) return;
    if (p && q) eyeJumps.push({ section, at: sec(a.startFrame), jump: Math.round(Math.hypot(p.x - q.x, p.y - q.y) * 100) / 100 });
    const cp = clipOf(prev), ca = clipOf(a);
    if (cp && ca && turnsRound(flowEnd(cp, Math.max(span(prev).from, span(prev).to - half), half, o), flowEnd(ca, span(a).from, half, o))) flips.push({ section, at: sec(a.startFrame) });
  });
  const voices: ShotTrace['voices'] = [];
  if (o.music) for (const a of base) {
    if (a.item.kind !== 'video' || (a.item.volume ?? 0) > 0 || a.item.props?.rsRewind || a.item.durationInFrames < fps * 1.5) continue;
    const { from, to } = span(a);
    const ws = (clipOf(a)?.sourceAnalysis?.windows ?? []).filter((w) => w.endFrame > from && w.startFrame < to);
    const talking = ws.filter((w) => w.speech).reduce((n, w) => n + Math.min(to, w.endFrame) - Math.max(from, w.startFrame), 0);
    const section = sectionOf(a);
    if (section >= 0 && talking > (to - from) * 0.6) voices.push({ section, at: sec(a.startFrame), seconds: sec(a.item.durationInFrames) });
  }
  const heard: ShotTrace['heard'] = [];
  const musicHeard: ShotTrace['musicHeard'] = [];
  if (o.music) for (const a of base) {
    if (a.item.kind !== 'video' || a.item.props?.rsRewind) continue;
    const section = sectionOf(a);
    const moments = clipOf(a)?.sourceAnalysis?.sounds;
    if (section < 0 || !moments?.length) continue;
    const { from, to } = span(a);
    const s0 = from / fps, s1 = to / fps;
    if ((a.item.volume ?? 0) > 0) {
      // music with people heard over it (a laugh in the car) is what the section is for, not a second song; RS-1293: so is
      // talking the classifier hears under it (the build plays only the voice of such a clip)
      const people = moments.some((x) => (LIVELY.has(x.tag) || x.tag === 'talking') && Math.min(s1, x.to) - Math.max(s0, x.from) >= 0.5)
        || (clipOf(a)?.sourceAnalysis?.windows ?? []).some((w) => w.speech && w.endFrame > from && w.startFrame < to);
      if (!people && soundCover(moments, 'music', s0, s1) > (s1 - s0) * 0.6) musicHeard.push({ section, at: sec(a.startFrame) });
      continue;
    }
    // the loudest lively moment inside the shot, at least half a second of it on screen
    const m = moments.filter((x) => LIVELY.has(x.tag) && Math.min(s1, x.to) - Math.max(s0, x.from) >= 0.5).sort((x, y) => y.peak - x.peak)[0];
    // RS-1309: a splash too quiet to hear is not a missed moment (the build would not dip the song for it)
    if (m && heardStretches(clipOf(a)?.sourceAnalysis, from, to, fps).spans.length) heard.push({ section, at: Math.round((a.startFrame / fps + Math.max(0, m.from - s0) / (a.item.playbackRate ?? 1)) * 10) / 10, sound: soundWord(m.tag), peak: m.peak });
  }
  return { eyeJumps, flips, voices, heard, musicHeard };
}
