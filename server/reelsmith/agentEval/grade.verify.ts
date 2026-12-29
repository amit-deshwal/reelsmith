// Run: node --import tsx server/reelsmith/agentEval/grade.verify.ts
import assert from 'node:assert/strict';
import { errorOf, grade, rulesIn } from './grade';

const call = (tool: string, error?: string) => ({ tool, args: {}, ms: 1, ...(error ? { error } : {}) });
const refused = 'The plan breaks 2 rules; nothing was built. [crop] landscape shots of #7 | [ends] the first picture is a view. Fix them';
assert.deepEqual(rulesIn(refused), ['crop', 'ends']);
assert.deepEqual(rulesIn('image 1 [2] shows [3]'), [], 'a sheet cell is not a rule');
assert.equal(errorOf({ ok: true, notes: ['[transition] dropped'] }), undefined);
assert.equal(errorOf({ outcome: 'rejected', message: 'no' }), 'no');

const clean = grade({ calls: [call('reels_director_options'), call('reels_director_build')], finalBreaks: [] });
assert.deepEqual([clean.pass, clean.score, clean.builds], [true, 100, 1]);
const once = grade({ calls: [call('reels_director_build', refused), call('reels_director_build')], finalBreaks: [] });
assert.deepEqual([once.pass, once.score, once.refusals], [false, 82, [['crop', 'ends']]]);
// a version that dropped the rule lets the plan through, and the baseline still sees the break
const loosened = grade({ calls: [call('reels_director_build')], finalBreaks: ['ends'] });
assert.deepEqual([loosened.pass, loosened.score], [false, 90]);
const nothing = grade({ calls: [call('reels_director_build', refused)] });
assert.deepEqual([nothing.pass, nothing.score], [false, 0]);
console.log('agent eval grade: ok');
