// Run: npx tsx src/reelsmith/director/lookMemo.verify.ts
import assert from 'node:assert/strict';
import { once, rememberLooks } from './lookMemo';
import type { FoundPerson } from './aimMarkers';
import type { AimShot } from './graphics';

const shot = (src: string, sec = 1, extra: Partial<AimShot> = {}): AimShot => ({ src, sec, kind: 'video', width: 1080, height: 1920, ...extra });
const someone = { x: 0, y: 0, w: 0.5, h: 0.5, score: 1 } as FoundPerson;
let calls: string[] = [];
const finder = (answer: (s: AimShot) => FoundPerson[]) => async (s: AimShot) => { calls.push(`${s.src}@${s.sec}`); return answer(s); };

// the same moment of the same file is looked at once, also while the first look runs
{
  const find = rememberLooks(finder(() => [someone]), (p) => p, 10);
  const [a, b] = await Promise.all([find(shot('a')), find(shot('a'))]);
  assert.equal(a, b);
  await find(shot('a', 1.0001));
  assert.deepEqual(calls, ['a@1']);
  await find(shot('a', 1.1)); await find(shot('b')); await find(shot('a', 1, { width: 540 }));
  assert.equal(calls.length, 4, 'another moment, file or size is another look');
  await find(shot('p', 0, { kind: 'image' })); await find(shot('p', 3, { kind: 'image' }));
  assert.equal(calls.length, 5, 'a photo has one picture');
}
// "nobody" is kept only once the detectors have found someone (not loaded, every picture is empty)
{
  calls = [];
  const find = rememberLooks(finder((s) => (s.src === 'people' ? [someone] : [])), (p) => p, 10);
  await find(shot('sea')); await find(shot('sea'));
  assert.equal(calls.length, 2);
  await find(shot('people'));
  await find(shot('sea')); await find(shot('sea'));
  assert.equal(calls.length, 4);
}
// a failed look is made again; the oldest goes past the limit
{
  calls = [];
  let fail = true;
  const find = rememberLooks(async (s) => { calls.push(s.src); if (fail) throw new Error('video failed'); return [someone]; }, (p) => p, 2);
  await assert.rejects(find(shot('a')), /video failed/);
  fail = false;
  await find(shot('a')); await find(shot('b')); await find(shot('a')); await find(shot('c'));
  assert.deepEqual(calls, ['a', 'a', 'b', 'c']);
  await find(shot('a'));
  assert.equal(calls.length, 4, 'a was used after b, so b went');
  await find(shot('b'));
  assert.equal(calls.length, 5);
}
// a look that answers null (no page to look with) is not kept
{
  let n = 0;
  const look = rememberLooks(async (): Promise<{ people: FoundPerson[] } | null> => { n += 1; return null; }, (r) => r?.people, 5);
  await look(shot('a')); await look(shot('a'));
  assert.equal(n, 2);
}
{
  let n = 0;
  const f = once(async (a: number, b: string) => { n += 1; return `${a}${b}`; });
  assert.deepEqual(await Promise.all([f(1, 'x'), f(1, 'x'), f(2, 'x')]), ['1x', '1x', '2x']);
  assert.equal(n, 2);
}
console.log('lookMemo.verify: ok');
