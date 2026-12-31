// The agent eval: real briefs, the user's own `claude` CLI launched as the app launches it, and the real editor tools on
// an in-memory editor. See README.md.
//   node --import tsx server/reelsmith/agentEval/run.mts [--cases id,id|tune|held-out|all] [--trials 3] [--parallel 6]
//     [--variants baseline,work] [--label name] [--model id] [--full] [--minutes 12] [--fresh]
import { spawn } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { appendFileSync, createWriteStream, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer as httpServer } from 'node:http';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { holdHeavyLock } from '../heavyLock.mjs';
import { HOME, limiter, loadWorld, settings, type World } from './world.mts';
import { loadVariant, type Editor, type Variant } from './variant.mts';
import { SECTIONS_LINE } from '../../../src/reelsmith/director/directorPrompt.ts';
import { errorOf, grade, type ToolCall, type Trial } from './grade.ts';

interface Case { id: string; world: string; path: 'sections' | 'current'; set: string; seen?: string; story: string }
const argv = process.argv.slice(2);
const opt = (n: string, d: string) => { const i = argv.indexOf(`--${n}`); return i < 0 ? d : argv[i + 1]!; };
const has = (n: string) => argv.includes(`--${n}`);
const here = dirname(fileURLToPath(import.meta.url)), repo = resolve(here, '../../..');
const all = JSON.parse(readFileSync(join(here, 'cases.json'), 'utf8')) as Case[];
const pick = opt('cases', 'tune').split(',');
const cases = all.filter((c) => pick.includes('all') || pick.includes(c.id) || pick.includes(c.set));
const trials = Number(opt('trials', '3')), parallel = Number(opt('parallel', '6')), model = opt('model', 'claude-opus-5-5'), minutes = Number(opt('minutes', '12')), full = has('full');
const baselineRoot = join(HOME, 'baseline');
if (!existsSync(join(baselineRoot, 'package.json'))) throw new Error(`no baseline checkout at ${baselineRoot}: see README.md`);
const names = opt('variants', 'work').split(',');
const out = join(HOME, 'runs', `${new Date().toISOString().slice(5, 16).replace(/[T:]/g, '-')}-${opt('label', names.join('-'))}`);
mkdirSync(out, { recursive: true });

settings.copies = full;
await holdHeavyLock('agent eval');
const variants = new Map<string, Variant>();
for (const n of new Set([...names, 'baseline'])) variants.set(n, await loadVariant(n, n === 'baseline' ? baselineRoot : n === 'work' ? repo : join(HOME, n), has('fresh') && n !== 'baseline'));
const baseline = variants.get('baseline')!;
const worlds = new Map<string, World>([...new Set(cases.map((c) => c.world))].map((w) => [w, loadWorld(w)]));

// ---- one MCP server for all trials: each has its own path, editor and session ----
interface Live { v: Variant; ed: Editor; id: string; calls: ToolCall[]; session?: string; built: () => void; transports: Map<string, StreamableHTTPServerTransport>; log: (o: unknown) => void }
const live = new Map<string, Live>();
const token = randomBytes(24).toString('hex');
const now = () => new Date().toISOString();

async function callTool(t: Live, tool: string, raw: Record<string, unknown>): Promise<unknown> {
  if (tool === 'target_project') {
    return raw.projectId === t.id ? { ok: true, bindingMode: 'browser', binding: { projectId: t.id, editorInstanceId: 'eval', baseRevision: 'v3-eval', ownershipEpoch: 1 }, editorUrl: `http://localhost:5199/#/editor/${t.id}` } : { error: `no project ${String(raw.projectId)}` };
  }
  const session = (extra: object) => ({ editSessionId: t.session, clientName: 'Claude', approvalMode: 'auto', baseRevision: 'v3-eval', stale: false, editorUrl: `http://localhost:5199/#/editor/${t.id}`, updatedAt: now(), ...extra });
  if (tool === 'begin_edit_session') { t.session ??= randomUUID(); return session({ status: 'drafting', operationCount: 0 }); }
  if (tool === 'get_edit_session') return session({ status: t.session ? 'drafting' : 'none' });
  if (tool === 'review_edit_session') { const r = session({ status: 'applied', operationCount: t.calls.length }); t.session = undefined; return r; }
  if (tool === 'discard_edit_session') { const r = session({ status: 'discarded' }); t.session = undefined; return r; }
  if (tool === 'openchatcut_status') return { connectedProjectIds: [t.id], binding: { projectId: t.id } };
  return t.v.call(tool, t.v.validate(tool, raw), t.ed);
}

function mcpFor(t: Live): Server {
  const server = new Server({ name: 'openchatcut', version: '1.0.0' }, { capabilities: { tools: { listChanged: true } }, instructions: t.v.mcp.instructions });
  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: t.v.tools() }));
  server.setRequestHandler(CallToolRequestSchema, async (req) => {
    const tool = req.params.name, args = (req.params.arguments ?? {}) as Record<string, unknown>, from = Date.now();
    const seen: ToolCall = { tool, args, ms: 0 };
    t.calls.push(seen);
    try {
      const result = t.v.mcp.project(await callTool(t, tool, structuredClone(args)), tool);
      seen.ms = Date.now() - from;
      const r = result as Record<string, unknown>;
      const error = errorOf(result);
      if (error) seen.error = error;
      if (typeof r?.building === 'string' || typeof r?.watching === 'string') seen.waiting = true;
      t.log({ tool, ms: seen.ms, args, result: JSON.stringify(t.v.mcp.structured(result)).slice(0, 20_000) });
      if (!full && !error && !seen.waiting && (tool === 'reels_director_build' || tool === 'reels_shots_build')) setTimeout(t.built, 50);
      return { content: t.v.mcp.content(result), structuredContent: t.v.mcp.structured(result) };
    } catch (e) {
      const result = t.v.mcp.error(e);
      seen.ms = Date.now() - from; seen.error = result.message;
      t.log({ tool, ms: seen.ms, args, thrown: e instanceof Error ? e.stack?.slice(0, 1500) : String(e) });
      return { isError: true, content: t.v.mcp.content(result), structuredContent: result };
    }
  });
  return server;
}
const http = httpServer((req, res) => void (async () => {
  const t = live.get((req.url ?? '').split('/').pop()!);
  if (!t || req.headers.authorization !== `Bearer ${token}`) { res.writeHead(404).end(); return; }
  const sid = req.headers['mcp-session-id'] as string | undefined;
  let transport = sid ? t.transports.get(sid) : undefined;
  if (!transport) {
    if (sid) { res.writeHead(404).end(); return; }
    transport = new StreamableHTTPServerTransport({ sessionIdGenerator: () => randomUUID(), onsessioninitialized: (s) => { t.transports.set(s, transport!); } });
    await mcpFor(t).connect(transport as never);
  }
  await transport.handleRequest(req, res);
})().catch((e) => { console.error(e); if (!res.headersSent) res.writeHead(500).end(); }));
http.requestTimeout = 0; http.timeout = 0;
await new Promise<void>((r) => { http.listen(0, '127.0.0.1', r); });
const port = (http.address() as { port: number }).port;

/** The built plan judged by the frozen version: its own stage 1 and treatment, then its plan check. */
async function baselineBreaks(t: Live, world: World): Promise<string[] | undefined> {
  const plan = t.v.session(t.id)?.lastBuild?.plan;
  const shots = t.calls.some((c) => c.tool === 'reels_shots_build' && !c.error && !c.waiting);
  if (!plan) return shots ? [] : undefined; // the shot plan has its own checks and no section rules
  const id = `${t.id}-judge`, ed = baseline.editor(id, world);
  for (const tool of ['reels_director_options', 'reels_director_treatment']) {
    const c = [...t.calls].reverse().find((x) => x.tool === tool && !x.error);
    if (!c) continue;
    const { editSessionId: _s, editorProjectId: _p, ...args } = c.args;
    let r = await baseline.call(tool, args, ed) as Record<string, unknown>;
    for (let i = 0; i < 20 && r.watching; i++) r = await baseline.call(tool, args, ed) as Record<string, unknown>;
  }
  const r = await baseline.call('reels_validate_plan', { plan: structuredClone(plan) }, ed) as { violations?: Array<{ rule: string; fix: string }>; problems?: string[] };
  // a rule the baseline's own advice cannot meet is not the agent's break: hook-posed sent the trek runs to a clip that
  // hook-behind or ends refuses. Each full-frame opener it names is tried in the same plan; none passing, it does not count.
  const posed = (r.violations ?? []).find((v) => v.rule === 'hook-posed');
  let unmeetable = false;
  if (posed) {
    const advice = [...posed.fix.matchAll(/(#\d+(?:@[\d.]+)?)( \(small)?/g)].filter((m) => !m[2]).map((m) => m[1]!);
    const works = await Promise.all(advice.map(async (ref) => {
      const p = structuredClone(plan) as { sections: Array<{ clips?: string[] }> };
      p.sections[0]!.clips = [ref, ...(p.sections[0]!.clips ?? []).slice(1)];
      const again = await baseline.call('reels_validate_plan', { plan: p }, ed) as { violations?: Array<{ rule: string; issue: string }> };
      return !(again.violations ?? []).some((v) => v.rule === 'hook-behind' || (v.rule === 'ends' && v.issue.startsWith('the first picture')));
    }));
    unmeetable = !works.some(Boolean);
  }
  t.log({ judge: r, ...(unmeetable ? { unmeetable: posed!.fix } : {}) });
  return [...new Set([...(r.violations ?? []).filter((v) => !(unmeetable && v.rule === 'hook-posed')).map((v) => v.rule), ...(r.problems?.length ? ['invalid'] : [])])];
}

let limited = '';
async function runTrial(c: Case, v: Variant, trial: number): Promise<void> {
  if (limited) return;
  const id = randomUUID(), key = randomUUID(), world = worlds.get(c.world)!, stem = join(out, `${c.id}.${v.name}.${trial}`);
  const ed = v.editor(id, world), started = Date.now();
  const log = createWriteStream(`${stem}.tools.jsonl`), stream = createWriteStream(`${stem}.cli.jsonl`);
  let stopped: Trial['stopped'] = 'finished', child: ReturnType<typeof spawn> | undefined;
  const stop = (why: Trial['stopped']) => { if (stopped === 'finished') stopped = why; child?.kill(); };
  const t: Live = { v, ed, id, calls: [], built: () => stop('built'), transports: new Map(), log: (o) => log.write(`${JSON.stringify(o)}\n`) };
  live.set(key, t);
  const cwd = mkdtempSync(join(tmpdir(), 'rs-agent-eval-'));
  const songs = world.assets.filter((a) => a.kind === 'audio').length;
  // the Director box's message; "sections" leaves out the line of 2026-12-25 that sends trips to the shot plan
  // (since 2027-01-01 the message names one path a line: "sections" gets the sections line in its place)
  const story = v.directorPrompt(c.story, '9:16', songs).split('\n').filter((l) => c.path === 'current' || !l.startsWith('Unless my story is calm')).map((l) => (c.path !== 'current' && l.startsWith('Take one path') ? SECTIONS_LINE : l)).join('\n');
  const prompt = `USER:\n${story}`, system = `${v.cli.runtimeRules}\n\n${v.systemPrompt(ed, id)}`;
  writeFileSync(join(cwd, 'system.txt'), system);
  if (trial === 1) writeFileSync(`${stem}.system.txt`, `${system}\n\n=== PROMPT ===\n${prompt}`);
  writeFileSync(join(cwd, 'mcp.json'), JSON.stringify({ mcpServers: { 'openchatcut-builtin': { type: 'http', url: `http://127.0.0.1:${port}/mcp/${key}`, headers: { Authorization: `Bearer ${token}` } } } }));
  const args = ['-p', prompt, '--output-format', 'stream-json', '--include-partial-messages', '--verbose', '--mcp-config', join(cwd, 'mcp.json'), '--strict-mcp-config', '--allowedTools', 'mcp__openchatcut-builtin__*', '--disallowedTools', v.cli.denied, '--restricted', '--permission-prompts', 'none', '--append-system-prompt-file', join(cwd, 'system.txt'), '--model', model, '--effort', opt('effort', 'high')];
  const usage = new Map<string, number>();
  let final = '', stderr = '';
  try {
    child = spawn('claude', args, { cwd, env: v.cli.env(process.env), stdio: ['pipe', 'pipe', 'pipe'] });
    child.stdin!.end();
    child.stderr!.on('data', (d: Buffer) => { stderr = (stderr + d.toString()).slice(-2000); });
    const exited = new Promise<number | null>((r) => { child!.once('exit', r); child!.once('error', () => r(-1)); });
    const timer = setTimeout(() => stop('timeout'), minutes * 60_000);
    for await (const line of createInterface({ input: child.stdout! })) {
      let o: Record<string, any>;
      try { o = JSON.parse(line); } catch { continue; }
      if (o.type === 'stream_event') { if (o.event?.type === 'message_delta' && o.event.usage) usage.set(`d${usage.size}`, o.event.usage.output_tokens ?? 0); continue; }
      stream.write(`${line}\n`);
      if (o.type === 'result') { final = String(o.result ?? ''); if (o.is_error) stopped = 'cli-error'; }
      if (o.type === 'rate_limit_event' && o.rate_limit_info?.status === 'rejected') limited = 'the subscription limit is reached';
    }
    await exited;
    clearTimeout(timer);
    if (/usage limit|hit your limit|limit reached/i.test(final + stderr) && stopped !== 'built') limited = final || stderr;
    if (limited) stopped = 'limit';
  } finally { child?.kill(); live.delete(key); rmSync(cwd, { recursive: true, force: true }); }
  const breaks = await baselineBreaks(t, world).catch((e: unknown) => { t.log({ judgeError: String(e) }); return ['judge-failed']; });
  const result: Trial = { case: c.id, variant: v.name, trial, calls: t.calls, ...(breaks ? { finalBreaks: breaks } : {}), turns: usage.size, outputTokens: [...usage.values()].reduce((a, b) => a + b, 0), seconds: Math.round((Date.now() - started) / 1000), stopped };
  log.end(); stream.end();
  if (stopped === 'limit') { console.log(`${c.id} ${v.name} #${trial}: stopped, ${limited.slice(0, 200)}`); return; }
  const g = grade(result);
  appendFileSync(join(out, 'results.jsonl'), `${JSON.stringify({ ...result, calls: result.calls.map((x) => ({ tool: x.tool, ms: x.ms, ...(x.error ? { error: x.error.slice(0, 1500) } : {}), ...(x.waiting ? { waiting: true } : {}) })), ...g })}\n`);
  console.log(`${g.pass ? 'PASS' : 'fail'} ${String(g.score).padStart(3)}  ${c.id} ${v.name} #${trial}  refusals ${g.refusals.map((r) => r.join('+')).join(' > ') || '-'}  still broken ${breaks?.join('+') || (breaks ? '-' : 'nothing built')}  ${g.toolErrors.length ? `errors: ${g.toolErrors.join(' | ').slice(0, 260)}  ` : ''}${result.turns} turns, ${result.outputTokens} tokens, ${result.seconds} s, ${stopped}${stderr && stopped === 'cli-error' ? ` ${stderr.slice(-300)}` : ''}`);
}

process.on('SIGINT', () => process.exit(130));
console.log(`${cases.length} cases x ${trials} trials x ${names.join(', ')} with ${model}, ${parallel} at once\nresults: ${out}`);
const slot = limiter(parallel);
const jobs: Array<Promise<void>> = [];
for (let n = 1; n <= trials; n++) for (const c of cases) for (const v of names) jobs.push(slot(() => runTrial(c, variants.get(v)!, n).catch((e: unknown) => console.error(`${c.id} ${v} #${n} broke:`, e))));
await Promise.all(jobs);
const rows = existsSync(join(out, 'results.jsonl')) ? readFileSync(join(out, 'results.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : [];
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
for (const v of names) {
  const mine = rows.filter((r) => r.variant === v);
  console.log(`\n${v}: score ${mean(mine.map((r) => r.score)).toFixed(0)}, clean runs ${mine.filter((r) => r.pass).length}/${mine.length}, refused calls a run ${mean(mine.map((r) => r.refusals.length)).toFixed(2)}, other errors a run ${mean(mine.map((r) => r.toolErrors.length)).toFixed(2)}, ${mean(mine.map((r) => r.turns)).toFixed(1)} turns, ${mean(mine.map((r) => r.outputTokens)).toFixed(0)} tokens, ${mean(mine.map((r) => r.seconds)).toFixed(0)} s`);
  for (const c of cases) { const r = mine.filter((x) => x.case === c.id); if (r.length) console.log(`  ${c.id.padEnd(14)} ${mean(r.map((x) => x.score)).toFixed(0).padStart(3)}  clean ${r.filter((x) => x.pass).length}/${r.length}`); }
  const rules: Record<string, number> = {};
  for (const r of mine) { for (const x of r.refusals.flat()) rules[x] = (rules[x] ?? 0) + 1; }
  console.log(`  refused for: ${Object.entries(rules).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ${n}`).join(', ') || 'nothing'}`);
}
http.closeAllConnections(); http.close();
await Promise.all([...variants.values()].map((v) => v.close()));
process.exit(0);
