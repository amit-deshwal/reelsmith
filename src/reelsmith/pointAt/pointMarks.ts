// RS-1277: the circles drawn on the Player. A circle shows on its frame while its chip waits in the composer and after the
// message is sent, until the project changes (the agent's change landed); the user can also dismiss it.
import { useSyncExternalStore } from 'react';
import type { Ellipse } from './pointGeometry';

export interface PointMark {
  refId: string;
  frame: number;
  timelineId?: string;
  ellipse: Ellipse;
  /** 'pending' while the chip is in the composer, 'sent' once the message went */
  status: 'pending' | 'sent';
  /** the project at send time; the mark goes when the project is no longer this one */
  sentDoc?: unknown;
}

let marks: PointMark[] = [];
const subs = new Set<() => void>();
const emit = () => { for (const cb of subs) cb(); };

export const pointMarks = (): readonly PointMark[] => marks;

export function addPointMark(mark: Omit<PointMark, 'status'>): void {
  marks = [...marks.filter((m) => m.refId !== mark.refId), { ...mark, status: 'pending' }];
  emit();
}

export function removePointMark(refId: string): void {
  if (!marks.some((m) => m.refId === refId)) return;
  marks = marks.filter((m) => m.refId !== refId);
  emit();
}

/**
 * Bring the marks in line with the composer: a pending mark whose chip left the composer went with the last message
 * (`sentRefIds`, the references of the latest user message) or was removed. A sent mark goes when the project is not
 * the one it was sent against.
 */
export function syncPointMarks(composerRefIds: ReadonlySet<string>, sentRefIds: ReadonlySet<string>, doc: unknown): void {
  let changed = false;
  const next = marks.flatMap((m) => {
    if (m.status === 'pending' && !composerRefIds.has(m.refId)) {
      changed = true;
      return sentRefIds.has(m.refId) ? [{ ...m, status: 'sent' as const, sentDoc: doc }] : [];
    }
    if (m.status === 'sent' && m.sentDoc !== doc) { changed = true; return []; }
    return [m];
  });
  if (changed) { marks = next; emit(); }
}

const subscribe = (cb: () => void) => { subs.add(cb); return () => { subs.delete(cb); }; };
export function usePointMarks(): readonly PointMark[] {
  return useSyncExternalStore(subscribe, pointMarks);
}

/** Test seam. */
export function resetPointMarksForVerify(): void { marks = []; emit(); }
