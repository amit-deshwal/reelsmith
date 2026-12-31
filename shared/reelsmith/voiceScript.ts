// RS-1295: a voiceover the director writes and voices itself, on a local voice model: VoxCPM2 (OpenBMB, Apache-2.0,
// 2B) cloning Indian voices from short samples of Maya 2 Native's synthetic personas (Maya Research, Apache-2.0; Maya
// itself needs an NVIDIA GPU). The user picked these by ear over Kokoro, Chatterbox and VoxCPM2's own voice design
// (2026-12-08: "maya in indian male voice"). Each line is spoken on its own and its words are timed by forced alignment
// of the known text, so the captions read exactly the words of the script.

/** The voices offered: each a Maya persona, by the sample the voice is cloned from (samples/<sample>.wav in the Maya repo). */
export const VOICES = [
  { id: 'jahnavi', label: 'Jahnavi, warm friendly woman', gender: 'woman', sample: 'bn_jahnavi', sha256: 'cd5389d0dedb8989fe26a2140855d26a793a87ab22612d06552245903205e227' },
  { id: 'nivedita', label: 'Nivedita, conversational woman', gender: 'woman', sample: 'te_nivedita', sha256: '57bc4635a2cb2625c04a003a07a72ef4def2907f93db4ea39870d00a13ef3c27' },
  { id: 'charvi', label: 'Charvi, young energetic woman', gender: 'woman', sample: 'mr_charvi', sha256: '724527b719224b8660b0e356c8c611bc12b04250ace3ba20acc6bc409ed7d73a' },
  { id: 'siddhant', label: 'Siddhant, clear man', gender: 'man', sample: 'en_siddhant', sha256: '49ef62a9f36dc555f6100c9a33a243904fc088090fb66a5034d8c3ab269dd23a' },
  { id: 'satvik', label: 'Satvik, young warm man', gender: 'man', sample: 'kn_satvik', sha256: 'fce44331767060f07ca36b8904aa4b9797899fe7427eb55769f73ac900b07483' },
  { id: 'abhay', label: 'Abhay, conversational man', gender: 'man', sample: 'ta_abhay', sha256: '48f4981cc2e164abd7c7f1bee3e3a814355a5b60bea6cf87be02724afe5bf673' },
] as const;

export type VoiceId = typeof VOICES[number]['id'];
export const DEFAULT_VOICE: VoiceId = 'jahnavi';
/** "Both": an Indian woman and an Indian man take turns, line by line. */
export const BOTH_VOICES: readonly [VoiceId, VoiceId] = ['jahnavi', 'siddhant'];
/** How the lines are said unless the agent asks otherwise (VoxCPM2 takes a description before the text). */
export const DEFAULT_STYLE = 'warm, friendly and upbeat, like a voice ad';
export const MAX_STYLE_CHARS = 120;

export const voiceOf = (id: unknown) => VOICES.find((v) => v.id === id);

/** The line's language for the aligner: Devanagari is Hindi, anything else English. */
export function lineLang(text: string): 'en' | 'hi' {
  return /[\u0900-\u097F]/.test(text) ? 'hi' : 'en';
}

export const MAX_LINES = 16;
export const MAX_LINE_CHARS = 220;
/** Pause between lines (seconds): default, and the range the agent may set. */
export const LINE_GAP = { default: 0.3, min: 0.1, max: 1.5 };
/** About how fast the voices speak (measured: 55 words in 16-19 s), for the agent's length estimate. */
export const WORDS_PER_SEC = 3;

export type VoiceModelState = 'absent' | 'installing' | 'installed' | 'error';
export interface VoiceModelStatus { state: VoiceModelState; note?: string }

export function voiceModelLine(s: VoiceModelStatus | null): string {
  if (!s) return 'Voice model: checking…';
  switch (s.state) {
    case 'installed': return 'Voice model: on (local, VoxCPM2 with Indian voices)';
    case 'installing': return `Voice model: installing${s.note ? `, ${s.note}` : ''}…`;
    case 'error': return `Voice model: the install failed: ${s.note ?? 'unknown error'}`;
    default: return 'Voice model: not installed (about 5 GB, once)';
  }
}

/** The script as lines: trimmed, empty lines dropped; an error when it cannot be voiced. */
export function scriptLines(script: unknown): string[] | { error: string } {
  const raw = typeof script === 'string' ? script.split(/\n+/) : Array.isArray(script) ? script : null;
  if (!raw) return { error: 'script must be a list of lines' };
  const lines = raw.map((l) => (typeof l === 'string' ? l.replace(/\s+/g, ' ').trim() : '')).filter(Boolean);
  if (!lines.length) return { error: 'the script has no lines' };
  if (lines.length > MAX_LINES) return { error: `at most ${MAX_LINES} lines (got ${lines.length}): a reel voiceover is 15-40 s` };
  const long = lines.find((l) => l.length > MAX_LINE_CHARS);
  if (long) return { error: `a line is over ${MAX_LINE_CHARS} characters: "${long.slice(0, 40)}…"; split it` };
  return lines;
}

const HINDI_RUPEES = 'रुपये';

/**
 * The line as the voice should say it: an amount in rupees is said "500 rupees" ("500 रुपये"), the way people say it
 * (a text-to-speech front end reads "₹500" as "rupee five hundred"); "1.5 lakh" stays as written. Captions keep the
 * script's own spelling.
 */
export function spokenText(line: string, lang: string): string {
  const rupees = lang === 'hi' ? HINDI_RUPEES : 'rupees';
  return line
    .replace(/(?:₹|\bRs\.?|\bINR)\s?(\d[\d,]*(?:\.\d+)?)(\s?(?:lakh|lakhs|crore|crores|k|लाख|करोड़)(?![\p{L}\p{M}\p{N}]))?(?:\s?(?:rupees|rupaye|रुपये|रुपए))?/giu,
      (_m, n: string, unit: string | undefined) => `${n.replace(/,/g, '')}${unit ? ` ${unit.trim()}` : ''} ${rupees}`)
    .replace(/\s+/g, ' ')
    .trim();
}

export interface Span { start: number; end: number }
export interface TimedWord { text: string; start: number; end: number }

const weight = (w: string) => Math.max(1, (w.match(/[\p{L}\p{N}]/gu) ?? []).length);

/**
 * Times (seconds) for each word of a script line from the spans of the words the voice said (`said`, in order). When
 * the voice said as many words as the script has, they pair one to one; otherwise (a number said as several words,
 * "₹500" as "500 rupees", two words run together) each script word gets its share of the speaking time by its letters.
 * `line` is the line's own span, used when no word span came back.
 */
export function scriptWordTimes(text: string, said: readonly Span[], line: Span): TimedWord[] {
  const words = text.split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const spans = said.filter((s) => s.end > s.start);
  if (spans.length === words.length) return words.map((w, k) => ({ text: w, start: spans[k]!.start, end: spans[k]!.end }));
  const segs = spans.length ? spans : [line];
  const total = segs.reduce((a, s) => a + (s.end - s.start), 0);
  // a point `at` seconds into the speaking time (pauses between said words skipped) as a time in the audio; a start on
  // the edge between two said words is the start of the next one, an end there is the end of the one before
  const timeAt = (at: number, isStart: boolean) => {
    let left = at;
    for (const s of segs) {
      const d = s.end - s.start;
      if (isStart ? left < d - 1e-9 : left <= d + 1e-9) return s.start + Math.max(0, left);
      left -= d;
    }
    return segs.at(-1)!.end;
  };
  const weights = words.map(weight);
  const sum = weights.reduce((a, b) => a + b, 0);
  let acc = 0;
  return words.map((w, k) => {
    const from = (acc / sum) * total;
    acc += weights[k]!;
    const to = (acc / sum) * total;
    const end = timeAt(to, false);
    return { text: w, start: Math.min(timeAt(from, true), end), end };
  });
}

/** Seconds to whole milliseconds, words never overlapping and each at least 1 ms long. */
export function toMs(words: readonly TimedWord[]): Array<{ text: string; start: number; end: number }> {
  const out: Array<{ text: string; start: number; end: number }> = [];
  for (const w of words) {
    const prev = out.at(-1);
    const start = Math.max(Math.round(w.start * 1000), prev?.end ?? 0);
    out.push({ text: w.text, start, end: Math.max(start + 1, Math.round(w.end * 1000)) });
  }
  return out;
}
