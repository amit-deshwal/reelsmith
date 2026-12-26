// Pass cache for `npm test`, `npm run test:render`, `npm run test:all` and `npm run verify:affected` (Reelsmith).
//
// The same idea as the Nx / Turborepo task cache or Bazel's test cache: a suite that passed is
// skipped while nothing it can see has changed. "What it can see" is the forward closure in the
// import graph (scripts/import-graph.mjs: imports plus repo-path literals, so fixtures and spawned
// scripts count), and the same extra rules the affected runner uses (skill folders, GL shaders).
// Every key also holds a global part: Node version, package.json, the lockfile, patches/,
// tsconfig*, config/, public/ and the runner scripts, so a dependency bump runs everything again.
//
// Failures are never cached. CI, a filter (`npm test -- <name>`), `--no-cache` or TEST_CACHE=0
// run every selected suite, and `npm run test:clean` does a full uncached run.
// What the cache cannot see: network services, tools on PATH, files outside the repo, the clock.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { GRAPH_SOURCE, dependenciesOf } from './import-graph.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
export const PASSES_FILE = join(ROOT, 'node_modules/.cache/reelsmith/verify-passes.json');

const GLOBAL_INPUT = /^(?:package(?:-lock)?\.json$|\.nvmrc$|tsconfig(?:\.[^/]+)?\.json$|config\/|public\/|patches\/|scripts\/(?:run-tests|run-check|verify-discovery|verify-cache|import-graph)\.mjs$)/;
const SKILL_TREE = /^src\/agent\/skills\//;
const SKILL_SUITES = new Set(['server/external-agent/external-skill.verify.mjs', 'server/skills-files.verify.ts']);
const SHADER = /^src\/gl\/.*\.(?:frag|vert|glsl)$/;
/** Suites that read folders by listing them, so the graph cannot see their inputs: always run. */
const UNCACHED = new Set(['scripts/check-i18n.mjs']);

/** path -> content id. Git blob ids for clean files; a content hash for modified and untracked ones. */
export function fileIds(cwd = ROOT) {
  const ids = new Map();
  const staged = execFileSync('git', ['ls-files', '-s', '-z'], { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  for (const entry of staged.split('\0')) {
    const tab = entry.indexOf('\t');
    if (tab > 0) ids.set(entry.slice(tab + 1), entry.split(' ')[1]);
  }
  const dirty = execFileSync('git', ['ls-files', '-m', '-o', '--exclude-standard', '-z'], { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  for (const file of new Set(dirty.split('\0').filter(Boolean))) {
    try {
      ids.set(file, createHash('sha1').update(readFileSync(join(cwd, file))).digest('hex'));
    } catch {
      ids.delete(file); // deleted in the working tree
    }
  }
  return ids;
}

/** Cache keys for the given commands: command -> key. `entryOf` names the file a command runs. */
export function cacheKeys(commands, entryOf, { cwd = ROOT, ids = fileIds(cwd) } = {}) {
  const known = new Set(ids.keys());
  const forward = new Map();
  const depsOf = (file) => {
    if (!forward.has(file)) {
      let deps = [];
      if (GRAPH_SOURCE.test(file)) {
        try { deps = [...dependenciesOf(file, readFileSync(join(cwd, file), 'utf8'), known)]; } catch { /* unreadable */ }
      }
      forward.set(file, deps);
    }
    return forward.get(file);
  };
  const global = createHash('sha1').update(process.version);
  for (const [file, id] of [...ids].filter(([file]) => GLOBAL_INPUT.test(file)).sort()) global.update(`${file}\0${id}\n`);
  const globalKey = global.digest('hex');
  const skills = [...known].filter((f) => SKILL_TREE.test(f)).sort();
  const shaders = [...known].filter((f) => SHADER.test(f)).sort();

  const keys = new Map();
  for (const command of commands) {
    const entry = entryOf(command);
    if (!entry || !known.has(entry) || UNCACHED.has(entry)) continue;
    const seen = new Set([entry]);
    const queue = [entry];
    while (queue.length) {
      for (const dep of depsOf(queue.pop())) if (!seen.has(dep)) { seen.add(dep); queue.push(dep); }
    }
    if (SKILL_SUITES.has(entry) || [...seen].some((f) => SKILL_TREE.test(f))) skills.forEach((f) => seen.add(f));
    if (entry.startsWith('src/gl/')) shaders.forEach((f) => seen.add(f));
    const hash = createHash('sha1').update(globalKey).update(`\0${command}\n`);
    for (const file of [...seen].sort()) hash.update(`${file}\0${ids.get(file)}\n`);
    keys.set(command, hash.digest('hex'));
  }
  return keys;
}

export function loadPasses(file = PASSES_FILE) {
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8'));
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

/**
 * Record this run: passes store their key, failures drop any older pass. `after` is the keys as the run ended: a suite
 * whose files were edited while it ran is not recorded, since it is unknown which version it saw.
 */
export function savePasses(results, keys, file = PASSES_FILE, after = keys) {
  const passes = loadPasses(file);
  for (const { command, error } of results) {
    if (!error && keys.has(command) && after.get(command) === keys.get(command)) passes[command] = keys.get(command);
    else delete passes[command];
  }
  try {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, `${JSON.stringify(passes, null, 1)}\n`);
  } catch {
    // A read-only checkout still runs its tests; it just caches nothing.
  }
}

/** The file a command runs. */
export const entryOf = (command) => command.split(' ').filter((part) => !part.startsWith('-')).pop();

export const cacheEnabled = (argv = process.argv, env = process.env) => (
  !env.CI && env.TEST_CACHE !== '0' && !argv.includes('--no-cache')
);
