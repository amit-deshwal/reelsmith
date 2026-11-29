// RS-1278: the song's harmony over time, for finding where its chorus repeats. A chroma frame is the strength of each
// of the 12 pitch classes (C, C#, .. B) in a short stretch of the song; two stretches with the same chords and melody
// have alike frames whatever the loudness, so a chorus that comes back shows up as a repeated run of frames. Local,
// ffmpeg + a plain FFT (no model). Frames are on a fixed hop so they fit any beat grid (ours or Beat This's).
const SR = 11025;
const N = 4096; // ~0.37 s: enough resolution for the low notes (2.7 Hz a bin)
export const CHROMA_HOP_SEC = 0.25;

/** In-place radix-2 FFT (re, im of length N, a power of two). */
export function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i += 1) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j]!, re[i]!]; [im[i], im[j]] = [im[j]!, im[i]!]; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k += 1) {
        const a = i + k, b = a + len / 2;
        const tr = re[b]! * cr - im[b]! * ci, ti = re[b]! * ci + im[b]! * cr;
        re[b] = re[a]! - tr; im[b] = im[a]! - ti;
        re[a] = re[a]! + tr; im[a] = im[a]! + ti;
        const nr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = nr;
      }
    }
  }
}

/** Pitch class of each FFT bin from 65 Hz (C2) to 2.1 kHz (C7), -1 outside. */
const BIN_CLASS: Int8Array = (() => {
  const out = new Int8Array(N / 2).fill(-1);
  for (let k = 1; k < N / 2; k += 1) {
    const f = (k * SR) / N;
    if (f < 65 || f > 2100) continue;
    out[k] = ((Math.round(12 * Math.log2(f / 440) + 69) % 12) + 12) % 12;
  }
  return out;
})();

const HANN = Float64Array.from({ length: N }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (N - 1)));

/**
 * Chroma every CHROMA_HOP_SEC of mono PCM at 11025 Hz: 12 values per frame, the strongest class 1 (all 0 in silence),
 * rounded to 2 decimals to keep the payload small (~50 kB for a 4-minute song).
 */
export function chromaFrames(pcm: Float32Array): number[][] {
  const re = new Float64Array(N), im = new Float64Array(N);
  const out: number[][] = [];
  for (let c = 0; Math.round(c * CHROMA_HOP_SEC * SR) < pcm.length; c += 1) {
    // centred on the frame time (exact, so frame c is at c x hop seconds however long the song)
    const from = Math.round(c * CHROMA_HOP_SEC * SR) - N / 2;
    let energy = 0;
    for (let i = 0; i < N; i += 1) {
      const x = pcm[from + i] ?? 0;
      energy += x * x;
      re[i] = x * HANN[i]!; im[i] = 0;
    }
    const v = new Array<number>(12).fill(0);
    if (energy / N > 1e-7) {
      fft(re, im);
      for (let k = 1; k < N / 2; k += 1) {
        const pc = BIN_CLASS[k]!;
        if (pc >= 0) v[pc] += Math.hypot(re[k]!, im[k]!);
      }
      const max = Math.max(...v);
      if (max > 0) for (let i = 0; i < 12; i += 1) v[i] = Math.round((v[i]! / max) * 100) / 100;
    }
    out.push(v);
  }
  return out;
}
