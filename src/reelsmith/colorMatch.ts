// RS-1287: colour matched from shot to shot. Clips from several phones cut together jump in colour, and a look on top
// does not fix that. Shots are grouped into scenes (filmed within SCENE_GAP of each other); for each shot the reel plays
// (its own stretch of the clip, not the whole clip):
//  1. camera: when a scene mixes phones, each phone's typical grey cast and brightness are moved to those of the phone
//     that filmed the scene's best shot (the difference between phones, measured over all their shots in the scene);
//  2. greys: a shot whose near-grey pixels are still tinted gets the tint taken out, but only the part beyond a small
//     dead zone (a phone's own white balance is trusted within it);
//  3. exposure: brightness is moved to the scene's middle, again only beyond a dead zone, so cuts inside a scene do not
//     jump in brightness while a consistent set of shots stays as it is;
//  4. guard: a correction that would push skin out of the skin-tone range loses its colour part (brightness only).
// The result is one gain per channel, put on the clip as the colour-wheels effect BEFORE any look (shotMatch.matchEffect).
// Night shots (very dark by intent) are neither moved nor counted. Tuned on the Goa set (two iPhones): cuts inside a
// scene jump 41% less (mean colour ΔE), and either phone's shots alone move 4-8% on average.
import { inSkinRange, lumaOf, type Rgb, type ShotColor } from '../../shared/reelsmith/shotColor';
import { NIGHT_LUMA, type Gain } from './shotMatch';

export interface MatchShot {
  /** the timeline item */
  key: string;
  color: ShotColor;
  /** sharpness and exposure of the stretch it plays (0..1), to pick each scene's reference */
  quality: number;
  captureTimeMs?: number;
  /** the camera that filmed it (make and model); shots without one count as one unknown camera */
  camera?: string;
}

export interface ShotCorrection {
  gain: Gain;
  /** which scene it belongs to (0..) and that scene's reference shot */
  scene: number;
  ref: string;
  /** what changed, for the build report: brightness ratio and warmth (red over blue) ratio */
  brighter: number;
  warmer: number;
  /** moved toward another phone's colour (the scene mixes phones) */
  camera?: boolean;
  /** the colour part was dropped to keep skin in range */
  skinKept?: boolean;
}

/** Shots more than this apart in capture time are different scenes (s). */
export const SCENE_GAP_SEC = 3 * 60 * 60;
/** How far toward the reference phone (1 = all the way) and how far one phone may be moved. */
const CAMERA_STRENGTH = 0.9;
const CAMERA_CAST_RANGE: [number, number] = [0.85, 1.15];
const CAMERA_LUMA_RANGE: [number, number] = [0.8, 1.25];
/** A grey tint within this (2% per channel) is left to the phone; beyond it, this much of the rest is taken out. */
const GREY_DEAD_ZONE = 1.02;
const GREY_STRENGTH = 0.8;
/** Brightness within 5% of the scene's middle is left alone; beyond it the shot is brought to the edge of that band. */
const EXPOSURE_DEAD_ZONE = 1.05;
const TOTAL_RANGE: [number, number] = [0.7, 1.4];
const NEGLIGIBLE = 0.02;
const UNKNOWN_CAMERA = '?';

const clamp = (v: number, [lo, hi]: [number, number]) => Math.min(hi, Math.max(lo, v));
const times = (c: Rgb, g: readonly number[]): Rgb => ({ r: c.r * g[0]!, g: c.g * g[1]!, b: c.b * g[2]! });
const channels = (c: Rgb) => [c.r, c.g, c.b];
/** colour cast with luma divided out: (1,1,1) is neutral */
const castOf = (c: Rgb) => { const l = Math.max(1e-4, lumaOf(c)); return channels(c).map((v) => v / l); };
/** gains that leave luma where it is (a pure colour change) */
const lumaNeutral = (g: number[]) => { const l = 0.2126 * g[0]! + 0.7152 * g[1]! + 0.0722 * g[2]!; return g.map((v) => v / l); };
const median = (xs: readonly number[]) => {
  const s = [...xs].sort((a, b) => a - b), m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};
/** a ratio with its dead zone taken off: 1 inside the band, the part beyond its edge outside */
const beyond = (ratio: number, zone: number) => (ratio > zone ? ratio / zone : ratio < 1 / zone ? ratio * zone : 1);

/** Shots grouped into scenes by capture time (shots without one form one scene of their own). */
function scenesOf(shots: readonly MatchShot[]): MatchShot[][] {
  const timed = shots.filter((s) => s.captureTimeMs !== undefined).sort((a, b) => a.captureTimeMs! - b.captureTimeMs!);
  const out: MatchShot[][] = [];
  for (const s of timed) {
    const last = out[out.length - 1];
    if (last && s.captureTimeMs! - last[last.length - 1]!.captureTimeMs! <= SCENE_GAP_SEC * 1000) last.push(s);
    else out.push([s]);
  }
  const untimed = shots.filter((s) => s.captureTimeMs === undefined);
  if (untimed.length) out.push(untimed);
  return out;
}

/** Each camera's typical grey cast (median over its shots that show greys) and brightness in one scene. */
function camerasOf(scene: readonly MatchShot[]): Map<string, { cast?: number[]; luma: number }> {
  const byCamera = new Map<string, MatchShot[]>();
  for (const s of scene) byCamera.set(s.camera ?? UNKNOWN_CAMERA, [...(byCamera.get(s.camera ?? UNKNOWN_CAMERA) ?? []), s]);
  return new Map([...byCamera].map(([camera, shots]) => {
    const casts = shots.flatMap((s) => (s.color.grey ? [castOf(s.color.grey)] : []));
    return [camera, { ...(casts.length ? { cast: [0, 1, 2].map((i) => median(casts.map((c) => c[i]!))) } : {}), luma: median(shots.map((s) => s.color.luma)) }];
  }));
}

/** One correction per shot that needs one; shots left out stay as they are. */
export function planColorMatch(shots: readonly MatchShot[]): Map<string, ShotCorrection> {
  const out = new Map<string, ShotCorrection>();
  const day = shots.filter((s) => s.color.luma >= NIGHT_LUMA);
  scenesOf(day).forEach((scene, k) => {
    const ref = [...scene].sort((a, b) => b.quality - a.quality)[0]!;
    const cameras = camerasOf(scene);
    const refCamera = cameras.get(ref.camera ?? UNKNOWN_CAMERA)!;
    const middle = median(scene.map((s) => s.color.luma));
    for (const s of scene) {
      // 1. camera: this phone's typical cast and brightness toward the reference phone's
      const own = cameras.get(s.camera ?? UNKNOWN_CAMERA)!;
      let cameraCast = [1, 1, 1], cameraLuma = 1;
      if (cameras.size > 1 && own !== refCamera) {
        const from = own.cast, to = refCamera.cast;
        if (from && to) cameraCast = lumaNeutral(from.map((v, i) => clamp((to[i]! / v) ** CAMERA_STRENGTH, CAMERA_CAST_RANGE)));
        cameraLuma = clamp((refCamera.luma / own.luma) ** CAMERA_STRENGTH, CAMERA_LUMA_RANGE);
      }
      // 2. greys: the tint left after the camera's part, beyond the dead zone
      const grey = s.color.grey ? lumaNeutral(castOf(s.color.grey).map((v, i) => beyond(1 / (v * cameraCast[i]!), GREY_DEAD_ZONE) ** GREY_STRENGTH)) : [1, 1, 1];
      // 3. exposure: toward the scene's middle, beyond the dead zone
      const bright = clamp(cameraLuma * beyond(middle / (s.color.luma * cameraLuma), EXPOSURE_DEAD_ZONE), TOTAL_RANGE);
      let gain = cameraCast.map((v, i) => clamp(v * grey[i]! * bright, TOTAL_RANGE)) as Gain;
      let skinKept = false;
      // 4. skin must stay skin: when the colour part pushes it out of range (and it was in range), keep only the brightness
      if (s.color.skin && inSkinRange(s.color.skin) && !inSkinRange(times(s.color.skin, gain))) {
        gain = [bright, bright, bright].map((v) => clamp(v, TOTAL_RANGE)) as Gain;
        skinKept = true;
      }
      if (!gain.some((g) => Math.abs(g - 1) > NEGLIGIBLE)) continue;
      const r2 = (v: number) => Math.round(v * 100) / 100;
      out.set(s.key, {
        gain: gain.map((v) => Math.round(v * 1000) / 1000) as Gain, scene: k, ref: ref.key,
        brighter: r2(lumaOf(times(s.color, gain)) / Math.max(1e-3, s.color.luma)), warmer: r2(gain[0] / gain[2]),
        ...(cameras.size > 1 && own !== refCamera ? { camera: true } : {}), ...(skinKept ? { skinKept } : {}),
      });
    }
  });
  return out;
}

/** The build report's line: how many shots were balanced and matched, in how many scenes, the biggest changes. */
export function colorMatchNote(plan: ReadonlyMap<string, ShotCorrection>, label: (key: string) => string): string | null {
  if (!plan.size) return null;
  const list = [...plan.entries()];
  const scenes = new Set(list.map(([, c]) => c.scene)).size;
  const words = (c: ShotCorrection) => [
    Math.abs(c.brighter - 1) >= 0.05 ? `${c.brighter > 1 ? 'brighter' : 'darker'} ${Math.round(Math.abs(c.brighter - 1) * 100)}%` : '',
    Math.abs(c.warmer - 1) >= 0.04 ? `${c.warmer > 1 ? 'warmer' : 'cooler'} ${Math.round(Math.abs(c.warmer - 1) * 100)}%` : '',
  ].filter(Boolean).join(', ');
  const biggest = list.map(([k, c]) => ({ k, c, size: Math.abs(c.brighter - 1) + Math.abs(c.warmer - 1) })).sort((a, b) => b.size - a.size).slice(0, 3)
    .filter((x) => words(x.c)).map((x) => `${label(x.k)} ${words(x.c)}`);
  const skin = list.filter(([, c]) => c.skinKept).length;
  const phones = list.filter(([, c]) => c.camera).length;
  return `Colour matched ${list.length} shot${list.length === 1 ? '' : 's'} before the look (greys balanced, brightness evened out within each scene${phones ? `, ${phones} moved to the main phone's colour` : ''}; ${scenes} scene${scenes === 1 ? '' : 's'})${biggest.length ? `: ${biggest.join('; ')}` : ''}${skin ? `; ${skin} kept to brightness only so skin stays skin` : ''}.`;
}
