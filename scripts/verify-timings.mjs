// Verify timings + the shared parallel pool (Reelsmith).
//
// Wall time of a parallel run is set by its longest suites. A hand-kept "slow first" list
// went stale (the two 60 s suites were not on it, so they started late and set the finish).
// Each run now records seconds per command in node_modules/.cache (never committed), and the
// next run starts the longest first. A command with no record (new suite, fresh clone, CI)
// is treated as slow, so unknowns never end up as the tail.
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { availableParallelism, constants, setPriority } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
export const TIMINGS_FILE = join(ROOT, 'node_modules/.cache/reelsmith/verify-timings.json');
const UNKNOWN_SECONDS = 30;

export function loadTimings(file = TIMINGS_FILE) {
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8'));
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

/** Merge this run's seconds into the record. Failed runs are kept too: a failure is often a timeout. */
export function saveTimings(results, file = TIMINGS_FILE) {
  const merged = { ...loadTimings(file) };
  for (const { command, seconds } of results) merged[command] = Math.round(seconds * 10) / 10;
  try {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, `${JSON.stringify(merged, null, 1)}\n`);
  } catch {
    // A read-only checkout still runs its tests; it just schedules by guess next time.
  }
}

/** Longest expected first; ties keep their given order. */
export function longestFirst(commands, timings = loadTimings()) {
  const expected = (command) => timings[command] ?? UNKNOWN_SECONDS;
  return commands.map((command, index) => ({ command, index }))
    .sort((a, b) => expected(b.command) - expected(a.command) || a.index - b.index)
    .map(({ command }) => command);
}

/** Six workers leave the Mac usable while tests run (one per core pushed the load past 20). TEST_CONCURRENCY overrides it, up to the core count. */
const DEFAULT_WORKERS = 6;
export const concurrency = (env = process.env, cores = availableParallelism()) => (
  Math.max(1, Math.min(cores, Math.floor(Number(env.TEST_CONCURRENCY)) || DEFAULT_WORKERS))
);

/** Seconds one suite may take (the slowest needs about two minutes); a hung one used to block the run until someone noticed. */
export const suiteTimeout = (env = process.env) => (Number(env.TEST_TIMEOUT) > 0 ? Number(env.TEST_TIMEOUT) : 300);

/** Process groups of the suites running now, ended with the runner. */
const groups = new Set();
const killGroup = (child, signal) => {
  try { if (process.platform === 'win32') child.kill(signal); else process.kill(-child.pid, signal); } catch { /* already gone */ }
};
const endAll = () => { for (const child of groups) killGroup(child, 'SIGKILL'); };
let guarded = false;
function guardExit() {
  if (guarded) return;
  guarded = true;
  process.on('exit', endAll);
  for (const [signal, code] of [['SIGINT', 130], ['SIGTERM', 143], ['SIGHUP', 129]]) process.on(signal, () => process.exit(code));
}

const TAIL = 1200;
function runCommand(command, timeoutSec) {
  return new Promise((resolve) => {
    const t0 = Date.now();
    // its own process group, so a timeout also ends the browsers and servers the suite started
    const child = spawn(command, { shell: true, detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe'] });
    groups.add(child);
    let stdout = '', stderr = '', error = null, done = false;
    child.stdout.on('data', (c) => { stdout = (stdout + c).slice(-TAIL); });
    child.stderr.on('data', (c) => { stderr = (stderr + c).slice(-TAIL); });
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      groups.delete(child);
      const output = [stdout, stderr, error?.timedOut && error.message].filter(Boolean).join('\n');
      resolve({ command, error, seconds: (Date.now() - t0) / 1000, output });
    };
    const timer = setTimeout(() => {
      error = Object.assign(new Error(`timed out after ${timeoutSec} s (TEST_TIMEOUT=<seconds> changes the limit)`), { timedOut: true });
      killGroup(child, 'SIGKILL');
      // a grandchild outside the group can keep the pipes open: do not wait for it
      setTimeout(() => { child.stdout.destroy(); child.stderr.destroy(); finish(); }, 1000).unref();
    }, timeoutSec * 1000);
    child.once('error', (e) => { error ??= e; finish(); });
    child.once('close', (code, signal) => {
      if (code !== 0) error ??= new Error(`exit ${code ?? signal}`);
      finish();
    });
  });
}

/** Run commands in a bounded pool at low priority, printing one line per finished command. */
export async function runPool(commands, { parallel = concurrency(), timeoutSec = suiteTimeout(), label = (command) => command.slice(0, 90), timings = TIMINGS_FILE } = {}) {
  const results = [];
  let cursor = 0;
  guardExit();
  try { setPriority(constants.priority.PRIORITY_BELOW_NORMAL); } catch { /* best effort; the suites inherit it */ }
  await Promise.all(Array.from({ length: parallel }, async () => {
    while (cursor < commands.length) {
      const command = commands[cursor];
      cursor += 1;
      const result = await runCommand(command, timeoutSec);
      process.stdout.write(`${result.error ? '❌' : '✅'} ${label(command)}${result.seconds >= 10 ? ` (${result.seconds.toFixed(0)}s)` : ''}\n`);
      results.push(result);
    }
  }));
  saveTimings(results, timings);
  return results;
}

export function printFailures(failed, name = (r) => r.command) {
  for (const f of failed) {
    console.log(`\n--- ${name(f)} ---`);
    console.log(f.output);
  }
}
