// RS-1243: Kino-style captions: capitals word by word, the starred word boxed, a small tag above.
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { punchCaps, punchLines, punchSize, punchWords } from './punchCaps';
import { prepareTemplate } from '../../template-host';
import { PUNCH_CAPS_CODE } from './punchCaps';

assert.deepEqual(punchWords('stop wasting your *weekends* in Pune.'), [[
  { w: 'STOP', hi: false }, { w: 'WASTING', hi: false }, { w: 'YOUR', hi: false }, { w: 'WEEKENDS', hi: true }, { w: 'IN', hi: false }, { w: 'PUNE.', hi: false },
]]);
assert.deepEqual(punchWords('LEGS: DEAD. / MOOD: *ELITE*.').map((l) => l.map((x) => `${x.w}${x.hi ? '*' : ''}`).join(' ')), ['LEGS: DEAD.', 'MOOD: ELITE.*']);
// lines wrap greedily unless the writer broke them
assert.equal(punchLines('STOP WASTING YOUR *WEEKENDS* IN PUNE.', 8).length, 3);
assert.equal(punchLines('A / B', 100).length, 2);
// a break after a sentence beats a fuller first line (the agent's "NO MARKUP. NO / PROFIT." of 2026-11-02)
const text = (ls: ReturnType<typeof punchLines>) => ls.map((l) => l.map((x) => x.w).join(' '));
assert.deepEqual(text(punchLines('NO MARKUP. NO *PROFIT*.', 6.5)), ['NO MARKUP.', 'NO PROFIT.']);
assert.deepEqual(text(punchLines('THEN YOU GET *THIS* VIEW.', 7)), ['THEN YOU GET', 'THIS VIEW.']);
assert.deepEqual(text(punchLines('*CLIMB.*', 7)), ['CLIMB.']);
// the longest line fits 88% of a 1080 frame
const lines = punchLines('NO AGENCY. NO *MARKUP*. NO PROFIT.', 7);
assert.ok(punchSize(lines, 1080, 1920, 1) <= 1080 * 0.13 && punchSize(lines, 1080, 1920, 1) >= 36);

// the build: one motion graphic with the words' start times inside the section, the kicker and the words for the lint
const emitted: any[] = [];
punchCaps.build({
  W: 1080, H: 1920, fps: 30, start: 30, end: 90, beats: 4, beatFrame: (b: number) => 30 + Math.round(b * 15), seed: 1,
  text: 'DO *THIS* INSTEAD.', params: { kicker: '5:48 AM' }, id: (...p) => p.join('-'), lane: () => 'T1', emit: (a) => emitted.push(a), warn: () => {},
});
const item = emitted[0].item;
assert.equal(item.kind, 'motion-graphic');
assert.equal(item.props.kicker, '5:48 AM');
assert.equal(item.props.text.replace(/\n/g, ' '), 'DO THIS INSTEAD.');
assert.equal(item.props.starts.length, 3);
assert.ok(item.props.starts.every((s: number, i: number, a: number[]) => s >= 0 && (i === 0 || s > a[i - 1]!)) && item.props.starts.at(-1) < 1.2, `${item.props.starts}`);
await prepareTemplate(PUNCH_CAPS_CODE);

// the line that starts the reel has its first word whole on frame 0 (what a scroller sees); the rest still pop, and a later line pops from its first
{
  const make = new Function('React', 'useCurrentFrame', 'useVideoConfig', 'AbsoluteFill', `${PUNCH_CAPS_CODE}\nreturn PunchCaps;`);
  const shown = (start: number, frame: number) => {
    const out: any[] = [];
    punchCaps.build({ W: 1080, H: 1920, fps: 30, start, end: start + 60, beats: 4, beatFrame: (b: number) => start + Math.round(b * 15), seed: 1,
      text: 'DO *THIS* INSTEAD.', params: {}, id: (...p) => p.join('-'), lane: () => 'T1', emit: (a) => out.push(a), warn: () => {} });
    const C = make(React, () => frame, () => ({ fps: 30 }), (p: any) => React.createElement('div', p));
    const html = renderToStaticMarkup(React.createElement(C, { item: out[0].item }));
    return [...html.matchAll(/scale\(([\d.]+)\);opacity:([\d.]+)/g)].map((m) => [Number(m[1]), Number(m[2])]);
  };
  assert.deepEqual(shown(0, 0), [[1, 1], [0, 0], [0, 0]]);
  assert.equal(shown(30, 0)[0]![1], 0, 'a later line pops in');
  assert.deepEqual(shown(0, 50), [[1, 1], [1, 1], [1, 1]]);
}
console.log('punchCaps.verify: ok');
// RS-1316: a starred phrase is boxed whole; a lone star marks nothing
{
  const hi = (t: string) => punchWords(t).flat().filter((w) => w.hi).map((w) => w.w).join(' ');
  assert.equal(hi('YOUR TURN. *THIS WEEKEND*.'), 'THIS WEEKEND.');
  assert.equal(hi('PUSH-UPS AT THE TOP. / *BY CHOICE*'), 'BY CHOICE');
  assert.equal(hi('*2,300+* strangers. one *gang*'), '2,300+ GANG');
  assert.equal(hi('5 * 3 days'), '');
}
