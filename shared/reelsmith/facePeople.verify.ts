import assert from 'node:assert/strict';
import { alignedCrop, ARCFACE_TEMPLATE, clusterPrints, cosine, CROP, findPeople, groupFaces, MAX_NORM, MIN_QUALITY, normalize, similarity, type ClipFaces, type FaceSeen } from './facePeople';

// similarity: the template scaled 3x, turned 30 degrees and moved maps back onto itself exactly
{
  const a = Math.PI / 6, k = 3;
  const moved = ARCFACE_TEMPLATE.map(([x, y]) => [k * (Math.cos(a) * x - Math.sin(a) * y) + 400, k * (Math.sin(a) * x + Math.cos(a) * y) + 100] as [number, number]);
  const [p, q, tx, r, s, ty] = similarity(ARCFACE_TEMPLATE, moved);
  for (const [i, [x, y]] of ARCFACE_TEMPLATE.entries()) {
    assert.ok(Math.abs(p * x + q * y + tx - moved[i]![0]) < 1e-6 && Math.abs(r * x + s * y + ty - moved[i]![1]) < 1e-6, `point ${i}`);
  }
}

// alignedCrop: a frame whose left half is red and right half blue, the face's points centred on the split: the crop's
// left is red and its right blue, as RGB in ArcFace's range
{
  const W = 400, H = 300;
  const bgra = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const o = (y * W + x) * 4;
    if (x < 200) bgra[o + 2] = 255; else bgra[o] = 255;
    bgra[o + 3] = 255;
  }
  const pts = ARCFACE_TEMPLATE.map(([x, y]) => [x - 56 + 200, y - 56 + 150] as [number, number]);
  const crop = alignedCrop(bgra, W, H, pts);
  assert.equal(crop.length, CROP * CROP * 3);
  const at = (x: number, y: number) => Array.from(crop.subarray((y * CROP + x) * 3, (y * CROP + x) * 3 + 3)).map((v) => Math.round(v * 128 + 127.5));
  assert.deepEqual(at(10, 56), [255, 0, 0]);
  assert.deepEqual(at(100, 56), [0, 0, 255]);
}

// findPeople: three people, a passer-by, junk faces and two faces of one frame
{
  let seed = 7;
  const rand = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648 - 0.5; };
  const base = () => normalize(Array.from({ length: 64 }, () => rand()));
  const [rohan, me, asha, stranger, junk] = [base(), base(), base(), base(), base()];
  // a print of the person: their vector plus noise (cosine to each other ~0.6-0.7)
  const like = (v: number[]) => normalize(v.map((x) => x + rand() * 0.22));
  const face = (t: number, who: number[], o: Partial<FaceSeen> = {}): FaceSeen => ({ t, box: [0.3, 0.2, 0.2, 0.15], q: 0.4, emb: like(who), norm: 4, ...o });
  const clips: ClipFaces[] = [
    { clip: 'a', seconds: 10, step: 1, faces: [face(0, rohan), face(1, rohan), face(2, rohan), face(2, me, { box: [0.6, 0.2, 0.1, 0.08] }), face(3, me), face(5, stranger), face(6, stranger)] },
    { clip: 'b', seconds: 8, step: 1, faces: [face(0, me, { box: [0.3, 0.2, 0.3, 0.32] }), face(1, me), face(2, asha), face(3, asha), face(4, asha)] },
    // junk: dark (low quality) and unreadable (long print) faces that read alike; and a face too small to read
    { clip: 'c', seconds: 6, step: 1, faces: [0, 1, 2].map((t) => face(t, junk, { q: MIN_QUALITY - 0.05 })).concat([3, 4, 5].map((t) => face(t, junk, { norm: MAX_NORM + 3 })), [face(5, rohan, { box: [0.1, 0.1, 0.02, 0.02] })]) },
  ];
  const groups = groupFaces(clips);
  assert.equal(groups.length, 3, 'three people; the passer-by (2 sightings) and the junk are left out');
  for (const g of groups) assert.equal(new Set(g.fs.map((f) => `${f.clip}@${f.t}`)).size, g.fs.length, 'two faces of one frame are two people');
  const r = findPeople(clips, [{ name: 'Rohan', centroid: rohan }]);
  assert.deepEqual(r.people.map((p) => p.seen), [4, 3, 3]);
  const rohanP = r.people.find((p) => p.name === 'Rohan');
  assert.ok(rohanP, 'the named print names its person');
  assert.equal(r.people.filter((p) => p.name).length, 1);
  assert.deepEqual(r.byClip.c, [], 'nobody readable in the junk clip');
  const inB = r.byClip.b!;
  const meP = r.people.find((p) => p.seen === 4 && p.id !== rohanP!.id)!;
  const meInB = inB.find((c) => c.id === meP.id)!;
  assert.ok(meInB.size >= 0.3, 'size = the largest face');
  assert.deepEqual(meInB.spans, [[0, 2]]);
  assert.ok(Math.abs(meInB.share - 2 / 8) < 1e-9);
}

// clusterPrints: the same groups and the same numbers as the plain way (every two groups linked again after every merge)
{
  const plain = (prints: number[][], join: number, frameOf?: string[]) => {
    let groups = prints.map((_, i) => [i]);
    const link = (g: number[], h: number[]) => {
      if (frameOf && g.some((i) => h.some((j) => frameOf[i] === frameOf[j]))) return -Infinity;
      let s = 0;
      for (const i of g) for (const j of h) s += Math.fround(cosine(prints[Math.min(i, j)]!, prints[Math.max(i, j)]!));
      return s / (g.length * h.length);
    };
    for (;;) {
      let best = -Infinity, bi = -1, bj = -1;
      groups.forEach((g, i) => groups.forEach((h, j) => { if (j > i) { const s = link(g, h); if (s > best) { best = s; bi = i; bj = j; } } }));
      if (bi < 0 || best < join) break;
      groups[bi] = [...groups[bi]!, ...groups[bj]!];
      groups = groups.filter((_, k) => k !== bj);
    }
    return prints.map((_, i) => groups.findIndex((g) => g.includes(i)));
  };
  let seed = 11;
  const rand = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const upTo = (k: number) => Math.floor(rand() * (k + 1));
  const print = (d: number) => normalize(Array.from({ length: d }, () => rand() - 0.5));
  const kinds: Record<string, (d: number) => () => number[]> = {
    'any prints': (d) => () => print(d),
    // a few values only: many pairs are exactly as close as each other
    ties: () => () => print(3).map((v) => Math.round(v * 2) / 2),
    'copies of a few prints': (d) => { const few = Array.from({ length: 4 }, () => print(d)); return () => few[upTo(3)]!; },
    'zero, empty and short prints': (d) => () => [new Array<number>(d).fill(0), [], print(1), print(d), print(d)][upTo(4)]!,
  };
  for (const [kind, of] of Object.entries(kinds)) for (let k = 0; k < 150; k++) {
    const n = k < 4 ? k : upTo(24), next = of(2 + upTo(8));
    const prints = Array.from({ length: n }, () => next());
    const frameOf = k % 3 ? Array.from({ length: n }, () => `c@${upTo(n)}`) : undefined;
    const join = rand() * 1.2 - 0.2;
    assert.deepEqual(clusterPrints(prints, join, frameOf), plain(prints, join, frameOf), `${kind}, case ${k}`);
  }

  // a big project's faces do not hold the server up: linking everything again took 14 s of CPU here, this 0.05 s.
  // CPU time, not the clock, so a busy Mac does not fail it
  const crowd = Array.from({ length: 1200 }, () => print(8));
  const before = process.cpuUsage();
  clusterPrints(crowd, 0.42, crowd.map((_, i) => `c@${i}`));
  const used = process.cpuUsage(before);
  assert.ok((used.user + used.system) / 1e6 < 3, `1200 faces took ${((used.user + used.system) / 1e6).toFixed(1)} s of CPU`);
}

console.log('facePeople ok');
