import assert from 'node:assert/strict';
import { fixRound, needsRebuild } from './directorRepairTools';

for (const yes of [
  'u missed some of my videos, include them too',
  'feel free to make reel 35 seconds but include them too',
  'add the rest of my clips',
  'use all my clips',
  'make it longer',
]) assert.equal(needsRebuild(yes), true, yes);
for (const no of [
  'slower ending',
  'make the freeze on the jump 2 seconds',
  'add a title over the pool clip',
  'make the title bigger',
  'swap the clip in section 3 for the pool jump',
  'the second line should say 3 days',
  'more royal',
]) assert.equal(needsRebuild(no), false, no);
// fix rounds: the agent's own rounds count up; each change the user asks for starts again at 1
assert.equal(fixRound(undefined, undefined, [{ evidence: 'image 2 [3]: the slam prints its asterisks' }]), 1);
assert.equal(fixRound(2, undefined, [{ evidence: 'review: two songs at once' }]), 3);
assert.equal(fixRound(4, 'the new transitions are so basic', []), 1);
assert.equal(fixRound(4, undefined, [{ evidence: "user: the shot at 0:04 is just the car's steering wheel" }]), 1);
assert.equal(fixRound(4, '   ', [{ evidence: 'frame 3: a userless corner' }]), 5);
console.log('needsRebuild.verify: ok');
