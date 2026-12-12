// Keeps captions off everyone's head, after the build. withTitleClear (titleClear.ts) moves a line off the one face the
// clip analysis found, so in a selfie with a friend behind it "bro said it's a simple trek" sat on bro (his face covered,
// never found). Here every person in the shot under a line is found (peopleFinder.ts) and the line moves to the nearest
// height clear of all their heads, inside the safe area; when no such height exists it stays where it was and the build
// says so. Lines drawn by the text engine (rise-lines, typewriter, shine, slam...: most of the director's styles) are
// motion graphics, not text items: they were skipped here, and "a line on someone's head" was the most common defect
// the critic named (25 of 89 over 24 runs to 2026-11-07). They are moved the same way, by their `y`.
// The sticker graphic's stickers are moved too, each to the nearest clear spot (stickerSpots.ts).
import type { AtomicAction } from '../../editor/reducerActions';
import { safeRect, textBox } from '../safeZone';
import { focusBand, scaleRange } from '../titleClear';
import { headOf, type PeopleFinder } from './aimMarkers';
import type { AimShot } from './graphics';
import { TEXT_GRAPHIC_CODE } from './textGraphic';
import { clearStickerSpots } from './stickerSpots';

type Canvas = { width: number; height: number };
type Add = Extract<AtomicAction, { type: 'add' }>;
export type ShotAsset = { id: string; src: string; kind: string; width?: number; height?: number };

const MARGIN = 0.02;
/**
 * Room around a face, as shares of its height on the canvas: hair above it, chin and neck below. A line 2% of the
 * canvas under a big face's box read as "on his face" to the grader (Ghoradeshwar cave photo, 2026-12-09: the hook line
 * on the chin of the man in front, "Class photo" on the chest right under a face). Only when no height is clear with
 * this room does the line fall back to MARGIN.
 */
const ROOM_ABOVE = 0.35, ROOM_BELOW = 0.6;
/** the most room (of the canvas) around a face that fills the frame: a 0.15-tall face would want 0.09 below its chin */
const ROOM_CAP = 0.045;

/** Where a picture rect lands horizontally on the canvas (the x of focusBand). */
export function spanX(item: Add['item'], canvas: Canvas, r: { x: number; w: number }): [number, number] | null {
  const { width: w, height: h } = item as { width?: number; height?: number };
  if (!(w && h)) return null;
  const t = (item as { transform?: { x?: number } }).transform;
  const centre = canvas.width / 2 + ((t?.x ?? 0) / 100) * canvas.width;
  // a zooming shot (scale keyframes) spans every position from its smallest scale to its largest
  const at = (scale: number): [number, number] => {
    const drawn = Math.min(canvas.width / w, canvas.height / h) * w * scale;
    const left = centre - drawn / 2;
    return [(left + r.x * drawn) / canvas.width, (left + (r.x + r.w) * drawn) / canvas.width];
  };
  const [lo, hi] = scaleRange(item as never, 'x');
  const a = at(lo);
  const b = at(hi);
  return [Math.min(a[0], b[0]), Math.max(a[1], b[1])];
}

/**
 * Shots under one line that are looked at (the first, then the longest): a line over a run of cuts sits on several.
 * RS-1271 (7): three of the longest missed the Goa hook's car selfie, one of five equal zoom-punch shots, where "GOA
 * TRIP WITH THE BOYS" crossed a man's eyes at 1.1 s. A hook burst is five shots; the first is what a scroller sees.
 * A photo stack drops six photos under one line, the last (held shortest) on top at the end: with five looked at, it was
 * the one skipped and "same time next Sunday?" sat on its tallest man's head (Ghoradeshwar, 2026-12-09).
 */
const SHOTS_PER_LINE = 8;

export interface LineBox { x0: number; x1: number; centre: number; half: number; label: string; pinned: boolean; move: (centre: number) => Add['item'] }

/** Where a line sits on the canvas (fractions), and how to move it; null for anything that is not a movable line. */
export function lineBox(item: Add['item'], canvas: Canvas): LineBox | null {
  const props = (item.props ?? {}) as Record<string, unknown>;
  // a line the plan placed (x/y) is checked too: the agent picks the height without seeing the zoomed frame, and pinned
  // lines were on faces in both Ghoradeshwar runs of 2026-12-09 (y 0.2 on a photo zooming to 1.52x, y 0.78 on a chest)
  if (props.rsBehind) return null;
  const pinned = !!props.rsFixedPosition;
  const label = String(props.text ?? '').replace(/\s+/g, ' ').slice(0, 30);
  if (item.kind === 'text') {
    const box = textBox(item, canvas);
    return {
      x0: box.x / canvas.width, x1: (box.x + box.w) / canvas.width, centre: (box.y + box.h / 2) / canvas.height, half: box.h / 2 / canvas.height, label, pinned,
      move: (c) => ({ ...item, transform: { ...(item.transform as object | undefined), y: (c - 0.5) * 100 } }) as Add['item'],
    };
  }
  if (item.kind !== 'motion-graphic' || (item as { code?: unknown }).code !== TEXT_GRAPHIC_CODE) return null;
  // the text engine's block (textGraphic.ts): anchored at x by its alignment, centred on y, line height 1.08
  const size = Number(props.fontSize ?? 96);
  const lines = String(props.text ?? '').split('\n');
  const em = 0.6 * (props.uppercase ? 1.2 : 1) + Number(props.spacing ?? 0);
  const w = Math.min(Number(props.maxWidth ?? 0.86), (Math.max(...lines.map((l) => l.length)) * em * size) / canvas.width);
  const x = Number(props.x ?? 0.5);
  const x0 = props.align === 'left' ? x : props.align === 'right' ? x - w : x - w / 2;
  const h = (lines.length * size * 1.08 + (props.sub ? size * 0.6 : 0)) / canvas.height;
  return { x0, x1: x0 + w, centre: Number(props.y ?? 0.5), half: h / 2, label, pinned, move: (c) => ({ ...item, props: { ...props, y: c } }) as Add['item'] };
}

/** The line on one line (sized to its width) and smaller (0.8): the ways it can fit a narrower gap between faces. */
function variants(item: Add['item'], canvas: Canvas): LineBox[] {
  const props = (item.props ?? {}) as Record<string, unknown>;
  const size = Number(props.fontSize ?? 96);
  const text = String(props.text ?? '');
  const sized = (k: number, oneLine: boolean) => {
    const t = oneLine ? text.replace(/\s*\n\s*/g, ' ') : text;
    let fs = size * k;
    if (oneLine && item.kind === 'motion-graphic') {
      const em = 0.6 * (props.uppercase ? 1.2 : 1) + Number(props.spacing ?? 0);
      fs = Math.min(fs, (Number(props.maxWidth ?? 0.86) * canvas.width) / Math.max(1, t.length * em));
    }
    return lineBox({ ...item, props: { ...props, text: t, fontSize: Math.round(fs) } } as Add['item'], canvas);
  };
  // plain text items keep their wrapping (their width is measured, not set); engine lines can be unwrapped
  const out = item.kind === 'motion-graphic' && text.includes('\n') ? [sized(1, true), sized(0.8, false), sized(0.8, true)] : [sized(0.8, false)];
  return out.filter((b): b is LineBox => !!b);
}

/**
 * Moves (in place) each line that covers a person's head. Returns how many moved, and a note for each line that still
 * covers one because no height inside the safe area is clear of everyone (the agent shortens it or casts another shot).
 */
export async function clearCaptionsOfPeople(actions: AtomicAction[], assets: readonly ShotAsset[], canvas: Canvas, fps: number, find: PeopleFinder): Promise<{ moved: number; stuck: string[]; notes: string[] }> {
  const byId = new Map(assets.map((a) => [a.id, a]));
  const visuals = actions.filter((a): a is Add => a.type === 'add' && (a.item.kind === 'video' || a.item.kind === 'image'));
  const safe = safeRect(canvas);
  const safeTop = safe.y / canvas.height, safeBottom = (safe.y + safe.h) / canvas.height;
  const seen = new Map<string, ReturnType<PeopleFinder>>();
  let moved = 0;
  const stuck: string[] = [];
  const notes: string[] = [];
  /** The heads under [start, end): in the first shot, then the longest of the rest (SHOTS_PER_LINE), on the canvas. */
  const headsUnder = async (start: number, end: number) => {
    const all = visuals
      .map((v) => ({ v, from: Math.max(start, v.startFrame ?? 0), to: Math.min(end, (v.startFrame ?? 0) + v.item.durationInFrames) }))
      .filter((x) => x.to > x.from)
      .sort((a, b) => a.from - b.from || (b.to - b.from) - (a.to - a.from));
    const unders = [...(all.length ? [all[0]!] : []), ...all.slice(1).sort((a, b) => (b.to - b.from) - (a.to - a.from))].slice(0, SHOTS_PER_LINE);
    const heads: Array<{ x: [number, number]; band: [number, number]; fh: number }> = [];
    for (const under of unders) {
      const asset = byId.get(String(under.v.item.sourceAssetId ?? ''));
      if (!asset?.width || !asset.height || !asset.src) continue;
      const mid = Math.round((under.from + under.to) / 2) - (under.v.startFrame ?? 0);
      const src = (under.v.item.srcInFrame ?? 0) + mid * (under.v.item.playbackRate ?? 1);
      const shot: AimShot = { src: asset.src, kind: asset.kind === 'image' ? 'image' : 'video', sec: asset.kind === 'image' ? 0 : src / fps, width: asset.width, height: asset.height };
      const key = `${shot.src}@${shot.sec.toFixed(1)}`;
      if (!seen.has(key)) seen.set(key, find(shot).catch(() => []));
      for (const p of await seen.get(key)!) {
        const head = headOf(p, shot);
        const x = spanX(under.v.item, canvas, head);
        const band = focusBand(under.v.item as never, canvas, head);
        const m = focusBand(under.v.item as never, canvas, head, false);
        if (band && x) heads.push({ x, band, fh: m ? m[1] - m[0] : 0 });
      }
    }
    return heads;
  };
  const roomy = (h: { band: [number, number]; fh: number }): [number, number] => [h.band[0] - Math.max(MARGIN, Math.min(ROOM_CAP, ROOM_ABOVE * h.fh)), h.band[1] + Math.max(MARGIN, Math.min(ROOM_CAP, ROOM_BELOW * h.fh))];
  for (const action of actions) {
    if (action.type !== 'add') continue;
    const start = action.startFrame ?? 0, end = start + action.item.durationInFrames;
    const props = (action.item.props ?? {}) as Record<string, unknown>;
    if (action.item.kind === 'motion-graphic' && props.rsGraphic === 'sticker' && Array.isArray(props.items)) {
      const heads = (await headsUnder(start, end)).map((h) => ({ x: [h.x[0] - MARGIN, h.x[1] + MARGIN] as const, y: roomy(h) }));
      const r = clearStickerSpots(props.items.map(String), props, heads, canvas, { top: safeTop, bottom: safeBottom, left: safe.x / canvas.width, right: (safe.x + safe.w) / canvas.width });
      if (r.spots) { action.item = { ...action.item, props: { ...props, spots: r.spots } } as Add['item']; moved += 1; }
      if (r.stuck.length) stuck.push(`the sticker${r.stuck.length > 1 ? 's' : ''} ${r.stuck.map((t) => `"${t}"`).join(', ')} at ${(start / fps).toFixed(1)} s cover${r.stuck.length > 1 ? '' : 's'} a head and no spot in the safe area is clear: use fewer or smaller stickers (size), or put them on a shot with room around the people`);
      continue;
    }
    const box = lineBox(action.item, canvas);
    if (!box) continue;
    const heads = await headsUnder(start, end);
    // the heads the line could cover in every shot it sits on: those under it side to side, as vertical bands of the canvas
    const bandsOf = (b: LineBox) => heads.filter((h) => h.x[1] > b.x0 && h.x[0] < b.x1)
      .map((h) => ({ tight: [h.band[0] - MARGIN, h.band[1] + MARGIN] as const, roomy: roomy(h) }));
    const clearOf = (b: LineBox, k: 'tight' | 'roomy') => (c: number) => bandsOf(b).every((x) => c + b.half <= x[k][0] || c - b.half >= x[k][1]);
    const nearest = (b: LineBox, k: 'tight' | 'roomy') => bandsOf(b).flatMap((x) => [x[k][0] - b.half, x[k][1] + b.half])
      .filter((c) => c - b.half >= safeTop && c + b.half <= safeBottom && clearOf(b, k)(c))
      .sort((x, y) => Math.abs(x - box.centre) - Math.abs(y - box.centre))[0];
    if (clearOf(box, 'roomy')(box.centre)) continue;
    // with room around the faces: the line as it is, then on one line, then smaller (a crowded group photo has no gap
    // for two lines of 89 px: "same time next Sunday?" on the blue-shirt man's chin, Ghoradeshwar 2026-12-09)
    let fit: { b: LineBox; c: number } | undefined;
    for (const v of [box, ...variants(action.item, canvas)]) {
      const c = clearOf(v, 'roomy')(box.centre) ? box.centre : nearest(v, 'roomy');
      if (c !== undefined) { fit = { b: v, c }; break; }
    }
    // a line already clear by the tight margin stays when nothing roomier fits
    if (!fit && clearOf(box, 'tight')(box.centre)) continue;
    const tight = fit ? undefined : nearest(box, 'tight');
    if (!fit && tight !== undefined) fit = { b: box, c: tight };
    if (!fit) {
      stuck.push(`the line "${box.label}" at ${(start / fps).toFixed(1)} s covers a head and no height in the safe area is clear of everyone: shorten it or make it smaller (size), or put it on a shot with room above or below the people`);
      continue;
    }
    action.item = fit.b.move(fit.c);
    moved += 1;
    if (box.pinned) notes.push(`the line "${box.label}" at ${(start / fps).toFixed(1)} s was placed on a head; it moved to y ${fit.c.toFixed(2)}${fit.b === box ? '' : ' and was set smaller'}`);
  }
  return { moved, stuck: stuck.slice(0, 4), notes: notes.slice(0, 4) };
}
