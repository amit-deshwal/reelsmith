// RS-1275: taste rules: same subject replaces, the cap keeps the newest, stage 1's text is capped, negative rules match ids.
// Run: node --import tsx shared/reelsmith/taste.verify.ts
import assert from 'node:assert/strict';
import { addTasteRule, editTasteRule, normalizeTaste, parseTasteInput, TASTE_MAX, TASTE_TEXT_MAX, tasteBreaks, tasteText, type TasteRule } from './taste';

const add = (rules: TasteRule[], subject: string, rule: string, n: number) => addTasteRule(rules, { subject, rule }, `r${n}`, `2026-11-${String(10 + (n % 19)).padStart(2, '0')}`);

// input: both fields needed, cleaned, subject lowercased
assert.ok('error' in parseTasteInput({ rule: 'no zoom-blur' }));
assert.ok('error' in parseTasteInput({ subject: 'zoom-blur', rule: '   ' }));
assert.deepEqual(parseTasteInput({ subject: ' Zoom-Blur. ', rule: ' no  zoom-blur\non climbs ', reason: '' }), { subject: 'zoom-blur', rule: 'no zoom-blur on climbs' });

// the same subject replaces the old rule and says which
{
  let { rules } = add([], 'zoom-blur', 'less zoom-blur', 1);
  ({ rules } = add(rules, 'punch-caps', 'punch-caps were great', 2));
  const r = add(rules, 'zoom-blur', 'no zoom-blur on climbing shots', 3);
  assert.equal(r.rules.length, 2);
  assert.equal(r.replaced?.rule, 'less zoom-blur');
  assert.deepEqual(r.rules.map((x) => x.subject), ['punch-caps', 'zoom-blur'], 'the new one is the newest');
}

// the cap keeps the newest
{
  let rules: TasteRule[] = [];
  let dropped: TasteRule[] = [];
  for (let i = 0; i < TASTE_MAX + 3; i++) ({ rules, dropped } = add(rules, `s${i}`, `rule ${i}`, i));
  assert.equal(rules.length, TASTE_MAX);
  assert.equal(rules[0]!.subject, 's3');
  assert.equal(rules[rules.length - 1]!.subject, `s${TASTE_MAX + 2}`);
  assert.deepEqual(dropped.map((d) => d.subject), ['s2'], 'the last add dropped the oldest left');
  // stage 1's text: newest first, inside the cap
  const text = tasteText(rules.map((r) => ({ ...r, rule: `${r.rule} ${'x'.repeat(100)}` })));
  assert.ok(text.join('\n').length <= TASTE_TEXT_MAX);
  assert.ok(text.length < TASTE_MAX && text[0]!.startsWith(`rule ${TASTE_MAX + 2}`));
}

// edit: rewording keeps its id and date; a subject another rule has takes its place
{
  let { rules } = add([], 'ending', 'end on faces', 1);
  ({ rules } = add(rules, 'zoom-blur', 'no zoom-blur', 2));
  const e = editTasteRule(rules, 'r1', { rule: 'end on the group, held' }) as TasteRule[];
  assert.equal(e.find((r) => r.id === 'r1')!.rule, 'end on the group, held');
  const merged = editTasteRule(rules, 'r1', { subject: 'zoom-blur' }) as TasteRule[];
  assert.deepEqual(merged.map((r) => r.id), ['r1']);
  assert.ok('error' in (editTasteRule(rules, 'nope', { rule: 'x' }) as object));
  assert.ok('error' in (editTasteRule(rules, 'r1', { rule: '' }) as object));
}

// disk: malformed entries dropped
assert.deepEqual(normalizeTaste({ rules: [{ id: 'a', subject: 'x', rule: 'y', date: '2026-11-29' }, { id: 'b', subject: 'x' }, null, { subject: 'x', rule: 'y', date: 'today' }] }).map((r) => r.id), ['a']);
assert.deepEqual(normalizeTaste('junk'), []);

// breaks: only negative rules, whole ids
{
  const rules = normalizeTaste([
    { id: '1', subject: 'zoom-blur', rule: 'no zoom-blur on climbing shots', date: '2026-11-29' },
    { id: '2', subject: 'punch-caps', rule: 'punch-caps on every shot of a promo', date: '2026-11-29' },
    { id: '3', subject: 'transitions', rule: 'never use whip-pans, they feel cheap', date: '2026-11-29' },
  ]);
  const hits = tasteBreaks(rules, ['zoom-blur', 'punch-caps', 'whip-pan', 'cut']);
  assert.deepEqual(hits.map((h) => [h.rule.id, h.id]), [['1', 'zoom-blur'], ['3', 'whip-pan']], 'praise is not a break; plural ids match');
  assert.deepEqual(tasteBreaks(rules, ['zoom']), [], 'zoom is not zoom-blur');
}
console.log('taste.verify ok');
