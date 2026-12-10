import assert from 'node:assert/strict';
import { slopLine, slopViolations } from './slopCheck';

for (const l of ['Making memories', 'ADVENTURE *AWAITS*', 'Collecting memories', 'Good vibes only', "It's not just a trek, it's a feeling", 'Life is a journey']) assert.ok(slopLine(l), l);
for (const l of ['50 push-ups. At 7 am.', 'bro said easy hike', 'GOA WITH THE BOYS', 'FREEDOM', 'legs: dead. mood: *elite*', 'the best chai of my life', 'this was supposed to be fun']) assert.ok(!slopLine(l), l);

const plan = (sections: object[], o: object = {}): any => ({ sections, ...o });
const s = (text?: string, effects = 0) => ({ move: 'cut', ...(text ? { text } : {}), effects: Array.from({ length: effects }, () => ({ id: 'glitch' })) });
const v = slopViolations(plan([s('hook'), s('Memories for life')], { overlays: [{ text: 'good vibes only', from: 1, to: 1, style: 'caption' }] }), {});
assert.equal(v.length, 1);
assert.equal(v[0]!.rule, 'slop');
assert.deepEqual(v[0]!.sections, [1]);
assert.deepEqual(slopViolations(plan([s('Adventure awaits'), s('we got lost')]), {}), [], 'the hook is the hook rules\' job');
assert.deepEqual(slopViolations(plan([s('a'), s('Good vibes only')]), { story: 'end with "good vibes only"' }), [], 'their own words');
assert.deepEqual(slopViolations(plan([s('a'), s('Good vibes only')]), { quoteUser: true }), []);
assert.deepEqual(slopViolations(plan([s('a'), s('Good vibes only')], { shotList: true }), {}), []);
assert.match(slopViolations(plan([s('', 2), s('', 3), s('', 2), s()]), {})[0]!.issue, /3 of 4 sections/);
assert.deepEqual(slopViolations(plan([s('', 2), s('', 3), s(), s()]), {}), []);
console.log('slopCheck: ok');
