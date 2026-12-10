// Runs the text graphic's own code at a moment and reads the drawn markup.
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { TEXT_GRAPHIC_CODE } from './textGraphic';

const draw = (props: object, frame: number): string => {
  const make = new Function('React', 'useCurrentFrame', 'useVideoConfig', 'AbsoluteFill', `${TEXT_GRAPHIC_CODE}\nreturn DirectorText;`);
  const C = make(React, () => frame, () => ({ fps: 60 }), (p: any) => React.createElement('div', p));
  return renderToStaticMarkup(React.createElement(C, { item: { width: 1080, height: 1920, props } }));
};
const line = { text: 'The one class', preset: 'highlight', fontFamily: 'Inter', fontSize: 58, color: '#ffffff', accent: '#ffe14d', enter: 0.27, stagger: 0.108, exit: 0.35, total: 3.2 };
// per word or space: how far the stroke is drawn, and how visible the letters are
const parts = (html: string) => [...html.matchAll(/scaleX\(([\d.]+)\)[^>]*><\/span><span style="[^"]*opacity:([\d.]+)/g)].map((m) => [Number(m[1]), Number(m[2])]);

// the hook's marker line is whole at frame 0 (the Ghoradeshwar hook, 2026-12-10: dark words with no stroke on dark clothes)
assert.deepEqual(parts(draw({ ...line, firstIn: true }, 0)), Array(5).fill([1, 1]));
// a later line sweeps in, and no letter shows before its stroke
const mid = parts(draw(line, 10));
assert.equal(mid.length, 5);
assert.ok(mid[0]![0]! > 0.5 && mid[0]![1] === 1, JSON.stringify(mid));
assert.ok(parts(draw(line, 0)).every(([stroke, letters]) => stroke === 0 && letters === 0));
assert.ok(parts(draw(line, 120)).every(([stroke, letters]) => stroke === 1 && letters === 1));
console.log('textGraphic: ok');
