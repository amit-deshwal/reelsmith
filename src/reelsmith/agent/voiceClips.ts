// RS-1293: heard clips with talking over their own music play only the voice. The compile stamps such a clip (and its
// J-cut lead-in) with `props.rsVoiceOnly` (director/naturalSound.ts, musicUnderVoice); before the build is committed,
// each one is swapped for a copy of the file it plays with only its voice in the sound (Demucs, server/reelsmith/
// voiceSplit.ts). The copy is the same picture at the same times (stream copy), so place, trims, speed, look and
// keyframes stay; the clip remembers what it played before (`props.rsVoice`). Runs after steadying (a steadied copy is
// split, keeping its steady picture) and before rewinds and smooth slow motion (their copies take the voice with them).
import { createMediaSourceRevision } from '../../editor/mediaSourceRevision';
import type { AtomicAction } from '../../editor/reducerActions';
import type { TimelineItem } from '../../editor/types';
import { VOICE_ONLY_PROP } from '../director/naturalSound';
import type { AnalyzeApi } from '../runRecipe';

type Add = Extract<AtomicAction, { type: 'add' }>;

export interface VoiceFrom { src: string; sourceRevision?: string; sourceFilename?: string; voiceDb?: number; restDb?: number }

export const voiceFrom = (item: Pick<TimelineItem, 'props'>): VoiceFrom | undefined => item.props?.rsVoice as VoiceFrom | undefined;

/** A clip (or a J-cut's sound) the compile marked to play only its voice, not swapped yet. */
export const wantsVoice = (item: Pick<TimelineItem, 'kind' | 'src' | 'props'>) =>
  (item.kind === 'video' || item.kind === 'audio') && !!item.src && item.props?.[VOICE_ONLY_PROP] === true && !voiceFrom(item);

/** The clip playing the voice-only copy of its file (same picture, same times). */
export function voicedItem<T extends TimelineItem>(item: T, copy: { src: string; voiceDb: number; restDb: number }): T {
  const from: VoiceFrom = { src: item.src!, ...(item.sourceRevision ? { sourceRevision: item.sourceRevision } : {}), ...(item.sourceFilename ? { sourceFilename: item.sourceFilename } : {}), voiceDb: copy.voiceDb, restDb: copy.restDb };
  return {
    ...item, src: copy.src,
    ...(item.kind === 'video' ? { sourceRevision: createMediaSourceRevision({ src: copy.src, kind: 'video', width: item.width, height: item.height }) } : {}),
    sourceFilename: decodeURIComponent(copy.src.split('/').pop() ?? ''),
    props: { ...item.props, rsVoice: from },
  };
}

/** How much quieter the clip's sound is without its music, in dB (rounded), from the two parts' loudness. */
export function droppedDb(voiceDb: number, restDb: number): number {
  const mix = 10 * Math.log10(10 ** (voiceDb / 10) + 10 ** (restDb / 10));
  return Math.round((mix - voiceDb) * 10) / 10;
}

/** Swap every marked clip in `actions` (in place) for its voice-only copy. Returns notes for the build report. */
export async function voiceClips(actions: AtomicAction[], api: Pick<AnalyzeApi, 'voiceSplit'>, onProgress?: (msg: string) => void): Promise<string[]> {
  const jobs = actions.filter((a): a is Add => a.type === 'add' && wantsVoice(a.item as TimelineItem));
  if (!jobs.length) return [];
  if (!api.voiceSplit) return [];
  const clips = jobs.filter((a) => a.item.kind === 'video').length;
  onProgress?.(`Taking the music out from under ${clips === 1 ? 'a talking clip' : `${clips} talking clips`}`);
  // one split per file: a clip and its J-cut share it (the server makes it once and keeps it)
  const bySrc = new Map<string, ReturnType<NonNullable<AnalyzeApi['voiceSplit']>>>();
  for (const a of jobs) {
    const src = a.item.src!;
    if (!bySrc.has(src)) bySrc.set(src, api.voiceSplit(src, 'voice').catch((e: unknown) => ({ error: e instanceof Error ? e.message : String(e) })));
  }
  const done: string[] = [];
  const failed: string[] = [];
  let missing = false;
  for (const a of jobs) {
    const item = a.item as TimelineItem;
    const r = await bySrc.get(item.src!)!;
    if (r === null) { missing = true; continue; }
    if ('error' in r) { if (item.kind === 'video') failed.push(`${item.name ?? 'a clip'} keeps its music: ${r.error}`); continue; }
    a.item = voicedItem(item, r) as Add['item'];
    if (item.kind === 'video') done.push(`${item.name ?? 'a clip'} (its sound ${droppedDb(r.voiceDb, r.restDb)} dB lighter)`);
  }
  return [
    ...(done.length ? [`Took the music out from under the talking in ${done.length === 1 ? 'a heard clip' : `${done.length} heard clips`}, so only the voice plays over the song: ${done.join(', ')}.`] : []),
    ...(missing ? ['heard clips with talking over music keep their music: the voice split comes with the song model (Director box → song model → Install)'] : []),
    ...failed,
  ];
}
