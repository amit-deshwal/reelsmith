// Parallel test runner: executes every discovered verify file
// with bounded concurrency (one child process per segment — verifies are isolated
// by their own HOME/temp dirs, so processes never share state).
//
// Falls back to serial execution on failure collection so a broken verify
// shows its output next to its name. Usage: npm test.
//
// Concurrency budget: many verifies are heavyweight (model loads, vite
// builds, ffmpeg, rendering) and a full parallel suite can exhaust RAM on
// smaller machines (measured: 8 workers × heavy suites filled swap on a
// 32 GB Mac and froze the system). Reelsmith: six workers at low priority, a time limit per suite, and one test run
// at a time on this Mac (server/reelsmith/heavyLock.mjs): another run, a headless render or a local model is waited for.
//
// Segments come from discovery (scripts/verify-discovery.mjs): every tracked *.verify.* file is a
// test, so adding one needs no package.json edit. Optional filter: `npm test -- <substring>…`.
//
// Reelsmith: tiers. `npm test` leaves out the render tier (SLOW_VERIFIES: renders, exports, CLI and
// server end-to-end runs, ~650 of the ~800 CPU-seconds); `npm run test:render` runs only that tier and
// `npm run test:all` (CI) runs both. A filter (`npm test -- <substring>`) matches across both tiers.
// `--fast` is the old name of the default and still accepted. Scheduling is longest-first from recorded
// timings (scripts/verify-timings.mjs). A suite that passed is skipped while its import closure is
// unchanged (scripts/verify-cache.mjs); `npm run test:clean` runs everything uncached.
import { holdHeavyLock } from '../server/reelsmith/heavyLock.mjs';
import { cacheEnabled, cacheKeys, entryOf, loadPasses, savePasses } from './verify-cache.mjs';
import { EXTRA_COMMANDS, SLOW_VERIFIES, isSlowSegment, discoverVerifies, verifyCommand } from './verify-discovery.mjs';
import { concurrency, longestFirst, printFailures, runPool } from './verify-timings.mjs';

const filters = process.argv.slice(2).filter((arg) => !arg.startsWith('-'));
const tier = filters.length || process.argv.includes('--all') ? 'all' : process.argv.includes('--render') ? 'render' : 'default';
const inTier = (segment) => tier === 'all' || (tier === 'render') === isSlowSegment(segment);
const files = discoverVerifies()
  .filter((f) => filters.length === 0 || filters.some((p) => f.includes(p)))
  .filter(inTier);
const extras = filters.length ? [] : EXTRA_COMMANDS.filter(inTier);
const selected = [...files.map(verifyCommand), ...extras];
if (selected.length === 0) throw new Error(`no verify files match: ${filters.join(', ')}`);
const CONCURRENCY = concurrency();
const useCache = filters.length === 0 && cacheEnabled();

async function main() {
  await holdHeavyLock('npm test'); // before the keys: files and passes can change while this waits
  const keys = cacheKeys(selected, entryOf);
  const passes = useCache ? loadPasses() : {};
  const cached = selected.filter((command) => keys.has(command) && passes[command] === keys.get(command));
  const segments = longestFirst(selected.filter((command) => !cached.includes(command)));
  const started = Date.now();
  const results = await runPool(segments, { parallel: CONCURRENCY });
  savePasses(results, keys, undefined, cacheKeys(segments, entryOf));
  const failed = results.filter((r) => r.error);
  const slowest = [...results].sort((a, b) => b.seconds - a.seconds).slice(0, 8);
  console.log('\nslowest segments:');
  for (const r of slowest) console.log(`  ${r.seconds.toFixed(1).padStart(6)}s  ${r.command.slice(0, 100)}`);
  const elapsed = ((Date.now() - started) / 1000).toFixed(1);
  const note = tier === 'default' ? `, ${SLOW_VERIFIES.length} render suites left to \`npm run test:render\`` : tier === 'render' ? ', render tier' : '';
  const reused = cached.length ? `, ${cached.length} unchanged since their last pass (npm run test:clean runs all)` : '';
  if (failed.length === 0) {
    console.log(`\n✓ ${results.length} test segments passed in ${elapsed}s (${CONCURRENCY} parallel${note}${reused})`);
    process.exit(0);
  }
  console.log(`\n✗ ${failed.length}/${results.length} segments FAILED in ${elapsed}s:`);
  printFailures(failed);
  process.exit(1);
}

main();
