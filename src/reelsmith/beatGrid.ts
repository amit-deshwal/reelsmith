// RS-601/602: beat-grid editing (phase, tap tempo, half/double, downbeat) and music start/end policies.
export interface BeatGrid { beatTimesSec: number[]; beatsPerBar: number; downbeatIndex: number }

/** Move every beat by `deltaSec` (drag the phase). */
export function shiftPhase(g: BeatGrid, deltaSec: number): BeatGrid {
  const shifted = g.beatTimesSec.map((t) => t + deltaSec);
  const removed = shifted.findIndex((t) => t >= 0);
  if (removed < 0 || shifted.length - removed < 2) return g;
  if (removed === 0 && shifted.length >= 2) {
    // moved later: keep the beats the grid had before its first beat, so the start of the song is not left bare
    const period = shifted[1]! - shifted[0]!;
    const lead: number[] = [];
    if (period > 0.05) for (let t = shifted[0]! - period; t >= -1e-9; t -= period) lead.unshift(Math.max(0, t));
    if (lead.length) return { ...g, beatTimesSec: [...lead, ...shifted], downbeatIndex: (g.downbeatIndex + lead.length) % g.beatsPerBar };
  }
  return {
    ...g,
    beatTimesSec: shifted.slice(removed),
    downbeatIndex: ((g.downbeatIndex - removed) % g.beatsPerBar + g.beatsPerBar) % g.beatsPerBar,
  };
}

/** Median of intervals between taps -> bpm; needs at least 3 taps, ignores outliers beyond 40% of the median. */
export function tapTempo(tapTimesSec: number[]): number | null {
  if (tapTimesSec.length < 3) return null;
  const iv = tapTimesSec.slice(1).map((t, i) => t - tapTimesSec[i]!).filter((x) => x > 0.2 && x < 2);
  if (iv.length < 2) return null;
  const sorted = [...iv].sort((a, b) => a - b);
  const med = sorted[Math.floor(sorted.length / 2)]!;
  const good = iv.filter((x) => Math.abs(x - med) <= med * 0.4);
  return 60 / (good.reduce((s, x) => s + x, 0) / good.length);
}

/** Rebuild an even grid from a tempo, anchored on the first tap / given downbeat. */
export function gridFromTempo(bpm: number, anchorSec: number, durationSec: number, beatsPerBar = 4): BeatGrid {
  const step = 60 / bpm;
  const back = Math.floor(anchorSec / step);
  const first = anchorSec - back * step;
  const n = Math.floor((durationSec - first) / step) + 1;
  return { beatTimesSec: Array.from({ length: n }, (_, i) => first + i * step), beatsPerBar, downbeatIndex: back % beatsPerBar };
}

export function halveTempo(g: BeatGrid): BeatGrid {
  return { ...g, beatTimesSec: g.beatTimesSec.filter((_, i) => i % 2 === 0), downbeatIndex: Math.ceil(g.downbeatIndex / 2) % g.beatsPerBar };
}

export function doubleTempo(g: BeatGrid): BeatGrid {
  const out: number[] = [];
  g.beatTimesSec.forEach((t, i) => {
    out.push(t);
    const next = g.beatTimesSec[i + 1];
    if (next !== undefined) out.push((t + next) / 2);
  });
  return { ...g, beatTimesSec: out, downbeatIndex: (g.downbeatIndex * 2) % g.beatsPerBar };
}

/** Make the beat nearest `timeSec` the downbeat (index within a bar). */
export function setDownbeat(g: BeatGrid, timeSec: number): BeatGrid {
  let best = 0;
  g.beatTimesSec.forEach((t, i) => { if (Math.abs(t - timeSec) < Math.abs(g.beatTimesSec[best]! - timeSec)) best = i; });
  return { ...g, downbeatIndex: best % g.beatsPerBar };
}

