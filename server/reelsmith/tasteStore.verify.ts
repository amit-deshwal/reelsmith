// RS-1275: the taste store on disk: remember, replace, edit, delete, parallel writes kept, a broken file reads as none.
// Run: node --import tsx server/reelsmith/tasteStore.verify.ts
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { tasteFile, tasteOp } from './tasteStore.ts';

const dir = await mkdtemp(join(tmpdir(), 'rs-taste-'));
const file = tasteFile(join(dir, 'profile'));
try {
  assert.deepEqual(await tasteOp(file, { op: 'list' }), { rules: [] }, 'no file: no rules');
  const a = await tasteOp(file, { op: 'remember', subject: 'zoom-blur', rule: 'less zoom-blur', reel: 'Goa trip' }, new Date('2026-11-20T10:00:00Z'));
  assert.equal((a.rules as unknown[]).length, 1);
  const b = await tasteOp(file, { op: 'remember', subject: 'Zoom-blur', rule: 'no zoom-blur on climbing shots', reason: 'it smears the faces' }, new Date('2026-11-29T10:00:00Z'));
  assert.equal((b.replaced as { rule: string }).rule, 'less zoom-blur');
  const rules = b.rules as Array<{ id: string; rule: string; date: string }>;
  assert.deepEqual(rules.map((r) => [r.rule, r.date]), [['no zoom-blur on climbing shots', '2026-11-29']]);
  const disk = JSON.parse(await readFile(file, 'utf8'));
  assert.equal(disk.version, 1);
  assert.equal(disk.rules[0].reason, 'it smears the faces');
  // parallel remembers are written one after the other: none lost
  await Promise.all(['a', 'b', 'c', 'd'].map((s) => tasteOp(file, { op: 'remember', subject: s, rule: `rule ${s}` })));
  assert.equal(((await tasteOp(file, { op: 'list' })).rules as unknown[]).length, 5);
  const id = rules[0]!.id;
  const edited = await tasteOp(file, { op: 'edit', id, patch: { rule: 'no zoom-blur on faces' } });
  assert.equal((edited.rules as Array<{ id: string; rule: string }>).find((r) => r.id === id)!.rule, 'no zoom-blur on faces');
  const deleted = await tasteOp(file, { op: 'delete', id });
  assert.ok(!(deleted.rules as Array<{ id: string }>).some((r) => r.id === id));
  await assert.rejects(tasteOp(file, { op: 'delete', id }), /no rule/);
  await assert.rejects(tasteOp(file, { op: 'remember', subject: 'x' }), /rule is required/);
  await assert.rejects(tasteOp(file, { op: 'wipe' }), /unknown op/);
  await writeFile(file, '{ not json');
  assert.deepEqual(await tasteOp(file, { op: 'list' }), { rules: [] });
} finally {
  await rm(dir, { recursive: true, force: true });
}
console.log('tasteStore.verify ok');
