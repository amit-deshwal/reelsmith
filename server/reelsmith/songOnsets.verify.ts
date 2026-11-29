import assert from 'node:assert/strict';
import { songOnsets } from './songOnsets.ts';

const SR = 11025;
// a seeded noise burst with a fast decay (a drum hit), loudness `gain`, over a soft pad
let seed = 7;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
function track(sec: number, hits: Array<[number, number]>): Float32Array {
  const pcm = Float32Array.from({ length: Math.round(sec * SR) }, (_, i) => 0.05 * Math.sin((2 * Math.PI * 220 * i) / SR));
  for (const [t, gain] of hits) {
    const a = Math.round(t * SR);
    for (let i = 0; i < 0.12 * SR && a + i < pcm.length; i += 1) pcm[a + i]! += gain * rnd() * Math.exp(-i / (0.025 * SR));
  }
  return pcm;
}

// hits at known, uneven times: each is found within 10 ms (a third of a 30 fps frame), nothing extra
const times = [0.5, 0.93, 1.4, 1.62, 2.31, 2.55, 3.1, 3.72, 4.0, 4.45];
const found = songOnsets(track(5, times.map((t) => [t, 0.6])));
const strong = found.sec.filter((_, i) => found.strength[i]! >= 0.3);
assert.equal(strong.length, times.length, `found ${strong.join(', ')}`);
times.forEach((t, i) => assert.ok(Math.abs(strong[i]! - t) < 0.01, `hit ${t} found at ${strong[i]}`));

// strength follows the hit: quiet ones read weaker than loud ones
const mixed = songOnsets(track(4, [[0.5, 0.8], [1.0, 0.1], [1.5, 0.8], [2.0, 0.1], [2.5, 0.8], [3.0, 0.1]]));
const at = (t: number) => mixed.strength[mixed.sec.findIndex((s) => Math.abs(s - t) < 0.02)] ?? 0;
for (const t of [0.5, 1.5, 2.5]) for (const q of [1.0, 2.0, 3.0]) assert.ok(at(t) > at(q) * 2, `loud ${t} (${at(t)}) vs quiet ${q} (${at(q)})`);

// a steady pad alone has no strong onsets
const pad = songOnsets(track(3, []));
assert.ok(pad.strength.every((s) => s < 0.3) || pad.sec.length === 0);
console.log('songOnsets.verify: ok');
