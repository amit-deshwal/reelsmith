// RS-1282: who is in each shot. The math shared by the face reader (server/reelsmith/facePeople.ts) and the director:
// the aligned face crop ArcFace reads (a similarity transform of Vision's five points onto ArcFace's template), the
// grouping of face prints into people, and the plain summary the shot log and the review read.

/** ArcFace's five-point template for its 112x112 input: eyes, nose tip, mouth corners. */
export const ARCFACE_TEMPLATE: ReadonlyArray<readonly [number, number]> = [
  [38.2946, 51.6963], [73.5318, 51.5014], [56.0252, 71.7366], [41.5493, 92.3655], [70.7299, 92.2041],
];
export const CROP = 112;

/** A 2D similarity (scale, rotation, shift) that maps `src` onto `dst` in the least-squares sense (Umeyama). */
export function similarity(src: ReadonlyArray<readonly [number, number]>, dst: ReadonlyArray<readonly [number, number]>): [number, number, number, number, number, number] {
  const n = Math.min(src.length, dst.length);
  let sx = 0, sy = 0, dx = 0, dy = 0;
  for (let i = 0; i < n; i++) { sx += src[i]![0]; sy += src[i]![1]; dx += dst[i]![0]; dy += dst[i]![1]; }
  sx /= n; sy /= n; dx /= n; dy /= n;
  let a = 0, b = 0, v = 0;
  for (let i = 0; i < n; i++) {
    const px = src[i]![0] - sx, py = src[i]![1] - sy, qx = dst[i]![0] - dx, qy = dst[i]![1] - dy;
    a += px * qx + py * qy; b += px * qy - py * qx; v += px * px + py * py;
  }
  const c = v > 0 ? a / v : 1, s = v > 0 ? b / v : 0;
  // x' = c x - s y + tx; y' = s x + c y + ty
  return [c, -s, dx - (c * sx - s * sy), s, c, dy - (s * sx + c * sy)];
}

/** The 112x112 RGB face crop ArcFace reads ((v - 127.5) / 128, NHWC), from a BGRA frame and the face's five points. */
export function alignedCrop(bgra: Uint8Array, width: number, height: number, pts: ReadonlyArray<readonly [number, number]>, out = new Float32Array(CROP * CROP * 3)): Float32Array {
  // the inverse map: crop pixel → frame pixel
  const [a, b, tx, c, d, ty] = similarity(ARCFACE_TEMPLATE, pts);
  for (let y = 0; y < CROP; y++) {
    for (let x = 0; x < CROP; x++) {
      const fx = a * x + b * y + tx, fy = c * x + d * y + ty;
      const x0 = Math.floor(fx), y0 = Math.floor(fy), ax = fx - x0, ay = fy - y0;
      const o = (y * CROP + x) * 3;
      for (let ch = 0; ch < 3; ch++) {
        // BGRA → RGB
        const k = 2 - ch;
        const at = (xx: number, yy: number) => {
          const cx = Math.min(width - 1, Math.max(0, xx)), cy = Math.min(height - 1, Math.max(0, yy));
          return bgra[(cy * width + cx) * 4 + k]!;
        };
        const v = (at(x0, y0) * (1 - ax) + at(x0 + 1, y0) * ax) * (1 - ay) + (at(x0, y0 + 1) * (1 - ax) + at(x0 + 1, y0 + 1) * ax) * ay;
        out[o + ch] = (v - 127.5) / 128;
      }
    }
  }
  return out;
}

export function normalize(v: ArrayLike<number>): number[] {
  let s = 0;
  for (let i = 0; i < v.length; i++) s += v[i]! * v[i]!;
  const k = s > 0 ? 1 / Math.sqrt(s) : 0;
  return Array.from(v, (x) => x * k);
}

export const cosine = (a: ArrayLike<number>, b: ArrayLike<number>) => {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i]! * b[i]!;
  return s;
};

/** One face Vision found in one sampled frame of a clip, with its print (unit length). */
export interface FaceSeen {
  /** seconds into the clip */
  t: number;
  /** box, 0..1 of the frame (top-left origin) */
  box: [number, number, number, number];
  /** Vision's capture quality 0..1 (-1 unknown) */
  q: number;
  /** head turn and tilt (radians, Vision) */
  yaw?: number;
  pitch?: number;
  emb: number[];
  /** the print's length before normalising (ArcFace: short for crops it cannot read) */
  norm?: number;
}

export interface ClipFaces { clip: string; seconds: number; step: number; faces: FaceSeen[] }

/**
 * Groups face prints into people: average-linkage agglomerative clustering on cosine similarity, merging while the
 * two closest groups average at least `join`. Returns a group number per print. Faces of one frame are never one
 * person (`frameOf`): two faces side by side are two people however alike they read.
 */
export function clusterPrints(prints: ReadonlyArray<ArrayLike<number>>, join: number, frameOf?: ReadonlyArray<string>): number[] {
  const n = prints.length;
  const sim: Float32Array[] = Array.from({ length: n }, () => new Float32Array(n));
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) { const s = cosine(prints[i]!, prints[j]!); sim[i]![j] = s; sim[j]![i] = s; }
  let groups: number[][] = Array.from({ length: n }, (_, i) => [i]);
  const frames = (g: number[]) => new Set(frameOf ? g.map((i) => frameOf[i]!) : []);
  const link = (g: number[], h: number[]) => {
    if (frameOf) { const f = frames(g); if (h.some((i) => f.has(frameOf[i]!))) return -Infinity; }
    let s = 0;
    for (const i of g) for (const j of h) s += sim[i]![j]!;
    return s / (g.length * h.length);
  };
  // n is a few hundred at most (one print per face per sampled second, capped by the caller): O(n^3) is fine
  for (;;) {
    let best = -Infinity, bi = -1, bj = -1;
    for (let i = 0; i < groups.length; i++) for (let j = i + 1; j < groups.length; j++) {
      const s = link(groups[i]!, groups[j]!);
      if (s > best) { best = s; bi = i; bj = j; }
    }
    if (bi < 0 || best < join) break;
    groups[bi] = [...groups[bi]!, ...groups[bj]!];
    groups = groups.filter((_, k) => k !== bj);
  }
  const out = new Array<number>(n).fill(-1);
  groups.forEach((g, k) => g.forEach((i) => { out[i] = k; }));
  return out;
}

/** A person found across the clips. */
export interface Person {
  /** P1, P2, ... by screen time; or the name the user gave */
  id: string;
  name?: string;
  /** clips they are in, and in how many sampled frames in all */
  clips: number;
  seen: number;
  centroid: number[];
  /** the clearest sighting, for the thumbnail */
  best: { clip: string; t: number; box: [number, number, number, number] };
}

/** One person in one clip. */
export interface ClipPerson {
  id: string;
  /** share of the clip's sampled frames they are in */
  share: number;
  /** their largest face, as a share of the frame's height (0.3 = a face a third of the frame tall) */
  size: number;
  /** seconds they show, merged spans */
  spans: Array<[number, number]>;
}

export interface PeopleResult { people: Person[]; byClip: Record<string, ClipPerson[]> }

/** Same person: average print similarity at least this (ArcFace-R34 on Vision-aligned crops; measured on the Goa clips). */
export const SAME_PERSON = 0.42;
/** A named person is matched to a group whose centroid is at least this close. */
export const NAME_MATCH = 0.5;
/** Faces smaller than this share of the frame height are too small to tell apart (counted as nobody). */
export const MIN_FACE = 0.045;
/** Vision's capture quality a face needs to start or shape a person: below it (dark, blurred, turned away) ArcFace's
 *  prints of different people read alike and pile into one false person. Measured on the Goa clips: the false groups
 *  sat at 0.07-0.20, clear faces at 0.25-0.55. */
export const MIN_QUALITY = 0.22;
/** ArcFace's print length before normalising: this export gives unreadable crops (the back of a head, a dark club
 *  face, half a face at the frame's edge) long prints, 6-17, and clear faces 3-5.3 (Goa clips). Longer is not read. */
export const MAX_NORM = 6;
/** A group needs this many sightings in all to be a person (one passer-by's glance is not). */
const MIN_SEEN = 3;

/** Faces big, sharp and frontal enough for their print to say who it is. */
export function readableFaces(clips: readonly ClipFaces[]): Array<FaceSeen & { clip: string }> {
  const faces: Array<FaceSeen & { clip: string }> = [];
  for (const c of clips) for (const f of c.faces) {
    if (f.box[3] < MIN_FACE || !f.emb.length || (f.norm !== undefined && f.norm > MAX_NORM) || (f.q >= 0 && f.q < MIN_QUALITY)) continue;
    faces.push({ ...f, clip: c.clip });
  }
  return faces;
}

/** The readable faces grouped into people (most seen first); groups seen fewer than MIN_SEEN times are dropped. */
export function groupFaces(clips: readonly ClipFaces[], join = SAME_PERSON): Array<{ fs: Array<FaceSeen & { clip: string }>; centroid: number[] }> {
  // faces too dark, blurred or turned away are left out: weak prints of different people read alike, and letting them
  // join the closest person (tried at 0.5) pulled club faces and the back of a head into one
  const faces = readableFaces(clips);
  const group = clusterPrints(faces.map((f) => f.emb), join, faces.map((f) => `${f.clip}@${f.t}`));
  const byGroup = new Map<number, typeof faces>();
  faces.forEach((f, i) => { const g = group[i]!; byGroup.set(g, [...(byGroup.get(g) ?? []), f]); });
  const centroidOf = (fs: readonly FaceSeen[]) => normalize(fs[0]!.emb.map((_, d) => fs.reduce((s, f) => s + f.emb[d]!, 0)));
  return [...byGroup.values()].filter((fs) => fs.length >= MIN_SEEN).sort((a, b) => b.length - a.length).map((fs) => ({ fs, centroid: centroidOf(fs) }));
}

/**
 * The people across clips: readable faces are grouped, groups seen too little are dropped (passers-by), and the rest
 * numbered by how much they are seen. `named` are people the user named before (any project): a group whose centroid
 * is close to one takes its name.
 */
export function findPeople(clips: readonly ClipFaces[], named: ReadonlyArray<{ name: string; centroid: number[] }> = [], join = SAME_PERSON): PeopleResult {
  const kept = groupFaces(clips, join);
  const used = new Set<string>();
  const people: Person[] = kept.map(({ fs, centroid }, k) => {
    const best = [...fs].sort((a, b) => (b.q * b.box[3]) - (a.q * a.box[3]))[0]!;
    const match = named
      .map((p) => ({ p, s: cosine(p.centroid, centroid) }))
      .filter((m) => m.s >= NAME_MATCH && !used.has(m.p.name))
      .sort((a, b) => b.s - a.s)[0];
    if (match) used.add(match.p.name);
    return {
      id: `P${k + 1}`, ...(match ? { name: match.p.name } : {}),
      clips: new Set(fs.map((f) => f.clip)).size, seen: fs.length, centroid,
      best: { clip: best.clip, t: best.t, box: best.box },
    };
  });
  const byClip: Record<string, ClipPerson[]> = {};
  for (const c of clips) {
    const samples = Math.max(1, new Set(c.faces.map((f) => f.t)).size, Math.round(c.seconds / c.step));
    const list: ClipPerson[] = [];
    kept.forEach(({ fs }, k) => {
      const mine = fs.filter((f) => f.clip === c.clip);
      if (!mine.length) return;
      const times = [...new Set(mine.map((f) => f.t))].sort((a, b) => a - b);
      const spans: Array<[number, number]> = [];
      for (const t of times) {
        const last = spans.at(-1);
        if (last && t - last[1] <= c.step * 2.01) last[1] = t; else spans.push([t, t]);
      }
      list.push({
        id: people[k]!.id, share: Math.min(1, times.length / samples), size: Math.max(...mine.map((f) => f.box[3])),
        spans: spans.map(([a, b]) => [a, Math.min(c.seconds, b + c.step)]),
      });
    });
    byClip[c.clip] = list.sort((a, b) => b.share - a.share);
  }
  return { people, byClip };
}

/** How big a face reads in a shot: a close-up, a medium shot, or someone small in the frame. */
export const sizeWord = (size: number) => (size >= 0.28 ? 'close' : size >= 0.12 ? 'medium' : 'small');

export const personLabel = (p: Pick<Person, 'id' | 'name'>) => p.name ?? p.id;
