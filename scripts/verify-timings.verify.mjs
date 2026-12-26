// node scripts/verify-timings.verify.mjs
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { concurrency, loadTimings, longestFirst, runPool, saveTimings, suiteTimeout } from './verify-timings.mjs';
import { EXTRA_COMMANDS, SLOW_VERIFIES, discoverVerifies, isSlowSegment, verifyCommand } from './verify-discovery.mjs';

const dir = mkdtempSync(join(tmpdir(), 'rs-verify-timings-'));
try {
  const file = join(dir, 'nested/timings.json');
  assert.deepEqual(loadTimings(file), {}, 'no record yet');
  saveTimings([{ command: 'a', seconds: 1.04 }, { command: 'b', seconds: 60.26 }], file);
  saveTimings([{ command: 'a', seconds: 2 }], file);
  assert.deepEqual(loadTimings(file), { a: 2, b: 60.3 }, 'runs merge, newest wins');
  writeFileSync(file, 'not json');
  assert.deepEqual(loadTimings(file), {}, 'a corrupt record is ignored, not fatal');

  const timings = { fast: 1, slow: 60, mid: 10 };
  assert.deepEqual(longestFirst(['fast', 'mid', 'slow'], timings), ['slow', 'mid', 'fast']);
  assert.deepEqual(longestFirst(['fast', 'new', 'slow'], timings), ['slow', 'new', 'fast'],
    'an unrecorded suite is scheduled as slow so it never ends up as the tail');
  assert.deepEqual(longestFirst(['x', 'y'], {}), ['x', 'y'], 'ties keep their order');
} finally {
  rmSync(dir, { recursive: true, force: true });
}

// ── the fast tier names real suites and leaves the rest alone ──────────────
const discovered = new Set(discoverVerifies());
const entries = new Set(EXTRA_COMMANDS.map((c) => c.split(' ').filter((p) => !p.startsWith('-')).pop()));
for (const slow of SLOW_VERIFIES) {
  assert.ok(discovered.has(slow) || entries.has(slow), `SLOW_VERIFIES entry ${slow} is not a suite (renamed?)`);
}
assert.ok(isSlowSegment(verifyCommand('server/reelsmith/exportFixtures.verify.ts')));
assert.ok(isSlowSegment('node --import tsx server/reelsmith/avsync.mts'), 'extra commands match by file');
assert.ok(!isSlowSegment(verifyCommand('src/reelsmith/director/review.verify.ts')));
assert.ok(SLOW_VERIFIES.length < discovered.size / 10, 'the fast tier must still run nearly everything');

// ── six workers, a time limit that ends the suite's own children too ────────
assert.equal(concurrency({}, 10), 6);
assert.equal(concurrency({}, 4), 4);
assert.equal(concurrency({ TEST_CONCURRENCY: '10' }, 10), 10);
assert.equal(suiteTimeout({}), 300);
assert.equal(suiteTimeout({ TEST_TIMEOUT: '20' }), 20);
{
  const scratch = mkdtempSync(join(tmpdir(), 'rs-pool-'));
  const [good, bad, hung] = await runPool(['echo fine', 'echo broken >&2; exit 3', 'sleep 60 & echo $!; wait'], { parallel: 1, timeoutSec: 1, timings: join(scratch, 't.json') });
  assert.equal(good.error, null);
  assert.match(bad.output, /broken/);
  assert.ok(bad.error);
  assert.match(hung.output, /timed out after 1 s/);
  assert.throws(() => process.kill(Number.parseInt(hung.output, 10), 0), 'the child of a hung suite is ended too');
  rmSync(scratch, { recursive: true, force: true });
}

console.log('verify-timings.verify: ok');
