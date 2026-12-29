// ROADMAP.md in pieces an agent can read: its lines run to 9,000 characters, and coding agents lost a call to "Output too
// large" on it in 31 sessions before 2026-12-29 (server/reelsmith/agentEval).
//   node server/reelsmith/roadmap.mjs open | list M13 | show RS-1330 [RS-...] | find <word>
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const MAX = 24_000;
const ID = /^RS-\d+/i;

export function parse(text) {
  const items = [];
  let part = '';
  for (const [i, line] of text.split('\n').entries()) {
    if (/^#{2,3} /.test(line)) part = line.replace(/^#+ /, '');
    const m = /^- \[( |x)\] (.*)$/i.exec(line);
    if (!m) { if (/^\s+\S/.test(line) && items.length && items.at(-1).last === i) { items.at(-1).body += `\n${line}`; items.at(-1).last = i + 1; } continue; }
    const body = m[2], bold = /^\*\*(.+?)\*\*/.exec(body), title = (bold ? bold[1] : body).replace(/\s+/g, ' ');
    items.push({ line: i + 1, last: i + 1, part, done: m[1] !== ' ', id: /RS-\d+[a-z]?/i.exec(title)?.[0] ?? '', title: title.length > 160 ? `${title.slice(0, 157)}...` : title, body });
  }
  return items;
}
const row = (x) => `${x.done ? '[x]' : '[ ]'} line ${x.line}  ${x.title}`;
const grouped = (items) => { let part = ''; return items.flatMap((x) => (x.part === part ? [row(x)] : [`\n${(part = x.part)}`, row(x)])).join('\n').trim(); };

export function answer(items, [cmd, ...args]) {
  if (cmd === 'open') return grouped(items.filter((x) => !x.done));
  if (cmd === 'list' && args[0]) return grouped(items.filter((x) => x.part.toLowerCase().startsWith(args[0].toLowerCase()) && !/\d/.test(x.part[args[0].length] ?? ''))) || `no milestone ${args[0]}`;
  if (cmd === 'find' && args.length) { const w = args.join(' ').toLowerCase(); return grouped(items.filter((x) => x.body.toLowerCase().includes(w))) || `nothing mentions "${args.join(' ')}"`; }
  if (cmd === 'show' && args.length) return args.map((id) => { const own = items.filter((x) => (ID.test(id) ? x.id.toLowerCase() === id.toLowerCase() : x.line === Number(id))); return own.length ? own.map((x) => `${x.part}\n${x.done ? '[x]' : '[ ]'} line ${x.line}\n${x.body}`).join('\n\n') : `no item ${id}`; }).join('\n\n');
  return 'usage: roadmap.mjs open | list M13 | show RS-1330 [RS-...] | find <word>';
}
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const out = answer(parse(readFileSync(new URL('../../ROADMAP.md', import.meta.url), 'utf8')), process.argv.slice(2));
  console.log(out.length > MAX ? `${out.slice(0, MAX)}\n... cut at ${MAX} characters: ask for fewer items` : out);
}
