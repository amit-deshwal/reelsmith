// RS-1320: draws a laid-out shot plan as one timeline batch. Joins are drawn with ordinary clips: per-frame poses baked to
// keyframes, and the object cut-outs (or holes) of the saved masks, so a join is editable like anything else.
// Lanes: V2 the shot, V3-V5 a shot with a hole in it, a whip's other half or a spinning thing, V6-V8 the last shot as a card,
// V9-V20 the plan's own layers, T text, P1-P4 a thing the words go behind, P5 up what is over the words (a popped-in subject).
import type { AtomicAction } from '../../editor/reducerActions';
import type { ObjectBox, ObjectTrack } from '../../../shared/reelsmith/objectTrack';
import { steadyBoxAt } from '../../../shared/reelsmith/objectTrack';
import { LONG_ACCENTS, partOf, type LayerKind, type LayerMove } from '../../../shared/reelsmith/shotPlan';
import { outlineLikeness } from '../../../shared/reelsmith/objectTrack';
import { stableId } from '../assembler/rng';
import { fillTransformForContent, fillTransformForFocus } from '../cropFocus';
import { clipHeading } from '../director/carryMotion';
import { focusForRange } from '../titleClear';
import { FRONT_CUTOUT } from '../director/frontCutout';
import { textStyleById } from '../director/moves';
import { isClipTextStyle, styleText } from '../director/textStyles';
import { resolveParams } from '../director/planSections';
import type { SfxEvent } from '../director/sfx';
import { OBJECT_MATTE_PROP } from '../personMattes';
import { ACCENT_CUE, accentFx, accentSec, type Effect } from './accentFx';
import { wordItems } from './wordItems';
import { boxOnCanvas, clamp, coverRect, coverScale, easeIn, easeInOut, easeOut, fillScale, inFrame, keepCovered, lerp, meet, pictureOn, placeAt, poseFor, poseKeyframes, towards, turnedAbout, zoomLerp, type Frame, type Picture, type Place, type Pose, type Rect } from './pose';
import { behindIn, needKey, pieceFrame, pieceKey, sourceFrame, sourceSec, type Laid, type LaidShot, type Playing, type Tracks } from './layoutShots';

/** What a clip's object cut-out does; added after shot matching and the look (withShotCutouts). */
interface Cut { white?: number; invert?: number; /** a round window instead of a thing: its middle and radius, for the circle mask */ circle?: [number, number, number]; /** a whole shot as torn paper, or painted on over so many seconds */ torn?: Record<string, number>; brush?: Record<string, number> }
export interface Compiled { actions: AtomicAction[]; sfx: SfxEvent[]; warnings: string[]; joins: Array<{ shot: number; type: string; asked: string }>; /** text items that may be moved off faces */ lines: Set<string>; /** where a thing of a shot (by its place in the plan) is on the canvas at a reel frame */ thingAt: (shot: number, what: string, frame: number) => Rect | null }

const CARD = 0.46;
/** A layer's width (share of the frame's) when the plan gives none. */
export const LAYER_SIZE: Record<LayerKind, number> = { card: 0.44, circle: 0.44, cutout: 0.6 };
/** A torn photo's width (share of the frame's) as it lies there, and how far past the frame it has grown at the cut. */
const TORN = 0.55, TORN_OVER = 1.3;
/** Canvas pixels per source pixel at which two things meet, past which the meeting is soft. */
const SOFT_MEET = 2;
/** A face keeps this much clear of the frame's edge (share of the frame) through the camera's move... */
const FACE_GAP = 0.02;
/** ...but a close-up that nearly fills the frame may still grow this much. */
const LEAST_ZOOM = 1.12;
/** Below this the two things of a match zoom do not look like one shape. */
export const LIKE = 0.7;
/** the engine's own text style: a word as wide as the frame */
export const POSTER = 'poster';

export function compileShots(laid: Laid, tracks: Tracks, f: Frame, fps: number, seed: number): Compiled {
  const actions: AtomicAction[] = [], sfx: SfxEvent[] = [], warnings: string[] = [], joins: Compiled['joins'] = [], lines: Compiled['lines'] = new Set();
  const { shots } = laid;
  const id = (...p: Array<string | number>) => stableId('rs-shots', seed, ...p);
  /** the picture inside a re-shared clip's baked-in bars */
  const contentOf = (p: Playing): ObjectBox | undefined => { const c = p.clip.sourceAnalysis?.flaws?.content; return c && c.w > 0 && c.h > 0 ? [c.x, c.y, c.w, c.h] : undefined; };
  const pics = shots.map((s) => pictureOn(f, s.clip.width ?? 0, s.clip.height ?? 0, s.shot.flip, contentOf(s)));
  const canvas = { fps, W: f.W, H: f.H };

  const box = (t: ObjectTrack | undefined, s: Playing, frame: number) => (t && steadyBoxAt(t, sourceSec(s, frame, fps))) || null;
  const track = (index: number | string, phrase: string | undefined, b?: ObjectBox) => (phrase ? tracks.get(needKey(index, phrase, b)) : undefined);
  /** the first lane of a group free over the span */
  const busy = new Map<string, Array<[number, number]>>();
  const lane = (group: string, first: number, from: number, to: number): string => {
    for (let n = first; ; n += 1) {
      const name = `${group}${n}`, taken = busy.get(name) ?? [];
      if (taken.some(([a, b]) => from < b && a < to)) continue;
      busy.set(name, [...taken, [from, to]]);
      return name;
    }
  };
  // a thing that walks out of its span leaves the effect on everything, or the words in front of a person who should cover them
  for (const n of laid.needs) {
    const t = tracks.get(n.key), a = t ? Math.round(n.fromSec * t.rate) - t.fromFrame : 0, seen = t?.boxes.slice(Math.max(0, a), Math.max(1, Math.round(n.toSec * t.rate) - t.fromFrame + 1)) ?? [];
    const share = seen.length ? seen.filter(Boolean).length / seen.length : 1;
    if (share < 0.75) warnings.push(`${n.key.startsWith('L') ? `layers[${n.key.slice(1).split(':')[0]}]` : `shots[${n.key.split(':')[0]}]`}: "${n.phrase}" is only seen for ${Math.round(share * 100)}% of the time it is needed (${n.fromSec.toFixed(1)}-${n.toSec.toFixed(1)} s of the clip); take a second where it stays in the picture.`);
  }
  const halfBeat = Math.max(0.1, (laid.frame(4) - laid.frame(0)) / 8 / fps);

  // each shot's own framing: filled on its subject, with its camera move and punches
  const own = shots.map((s, i) => {
    const p = pics[i]!;
    const len = s.end - s.start, from = Math.round(sourceFrame(s, s.start));
    const face = focusForRange(s.clip, from, Math.max(from + 1, Math.round(sourceFrame(s, s.end)))), content = s.clip.sourceAnalysis?.flaws?.content;
    const fill = (content && fillTransformForContent(s.clip.width ?? 0, s.clip.height ?? 0, f.W, f.H, content)) ?? fillTransformForFocus(s.clip.width ?? 0, s.clip.height ?? 0, f.W, f.H, face);
    const cover = coverScale(f, p);
    const base = { s: Math.max(cover, fill?.scale ?? cover), x: ((s.shot.flip ? -1 : 1) * (fill?.x ?? 0) / 100) * f.W, y: ((fill?.y ?? 0) / 100) * f.H };
    // RS-1327: a thing that pops out of its shot whole has to be whole in the frame
    const popped = s.shot.join?.type === 'pop-in' ? box(track(s.index, s.shot.join.to, s.shot.join.toBox), s, s.start) : null;
    if (popped) {
      const r = boxOnCanvas(f, p, base, popped), gap = f.W * 0.02;
      if (r.w < f.W - 2 * gap) base.x += r.x < gap ? gap - r.x : r.x + r.w > f.W - gap ? f.W - gap - r.x - r.w : 0;
      if (popped[0] < 0.008 || popped[0] + popped[2] > 0.992) warnings.push(`shots[${s.index}]: "${s.shot.join!.to}" is cut by the edge of its own picture, so the cut-out has a straight side; take a second where it is whole, or another join.`);
    }
    // RS-1324: no shot sits still. A cut lands with a small kick, then the camera keeps going, faster at first
    const travel = Math.min(0.24, 0.05 * (len / fps) + 0.07), focus: ObjectBox | undefined = face && [face.x, face.y, face.w, face.h];
    // where the face is before the camera moves, and how far it may grow about its own middle and stay whole
    const seen = focus && boxOnCanvas(f, p, keepCovered(f, p, base), focus), mid = seen && { x: seen.x + seen.w / 2, y: seen.y + seen.h / 2 };
    const camera = s.shot.camera ?? autoCamera(i, travel, seen);
    const kick = i > 0 && (s.shot.join?.type ?? 'cut') === 'cut' && camera !== 'still';
    const punches = (s.shot.accents ?? []).filter((a) => a.type === 'punch').map((a) => accentFrame(s, a.beat));
    const side = camera === 'left' || camera === 'right' || camera === 'up' || camera === 'down', wide = camera === 'left' || camera === 'right';
    const zoomAt = (frame: number) => {
      const t = 1 - (1 - clamp((frame - s.start) / Math.max(1, len - 1), 0, 1)) ** 1.5;
      let z = camera === 'still' ? 1 : side ? 1 + travel : 1 + travel * (camera === 'push' ? t : 1 - t);
      if (kick && frame >= s.start) z *= 1 + 0.1 * Math.exp(-(frame - s.start) / (0.09 * fps));
      for (const at of punches) if (frame >= at) z *= 1 + 0.16 * Math.exp(-(frame - at) / (0.09 * fps));
      return z;
    };
    // the camera, the kick and the punches together stop where the face would leave the frame
    const peak = Math.max(...Array.from({ length: len }, (_, k) => zoomAt(s.start + k)));
    const reach = (at: number, size: number, whole: number) => (Math.min(at, whole - at) - FACE_GAP * whole) / Math.max(1, size / 2);
    // along a slide the picture grows about the frame's middle, and the slide takes its share
    const past = (at: number, size: number, whole: number) => (whole * (0.5 - FACE_GAP - travel / 2)) / (Math.abs(at - whole / 2) + size / 2);
    const room = seen && mid ? Math.max(LEAST_ZOOM, Math.min(wide ? past(mid.x, seen.w, f.W) : reach(mid.x, seen.w, f.W), side && !wide ? past(mid.y, seen.h, f.H) : reach(mid.y, seen.h, f.H))) : Infinity;
    const less = peak > room ? (room - 1) / (peak - 1) : 1;
    return (frame: number): Pose => {
      const u = clamp((frame - s.start) / Math.max(1, len - 1), 0, 1), t = 1 - (1 - u) ** 1.5;
      const slide = side ? travel * (2 * t - 1) * (camera === 'left' || camera === 'up' ? 1 : -1) * 0.5 : 0;
      const z = 1 + (zoomAt(frame) - 1) * less;
      if (focus && mid) { const q = poseFor(f, p, focus, base.s * z, mid.x, mid.y); return keepCovered(f, p, { s: q.s, x: wide ? base.x * z + slide * f.W : q.x, y: side && !wide ? base.y * z + slide * f.H : q.y }); }
      return keepCovered(f, p, { s: base.s * z, x: base.x * z + (wide ? slide * f.W : 0), y: base.y * z + (side && !wide ? slide * f.H : 0) });
    };
  });
  /**
   * The camera of a shot whose plan names none: the next of the turn, but along with a clip that already sweeps (never
   * against it), and not up or down (or sideways) when that would push the face there out of the frame.
   */
  function autoCamera(i: number, travel: number, face: { x: number; y: number; w: number; h: number } | undefined): (typeof CAMERA_TURN)[number] {
    const s = shots[i]!, turn = CAMERA_TURN[i % CAMERA_TURN.length]!;
    if (turn === 'push' || turn === 'pull') return turn;
    const a = sourceSec(s, s.start, fps), b = sourceSec(s, s.end - 1, fps), heading = clipHeading(s.clip, Math.min(a, b), Math.max(a, b), canvas, s.shot.flip);
    // the picture slides right when the camera goes left
    const go = heading ? (turn === 'left' || turn === 'right' ? (heading === 'right' ? 'left' : 'right') : 'push') : turn;
    if (go === 'push' || !face) return go;
    const [at, size, whole] = go === 'left' || go === 'right' ? [face.x, face.w, f.W] : [face.y, face.h, f.H];
    const z = 1 + travel, m = (at + size / 2 - whole / 2) * z, half = (size / 2) * z, slip = (travel / 2) * whole, edge = whole * (0.5 - FACE_GAP);
    return Math.abs(m) + half + slip > edge ? 'push' : go;
  }
  function accentFrame(s: LaidShot, beat: number): number {
    return clamp(laid.frame(s.beat + beat), s.start, s.end - 1);
  }

  /** The accents of a shot over a span. `matte`: the thing whose masks the item carries; an accent on another thing is left off it. */
  const accentsOf = (s: LaidShot, from: number, to: number, matte?: string): Effect[] => (s.shot.accents ?? []).flatMap((a, k) => {
    const at = accentFrame(s, a.beat), beats = a.beats ?? LONG_ACCENTS[a.type];
    const sec = beats === undefined ? undefined : (Math.min(s.end, laid.frame(s.beat + a.beat + beats)) - at) / fps;
    if (at >= to || at + (sec ?? accentSec(a.type)) * fps <= from) return [];
    const thing = a.on ?? a.around;
    if (thing && needKey(s.index, thing) !== matte) return [];
    return accentFx(a.type, (at - from) / fps, { fps, sec, halfBeat, whole: { start: at <= s.start, end: sec !== undefined && at + sec * fps >= s.end - 1 }, region: a.on ? 'subject' : a.around ? 'background' : undefined, id: (n) => id(s.index, from, 'accent', k, n) });
  });

  interface Extra { effects?: (from: number) => Effect[]; cut?: Cut; matte?: ObjectTrack; matteKey?: string; props?: Record<string, unknown>; crop?: Record<string, number>; name?: string; flip?: boolean; /** opacity at a reel frame */ see?: (frame: number) => number }
  /** One clip on one lane over a span; a change of speed inside it makes a new item. */
  const lay = (p: Playing, laneName: string, key: Array<string | number>, from: number, to: number, pose: (frame: number) => Pose, extra: Extra) => {
    if (to - from < 1 || !p.clip.src) return;
    const edges = [from, ...p.parts.map((x) => p.start + x.at).filter((x) => x > from && x < to), to];
    edges.slice(1).forEach((b, n) => {
      const a = edges[n]!, rate = p.parts.filter((x) => p.start + x.at <= a).at(-1)?.rate ?? p.parts[0]!.rate;
      const effects = extra.effects?.(a) ?? [];
      actions.push({
        type: 'add', startFrame: a,
        item: {
          id: id(...key, ...(n ? [n] : [])), track: laneName, kind: p.clip.kind, name: extra.name ?? p.clip.name, src: p.clip.src, sourceAssetId: p.clip.assetId, durationInFrames: b - a, width: p.clip.width, height: p.clip.height,
          ...(p.clip.kind === 'video' ? { srcInFrame: Math.round(sourceFrame(p, a)), volume: 0, ...(rate !== 1 ? { playbackRate: rate } : {}) } : {}),
          // a fixed transform keeps the shot matching pass from framing it again; the keyframes place it
          transform: { x: 0, y: 0, ...(extra.crop ? { crop: extra.crop } : {}) }, keyframes: poseKeyframes(f, Array.from({ length: b - a }, (_, k) => pose(a + k)), extra.flip, extra.see && Array.from({ length: b - a }, (_, k) => extra.see!(a + k))),
          ...(effects.length ? { effects } : {}),
          props: { ...(extra.matte ? { [OBJECT_MATTE_PROP]: extra.matte.src } : {}), ...(extra.cut ? { rsCut: extra.cut } : {}), ...(extra.props ?? {}) },
        },
      } as unknown as AtomicAction);
    });
  };
  const put = (i: number, laneName: string, key: string, from: number, to: number, pose: (frame: number) => Pose, extra: Extra = {}) => {
    const s = shots[i]!;
    lay(s, laneName, [i, key], from, to, pose, { ...extra, flip: s.shot.flip, effects: (at) => [...accentsOf(s, at, to, extra.matteKey), ...(extra.effects?.(at) ?? [])], props: { rsShot: i + 1, ...(extra.props ?? {}) } });
  };
  const motionFx = (key: string, span: [number, number], ramp: 'up' | 'down', angle = 0): Effect => ({ id: key, assetId: 'builtin:fx-motion-blur', overrides: { amount: 12, angle }, mix: { span, ramp } });
  /** the overexposed instant a piece or a scene lands with */
  const flashFx = (key: string, at = 0): Effect => ({ id: key, assetId: 'builtin:fx-levels', overrides: { inBlack: 0, inWhite: 0.5, gamma: 2.4 }, mix: { span: [at / fps, (at + 4) / fps], ramp: 'down' } });
  const quick = Math.max(3, Math.round(fps * 0.22));
  const placed = (first: Place, moves: LayerMove[] | undefined, beat: number) => {
    const list = (moves ?? []).map((m) => ({ frame: laid.frame(beat + m.beat), to: { ...(m.at ? { x: m.at[0], y: m.at[1] } : {}), ...(m.size ? { size: m.size } : {}), ...(m.turn !== undefined ? { turn: m.turn } : {}) } }));
    return (fr: number) => placeAt(first, list, fr, quick);
  };
  /** the zoom's blur round the thing, growing into the cut or falling after it */
  const zoomFx = (i: number, key: string, p: Picture, b: ObjectBox, span: [number, number], ramp: 'up' | 'down', amount = 0.22): Effect => ({
    id: id(i, key), assetId: 'builtin:fx-zoom-blur',
    overrides: { amount, centerX: clamp(0.5 + ((b[0] + b[2] / 2 - 0.5) * p.w) / f.W, 0, 1), centerY: clamp(0.5 - ((b[1] + b[3] / 2 - 0.5) * p.h) / f.H, 0, 1) }, mix: { span, ramp },
  });

  // what each shot's own lane shows, changed by the joins at either end
  interface Main { from: number; to: number; pose: (frame: number) => Pose; fxAt: Array<(from: number) => Effect> }
  const main: Main[] = shots.map((s, i) => ({ from: s.start, to: s.end, pose: own[i]!, fxAt: [] }));
  const missing = (i: number, what: string) => warnings.push(`shots[${shots[i]!.index}]: "${what}" was not found in the shot, so its ${shots[i]!.shot.join!.type} join is a hard cut; name something clear in it, give its box, or choose another join.`);

  let whips = 0;
  shots.forEach((s, i) => {
    const j = s.shot.join, prev = shots[i - 1];
    if (!j || !prev || j.type === 'cut') return;
    const n = s.joinFrames, cut = s.start, pa = pics[i - 1]!, pb = pics[i]!;
    const tin = track(s.index, j.to, j.toBox), tout = track(prev.index, j.from, j.fromBox);
    const before = main[i - 1]!, here = main[i]!;
    const ownA = before.pose, ownB = here.pose;
    if (j.type === 'match-zoom') {
      const ba = box(tout, prev, cut - 1), bb = box(tin, s, cut);
      if (!ba || !bb) { missing(i, !ba ? j.from! : j.to!); return; }
      const m = meet(f, pa, ba, pb, bb);
      const big = Math.max(prev.clip.width ? (m.a.s * pa.w) / prev.clip.width : 0, s.clip.width ? (m.b.s * pb.w) / s.clip.width : 0);
      if (big > SOFT_MEET) warnings.push(`shots[${s.index}]: "${j.from}" and "${j.to}" are enlarged ${big.toFixed(1)}x where they meet, so the zoom goes soft; match bigger things (about 10% of the picture or more).`);
      if (tin!.outline && tout!.outline) {
        const like = outlineLikeness({ outline: tout!.outline, aspect: (ba[2] * pa.w) / (ba[3] * pa.h), flip: pa.flip }, { outline: tin!.outline, aspect: (bb[2] * pb.w) / (bb[3] * pb.h), flip: pb.flip });
        if (like < LIKE) warnings.push(`shots[${s.index}]: "${j.from}" and "${j.to}" do not have one shape as filmed (${Math.round(like * 100)}% alike, a good match is over ${Math.round(LIKE * 100)}%), so the zoom looks like a jump; match two things seen from the same side, or use another join.`);
      }
      before.pose = (fr) => (fr < cut - n ? ownA(fr) : towards(f, pa, ownA(fr), box(tout, prev, fr) ?? ba, { s: m.a.s, cx: m.cx, cy: m.cy }, ((fr - (cut - n) + 1) / n) ** 2));
      here.pose = (fr) => (fr >= cut + n ? ownB(fr) : towards(f, pb, ownB(fr), box(tin, s, fr) ?? bb, { s: m.b.s, cx: m.cx, cy: m.cy }, (1 - (fr - cut) / n) ** 2));
      before.fxAt.push((from) => zoomFx(i - 1, 'mz-out', pa, ba, [(cut - n * 0.75 - from) / fps, (cut - from) / fps], 'up'));
      here.fxAt.push((from) => zoomFx(i, 'mz-in', pb, bb, [(cut - from) / fps, (cut + n * 0.6 - from) / fps], 'down'));
      sfx.push({ frame: cut, cue: 'whoosh-heavy' });
    } else if (j.type === 'pop-in') {
      if (!tin || !box(tin, s, cut)) { missing(i, j.to!); return; }
      const over = lane('P', 5, cut - n, cut);
      const rise = Math.max(3, Math.round(n * 0.55)), flash = Math.min(4, Math.max(2, Math.round(n * 0.25)));
      const pose = (fr: number): Pose => { const o = ownB(cut), t = easeOut(clamp((fr - (cut - n) + 1) / rise, 0, 1)); return { ...o, y: o.y + (1 - t) * f.H * 0.22 }; };
      put(i, over, 'pop-white', cut - n, cut - n + flash, pose, { matte: tin, cut: { white: 1 }, name: `${s.clip.name} (silhouette)` });
      put(i, over, 'pop', cut - n + flash, cut, pose, { matte: tin, cut: {}, name: `${s.clip.name} (cut out)` });
      sfx.push({ frame: cut - n, cue: 'pop' }, { frame: cut, cue: 'hit' });
    } else if (j.type === 'pieces') {
      // each piece stays from its beat to the cut, where the whole shot takes over
      const parts = j.parts!;
      let landed = 0;
      parts.forEach((said, k) => {
        const { thing, rest } = partOf(said), t = tracks.get(pieceKey(s.index, k, thing)), from = pieceFrame(s, k), b = box(t, s, from) ?? box(t, s, cut);
        if (!t || !b) { warnings.push(`shots[${s.index}]: "${thing}" was not found in the shot, so that piece is left out and comes with the whole scene; name something clear in it.`); return; }
        if (rest && t.fill < 0.4) warnings.push(`shots[${s.index}]: only the rim of "${thing}" was cut out, so the last shot hardly shows through it; name a plain window or screen, or use another join.`);
        // it shows what landed before it too, so nothing may move. Every second landing flashes, counted back from the whole
        // scene's: all of them would be four flashes a second
        const flash = (parts.length - k) % 2 === 0;
        put(i, lane('V', 3, from, cut), `piece${k}`, from, cut, () => ownB(cut), { matte: t, cut: rest ? { invert: 1 } : {}, name: `${s.clip.name} (${said})`, ...(flash ? { effects: (at: number) => (at === from ? [flashFx(id(i, 'flash', k))] : []) } : {}) });
        sfx.push({ frame: from, cue: 'pop' });
        landed += 1;
      });
      if (!landed) { missing(i, j.parts!.join(', ')); return; }
      here.fxAt.push((from) => flashFx(id(i, 'flash'), cut - from));
      sfx.push({ frame: cut, cue: 'hit' });
    } else if (j.type === 'torn' || j.type === 'brush') {
      const o = ownB(cut), from = cut - n;
      // the part of the layer the frame shows, for a mask drawn on the layer itself (its y runs up)
      const seen = { center_x: 0.5 - ((s.shot.flip ? -1 : 1) * o.x) / o.s / f.W, center_y: 0.5 + o.y / o.s / f.H, wide: 1 / o.s, tall: 1 / o.s };
      if (j.type === 'brush') {
        put(i, lane('V', 3, from, cut), 'brush', from, cut, () => o, { cut: { brush: { ...seen, length: n / fps, strokes: 9 } }, name: `${s.clip.name} (painted on)` });
        sfx.push({ frame: from, cue: 'whoosh-soft' });
      } else {
        const grow = Math.max(4, Math.min(Math.round(n * 0.4), Math.round(fps * 0.35))), come = Math.max(3, Math.round(fps * 0.15));
        const size = j.size ?? TORN, turn = j.turn ?? -5, x = ((j.at?.[0] ?? 0.5) - 0.5) * f.W, y = ((j.at?.[1] ?? 0.5) - 0.5) * f.H;
        const pose = (fr: number): Pose => {
          const t = easeInOut(clamp((fr - (cut - grow) + 1) / grow, 0, 1)), pop = 1 + 0.35 * (1 - easeOut(clamp((fr - from + 1) / come, 0, 1)));
          // it ends past the frame's edges, so the rip is out of sight when the shot takes over at that size
          const k = zoomLerp(size, TORN_OVER, t) * pop * (1 + 0.04 * ((fr - from) / n) * (1 - t)), cx = x * (1 - t), cy = y * (1 - t);
          return turnedAbout(f, { s: o.s * k, x: o.x * k + cx, y: o.y * k + cy }, f.W / 2 + cx, f.H / 2 + cy, turn * (1 - t));
        };
        put(i, lane('V', 3, from, cut), 'torn', from, cut, pose, { cut: { torn: { ...seen, rough: 0.07, seed: s.index + 1 } }, name: `${s.clip.name} (torn photo)` });
        const settle = Math.max(5, Math.round(fps * 0.3));
        here.pose = (fr) => { const q = ownB(fr), z = lerp(TORN_OVER, 1, easeOut(clamp((fr - cut) / settle, 0, 1))); return { s: q.s * z, x: q.x * z, y: q.y * z }; };
        sfx.push({ frame: from, cue: 'pop' }, { frame: cut - grow, cue: 'whoosh' });
      }
    } else if (j.type === 'out-of' || j.type === 'into') {
      // one move, forwards or backwards: `outer` has the thing, `inner` plays inside it
      const out = j.type === 'out-of';
      const oi = out ? i : i - 1, ii = out ? i - 1 : i;
      const so = shots[oi]!, po = pics[oi]!, thing = out ? tin : tout;
      const edge = out ? cut : cut - 1, bo = box(thing, so, edge);
      if (!thing || !bo) { missing(i, (out ? j.to : j.from)!); return; }
      const ownO = out ? ownB : ownA, ownI = out ? ownA : ownB;
      const big = fillScale(f, po, bo, thing.fill);
      // t: 1 the thing fills the frame, 0 the outer shot as framed; it rests a moment so the picture inside is seen
      const t = (fr: number) => { const u = out ? (fr - cut) / n : (cut - 1 - fr) / n; return 1 - easeInOut(clamp(u / 0.62, 0, 1)); };
      const poseO = (fr: number): Pose => {
        const b = box(thing, so, fr) ?? bo, o = ownO(fr), at = boxOnCanvas(f, po, o, b), k = t(fr);
        return poseFor(f, po, b, zoomLerp(o.s, big, k), lerp(at.x + at.w / 2, f.W / 2, k), lerp(at.y + at.h / 2, f.H / 2, k));
      };
      const inner = shots[ii]!;
      const poseI = (fr: number): Pose => coverRect(f, pics[ii]!, ownI(clamp(fr, inner.start, inner.end - 1)), inFrame(f, boxOnCanvas(f, po, poseO(fr), box(thing, so, fr) ?? bo)));
      const [a, b] = out ? [cut, cut + n] : [cut - n, cut];
      // bits inside the thing that its mask left standing (a wing mirror in a window) melt away where the frame is full
      const melt = Math.max(2, Math.round(fps * 0.1));
      put(oi, lane('V', 3, a, b), out ? 'hole-in' : 'hole-out', a, b, poseO, { matte: thing, cut: { invert: 1 }, see: (fr) => clamp((out ? fr - a + 1 : b - fr) / melt, 0, 1), name: `${so.clip.name} (${thing.phrase} cut out)` });
      put(ii, 'V2', out ? 'inside-out' : 'inside-in', a, b, poseI, { name: `${inner.clip.name} (inside the ${thing.phrase})` });
      // the outer shot's own lane starts once the thing shows itself again, or stops when the dive begins
      if (out) { here.from = cut + n; sfx.push({ frame: cut + Math.round(n * 0.3), cue: 'whoosh' }, { frame: cut + n, cue: 'pop' }); } else { before.to = cut - n; sfx.push({ frame: cut - Math.round(n * 0.25), cue: 'whoosh-heavy' }); }
    } else if (j.type === 'card') {
      const o = ownA(cut - 1), shrink = Math.max(5, Math.min(Math.round(n * 0.35), Math.round(fps * 0.4))), leave = Math.min(6, Math.max(3, Math.round(n * 0.15)));
      // the card shows what the frame showed: the layer cropped to the frame, then scaled about its middle
      const l = clamp(0.5 - (0.5 + o.x / f.W) / o.s, 0, 0.49), top = clamp(0.5 - (0.5 + o.y / f.H) / o.s, 0, 0.49);
      const r = clamp(0.5 - (0.5 - o.x / f.W) / o.s, 0, 0.49), bottom = clamp(0.5 - (0.5 - o.y / f.H) / o.s, 0, 0.49);
      // it sits on the side the new shot's subject is not
      const focus = focusForRange(s.clip, s.inFrame, s.inFrame + s.end - s.start);
      const side = focus && focus.x + focus.w / 2 < 0.5 ? 1 : -1;
      const size = j.size ?? CARD, rest: Place = { x: j.at?.[0] ?? 0.5 + side * 0.21, y: j.at?.[1] ?? 0.3, size, turn: 0 }, where = placed(rest, j.moves, s.beat);
      const pose = (fr: number): Pose => {
        const at = where(fr), t = easeOut(clamp((fr - cut + 1) / shrink, 0, 1)), k = zoomLerp(1, at.size, t) * (1 + 0.04 * ((fr - cut) / Math.max(1, n))), gone = clamp((fr - (cut + n - leave)) / leave, 0, 1);
        return { s: o.s * k, x: o.x * k + (at.x - 0.5) * f.W * t, y: o.y * k + (at.y - 0.5) * f.H * t + easeIn(gone) * f.H };
      };
      put(i - 1, lane('V', 6, cut, cut + n), 'card', cut, cut + n, pose, { crop: { left: l, top, right: r, bottom }, name: `${prev.clip.name} (card)` });
      here.pose = (fr) => { const q = ownB(fr), z = lerp(1.35, 1, easeOut(clamp((fr - cut) / shrink, 0, 1))); return { s: q.s * z, x: q.x * z, y: q.y * z }; };
      sfx.push({ frame: cut, cue: 'whoosh-soft' });
    } else if (j.type === 'whip') {
      // two pictures side by side on one strip, thrown past the frame; each is on the shot's lane on its own side of the cut
      // the way the camera already goes out of the first shot, else into the second; else each whip the other way
      const near = 0.5, out = sourceSec(prev, cut - 1, fps), into = sourceSec(s, cut, fps);
      const heading = clipHeading(prev.clip, out - near, out, canvas, prev.shot.flip) ?? clipHeading(s.clip, into, into + near, canvas, s.shot.flip);
      const way = heading ? (heading === 'right' ? 1 : -1) : whips++ % 2 ? 1 : -1, u = (fr: number) => easeInOut(clamp((fr - (cut - n) + 0.5) / (2 * n), 0, 1));
      const outA = (fr: number): Pose => { const o = ownA(fr); return { ...o, x: o.x + way * u(fr) * f.W }; };
      const inB = (fr: number): Pose => { const o = ownB(fr); return { ...o, x: o.x - way * (1 - u(fr)) * f.W }; };
      before.pose = (fr) => (fr < cut - n ? ownA(fr) : outA(fr));
      here.pose = (fr) => (fr >= cut + n ? ownB(fr) : inB(fr));
      const up = (key: string) => (from: number) => motionFx(id(i, key), [(cut - n - from) / fps, (cut - from) / fps], 'up');
      const down = (key: string) => (from: number) => motionFx(id(i, key), [(cut - from) / fps, (cut + n - from) / fps], 'down');
      before.fxAt.push(up('whip-a')); here.fxAt.push(down('whip-b'));
      put(i, lane('V', 3, cut - n, cut), 'whip-in', cut - n, cut, inB, { effects: (at) => [up('whip-c')(at)], name: `${s.clip.name} (whip)` });
      put(i - 1, lane('V', 3, cut, cut + n), 'whip-out', cut, cut + n, outA, { effects: (at) => [down('whip-d')(at)], name: `${prev.clip.name} (whip)` });
      sfx.push({ frame: cut, cue: 'whoosh' });
    }
    joins.push({ shot: s.index, type: j.type, asked: j.parts?.join(', ') ?? [j.from, j.to].filter(Boolean).join(' → ') });
  });

  main.forEach((m, i) => {
    const s = shots[i]!;
    // the masks a clip can carry are one thing's: the first an accent names
    const aimed = (s.shot.accents ?? []).filter((a) => a.type !== 'spin' && (a.on ?? a.around)), first = aimed.find((a) => track(s.index, a.on ?? a.around));
    const thing = first && (first.on ?? first.around), key = thing ? needKey(s.index, thing) : undefined;
    for (const a of aimed) if (needKey(s.index, (a.on ?? a.around)!) !== key) warnings.push(`shots[${s.index}]: the ${a.type} on "${a.on ?? a.around}" was left out: ${track(s.index, a.on ?? a.around) ? `one shot can aim at one thing, and "${thing}" is it` : 'that thing was not found in the shot'}.`);
    const fxOf = (at: number) => m.fxAt.map((g) => g(at));
    if (!s.black) put(i, 'V2', 'shot', m.from, m.to, m.pose, { effects: fxOf, ...(key ? { matte: tracks.get(key), matteKey: key } : {}) });
    (s.shot.accents ?? []).forEach((a, k) => {
      const at = accentFrame(s, a.beat), cue = ACCENT_CUE[a.type];
      if (cue) sfx.push({ frame: at, cue });
      if (a.type !== 'spin') return;
      const t = track(s.index, a.on), to = Math.min(m.to, laid.frame(s.beat + a.beat + (a.beats ?? LONG_ACCENTS.spin!)));
      if (!t) { warnings.push(`shots[${s.index}]: "${a.on}" was not found, so nothing spins.`); return; }
      const from = Math.max(m.from, at);
      put(i, lane('V', 3, from, to), `spin${k}`, from, to, (fr) => {
        const o = m.pose(fr), b = box(t, s, fr);
        if (!b) return o;
        const r = boxOnCanvas(f, pics[i]!, o, b);
        return turnedAbout(f, o, r.x + r.w / 2, r.y + r.h / 2, 360 * easeInOut((fr - from + 1) / (to - from)));
      }, { matte: t, matteKey: needKey(s.index, a.on!), cut: {}, name: `${s.clip.name} (${a.on} spins)` });
    });
    // what stands in front of words, once per thing however many lines go behind it
    const fronts = new Map<string, [number, number]>();
    const front = (what: string, a: number, b: number) => {
      const from = Math.max(m.from, a), to = Math.min(m.to, b);
      if (to <= from) return;
      if (!track(s.index, what)) { warnings.push(`shots[${s.index}]: "${what}" was not found, so the words stay in front.`); return; }
      const old = fronts.get(what);
      fronts.set(what, old ? [Math.min(old[0], from), Math.max(old[1], to)] : [from, to]);
    };
    if (s.shot.text?.behind) front(s.shot.text.behind, m.from, m.to);
    for (const w of laid.words) { const what = behindIn(w.words, s.index); if (what && !s.black) front(what, w.start, w.end); }
    for (const [what, [a, b]] of fronts) put(i, lane('P', 1, a, b), `front-${what}`, a, b, m.pose, { effects: fxOf, matte: track(s.index, what), matteKey: needKey(s.index, what), cut: {}, name: `${s.clip.name} (${what} in front of the words)` });
    if (s.shot.part === 'drop') sfx.push({ frame: s.start, cue: 'riser' }, { frame: s.start, cue: 'hit' });
    const t = s.shot.text;
    if (!t) return;
    if (t.style === POSTER) {
      // one word as wide as the frame, slammed in: what goes behind a person or a tower has to be big to read round them
      const word = t.text.toUpperCase(), size = Math.round(Math.min(f.H * 0.3, (f.W * 0.94) / (Math.max(1, ...word.split('\n').map((l) => [...l].length)) * 0.47)));
      const y = typeof t.params?.y === 'number' ? t.params.y : 0.36, color = typeof t.params?.color === 'string' ? t.params.color : '#ffe600';
      actions.push({ type: 'add', startFrame: s.start, item: { id: id(i, 'text', 'poster'), track: 'T1', kind: 'text', name: word.slice(0, 24), durationInFrames: s.end - s.start, width: f.W, height: f.H,
        props: { text: word, align: 'center', lineHeight: 0.95, fontFamily: 'Anton', fontWeight: 400, fontSize: size, color, rsFixedPosition: true }, transform: { x: 0, y: (y - 0.5) * 100 },
        keyframes: { scale: [{ frame: 0, value: 1.5, easing: 'easeOut' }, { frame: 4, value: 1 }], opacity: [{ frame: 0, value: 0 }, { frame: 2, value: 1 }] } } } as unknown as AtomicAction);
    }
    const style = t.style === POSTER ? null : textStyleById(t.style);
    if (style !== null && (!style || isClipTextStyle(style))) { warnings.push(`shots[${s.index}]: text style ${t.style} ${style ? 'is drawn inside a clip and does not work here' : 'does not exist'}; the line was left out.`); return; }
    const b0 = s.beat;
    style?.build({
      W: f.W, H: f.H, fps, start: s.start, end: s.end, beats: s.shot.beats, text: styleText(style.id, t.text), params: resolveParams(style.params, t.params, `shots[${s.index}].text`, warnings), seed: seed + i,
      beatFrame: (b) => clamp(laid.frame(b0 + b), s.start, s.end), id: (...p) => id(i, 'text', ...p), lane: (n) => `T${1 + n}`, emit: (a) => { actions.push(a); if (!t.behind && a.type === 'add') lines.add(a.item.id); }, warn: (w) => warnings.push(`shots[${s.index}] text: ${w}`),
    });
  });

  // RS-1334: a thing that stays while the scenes behind it change
  shots.forEach((s, i) => {
    if (!s.stays) return;
    const [from, to] = s.stays, thing = s.shot.stay!.thing, t = track(s.index, thing);
    if (!t || !box(t, s, s.end - 1)) { warnings.push(`shots[${s.index}]: "${thing}" was not found in the shot, so it does not stay; name something clear in it.`); return; }
    const pose = main[i]!.pose;
    put(i, lane('V', 9, from, to), 'stay', from, to, (fr) => pose(Math.min(fr, s.end - 1)), { matte: t, cut: {}, matteKey: needKey(s.index, thing), name: `${s.clip.name} (${thing} stays)` });
  });

  // RS-1322: the plan's own layers
  for (const l of laid.layers) {
    const p = l.layer, pic = pictureOn(f, l.clip.width ?? 0, l.clip.height ?? 0), size = p.size ?? LAYER_SIZE[p.as], len = l.end - l.start;
    const where = placed({ x: p.at?.[0] ?? 0.5, y: p.at?.[1] ?? 0.4, size, turn: p.turn ?? 0 }, p.moves, p.beat);
    const t = p.thing ? track(`L${l.index}`, p.thing, p.box) : undefined;
    if (p.as === 'cutout' && !t) { warnings.push(`layers[${l.index}]: "${p.thing}" was not found in the clip; the layer was left out.`); continue; }
    // what of the picture the layer shows: its middle (from the picture's middle) and its width, on the canvas at scale 1
    let mx: number, my: number, wide: number, extra: Extra;
    if (t) {
      const seen = Array.from({ length: len }, (_, k) => box(t, l, l.start + k)).filter((b): b is ObjectBox => !!b), mean = (k: number) => seen.reduce((n, b) => n + b[k]!, 0) / Math.max(1, seen.length);
      const b: ObjectBox = [mean(0), mean(1), mean(2), mean(3)];
      if (seen.some((x) => x[0] < 0.008 || x[0] + x[2] > 0.992 || x[1] < 0.004)) warnings.push(`layers[${l.index}]: "${p.thing}" is cut by the edge of its picture, so the cut-out has a straight side; take a second where it is whole.`);
      mx = (b[0] + b[2] / 2 - 0.5) * pic.w; my = (b[1] + b[3] / 2 - 0.5) * pic.h; wide = b[2] * pic.w;
      extra = { matte: t, cut: {}, name: `${l.clip.name} (${p.thing} cut out)` };
    } else {
      const focus = focusForRange(l.clip, Math.round(sourceFrame(l, l.start)), Math.round(sourceFrame(l, l.end)));
      // (inside its black bars, when it has them)
      const [bx, by, bw, bh] = contentOf(l) ?? [0, 0, 1, 1];
      const aspect = p.as === 'circle' ? 1 : clamp((pic.w * bw) / (pic.h * bh), 0.8, 1.4), w = Math.min(pic.w * bw, pic.h * bh * aspect) * (p.as === 'circle' ? 0.98 : 1), h = w / aspect;
      const mid = (at: number, from: number, share: number, whole: number, part: number) => clamp((at - 0.5) * whole, (from - 0.5) * whole + part / 2, (from + share - 0.5) * whole - part / 2);
      mx = mid(focus ? focus.x + focus.w / 2 : bx + bw / 2, bx, bw, pic.w, w); my = mid(focus ? focus.y + focus.h / 2 : by + bh / 2, by, bh, pic.h, h); wide = w;
      extra = p.as === 'circle' ? { cut: { circle: [0.5 + mx / f.W, 0.5 - my / f.H, w / Math.min(f.W, f.H)] }, name: `${l.clip.name} (round)` }
        : { crop: { left: 0.5 + (mx - w / 2) / f.W, right: 0.5 - (mx + w / 2) / f.W, top: 0.5 + (my - h / 2) / f.H, bottom: 0.5 - (my + h / 2) / f.H }, name: `${l.clip.name} (card)` };
    }
    const enter = p.enter ?? 'pop', leave = p.leave ?? 'pop', fast = Math.max(3, Math.round(fps * 0.15));
    const pose = (fr: number): Pose => {
      const at = where(fr), come = clamp((fr - l.start + 1) / fast, 0, 1), go = clamp((fr - (l.end - fast) + 1) / fast, 0, 1);
      const grow = enter === 'pop' || enter === 'white' ? 0.4 + 0.6 * easeOut(come) + 0.08 * Math.sin(Math.PI * come) : 1;
      const k = ((at.size * f.W) / wide) * grow * (leave === 'pop' ? 1 - 0.95 * easeIn(go) : 1) * (1 + 0.05 * ((fr - l.start) / len));
      const cx = (at.x - 0.5) * f.W + (enter === 'slide' ? (1 - easeOut(come)) * (at.x < 0.5 ? -1 : 1) * f.W : 0), cy = (at.y - 0.5) * f.H + (leave === 'drop' ? easeIn(go) * f.H : 0);
      const flat: Pose = { s: k, x: cx - mx * k, y: cy - my * k };
      return at.turn ? turnedAbout(f, flat, f.W / 2 + cx, f.H / 2 + cy, at.turn) : flat;
    };
    const laneName = p.front ? lane('P', 5, l.start, l.end) : lane('V', 9, l.start, l.end), flash = enter === 'white' && t ? Math.min(len - 1, Math.max(2, Math.round(fps * 0.1))) : 0;
    if (flash) lay(l, laneName, ['layer', l.index, 'white'], l.start, l.start + flash, pose, { ...extra, cut: { white: 1 }, props: { rsLayer: l.index + 1 } });
    lay(l, laneName, ['layer', l.index], l.start + flash, l.end, pose, { ...extra, props: { rsLayer: l.index + 1 } });
    sfx.push({ frame: l.start, cue: enter === 'slide' ? 'whoosh-soft' : 'pop' });
  }

  // RS-1321: the words
  for (const w of laid.words) {
    const items = wordItems(w, { f, fps, frame: laid.frame, id: (...p) => id('words', w.index, ...p), lane: (a, b) => lane('T', 5, a, b) });
    actions.push(...items);
    // moved off faces as one line, its parts and its second line together; words behind a thing stay with it
    if (!w.words.behind) for (const a of items) if (a.type === 'add') lines.add(a.item.id);
    if (w.words.look !== 'small' && w.words.look !== 'tag') for (const at of w.hits) sfx.push({ frame: at, cue: 'thud' });
  }
  const thingAt = (i: number, what: string, frame: number) => {
    const s = shots[i], b = s && box(track(s.index, what), s, frame);
    return b ? boxOnCanvas(f, pics[i]!, main[i]!.pose(frame), b) : null;
  };
  return { actions, sfx, warnings, joins, lines, thingAt };
}

const CAMERA_TURN = ['push', 'left', 'pull', 'up', 'push', 'right'] as const;

/** The object cut-outs, last on each clip: after the shot matching and the look, so a cut-out has its scene's colours. */
export function withShotCutouts(actions: AtomicAction[]): AtomicAction[] {
  return actions.map((a) => {
    const cut = a.type === 'add' ? (a.item.props as { rsCut?: Cut } | undefined)?.rsCut : undefined;
    if (a.type !== 'add' || !cut) return a;
    const [cx, cy, radius] = cut.circle ?? [];
    const whole = cut.torn ?? cut.brush;
    if (whole) return { ...a, item: { ...a.item, effects: [...(a.item.effects ?? []), { id: `${a.item.id}-cut`, assetId: cut.torn ? 'builtin:fx-torn-photo' : 'builtin:fx-brush-reveal', overrides: whole }] } };
    if (cut.circle) return { ...a, item: { ...a.item, effects: [...(a.item.effects ?? []), { id: `${a.item.id}-cut`, assetId: 'builtin:fx-circle-mask', overrides: { center_x: cx!, center_y: cy!, radius: radius!, feather: 3 } }] } };
    return { ...a, item: { ...a.item, effects: [...(a.item.effects ?? []), { id: `${a.item.id}-cut`, assetId: FRONT_CUTOUT, overrides: { edge: 0.12, white: cut.white ?? 0, invert: cut.invert ?? 0 } }] } };
  });
}
