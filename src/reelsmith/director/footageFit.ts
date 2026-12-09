// Stage 1's "what this footage can do": the features that need a particular kind of shot (one clear person, an open view,
// a washed-out sky, a talking face, a big movement, night lights, the same friend across clips, GPS), each with the
// moments that carry it. The 2026-12-08 review of 43 director runs: the agent used 8 of 63 effects, never a person
// effect, a map only when the brief asked for one, and punch-caps for two thirds of all lines; it could not tell from
// the shot log which shots the riskier features would work on, so it kept to the safe ones. Measured, never guessed:
// a line is left out when no shot qualifies.
import type { ShotLogClip } from './shotLog';
import type { WindowFeatures } from '../assembler/scoring';
import type { ClipPerson } from '../../../shared/reelsmith/facePeople';

export interface FitInput {
  clips: readonly ShotLogClip[];
  /** the people of each clip, by its number (#n) */
  peopleByN?: ReadonlyMap<number, readonly ClipPerson[]>;
  /** clips with GPS (stage 1's places) */
  withGps?: number;
  /** distinct stops of the GPS (stage 1's places) */
  stops?: number;
}

export interface FitLine { fits: string; features: readonly string[]; refs: string[] }

// the result of stage 1 is near the external agent's 16k cap: three moments a line, short feature lists (the skill explains)
const MAX_REFS = 3;
const tag = (c: ShotLogClip, t: string) => ((c.tags?.scores as Record<string, number> | undefined)?.[t] ?? 0);
const at = (c: ShotLogClip, w: WindowFeatures, fps: number) => `#${c.n}@${Math.round((w.startFrame / fps) * 10) / 10}`;
const lit = (w: WindowFeatures) => w.exposure >= 0.35 && w.sharpness >= 0.3 && !w.text;

/** Each clip's best window that passes `ok`, ranked by `score`, as "#n@s" refs (one per clip). */
function pick(clips: readonly ShotLogClip[], fps: number, ok: (c: ShotLogClip, w: WindowFeatures) => boolean, score: (c: ShotLogClip, w: WindowFeatures) => number): string[] {
  const best: Array<{ ref: string; s: number }> = [];
  for (const c of clips) {
    let top: { ref: string; s: number } | undefined;
    for (const w of c.features?.windows ?? []) {
      if (!ok(c, w)) continue;
      const s = score(c, w);
      if (!top || s > top.s) top = { ref: at(c, w, fps), s };
    }
    if (top) best.push(top);
  }
  return best.sort((a, b) => b.s - a.s).slice(0, MAX_REFS).map((b) => b.ref);
}

/** Who is alone and big in a clip at a moment (source seconds), from the face grouping. */
function alone(list: readonly ClipPerson[] | undefined, sec: number): ClipPerson | undefined {
  const there = (list ?? []).filter((p) => p.spans.some(([a, b]) => sec >= a - 0.5 && sec <= b + 0.5));
  return there.length === 1 && there[0]!.size >= 0.12 ? there[0] : undefined;
}

/** A bright, flat, near-grey top of frame is the phone's washed-out sky: a near-grey mean that is light. */
function washedSky(w: WindowFeatures): boolean {
  const g = w.color?.grey;
  if (!g || !w.color) return false;
  const gl = 0.2126 * g.r + 0.7152 * g.g + 0.0722 * g.b;
  return gl >= 0.72 && w.color.luma >= 0.5;
}

export function footageFit(input: FitInput, fps: number): FitLine[] {
  const { clips } = input;
  const videos = clips.filter((c) => c.kind === 'video');
  const out: FitLine[] = [];
  const add = (fits: string, features: readonly string[], refs: string[]) => { if (refs.length) out.push({ fits, features, refs }); };
  const sec = (w: WindowFeatures) => w.startFrame / fps;

  // one person, big and steady: the person effects, in-picture text, freeze-intro
  add('one person big in frame, steady', ['freeze-intro', 'subject-pop', 'behind-you', 'follow-tag', 'lens-blur', 'textBehind'],
    pick(clips, fps, (c, w) => lit(w) && w.motion < 0.45 && (input.peopleByN ? !!alone(input.peopleByN.get(c.n), sec(w)) : (w.face ?? 0) >= 0.03),
      (c, w) => w.sharpness + (input.peopleByN ? alone(input.peopleByN.get(c.n), sec(w))!.size : (w.face ?? 0) * 4) - w.motion * 0.5));
  // an open view with nobody in front: titles in the picture, parallax
  add('open view, nobody in front', ['landscape-title', 'photo-parallax', 'cinematic-title'],
    pick(clips, fps, (c, w) => lit(w) && (tag(c, 'scenery') + tag(c, 'water') + tag(c, 'sunrise')) >= 0.3 && (w.face ?? 0) < 0.005 && !(input.peopleByN?.get(c.n)?.some((p) => p.size >= 0.12)),
      (c, w) => tag(c, 'scenery') + tag(c, 'water') + tag(c, 'sunrise') + w.sharpness * 0.5));
  // the phone's white sky: the fix nobody reached for
  add('washed-out white sky', ['sky-recover'],
    pick(clips, fps, (c, w) => (tag(c, 'scenery') + tag(c, 'water') + tag(c, 'city') + tag(c, 'sunrise')) >= 0.2 && tag(c, 'night') < 0.2 && washedSky(w), (c, w) => (w.color?.luma ?? 0) + tag(c, 'scenery')));
  // a face talking for two seconds or more
  add('someone talking to the camera', ['talk-zoom', 'pop-words', 'naturalSound'],
    pick(videos, fps, (_c, w) => w.speech && lit(w) && (w.face ?? 0) >= 0.01 && (w.endFrame - w.startFrame) / fps >= 1.5, (_c, w) => (w.face ?? 0) * 10 + (w.level ?? -40) / 40));
  // the biggest movements: a jump, a run, a dive
  add('a big movement', ['velocity', 'speed-ramp', 'rewind', 'echo-trails'],
    pick(videos, fps, (c, w) => lit(w) && w.motion >= 0.55 && (tag(c, 'action') + tag(c, 'dancing') + tag(c, 'falling') + tag(c, 'celebrating') + tag(c, 'workout')) >= 0.15, (_c, w) => w.motion + w.sharpness * 0.3));
  // night lights that read
  add('night lights', ['neon', 'edge-glow', 'glitch'],
    // a dark picture: a hazy sunrise also scores 'night' (the Ghoradeshwar dawn views were offered neon and glitch)
    pick(videos, fps, (c, w) => tag(c, 'night') >= 0.25 && tag(c, 'night') > tag(c, 'sunrise') && (w.color?.luma ?? 0) < 0.3 && w.exposure >= 0.2 && w.sharpness >= 0.25, (c, w) => tag(c, 'night') + w.exposure));
  // the same person across clips
  if (input.peopleByN) {
    const where = new Map<string, number[]>();
    for (const [n, list] of input.peopleByN) for (const p of list) if (p.size >= 0.12) where.set(p.id, [...(where.get(p.id) ?? []), n]);
    const regulars = [...where].filter(([, ns]) => ns.length >= 3).sort((a, b) => b[1].length - a[1].length).slice(0, 3);
    for (const [id, ns] of regulars) add(`${id} big in ${ns.length} clips`, ['match-cut', 'freeze-intro'], ns.sort((a, b) => a - b).slice(0, 5).map((n) => `#${n}`));
  }
  // GPS for the maps
  if ((input.withGps ?? 0) >= 2) add(`GPS in ${input.withGps} clips${input.stops && input.stops > 1 ? `, ${input.stops} stops` : ''}`, input.stops && input.stops > 1 ? ['map-intro', 'trip-route', 'trek-route'] : ['map-intro'], ['see places']);
  return out;
}

/** Stage 1's lines: "one person big in frame, steady → freeze-intro, subject-pop, …: #12@3 #14@4". */
export function footageFitText(lines: readonly FitLine[]): string[] {
  return lines.map((l) => `${l.fits} → ${l.features.join(', ')}: ${l.refs.join(' ')}`);
}
