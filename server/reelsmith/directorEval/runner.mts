// Director eval runner: each case's brief is directed in the real app, the way the user does it, then graded.
// For each case and rep: a fresh "Start a reel" project in the case's shape, the pinned Goa clips and song imported
// through the app's own local-path import, the Director box filled and "Direct my reel" pressed, then wait for the
// agent's turn to end (the chat's Stop button goes away), read the saved project and grade it (grade.mts).
//
// The app is a worktree dev server (see app-check-in-worktree), started with the footage folders in AGENT_IMPORT_ROOTS:
//   AGENT_IMPORT_ROOTS="<Goa folder>,<song folder>" node scripts/dev-profile.mjs --port 5299     (in the worktree)
// then:
//   node --import tsx server/reelsmith/directorEval/runner.mts --flow .claude/hillclimb/director-run \
//     --variant baseline --profile ~/.reelsmith/dev-profiles/<id> [--url http://localhost:5299] [--reps 2] \
//     [--only goa-teaser-10s,goa-calm] [--headed]
// Chrome runs from its own profile under the flow folder (never the user's browser). Rows go to <flow>/<variant>/.
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import WebSocket from 'ws';
import { scoreRun } from '../../../src/reelsmith/director/runScore.ts';
import type { EvalCase } from './checks.ts';
import { gradeAndWrite } from './grade.mts';

const GOA = process.env.EVAL_FOOTAGE ?? join(homedir(), 'Downloads', 'Gao trip reels video');
const SONG = process.env.EVAL_SONG ?? join(homedir(), 'Music/Music/Media.localized/Music/Unknown Artist/Unknown Album/Mohit_Chauhan_-_Phir_Se_Ud_Chala_(mp3.pm).mp3');
const AGENT_MODEL = 'claude-code:claude-opus-5-5';
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const RUN_TIMEOUT_MS = 40 * 60_000;
/** the Stop button can blink off between the agent's turns; a run is over when it stays off this long */
const SETTLE_MS = 20_000;

const argv = process.argv.slice(2);
const arg = (name: string, fallback?: string) => { const i = argv.indexOf(`--${name}`); return i >= 0 ? argv[i + 1] : fallback; };
const flow = resolve(arg('flow', '.claude/hillclimb/director-run')!);
const variant = arg('variant', 'baseline')!;
const url = arg('url', 'http://localhost:5299')!;
const profile = arg('profile');
const reps = Number(arg('reps', '1'));
const only = arg('only')?.split(',');
if (!profile || !existsSync(join(profile, 'media', 'uploads'))) throw new Error('--profile <dev profile dir with media/uploads> is required');
const uploadsDir = join(profile, 'media', 'uploads');
const cases: EvalCase[] = readFileSync(join(flow, 'cases.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((c: EvalCase) => !only || only.includes(c.id));
const clips = readFileSync(join(flow, 'clips.txt'), 'utf8').split(/\s+/).filter(Boolean).map((f) => join(GOA, f));
for (const f of [...clips, SONG]) if (!existsSync(f)) throw new Error(`missing footage: ${f}`);

// ---- a minimal CDP client on one page ----
class Page {
  private next = 1;
  private waiting = new Map<number, { ok: (v: any) => void; fail: (e: Error) => void }>();
  constructor(private ws: WebSocket) {
    ws.on('message', (data) => {
      const msg = JSON.parse(String(data));
      const w = msg.id && this.waiting.get(msg.id);
      if (!w) return;
      this.waiting.delete(msg.id);
      if (msg.error) w.fail(new Error(msg.error.message)); else w.ok(msg.result);
    });
  }
  send(method: string, params: Record<string, unknown> = {}): Promise<any> {
    const id = this.next++;
    this.ws.send(JSON.stringify({ id, method, params }));
    return new Promise((ok, fail) => this.waiting.set(id, { ok, fail }));
  }
  /** Runs an async function body in the page and returns its JSON value. */
  async eval<T>(body: string, args: unknown = null): Promise<T> {
    const r = await this.send('Runtime.evaluate', { expression: `(async (args) => { ${body} })(${JSON.stringify(args)})`, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(`page: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`);
    return r.result.value as T;
  }
  async waitFor(body: string, timeoutMs: number, what: string, args: unknown = null): Promise<any> {
    const end = Date.now() + timeoutMs;
    for (;;) {
      const v = await this.eval<any>(body, args).catch(() => undefined);
      if (v) return v;
      if (Date.now() > end) {
        // say what the page shows instead, so a timeout can be read without a headed rerun
        const seen = await this.eval<string>(`return (document.querySelector('section[aria-label="Direct my reel"]') ?? document.body)?.innerText.replace(/\\s+/g, ' ').slice(0, 300) ?? '';`).catch(() => '');
        throw new Error(`timed out waiting for ${what}${seen ? `; the page shows: ${seen}` : ''}`);
      }
      await sleep(1000);
    }
  }
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function launchChrome(): Promise<{ chrome: ChildProcess; page: Page; close: () => Promise<void> }> {
  const port = 9300 + Math.floor(Math.random() * 500);
  const dataDir = join(flow, 'chrome-profile');
  mkdirSync(dataDir, { recursive: true });
  const chrome = spawn(CHROME, [`--remote-debugging-port=${port}`, `--user-data-dir=${dataDir}`, '--no-first-run', '--no-default-browser-check',
    '--autoplay-policy=no-user-gesture-required', '--window-size=1600,1000', ...(argv.includes('--headed') ? [] : ['--headless=new']), 'about:blank'], { stdio: 'ignore' });
  let targets: any[] = [];
  for (let i = 0; i < 60 && !targets.length; i++) {
    await sleep(500);
    targets = await fetch(`http://127.0.0.1:${port}/json/list`).then((r) => r.json() as Promise<any[]>).catch(() => []);
    targets = targets.filter((t) => t.type === 'page');
  }
  if (!targets.length) throw new Error('Chrome did not start');
  const ws = new WebSocket(targets[0].webSocketDebuggerUrl, { maxPayload: 1 << 30 });
  await new Promise((ok, fail) => { ws.once('open', ok); ws.once('error', fail); });
  const page = new Page(ws);
  await page.send('Runtime.enable');
  const browserWs = (await fetch(`http://127.0.0.1:${port}/json/version`).then((r) => r.json() as Promise<any>)).webSocketDebuggerUrl;
  return {
    chrome, page,
    // close through CDP: a killed Chrome leaves code-sign clones in $TMPDIR (chrome-code-sign-clones)
    close: async () => {
      const b = new WebSocket(browserWs);
      await new Promise((ok) => { b.once('open', ok); b.once('error', ok); });
      try { b.send(JSON.stringify({ id: 1, method: 'Browser.close' })); } catch { /* already gone */ }
      await sleep(2000);
      ws.close(); b.close();
      if (chrome.exitCode === null) chrome.kill('SIGTERM');
    },
  };
}

/** Creates the project the home screen's "Start a reel" makes, with the footage imported, and returns its id. */
async function newReelProject(page: Page, c: EvalCase, rep: number): Promise<{ id: string; imported: number; errors: unknown[] }> {
  await page.send('Page.navigate', { url: `${url}/#/` });
  await page.waitFor(`return document.readyState === 'complete' && !!document.querySelector('#root, body > div')`, 60_000, 'the app');
  await sleep(1500);
  return page.eval(`
    const { createProject, saveProject, flushProjectSaves } = await import('/src/persist/projectStore.ts');
    const { emptyProjectDoc } = await import('/src/agent/tools/project-tools.ts');
    const { directorProjectDoc, rememberDirectorStart } = await import('/src/reelsmith/directorStart.ts');
    const { importAgentPathsOverHttp } = await import('/src/media/localMediaServerApi.ts');
    const { directoryFileToAsset } = await import('/src/media/directoryImportAsset.ts');
    const { saveAgentModelPref } = await import('/src/persist/sessionPrefs.ts');
    saveAgentModelPref(args.model);
    const doc = directorProjectDoc(emptyProjectDoc(), args.ratio);
    // import first and create the project with its clips: a later save is refused until an open editor claims the
    // project (sharedKv's ownership check), and the import only echoes the projectId it is given
    const result = await importAgentPathsOverHttp({ paths: args.paths, projectId: crypto.randomUUID(), knownHashes: [] });
    const assets = await Promise.all(result.imported.map((f) => directoryFileToAsset({ ...f, importId: crypto.randomUUID() }, 30)));
    const meta = await createProject(args.name, { ...doc, assets: [...doc.assets, ...assets] });
    await flushProjectSaves(meta.id);
    rememberDirectorStart(meta.id, { ratio: args.ratio });
    return { id: meta.id, imported: assets.length, errors: result.errors ?? [] };
  `, { model: AGENT_MODEL, ratio: c.ratio, name: `eval ${c.id} r${rep}`, paths: c.song ? [...clips, SONG] : clips });
}

/** Opens the project on the Director tab, fills the box and presses "Direct my reel". */
async function direct(page: Page, projectId: string, c: EvalCase, videos: number): Promise<void> {
  // A full load of the editor, from a blank page. Going there from the home page is only a hash change: the page's project
  // list was read before this project was made (page.eval writes past the app's own refresh), so the app sends the unknown
  // id back to home, and a reload that lands after that reloads home (2026-12-22: "timed out waiting for the Director box").
  await page.send('Page.navigate', { url: 'about:blank' });
  await page.send('Page.navigate', { url: `${url}/#/editor/${projectId}` });
  await sleep(3000);
  // the editor opens on My Media: press the Director tab until its box is there
  await page.waitFor(`const t = document.querySelector('textarea[aria-label="Your story"]'); const s = document.querySelector('section[aria-label="Direct my reel"]');
    if (!s) [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Director')?.click();
    return !!t && !!s && s.textContent.includes('Imported: ' + args.videos + ' clips');`, 120_000, 'the Director box', { videos: clips.filter((f) => /\.(mp4|mov)$/i.test(f)).length });
  // the box starts watching the clips 1.5 s after they land (RS-1258); a user types the story meanwhile
  await sleep(5000);
  const model = await page.eval<string>(`return [...document.querySelectorAll('button')].map((b) => b.title || '').find((t) => /claude|opus|sonnet/i.test(t)) ?? '';`);
  if (!/opus/i.test(model)) throw Object.assign(new Error(`the chat's model is not Opus: "${model}"`), { failure: 'wrong-agent-model' });
  await page.eval(`
    const setValue = (el, v) => { const proto = Object.getPrototypeOf(el); Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, v); el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })); };
    setValue(document.querySelector('textarea[aria-label="Your story"]'), args.story);
    setValue(document.querySelector('select[aria-label="Shape"]'), args.ratio);
    const ask = [...document.querySelectorAll('section[aria-label="Direct my reel"] input[type=checkbox]')][0];
    if (ask?.checked) ask.click();
  `, { story: c.story, ratio: c.ratio });
  await sleep(300);
  await page.eval(`const b = [...document.querySelectorAll('section[aria-label="Direct my reel"] button')].find((x) => x.textContent.trim() === 'Direct my reel'); if (!b || b.disabled) throw new Error('Direct my reel is not ready'); b.click(); return true;`);
}

const RUNNING = `return !![...document.querySelectorAll('button.cc-chat-send-btn')].find((b) => b.title === 'Stop');`;

/** The agent's session log ends on its last reply (end_turn): the Stop button can stay off for over 20 s while the CLI is
 *  still between steps, and closing the browser then cancels its review (2026-12-16: "Editor … closed or switched projects"). */
function turnEnded(log: string[] | undefined): boolean {
  const last = [...(log ?? [])].reverse().map((l) => { try { return JSON.parse(l); } catch { return undefined; } }).find((e) => e?.type === 'assistant' || e?.type === 'user');
  return last?.type === 'assistant' && last.message?.stop_reason === 'end_turn';
}

/** Waits for the agent's turn to end; returns the seconds it ran. */
async function waitForRun(page: Page, since: number, story: string): Promise<number> {
  const start = Date.now();
  await page.waitFor(RUNNING, 60_000, 'the run to start');
  let offSince = 0;
  for (;;) {
    await sleep(2000);
    if (Date.now() - start > RUN_TIMEOUT_MS) throw Object.assign(new Error(`the run passed ${RUN_TIMEOUT_MS / 60_000} min`), { failure: 'timeout' });
    const running = await page.eval<boolean>(RUNNING).catch(() => true);
    if (running) { offSince = 0; continue; }
    offSince ||= Date.now();
    if (Date.now() - offSince < SETTLE_MS) continue;
    if (turnEnded(runLog(since, story)) || Date.now() - offSince >= 10 * SETTLE_MS) return (offSince - start) / 1000;
  }
}

/** The claude CLI's session log of this run: the newest occ-claude-code session that started after `since` with the story in it. */
function runLog(since: number, story: string): string[] | undefined {
  const root = join(homedir(), '.claude', 'projects');
  const files = readdirSync(root).filter((d) => d.includes('occ-claude-code')).flatMap((d) => {
    const dir = join(root, d);
    return readdirSync(dir).filter((f) => f.endsWith('.jsonl')).map((f) => join(dir, f));
  }).filter((f) => statSync(f).mtimeMs >= since).sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
  const needle = JSON.stringify(story.slice(0, 40)).slice(1, -1);
  for (const f of files) {
    const text = readFileSync(f, 'utf8');
    if (text.includes(needle)) return text.split('\n');
  }
  return undefined;
}

/** Tokens of the run, from the assistant messages of its log (each message id once). */
function runUsage(lines: string[]): { model?: string; usage: Record<string, number>; turns: number } {
  const seen = new Set<string>();
  const usage: Record<string, number> = {};
  let model: string | undefined;
  for (const l of lines) {
    let e: any;
    try { e = JSON.parse(l); } catch { continue; }
    const m = e?.message;
    if (e?.type !== 'assistant' || !m?.usage || seen.has(m.id)) continue;
    seen.add(m.id);
    model ??= m.model;
    for (const [k, v] of Object.entries(m.usage)) if (typeof v === 'number') usage[k] = (usage[k] ?? 0) + v;
  }
  return { model, usage, turns: seen.size };
}

const { page, close } = await launchChrome();
try {
  for (const c of cases) {
    for (let rep = 0; rep < reps; rep++) {
      const t0 = Date.now();
      try {
        const project = await newReelProject(page, c, rep);
        if (project.imported < clips.length + (c.song ? 1 : 0)) throw Object.assign(new Error(`imported ${project.imported} files: ${JSON.stringify(project.errors).slice(0, 300)}`), { failure: 'import' });
        const importSeconds = (Date.now() - t0) / 1000;
        const clicked = Date.now();
        await direct(page, project.id, c, clips.length);
        const runSeconds = await waitForRun(page, clicked - 5000, c.story);
        const doc = await page.eval<any>(`const s = await import('/src/persist/projectStore.ts'); await s.flushProjectSaves(args.id); return s.loadProject(args.id);`, { id: project.id });
        const log = runLog(clicked - 5000, c.story);
        const score = log ? scoreRun(log) : undefined;
        const usage = log ? runUsage(log) : undefined;
        const row = await gradeAndWrite(flow, variant, c, rep, doc, uploadsDir, {
          model: usage?.model, usage: usage?.usage,
          perf: { run_seconds: Math.round(runSeconds), import_seconds: Math.round(importSeconds), turns: usage?.turns ?? -1, fix_rounds: score?.stages.fix ?? -1, refusals: score?.refusals.length ?? -1 },
          meta: { project: project.id, refused: score?.refusals ?? [], defects: score?.defects.map((d) => d.evidence.slice(0, 120)) ?? [], log_found: !!log },
        });
        console.log(`${c.id} r${rep}: ${row ? `pass ${row.grade.pass}, quality ${row.grade.hookPayoff.toFixed(2)} (share ${row.grade.share.toFixed(2)}), stop ${(row.grade as any).stopScroll ?? '-'}` : 'grader error (errors.jsonl)'} · run ${Math.round(runSeconds)} s`);
      } catch (e: any) {
        const { appendFileSync } = await import('node:fs');
        mkdirSync(join(flow, variant), { recursive: true });
        appendFileSync(join(flow, variant, 'errors.jsonl'), `${JSON.stringify({ prompt_id: c.id, rep, failure: e.failure ?? 'runner-error', error: String(e.message ?? e).slice(0, 500) })}\n`);
        console.log(`${c.id} r${rep}: ${e.failure ?? 'runner-error'}: ${String(e.message ?? e).slice(0, 200)}`);
      }
    }
  }
} finally {
  await close();
}
