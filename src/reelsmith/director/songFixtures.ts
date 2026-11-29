// Synthetic songs with known parts, for songWindow.verify.ts and songSections.verify.ts (RS-1278, RS-1279).
import type { SongWindowSong } from './songWindow';

// Synthetic songs with known parts: 120 bpm (a beat 0.5 s, a bar 2 s), each part a chord progression (one chord a
// bar, as 12 pitch-class values), a loudness (optionally ramping) and a name. The chorus progression returns; verses
// and bridges use their own chords.
export const CHORDS: Record<string, number[]> = {
  C: [1, 0, 0, 0, 0.8, 0, 0, 0.9, 0, 0, 0, 0], G: [0, 0, 0.8, 0, 0, 0, 0, 1, 0, 0, 0, 0.9], Am: [0.8, 0, 0, 0, 0.9, 0, 0, 0, 0, 1, 0, 0], F: [0.9, 0, 0, 0, 0, 1, 0, 0, 0, 0.8, 0, 0],
  Dm: [0, 0, 1, 0, 0, 0.8, 0, 0, 0, 0.9, 0, 0], Em: [0, 0, 0, 0, 1, 0, 0, 0.8, 0, 0, 0, 0.9], Bb: [0, 0, 0.8, 0, 0, 0.9, 0, 0, 0, 0, 1, 0], Eb: [0, 0, 0, 1, 0, 0, 0, 0.9, 0, 0, 0.8, 0],
};
export const PROG = { chorus: ['F', 'G', 'C', 'Am'], verse: ['Am', 'Em', 'Dm', 'Em'], verse2: ['G', 'Em', 'G', 'Dm'], bridge: ['Bb', 'Eb', 'Bb', 'F'], intro: ['Am', 'Am', 'Dm', 'Dm'], drop: ['C', 'C', 'G', 'G'], build: ['Am', 'Am', 'Am', 'Am'] };
export type Part = { name: keyof typeof PROG; bars: number; energy: number; to?: number };

export function song(parts: Part[]): { g: SongWindowSong; at: Record<string, number[]> } {
  const beatTimesSec: number[] = [], energyPerBeat: number[] = [], frames: number[][] = [];
  const at: Record<string, number[]> = {};
  let bar = 0;
  let wobble = 1;
  for (const p of parts) {
    (at[p.name] ??= []).push(bar * 2);
    for (let b = 0; b < p.bars; b += 1, bar += 1) {
      const chord = CHORDS[PROG[p.name][b % 4]!]!;
      const e = p.to === undefined ? p.energy : p.energy + ((p.to - p.energy) * b) / Math.max(1, p.bars - 1);
      for (let k = 0; k < 4; k += 1) {
        wobble = (wobble * 9301 + 49297) % 233280;
        beatTimesSec.push(bar * 2 + k * 0.5);
        energyPerBeat.push(e * (k === 0 ? 1.1 : 0.95) * (0.97 + 0.06 * (wobble / 233280)));
      }
      // 8 chroma frames a bar (0.25 s hop), with a little noise in every class
      for (let f = 0; f < 8; f += 1) frames.push(chord.map((v, i) => Math.round((v + 0.1 * (((i * 7 + bar * 3 + f) % 5) / 5)) * 100) / 100));
    }
  }
  return { g: { beatTimesSec, downbeatIndex: 0, beatsPerBar: 4, durationSec: bar * 2, energyPerBeat, chroma: { hopSec: 0.25, frames } }, at };
}

// 1. pop: intro, verse, chorus x3 with a bridge; the chorus (16 s each) must be in an 18 s pick
export const pop = song([{ name: 'intro', bars: 4, energy: 0.2 }, { name: 'verse', bars: 8, energy: 0.5 }, { name: 'chorus', bars: 8, energy: 0.95 }, { name: 'verse', bars: 8, energy: 0.5 }, { name: 'chorus', bars: 8, energy: 0.95 }, { name: 'bridge', bars: 8, energy: 0.4 }, { name: 'chorus', bars: 8, energy: 1 }, { name: 'intro', bars: 4, energy: 0.15 }]);
// 2. EDM: build (ramping) into a drop, twice
export const edm = song([{ name: 'intro', bars: 8, energy: 0.25 }, { name: 'build', bars: 8, energy: 0.3, to: 0.6 }, { name: 'drop', bars: 8, energy: 1 }, { name: 'bridge', bars: 8, energy: 0.3 }, { name: 'build', bars: 8, energy: 0.3, to: 0.6 }, { name: 'drop', bars: 8, energy: 1 }, { name: 'intro', bars: 8, energy: 0.2 }]);
// 3. a hook song that opens on its chorus
export const hook = song([{ name: 'chorus', bars: 8, energy: 0.9 }, { name: 'verse', bars: 8, energy: 0.5 }, { name: 'chorus', bars: 8, energy: 0.9 }, { name: 'verse2', bars: 8, energy: 0.5 }, { name: 'chorus', bars: 8, energy: 0.95 }, { name: 'intro', bars: 4, energy: 0.2 }]);
// 4. a ballad with a long quiet intro and a late chorus
export const ballad = song([{ name: 'intro', bars: 16, energy: 0.1 }, { name: 'verse', bars: 16, energy: 0.35 }, { name: 'chorus', bars: 8, energy: 0.8 }, { name: 'verse2', bars: 8, energy: 0.35 }, { name: 'chorus', bars: 8, energy: 0.85 }, { name: 'intro', bars: 8, energy: 0.1 }]);
// 5. loud verses almost as loud as the chorus: only the repeat tells them apart
export const loudVerse = song([{ name: 'intro', bars: 4, energy: 0.3 }, { name: 'verse', bars: 8, energy: 0.85 }, { name: 'chorus', bars: 8, energy: 0.9 }, { name: 'bridge', bars: 8, energy: 0.86 }, { name: 'chorus', bars: 8, energy: 0.9 }, { name: 'verse2', bars: 8, energy: 0.86 }, { name: 'intro', bars: 4, energy: 0.3 }]);

