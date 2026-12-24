// RS-1319: a wide shot shown whole in a tall reel is a strip between two blurred bands (a 4:3 group photo is 42% of a 9:16
// frame, a 16:9 clip 32%), and in the trek reel of 2026-12-24 the eight people in it were a hand's width tall. The people
// rarely reach both edges, so the strip is enlarged until they do: nobody is cut off and the bands shrink by what was only
// background. Runs before the lines are laid out, which read where the heads land from the same scale.
import type { AtomicAction } from '../../editor/reducerActions';
import type { PeopleFinder } from './aimMarkers';
import { headOf } from './aimMarkers';
import { scaleRange } from '../titleClear';
import { UPSCALE_SOFT } from '../qualityLint';
import { looksUnder, type Add, type Canvas, type ShotAsset } from './underLine';

/** Room kept beside the outermost people, as a share of the picture's width. */
const ROOM = 0.03;
/** Less than this is not worth moving a shot for. */
const LEAST = 1.08;
/** Looks at one clip of a section (a ramp plays it in several pieces, all enlarged alike). */
const SHOTS = 6;

/** How much a whole-shown picture may be enlarged, and its x (% of canvas), so that [x0, x1] of it stays on screen. */
export function closerFit(item: Pick<Add['item'], 'width' | 'height' | 'keyframes'>, canvas: Canvas, span: readonly [number, number]): { scale: number; x: number } | null {
  const w = item.width ?? 0, h = item.height ?? 0;
  if (!(w > 0 && h > 0) || w / h <= canvas.width / canvas.height) return null;
  const x0 = Math.max(0, span[0] - ROOM), x1 = Math.min(1, span[1] + ROOM);
  const [lo, hi] = scaleRange({ keyframes: item.keyframes }, 'x');
  const drawn = canvas.width / w;
  const scale = Math.min(1 / (x1 - x0), (canvas.height / h) / drawn, UPSCALE_SOFT / drawn) / hi;
  if (!(scale * lo >= 1) || scale < LEAST) return null;
  // the people's middle on the canvas's, as far as the picture's own edges stay outside the frame at its smallest
  const most = ((scale * lo - 1) / 2) * 100;
  const x = Math.max(-most, Math.min(most, (0.5 - (x0 + x1) / 2) * scale * hi * 100));
  return { scale: Math.round(scale * 1000) / 1000, x: Math.round(x * 100) / 100 };
}

/** The clip a piece plays, by section and name: a steadied or slowed copy has a file of its own and may have no asset. */
const clipKey = (a: Add) => `${String(propsOf(a).rsSection)}|${String(a.item.name ?? a.item.src).replace(/ \(3D front\)$/, '')}`;
const propsOf = (a: Add) => (a.item.props ?? {}) as { rsFillBase?: unknown; rsFront?: unknown; rsSection?: unknown };
const place = (a: Add, fit: { scale: number; x: number }) => {
  const kfs = a.item.keyframes?.scale;
  a.item = { ...a.item, ...(kfs?.length
    ? { transform: { x: fit.x, y: 0 }, keyframes: { ...a.item.keyframes, scale: kfs.map((k) => ({ ...k, value: k.value * fit.scale })) } }
    : { transform: { scale: fit.scale, scaleX: fit.scale, scaleY: fit.scale, x: fit.x, y: 0 } }) };
};

/** Enlarges (in place) every clip shown over its blurred copy to the people in it. Returns how many clips it enlarged. */
export async function closeInOnPeople(actions: AtomicAction[], assets: readonly ShotAsset[], canvas: Canvas, fps: number, find: PeopleFinder): Promise<number> {
  const byId = new Map(assets.map((a) => [a.id, a]));
  const adds = actions.filter((a): a is Add => a.type === 'add' && (a.item.kind === 'video' || a.item.kind === 'image'));
  const groups = new Map<string, Add[]>();
  for (const a of adds) {
    if (a.item.backgroundFill !== true || !propsOf(a).rsFillBase || propsOf(a).rsFront || a.item.transform || a.item.keyframes?.x?.length) continue;
    const key = clipKey(a);
    groups.set(key, [...(groups.get(key) ?? []), a]);
  }
  let done = 0;
  for (const [key, group] of groups) {
    const first = group[0]!;
    // the person cut out over the picture (photo-3d) grows with it, and grows the most
    const fronts = adds.filter((a) => propsOf(a).rsFront && !a.item.transform && clipKey(a) === key);
    const from = Math.min(...group.map((a) => a.startFrame ?? 0));
    const to = Math.max(...group.map((a) => (a.startFrame ?? 0) + a.item.durationInFrames));
    let x0 = 1, x1 = 0;
    for (const { shot } of looksUnder(group, byId, canvas, fps, from, to, SHOTS)) {
      for (const p of await find(shot).catch(() => [])) {
        const head = headOf(p, shot);
        x0 = Math.min(x0, p.x, head.x); x1 = Math.max(x1, p.x + p.w, head.x + head.w);
      }
    }
    if (x1 <= x0) continue; // nobody found: whatever the shot is of stays whole
    const all = [...group, ...fronts];
    const values = all.flatMap((a) => scaleRange({ keyframes: a.item.keyframes }, 'x'));
    const fit = closerFit({ width: first.item.width, height: first.item.height, keyframes: { scale: [Math.min(...values), Math.max(...values)].map((value, frame) => ({ frame, value })) } }, canvas, [Math.max(0, x0), Math.min(1, x1)]);
    if (!fit) continue;
    for (const a of all) place(a, fit);
    done += 1;
  }
  return done;
}
