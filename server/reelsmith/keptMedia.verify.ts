// Converted media kept between projects (RS-1308): the same clip and settings give the kept file, any change makes a
// new one, a project's copy and the kept file cannot damage each other, and the folder keeps to its size limit.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, truncateSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ffmpegBin } from '../media-binaries.ts';
import { normalizeMediaFile } from '../media-normalization-runner.ts';
import { keptConversion } from './keptConversion.ts';
import { codeVersion, fileHash, keep, keptKey, keptMediaDir, keptMediaLimit, takeKept, trimKept } from './keptMedia.ts';
import { hasVidstab, steadyWithShake } from './stabilize.ts';

// where it is kept: never in the user's folder from a test
assert.equal(keptMediaDir({}, '/x/a.verify.ts'), null);
assert.equal(keptMediaDir({}, '/x/avsync.mts'), null);
assert.match(keptMediaDir({}, '/x/vite.js')!, /\.reelsmith\/kept-media$/);
assert.equal(keptMediaDir({ REELSMITH_KEPT_MEDIA_DIR: '/k' }, '/x/a.verify.ts'), '/k');
assert.equal(keptMediaDir({ REELSMITH_KEPT_MEDIA_DIR: '/k', REELSMITH_KEPT_MEDIA_GB: '0' }), null, 'a limit of 0 turns it off');
assert.equal(keptMediaLimit({}), 20 * 1024 ** 3);
assert.equal(keptMediaLimit({ REELSMITH_KEPT_MEDIA_GB: 'x' }), 20 * 1024 ** 3);
assert.notEqual(keptKey('import', [1]), keptKey('import', [2]));
assert.notEqual(codeVersion(['keptMedia.ts']), codeVersion(['stabilize.ts']));

const tmp = mkdtempSync(join(tmpdir(), 'rs-kept-'));
try {
  const dir = join(tmp, 'kept');
  const at = (name: string) => join(tmp, name);
  const bytes = Buffer.alloc(200_000, 7);
  writeFileSync(at('a.mp4'), bytes);
  assert.equal(await takeKept('k', at('b.mp4'), dir), null);
  assert.equal(await keep('k', at('a.mp4'), { note: { before: 1 }, dir }), true);
  assert.deepEqual(await takeKept('k', at('b.mp4'), dir), { note: { before: 1 } });
  assert.deepEqual(readFileSync(at('b.mp4')), bytes);

  // the project's copy is its own file: rewritten in place, cut short or deleted, the kept one is unchanged
  assert.notEqual(statSync(at('b.mp4')).ino, statSync(join(dir, 'k.mp4')).ino);
  assert.equal(statSync(join(dir, 'k.mp4')).nlink, 1);
  writeFileSync(at('b.mp4'), 'changed');
  truncateSync(at('a.mp4'), 10);
  rmSync(at('b.mp4'));
  assert.ok(await takeKept('k', at('c.mp4'), dir));
  assert.deepEqual(readFileSync(at('c.mp4')), bytes);
  // and the other way round: the kept one goes, the project's stays
  await trimKept(dir, 0);
  assert.deepEqual(readdirSync(dir), []);
  assert.deepEqual(readFileSync(at('c.mp4')), bytes);

  // a damaged kept file is not used
  await keep('d', at('c.mp4'), { dir });
  truncateSync(join(dir, 'd.mp4'), 100);
  assert.equal(await takeKept('d', at('e.mp4'), dir), null);
  assert.ok(!existsSync(at('e.mp4')));

  // past the limit the longest-unused go first; a half-written file of a stopped server goes too, a fresh one stays
  await trimKept(dir, 0);
  for (const [i, k] of ['x', 'y', 'z'].entries()) {
    await keep(k, at('c.mp4'), { dir });
    utimesSync(join(dir, `${k}.json`), 1000 + i, 1000 + i);
  }
  await takeKept('x', at('f.mp4'), dir); // used now: y is the oldest
  writeFileSync(join(dir, 'old.mp4.1.1.tmp'), 'x');
  utimesSync(join(dir, 'old.mp4.1.1.tmp'), 1000, 1000);
  writeFileSync(join(dir, 'new.mp4.1.2.tmp'), 'x');
  await trimKept(dir, 450_000);
  assert.deepEqual(readdirSync(dir).sort(), ['new.mp4.1.2.tmp', 'x.json', 'x.mp4', 'z.json', 'z.mp4']);

  // a real import: the second project gets the same bytes and the same facts without a conversion
  process.env.REELSMITH_KEPT_MEDIA_DIR = join(tmp, 'imports');
  execFileSync(ffmpegBin(), ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=320x240:r=30:d=1', '-f', 'lavfi', '-i', 'sine=d=1', '-c:v', 'libx264', '-c:a', 'pcm_s16le', at('src.mov')]);
  const importAs = async (name: string, extra: object = {}) => {
    copyFileSync(at('src.mov'), at(`${name}.mov`));
    const { path: _path, outputPath, ...facts } = await normalizeMediaFile({ inputPath: at(`${name}.mov`), publicSrc: '', uploadsDirectory: tmp, ...extra });
    return { facts, hash: await fileHash(outputPath) };
  };
  const kept = () => readdirSync(join(tmp, 'imports')).filter((f) => f.endsWith('.mp4')).length;
  const first = await importAs('one');
  assert.equal(first.facts.normalized, true);
  assert.equal(kept(), 1);
  assert.deepEqual(await importAs('two'), first);
  assert.equal(kept(), 1);
  await importAs('three', { forceCfr: true, targetFps: 25 });
  assert.equal(kept(), 2, 'other settings: another file');

  // a conversion that fails or is stopped keeps nothing
  await assert.rejects(keptConversion(at('c.mp4'), at('g.mp4'), {}, () => Promise.reject(new Error('no'))), /no/);
  const stop = new AbortController();
  await keptConversion(at('c.mp4'), at('g.mp4'), {}, async () => { writeFileSync(at('g.mp4'), 'part'); stop.abort(); }, stop.signal);
  assert.equal(kept(), 2);

  // a steadied copy: another project of the clip gets it with its shake numbers
  if (await hasVidstab()) {
    const steady = async (name: string) => {
      copyFileSync(at('one.mp4'), at(`${name}.mp4`));
      const r = (await steadyWithShake(at(`${name}.mp4`), 0, 0.5, tmp))!;
      return { ...r, name: '', cached: undefined, was: r.cached, hash: await fileHash(at(r.name)) };
    };
    const made = await steady('s1');
    assert.equal(made.was, false);
    assert.deepEqual(await steady('s2'), { ...made, was: true });
  }
} finally { rmSync(tmp, { recursive: true, force: true }); }
console.log('keptMedia.verify: ok');
