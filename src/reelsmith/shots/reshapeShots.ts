// RS-1333: a shot plan in another shape (a 4:5 or 16:9 of a 9:16 reel). Shots, joins, beats and lines stay; the crops and
// joins are worked out again by compileShots for the new frame. Two things in the plan are measured in the old frame and
// are changed here: sizes, which are shares of the frame's width (a line 0.86 wide is a strip in 9:16 and a wall in 16:9),
// and the places of words behind a thing, whose head is at another height once the shot is cropped again.
import { RATIO_SIZES, type RatioId } from '../../../shared/reelsmith/ratios';
import type { ClipLayer, LayerMove, ShotPlan, WordLayer } from '../../../shared/reelsmith/shotPlan';
import { LAYER_SIZE, type Compiled } from './compileShots';
import { behindIn, type Laid } from './layoutShots';
import { clamp, type Frame } from './pose';
import { lineEms } from './wordBox';
import { wordFace } from './wordItems';

/** Words and cards may take this much more of the frame's height than they did. */
const GROW = 1.35;
/** ...a cut-out person none: whole in one frame, whole in the next. */
const SAME = 1;
/** The widest a resized line or layer gets, unless the plan had it wider. */
const WIDEST = 0.95;
/** Words keep this far (share of the frame) from its edges. */
const EDGE_X = 0.02, EDGE_Y = 0.03;

const round = (v: number) => Math.round(v * 1e4) / 1e4;

/** What a width (share of the frame's) is multiplied by in the other shape. There and back gives 1. */
export function sizeChange(from: RatioId, to: RatioId, grow = GROW): number {
  const a = RATIO_SIZES[from], b = RATIO_SIZES[to], r = (a.width / a.height) / (b.width / b.height);
  // the same area, unless that makes it too tall
  const k = (x: number) => Math.min(Math.sqrt(x), grow * x);
  return r <= 1 ? k(r) : 1 / k(1 / r);
}

/** The plan with its words and layers sized for the other shape. A card join is the frame itself made small: it stays. */
export function resizeShotPlan(plan: ShotPlan, ratio: RatioId): ShotPlan {
  const sized = (k: number) => (size: number) => round(Math.min(size * k, Math.max(WIDEST, size)));
  const moved = (moves: LayerMove[] | undefined, by: (n: number) => number) => (moves ? { moves: moves.map((m) => (m.size ? { ...m, size: by(m.size) } : m)) } : {});
  const line = sized(sizeChange(plan.ratio, ratio)), whole = sized(sizeChange(plan.ratio, ratio, SAME));
  const f: Frame = { W: RATIO_SIZES[ratio].width, H: RATIO_SIZES[ratio].height };
  const word = (w: WordLayer): WordLayer => ({ ...w, size: line(wordFace(w, f).share), ...moved(w.moves, line) });
  const layer = (l: ClipLayer): ClipLayer => { const by = l.as === 'cutout' ? whole : line; return { ...l, size: by(l.size ?? LAYER_SIZE[l.as]), ...moved(l.moves, by) }; };
  return { ...plan, ratio, ...(plan.words ? { words: plan.words.map(word) } : {}), ...(plan.layers ? { layers: plan.layers.map(layer) } : {}) };
}

export interface InFrame { laid: Laid; f: Frame; thingAt: Compiled['thingAt'] }

/** The new plan with each line that goes behind a thing where it was to that thing: as far up its head, as far to its side. */
export function keepBehind(plan: ShotPlan, was: InFrame, now: InFrame): { plan: ShotPlan; notes: string[] } {
  const notes: string[] = [];
  /** the line's block at one place, as shares of the frame */
  const block = (o: InFrame, index: number, size: number) => {
    const w = o.laid.words.find((x) => x.index === index)!, { px, all, em, share } = wordFace(w.words, o.f), lines = all.map((t) => t.trim().split('\n'));
    const k = size / share;
    return { w: (Math.max(...lines.flat().map((l) => lineEms(l, em))) * px * k) / o.f.W, h: (Math.max(...lines.map((l) => l.length)) * px * k) / o.f.H };
  };
  const words = plan.words?.map((w, index): WordLayer => {
    const laid = now.laid.words.find((x) => x.index === index), before = was.laid.words.find((x) => x.index === index)?.words;
    if (!w.behind || !laid || !before) return w;
    let tight = '';
    const face = wordFace(w, now.f);
    // the line's first place and each later one, with the size it has there in both shapes
    let at: [number, number] = w.at ?? [0.5, face.y], size1 = face.share, size0 = wordFace(before, was.f).share;
    const stops = [{ frame: laid.start, at }, ...(w.moves ?? []).map((m) => ({ frame: now.laid.frame(w.beat + m.beat), at: m.at }))];
    const spots = stops.map((stop, k) => {
      const move = k ? w.moves![k - 1]! : undefined;
      at = stop.at ?? at;
      if (move?.size) { size1 = move.size; size0 = before.moves![k - 1]!.size!; }
      const mid = Math.floor((stop.frame + Math.min(laid.end, stops[k + 1]?.frame ?? laid.end)) / 2);
      const shot = now.laid.shots.findIndex((s) => s.start <= mid && mid < s.end), thing = shot < 0 ? undefined : behindIn(w, shot);
      const a = thing && was.thingAt(shot, thing, mid), b = thing && now.thingAt(shot, thing, mid);
      if (!a || !b) return stop.at;
      const x0 = at[0], y0 = at[1], b0 = block(was, index, size0), b1 = block(now, index, size1);
      const A = { top: a.y / was.f.H, h: a.h / was.f.H, mid: (a.x + a.w / 2) / was.f.W }, B = { top: b.y / now.f.H, h: b.h / now.f.H, mid: (b.x + b.w / 2) / now.f.W };
      // near the head, counted in lines; further down the body, as a share of it
      const up = (y0 - A.top) / b0.h, y = up <= 1 ? B.top + up * b1.h : B.top + ((y0 - A.top) / A.h) * B.h, x = B.mid + (x0 - A.mid) * (b1.w / b0.w);
      const inside = (v: number, half: number) => (half >= 0.5 ? 0.5 : clamp(v, half, 1 - half));
      const spot: [number, number] = [round(inside(x, b1.w / 2 + EDGE_X)), round(inside(y, b1.h / 2 + EDGE_Y))];
      if (Math.abs(spot[1] - y) > b1.h * 0.5) tight = thing;
      return spot;
    });
    if (tight) notes.push(`words[${index}]: in ${plan.ratio} there is little room over "${tight}", which now hides more of the line; look at it, and give it another place or take \`behind\` off.`);
    return { ...w, ...(spots[0] ? { at: spots[0] } : {}), ...(w.moves ? { moves: w.moves.map((m, k) => (spots[k + 1] ? { ...m, at: spots[k + 1]! } : m)) } : {}) };
  });
  return { plan: words ? { ...plan, words } : plan, notes };
}
