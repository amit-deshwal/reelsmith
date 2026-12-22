// The song's beat grid for the director (tempo, beats, bars, drop, energy, harmony, onsets), kept on disk by the song's
// content (featureDiskCache.ts): stage 1 reads four songs' grids, about 5 s of one processor, and every new project of
// the same song read them again.
import { detectDropBeat } from '../../src/reelsmith/assembler/drop.ts';
import type { SongStructure } from '../../shared/reelsmith/songStructure.ts';
import { analyzeBeats, beatsFromModel, decodeMono } from './beatDetect.ts';
import { keptByContent } from './featureDiskCache.ts';
import { CHROMA_HOP_SEC, chromaFrames } from './songChroma.ts';
import { songOnsets } from './songOnsets.ts';

/** The files whose code decides a grid: a change to any of them reads the songs again. */
const GRID_SOURCES = ['songGrid.ts', 'beatDetect.ts', 'songChroma.ts', 'songOnsets.ts', '../../src/reelsmith/assembler/drop.ts'];

async function readGrid(file: string, structure: SongStructure | null) {
  const pcm = await decodeMono(file);
  const a = (structure?.beats && structure.downbeats ? beatsFromModel(pcm, structure.beats, structure.downbeats) : null) ?? analyzeBeats(pcm);
  if (!a) return null;
  const downbeatIndex = a.downbeatIndex;
  const dropBeat = detectDropBeat(a.energyPerBeat, 4, 2, downbeatIndex);
  return {
    bpm: a.bpm, beatTimesSec: a.beatTimesSec, beatsPerBar: 4, downbeatIndex,
    durationSec: a.durationSec, loudestStartSec: a.loudestStartSec,
    dropSec: dropBeat === null ? undefined : a.beatTimesSec[dropBeat],
    // RS-1224: loudness per beat, for the director's song map (quiet and loud bars)
    energyPerBeat: a.energyPerBeat.map((x) => Number(x.toPrecision(4))),
    // RS-1278: harmony over time, for where the chorus repeats (the best part of the song)
    chroma: { hopSec: CHROMA_HOP_SEC, frames: chromaFrames(pcm) },
    // RS-1280: the song's real hits, for cuts on them (`on: "onsets"`)
    onsets: songOnsets(pcm),
    ...(structure ? { structure } : {}),
  };
}

/** The song's grid, from disk when this song was read before with the same sections (RS-1294: the song model's, or none). */
export function songGridOf(file: string, structure: SongStructure | null, dir?: string) {
  return keptByContent('grid', file, GRID_SOURCES, () => readGrid(file, structure), { variant: structure ? JSON.stringify(structure) : '', ...(dir ? { dir } : {}) });
}
