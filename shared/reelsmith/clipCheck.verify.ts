import assert from 'node:assert/strict';
import { checkWindows, SCAN_SEC } from './clipCheck.ts';

assert.deepEqual(checkWindows({ atSec: 3 }, 0), [{ fromSec: 0, toSec: 0, times: [0] }], 'a photo is one picture');
assert.deepEqual(checkWindows({ atSec: 10 }, 30)[0]!.times, [8, 9, 10, 11, 12], 'around the match');
assert.deepEqual(checkWindows({ atSec: 0 }, 30)[0]!.times, [0, 1, 2, 3, 4], 'kept inside the clip at its start');
assert.deepEqual(checkWindows({ atSec: 30 }, 30)[0]!.times.slice(0, 4), [26, 27, 28, 29], 'and at its end');
{
  const w = checkWindows({ atSec: 9, scan: true }, 12);
  assert.deepEqual(w.map((x) => x.fromSec), [8, 4, 0], 'a scan covers the clip, the nearest stretch first');
  const all = w.flatMap((x) => x.times).sort((a, b) => a - b);
  assert.ok(all.every((t, i) => i === 0 || t - all[i - 1]! <= 0.51), 'no gap longer than half a second');
}
{
  const w = checkWindows({ atSec: 50, scan: true }, 100);
  assert.ok(Math.max(...w.map((x) => x.toSec)) - Math.min(...w.map((x) => x.fromSec)) <= SCAN_SEC, 'a long clip is scanned near the match only');
  assert.ok(w.some((x) => x.fromSec <= 50 && x.toSec >= 50));
}
assert.equal(checkWindows({ atSec: 0, scan: true }, 0.2).length, 1, 'a very short clip still gets a look');
console.log('clipCheck.verify: ok');
