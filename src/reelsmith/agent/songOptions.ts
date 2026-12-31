// What stage 1 says about a song: its beat grid, tempo, best parts and named sections, with the timing arithmetic done.
// Split out of directorOptions.ts.
import type { MediaAsset } from '../../editor/types';
import type { ReelsDeps } from './reelsTools';
import { songMap, songMapText } from '../director/songMap';
import { songWindows, type SongWindowSong } from '../director/songWindow';
import { heroSection, namedSections, reelSections, reelSectionsText, songSectionsText } from '../director/songSections';
import type { SongStructure } from '../../../shared/reelsmith/songStructure';
import { beatThisSongGrid, phraseGrid } from '../director/phraseGrid';
import { beatClock } from '../director/assembleDirector';
import { reelVocalStarts, vocalBeats } from '../director/vocalEntry';
import { songVocalStarts } from './directorVocals';
import { musicAnalysisStatus } from '../../audio/intelligence/jobs';

/** The song's beat grid as the director sees it: the Beat This analysis when it has run, else the local beat finder. */
export async function songGrid(asset: MediaAsset, deps: ReelsDeps) {
  const status = musicAnalysisStatus(asset.id);
  const modelGrid = status.state === 'ready' ? beatThisSongGrid(status.analysis) : null;
  return modelGrid ? { grid: modelGrid, source: 'beat_this' as const } : { grid: await deps.api.musicGrid(asset), source: 'local' as const };
}

/** RS-1278: the reel the song is chosen for: its length (the brief's, else about 18 s) and whether it loops. */
export interface SongFor { seconds?: number; loop?: boolean }

export async function tempo(asset: MediaAsset, deps: ReelsDeps, requestedStartSec?: number, reel: SongFor = {}): Promise<{ beat: 'steady' | 'none' | 'unknown'; beatSource?: 'beat_this' | 'local'; bpm?: number; firstBeatSec?: number; dropSec?: number; loudestSec?: number }> {
  try {
    const found = await songGrid(asset, deps);
    const source = found.source;
    let g = found.grid;
    if (!g || g.beatTimesSec.length < 2) return { beat: 'none' };
    // the chroma comes with the local analysis; on the Beat This grid it is fetched from it (fixed hop, any grid)
    if (!('chroma' in g) || !g.chroma) {
      const local = source === 'beat_this' ? await deps.api.musicGrid(asset).catch(() => null) : null;
      if (local?.chroma) g = { ...g, chroma: local.chroma, ...(local.structure ? { structure: local.structure } : {}) };
    }
    const gaps = g.beatTimesSec.slice(1).map((t, i) => t - g.beatTimesSec[i]!).filter((x) => x > 0.15 && x < 2).sort((a, b) => a - b);
    const r = (x: number) => Math.round(x * 10) / 10;
    const bpm = gaps.length ? Math.round(60 / gaps[Math.floor(gaps.length / 2)]!) : undefined;
    return {
      beat: 'steady', ...(bpm ? { bpm } : {}), beatSource: source, firstBeatSec: Math.round((g.beatTimesSec[g.downbeatIndex] ?? 0) * 100) / 100,
      ...(g.dropSec ? { dropSec: r(g.dropSec) } : {}), ...(g.loudestStartSec ? { loudestSec: r(g.loudestStartSec) } : {}),
      ...(bpm ? { suggest: songSuggestion(g, bpm, g.durationSec ?? asset.durationInFrames / 30, requestedStartSec, songVocalStarts(asset), reel) } : {}),
    };
  } catch { return { beat: 'unknown' }; }
}

/**
 * RS-1212: the timing arithmetic done for the agent (it was a large share of its planning time): where to start the
 * song, how many beats make about 18 s, and which beat of the reel the drop lands on.
 */
export function songSuggestion(g: { beatTimesSec: number[]; downbeatIndex: number; dropSec?: number; loudestStartSec?: number; energyPerBeat?: number[]; beatsPerBar?: number; chroma?: SongWindowSong['chroma']; structure?: SongStructure }, bpm: number, seconds: number, requestedStartSec?: number, vocalStartsSec: readonly number[] = [], reel: SongFor = {}) {
  const beats = g.beatTimesSec;
  const first = g.downbeatIndex;
  const nearest = (t: number) => { let k = first; for (let i = first; i < beats.length; i += 1) if (Math.abs(beats[i]! - t) < Math.abs(beats[k]! - t)) k = i; return k; };
  // RS-1278: the best parts of the song for a reel this long, scored across the whole song (chorus, drop, peak soon after
  // the start, a sung line, a loopable end); without the chroma, a long song 8 beats before the drop or at its loudest
  const reelSec = reel.seconds && reel.seconds > 0 ? reel.seconds : 18;
  const windows = seconds > reelSec + 4 ? songWindows({ ...g, durationSec: seconds, vocalStartsSec }, { seconds: reelSec, ...(reel.loop ? { loop: true } : {}) }) : [];
  let startIdx = first;
  if (windows.length && g.chroma) startIdx = nearest(windows[0]!.startSec);
  else if (seconds > 40) {
    if (g.dropSec !== undefined) startIdx = Math.max(first, nearest(g.dropSec) - 8);
    else if (g.loudestStartSec !== undefined) startIdx = nearest(g.loudestStartSec);
  }
  if (requestedStartSec !== undefined && Number.isFinite(requestedStartSec) && requestedStartSec >= 0) startIdx = nearest(requestedStartSec);
  const musicStart = Math.round((beats[startIdx] ?? 0) * 100) / 100;
  const beatsFor18s = Math.max(16, Math.round((18 * bpm) / 60 / 4) * 4);
  // the reel the user asked for (30 s): the energy, phrases and vocals cover all of it, not the first 18 s (a 30 s reel
  // was cut with the song mapped to beat 36 of 64, so its last 12 s were planned blind, run of 2026-11-30)
  const beatsForReel = reel.seconds && reel.seconds > 0 ? Math.max(8, Math.round((reel.seconds * bpm) / 60 / 4) * 4) : beatsFor18s;
  const span = reel.seconds && reel.seconds > 0 ? beatsForReel + 8 : Math.round(beatsFor18s * 1.5);
  const dropAtBeat = g.dropSec !== undefined ? nearest(g.dropSec) - startIdx : undefined;
  // RS-1224: quiet and loud bars over the reel and a little past it, so the pace can follow the song
  const map = songMap(g.energyPerBeat, startIdx, g.beatsPerBar ?? 4, Math.min(24, Math.ceil(span / (g.beatsPerBar ?? 4))));
  const phrases = phraseGrid(beats, first, g.energyPerBeat, startIdx, beatsForReel, g.beatsPerBar ?? 4);
  // M12: the beats of the reel where the singer starts a phrase (from the song's transcript)
  const clock = beatClock({ beatTimesSec: beats } as never, musicStart);
  const vocals = vocalStartsSec.length ? vocalBeats(reelVocalStarts(vocalStartsSec, musicStart, clock(span)), clock, span) : [];
  // RS-1279: the song's sections named (intro, verse, build, chorus, bridge, outro; drops marked), and the ones this
  // reel plays from musicStart in reel beats, with where its payoff belongs (the first chorus or drop after the start)
  // RS-1294: the song model's sections when it has analysed the song, else the rule's (they need the chroma)
  const found = g.structure || g.chroma ? namedSections({ ...g, durationSec: seconds }) : null;
  const sections = found?.sections ?? null;
  const reelBeats = Math.round(((reel.seconds && reel.seconds > 0 ? reel.seconds : 18) * bpm) / 60);
  const inReel = sections ? reelSections(sections, beats, musicStart, Math.max(reelBeats, reel.seconds ? 0 : beatsFor18s)) : [];
  const payoff = heroSection(inReel);
  return {
    musicStart, beatsFor18s, ...(reel.seconds && reel.seconds > 0 ? { beatsForReel } : {}), ...(dropAtBeat !== undefined && dropAtBeat > 0 && dropAtBeat < beatsForReel ? { dropAtBeat } : {}),
    ...(map ? { energy: songMapText(map) } : {}),
    ...(phrases ? { phrases } : {}),
    ...(vocals.length ? { vocalsAtBeat: vocals.slice(0, 24) } : {}),
    // the top three, the first is musicStart unless the user named a start
    ...(windows.length && g.chroma ? { bestParts: windows.map((w) => ({ musicStart: w.startSec, to: w.endSec, why: w.why.join('; ') })) } : {}),
    ...(sections ? { sections: songSectionsText(sections.slice(0, 24)), sectionsBy: found!.source === 'model' ? 'song model' : 'repetition rule (the song model has not analysed this song)' } : {}),
    ...(inReel.length ? { reelSections: reelSectionsText(inReel) } : {}),
    ...(payoff ? { payoffAtBeat: payoff.beat } : {}),
    note: `musicStart ${musicStart}; ${reel.seconds && reel.seconds > 0 ? `about ${beatsForReel} beats for the ${reel.seconds} s asked` : `about ${beatsFor18s} beats for 18 s`}${dropAtBeat !== undefined && dropAtBeat > 0 && dropAtBeat < beatsForReel ? `; the drop is beat ${dropAtBeat} of the reel: start the peak section there` : ''}${payoff ? `; the ${payoff.drop ? 'drop' : 'chorus'} comes in on reel beat ${payoff.beat}: the payoff part starts there` : ''}`,
  };
}
