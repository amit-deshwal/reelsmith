// node scripts/verify-cache.verify.mjs
// import-graph: no-path-literals (the paths below are fixtures, not dependencies)
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { cacheEnabled, cacheKeys, fileIds, loadPasses, savePasses } from './verify-cache.mjs';

const repo = mkdtempSync(join(tmpdir(), 'rs-verify-cache-'));
const write = (file, text) => {
  mkdirSync(dirname(join(repo, file)), { recursive: true });
  writeFileSync(join(repo, file), text);
};
const git = (...args) => execFileSync('git', args, { cwd: repo, encoding: 'utf8' });
try {
  git('init', '-q');
  write('package.json', '{"type":"module"}');
  write('src/a.ts', "import { b } from './b';\nexport const a = b;");
  write('src/b.ts', 'export const b = 1;');
  write('src/other.ts', 'export const other = 1;');
  write('src/a.verify.ts', "import { a } from './a';\nconst fixture = 'assets/clip.json';");
  write('src/other.verify.ts', "import { other } from './other.ts';");
  write('assets/clip.json', '{}');
  write('src/agent/skills/reels-x/SKILL.md', 'v1');
  write('src/agent/skills/reels-x/read.verify.ts', "import './helper';");
  write('src/agent/skills/reels-x/helper.ts', '');
  git('add', '-A');

  const commands = ['tsx src/a.verify.ts', 'tsx src/other.verify.ts', 'tsx src/agent/skills/reels-x/read.verify.ts', 'tsx missing.verify.ts'];
  const entryOf = (command) => command.split(' ').pop();
  const keysNow = () => cacheKeys(commands, entryOf, { cwd: repo, ids: fileIds(repo) });
  const first = keysNow();
  assert.equal(first.has('tsx missing.verify.ts'), false, 'a command whose file is gone gets no key');
  assert.deepEqual(keysNow(), first, 'keys are stable');

  write('src/b.ts', 'export const b = 2;'); // modified, not staged
  let next = keysNow();
  assert.notEqual(next.get('tsx src/a.verify.ts'), first.get('tsx src/a.verify.ts'), 'a transitive import change invalidates');
  assert.equal(next.get('tsx src/other.verify.ts'), first.get('tsx src/other.verify.ts'), 'an unrelated suite stays cached');

  write('assets/clip.json', '{"x":1}');
  const afterFixture = keysNow();
  assert.notEqual(afterFixture.get('tsx src/a.verify.ts'), next.get('tsx src/a.verify.ts'), 'a fixture named by path invalidates');

  write('src/agent/skills/reels-x/SKILL.md', 'v2');
  next = keysNow();
  assert.notEqual(next.get('tsx src/agent/skills/reels-x/read.verify.ts'), afterFixture.get('tsx src/agent/skills/reels-x/read.verify.ts'),
    'a skill suite sees its whole skill tree');
  assert.equal(next.get('tsx src/other.verify.ts'), first.get('tsx src/other.verify.ts'));

  write('package.json', '{"type":"module","x":1}');
  const afterGlobal = keysNow();
  for (const command of first.keys()) assert.notEqual(afterGlobal.get(command), next.get(command), `package.json invalidates ${command}`);

  write('src/new.ts', 'export {};'); // untracked files count too
  write('src/other.ts', "import './new';");
  assert.notEqual(keysNow().get('tsx src/other.verify.ts'), afterGlobal.get('tsx src/other.verify.ts'));

  const file = join(repo, 'cache/passes.json');
  const keys = new Map([['a', 'k1'], ['b', 'k2']]);
  savePasses([{ command: 'a' }, { command: 'b', error: new Error('x') }], keys, file);
  assert.deepEqual(loadPasses(file), { a: 'k1' }, 'only passes are recorded');
  savePasses([{ command: 'a', error: new Error('flaky') }], keys, file);
  assert.deepEqual(loadPasses(file), {}, 'a later failure drops the pass');
  savePasses([{ command: 'a' }, { command: 'b' }], keys, file, new Map([['a', 'edited'], ['b', 'k2']]));
  assert.deepEqual(loadPasses(file), { b: 'k2' }, 'a suite whose files changed while it ran is not recorded');
  writeFileSync(file, 'not json');
  assert.deepEqual(loadPasses(file), {}, 'a corrupt record is ignored');

  assert.equal(cacheEnabled([], {}), true);
  assert.equal(cacheEnabled([], { CI: 'true' }), false, 'CI always runs everything');
  assert.equal(cacheEnabled([], { TEST_CACHE: '0' }), false);
  assert.equal(cacheEnabled(['--no-cache'], {}), false);
} finally {
  rmSync(repo, { recursive: true, force: true });
}
console.log('verify-cache.verify: ok');
