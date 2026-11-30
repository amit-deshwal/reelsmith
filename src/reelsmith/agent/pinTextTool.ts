// reels_pin_text (RS-1290): a label that follows something moving ("put Rohan on him as he walks", "'the red Thar' on the
// car"). The thing is tracked through the clip both ways from the chosen frame (Apple Vision's tracker on the server,
// shared/reelsmith/pointTrack.ts), and the label gets x/y keyframes that keep the offset it had from the thing on that
// frame. Where the track is lost the label fades out instead of sticking to the wrong place.
import type { AtomicAction } from '../../editor/reducerActions';
import type { TimelineItem, TimelineState } from '../../editor/types';
import { timelineTrackIds } from '../../editor/timelineTypes';
import { sourceFrameAt } from '../../editor/sourceLimit';
import { projectSourceRectThroughItem } from '../../geometry/placement';
import { pinKeyframes, type NormBox, type PointTrack } from '../../../shared/reelsmith/pointTrack';
import type { AnalyzeApi } from '../runRecipe';
import { isReversed } from '../clipOps';
import { findLine } from './restyleTextTool';

export interface PinArgs {
  text?: string;
  itemIds?: string[];
  /** where the thing is at atSec, 0..1 of the canvas */
  box?: NormBox;
  /** reel second the box is on (default: the label's start) */
  atSec?: number;
  /** the video clip to track (default: the top video under the box) */
  clipId?: string;
  /** unpin: the label goes back to standing still */
  off: boolean;
}

const unit = (v: unknown) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1;

export function parsePinArgs(raw: Record<string, unknown>): PinArgs | { error: string } {
  const text = typeof raw.text === 'string' && raw.text.trim() ? raw.text.trim() : undefined;
  const itemIds = Array.isArray(raw.itemIds) ? raw.itemIds.filter((x): x is string => typeof x === 'string' && !!x) : undefined;
  if (!text && !itemIds?.length) return { error: 'name the label: text (its words as they read now) or itemIds' };
  const off = raw.off === true;
  let box: NormBox | undefined;
  if (raw.box !== undefined) {
    const b = raw.box as Record<string, unknown>;
    if (!b || !unit(b.x) || !unit(b.y) || !unit(b.w) || !unit(b.h) || !((b.w as number) > 0.01) || !((b.h as number) > 0.01)) {
      return { error: 'box must be { x, y, w, h } in 0..1 of the canvas (top-left origin), around the thing to follow' };
    }
    box = { x: b.x as number, y: b.y as number, w: b.w as number, h: b.h as number };
  } else if (raw.point !== undefined) {
    // a point the user tapped: a box a tenth of the canvas wide around it
    const p = raw.point as Record<string, unknown>;
    if (!p || !unit(p.x) || !unit(p.y)) return { error: 'point must be { x, y } in 0..1 of the canvas' };
    const w = 0.12, h = 0.08;
    box = { x: Math.max(0, (p.x as number) - w / 2), y: Math.max(0, (p.y as number) - h / 2), w, h };
  }
  if (!off && !box) return { error: 'say where the thing is: box { x, y, w, h } (0..1 of the canvas) at atSec, e.g. from the circle the user drew' };
  if (raw.atSec !== undefined && !(typeof raw.atSec === 'number' && raw.atSec >= 0)) return { error: 'atSec must be a reel second (>= 0)' };
  return {
    off,
    ...(text ? { text } : {}), ...(itemIds?.length ? { itemIds } : {}), ...(box ? { box } : {}),
    ...(typeof raw.atSec === 'number' ? { atSec: raw.atSec } : {}),
    ...(typeof raw.clipId === 'string' && raw.clipId ? { clipId: raw.clipId } : {}),
  };
}

type Pt = { x: number; y: number };

/** The clip's source → canvas mapping at one of its frames as scale + offset (fit, zoom and transform; no rotation). */
export function clipMapping(state: TimelineState, clip: TimelineItem, localFrame: number): { sx: number; sy: number; ox: number; oy: number } | null {
  const tiny = 0.002;
  const at = (p: Pt) => {
    const r = projectSourceRectThroughItem({ x: p.x - tiny / 2, y: p.y - tiny / 2, w: tiny, h: tiny }, state, clip, localFrame);
    return r ? { x: r.x + r.w / 2, y: r.y + r.h / 2 } : null;
  };
  // two points the crop is unlikely to hide; the mapping is the same anywhere in the picture
  const a = at({ x: 0.4, y: 0.4 }), b = at({ x: 0.6, y: 0.6 });
  if (!a || !b || Math.abs(b.x - a.x) < 1e-6 || Math.abs(b.y - a.y) < 1e-6) return null;
  const sx = (b.x - a.x) / 0.2, sy = (b.y - a.y) / 0.2;
  return { sx, sy, ox: a.x - 0.4 * sx, oy: a.y - 0.4 * sy };
}

const visual = (i: TimelineItem) => i.kind === 'video';

/** The video under the box's centre at reel frame f: the named clip, or the top one there. */
export function clipUnder(state: TimelineState, f: number, box: NormBox, clipId?: string): TimelineItem | { error: string } {
  if (clipId) {
    const c = state.items.find((i) => i.id === clipId || i.id.startsWith(clipId));
    if (!c || !visual(c)) return { error: `no video clip ${clipId}` };
    if (f < c.startFrame || f >= c.startFrame + c.durationInFrames) return { error: `${c.id} is not on screen at ${(f / state.fps).toFixed(2)} s` };
    return c;
  }
  const order = timelineTrackIds(state);
  const centre = { x: box.x + box.w / 2, y: box.y + box.h / 2 };
  const here = state.items
    .filter((i) => visual(i) && i.src && f >= i.startFrame && f < i.startFrame + i.durationInFrames)
    .filter((i) => {
      const r = projectSourceRectThroughItem({ x: 0, y: 0, w: 1, h: 1 }, state, i, f - i.startFrame);
      return r && centre.x >= r.x && centre.x <= r.x + r.w && centre.y >= r.y && centre.y <= r.y + r.h;
    })
    .sort((a, b) => order.indexOf(a.track) - order.indexOf(b.track));
  return here[0] ?? { error: `no video under the box at ${(f / state.fps).toFixed(2)} s` };
}

export interface PinPlanOut {
  actions: AtomicAction[];
  label: string;
  items: Array<{ id: string; followSec: [number, number]; lostBefore: boolean; lostAfter: boolean }>;
  clipId?: string;
  notes: string[];
}

const PROPS = ['x', 'y', 'opacity'] as const;

export async function pinTextTool(raw: Record<string, unknown>, state: TimelineState, api: Pick<AnalyzeApi, 'trackPoint'>): Promise<PinPlanOut | { error: string }> {
  const a = parsePinArgs(raw);
  if ('error' in a) return a;
  const line = findLine(state, { style: 'caption', ...(a.text ? { text: a.text } : {}), ...(a.itemIds ? { itemIds: a.itemIds } : {}) });
  if ('error' in line) return line;
  const labels = line.items.filter((i) => i.kind !== 'video' && i.kind !== 'audio' && i.kind !== 'sequence');
  if (!labels.length) return { error: 'that line is drawn inside the picture (a clip effect), so it cannot be moved; use a text line' };
  const fps = state.fps;
  if (a.off) {
    const actions = labels.flatMap((i) => PROPS.filter((p) => i.keyframes?.[p]?.length).map((prop) => ({ type: 'clearKeyframes', id: i.id, prop }) as AtomicAction));
    return { actions, label: `Unpin "${line.text}"`, items: labels.map((i) => ({ id: i.id, followSec: [0, 0], lostBefore: false, lostAfter: false })), notes: actions.length ? [] : ['the label was not pinned'] };
  }
  const first = labels.reduce((m, i) => (i.startFrame < m.startFrame ? i : m));
  const last = Math.max(...labels.map((i) => i.startFrame + i.durationInFrames));
  const atFrame = Math.round((a.atSec ?? first.startFrame / fps) * fps);
  const clip = clipUnder(state, atFrame, a.box!, a.clipId);
  if ('error' in clip) return clip;
  const rate = clip.playbackRate ?? 1;
  if (rate < 0 || isReversed(clip)) return { error: 'that clip plays backwards; pin the label before reversing it' };
  const srcSecAt = (reelFrame: number) => (reelFrame < clip.startFrame || reelFrame >= clip.startFrame + clip.durationInFrames ? null : sourceFrameAt(clip, reelFrame - clip.startFrame) / fps);
  const map0 = clipMapping(state, clip, atFrame - clip.startFrame);
  if (!map0) return { error: 'cannot tell where that clip is drawn (rotated or cropped away)' };
  // the box on the canvas → the box in the source picture
  const srcBox: NormBox = {
    x: (a.box!.x - map0.ox) / map0.sx, y: (a.box!.y - map0.oy) / map0.sy,
    w: a.box!.w / map0.sx, h: a.box!.h / map0.sy,
  };
  const cut = (b: NormBox): NormBox => {
    const x0 = Math.max(0, b.x), y0 = Math.max(0, b.y), x1 = Math.min(1, b.x + b.w), y1 = Math.min(1, b.y + b.h);
    return { x: x0, y: y0, w: Math.max(0.01, x1 - x0), h: Math.max(0.01, y1 - y0) };
  };
  const from = Math.max(first.startFrame, clip.startFrame), to = Math.min(last, clip.startFrame + clip.durationInFrames) - 1;
  const atSrc = srcSecAt(atFrame)!, fromSrc = srcSecAt(from)!, toSrc = srcSecAt(to)!;
  if (!api.trackPoint) return { error: 'tracking is not available' };
  const track: PointTrack | { error: string } = await api.trackPoint(clip.src!, atSrc, Math.min(fromSrc, atSrc), Math.max(toSrc, atSrc), cut(srcBox))
    .catch((e: unknown) => ({ error: e instanceof Error ? e.message : String(e) }));
  if ('error' in track) return { error: `could not follow it: ${track.error}` };
  const project = (p: Pt, sec: number) => {
    const local = Math.round(sec * fps) - (clip.srcInFrame ?? 0);
    const m = clipMapping(state, clip, Math.max(0, Math.min(clip.durationInFrames - 1, Math.round(local / rate))));
    return m ? { x: m.ox + p.x * m.sx, y: m.oy + p.y * m.sy } : null;
  };
  const actions: AtomicAction[] = [];
  const items: PinPlanOut['items'] = [];
  const notes: string[] = [];
  for (const item of labels) {
    const base = { x: item.transform?.x ?? 0, y: item.transform?.y ?? 0 };
    if (item.keyframes?.x?.length || item.keyframes?.y?.length) notes.push(`${item.id}: its own x/y animation is replaced by the pin`);
    const plan = pinKeyframes(track, item.durationInFrames, (f) => srcSecAt(item.startFrame + f), project, base);
    if ('error' in plan) { notes.push(`${item.id}: ${plan.error}`); continue; }
    for (const prop of PROPS) if (item.keyframes?.[prop]?.length) actions.push({ type: 'clearKeyframes', id: item.id, prop });
    for (const k of plan.keys) {
      actions.push({ type: 'setKeyframe', id: item.id, prop: 'x', frame: k.frame, value: k.x });
      actions.push({ type: 'setKeyframe', id: item.id, prop: 'y', frame: k.frame, value: k.y });
    }
    for (const o of plan.opacity) actions.push({ type: 'setKeyframe', id: item.id, prop: 'opacity', frame: o.frame, value: o.value });
    items.push({
      id: item.id,
      followSec: [(item.startFrame + plan.followFrom) / fps, (item.startFrame + plan.followTo + 1) / fps],
      lostBefore: plan.lostBefore, lostAfter: plan.lostAfter,
    });
  }
  if (!items.length) return { error: notes.join('; ') || 'nothing to pin' };
  if (track.lostAfter !== undefined) notes.push(`the track was lost at ${((clip.startFrame + ((track.lostAfter * fps) - (clip.srcInFrame ?? 0)) / rate) / fps).toFixed(2)} s; the label fades out there`);
  if (track.lostBefore !== undefined) notes.push(`before ${((clip.startFrame + ((track.lostBefore * fps) - (clip.srcInFrame ?? 0)) / rate) / fps).toFixed(2)} s the track was lost; the label fades in after it`);
  return { actions, label: `Pin "${line.text}" to what it follows`, items, clipId: clip.id, notes };
}
