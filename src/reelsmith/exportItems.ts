// The clips of an export's state (its timeline and any nested sequence timelines), each passed through `fn` with its
// timeline's frame rate (and the timeline, for what its transitions ask). Used to fill in what the render page cannot ask for itself: depth maps (RS-1238) and person
// mattes (RS-1274). Returns the same object when nothing changed.
import type { TimelineItem } from '../editor/types';

export async function mapExportItems<S>(state: S, fn: (item: TimelineItem, fps: number, timeline: Record<string, unknown>) => Promise<TimelineItem>): Promise<S> {
  const fpsOf = (timeline: Record<string, unknown>, fallback: number) => (typeof timeline.fps === 'number' && timeline.fps > 0 ? timeline.fps : fallback);
  // a list or an id-keyed map of timelines
  const visitContainer = async (value: unknown, fps: number): Promise<unknown> => {
    if (Array.isArray(value)) {
      const out = await Promise.all(value.map((v) => visitTimeline(v, fps)));
      return out.every((v, i) => v === value[i]) ? value : out;
    }
    if (!value || typeof value !== 'object') return value;
    const entries = await Promise.all(Object.entries(value).map(async ([k, v]) => [k, await visitTimeline(v, fps)] as const));
    return entries.every(([k, v]) => v === (value as Record<string, unknown>)[k]) ? value : Object.fromEntries(entries);
  };
  const visitTimeline = async (value: unknown, fps: number): Promise<unknown> => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
    const record = value as Record<string, unknown>;
    const ownFps = fpsOf(record, fps);
    let changed = false;
    const out: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(record)) {
      let next: unknown = child;
      if (key === 'items' && Array.isArray(child)) {
        const items = await Promise.all(child.map((item) => (item && typeof item === 'object' ? fn(item as TimelineItem, ownFps, record) : item)));
        next = items.every((v, i) => v === child[i]) ? child : items;
      } else if (key === 'timelines' || key === 'sequenceTimelines' || key === 'sequences' || key === 'timelineById') {
        next = await visitContainer(child, ownFps);
      }
      if (next !== child) changed = true;
      out[key] = next;
    }
    return changed ? out : value;
  };
  return await visitTimeline(state, 30) as S;
}
