// The other half of the agent eval: a coding agent (real `claude`) answering read-only questions about this repo, in a
// checkout that has the CLAUDE.md under test. It counts the calls that history shows going wrong: a result too large to
// come back, a zsh glob that matches nothing, any other failed call.
//   node --import tsx server/reelsmith/agentEval/coder.mts [--trials 3] [--parallel 6] [--roots baseline,work] [--cases id,id]
import { spawn } from 'node:child_process';
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const argv = process.argv.slice(2);
const opt = (n: string, d: string) => { const i = argv.indexOf(`--${n}`); return i < 0 ? d : argv[i + 1]!; };
const here = dirname(fileURLToPath(import.meta.url)), repo = resolve(here, '../../..');
const HOME = process.env.REELSMITH_AGENT_EVAL_DIR || join(homedir(), '.reelsmith', 'agent-eval');
interface Case { id: string; expect: string; prompt: string }
const wanted = opt('cases', 'all').split(',');
const cases = (JSON.parse(readFileSync(join(here, 'coder-cases.json'), 'utf8')) as Case[]).filter((c) => wanted.includes('all') || wanted.includes(c.id));
const roots = opt('roots', 'work').split(','), trials = Number(opt('trials', '3')), model = opt('model', 'claude-opus-5-5');
const out = join(HOME, 'runs', `${new Date().toISOString().slice(5, 16).replace(/[T:]/g, '-')}-coder-${opt('label', roots.join('-'))}`);
mkdirSync(out, { recursive: true });

type Kind = 'too-large' | 'glob' | 'failed';
/** What went wrong in one tool result, as the agent saw it. */
function trouble(text: string, isError: boolean): Kind | undefined {
  if (/Output too large \(|exceeds maximum allowed (tokens|size)|File content \(.*\) exceeds/.test(text.slice(0, 600))) return 'too-large';
  if (/no matches found: /.test(text)) return 'glob';
  return isError ? 'failed' : undefined;
}
interface Row { root: string; case: string; trial: number; score: number; pass: boolean; answered: boolean; troubles: string[]; turns: number; outputTokens: number; readChars: number; seconds: number }
const rows: Row[] = [];

async function run(c: Case, root: string, trial: number): Promise<void> {
  const cwd = root === 'work' ? repo : join(HOME, root), started = Date.now(), troubles: string[] = [];
  const child = spawn('claude', ['-p', c.prompt, '--output-format', 'stream-json', '--verbose', '--model', model, '--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}',
    '--allowedTools', 'Read Grep Glob Bash(grep:*) Bash(rg:*) Bash(ls:*) Bash(find:*) Bash(cat:*) Bash(head:*) Bash(tail:*) Bash(wc:*) Bash(cut:*) Bash(awk:*) Bash(sort:*) Bash(sed -n:*) Bash(git log:*) Bash(git show:*) Bash(git grep:*) Bash(git diff:*) Bash(node scripts/roadmap.mjs:*) Bash(node server/reelsmith/roadmap.mjs:*)', '--disallowedTools', 'Edit Write NotebookEdit Agent Task WebFetch WebSearch'], { cwd, env: process.env, stdio: ['ignore', 'pipe', 'ignore'] });
  const timer = setTimeout(() => child.kill(), 6 * 60_000);
  let answer = '', turns = 0, outputTokens = 0, readChars = 0;
  const asked = new Map<string, string>();
  for await (const line of createInterface({ input: child.stdout })) {
    let o: Record<string, any>;
    try { o = JSON.parse(line); } catch { continue; }
    appendFileSync(join(out, `${c.id}.${root}.${trial}.jsonl`), `${line}\n`);
    if (o.type === 'result') { answer = String(o.result ?? ''); turns = o.num_turns ?? 0; outputTokens = o.usage?.output_tokens ?? 0; }
    for (const b of Array.isArray(o.message?.content) ? o.message.content : []) {
      if (b.type === 'tool_use') asked.set(b.id, `${b.name} ${JSON.stringify(b.input).slice(0, 220)}`);
      if (b.type !== 'tool_result') continue;
      const text = typeof b.content === 'string' ? b.content : (b.content ?? []).map((x: { text?: string }) => x.text ?? '').join('');
      readChars += text.length;
      const kind = trouble(text, b.is_error === true);
      // a denied command is this harness's allow list, not the agent's mistake
      if (kind && !/requires approval|permission|can't be checked before it runs|^Brace expansion$/i.test(text.slice(0, 300))) troubles.push(`${kind}: ${asked.get(b.tool_use_id) ?? ''}`);
    }
  }
  clearTimeout(timer);
  const answered = new RegExp(c.expect).test(answer);
  const row: Row = { root, case: c.id, trial, answered, troubles, pass: answered && !troubles.length, score: answered ? Math.max(0, 100 - 25 * troubles.length) : 0, turns, outputTokens, readChars, seconds: Math.round((Date.now() - started) / 1000) };
  rows.push(row);
  writeFileSync(join(out, 'results.json'), JSON.stringify(rows, null, 1));
  console.log(`${row.pass ? 'PASS' : 'fail'} ${String(row.score).padStart(3)}  ${c.id} ${root} #${trial}  ${troubles.map((t) => t.slice(0, 130)).join(' | ') || '-'}  ${turns} turns, ${Math.round(readChars / 1000)}k read, ${row.seconds} s${answered ? '' : ', NOT ANSWERED'}`);
}
const queue = roots.flatMap((r) => cases.flatMap((c) => Array.from({ length: trials }, (_, i) => () => run(c, r, i + 1))));
await Promise.all(Array.from({ length: Number(opt('parallel', '6')) }, async () => { for (let job = queue.shift(); job; job = queue.shift()) await job(); }));
for (const r of roots) {
  const mine = rows.filter((x) => x.root === r), mean = (f: (x: Row) => number) => mine.reduce((a, x) => a + f(x), 0) / Math.max(1, mine.length);
  const count = (k: Kind) => mine.flatMap((x) => x.troubles).filter((t) => t.startsWith(k)).length;
  console.log(`\n${r}: score ${mean((x) => x.score).toFixed(0)}, clean ${mine.filter((x) => x.pass).length}/${mine.length}, too large ${count('too-large')}, glob ${count('glob')}, failed ${count('failed')}, ${mean((x) => x.turns).toFixed(1)} turns, ${mean((x) => x.readChars / 1000).toFixed(0)}k read, ${mean((x) => x.seconds).toFixed(0)} s`);
}
