// RS-1277: measuring what the Player draws, and the chip reference a circle becomes.
import type { TimelineState } from '../../editor/types';
import { formatFrameTime, timelineIdOf, type SelectionReference } from '../../agent/selection-refs';
import { previewCandidateGeometry, visiblePreviewCandidates } from '../../components/preview/previewTransform';
import { previewTextEditFields } from '../../components/preview/previewTextEdit';
import type { PointMeta } from './describePoint';
import { ellipseBox, rankPointed, unionBox, type Box, type DrawnItem, type Ellipse } from './pointGeometry';

const TEXTISH = new Set(['text', 'motion-graphic', 'svg']);

/** What each visible item draws at `frame`, in composition pixels: text by its glyphs, the rest by its transformed frame. */
export function measureDrawnItems(root: HTMLElement, state: TimelineState, frame: number): DrawnItem[] {
  const view = root.getBoundingClientRect();
  if (!view.width || !view.height) return [];
  const kx = state.width / view.width;
  const ky = state.height / view.height;
  const toComp = (r: DOMRect | { left: number; top: number; width: number; height: number }): Box => ({
    x: (r.left - view.left) * kx, y: (r.top - view.top) * ky, width: r.width * kx, height: r.height * ky,
  });
  const candidates = visiblePreviewCandidates(state, frame); // top first
  return candidates.flatMap((candidate, index) => {
    const { item } = candidate;
    const z = candidates.length - index;
    const el = root.querySelector<HTMLElement>(`[data-rs-item="${CSS.escape(item.id)}"]`);
    if (el && Number(getComputedStyle(el).opacity) < 0.05) return [];
    if (TEXTISH.has(item.kind) && el) {
      const rects: Box[] = [];
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (!node.textContent?.trim()) continue;
        const range = document.createRange();
        range.selectNodeContents(node);
        for (const r of Array.from(range.getClientRects())) rects.push(toComp(r));
      }
      const glyphs = unionBox(rects);
      if (glyphs) return [{ id: item.id, kind: item.kind, box: glyphs, z }];
      if (item.kind === 'text') return [];
    }
    const corners = previewCandidateGeometry(state, candidate).corners;
    const xs = corners.map((c) => c.x);
    const ys = corners.map((c) => c.y);
    const x0 = Math.max(0, Math.min(...xs));
    const y0 = Math.max(0, Math.min(...ys));
    const x1 = Math.min(state.width, Math.max(...xs));
    const y1 = Math.min(state.height, Math.max(...ys));
    return x1 > x0 && y1 > y0 ? [{ id: item.id, kind: item.kind, box: { x: x0, y: y0, width: x1 - x0, height: y1 - y0 }, z }] : [];
  });
}

function chipName(frame: number, state: TimelineState, first: { id: string } | undefined): string {
  const item = first ? state.items.find((i) => i.id === first.id) : undefined;
  const text = item ? previewTextEditFields(item)?.text : '';
  const what = text ? `"${text.length > 14 ? `${text.slice(0, 14)}…` : text}"` : item ? item.name.slice(0, 16) : 'frame';
  return `circle ${formatFrameTime(frame, state.fps)} ${what}`;
}

export function pointReference(input: {
  id: string; frame: number; ellipse: Ellipse; state: TimelineState; drawn: DrawnItem[];
}): SelectionReference {
  const { id, frame, ellipse, state } = input;
  const pointed = rankPointed(input.drawn, ellipse);
  const box = ellipseBox(ellipse);
  const rsPoint: PointMeta = { stillId: id, ellipse, pointed };
  return {
    id: `point:${id}`,
    name: chipName(frame, state, pointed[0]),
    kind: 'canvas-region',
    metadata: {
      fps: state.fps,
      timelineId: timelineIdOf(state),
      regionX: Math.round(box.x), regionY: Math.round(box.y), regionWidth: Math.round(box.width), regionHeight: Math.round(box.height),
      compositionWidth: state.width, compositionHeight: state.height,
      containedItems: pointed.map((p) => p.id),
      timelineFrameStart: frame,
      rsPoint,
    } as SelectionReference['metadata'] & { rsPoint: PointMeta },
  } as SelectionReference;
}
