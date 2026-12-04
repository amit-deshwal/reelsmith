import assert from 'node:assert/strict';
import { combineVotes, JUDGE_CHECKS, JUDGE_RATINGS, SCHEMA, type JudgeAnswer } from './judge.mts';

const answer = (over: Partial<Record<string, string>>, scores: [number, number]): JudgeAnswer => ({
  ...Object.fromEntries(JUDGE_CHECKS.map((k) => [k, { verdict: over[k] ?? 'yes', evidence: `${k} ${over[k] ?? 'yes'}` }])),
  stopScroll: { score: scores[0], evidence: `stop ${scores[0]}` },
  watchToEnd: { score: scores[1], evidence: `watch ${scores[1]}` },
} as JudgeAnswer);

const r = combineVotes([
  answer({ tone: 'no', hookWords: 'no' }, [2, 3]),
  answer({ hookWords: 'no', mustShow: 'n/a' }, [4, 3]),
  answer({ mustShow: 'n/a', variety: 'no', ending: 'n/a' }, [3, 5]),
]);
assert.equal(r.checks.tone.verdict, 'yes'); // one flip is outvoted
assert.equal(r.checks.tone.votes, 'no, yes, yes');
assert.equal(r.checks.hookWords.verdict, 'no');
assert.equal(r.checks.hookWords.evidence, 'hookWords no'); // evidence from a vote that agrees
assert.equal(r.checks.mustShow.verdict, 'n/a');
assert.equal(r.checks.ending.verdict, 'yes');
assert.equal(r.ratings.stopScroll.score, 3); // median
assert.deepEqual(r.ratings.stopScroll.votes, [2, 3, 4]);
assert.equal(r.ratings.watchToEnd.evidence, 'watch 3');
// a three-way split cannot be called a pass
assert.equal(combineVotes([answer({ tone: 'yes' }, [3, 3]), answer({ tone: 'no' }, [3, 3]), answer({ tone: 'n/a' }, [3, 3])]).checks.tone.verdict, 'no');
assert.deepEqual(SCHEMA.required, [...JUDGE_CHECKS, ...JUDGE_RATINGS]);
console.log('directorEval judge votes: ok');
