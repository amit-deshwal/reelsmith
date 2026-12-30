// Browser client for the local analysis routes in server/reelsmith/analyze-plugin.ts.
import type { ClipCheckResult } from '../../shared/reelsmith/clipCheck';
import type { ObjectBox, ObjectModelStatus, ObjectTrack } from '../../shared/reelsmith/objectTrack';
import type { ClipFeatures } from './assembler/scoring';
import { analyzeSubjects, mergeSubjectFeatures } from './subjectFeatures';
import { pageWork } from './pageWork';
import type { AnalyzeApi, VoiceModelReply } from './runRecipe';
import type { BrandKit } from '../../shared/reelsmith/brandKit';
import type { TasteResponse } from '../../shared/reelsmith/taste';
import type { SongModelStatus } from '../../shared/reelsmith/songStructure';
import { transcribePath } from '../transcript/provider';
import type { PeopleOf } from './director/people';
import type { PointTrack } from '../../shared/reelsmith/pointTrack';
import type { PlacesSummary } from '../../shared/reelsmith/geoMap';

export function createAnalyzeApi(fetcher: typeof fetch = fetch, subjects: typeof analyzeSubjects = analyzeSubjects, tags?: AnalyzeApi['shotTags']): AnalyzeApi {
  async function post<T>(path: string, body: unknown): Promise<T | null> {
    const response = await fetcher(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return response.ok ? await response.json() as T : null;
  }
  return {
    ...(tags ? { shotTags: tags } : {}),
    clipFeatures: async (asset, fps) => {
      const [result, geometry] = await Promise.all([
        post<{ features: ClipFeatures }>('/api/reelsmith/clip-features', { src: asset.src, assetId: asset.id, kind: asset.kind, fps }),
        // RS-1272 (1): face finding takes turns with the visual model's reading (pageWork.ts)
        pageWork('faces', () => subjects(asset)).catch(() => null),
      ]);
      return result?.features ? mergeSubjectFeatures(result.features, geometry, fps) : null;
    },
    clipMeasure: async (asset, fps) => (await post<{ features: ClipFeatures }>('/api/reelsmith/clip-features', { src: asset.src, assetId: asset.id, kind: asset.kind, fps }))?.features ?? null,
    referenceCuts: async (asset, fps) => post<{ cutsFrame: number[]; color?: { r: number; g: number; b: number } }>('/api/reelsmith/reference-cuts', { src: asset.src, fps }),
    selectionSheet: async (items) => {
      const result = await post<{ sheets: Array<{ base64: string; labels: string[] }>; skipped: string[] }>('/api/reelsmith/selection-sheet', {
        items: items.map(({ asset, atSec, label }) => ({ src: asset.src, kind: asset.kind === 'image' ? 'image' : 'video', atSec, label })),
      });
      return result?.sheets ? { sheets: result.sheets, skipped: result.skipped ?? [] } : null;
    },
    upscale: async (asset) => {
      if (!asset.width || !asset.height) return null;
      const r = await post<{ available: boolean; src?: string; width?: number; height?: number }>('/api/reelsmith/upscale', { src: asset.src, width: asset.width, height: asset.height });
      return r?.available && r.src && r.width && r.height ? { src: r.src, width: r.width, height: r.height } : null;
    },
    stillFrame: async (asset, atSec) => {
      const r = await post<{ src: string; width: number; height: number }>('/api/reelsmith/still-frame', { src: asset.src, atSec });
      return r?.src && r.width && r.height ? r : null;
    },
    reverseClip: async (src, startSec, frames, fps) => {
      const response = await fetcher('/api/reelsmith/reverse-clip', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ src, startSec, frames, fps }) });
      const r = await response.json().catch(() => ({})) as { src?: string; width?: number; height?: number; frames?: number; error?: string };
      return response.ok && r.src && r.width && r.height && r.frames ? { src: r.src, width: r.width, height: r.height, frames: r.frames } : { error: r.error ?? `reverse failed (${response.status})` };
    },
    trackPoint: async (src, atSec, fromSec, toSec, box) => {
      const response = await fetcher('/api/reelsmith/track-point', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ src, atSec, fromSec, toSec, box }) });
      const r = await response.json().catch(() => ({})) as Partial<PointTrack> & { error?: string };
      return response.ok && Array.isArray(r.samples) && typeof r.atSec === 'number'
        ? { atSec: r.atSec, samples: r.samples, ...(r.lostBefore !== undefined ? { lostBefore: r.lostBefore } : {}), ...(r.lostAfter !== undefined ? { lostAfter: r.lostAfter } : {}) }
        : { error: r.error ?? `tracking failed (${response.status})` };
    },
    objectModel: async (op) => {
      const response = await fetcher('/api/reelsmith/objects', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ op }) });
      const r = await response.json().catch(() => ({})) as { status?: ObjectModelStatus; error?: string };
      return response.ok && r.status ? { status: r.status } : { error: r.error ?? `object model: ${response.status}` };
    },
    clipCheckModel: async (op) => {
      const response = await fetcher('/api/reelsmith/clip-check', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ op }) });
      const r = await response.json().catch(() => ({})) as { status?: ObjectModelStatus; error?: string };
      return response.ok && r.status ? { status: r.status } : { error: r.error ?? `shot checker: ${response.status}` };
    },
    checkClips: async (items, withinMs, signal) => {
      const response = await fetcher('/api/reelsmith/clip-check', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ op: 'check', items, withinMs }), signal });
      const r = await response.json().catch(() => ({})) as { answers?: ClipCheckResult[]; error?: string };
      return response.ok && r.answers ? r.answers : { error: r.error ?? `checking the shots failed (${response.status})` };
    },
    lookFor: async (items) => {
      const response = await fetcher('/api/reelsmith/objects', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ op: 'look', items }) });
      const r = await response.json().catch(() => ({})) as { seen?: Array<Array<{ phrase: string; score: number; box: ObjectBox }>>; error?: string };
      return response.ok && r.seen ? r.seen : { error: r.error ?? `looking for things failed (${response.status})` };
    },
    trackObjects: async (items) => {
      const response = await fetcher('/api/reelsmith/objects', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ op: 'track', items }) });
      const r = await response.json().catch(() => ({})) as { tracks?: Array<ObjectTrack | { error: string }>; error?: string };
      return response.ok && r.tracks ? r.tracks : items.map(() => ({ error: r.error ?? `following things failed (${response.status})` }));
    },
    stabilize: async (src, startSec, seconds) => {
      const response = await fetcher('/api/reelsmith/stabilize', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ src, startSec, seconds }) });
      const r = await response.json().catch(() => ({})) as { src?: string; width?: number; height?: number; frames?: number; fps?: number; startSec?: number; before?: number; after?: number; skipped?: string; error?: string };
      if (response.ok && r.skipped) return { skipped: r.skipped };
      return response.ok && r.src && r.width && r.height && r.frames && r.fps
        ? { src: r.src, width: r.width, height: r.height, frames: r.frames, fps: r.fps, ...(typeof r.startSec === 'number' ? { startSec: r.startSec } : {}), ...(r.before !== undefined ? { before: r.before } : {}), ...(r.after !== undefined ? { after: r.after } : {}) }
        : { error: r.error ?? `steadying failed (${response.status})` };
    },
    voiceSplit: async (src, part) => {
      const response = await fetcher('/api/reelsmith/voice-split', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ src, part }) });
      const r = await response.json().catch(() => ({})) as { available?: boolean; src?: string; voiceDb?: number; restDb?: number; cached?: boolean; error?: string };
      if (response.ok && r.available === false) return null;
      return response.ok && r.src && typeof r.voiceDb === 'number' && typeof r.restDb === 'number'
        ? { src: r.src, voiceDb: r.voiceDb, restDb: r.restDb, cached: !!r.cached }
        : { error: r.error ?? `the voice split failed (${response.status})` };
    },
    songMuffle: async (src, fromSec, toSec) => {
      const response = await fetcher('/api/reelsmith/song-muffle', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ src, fromSec, toSec }) });
      const r = await response.json().catch(() => ({})) as { src?: string; error?: string };
      return response.ok && r.src ? { src: r.src } : { error: r.error ?? `muffling the song failed (${response.status})` };
    },
    smoothSlow: async (src, startSec, rate, frames, fps) => {
      const response = await fetcher('/api/reelsmith/smooth-slow', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ src, startSec, rate, frames, fps }) });
      const r = await response.json().catch(() => ({})) as { src?: string; width?: number; height?: number; frames?: number; skipped?: string; unavailable?: boolean; error?: string };
      if (response.ok && r.skipped) return { skipped: r.skipped, ...(r.unavailable ? { unavailable: true } : {}) };
      return response.ok && r.src && r.width && r.height && r.frames ? { src: r.src, width: r.width, height: r.height, frames: r.frames } : { error: r.error ?? `smoothing failed (${response.status})` };
    },
    motionBlur: async (src, startSec, rate, frames, fps, strength) => {
      const response = await fetcher('/api/reelsmith/motion-blur', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ src, startSec, rate, frames, fps, strength }) });
      const r = await response.json().catch(() => ({})) as { src?: string; width?: number; height?: number; frames?: number; skipped?: string; unavailable?: boolean; error?: string };
      if (response.ok && r.skipped) return { skipped: r.skipped, ...(r.unavailable ? { unavailable: true } : {}) };
      return response.ok && r.src && r.width && r.height && r.frames ? { src: r.src, width: r.width, height: r.height, frames: r.frames } : { error: r.error ?? `motion blur failed (${response.status})` };
    },
    smoothCut: async (src, fromSec, toSec, frames, fps) => {
      const response = await fetcher('/api/reelsmith/smooth-cut', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ src, fromSec, toSec, frames, fps }) });
      const r = await response.json().catch(() => ({})) as { src?: string; width?: number; height?: number; frames?: number; skipped?: string; unavailable?: boolean; error?: string };
      if (response.ok && r.skipped) return { skipped: r.skipped, ...(r.unavailable ? { unavailable: true } : {}) };
      return response.ok && r.src && r.width && r.height && r.frames ? { src: r.src, width: r.width, height: r.height, frames: r.frames } : { error: r.error ?? `smooth cut failed (${response.status})` };
    },
    mediaFps: async (srcs) => (await post<{ fps: Array<number | null> }>('/api/reelsmith/media-fps', { srcs }))?.fps ?? srcs.map(() => null),
    brandKit: async (url) => {
      const response = await fetcher('/api/reelsmith/brand-kit', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url }) });
      const r = await response.json().catch(() => ({})) as { kit?: BrandKit; error?: string };
      return response.ok && r.kit ? r.kit : { error: r.error ?? `could not read the page (${response.status})` };
    },
    songModel: async (body) => {
      const response = await fetcher('/api/reelsmith/song-model', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const r = await response.json().catch(() => ({})) as { status?: SongModelStatus; error?: string };
      return response.ok && r.status ? { status: r.status } : { error: r.error ?? `the song model could not be reached (${response.status})` };
    },
    voiceModel: async (body) => {
      const response = await fetcher('/api/reelsmith/voice-model', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const r = await response.json().catch(() => ({})) as VoiceModelReply & { error?: string };
      if (!response.ok || r.error) return { error: r.error ?? `the voice model could not be reached (${response.status})` };
      return r;
    },
    taste: async (body) => {
      const response = await fetcher('/api/reelsmith/taste', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const r = await response.json().catch(() => ({})) as TasteResponse & { error?: string };
      return response.ok && Array.isArray(r.rules) ? r : { error: r.error ?? `the taste rules could not be read (${response.status})` };
    },
    // RS-1282: faces are read on the server (Apple Vision + a local face model); the first read of a clip takes a few seconds
    people: async (assets) => {
      const r = await post<{ available?: boolean; people?: PeopleOf['people']; byClip?: PeopleOf['byClip']; sideways?: PeopleOf['sideways']; together?: PeopleOf['together'] }>('/api/reelsmith/people', { op: 'find', clips: assets.filter((a) => a.kind === 'video').map((a) => ({ id: a.id, src: a.src })) });
      return r?.available && r.people && r.byClip ? { people: r.people.map(({ id, name, clips, seen }) => ({ id, ...(name ? { name } : {}), clips, seen })), byClip: r.byClip, ...(r.sideways ? { sideways: r.sideways } : {}), ...(r.together ? { together: r.together } : {}) } : null;
    },
    // RS-1284: map graphics: pictures and routes made on the server from the clips' GPS (tiles downloaded once, then kept)
    geoGraphic: async ({ clips, ...rest }) => {
      const response = await fetcher('/api/reelsmith/geo', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ op: 'graphic', ...rest, clips: clips.map((a) => ({ src: a.src })) }) });
      const r = await response.json().catch(() => ({})) as { props?: Record<string, unknown>; notes?: string[]; error?: string };
      return response.ok && r.props ? { props: r.props, notes: r.notes ?? [] } : { error: r.error ?? `the map could not be made (${response.status})` };
    },
    places: async (assets) => (await post<{ places: PlacesSummary | null }>('/api/reelsmith/geo', { op: 'places', clips: assets.map((a) => ({ src: a.src })) }))?.places ?? null,
    speechShare: async (asset) => (await post<{ share: number | null }>('/api/reelsmith/speech-share', { src: asset.src }))?.share ?? null,
    transcribe: async (asset, onProgress, opts) => {
      const r = await transcribePath(asset.src, (note) => { if (note) onProgress?.(note); }, opts?.language ? { languageCode: opts.language } : {});
      return r.words.length ? r.words.map((w) => ({ text: w.text, start: w.start, end: w.end })) : null;
    },
    musicGrid: async (asset) => (await post<{ grid: never }>('/api/reelsmith/music-grid', { src: asset.src }))?.grid ?? null,
  };
}

export const analyzeApi = createAnalyzeApi();
