// Stage 1's cuts and transitions that this footage asks for, with clip refs (2026-12-22, over 66 director runs). Three
// ids of 76 (whip-blur, swipe-up, zoom-through) were 57% of all transitions and sat where the skill's examples put them,
// early in the reel: stage 1 named shots for effects and moves but never one for a cut. A feature named there with its
// shots gets used (sky-recover: 0 of 39 runs before stage 1 named it, 9 of the 17 it was named in). So it now names the
// shots whose camera sweeps the same way, and one way into a place that suits what is in the picture; the next reel of
// the project gets another one, and hears its unused moves first.
import type { ShotLogClip } from './shotLog';
import type { WindowFeatures } from '../assembler/scoring';
import { footageFitText, type FitLine } from './footageFit';
import { sweepsOf, type Heading } from './carryMotion';

const PER_WAY = 3;
const tag = (c: ShotLogClip, t: string) => ((c.tags?.scores as Record<string, number> | undefined)?.[t] ?? 0);
const at = (n: number, sec: number) => `#${n}@${Math.round(sec * 10) / 10}`;
const lit = (w: WindowFeatures) => w.exposure >= 0.35 && w.sharpness >= 0.3 && !w.text;

/** The clips whose longest sweep on a lit picture goes one way (a clip is offered once: two of its shots side by side are a jump cut). */
function sweeping(clips: readonly ShotLogClip[], fps: number, way: Heading): string[] {
  return clips.flatMap((c) => {
    const s = c.kind === 'video' ? sweepsOf(c.features ?? undefined).find((x) => (c.features?.windows ?? []).some((w) => lit(w) && w.startFrame / fps <= x.from + 0.5 && w.endFrame / fps >= x.from + 0.5)) : undefined;
    return s?.way === way ? [{ ref: at(c.n, s.from), len: s.to - s.from }] : [];
  }).sort((a, b) => b.len - a.len).slice(0, PER_WAY).map((x) => x.ref);
}

/** What a picture suits as a way in: the transition, and the shots to bring in with it. Looked at on real clips. */
const WAYS_IN: ReadonlyArray<{ id: string; ok: (c: ShotLogClip, w: WindowFeatures) => boolean }> = [
  { id: 'ripple-dissolve', ok: (c, w) => tag(c, 'water') >= 0.25 && lit(w) },
  { id: 'light-leak', ok: (c, w) => tag(c, 'sunrise') >= 0.2 && lit(w) },
  { id: 'luma-blend', ok: (c, w) => tag(c, 'night') >= 0.25 && tag(c, 'night') > tag(c, 'sunrise') && (w.color?.luma ?? 1) < 0.3 && w.exposure >= 0.2 && w.sharpness >= 0.25 },
];

function wayIn(clips: readonly ShotLogClip[], fps: number, used: ReadonlySet<string>): string | undefined {
  const found = WAYS_IN.flatMap(({ id, ok }) => {
    const refs = clips.flatMap((c) => { const w = (c.features?.windows ?? []).filter((x) => ok(c, x)).sort((a, b) => b.sharpness - a.sharpness)[0]; return w ? [{ ref: at(c.n, w.startFrame / fps), s: w.sharpness }] : []; });
    return refs.length ? [{ id, refs: refs.sort((a, b) => b.s - a.s).slice(0, 2).map((r) => r.ref) }] : [];
  });
  const next = found.find((f) => !used.has(f.id)) ?? found[0];
  return next && `${next.id} into ${next.refs.join(' ')}`;
}

/** The line on cuts: "camera sweeps, cut from one into another (hard cut or whip-blur): left #4@5.8 #26@7.3". */
export function joinLines(clips: readonly ShotLogClip[], fps: number, used: ReadonlySet<string> = new Set()): string[] {
  const ways = (['left', 'right'] as const).flatMap((way) => { const refs = sweeping(clips, fps, way); return refs.length >= 2 ? [`${way} ${refs.join(' ')}`] : []; });
  const place = wayIn(clips, fps, used);
  return [
    ...(ways.length ? [`camera sweeps the same way → cut one into the next (hard, or whip-blur): ${ways.join('; ')}`] : []),
    ...(place ? [`a new place → ${place}`] : []),
  ];
}

/** Each line's features with the ones earlier reels of the project used moved to the end. */
export const unusedFirst = (lines: readonly FitLine[], used: ReadonlySet<string>): FitLine[] =>
  lines.map((l) => ({ ...l, features: [...l.features.filter((f) => !used.has(f)), ...l.features.filter((f) => used.has(f))] }));

/** Stage 1's footageFit: what the footage can carry and the cuts it asks for, what earlier reels (`history`) used last. */
export function fitAndJoins(fit: readonly FitLine[], clips: readonly ShotLogClip[], fps: number, history: ReadonlyArray<readonly string[]>): string[] {
  const used = new Set(history.flat());
  return [...footageFitText(unusedFirst(fit, used)), ...joinLines(clips, fps, used)];
}
