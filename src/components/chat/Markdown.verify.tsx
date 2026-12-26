// A chat message must not be parsed again while someone types: Markdown is memoised, and still draws the same markup.
import assert from 'node:assert/strict';
import { renderToStaticMarkup } from 'react-dom/server';
import { Markdown } from './Markdown';

assert.equal((Markdown as unknown as { $$typeof: symbol }).$$typeof, Symbol.for('react.memo'),
  'Markdown skips a render with the same text (40 long messages were parsed on every key)');
const html = renderToStaticMarkup(<Markdown text={'**bold** `code`\n\n- one\n- two\n\n[a](https://example.com)\n\n<b>raw</b>'} />);
assert.match(html, /<strong>bold<\/strong> <code>code<\/code>/);
assert.match(html, /<li>one<\/li>/);
assert.match(html, /<a href="https:\/\/example\.com" target="_blank" rel="noreferrer">a<\/a>/);
assert.doesNotMatch(html, /<b>raw/, 'raw HTML stays text');
assert.equal(renderToStaticMarkup(<Markdown text="" />), '');

console.log('Markdown.verify: ok');
