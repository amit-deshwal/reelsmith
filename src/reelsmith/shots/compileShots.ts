// RS-1320: draws a laid-out shot plan as one timeline batch. Joins are drawn with ordinary clips: per-frame poses baked to
// keyframes, and the object cut-outs (or holes) of the saved masks, so a join is editable like anything else.
// Lanes: V2 the shot, V3 a shot with a hole in it, V4 what is laid over both (a popped-in subject, a card), T text, P
// a thing the words go behind.
import type { AtomicAction } from '../../editor/reducerActions';
import type { ObjectBox, ObjectTrack } from '../../../shared/reelsmith/objectTrack';
import { steadyBoxAt } from '../../../shared/reelsmith/objectTrack';
import type { AccentType } from '../../../shared/reelsmith/shotPlan';
import { stableId } from '../assembler/rng';
import { fillTransformForFocus } from '../cropFocus';
import { focusForRange } from '../titleClear';
import { FRONT_CUTOUT } from '../director/frontCutout';
import { textStyleById } from '../director/moves';
import { isClipTextStyle, styleText } from '../director/textStyles';
import { resolveParams } from '../director/planSections';
import type { SfxCue, SfxEvent } from '../director/sfx';
import { OBJECT_MATTE_PROP } from '../personMattes';
import type { EffectMix } from '../effectMix';
import { boxOnCanvas, clamp, coverRect, coverScale, easeIn, easeInOut, easeOut, fillScale, inFrame, keepCovered, lerp, meet, pictureOn, poseFor, poseKeyframes, towards, zoomLerp, type Frame, type Picture, type Pose } from './pose';
import { needKey, sourceSec, type Laid, type LaidShot, type Tracks } from './layoutShots';

interface Effect { id: string; assetId: string; overrides: Record<string, unknown>; mix?: EffectMix }
/** What a clip's object cut-out does; added after shot matching and the look (withShotCutouts). */
interface Cut { white?: number; invert?: number }
export interface Compiled { actions: AtomicAction[]; sfx: SfxEvent[]; warnings: string[]; joins: Array<{ shot: number; type: string; asked: string }>; /** text items that may be moved off faces */ lines: Set<string> }

const CARD = 0.46;
/** the engine's own text style: a word as wide as the frame */
export const POSTER = 'poster';

/** Effect layers of one accent, `at` seconds into the item, fading as fast as they came. */
function accentFx(type: AccentType, at: number, fps: number, id: (k: string) => string): Effect[] {
  const hold = (frames: number): EffectMix => ({ span: [at, at + (frames - 0.5) / fps] });
  const hit = (decay: number): EffectMix => ({ hits: [at], decay, span: [at, at + decay * 4] });
  switch (type) {
    case 'negative': return [{ id: id('neg'), assetId: 'builtin:fx-invert', overrides: { intensity: 1 }, mix: hold(3) }];
    case 'red': return [{ id: id('red'), assetId: 'builtin:fx-duotone', overrides: { shadowColor: [0.03, 0, 0], highlightColor: [1, 0.05, 0.05], contrast: 2.1, intensity: 1 }, mix: hold(3) }];
    case 'outline': return [
      { id: id('line'), assetId: 'builtin:fx-edge-glow', overrides: { strength: 4, threshold: 0.05, color: [1, 1, 1] }, mix: hold(4) },
      { id: id('ink'), assetId: 'builtin:fx-duotone', overrides: { shadowColor: [0, 0, 0], highlightColor: [1, 1, 1], contrast: 2.5, intensity: 1 }, mix: hold(4) },
    ];
    case 'glitch': return [
      { id: id('tear'), assetId: 'builtin:fx-glitch', overrides: { intensity: 1.4, blockSize: 22 }, mix: hit(0.12) },
      { id: id('rgb'), assetId: 'builtin:fx-rgb-split', overrides: { amount: 0.02 }, mix: hit(0.12) },
    ];
    case 'shake': return [{ id: id('shake'), assetId: 'builtin:fx-shake', overrides: { strength: 2.4, speed: 6 }, mix: hit(0.14) }];
    case 'punch': return [{ id: id('punch'), assetId: 'builtin:fx-zoom-blur', overrides: { amount: 0.16 }, mix: hit(0.07) }];
  }
}
const ACCENT_CUE: Record<AccentType, SfxCue> = { negative: 'shutter', red: 'shutter', outline: 'shutter', glitch: 'glitch', punch: 'hit', shake: 'hit' };

export function compileShots(laid: Laid, tracks: Tracks, f: Frame, fps: number, seed: number): Compiled {
  const actions: AtomicAction[] = [], sfx: SfxEvent[] = [], warnings: string[] = [], joins: Compiled['joins'] = [], lines: Compiled['lines'] = new Set();
  const { shots } = laid;
  const id = (...p: Array<string | number>) => stableId('rs-shots', seed, ...p);
  const pics = shots.map((s) => pictureOn(f, s.clip.width ?? 0, s.clip.height ?? 0, s.shot.flip));

  // each shot's own framing: filled on its subject, with its camera move and punches
  const own = shots.map((s, i) => {
    const p = pics[i]!;
    const len = s.end - s.start, from = Math.round(sourceSec(s, s.start, fps) * fps);
    const fill = fillTransformForFocus(s.clip.width ?? 0, s.clip.height ?? 0, f.W, f.H, focusForRange(s.clip, from, from + Math.max(1, Math.round(len * s.rate))));
    const cover = coverScale(f, p);
    const base: Pose = { s: Math.max(cover, fill?.scale ?? cover), x: ((s.shot.flip ? -1 : 1) * (fill?.x ?? 0) / 100) * f.W, y: ((fill?.y ?? 0) / 100) * f.H };
    const camera = s.shot.camera ?? 'push', travel = Math.min(0.09, 0.022 * (len / fps) + 0.02);
    const punches = (s.shot.accents ?? []).filter((a) => a.type === 'punch').map((a) => accentFrame(s, a.beat));
    return (frame: number): Pose => {
      const t = clamp((frame - s.start) / Math.max(1, len - 1), 0, 1);
      let z = camera === 'still' ? 1 : 1 + travel * (camera === 'push' ? t : 1 - t);
      for (const at of punches) if (frame >= at) z *= 1 + 0.16 * Math.exp(-(frame - at) / (0.09 * fps));
      return keepCovered(f, p, { s: base.s * z, x: base.x * z, y: base.y * z });
    };
  });
  function accentFrame(s: LaidShot, beat: number): number {
    let before = 0;
    for (const x of shots) { if (x === s) break; before += x.shot.beats; }
    return clamp(laid.frame(before + beat), s.start, s.end - 1);
  }
  const box = (t: ObjectTrack | undefined, s: LaidShot, frame: number) => (t && steadyBoxAt(t, sourceSec(s, frame, fps))) || null;

  const put = (i: number, lane: string, key: string, from: number, to: number, pose: (frame: number) => Pose, extra: { effects?: Effect[]; cut?: Cut; matte?: ObjectTrack; props?: Record<string, unknown>; crop?: Record<string, number>; name?: string } = {}) => {
    if (to - from < 1) return;
    const s = shots[i]!;
    const poses = Array.from({ length: to - from }, (_, k) => pose(from + k));
    const effects = [
      ...(s.shot.accents ?? []).flatMap((a, k) => { const at = accentFrame(s, a.beat); return at >= from && at < to ? accentFx(a.type, (at - from) / fps, fps, (n) => id(i, key, 'accent', k, n)) : []; }),
      ...(extra.effects ?? []),
    ];
    actions.push({
      type: 'add', startFrame: from,
      item: {
        id: id(i, key), track: lane, kind: s.clip.kind, name: extra.name ?? s.clip.name, src: s.clip.src, sourceAssetId: s.clip.assetId, durationInFrames: to - from, width: s.clip.width, height: s.clip.height,
        ...(s.clip.kind === 'video' ? { srcInFrame: Math.max(0, Math.round(s.inFrame + (from - s.start) * s.rate)), volume: 0, ...(s.rate !== 1 ? { playbackRate: s.rate } : {}) } : {}),
        // a fixed transform keeps the shot matching pass from framing it again; the keyframes place it
        transform: { x: 0, y: 0, ...(extra.crop ? { crop: extra.crop } : {}) }, keyframes: poseKeyframes(f, poses, s.shot.flip),
        ...(effects.length ? { effects } : {}),
        props: { rsShot: i + 1, ...(extra.matte ? { [OBJECT_MATTE_PROP]: extra.matte.src } : {}), ...(extra.cut ? { rsCut: extra.cut } : {}), ...(extra.props ?? {}) },
      },
    } as unknown as AtomicAction);
  };
  /** the zoom's blur round the thing, growing into the cut or falling after it */
  const zoomFx = (i: number, key: string, p: Picture, b: ObjectBox, span: [number, number], ramp: 'up' | 'down', amount = 0.22): Effect => ({
    id: id(i, key), assetId: 'builtin:fx-zoom-blur',
    overrides: { amount, centerX: clamp(0.5 + ((b[0] + b[2] / 2 - 0.5) * p.w) / f.W, 0, 1), centerY: clamp(0.5 - ((b[1] + b[3] / 2 - 0.5) * p.h) / f.H, 0, 1) }, mix: { span, ramp },
  });

  // what each shot's own lane shows, changed by the joins at either end
  interface Main { from: number; to: number; pose: (frame: number) => Pose; effects: Effect[]; fxAt: Array<(from: number) => Effect> }
  const main: Main[] = shots.map((s, i) => ({ from: s.start, to: s.end, pose: own[i]!, effects: [], fxAt: [] }));
  const missing = (i: number, what: string) => warnings.push(`shots[${shots[i]!.index}]: "${what}" was not found in the shot, so its ${shots[i]!.shot.join!.type} join is a hard cut; name something clear in it, give its box, or choose another join.`);

  shots.forEach((s, i) => {
    const j = s.shot.join, prev = shots[i - 1];
    if (!j || !prev || j.type === 'cut') return;
    const n = s.joinFrames, cut = s.start, pa = pics[i - 1]!, pb = pics[i]!;
    const tin = tracks.get(needKey(s.index, 'in')), tout = tracks.get(needKey(prev.index, 'out'));
    const before = main[i - 1]!, here = main[i]!;
    const ownA = before.pose, ownB = here.pose;
    if (j.type === 'match-zoom') {
      const ba = box(tout, prev, cut - 1), bb = box(tin, s, cut);
      if (!ba || !bb) { missing(i, !ba ? j.from! : j.to!); return; }
      const m = meet(f, pa, ba, pb, bb);
      before.pose = (fr) => (fr < cut - n ? ownA(fr) : towards(f, pa, ownA(fr), box(tout, prev, fr) ?? ba, { s: m.a.s, cx: m.cx, cy: m.cy }, easeIn((fr - (cut - n) + 1) / n)));
      here.pose = (fr) => (fr >= cut + n ? ownB(fr) : towards(f, pb, ownB(fr), box(tin, s, fr) ?? bb, { s: m.b.s, cx: m.cx, cy: m.cy }, 1 - easeOut((fr - cut) / n)));
      before.fxAt.push((from) => zoomFx(i - 1, 'mz-out', pa, ba, [(cut - n * 0.6 - from) / fps, (cut - from) / fps], 'up'));
      here.fxAt.push((from) => zoomFx(i, 'mz-in', pb, bb, [(cut - from) / fps, (cut + n * 0.5 - from) / fps], 'down'));
      sfx.push({ frame: cut, cue: 'whoosh-heavy' });
    } else if (j.type === 'pop-in') {
      if (!tin || !box(tin, s, cut)) { missing(i, j.to!); return; }
      const rise = Math.max(3, Math.round(n * 0.55)), flash = Math.min(4, Math.max(2, Math.round(n * 0.25)));
      const pose = (fr: number): Pose => { const o = ownB(cut), t = easeOut(clamp((fr - (cut - n) + 1) / rise, 0, 1)); return { ...o, y: o.y + (1 - t) * f.H * 0.22 }; };
      put(i, 'V4', 'pop-white', cut - n, cut - n + flash, pose, { matte: tin, cut: { white: 1 }, name: `${s.clip.name} (silhouette)` });
      put(i, 'V4', 'pop', cut - n + flash, cut, pose, { matte: tin, cut: {}, name: `${s.clip.name} (cut out)` });
      sfx.push({ frame: cut - n, cue: 'pop' }, { frame: cut, cue: 'hit' });
    } else if (j.type === 'out-of' || j.type === 'into') {
      // one move, forwards or backwards: `outer` has the thing, `inner` plays inside it
      const out = j.type === 'out-of';
      const oi = out ? i : i - 1, ii = out ? i - 1 : i;
      const so = shots[oi]!, po = pics[oi]!, track = out ? tin : tout;
      const edge = out ? cut : cut - 1, bo = box(track, so, edge);
      if (!track || !bo) { missing(i, (out ? j.to : j.from)!); return; }
      const ownO = out ? ownB : ownA, ownI = out ? ownA : ownB;
      const big = fillScale(f, po, bo, track.fill);
      // t: 1 the thing fills the frame, 0 the outer shot as framed; it rests a moment so the picture inside is seen
      const t = (fr: number) => { const u = out ? (fr - cut) / n : (cut - 1 - fr) / n; return 1 - easeInOut(clamp(u / 0.62, 0, 1)); };
      const poseO = (fr: number): Pose => {
        const b = box(track, so, fr) ?? bo, o = ownO(fr), at = boxOnCanvas(f, po, o, b), k = t(fr);
        return poseFor(f, po, b, zoomLerp(o.s, big, k), lerp(at.x + at.w / 2, f.W / 2, k), lerp(at.y + at.h / 2, f.H / 2, k));
      };
      const inner = shots[ii]!;
      const poseI = (fr: number): Pose => coverRect(f, pics[ii]!, ownI(clamp(fr, inner.start, inner.end - 1)), inFrame(f, boxOnCanvas(f, po, poseO(fr), box(track, so, fr) ?? bo)));
      const [a, b] = out ? [cut, cut + n] : [cut - n, cut];
      put(oi, 'V3', out ? 'hole-in' : 'hole-out', a, b, poseO, { matte: track, cut: { invert: 1 }, name: `${so.clip.name} (${track.phrase} cut out)` });
      put(ii, 'V2', out ? 'inside-out' : 'inside-in', a, b, poseI, { name: `${inner.clip.name} (inside the ${track.phrase})` });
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
      const pose = (fr: number): Pose => {
        const t = easeOut(clamp((fr - cut + 1) / shrink, 0, 1)), k = lerp(1, CARD, t), gone = clamp((fr - (cut + n - leave)) / leave, 0, 1);
        return { s: o.s * k, x: o.x * k + side * t * f.W * 0.21, y: o.y * k - t * f.H * 0.2 + easeIn(gone) * f.H };
      };
      put(i - 1, 'V4', 'card', cut, cut + n, pose, { crop: { left: l, top, right: r, bottom }, name: `${prev.clip.name} (card)` });
      here.pose = (fr) => { const q = ownB(fr), z = lerp(1.35, 1, easeOut(clamp((fr - cut) / shrink, 0, 1))); return { s: q.s * z, x: q.x * z, y: q.y * z }; };
      sfx.push({ frame: cut, cue: 'whoosh-soft' });
    }
    joins.push({ shot: s.index, type: j.type, asked: [j.from, j.to].filter(Boolean).join(' → ') });
  });

  main.forEach((m, i) => {
    put(i, 'V2', 'shot', m.from, m.to, m.pose, { effects: [...m.effects, ...m.fxAt.map((g) => g(m.from))] });
    const s = shots[i]!;
    for (const a of s.shot.accents ?? []) sfx.push({ frame: accentFrame(s, a.beat), cue: ACCENT_CUE[a.type] });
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
    const b0 = shots.slice(0, i).reduce((n, x) => n + x.shot.beats, 0);
    style?.build({
      W: f.W, H: f.H, fps, start: s.start, end: s.end, beats: s.shot.beats, text: styleText(style.id, t.text), params: resolveParams(style.params, t.params, `shots[${s.index}].text`, warnings), seed: seed + i,
      beatFrame: (b) => clamp(laid.frame(b0 + b), s.start, s.end), id: (...p) => id(i, 'text', ...p), lane: (n) => `T${1 + n}`, emit: (a) => { actions.push(a); if (!t.behind && a.type === 'add') lines.add(a.item.id); }, warn: (w) => warnings.push(`shots[${s.index}] text: ${w}`),
    });
    if (t.behind) {
      const track = tracks.get(needKey(s.index, 'text'));
      if (track) put(i, 'P1', 'front', m.from, m.to, m.pose, { matte: track, cut: {}, name: `${s.clip.name} (${t.behind} in front of the words)` });
      else warnings.push(`shots[${s.index}]: "${t.behind}" was not found, so the words stay in front.`);
    }
  });
  return { actions, sfx, warnings, joins, lines };
}

/** The object cut-outs, last on each clip: after the shot matching and the look, so a cut-out has its scene's colours. */
export function withShotCutouts(actions: AtomicAction[]): AtomicAction[] {
  return actions.map((a) => {
    const cut = a.type === 'add' ? (a.item.props as { rsCut?: Cut } | undefined)?.rsCut : undefined;
    if (a.type !== 'add' || !cut) return a;
    return { ...a, item: { ...a.item, effects: [...(a.item.effects ?? []), { id: `${a.item.id}-cut`, assetId: FRONT_CUTOUT, overrides: { edge: 0.12, white: cut.white ?? 0, invert: cut.invert ?? 0 } }] } };
  });
}
