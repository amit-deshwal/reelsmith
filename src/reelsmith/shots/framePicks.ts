// Which frames of a built shot plan the agent is shown. The first version listed words and layers first and cut at 40,
// so in all six logged runs with words the last picture and most of the closing burst were never looked at.
export interface FramePick { frame: number; label: string }
export interface PickInput {
  fps: number;
  totalFrames: number;
  /** seconds; black shots marked */
  shots: ReadonlyArray<{ shot: number; from: number; to: number; black?: boolean }>;
  burst: readonly number[];
  joins: ReadonlyArray<{ shot: number; type: string }>;
  /** words and layers, seconds */
  over: ReadonlyArray<{ what: string; from: number; to: number }>;
  max?: number;
}

/** Joins that move before the cut. */
const EARLY = new Set(['pop-in', 'pieces', 'torn', 'brush', 'into', 'match-zoom']);
/** Joins where two things have to meet: seen before the plain shots. */
const MEETS = new Set([...EARLY, 'out-of']);

/** The opening, the last picture, the burst and the joins that must meet; then every shot; then words and layers; then the rest of the joins. */
export function framePicks(o: PickInput): FramePick[] {
  const max = o.max ?? 40, near = Math.round(0.2 * o.fps), out: FramePick[] = [];
  const f = (sec: number) => Math.min(o.totalFrames - 1, Math.max(0, Math.round(sec * o.fps)));
  const shotAt = (frame: number) => o.shots.findLast((s) => f(s.from) <= frame)?.shot;
  const add = (frame: number, label: string, close = near) => {
    const at = Math.min(o.totalFrames - 1, Math.max(0, frame)), same = out.find((p) => Math.abs(p.frame - at) < close && shotAt(p.frame) === shotAt(at));
    if (same) { if (!same.label.split(', ').includes(label)) same.label += `, ${label}`; } else if (out.length < max) out.push({ frame: at, label });
  };
  const over = o.over.map((x) => ({ frame: f(x.from + (x.to - x.from) * 0.8), label: x.what }));
  const typeOf = (shot: number) => o.joins.find((j) => j.shot === shot)?.type;
  /** a shot is seen once its words are on it, when it has any; clear of its join */
  const look = (s: PickInput['shots'][number]) => {
    const words = over.find((w) => shotAt(w.frame) === s.shot && w.frame >= f(s.from + (s.to - s.from) * 0.3));
    add(words?.frame ?? f(s.from + (s.to - s.from) * 0.55), `shot ${s.shot}`);
    if (words) add(words.frame, words.label);
  };
  const shown = o.shots.filter((s) => !s.black), last = shown.at(-1);
  if (o.totalFrames > 0) add(0, 'first frame');
  if (last) look(last);
  for (const s of shown) if (o.burst.includes(s.shot)) look(s);
  const join = (s: PickInput['shots'][number], half: 0 | 1) => {
    const type = typeOf(s.shot);
    if (!type || type === 'cut') return;
    add(EARLY.has(type) ? f(s.from) + (half ? 1 : -2) : half ? f(s.from + (s.to - s.from) * 0.3) : f(s.from) + 3, `shot ${s.shot} ${type}`, 2);
  };
  for (const s of shown) if (MEETS.has(typeOf(s.shot) ?? '')) join(s, 1);
  for (const s of shown) look(s);
  for (const w of over) add(w.frame, w.label);
  for (const half of [0, 1] as const) for (const s of shown) join(s, half);
  return out.sort((a, b) => a.frame - b.frame);
}
