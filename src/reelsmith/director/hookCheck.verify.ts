import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { BAIT, baitFinding, hookFinding, scoreHook } from './hookCheck';
import { CTA_ASKS, CTA_CARD_CODE } from './graphicsPromo';

// the five shapes the skill teaches all pass
for (const line of ['bro said easy hike', 'bro said: easy hike', 'then you get THIS view', 'worth waking up at 4 am?', '2,300 strangers. one trek gang', '4:12 am']) {
  const s = scoreHook(line)!;
  assert.ok(s.score >= 4, `${line}: ${s.score} (misses ${s.missed.join(', ')})`);
  assert.equal(hookFinding(line, ''), undefined, line);
}
// a promo hook that names the club from the brand kit speaks to someone
assert.ok(scoreHook("Pune's easiest weekend trek", 'Pune Trekkers: weekend treks from Pune')!.passed.includes('addressed'));

// poster aphorisms are sent back with what they miss
for (const line of ['Collecting memories, not things', 'Life is a beautiful journey', 'Where the mountains meet the sky', 'Adventure awaits']) {
  const f = hookFinding(line, 'Torna trek with the gang');
  assert.ok(f && /scores [0-3]\/5/.test(f.issue) && /texted/.test(f.issue), `${line}: ${f?.issue}`);
  assert.match(f!.fix, /friend would text/);
}
// a long line fails the glance test
assert.ok(scoreHook('we woke up so early in the morning to climb this big mountain')!.missed.includes('glance'));
// Devanagari is not judged by English word lists
assert.equal(scoreHook('भाई ने बोला आसान है'), undefined);
assert.equal(hookFinding(undefined, 'x'), undefined);

// bait in a line
for (const line of ['TAG A FRIEND WHO NEEDS THIS', 'comment below if you agree', 'Comment "TREK" for the link', 'like if you would go']) assert.ok(BAIT.test(line), line);
for (const line of ['bro said easy hike', 'dates in bio', 'the comments were right', 'a tag on the bag']) assert.ok(!BAIT.test(line), line);
assert.match(baitFinding([undefined, 'TAG A FRIEND WHO NEEDS THIS'])!.issue, /part 1/);
assert.equal(baitFinding(['ok', undefined]), undefined);

// no end-card ask says tag or comment, and a saved reel's old 'save-tag' still renders a line
for (const [id, text] of Object.entries(CTA_ASKS)) assert.ok(!/\btag\b|comment/i.test(text) && !BAIT.test(text), `${id}: ${text}`);
assert.ok(!('save-tag' in CTA_ASKS));
assert.match(CTA_CARD_CODE, /"save-tag":"save"/);

// the skill and the brand kit's hint name no bait ask
const skill = readFileSync(new URL('../../agent/skills/reels-director/SKILL.md', import.meta.url), 'utf8');
const promo = readFileSync(new URL('../../agent/skills/reels-director/references/promo.md', import.meta.url), 'utf8');
const brand = readFileSync(new URL('../../../shared/reelsmith/brandKit.ts', import.meta.url), 'utf8');
for (const [name, text] of [['SKILL.md', skill], ['promo.md', promo], ['brandKit.ts', brand]] as const) assert.ok(!/save-tag|TAG A FRIEND/.test(text), name);
assert.ok(Buffer.byteLength(skill) < 25_000, `SKILL.md is ${Buffer.byteLength(skill)} bytes (the CLI truncates big skills)`);

console.log('hookCheck: ok');
