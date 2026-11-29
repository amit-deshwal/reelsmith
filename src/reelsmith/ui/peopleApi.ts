// RS-1282: the Director box's calls for the people in the clips (server/reelsmith/analyze-plugin.ts /api/reelsmith/people).
import type { MediaAsset } from '../../editor/types';

export interface FoundPerson { id: string; name?: string; clips: number; seen: number; centroid: number[]; thumb?: string }

export interface PeopleApi {
  find(assets: MediaAsset[]): Promise<{ people: FoundPerson[] } | { unavailable: string } | { error: string }>;
  name(name: string, centroid: number[], was?: string): Promise<{ ok: true } | { error: string }>;
}

async function postJson(path: string, body: unknown): Promise<{ ok: boolean; json: Record<string, unknown> }> {
  const response = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return { ok: response.ok, json: await response.json().catch(() => ({})) as Record<string, unknown> };
}

export const peopleApi: PeopleApi = {
  find: async (assets) => {
    const r = await postJson('/api/reelsmith/people', { op: 'find', thumbs: true, clips: assets.filter((a) => a.kind === 'video').map((a) => ({ id: a.id, src: a.src })) });
    if (!r.ok) return { error: String(r.json.error ?? 'the faces could not be read') };
    if (r.json.available !== true) return { unavailable: String(r.json.reason ?? 'telling people apart is not available here') };
    return { people: (r.json.people as FoundPerson[]) ?? [] };
  },
  name: async (name, centroid, was) => {
    const r = await postJson('/api/reelsmith/people', { op: 'name', name, centroid, ...(was ? { was } : {}) });
    return r.ok ? { ok: true } : { error: String(r.json.error ?? 'the name could not be saved') };
  },
};
