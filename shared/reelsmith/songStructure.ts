// RS-1294: the song's sections from a local music-structure model (All-In-One, `all-in-one-infer`, MIT), as the server
// hands them to the director. Labels are the model's (Harmonix set): intro, verse, chorus, bridge, inst, solo, break,
// outro; 'start' and 'end' (silence) are dropped.

export interface SongStructureSegment {
  /** song seconds */
  start: number;
  end: number;
  label: string;
}

export interface SongStructure {
  model: string;
  segments: SongStructureSegment[];
  /** the model's own beats and downbeats (song seconds), kept for a cross-check against Beat This */
  beats?: number[];
  downbeats?: number[];
  bpm?: number;
}

export type SongModelState = 'absent' | 'installing' | 'installed' | 'error';

export interface SongModelStatus {
  state: SongModelState;
  /** what the install is doing, or why it failed */
  note?: string;
  /** songs analysed and cached */
  songs?: number;
  /** songs being analysed now */
  running?: number;
}

const SKIP = new Set(['start', 'end']);

/** The model's json (allin1 `struct/<name>.json`) to the structure the director reads; null when it has no sections. */
export function parseStructure(json: unknown, model = 'all-in-one-infer'): SongStructure | null {
  const j = json as { segments?: Array<{ start?: unknown; end?: unknown; label?: unknown }>; beats?: unknown; downbeats?: unknown; bpm?: unknown } | null;
  if (!j || !Array.isArray(j.segments)) return null;
  const segments = j.segments
    .filter((s) => typeof s.start === 'number' && typeof s.end === 'number' && typeof s.label === 'string' && !SKIP.has(s.label) && (s.end as number) - (s.start as number) > 0.5)
    .map((s) => ({ start: s.start as number, end: s.end as number, label: String(s.label) }));
  if (!segments.length) return null;
  const nums = (x: unknown) => (Array.isArray(x) ? x.filter((v): v is number => typeof v === 'number') : undefined);
  const beats = nums(j.beats), downbeats = nums(j.downbeats);
  return { model, segments, ...(beats?.length ? { beats } : {}), ...(downbeats?.length ? { downbeats } : {}), ...(typeof j.bpm === 'number' ? { bpm: j.bpm } : {}) };
}

/** The Director box line for the song model. */
export function songModelLine(s: SongModelStatus | null): string {
  if (!s) return 'Song model: checking…';
  switch (s.state) {
    case 'installed': return `Song model: on · ${s.songs ?? 0} song${s.songs === 1 ? '' : 's'} analysed${s.running ? ` · ${s.running} analysing (about a minute each)` : ''}`;
    case 'installing': return `Song model: installing${s.note ? `, ${s.note}` : ''}…`;
    case 'error': return `Song model: the install failed: ${s.note ?? 'unknown error'}`;
    default: return 'Song model: off. Sections are guessed from repeats and loudness; the model names verse, chorus and bridge properly.';
  }
}
