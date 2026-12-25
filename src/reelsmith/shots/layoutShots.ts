// RS-1320: when each shot plays and what has to be found in it, before anything is drawn. The object tracks these ask for
// are made on the server (seconds each), then compileShots.ts draws the reel from both.
import type { ObjectBox, ObjectTrack } from '../../../shared/reelsmith/objectTrack';
import { BLACK, LONG_ACCENTS, type ClipLayer, type JoinType, type RampType, type Shot, type ShotPlan, type WordLayer } from '../../../shared/reelsmith/shotPlan';
import type { AssemblyClip } from '../assembler/types';
import { litPieces, litStart, meanLight } from '../assembler/litStretch';

/** Accents that draw a dark picture as black, and the mean light under which they do. */
const NEEDS_LIGHT: ReadonlySet<string> = new Set(['outline', 'ink']);
const DIM = 0.25;

/** Default beats of each join's moving side. A match zoom is about 0.8 s over both its sides at 120 bpm (RS-1324). */
export const JOIN_BEATS: Record<JoinType, number> = { cut: 0, 'match-zoom': 0.85, 'pop-in': 1, 'out-of': 1.5, into: 1.5, card: 3, whip: 0.3 };

/** A stretch of a shot at one speed: `at` frames after the shot's start the source is at `src` and moves `rate` a frame. */
export interface SpeedPart { at: number; src: number; rate: number }
/** A clip playing from a reel frame: a shot, or a layer over the shots. */
export interface Playing { clip: AssemblyClip; start: number; end: number; parts: SpeedPart[] }
export interface LaidShot extends Playing {
  shot: Shot;
  index: number;
  /** the reel beat it starts on */
  beat: number;
  /** a title pause: no picture */
  black: boolean;
  /** frames of this shot shown before its start (under or over the one before) and after its end */
  lead: number;
  tail: number;
  /** source frame shown at `start` */
  inFrame: number;
  /** moving frames of the join in */
  joinFrames: number;
}
export interface LaidLayer extends Playing { layer: ClipLayer; index: number }
export interface LaidWords { words: WordLayer; index: number; start: number; end: number; /** reel frames its parts land on */ hits: number[]; pieces: string[] }
export interface TrackNeed { key: string; src: string; phrase: string; box?: ObjectBox; fromSec: number; toSec: number; atSec: number }
export type Tracks = Map<string, ObjectTrack>;
export interface Laid { shots: LaidShot[]; layers: LaidLayer[]; words: LaidWords[]; needs: TrackNeed[]; total: number; warnings: string[]; frame: (beat: number) => number }

const partAt = (p: Playing, frame: number): SpeedPart => { let at = p.parts[0]!; for (const x of p.parts) if (x.at <= frame - p.start) at = x; return at; };
/** Source frame shown at a reel frame, before and after the shot's own span too. */
export const sourceFrame = (p: Playing, frame: number) => { const part = partAt(p, frame); return Math.max(0, part.src + (frame - p.start - part.at) * part.rate); };
export const sourceSec = (p: Playing, frame: number, fps: number) => sourceFrame(p, frame) / fps;

const phraseKey = (phrase: string, box?: ObjectBox) => `${phrase.trim().toLowerCase()}${box ? `@${box.map((v) => v.toFixed(2)).join(',')}` : ''}`;
/** One thing of one shot (or layer) is followed once, however many joins, words and accents ask for it. */
export const needKey = (index: number | string, phrase: string, box?: ObjectBox) => `${index}:${phraseKey(phrase, box)}`;

/** [share of the shot, speed] stretches of a ramp; stutter is laid out on its own. */
const RAMP_PARTS: Record<Exclude<RampType, 'stutter'>, Array<[number, number]>> = {
  in: [[0.18, 4], [0.14, 2.4], [0.12, 1.5], [0.56, 0.9]],
  out: [[0.56, 0.9], [0.12, 1.5], [0.14, 2.4], [0.18, 4]],
  slow: [[0.14, 3.2], [0.1, 1.6], [0.52, 0.5], [0.1, 1.6], [0.14, 3.2]],
};

/** RS-1328: the last picture settles in slow motion: racing out of it swung the camera off the people it ends on. */
const LAND: Array<[number, number]> = [[0.14, 3.2], [0.1, 1.6], [0.76, 0.5]];

/** The shot's stretches with the source counted from 0. `last`: the reel's last picture. */
export function speedParts(ramp: RampType | undefined, speed: number, len: number, halfBeat: number, last = false): SpeedPart[] {
  if (!ramp) return [{ at: 0, src: 0, rate: speed }];
  if (ramp === 'stutter') {
    const step = Math.max(3, Math.min(Math.round(halfBeat), Math.floor(len / 4)));
    return [0, 1, 2].map((k) => ({ at: k * step, src: 0, rate: speed }));
  }
  const out: SpeedPart[] = [];
  let at = 0, src = 0, share = 0;
  for (const [s, r] of last && ramp === 'slow' ? LAND : RAMP_PARTS[ramp]) {
    const rate = Math.round(Math.min(4, r * speed) * 1000) / 1000;
    out.push({ at, src: Math.round(src), rate });
    share += s;
    const next = Math.max(at + 1, Math.round(share * len));
    src = Math.round(src) + (next - at) * rate;
    at = next;
  }
  return out.filter((p, i) => i === 0 || p.at < len);
}

/** What a shot with no picture is, for everything that asks a shot for its clip. */
const blackClip = (): AssemblyClip => ({ assetId: BLACK, name: 'Black', src: '', kind: 'image', durationInFrames: 1, score: 0 });

export function layoutShots(plan: ShotPlan, clips: readonly AssemblyClip[], clock: (beat: number) => number, fps: number): Laid {
  const warnings: string[] = [];
  const frame = (b: number) => Math.round(clock(b) * fps);
  const find = (ref: string) => {
    const [id, at] = ref.split('@') as [string, string | undefined];
    const clip = clips.find((c) => c.assetId === id) ?? clips.find((c) => c.baseAssetId === id);
    const sec = at === undefined ? NaN : Number(at);
    return { id, clip, inFrame: !clip || clip.kind === 'image' ? 0 : Math.max(0, Math.round((Number.isFinite(sec) ? sec : (clip.bestStartFrame ?? 0) / fps) * fps)) };
  };
  const shots: LaidShot[] = [];
  let beat = 0;
  const lastPicture = plan.shots.findLastIndex((s) => s.clip !== BLACK);
  plan.shots.forEach((shot, index) => {
    const b0 = beat, black = shot.clip === BLACK;
    beat += shot.beats;
    const { id, clip: found, inFrame } = black ? { id: BLACK, clip: blackClip(), inFrame: 0 } : find(shot.clip);
    // the time stays: words and layers are placed on the reel's beats
    if (!found) warnings.push(`shots[${index}]: there is no clip ${id}; its beats are black.`);
    const clip = found ?? blackClip();
    const start = frame(b0), end = Math.max(start + 1, frame(beat));
    const type = shot.join?.type ?? 'cut';
    const jb = shot.join?.beats ?? JOIN_BEATS[type];
    const prev = shots.at(-1);
    const own = end - start, before = prev ? prev.end - prev.start : 0;
    // a join never takes more than the shot it moves in; a card is a layer, and stays as long as it is asked to
    const room = type === 'pop-in' || type === 'into' ? before * 0.75 : type === 'match-zoom' ? Math.min(own * 0.75, before * 0.75) : type === 'whip' ? Math.min(own, before) * 0.4 : type === 'card' ? Infinity : own * 0.75;
    const joinFrames = type === 'cut' || !prev ? 0 : Math.max(4, Math.min(Math.round(clock(b0 + jb) * fps) - start, Math.floor(room)));
    if (prev && (type === 'out-of' || type === 'card' || type === 'whip')) prev.tail = joinFrames;
    const still = clip.kind === 'image';
    const parts = still ? [{ at: 0, src: 0, rate: 0 }] : speedParts(shot.ramp, shot.speed ?? 1, end - start, (clock(b0 + 0.5) - clock(b0)) * fps, index === lastPicture);
    shots.push({ shot, index, beat: b0, black: black || !found, clip, start, end, parts, lead: type === 'pop-in' || type === 'into' || type === 'whip' ? joinFrames : 0, tail: 0, inFrame, joinFrames });
  });
  const total = frame(beat);
  // a card past the end of the reel is cut there
  shots.forEach((s, i) => { if (s.shot.join?.type === 'card') { s.joinFrames = Math.min(s.joinFrames, total - s.start); if (i) shots[i - 1]!.tail = s.joinFrames; } });

  /** Moves a clip's start so everything it shows is in the source; its parts then count from the source's own start. */
  const place = (p: Playing, inFrame: number, lead: number, tail: number, at: string): number => {
    if (p.clip.kind === 'image') return 0;
    const len = p.end - p.start, speed = 'shot' in p ? (p as LaidShot).shot.speed ?? 1 : 1;
    // before its start and after its end a ramped shot plays at its plain speed: a card should not race
    if (p.parts.length > 1) {
      const z = p.parts.at(-1)!;
      if (tail) p.parts.push({ at: len, src: z.src + (len - z.at) * z.rate, rate: speed });
      if (lead) p.parts.unshift({ at: -lead, src: -lead * speed, rate: speed });
    }
    const last = p.parts.at(-1)!;
    const need = Math.max(...p.parts.map((x, i) => x.src + ((p.parts[i + 1]?.at ?? Math.max(len, x.at)) - x.at) * x.rate)) + tail * last.rate;
    const lo = Math.ceil(lead * p.parts[0]!.rate), hi = Math.floor(p.clip.durationInFrames - need - 1);
    const to = hi < lo ? Math.max(0, hi) : Math.min(hi, Math.max(lo, inFrame));
    if (hi < lo) warnings.push(`${at}: "${p.clip.name}" is too short for this shot and its joins; it holds its last frame.`);
    else if (Math.abs(to - inFrame) > fps * 0.25) warnings.push(`${at}: "${p.clip.name}" starts at ${(to / fps).toFixed(1)} s, not ${(inFrame / fps).toFixed(1)} s, so its joins have footage.`);
    p.parts = p.parts.map((x) => ({ ...x, src: x.src + to }));
    return to;
  };
  const span = (p: Playing): [number, number] => [sourceFrame(p, p.start), Math.max(...Array.from({ length: p.end - p.start }, (_, k) => sourceFrame(p, p.start + k)))];
  // where the halves of a shot in two pieces start, so no other shot of the clip plays them again
  const pieces = new Map<LaidShot, [number, number]>();
  for (const s of shots) {
    if (s.clip.kind === 'image') continue;
    // RS-1327: out of the strobe's black, unless a join hangs on a thing at this very second
    const held = s.shot.join?.to || shots[s.index + 1]?.shot.join?.from || s.shot.text?.behind || s.shot.accents?.some((a) => a.on ?? a.around) || plan.words?.some((w) => w.beat < s.beat + s.shot.beats && w.beat + w.beats > s.beat && behindIn(w, s.index));
    if (!held) {
      const len = s.end - s.start, taken = shots.filter((x) => x !== s && x.clip === s.clip).flatMap((x) => (pieces.get(x) ?? [x.inFrame]).map((from, _k, all) => [from, from + Math.ceil((x.end - x.start) / all.length)] as const));
      const lit = litStart(s.clip, { fps, start: s.inFrame, frames: len, taken }), was = (s.inFrame / fps).toFixed(1);
      const two = s.parts.length === 1 && s.parts[0]!.rate === 1 && !s.lead && !s.tail ? litPieces(s.clip, { fps, start: lit, frames: len, taken }) : null;
      if (two) {
        warnings.push(`shots[${s.index}]: "${s.clip.name}" flashes black at ${was} s and has no lit stretch this long, so it plays ${two.map((x) => (x / fps).toFixed(1)).join(' s and ')} s, half each.`);
        s.inFrame = two[0];
        pieces.set(s, two);
        s.parts = [{ at: 0, src: 0, rate: 1 }, { at: Math.ceil(len / 2), src: two[1] - two[0], rate: 1 }];
      } else if (Math.abs(lit - s.inFrame) > 2) { warnings.push(`shots[${s.index}]: "${s.clip.name}" was dark at ${was} s, so it starts at ${(lit / fps).toFixed(1)} s, where it is lit.`); s.inFrame = lit; }
    }
    s.inFrame = place(s, s.inFrame, s.lead, s.tail, `shots[${s.index}]`);
    // RS-1329: edges and ink of a dark picture are a black frame
    const light = meanLight(s.clip.sourceAnalysis?.lightCurve, s.inFrame / fps, (s.inFrame + s.end - s.start) / fps);
    if (light !== undefined && light < DIM && s.shot.accents?.some((x) => NEEDS_LIGHT.has(x.type) && !x.on && !x.around)) {
      s.shot = { ...s.shot, accents: s.shot.accents.map((x) => (NEEDS_LIGHT.has(x.type) && !x.on && !x.around ? { ...x, type: 'negative' as const } : x)) };
      warnings.push(`shots[${s.index}]: outline and ink turn a dark shot black, so it flashes to its negative instead.`);
    }
  }
  const layers: LaidLayer[] = [];
  (plan.layers ?? []).forEach((layer, index) => {
    const { id, clip, inFrame } = find(layer.clip);
    const start = frame(layer.beat), end = Math.min(total, frame(layer.beat + layer.beats));
    if (!clip || end - start < 2) { warnings.push(`layers[${index}]: ${clip ? 'it starts after the reel ends' : `there is no clip ${id}`}; it was left out.`); return; }
    const l: LaidLayer = { layer, index, clip, start, end, parts: [{ at: 0, src: 0, rate: clip.kind === 'image' ? 0 : layer.speed ?? 1 }] };
    place(l, inFrame, 0, 0, `layers[${index}]`);
    layers.push(l);
  });
  const words: LaidWords[] = [];
  (plan.words ?? []).forEach((w, index) => {
    const start = frame(w.beat), end = Math.min(total, frame(w.beat + w.beats));
    if (end - start < 3) { warnings.push(`words[${index}]: they start after the reel ends; left out.`); return; }
    const pieces = w.text.split('|').filter((x) => x.trim());
    const step = Math.min(1, w.beats / (pieces.length + 1));
    const hits = pieces.map((_, k) => Math.min(end - 2, frame(w.beat + (w.hits?.[k] ?? k * step))));
    words.push({ words: w, index, start, end, hits, pieces });
  });

  // RS-1327: the same seconds twice read as a mistake
  shots.forEach((a, i) => {
    if (a.clip.kind === 'image') return;
    const [a0, a1] = span(a);
    for (const b of shots.slice(i + 1)) {
      if (b.clip.src !== a.clip.src) continue;
      const [b0, b1] = span(b), both = Math.min(a1, b1) - Math.max(a0, b0);
      if (both > 0.3 * Math.min(a1 - a0, b1 - b0)) warnings.push(`shots[${b.index}] shows the same moment of "${b.clip.name}" as shots[${a.index}]; use another second or another clip.`);
    }
  });

  const needs = new Map<string, TrackNeed>();
  const need = (key: number | string, p: Playing, phrase: string, from: number, to: number, at: number, box?: ObjectBox) => {
    if (p.clip.assetId === BLACK || to <= from) return;
    const secs = Array.from({ length: to - from + 1 }, (_, k) => sourceSec(p, from + k, fps));
    const n: TrackNeed = { key: needKey(key, phrase, box), src: p.clip.src, phrase, ...(box ? { box } : {}), fromSec: Math.min(...secs), toSec: Math.max(...secs), atSec: sourceSec(p, at, fps) };
    const old = needs.get(n.key);
    if (old) { old.fromSec = Math.min(old.fromSec, n.fromSec); old.toSec = Math.max(old.toSec, n.toSec); } else needs.set(n.key, n);
  };
  shots.forEach((s, i) => {
    const j = s.shot.join, prev = shots[i - 1];
    if (j && prev) {
      const n = s.joinFrames;
      if (j.type === 'match-zoom') { need(prev.index, prev, j.from!, s.start - n, s.start, s.start - 1, j.fromBox); need(s.index, s, j.to!, s.start, s.start + n, s.start, j.toBox); }
      if (j.type === 'pop-in') need(s.index, s, j.to!, s.start - n, s.start, s.start, j.toBox);
      if (j.type === 'out-of') need(s.index, s, j.to!, s.start, s.start + n, s.start, j.toBox);
      if (j.type === 'into') need(prev.index, prev, j.from!, s.start - n, s.start, s.start - 1, j.fromBox);
    }
    if (s.shot.text?.behind) need(s.index, s, s.shot.text.behind, s.start, s.end, s.start);
    for (const a of s.shot.accents ?? []) {
      const thing = a.on ?? a.around;
      if (!thing) continue;
      const from = Math.min(s.end - 1, Math.max(s.start, frame(s.beat + a.beat))), to = Math.min(s.end, frame(s.beat + a.beat + (a.beats ?? LONG_ACCENTS[a.type] ?? 1)) + 1);
      need(s.index, s, thing, from, Math.max(from + 1, to), from);
    }
  });
  for (const w of words) for (const s of shots) {
    const thing = behindIn(w.words, s.index), from = Math.max(w.start, s.start), to = Math.min(w.end, s.end);
    if (thing && to > from) need(s.index, s, thing, from, to, from);
  }
  for (const l of layers) if (l.layer.thing) need(`L${l.index}`, l, l.layer.thing, l.start, l.end, l.start, l.layer.box);
  return { shots, layers, words, needs: [...needs.values()], total, warnings, frame };
}

/** What the words go behind in this shot. */
export const behindIn = (w: WordLayer, shot: number): string | undefined => (typeof w.behind === 'string' ? w.behind : w.behind?.find((b) => b.shot === shot)?.thing);
