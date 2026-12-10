// RS-1300: the song holds its breath before the drop. For the two beats before a drop that a section starts on, the song
// is muffled (a low-pass that closes, then opens on the drop), so the drop lands harder. The compile marks the song's
// item with the stretch (`props.rsMuffle`, song seconds); before the build is committed the server makes a copy of the
// song with that stretch filtered (server/reelsmith/songMuffle.ts) and the item plays it the way an isolated voice is
// played (`denoisedSrc`): the item stays the song, so its place, trims and beats do not change, and clearing the
// isolation brings the plain song back.
import type { ReelPlan } from '../../../shared/reelsmith/directorPlan';
import type { AtomicAction } from '../../editor/reducerActions';
import type { AnalyzeApi } from '../runRecipe';
import type { AssemblyMusic } from '../assembler/types';
import { heroSection, namedSections, reelSections } from './songSections';
import { STILL_TONES } from './stillShots';

export const MUFFLE_PROP = 'rsMuffle';
export interface MuffleSpan { fromSec: number; toSec: number }

const BEATS_BEFORE = 2;
const MIN_SEC = 0.5;
const MAX_SEC = 1.6;
/** A drop this early has no build before it. */
const EARLIEST_SEC = 2.5;
/** A section starts on the drop when it starts this close to it. */
const ON_DROP_SEC = 0.12;

/** The stretch of the song to muffle (song seconds), or undefined. `clock` gives reel seconds of a reel beat. */
export function muffleSpan(plan: ReelPlan, o: {
  /** where the song drops (song seconds), surest first: the beat analysis' drop, the named sections' drop or chorus */
  drops: ReadonlyArray<number | undefined>; startSec: number; clock: (b: number) => number; sectionBeats: ReadonlyArray<{ b0: number }>;
  fps: number; /** frames where the clips' own sound is heard (the song is already down) */ quiet: ReadonlyArray<{ from: number; to: number }>;
}): MuffleSpan | undefined {
  if (plan.shotList || plan.sfx === 'off' || STILL_TONES.has(plan.tone ?? '')) return undefined;
  const onDrop = (d: number | undefined) => (d === undefined || d - o.startSec < EARLIEST_SEC ? -1 : o.sectionBeats.findIndex((s, i) => i > 0 && Math.abs(o.clock(s.b0) - (d - o.startSec)) <= ON_DROP_SEC));
  const k = o.drops.map(onDrop).find((i) => i > 0);
  if (k === undefined) return undefined;
  const to = o.clock(o.sectionBeats[k]!.b0);
  const from = Math.max(to - MAX_SEC, o.clock(Math.max(0, o.sectionBeats[k]!.b0 - BEATS_BEFORE)));
  if (to - from < MIN_SEC - 1e-6) return undefined;
  if (o.quiet.some((q) => q.from < to * o.fps && q.to > from * o.fps)) return undefined;
  const r = (x: number) => Math.round((x + o.startSec) * 1000) / 1000;
  return { fromSec: r(from), toSec: r(to) };
}

/** The same for an assembled song: its detected drop, else where its named sections bring the drop or the chorus in. */
export function songMuffleProps(plan: ReelPlan, music: AssemblyMusic, o: Omit<Parameters<typeof muffleSpan>[1], 'drops'>): { props?: Record<string, unknown> } {
  const named = namedSections(music)?.sections;
  const hero = named ? heroSection(reelSections(named, music.beatTimesSec, o.startSec, music.beatTimesSec.length)) : undefined;
  const span = muffleSpan(plan, { ...o, drops: [music.dropSec, hero?.songSec] });
  return span ? { props: { [MUFFLE_PROP]: span } } : {};
}

type Add = Extract<AtomicAction, { type: 'add' }>;

/** Give the marked song its muffled copy (in place). Without the server's copy the song plays as it is. */
export async function muffleSong(actions: AtomicAction[], api: Pick<AnalyzeApi, 'songMuffle'>, onProgress?: (msg: string) => void): Promise<string[]> {
  const i = actions.findIndex((a) => a.type === 'add' && a.item.kind === 'audio' && !!a.item.src && !!a.item.props?.[MUFFLE_PROP]);
  if (i < 0 || !api.songMuffle) return [];
  const song = actions[i] as Add;
  const span = song.item.props![MUFFLE_PROP] as MuffleSpan;
  onProgress?.('Muffling the song before the drop');
  const copy = await api.songMuffle(song.item.src!, span.fromSec, span.toSec).catch(() => null);
  if (!copy || 'error' in copy) return [`the song is not muffled before the drop${copy ? `: ${copy.error}` : ''}`];
  actions[i] = { ...song, item: { ...song.item, denoisedSrc: copy.src, denoiseStrength: 100 } } as AtomicAction;
  return ['The song is muffled for the two beats before the drop and opens on it.'];
}
