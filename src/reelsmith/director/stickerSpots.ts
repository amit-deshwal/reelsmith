// Where each sticker of the sticker graphic (graphicsSocial.ts STICKER_CODE) sits, kept off people's heads. The graphic
// has four fixed spots; on the Ghoradeshwar cave photo (2026-12-09) "NEXT SUNDAY?" landed on the head of the man at the
// back. After the build, each sticker that covers a head moves to the nearest clear spot inside the safe area.

/** A head on the canvas (fractions): its span side to side, its band top to bottom with room for hair and chin. */
export interface HeadRect { x: readonly [number, number]; y: readonly [number, number] }

type Canvas = { width: number; height: number };
type Safe = { top: number; bottom: number; left: number; right: number };

/** The graphic's own spots, in the order it uses them (sticker i takes spot (i + seed) % 4). */
const SPOTS: ReadonlyArray<readonly [number, number]> = [[0.74, 0.27], [0.25, 0.35], [0.72, 0.58], [0.27, 0.64]];
const XS = [0.27, 0.5, 0.73];
const GAP = 0.015;

/** The spot sticker i is drawn at, as the graphic picks it. */
export function stickerSpot(props: Record<string, unknown>, i: number): [number, number] {
  const own = Array.isArray(props.spots) ? (props.spots[i] as [number, number] | undefined) : undefined;
  if (own) return [own[0], own[1]];
  const x = Number(props.x ?? -1), y = Number(props.y ?? -1);
  if (i === 0 && x >= 0) return [x, y >= 0 ? y : SPOTS[0]![1]];
  const s = SPOTS[(i + Number(props.seed ?? 0)) % SPOTS.length]!;
  return [s[0], s[1]];
}

/** A sticker's half width and half height (fractions of the canvas), with room for its tilt. */
export function stickerHalf(text: string, props: Record<string, unknown>, canvas: Canvas): [number, number] {
  const size = Math.min(canvas.width, canvas.height) * 0.17 * Number(props.size ?? 1);
  const emoji = /\p{Extended_Pictographic}/u.test(text) && !/[\p{L}\p{N}]/u.test(text);
  const w = emoji ? size * 1.05 : [...text].length * size * 0.34 * 0.72 + size * 0.35;
  const h = emoji ? size * 1.05 : size * 0.34 * 1.2 + size * 0.19;
  return [(w * 1.1) / 2 / canvas.width, (h * 1.15) / 2 / canvas.height];
}

/**
 * The spots for the stickers `items`, each clear of `heads` and of the stickers before it: a sticker already clear stays,
 * one on a head takes the nearest clear spot. null when nothing moves; `stuck` names the stickers with no clear spot.
 */
export function clearStickerSpots(items: readonly string[], props: Record<string, unknown>, heads: readonly HeadRect[], canvas: Canvas, safe: Safe): { spots: Array<[number, number]> | null; stuck: string[] } {
  const placed: Array<{ c: [number, number]; half: [number, number] }> = [];
  const stuck: string[] = [];
  let changed = false;
  const free = (c: readonly [number, number], half: readonly [number, number]) =>
    heads.every((h) => c[0] + half[0] <= h.x[0] || c[0] - half[0] >= h.x[1] || c[1] + half[1] <= h.y[0] || c[1] - half[1] >= h.y[1])
    && placed.every((p) => !p || Math.abs(c[0] - p.c[0]) >= half[0] + p.half[0] + GAP || Math.abs(c[1] - p.c[1]) >= half[1] + p.half[1] + GAP);
  const list = items.slice(0, 4).map((text, i) => ({ text, i, want: stickerSpot(props, i), half: stickerHalf(text, props, canvas) }));
  // the stickers already clear of every head keep their spots; the others move around them
  const blocked = list.filter((s) => {
    const clear = heads.every((h) => s.want[0] + s.half[0] <= h.x[0] || s.want[0] - s.half[0] >= h.x[1] || s.want[1] + s.half[1] <= h.y[0] || s.want[1] - s.half[1] >= h.y[1]);
    if (clear) placed[s.i] = { c: s.want, half: s.half };
    return !clear;
  });
  for (const { text, i, want, half } of blocked) {
    const ys: number[] = [];
    for (let y = safe.top + half[1]; y <= safe.bottom - half[1] + 1e-9; y += 0.02) ys.push(y);
    const best = [...new Set([want[0], ...XS])]
      .map((x) => Math.min(Math.max(x, safe.left + half[0]), safe.right - half[0]))
      .flatMap((x) => ys.map((y): [number, number] => [x, y]))
      .filter((c) => free(c, half))
      .sort((a, b) => Math.hypot((a[0] - want[0]) * canvas.width, (a[1] - want[1]) * canvas.height) - Math.hypot((b[0] - want[0]) * canvas.width, (b[1] - want[1]) * canvas.height))[0];
    if (best) changed = true;
    else stuck.push(text);
    placed[i] = { c: best ?? want, half };
  }
  return { spots: changed ? placed.map((p) => p.c) : null, stuck };
}
