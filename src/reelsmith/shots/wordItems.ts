// RS-1321: words on their own layer. They land part by part on beats, hold across cuts and never stand quite still.
import type { AtomicAction } from '../../editor/reducerActions';
import type { WordLayer, WordLook } from '../../../shared/reelsmith/shotPlan';
import { hasDevanagari } from '../scriptFonts';
import { clamp, easeOut, placeAt, poseKeyframes, type Frame, type Place, type Pose } from './pose';
import type { LaidWords } from './layoutShots';
import { lineEms } from './wordBox';

interface Style { font: string; weight: number; color: string; caps: boolean; /** width of a letter in ems */ em: number; size: number; y: number }
const STYLES: Record<WordLook, Style> = {
  white: { font: 'Anton', weight: 400, color: '#ffffff', caps: true, em: 0.47, size: 0.86, y: 0.36 },
  yellow: { font: 'Anton', weight: 400, color: '#ffe600', caps: true, em: 0.47, size: 0.86, y: 0.36 },
  small: { font: 'Barlow Condensed', weight: 800, color: '#ffe600', caps: true, em: 0.45, size: 0.42, y: 0.72 },
  name: { font: 'Dancing Script', weight: 700, color: '#ff9d1c', caps: false, em: 0.45, size: 0.6, y: 0.5 },
  tag: { font: 'Inter', weight: 600, color: '#ffffff', caps: false, em: 0.56, size: 0.16, y: 0.78 },
};
/** The text layer wraps at its box: a box three times the frame, drawn at a third, lets a line run edge to edge. */
const BOX = 3;

/** The font size (canvas pixels) at which the widest line takes `share` of the frame's width. */
export function wordSize(text: string, em: number, share: number, f: Frame): number {
  return Math.min(f.H * 0.3, (f.W * share) / Math.max(1, ...text.split('\n').map((l) => lineEms(l, em))));
}

/** Captions stay readable on a phone: letters at least this share of the frame's height, on two lines when one is too long for them. */
export const SMALL_MIN = 0.03;
/** The line the reel opens on is read in a second, by somebody scrolling ("3 DAYS. NO SLEEP?" was 58 px on a white shirt). */
export const OPENING_MIN = 0.05, OPENING_MAX = 0.07;
export function captionLines(text: string, em: number, f: Frame, least = SMALL_MIN): string {
  const at = f.H * least, wide = (l: string) => lineEms(l, em) * at;
  if (text.includes('\n') || wide(text) <= f.W * 0.86) return text;
  const words = text.trim().split(/\s+/), cuts = words.slice(1).map((_, k) => [words.slice(0, k + 1).join(' '), words.slice(k + 1).join(' ')]);
  const best = cuts.sort((a, b) => Math.max(...a.map(wide)) - Math.max(...b.map(wide)))[0];
  return best ? best.join('\n') : text;
}

const cased = (t: string, s: Style) => (s.caps ? t.toUpperCase() : t);

/** The letters of a line in a frame: its parts as they are drawn, the share of the width it is sized for and its size in pixels. */
export function wordFace(plan: WordLayer, f: Frame) {
  const st = STYLES[plan.look ?? 'white'], split = plan.text.split('|').filter((x) => x.trim());
  const small = plan.look === 'small', opening = small && plan.beat < 1, least = opening ? OPENING_MIN : SMALL_MIN;
  const whole = (t: string) => (small && split.length === 1 ? captionLines(t, st.em, f, least) : t);
  const pieces = split.map((p) => whole(cased(p, st)));
  // built lines keep one size, so the first part does not shrink when the next lands
  const share = plan.size ?? st.size, all = plan.parts === 'swap' ? pieces : [pieces.join('')];
  const fit = (k: number) => Math.min(...all.map((t) => wordSize(t.trim(), st.em, k, f)));
  const px = opening ? Math.min(f.H * OPENING_MAX, fit(0.86)) : small ? Math.max(fit(share), Math.min(f.H * SMALL_MIN, fit(0.9))) : fit(share);
  return { pieces, all, share, px, opening, em: st.em, y: st.y };
}

/** One text item for each state of the words (a part landing is a new state), and one for the second line. */
export function wordItems(w: LaidWords, o: { f: Frame; fps: number; frame: (beat: number) => number; id: (...p: Array<string | number>) => string; lane: (from: number, to: number) => string }): AtomicAction[] {
  const { f, fps } = o, plan = w.words, st = STYLES[plan.look ?? 'white'];
  const { pieces, all, share, px, opening } = wordFace(plan, f), swap = plan.parts === 'swap';
  const first: Place = { x: plan.at?.[0] ?? 0.5, y: plan.at?.[1] ?? st.y, size: 1, turn: plan.turn ?? 0 };
  const moves = (plan.moves ?? []).map((m) => ({ frame: o.frame(plan.beat + m.beat), to: { ...(m.at ? { x: m.at[0], y: m.at[1] } : {}), ...(m.size ? { size: m.size / share } : {}), ...(m.turn !== undefined ? { turn: m.turn } : {}) } }));
  const quick = Math.max(3, Math.round(fps * 0.16)), slam = Math.max(3, Math.round(fps * 0.13));
  const out: AtomicAction[] = [], calm = plan.look === 'tag';
  const item = (key: string, text: string, s: Style, size: number, from: number, to: number, down: number, hard: boolean, color?: string, big = 1.5) => {
    if (to - from < 1) return;
    const poses = Array.from({ length: to - from }, (_, k): Pose => {
      const fr = from + k, at = placeAt(first, moves, fr, quick), a = (at.turn * Math.PI) / 180;
      const land = calm ? 1 : 1 + (big - 1) * (1 - easeOut(clamp((k + 1) / slam, 0, 1))), drift = calm ? 1 : 1 + 0.05 * ((fr - w.start) / Math.max(1, w.end - w.start));
      const jolt = k < 3 && !calm ? (k % 2 ? -1 : 1) * 0.008 * f.W : 0;
      return { s: at.size * land * drift, x: (at.x - 0.5) * f.W - Math.sin(a) * down * at.size + jolt, y: (at.y - 0.5) * f.H + Math.cos(a) * down * at.size, ...(at.turn ? { r: at.turn } : {}) };
    });
    const edge = Math.max(2, size * 0.04) * BOX;
    out.push({ type: 'add', startFrame: from, item: {
      id: o.id(key), track: o.lane(from, to), kind: 'text', name: text.trim().slice(0, 24), durationInFrames: to - from, width: f.W * BOX, height: f.H * BOX,
      props: {
        text: text.trim(), align: 'center', lineHeight: hasDevanagari(text) ? 1.25 : 1, fontFamily: plan.font && key !== 'sub' ? plan.font : s.font, fontWeight: s.weight, fontSize: Math.round(size * BOX), color: color ?? s.color, rsFixedPosition: true, rsWords: w.index + 1, rsLine: `words-${w.index + 1}`, rsLineText: pieces.join(swap ? ' ' : '').trim(),
        ...(opening && key !== 'sub' ? { strokeWidth: Math.round(size * 0.07 * BOX), strokeColor: '#000000cc' } : {}),
        textShadow: hard ? `${edge}px ${edge}px 0 #d3122a` : `0 ${edge / 2}px ${edge * 2}px rgba(0,0,0,0.45)`,
      },
      transform: { x: 0, y: 0 }, keyframes: poseKeyframes(f, poses),
    } } as unknown as AtomicAction);
  };
  w.hits.forEach((at, k) => item(`part${k}`, swap ? pieces[k]! : pieces.slice(0, k + 1).join(''), st, px, at, w.hits[k + 1] ?? w.end, 0, (plan.look ?? 'white') === 'white', plan.color, k === 0 || swap ? 1.5 : 1.14));
  if (plan.sub) {
    const s2 = STYLES[plan.sub.look ?? (plan.look === 'yellow' ? 'white' : 'yellow')], text = cased(plan.sub.text, s2);
    const size = Math.min(px * (s2 === STYLES.name ? 1.5 : 0.55), wordSize(text, s2.em, share, f)), lines = Math.max(...all.map((t) => t.split('\n').length));
    item('sub', text, s2, size, Math.max(w.start, o.frame(plan.beat + (plan.sub.beat ?? 0))), w.end, (px * lines * 0.5 + size * (s2 === STYLES.name ? 0.45 : 0.62)), s2 === STYLES.white, plan.sub.color, 1.3);
  }
  return out;
}
