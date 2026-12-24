// RS-1311: the treatment's one idea: not the brief read back, a turn that can be seen, a payoff kept in the reel.
import assert from 'node:assert/strict';
import { changesOnScreen, closingLineLost, genericIdea, parseSpine, payoffLost, spineFinding } from './ideaCheck';
import type { ShotLogClip } from './shotLog';

const goa = 'Goa trip with the boys: the red Thar road trip, beach cafes and the sea, pool jumps, and clubbing all night.';
// how the three runs of 2026-12-22 would have said it, against ideas that hold
assert.equal(genericIdea('The club at 4:24 am, back to the red Thar, the cafes and the sea, the pool jump, then the club', goa), 'itinerary');
assert.equal(genericIdea('An epic Goa trip full of energy and memories with the boys', goa), 'empty');
for (const ok of [
  'Four grown men promise one quiet beach day, and the song keeps asking what time it is',
  'the red Thar, the cafes and the pool were all supposed to be the plan, until somebody found the club',
  'Everyone fell asleep somewhere: every nap is caught on camera',
]) assert.equal(genericIdea(ok, goa), undefined, ok);
assert.equal(genericIdea('bro swore it was easy, and every shot proves him wrong until the summit', 'bro lied to me that it would be easy hike'), undefined);
assert.equal(genericIdea('Masti Ki Paathshala means school of fun, so the trek is a timetable', 'Sunday trek with our group, sunrise, workout, caves'), undefined);

assert.deepEqual(parseSpine({ idea: ' x ', turn: { part: 2, what: 'y' }, payoff: 'z' }), { idea: 'x', turn: { part: 2, what: 'y' } });
assert.equal(parseSpine('x'), undefined);

const clip = (n: number, filmedAt?: string, luma?: number): ShotLogClip => ({ n, kind: 'video', seconds: 20, ...(filmedAt ? { filmedAt } : {}), ...(luma !== undefined ? { features: { assetId: `${n}`, dHash: '0', windows: [], color: { r: luma, g: luma, b: luma } } } : {}) });
const clips = [clip(1, 'day 1 · 2:43 pm', 0.5), clip(2, 'day 1 · 3:07 pm', 0.5), clip(3, 'day 2 · 4:24 am', 0.1)];
const part = (role: string, beats: number, refs: string[], line?: string) => ({ role, beats, move: 'cut', clips: refs, ...(line ? { line } : {}) });
assert.equal(changesOnScreen(part('a', 4, ['#1']), part('b', 4, ['#2']), clips), false, 'the same afternoon at the same pace');
assert.equal(changesOnScreen(part('a', 4, ['#1']), part('b', 4, ['#3']), clips), true, 'day to night');
assert.equal(changesOnScreen(part('a', 8, ['#1']), part('b', 4, ['#2']), clips), true, 'a held shot, then a quick one');
assert.equal(changesOnScreen(part('a', 4, ['#1']), part('b', 4, []), clips), true, 'nothing to compare');

const parts = [part('hook', 4, ['#1']), part('build', 4, ['#2']), part('drop', 4, ['#3']), part('ending', 8, ['#1@9'], 'SAME *TIME* TOMORROW?')];
const spine = { idea: 'nobody was supposed to stay out past nine', turn: { part: 2, what: 'day becomes night' }, payoff: { part: 3, what: 'and they would do it again' } };
const f = (s?: object, tone = 'hype') => spineFinding({ story: goa, tone, parts, ...(s ? { spine: s as never } : {}) }, clips)?.issue;
assert.equal(f(spine), undefined);
assert.match(f()!, /no spine/);
assert.match(f({ ...spine, idea: 'the Thar, the cafes, the sea and the club' })!, /list read back/);
assert.match(f({ ...spine, turn: undefined })!, /never turns/);
assert.match(f({ ...spine, turn: { part: 1, what: 'x' } })!, /looks and moves like part 0/);
assert.match(f({ ...spine, payoff: { part: 1, what: 'x' } })!, /before the turn/);
assert.match(f({ ...spine, payoff: undefined })!, /missing/);
// calm stays calm: no twist is asked of it
assert.equal(f(undefined, 'calm'), undefined);
assert.equal(f({ idea: 'the tide keeps the hours here' }, 'calm'), undefined);
assert.equal(f({ idea: 'the Thar, the cafes, the sea and the club, in the order they remember them' }, 'calm'), undefined);

// the plan keeps the payoff: its shot or its line near the end
const num = (r: string) => Number(/^#(\d+)/.exec(r)![1]);
const plan = (last: object) => ({ sections: [{ clips: ['#1'] }, { clips: ['#2'] }, { clips: ['#3'] }, last] });
assert.equal(payoffLost({ spine, parts }, plan({ clips: ['#1@8'] }), num), undefined);
assert.equal(payoffLost({ spine, parts }, plan({ clips: ['#2'], text: 'SAME TIME TOMORROW?' }), num), undefined);
assert.match(payoffLost({ spine, parts }, plan({ clips: ['#2'] }), num)!.issue, /not in the end of the reel/);
assert.equal(payoffLost({ parts }, plan({ clips: ['#2'] }), num), undefined);
// RS-1318: the closing line of the treatment is not dropped in the plan
{
  const t = { parts: [{ line: 'hook' }, { line: 'Same gang. Next trek?' }] };
  const p = (last: object, extra: object = {}) => ({ sections: [{ text: 'hook' }, last], ...extra });
  assert.match(closingLineLost(t, p({}))!.issue, /Same gang/);
  assert.equal(closingLineLost(t, p({ text: 'next one?' })), undefined, 'reworded is fine');
  assert.equal(closingLineLost(t, p({}, { overlays: [{ from: 0, to: 1 }] })), undefined, 'an overlay runs over the end');
  assert.match(closingLineLost(t, p({}, { overlays: [{ from: 0, to: 0 }] }))!.issue, /without words/);
  assert.equal(closingLineLost(t, p({}, { graphics: [{ from: 1, text: 'bro: chill' }] })), undefined);
  assert.equal(closingLineLost({ parts: [{ line: 'hook' }, {}] }, p({})), undefined, 'none was planned');
}
console.log('ideaCheck.verify ok');
