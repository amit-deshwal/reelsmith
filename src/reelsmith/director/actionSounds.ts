// RS-1299 (from Cardboard's "Match-Cut SFX Edit"): a sound on the action. The automatic sounds (sfx.ts) follow the edit:
// cuts, moves, lines, graphics. This adds a few that follow the footage: a whoosh on a jump, a throw or a camera swing
// inside a shot, a thud on a fall. The moments come from the clip analysis' motion curve (handshake taken out, 4 a
// second), so it costs nothing at build time. Few and quiet on purpose: at most one a shot, four a reel, none near a
// cut or another sound, none where the clips' own sound plays.
import type { AssemblyClip } from '../assembler/types';
import type { ReelPlan } from '../../../shared/reelsmith/directorPlan';
import type { SfxEvent } from './sfx';
import { STILL_TONES } from './stillShots';

/**
 * A movement counts at this much, and this many times the clip's usual motion; less is asked of a clip tagged as action.
 * Looked at on the Goa clips (2026-12-11): at 0.3 it also fired on slow pans (a pool, 0.54); from 0.6 up it finds whip
 * pans, a cut inside a clip, someone crossing close by. The curve cannot see small or steady action (push-ups, 0.39).
 */
const MIN_PEAK = 0.6;
const MIN_PEAK_ACTION = 0.4;
const PEAK_OVER_MEDIAN = 3;
/** A clip that moves this much most of the time has no one moment (as in actionFit.ts). */
const BUSY_MEDIAN = 0.3;
const ACTION_TAGS = ['action', 'falling', 'dancing', 'celebrating', 'workout'] as const;
const TAGGED = 0.35;
const FALL = 0.3;
/** Seconds kept clear of the shot's own ends and of every other sound. */
const CLEAR_SEC = 0.35;
/** Seconds between two of these. */
const APART_SEC = 2;
const MAX_A_REEL = 4;

interface Shot { startFrame: number; item: { kind?: string; durationInFrames: number; sourceAssetId?: string; srcInFrame?: number; playbackRate?: number; props?: Record<string, unknown> } }
type Clip = Pick<AssemblyClip, 'assetId' | 'sourceAnalysis' | 'shot'>;

const median = (xs: readonly number[]) => { const s = [...xs].sort((a, b) => a - b); return s[Math.floor(s.length / 2)] ?? 0; };

/** None in a slow, quiet tone or a shot list (built as written); the caller leaves out reels with a voiceover or no song. */
export function actionSounds(plan: Pick<ReelPlan, 'tone' | 'shotList'>, shots: readonly Shot[], clips: readonly Clip[], o: {
  fps: number; total: number;
  /** frames where a sound already plays */
  taken: readonly number[];
  /** frames where the clips' own sound or a voice is heard */
  quiet: ReadonlyArray<{ from: number; to: number }>;
}): SfxEvent[] {
  if (plan.shotList || STILL_TONES.has(plan.tone ?? '')) return [];
  const { fps } = o;
  const clear = CLEAR_SEC * fps;
  const found: Array<{ frame: number; peak: number; cue: 'action' | 'thud' }> = [];
  for (const { startFrame, item } of shots) {
    const rate = item.playbackRate ?? 1;
    // a ramped, rewound or reversed shot has its own sounds and its own clock
    if (item.kind !== 'video' || rate < 0.5 || rate > 1.5 || item.props?.rsFront || item.props?.rsRewind || item.props?.rsReversed) continue;
    const clip = clips.find((c) => c.assetId === item.sourceAssetId);
    const curve = clip?.sourceAnalysis?.motionCurve;
    if (!clip || !curve || curve.values.length < 4 || curve.hz <= 0) continue;
    const usual = median(curve.values);
    if (usual >= BUSY_MEDIAN) continue;
    const tag = (t: string) => (clip.shot?.scores as Record<string, number> | undefined)?.[t] ?? 0;
    const acting = ACTION_TAGS.reduce((n, t) => n + tag(t), 0) >= TAGGED;
    const least = Math.max(acting ? MIN_PEAK_ACTION : MIN_PEAK, PEAK_OVER_MEDIAN * usual);
    let best: { frame: number; peak: number } | undefined;
    for (let k = 1; k < curve.values.length; k += 1) {
      const peak = curve.values[k]!;
      if (peak < least || peak < curve.values[k - 1]! || peak < (curve.values[k + 1] ?? 0)) continue;
      // sample k is the change from (k-1)/hz to k/hz: its middle
      const frame = startFrame + Math.round((((k - 0.5) / curve.hz) * fps - (item.srcInFrame ?? 0)) / rate);
      if (frame < startFrame + clear || frame > startFrame + item.durationInFrames - clear || frame >= o.total) continue;
      if (o.taken.some((f) => Math.abs(f - frame) < clear) || o.quiet.some((q) => frame >= q.from - clear && frame <= q.to + clear)) continue;
      if (!best || peak > best.peak) best = { frame, peak };
    }
    if (best) found.push({ ...best, cue: tag('falling') >= FALL ? 'thud' : 'action' });
  }
  const kept: typeof found = [];
  for (const f of found.sort((a, b) => b.peak - a.peak || a.frame - b.frame)) {
    if (kept.length >= MAX_A_REEL) break;
    if (kept.every((k) => Math.abs(k.frame - f.frame) >= APART_SEC * fps)) kept.push(f);
  }
  return kept.sort((a, b) => a.frame - b.frame).map(({ frame, cue }) => ({ frame, cue }));
}
