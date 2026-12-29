// Run: node --import tsx server/reelsmith/roadmap.verify.ts
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { answer, parse } from './roadmap.mjs';

const text = '# R\n### M1. One\n- [x] **RS-1 NEW: done thing.** Long body.\n- [ ] **RS-12 NEW: open thing.** Body\n  more\n### M12. Twelve\n- [ ] **RS-120: other.** glitch here\n';
const items = parse(text);
assert.deepEqual(items.map((x: { id: string; done: boolean; line: number }) => [x.id, x.done, x.line]), [['RS-1', true, 3], ['RS-12', false, 4], ['RS-120', false, 7]]);
assert.equal(answer(items, ['open']), 'M1. One\n[ ] line 4  RS-12 NEW: open thing.\n\nM12. Twelve\n[ ] line 7  RS-120: other.');
assert.doesNotMatch(answer(items, ['list', 'M1']), /RS-120/, 'M1 is not M12');
assert.match(answer(items, ['show', 'RS-12']), /Body\n {2}more/);
assert.match(answer(items, ['find', 'GLITCH']), /RS-120/);
assert.match(answer(items, ['show', 'RS-9']), /no item RS-9/);
const real = parse(readFileSync('ROADMAP.md', 'utf8'));
assert.ok(real.length > 100 && answer(real, ['open']).length < 24_000 && answer(real, ['list', 'M12']).length < 24_000, 'the real lists come back whole');
console.log('roadmap: ok');
