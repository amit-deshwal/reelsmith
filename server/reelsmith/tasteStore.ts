// RS-1275: the user's taste rules in the profile (<root>/taste.json), shared by every project. The rules themselves are
// in shared/reelsmith/taste.ts; this file only reads and writes them, one change at a time.
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { addTasteRule, editTasteRule, normalizeTaste, parseTasteInput, type TasteRule } from '../../shared/reelsmith/taste.ts';

export const tasteFile = (rootDir: string) => join(rootDir, 'taste.json');

export async function readTaste(file: string): Promise<TasteRule[]> {
  try {
    return normalizeTaste(JSON.parse(await readFile(file, 'utf8')));
  } catch {
    return [];
  }
}

/** Before a change: a file that does not parse, or holds rules that would be dropped, is kept aside, not written over. */
async function keepUnreadable(file: string) {
  const text = await readFile(file, 'utf8').catch(() => null);
  if (text === null) return;
  try {
    const raw = JSON.parse(text) as { rules?: unknown[] } | unknown[];
    const list = Array.isArray(raw) ? raw : raw.rules;
    if (Array.isArray(list) && normalizeTaste(raw).length === list.length) return;
  } catch { /* not JSON */ }
  await writeFile(`${file}.unreadable-${Date.now()}`, text);
}

async function writeTaste(file: string, rules: TasteRule[]) {
  await mkdir(dirname(file), { recursive: true });
  await keepUnreadable(file);
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  await writeFile(tmp, `${JSON.stringify({ version: 1, rules }, null, 2)}\n`);
  await rename(tmp, file);
}

const queues = new Map<string, Promise<unknown>>();
function serial<T>(file: string, work: () => Promise<T>): Promise<T> {
  const run = (queues.get(file) ?? Promise.resolve()).catch(() => undefined).then(work);
  queues.set(file, run);
  return run;
}

const today = (now: Date) => now.toISOString().slice(0, 10);

/** The route's one handler: { op: 'list' | 'remember' | 'edit' | 'delete', ... } -> { rules, ... }. */
export function tasteOp(file: string, body: Record<string, unknown>, now = new Date()): Promise<Record<string, unknown>> {
  const op = body.op ?? 'list';
  if (op === 'list') return readTaste(file).then((rules) => ({ rules }));
  return serial(file, async () => {
    const rules = await readTaste(file);
    if (op === 'remember') {
      const input = parseTasteInput(body);
      if ('error' in input) throw new Error(input.error);
      const added = addTasteRule(rules, input, randomUUID().slice(0, 8), today(now));
      await writeTaste(file, added.rules);
      return { rules: added.rules, ...(added.replaced ? { replaced: added.replaced } : {}), ...(added.dropped.length ? { dropped: added.dropped } : {}) };
    }
    const id = typeof body.id === 'string' ? body.id : '';
    if (op === 'edit') {
      const next = editTasteRule(rules, id, body.patch && typeof body.patch === 'object' ? body.patch as Record<string, unknown> : {});
      if ('error' in next) throw new Error(next.error);
      await writeTaste(file, next);
      return { rules: next };
    }
    if (op === 'delete') {
      const next = rules.filter((r) => r.id !== id);
      if (next.length === rules.length) throw new Error(`no rule ${id}`);
      await writeTaste(file, next);
      return { rules: next };
    }
    throw new Error(`unknown op ${String(op)}`);
  });
}
