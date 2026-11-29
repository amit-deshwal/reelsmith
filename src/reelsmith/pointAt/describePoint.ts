// RS-1277: what the agent is told about a range on the ruler or a circle on the frame: the items there in the agent's
// own words (clip #n of the shot log, the director's section, a title's text, its effects), so "make this faster" or
// "move this text off her face" lands on the right thing.
import type { AgentContext } from '../../agent/context';
import type { SelectionReference } from '../../agent/selection-refs';
import type { TimelineItem, TimelineState } from '../../editor/types';
import { trackKind } from '../../editor/types';
import { previewTextEditFields } from '../../components/preview/previewTextEdit';
import { directorVisuals } from '../agent/directorOptions';
import type { Ellipse, PointedItem } from './pointGeometry';

/** Saved on a canvas-region reference made by the point tool (metadata.rsPoint). */
export interface PointMeta {
  stillId: string;
  ellipse: Ellipse;
  /** ranked, the one the user means first */
  pointed: PointedItem[];
}

const MAX_ITEMS = 12;
const sec = (frames: number, fps: number) => Math.round((frames / fps) * 10) / 10;

function clipNumbers(ctx: AgentContext): Map<string, number> {
  const out = new Map<string, number>();
  try {
    directorVisuals(ctx).forEach((asset, i) => { if (asset.src) out.set(asset.src, i + 1); });
  } catch { /* no project */ }
  return out;
}

/** One item as the agent should read it: `{ id, what, at, ... }`. */
export function describeItem(item: TimelineItem, state: TimelineState, numbers: Map<string, number>): Record<string, unknown> {
  const fps = state.fps || 30;
  const out: Record<string, unknown> = {
    id: item.id,
    kind: item.kind,
    at: `${sec(item.startFrame, fps)}-${sec(item.startFrame + item.durationInFrames, fps)} s`,
  };
  const n = item.src ? numbers.get(item.src) : undefined;
  if (n) out.clip = `#${n}`;
  const section = item.props?.rsSection;
  if (typeof section === 'string' && /^\d+-/.test(section)) {
    out.section = Number(section.split('-')[0]);
    out.move = section.slice(section.indexOf('-') + 1);
  }
  const text = previewTextEditFields(item);
  if (text?.text) out.text = text.text.slice(0, 120);
  if (text && item.kind === 'text') out.fontSize = text.fontSize;
  if (!text?.text && item.name && item.kind !== 'video' && item.kind !== 'image') out.name = item.name.slice(0, 60);
  if (item.effects?.length) out.effects = item.effects.map((e) => e.assetId);
  if (item.playbackRate && item.playbackRate !== 1) out.speed = item.playbackRate;
  if (item.zoom) out.zoom = true;
  return out;
}

function inRange(state: TimelineState, from: number, to: number): TimelineItem[] {
  return state.items
    .filter((item) => item.startFrame < to && item.startFrame + item.durationInFrames > from)
    .filter((item) => !(item.kind === 'solid' && item.props?.rsSection === 'canvas'))
    .filter((item) => item.kind !== 'audio' || trackKind(state, item.track) === 'audio')
    .sort((a, b) => a.startFrame - b.startFrame);
}

/**
 * Extra fields for a timerange or a point reference. Returns null for any other reference (left as upstream builds it).
 * Items are re-read from the live state; one deleted since the pick is dropped.
 */
export function describePointed(ctx: AgentContext, ref: SelectionReference): Record<string, unknown> | null {
  const state = ctx.getState();
  const fps = state.fps || 30;
  if (ref.kind === 'timerange') {
    const { timelineFrameStart: from, timelineFrameEnd: to } = ref.metadata;
    const numbers = clipNumbers(ctx);
    const items = inRange(state, from, to);
    const sections = [...new Set(items.flatMap((i) => {
      const s = i.props?.rsSection;
      return typeof s === 'string' && /^\d+-/.test(s) ? [Number(s.split('-')[0])] : [];
    }))].sort((a, b) => a - b);
    return {
      range: `${sec(from, fps)}-${sec(to, fps)} s of the reel`,
      ...(sections.length ? { sections } : {}),
      itemsInRange: items.slice(0, MAX_ITEMS * 2).map((i) => describeItem(i, state, numbers)),
      ...(items.length > MAX_ITEMS * 2 ? { moreItems: items.length - MAX_ITEMS * 2 } : {}),
      howToUse: 'The user marked this span of the reel. Change only what plays inside it; keep everything before and after as it is.',
    };
  }
  if (ref.kind === 'canvas-region') {
    const point = (ref.metadata as { rsPoint?: PointMeta }).rsPoint;
    if (!point) return null;
    const numbers = clipNumbers(ctx);
    const byId = new Map(state.items.map((i) => [i.id, i]));
    const under = point.pointed.flatMap((p) => {
      const item = byId.get(p.id);
      return item ? [{ ...describeItem(item, state, numbers), insideCircle: p.inside }] : [];
    }).slice(0, MAX_ITEMS);
    const frame = ref.metadata.timelineFrameStart;
    const e = point.ellipse;
    return {
      at: `${sec(frame, fps)} s of the reel (frame ${frame})`,
      circle: { centre: [e.cx, e.cy], radius: [e.rx, e.ry], canvas: [state.width, state.height] },
      underCircle: under,
      ...(under.length ? { target: point.pointed.find((p) => byId.has(p.id))!.id } : {}),
      still: 'The still of this frame with the circle drawn on it is attached to this message.',
      howToUse: 'The user circled this part of the frame. `target` is the item they most likely mean (the most of it lies inside the circle); the rest are behind or beside it. Change only the item(s) the note is about.',
    };
  }
  return null;
}
