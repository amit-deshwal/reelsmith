// RS-1288: after a build (or when a Reels caption style is picked), the caption block is measured against the shots
// under its pages. One look per page (up to MAX_LOOKS spread over the reel): who is in the picture, where their hands
// are, and the pixels. The block moves to the nearest height inside Instagram's safe area that is clear of the faces
// and hands under the most pages (the captions have one placement for the whole reel), then each page is measured
// where its words now sit and gets the scrim only when that picture is busy or bright (captionScrim.ts).
import { buildCaptionPages } from '../captions/captionPages';
import { effectivePreset } from '../captions/renderStyles';
import { joinCaptionWords, type CaptionLayout, type CaptionsData } from '../captions/types';
import type { TimelineItem } from '../editor/types';
import { headOf, type FoundPerson } from './director/aimMarkers';
import type { AimShot } from './director/graphics';
import { captionBox } from './qaReport';
import { needsScrim, pictureStats, type FracRect, type Pixels } from './captionScrim';
import { safeRect, type Rect } from './safeZone';
import { scaleRange } from './titleClear';

type Canvas = { width: number; height: number };

export interface ShotLook { people: FoundPerson[]; hands: FracRect[]; pixels: Pixels | null }
export type ShotLooker = (shot: AimShot) => Promise<ShotLook | null>;

/** Most pictures looked at per pass (each is a seek and a few detectors, ~0.2 s). */
export const MAX_LOOKS = 24;
const MARGIN = 0.015;
/** A box covering this share of a face or hand (or that much of a small box) sits on it. */
const OVERLAP = 0.15;

/**
 * Where an item's picture is drawn on the canvas (contain-fit, then its scale and offset), in canvas px. A shot that zooms
 * has its scale in its keyframes, not its transform (a pushed-in 16:9 clip was taken for a strip across the middle of a
 * 9:16 reel, its faces and pixels with it): it is measured at the middle of its zoom, or `at` its smallest or largest.
 */
export function drawnRect(item: Pick<TimelineItem, 'width' | 'height' | 'transform' | 'keyframes'>, canvas: Canvas, at: 'low' | 'mid' | 'high' = 'mid'): Rect | null {
  const { width: w, height: h } = item;
  if (!(w && h)) return null;
  const fit = Math.min(canvas.width / w, canvas.height / h);
  const t = item.transform;
  const scale = (axis: 'x' | 'y') => { const [lo, hi] = scaleRange(item, axis); return at === 'low' ? lo : at === 'high' ? hi : (lo + hi) / 2; };
  const dw = fit * w * scale('x'), dh = fit * h * scale('y');
  return { x: canvas.width / 2 + ((t?.x ?? 0) / 100) * canvas.width - dw / 2, y: canvas.height / 2 + ((t?.y ?? 0) / 100) * canvas.height - dh / 2, w: dw, h: dh };
}

const toCanvas = (d: Rect, r: FracRect): Rect => ({ x: d.x + r.x * d.w, y: d.y + r.y * d.h, w: r.w * d.w, h: r.h * d.h });
/** The canvas rect that holds a picture rect at every scale of the shot's zoom. */
function onCanvas(item: TimelineItem, canvas: Canvas, r: FracRect): Rect {
  const a = toCanvas(drawnRect(item, canvas, 'low')!, r), b = toCanvas(drawnRect(item, canvas, 'high')!, r);
  const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
}
const toPicture = (d: Rect, r: Rect): FracRect => ({ x: (r.x - d.x) / d.w, y: (r.y - d.y) / d.h, w: r.w / d.w, h: r.h / d.h });

function covers(box: Rect, o: Rect): boolean {
  const iw = Math.min(box.x + box.w, o.x + o.w) - Math.max(box.x, o.x);
  const ih = Math.min(box.y + box.h, o.y + o.h) - Math.max(box.y, o.y);
  return iw > 0 && ih > 0 && (iw * ih) / Math.max(1, Math.min(o.w * o.h, box.w * box.h)) > OVERLAP;
}

/** The shot on screen at a frame: a full-frame video or image (the latest to start, so an overlay over a base wins). */
export function shotAt(items: readonly TimelineItem[], frame: number): TimelineItem | undefined {
  return items.filter((i) => (i.kind === 'video' || i.kind === 'image') && !!i.src && !!i.width && !!i.height
    && i.startFrame <= frame && frame < i.startFrame + i.durationInFrames
    && (i.props as { rsSection?: unknown } | undefined)?.rsSection !== 'canvas'
    && !(i.props as { rsSmoothCut?: unknown } | undefined)?.rsSmoothCut)
    .sort((a, b) => b.startFrame - a.startFrame)[0];
}

export interface PageSample {
  start: number; end: number; text: string;
  /** canvas rects of the faces and hands under this page, and where its picture is drawn */
  obstacles: Rect[];
  drawn: Rect | null;
  pixels: Pixels | null;
}

/** The block's bottom edge (canvas px) for a layout, and the layout for a bottom edge, for the box of a page text. */
function bottomOf(captions: CaptionsData, text: string, canvas: Canvas): number {
  const b = captionBox(captions, text, canvas);
  return b.y + b.h;
}
function layoutForBottom(captions: CaptionsData, text: string, canvas: Canvas, bottom: number): CaptionLayout {
  const layout = captions.layout ?? { anchor: 'bottom-center' as const };
  const shift = (bottom - bottomOf({ ...captions, layout }, text, canvas)) / canvas.height;
  const anchor = layout.anchor ?? 'bottom-center';
  const vertical = anchor.startsWith('top') ? 'top' : anchor.startsWith('middle') || anchor === 'center' ? 'middle' : 'bottom';
  // bottom anchors measure their offset upwards (captionBox / containerStyle); top and middle downwards
  const offsetYRatio = (layout.offsetYRatio ?? 0) + (vertical === 'bottom' ? -shift : shift);
  return { ...layout, anchor, offsetYRatio: Math.round(offsetYRatio * 1000) / 1000 };
}

/**
 * The bottom edge for the block that keeps it off the most faces and hands, the nearest to where it is now among
 * equals, inside the safe area. Null when where it is now is already the best.
 */
export function clearBottom(samples: readonly PageSample[], captions: CaptionsData, canvas: Canvas): number | null {
  if (!samples.some((s) => s.obstacles.length)) return null;
  const safe = safeRect(canvas);
  const heights = samples.map((s) => captionBox(captions, s.text, canvas).h);
  const tallest = Math.max(...heights);
  const now = bottomOf(captions, samples[0]!.text, canvas);
  const hits = (bottom: number) => samples.reduce((n, s, k) => {
    const b = captionBox(captions, s.text, canvas);
    const box = { x: b.x, y: bottom - heights[k]!, w: b.w, h: heights[k]! };
    return n + (s.obstacles.some((o) => covers(box, o)) ? 1 : 0);
  }, 0);
  const m = MARGIN * canvas.height;
  const candidates = [now, ...samples.flatMap((s) => s.obstacles.flatMap((o) => [o.y - m, o.y + o.h + m + tallest]))]
    .filter((b) => b - tallest >= safe.y && b <= safe.y + safe.h);
  if (!candidates.length) return null;
  const scored = candidates.map((b) => ({ b, hits: hits(b) })).sort((x, y) => x.hits - y.hits || Math.abs(x.b - now) - Math.abs(y.b - now));
  const best = scored[0]!;
  return best.b === now || best.hits >= hits(now) ? null : best.b;
}

/** The scrim spans: each page whose words sit over a busy or bright picture. */
export function scrimSpans(samples: readonly PageSample[], captions: CaptionsData, canvas: Canvas): Array<[number, number]> {
  const preset = effectivePreset(captions);
  // a style with its own box behind the words needs no scrim
  if (preset.background && (preset.backgroundOpacity ?? 1) > 0.4) return [];
  const out: Array<[number, number]> = [];
  for (const s of samples) {
    if (!s.pixels || !s.drawn) continue;
    const box = captionBox(captions, s.text, canvas);
    if (needsScrim(pictureStats(s.pixels, toPicture(s.drawn, box)))) out.push([Math.round(s.start), Math.round(s.end)]);
  }
  return out;
}

/** Pages to look at: all of them, or MAX_LOOKS spread evenly. */
function pickPages<T>(pages: readonly T[]): T[] {
  if (pages.length <= MAX_LOOKS) return [...pages];
  return Array.from({ length: MAX_LOOKS }, (_, k) => pages[Math.floor((k * pages.length) / MAX_LOOKS)]!);
}

export interface SmartPlacement { layout?: CaptionLayout; scrimAt: Array<[number, number]>; looked: number; moved: boolean }

/**
 * Looks at the shots under the caption pages and returns the block's new layout (when it had to move off faces or
 * hands) and the pages that need the scrim. Captions behind the person (rsBehind) keep their place and get no scrim.
 */
export async function placeSmartCaptions(captions: CaptionsData, items: readonly TimelineItem[], canvas: Canvas, fps: number, look: ShotLooker): Promise<SmartPlacement | null> {
  if (!captions.enabled || captions.rsBehind || !captions.rsSmart) return null;
  const pages = buildCaptionPages(captions, items as TimelineItem[], fps).map(({ page }) => page).sort((a, b) => a.start - b.start);
  if (!pages.length) return null;
  const all = pages.map((p) => ({ start: p.start, end: p.end, text: joinCaptionWords(p.words) }));
  const samples: PageSample[] = [];
  for (const p of pickPages(all)) {
    const frame = Math.round((((p.start + p.end) / 2) / 1000) * fps);
    const item = shotAt(items, frame);
    const drawn = item ? drawnRect(item, canvas) : null;
    if (!item || !drawn) { samples.push({ ...p, obstacles: [], drawn: null, pixels: null }); continue; }
    const shot: AimShot = { src: item.src!, kind: item.kind === 'image' ? 'image' : 'video', width: item.width!, height: item.height!,
      sec: item.kind === 'image' ? 0 : ((item.srcInFrame ?? 0) + (frame - item.startFrame) * (item.playbackRate ?? 1)) / fps };
    const seen = await look(shot).catch(() => null);
    const obstacles = seen ? [...seen.people.map((person) => onCanvas(item, canvas, headOf(person, shot))), ...seen.hands.map((hand) => onCanvas(item, canvas, hand))] : [];
    samples.push({ ...p, obstacles, drawn, pixels: seen?.pixels ?? null });
  }
  const bottom = clearBottom(samples, captions, canvas);
  const layout = bottom === null ? undefined : layoutForBottom(captions, samples[0]!.text, canvas, bottom);
  const placed = layout ? { ...captions, layout } : captions;
  // pages not looked at take the decision of the nearest page that was, when it was on the same shot
  const measured = scrimSpans(samples, placed, canvas);
  const scrimAt = all.length === samples.length ? measured : all.flatMap((p) => {
    const near = samples.reduce((a, b) => (Math.abs(b.start - p.start) < Math.abs(a.start - p.start) ? b : a));
    const sameShot = shotAt(items, Math.round((p.start / 1000) * fps)) === shotAt(items, Math.round((near.start / 1000) * fps));
    return sameShot && measured.some(([from]) => from === Math.round(near.start)) ? [[Math.round(p.start), Math.round(p.end)] as [number, number]] : [];
  });
  return { ...(layout ? { layout } : {}), scrimAt, looked: samples.length, moved: !!layout };
}

/** The captions with the placement applied. */
export function withSmartPlacement(captions: CaptionsData, placed: SmartPlacement | null): CaptionsData {
  if (!placed) return captions;
  return { ...captions, ...(placed.layout ? { layout: placed.layout } : {}), rsSmart: { ...captions.rsSmart, scrimAt: placed.scrimAt } };
}
