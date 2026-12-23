// Which moment of a clip to use: the best-scoring stretch inside one camera shot, away from stretches already used.
import type { AssemblyClip } from './types';
import { fitAction } from './actionFit';

export type Range = [number, number];

/** Source start (frames) for `len` frames of `clip`, away from `used` ranges by `gap`, inside one camera shot; with `fps`, holding a whole action. */
export function pickMoment(clip: AssemblyClip, len: number, used: Range[], gap: number, fps?: number): number | null {
  if (clip.kind === 'image') return 0;
  const end = Math.floor(clip.durationInFrames);
  const pad = 6;
  const a = clip.sourceAnalysis;
  const bounds = [0, ...(a?.shotBoundariesFrame ?? []).filter((f) => f > 0 && f < end), end].sort((x, y) => x - y);
  const score = (s: number): number => {
    if (a?.windows.length) {
      return a.windows.reduce((sum, w) => sum + Math.max(0, Math.min(s + len, w.endFrame) - Math.max(s, w.startFrame)) * w.score, 0) / len;
    }
    return 1 - Math.abs(s - (clip.bestStartFrame ?? 0)) / Math.max(1, end);
  };
  const clear = (s: number, g: number) => used.every(([u0, u1]) => s + len + g <= u0 || s >= u1 + g);
  for (const g of [gap, 0]) {
    let best: { s: number; v: number; lo: number; hi: number } | null = null;
    for (let i = 0; i < bounds.length - 1; i += 1) {
      const lo = bounds[i]! + (i > 0 ? pad : 0);
      const hi = bounds[i + 1]! - (i < bounds.length - 2 ? pad : 0) - len;
      for (let s = lo; s <= hi; s += 3) {
        if (!clear(s, g)) continue;
        const v = score(s);
        if (!best || v > best.v + 1e-9) best = { s, v, lo, hi };
      }
    }
    // RS-1286: every stretch inside one camera shot shows burned-in text: a clean stretch across a cut in the clip beats it
    if (best && showsText(clip, best.s, len)) {
      let clean: typeof best | null = null;
      for (let s = 0; s <= end - len; s += 3) if (clear(s, g) && !showsText(clip, s, len) && (!clean || score(s) > clean.v + 1e-9)) clean = { s, v: score(s), lo: s, hi: s };
      if (clean) best = clean;
    }
    // M12: a clear action in the clip completes inside the shot (moved at most half a second, on an almost as good stretch)
    if (best) {
      const b = best;
      return fps ? fitAction(a?.motionCurve, fps, b.s, len, { lo: b.lo, hi: b.hi, maxShift: Math.round(fps / 2), ok: (s) => clear(s, g) && score(s) >= b.v - 0.05 }) : b.s;
    }
  }
  return null;
}

/** RS-1286: does `len` frames from `s` show text burned into the clip (a watermark, a burned-in caption)? */
export const showsText = (clip: AssemblyClip, s: number, len: number) =>
  !!clip.sourceAnalysis?.windows.some((w) => w.text && Math.min(s + len, w.endFrame) > Math.max(s, w.startFrame));

/** RS-1286: a start moved for some other reason (a livelier stretch) keeps clear of burned-in text when `picked` was. */
export const clearOfText = (clip: AssemblyClip, moved: number, picked: number, len: number) =>
  showsText(clip, moved, len) && !showsText(clip, picked, len) ? picked : moved;
