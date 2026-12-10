// The project's clips as the plan rules read them (split from directorTools.ts): numbered as stage 1 numbered them, with
// what the shot log says each shows.
import type { MediaAsset } from '../../editor/types';
import type { DirectorSession } from '../director/directorSession';
import { isEmptyView, showsSomeone } from '../director/endsCheck';
import { doingScore } from '../director/posedHook';
import { showsGroup, showsPeople } from './clipPeople';

export function planClips(visual: readonly MediaAsset[], session: Pick<DirectorSession, 'clips'> | undefined, fps: number) {
  const clips = visual.map((a, k) => {
    const log = session?.clips[k];
    const shape = log?.shape ?? (a.width && a.height ? (a.height > a.width ? 'portrait' as const : a.height < a.width ? 'landscape' as const : 'square' as const) : undefined);
    return { n: k + 1, seconds: log?.seconds ?? a.durationInFrames / fps, features: log?.features ?? null, ...(shape ? { shape } : {}), people: showsPeople(log), ...(log?.tags ? { group: showsGroup(log.tags), kind: log.kind, view: isEmptyView(log), someone: showsSomeone(log), doing: doingScore(log) } : {}) };
  });
  const clipNumber = (ref: string) => {
    const r = ref.trim();
    const m = /^#(\d+)/.exec(r);
    if (m) { const n = Number(m[1]); return n >= 1 && n <= visual.length ? n : undefined; }
    const k = visual.findIndex((a) => a.id === r.split('@')[0]);
    return k >= 0 ? k + 1 : undefined;
  };
  return { clips, clipNumber };
}
