import assert from 'node:assert/strict';
import { endsFindings, refusing } from './refusals';
import type { PlanViolation } from './validatePlan';

type Rule = PlanViolation['rule'];
const v = (...rules: Rule[]) => rules.map((rule) => ({ rule }));
const left = (rules: Rule[], so: Parameters<typeof refusing>[1]) => refusing(v(...rules), so).map((x) => x.rule);
assert.deepEqual(left(['plain', 'length'], {}), ['plain', 'length']);
assert.deepEqual(left(['plain', 'ends'], { refusedRules: ['plain'], refusals: 1 }), ['ends'], 'each rule once');
assert.deepEqual(left(['ends', 'hook-words'], { refusedRules: ['plain', 'hook-behind'], refusals: 2 }), [], 'taste stops refusing after two');
assert.deepEqual(left(['hook-words', 'must-use'], { refusals: 5 }), ['must-use'], 'the brief does not');
assert.deepEqual(left(['length'], { userFix: true }), [], 'the user\'s own fix');
assert.deepEqual(left(['plain', 'ends'], { fixRound: true }), ['ends']);
// RS-1318: a wrong first picture that was built anyway is a finding, first in the review
const broken: PlanViolation[] = [{ rule: 'crop', sections: [2], issue: 'c', fix: 'f' }, { rule: 'ends', sections: [0], issue: 'the first picture is a view', fix: 'open on #1' }];
assert.deepEqual(endsFindings(broken).map((f) => f.section), [0]);
assert.match(endsFindings(broken)[0]!.fix, /^open on #1\. Name this/);
assert.deepEqual(endsFindings(broken, true), [], 'not on a fix the user asked for');
console.log('refusals.verify: ok');
