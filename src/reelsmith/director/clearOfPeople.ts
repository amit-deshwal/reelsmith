// Keeps captions off everyone's head, after the build. withTitleClear (titleClear.ts) moves a line off the one face the
// clip analysis found, so in a selfie with a friend behind it "bro said it's a simple trek" sat on bro (his face covered,
// never found). Here every person in the shot under a line is found (peopleFinder.ts) and the line moves to the nearest
// height clear of all their heads, inside the safe area; when no such height exists it stays where it was and the build
// says so. Lines drawn by the text engine (rise-lines, typewriter, shine, slam...: most of the director's styles) are
// motion graphics, not text items: they were skipped here, and "a line on someone's head" was the most common defect
// the critic named (25 of 89 over 24 runs to 2026-11-07). They are moved the same way, by their `y`.
// Punch captions (punchCaps.ts) draw themselves and were skipped until 2026-12-22: every big line of three Goa runs was
// one, so none was ever moved off a face ("BOYS NEVER SLEPT?" over the driver's eyes). lineBlocks.ts now lists every text
// style and graphic; cards (a boarding pass, chat bubbles, an end card) are kept off faces too.
// The sticker graphic's stickers are moved too, each to the nearest clear spot (stickerSpots.ts).
import type { AtomicAction } from '../../editor/reducerActions';
import { safeRect } from '../safeZone';
import { isWords } from '../shots/wordBox';
import type { PeopleFinder } from './aimMarkers';
import { headOf } from './aimMarkers';
import { blocksOf, variants, wordByWord, type Block } from './lineBlocks';
import { clearStickerSpots } from './stickerSpots';
import { looksUnder, picturesOf, type Add, type Canvas, type ShotAsset } from './underLine';

export type { ShotAsset } from './underLine';

const MARGIN = 0.02;
/**
 * Room around a face, as shares of its height on the canvas: hair above it, chin and neck below. A line 2% of the
 * canvas under a face's box sat on the beard (the cave photo and the selfie, Ghoradeshwar 2026-12-09: "HAPPY SUNDAY"
 * on the chin of the man in front, "Class photo" on the chest right under a face). Only when no height is clear with
 * this room does the line fall back to MARGIN.
 */
const ROOM_ABOVE = 0.35, ROOM_BELOW = 0.6;
/** With no clear height, a line moves only to one that covers at most this share of what it covered. */
const LESS = 0.6;
/** ...and at this share or less the line is settled there without a word to the agent. */
const BARELY = 0.25;
/** the most room (of the canvas) under a face that fills the frame: a 0.15-tall face would want 0.09 below its chin */
const ROOM_CAP = 0.045;
/**
 * Room for hair, tried first. The face box starts about the brows, so a big selfie face has forehead and hair well over
 * it: in the Goa hook of 2026-12-22 "SLEPT" lay on a man's hair. Read off that frame by eye (no detector numbers were
 * kept), the hair begins about 0.45 of the face's height above the box, more than ROOM_CAP leaves over a big face.
 * ROOM_CAP is next when nothing is that clear.
 */
const HAIR_ABOVE = 0.5, HAIR_CAP = 0.13;
/** a height worked out from a head's edge can miss that edge by a rounding step (0.36 - 0.07 + 0.07 > 0.36) */
const EPS = 1e-9;

/**
 * Shots under one line that are looked at (the first, then the longest): a line over a run of cuts sits on several.
 * RS-1271 (7): three of the longest missed the Goa hook's car selfie, one of five equal zoom-punch shots, where "GOA
 * TRIP WITH THE BOYS" crossed a man's eyes at 1.1 s. A hook burst is five shots; the first is what a scroller sees.
 * A photo stack drops six photos under one line, the last (held shortest) on top at the end: with five looked at, it was
 * the one skipped and "same time next Sunday?" sat on its tallest man's head (Ghoradeshwar, 2026-12-09).
 */
const SHOTS_PER_LINE = 8;

interface Head { x: [number, number]; band: [number, number]; fh: number }
/**
 * The heads found under each line, by the action that adds it, for lineLayout.ts: it looks at fewer shots per line, and
 * moving a line off another one put it back on a head only this pass had seen.
 */
export const headsUnderLine = new WeakMap<object, readonly Head[]>();

/**
 * Moves (in place) each line or card that covers a person's head. Returns how many moved, and a note for each that still
 * covers one because no height inside the safe area is clear of everyone (the agent shortens it or casts another shot).
 */
export async function clearCaptionsOfPeople(actions: AtomicAction[], assets: readonly ShotAsset[], canvas: Canvas, fps: number, find: PeopleFinder): Promise<{ moved: number; stuck: string[]; notes: string[] }> {
  const byId = new Map(assets.map((a) => [a.id, a]));
  const pictures = picturesOf(actions);
  const safe = safeRect(canvas);
  const safeTop = safe.y / canvas.height, safeBottom = (safe.y + safe.h) / canvas.height;
  const seen = new Map<string, ReturnType<PeopleFinder>>();
  let moved = 0;
  const stuck: string[] = [];
  const notes: string[] = [];
  const headsUnder = async (start: number, end: number): Promise<Head[]> => {
    const heads: Head[] = [];
    for (const { shot, key, on } of looksUnder(pictures, byId, canvas, fps, start, end, SHOTS_PER_LINE)) {
      if (!seen.has(key)) seen.set(key, find(shot).catch(() => []));
      for (const p of await seen.get(key)!) {
        const h = on(headOf(p, shot));
        if (h) heads.push({ x: h.x, band: h.y, fh: h.h });
      }
    }
    return heads;
  };
  const roomy = (h: Head, above = Math.min(ROOM_CAP, ROOM_ABOVE * h.fh)): [number, number] => [h.band[0] - Math.max(MARGIN, above), h.band[1] + Math.max(MARGIN, Math.min(ROOM_CAP, ROOM_BELOW * h.fh))];

  for (const action of actions) {
    const props = action.type === 'add' ? (action.item.props ?? {}) as Record<string, unknown> : {};
    if (action.type !== 'add' || action.item.kind !== 'motion-graphic' || props.rsGraphic !== 'sticker' || !Array.isArray(props.items)) continue;
    const start = action.startFrame ?? 0;
    const heads = (await headsUnder(start, start + action.item.durationInFrames)).map((h) => ({ x: [h.x[0] - MARGIN, h.x[1] + MARGIN] as const, y: roomy(h) }));
    const r = clearStickerSpots(props.items.map(String), props, heads, canvas, { top: safeTop, bottom: safeBottom, left: safe.x / canvas.width, right: (safe.x + safe.w) / canvas.width });
    if (r.spots) { action.item = { ...action.item, props: { ...props, spots: r.spots } } as Add['item']; moved += 1; }
    if (r.stuck.length) stuck.push(`the sticker${r.stuck.length > 1 ? 's' : ''} ${r.stuck.map((t) => `"${t}"`).join(', ')} at ${(start / fps).toFixed(1)} s cover${r.stuck.length > 1 ? '' : 's'} a head and no spot in the safe area is clear: use fewer or smaller stickers (size), or put them on a shot with room around the people`);
  }

  // lines first: their notes matter more than a card's, and the list is cut short
  const blocks = blocksOf(actions, canvas);
  const queue = [...blocks.filter((b) => !b.card), ...blocks.filter((b) => b.card)];
  for (let box = queue.shift(); box; box = queue.shift()) {
    const at = box.centre;
    if (box.fixed) continue;
    const heads: Head[] = [];
    for (const w of box.parts ?? [box]) heads.push(...(await headsUnder(w.from, w.to)).filter((h) => !box!.parts || (h.x[1] > w.x0 && h.x[0] < w.x1)));
    headsUnderLine.set(box.adds[0]!, heads);
    // the heads the line could cover in every shot it sits on: those under it side to side, as vertical bands of the canvas
    const bandsOf = (b: Block) => heads.filter((h) => h.x[1] > b.x0 && h.x[0] < b.x1)
      .map((h) => ({ tight: [h.band[0] - MARGIN, h.band[1] + MARGIN] as const, roomy: roomy(h), hair: roomy(h, Math.min(HAIR_CAP, HAIR_ABOVE * h.fh)) }));
    const clearOf = (b: Block, k: 'tight' | 'roomy' | 'hair') => (c: number) => bandsOf(b).every((x) => c + b.half <= x[k][0] + EPS || c - b.half >= x[k][1] - EPS);
    const inside = (b: Block, c: number) => c - b.half >= safeTop - EPS && c + b.half <= safeBottom + EPS;
    const nearest = (b: Block, k: 'tight' | 'roomy' | 'hair') => bandsOf(b).flatMap((x) => [x[k][0] - b.half, x[k][1] + b.half])
      .filter((c) => inside(b, c) && clearOf(b, k)(c))
      .sort((x, y) => Math.abs(x - at) - Math.abs(y - at))[0];
    if (clearOf(box, 'hair')(at)) continue;
    const ways = [box, ...variants(box, canvas)];
    // with room around the faces: the line as it is, then on one line, then smaller (a crowded group photo has no gap
    // for two lines of 89 px: "same time next Sunday?" on the blue-shirt man's chin, Ghoradeshwar 2026-12-09)
    let fit: { b: Block; c: number } | undefined;
    const whole = nearest(box, 'hair');
    if (whole !== undefined) fit = { b: box, c: whole };
    else if (clearOf(box, 'roomy')(at)) continue;
    else for (const v of ways) {
      const c = clearOf(v, 'roomy')(at) ? at : nearest(v, 'roomy');
      if (c !== undefined) { fit = { b: v, c }; break; }
    }
    // no one height is clear for every word of a line shown word by word: each word gets its own
    if (!fit && box.parts) { queue.unshift(...wordByWord(box, canvas)); continue; }
    // a line already clear by the tight margin stays when nothing roomier fits
    if (!fit && clearOf(box, 'tight')(at)) continue;
    const tight = fit ? undefined : nearest(box, 'tight');
    if (!fit && tight !== undefined) fit = { b: box, c: tight };
    const what = box.card ? `the ${box.card}${box.label ? ` "${box.label}"` : ''}` : `the line "${box.label}"`;
    const when = `${(box.from / fps).toFixed(1)} s`;
    let still = false;
    if (!fit) {
      // nowhere is clear all the time: the height that covers the least of the heads over the shots, when it is clearly
      // less; the nearest of equals. Smaller letters only when that all but clears the heads: on a face that fills the
      // frame they cover less of it just by being small
      const covered = (b: Block, c: number) => bandsOf(b).reduce((n, x) => n + Math.max(0, Math.min(c + b.half, x.tight[1]) - Math.max(c - b.half, x.tight[0])), 0);
      const was = covered(box, at);
      let left = was;
      for (const v of ways) {
        let best: { c: number; n: number } | undefined;
        for (let c = safeTop + v.half; c <= safeBottom - v.half + EPS; c += 0.01) {
          const n = covered(v, c);
          if (!best || n < best.n - EPS || (n < best.n + EPS && Math.abs(c - at) < Math.abs(best.c - at))) best = { c, n };
        }
        if (best && best.n < left * LESS && (v === box || best.n <= was * BARELY)) { left = best.n; fit = { b: v, c: best.c }; }
      }
      // barely on anyone now: nothing for the agent to mend (a fix round would be spent on a line that reads fine)
      still = !fit || left > was * BARELY;
    }
    if (fit) {
      fit.b.place(fit.c);
      moved += 1;
      if (box.pinned && !still && (box.card || box.adds.length === 1 || isWords(box.adds[0]!.item))) notes.push(`${what} at ${when} was placed on a head; it moved to y ${fit.c.toFixed(2)}${fit.b === box ? '' : ' and was set smaller'}`);
    }
    if (still) stuck.push(`${what} at ${when} covers a head and no height in the safe area is clear of everyone: ${box.card ? 'put it on a shot with room above or below the people, or on a black section' : 'shorten it or make it smaller (size), or put it on a shot with room above or below the people'}`);
  }
  return { moved, stuck: stuck.slice(0, 4), notes: notes.slice(0, 4) };
}
