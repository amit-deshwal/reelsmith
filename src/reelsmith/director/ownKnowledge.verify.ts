// RS-1315: the director's own knowledge: parsed, held to what is settled, asked for when a reel sends people somewhere.
import assert from 'node:assert/strict';
import { factsOnScreen, factsReportLine, isVolatile, knowledgeFindings, knownNumbers, parseKnow, saysFact, sendsPeople } from './ownKnowledge';
import { checkTreatment, parseTreatment } from './treatment';

const story = 'Ghoradeshwar caves near Pune, our early morning trek. Make people want to go there this weekend. 25 seconds.';
const old = { fact: 'rock-cut Buddhist caves, about 2,000 years old', about: 'Ghoradeshwar', sure: true };
const fee = { fact: 'entry fee is Rs 40', about: 'Ghoradeshwar', sure: true };
const hazy = { fact: 'carved by monks of the Hinayana school', about: 'Ghoradeshwar', sure: false };

assert.equal(parseKnow(undefined), undefined, 'not sent');
assert.deepEqual(parseKnow([]), [], 'nothing known is an answer');
assert.deepEqual(parseKnow([{ fact: ' x ' }, 'junk', { about: 'y' }]), [{ fact: 'x', about: '', sure: false }], 'unsure unless said');

for (const v of ['entry fee is Rs 40', '₹50 a head', 'opens at 6 am', '45 minutes from Pune', 'call 98765 43210']) assert.ok(isVolatile(v), v);
for (const v of [old.fact, 'Kalsubai is 1,646 m high', 'the song is from Rang De Basanti (2006)', 'an open-air theatre']) assert.ok(!isVolatile(v), v);
assert.deepEqual([...knownNumbers([old, fee, { fact: '18 caves', about: '', sure: false }])], ['2000'], 'only settled numbers');

assert.ok(saysFact('*2,000* years old. we did push-ups.', old, story));
assert.ok(saysFact('Buddhist monks lived here', { ...old, fact: 'Buddhist monks lived in the cells' }, story));
assert.ok(!saysFact('Ghoradeshwar caves', old, story), 'the user\'s own words are not our fact');
assert.ok(!saysFact('Pune sleeps in. we didn\'t.', old, story));

assert.ok(sendsPeople(story));
for (const s of ['make a reel of our Ghorawadeshwar trek', 'we want to go back someday', 'Goa with the gang, 18 seconds']) assert.ok(!sendsPeople(s), s);

const parts = (line: string) => [{ line }, { line: 'your turn' }];
assert.match(knowledgeFindings({ story, parts: parts('x') })[0]!.issue, /no `know`/);
assert.match(knowledgeFindings({ story, know: [old], parts: parts('Pune sleeps in') })[0]!.issue, /tells them nothing/);
assert.deepEqual(knowledgeFindings({ story, know: [old], parts: parts('2,000 years old. still open.') }), []);
assert.deepEqual(knowledgeFindings({ story, know: [], parts: parts('Pune sleeps in') }), [], 'nothing known: nothing asked');
assert.match(knowledgeFindings({ story, know: [fee], parts: parts('just rs 40') })[0]!.issue, /must not be on screen/);
assert.match(knowledgeFindings({ story, know: [hazy], parts: parts('Hinayana monks carved it') })[0]!.issue, /not sure/);
assert.deepEqual(knowledgeFindings({ story: 'my words', quoteUser: true, parts: parts('x') }), []);

// through the treatment: a sure number passes the "numbers the user never gave" check, an unknown one does not
const treat = (line: string, know?: unknown) => {
  const parsed = parseTreatment({
    story, concepts: [{ name: 'a', idea: 'x' }, { name: 'b', idea: 'y' }], chosen: 0, tone: 'epic', signature: 's', ...(know ? { know } : {}),
    parts: [{ role: 'hook', beats: 4, move: 'zoom-punch', line, purpose: 'p' }, { role: 'build', beats: 8, move: 'cut', purpose: 'q' }, { role: 'ending', beats: 8, move: 'hold', purpose: 'r' }],
  });
  assert.ok(parsed.ok);
  return checkTreatment(parsed.treatment, { clips: [], fps: 30 }).map((f) => f.issue).join('\n');
};
assert.doesNotMatch(treat('2,000 years old. nobody here.', [old]), /numbers the user never gave/);
assert.match(treat('3,500 years old. nobody here.', [old]), /numbers the user never gave: 3,500/);

assert.deepEqual(factsOnScreen([old, fee], ['2,000 YEARS OLD'], story), ['Ghoradeshwar: rock-cut Buddhist caves, about 2,000 years old']);
const plan = { sections: [{ text: 'we went up' , params: { kicker: '2,000 years old' } }] };
assert.match(factsReportLine({ story, know: [old] }, plan), /REQUIRED last line.*please check: Ghoradeshwar/);
assert.equal(factsReportLine({ story, know: [old] }, { sections: [{ text: 'we went up' }] }), '');
assert.equal(factsReportLine(undefined, plan), '');
console.log('ownKnowledge ok');
