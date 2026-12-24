// RS-1276: what a director run is doing, for the chat panel. During a Claude CLI run the panel showed a rotating
// "thinking" phrase, a timer and each tool's card after it ended: no stage, no tool running now (the CLI path never
// sends tool-start, and the director tools' progress notes were dropped on the external path), no tokens per turn.
// This store collects, per project, the tools the page runs for the agent (start, end, progress notes) and, per server
// run, the CLI's own usage of each model turn; `runProgressView` turns them into what the panel shows.

export interface ToolEntry { name: string; startedAt: number; endedAt?: number; ok?: boolean; note?: string; args?: Record<string, unknown>; result?: unknown }
export interface ModelTurn { messageId: string; /** when the page got it */ at: number; ms: number; inputTokens: number; outputTokens: number; cacheReadTokens: number; cacheCreationTokens: number }

interface ProjectProgress { startedAt: number; tools: ToolEntry[]; lastActivityAt: number }

const projects = new Map<string, ProjectProgress>();
const turns = new Map<string, Map<string, ModelTurn>>();
const listeners = new Set<() => void>();
let version = 0;
const changed = () => { version += 1; for (const l of listeners) l(); };

export const subscribeRunProgress = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
export const runProgressVersion = () => version;

/** A new run in this project: forget the last one's tools (its model turns are kept by run id). */
export function beginRunProgress(projectId: string, startedAt: number): void {
  const p = projects.get(projectId);
  if (p && p.startedAt === startedAt) return;
  projects.set(projectId, { startedAt, tools: [], lastActivityAt: startedAt });
  changed();
}

function project(projectId: string, now: number): ProjectProgress {
  let p = projects.get(projectId);
  if (!p) { p = { startedAt: now, tools: [], lastActivityAt: now }; projects.set(projectId, p); }
  return p;
}

/** Strip the MCP prefix the CLI puts on our tool names (mcp__openchatcut__reels_director_build). */
export const bareToolName = (name: string) => name.replace(/^mcp__.+?__/, '');

export function toolStarted(projectId: string, name: string, args?: Record<string, unknown>, now = Date.now()): ToolEntry {
  const p = project(projectId, now);
  const entry: ToolEntry = { name: bareToolName(name), startedAt: now, ...(args ? { args } : {}) };
  p.tools.push(entry);
  p.lastActivityAt = now;
  changed();
  return entry;
}

export function toolEnded(projectId: string, entry: ToolEntry, ok: boolean, result?: unknown, now = Date.now()): void {
  entry.endedAt = now;
  entry.ok = ok;
  if (result !== undefined) entry.result = result;
  project(projectId, now).lastActivityAt = now;
  changed();
}

export function toolNote(projectId: string, entry: ToolEntry, note: string, now = Date.now()): void {
  entry.note = note;
  project(projectId, now).lastActivityAt = now;
  changed();
}

/** The newest call still running in this project (the one progress notes belong to). */
export function runningToolEntry(projectId: string): ToolEntry | null {
  const tools = projects.get(projectId)?.tools ?? [];
  for (let i = tools.length - 1; i >= 0; i--) if (!tools[i]!.endedAt) return tools[i]!;
  return null;
}

/** Run one call of the agent's, recording its start, end and result. */
export async function trackToolCall<T>(projectId: string, name: string, args: Record<string, unknown>, run: () => Promise<T>): Promise<T> {
  const entry = toolStarted(projectId, name, args);
  try {
    const result = await run();
    toolEnded(projectId, entry, true, result);
    return result;
  } catch (error) {
    toolEnded(projectId, entry, false);
    throw error;
  }
}

/** The context a tool runs with, its progress notes also going to `entry` (the external bridge's call). */
export function withProgressNotes<C extends { onToolProgress?: (note: string) => void }>(ctx: C, projectId: string, entry: ToolEntry | null): C {
  if (!entry) return ctx;
  const own = ctx.onToolProgress;
  return { ...ctx, onToolProgress: (note: string) => { own?.(note); toolNote(projectId, entry, note); } };
}

/** One model turn's usage (the server's `reels-model-turn` event); a repeated message id replaces the earlier one. */
export function recordModelTurn(runId: string, data: unknown, now = Date.now()): void {
  const d = data as Partial<ModelTurn> | null;
  if (!d || typeof d.messageId !== 'string') return;
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
  let m = turns.get(runId);
  if (!m) {
    m = new Map();
    turns.set(runId, m);
    if (turns.size > 20) turns.delete(turns.keys().next().value!);
  }
  m.set(d.messageId, { messageId: d.messageId, at: m.get(d.messageId)?.at ?? now, ms: num(d.ms), inputTokens: num(d.inputTokens), outputTokens: num(d.outputTokens), cacheReadTokens: num(d.cacheReadTokens), cacheCreationTokens: num(d.cacheCreationTokens) });
  changed();
}

const outputs = new Map<string, Map<number, number>>();
/**
 * The CLI's output tokens for one of the run's CLI turns (its `result` line). The `assistant` lines carry the count at
 * the start of each message (a 92 s thinking turn read 3), so output is only known when a CLI turn ends.
 */
export function recordRunOutput(runId: string, data: unknown): void {
  const d = data as { requestIndex?: unknown; outputTokens?: unknown } | null;
  if (!d || typeof d.outputTokens !== 'number' || !Number.isFinite(d.outputTokens)) return;
  let m = outputs.get(runId);
  if (!m) { m = new Map(); outputs.set(runId, m); if (outputs.size > 20) outputs.delete(outputs.keys().next().value!); }
  m.set(typeof d.requestIndex === 'number' ? d.requestIndex : 0, d.outputTokens);
  changed();
}
/** The run's output tokens so far, or undefined before its first CLI turn ended. */
export const runOutput = (runId: string | undefined): number | undefined => {
  const m = runId ? outputs.get(runId) : undefined;
  return m?.size ? [...m.values()].reduce((s, n) => s + n, 0) : undefined;
};

export const projectProgress = (projectId: string): ProjectProgress | undefined => projects.get(projectId);
export const runTurns = (runId: string | undefined): ModelTurn[] => (runId ? [...(turns.get(runId)?.values() ?? [])] : []);

// ---- what the panel shows ----

export type StageId = 'options' | 'treatment' | 'build' | 'critique' | 'fix' | 'qa';
export const STAGE_LABEL: Record<StageId, string> = {
  options: 'Watching the footage', treatment: 'Treatment', build: 'Building', critique: 'Critique', fix: 'Fix round', qa: 'QA of the export',
};
const STAGE_OF: Record<string, StageId> = {
  reels_director_options: 'options', reels_find_shots: 'options', reels_find_objects: 'treatment', reels_shots_build: 'build', reels_director_voiceover: 'treatment', reels_director_treatment: 'treatment', reels_validate_plan: 'build',
  reels_director_build: 'build', reels_director_critique: 'critique', reels_director_fix: 'fix', reels_qa_report: 'qa',
};
/** Seconds with no tool, note, text or thinking before the panel warns. */
export const IDLE_WARN_MS = 90_000;

export interface PartRow { role: string; move: string; built: boolean; fixed: boolean }
export interface RunProgressView {
  director: boolean;
  stage?: { id: StageId; label: string; round?: number; done: StageId[] };
  tool?: { name: string; note?: string; seconds: number };
  parts: PartRow[];
  idle?: { seconds: number; tool?: string };
  turns: Array<{ ms: number; inputTokens: number; cacheReadTokens: number }>;
  /** outputTokens: the CLI's count once a CLI turn has ended (undefined before) */
  total: { seconds: number; modelSeconds: number; toolSeconds: number; turns: number; inputTokens: number; outputTokens?: number; cacheReadTokens: number };
}

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** The tool's result as an object (an external result may arrive as MCP content with JSON text). */
function resultObject(result: unknown): Record<string, unknown> | undefined {
  if (isRecord(result)) return result;
  return undefined;
}

/** A call that ended and did its work: a build or fix only when its result says ok (a refusal returns, it does not throw). */
function landed(t: ToolEntry): boolean {
  if (!t.endedAt || !t.ok) return false;
  if (t.name !== 'reels_director_build' && t.name !== 'reels_director_fix') return true;
  return resultObject(t.result)?.ok === true;
}

/**
 * What the run is doing now and has done: the stage (from the director tools called), the treatment's parts ticked
 * by the builds that landed (a fix marks the sections it rebuilt), the tool running and its note, a warning after
 * IDLE_WARN_MS with nothing new, and time and tokens per model turn and for the run.
 */
export function runProgressView(p: ProjectProgress | undefined, modelTurns: readonly ModelTurn[], now: number, endedAt?: number, outputTokens?: number): RunProgressView {
  const tools = p?.tools ?? [];
  const director = tools.some((t) => t.name in STAGE_OF && t.name !== 'reels_qa_report');
  let stage: RunProgressView['stage'];
  const done: StageId[] = [];
  let fixes = 0;
  for (const t of tools) {
    const id = STAGE_OF[t.name];
    if (!id) continue;
    if (id === 'fix') fixes += 1;
    // the critique is done once the agent moves on from it
    if (id !== 'build' && id !== 'critique' && done.includes('build') && tools.some((b) => b.name === 'reels_director_build' && b.startedAt < t.startedAt && resultObject(b.result)?.critique) && !done.includes('critique')) done.push('critique');
    if (landed(t) && !done.includes(id)) done.push(id);
    // the first build of a run returns its critique: once it lands, the agent is judging it
    const shown: StageId = id === 'build' && landed(t) && resultObject(t.result)?.critique ? 'critique' : id;
    stage = { id: shown, label: STAGE_LABEL[shown], done: [], ...(id === 'fix' ? { round: fixes } : {}) };
  }
  if (stage) stage.done = done;
  // the treatment's parts, ticked when a build with them lands
  const treatment = [...tools].reverse().find((t) => t.name === 'reels_director_treatment' && Array.isArray(t.args?.parts));
  const builtAfter = (t: ToolEntry) => tools.some((b) => b.name === 'reels_director_build' && landed(b) && b.startedAt >= t.startedAt);
  const fixedSections = new Set(tools.filter((t) => t.name === 'reels_director_fix' && landed(t) && isRecord(t.args?.sections)).flatMap((t) => Object.keys(t.args!.sections as object).map(Number)));
  const parts: PartRow[] = treatment
    ? (treatment.args!.parts as unknown[]).filter(isRecord).map((part, i) => ({
      role: String(part.role ?? `part ${i + 1}`), move: String(part.move ?? ''), built: builtAfter(treatment), fixed: fixedSections.has(i),
    }))
    : [];
  const running = [...tools].reverse().find((t) => !t.endedAt);
  const tool = running && !endedAt ? { name: running.name, ...(running.note ? { note: running.note } : {}), seconds: Math.round((now - running.startedAt) / 1000) } : undefined;
  const lastTurnAt = modelTurns.reduce((x, t) => Math.max(x, t.at), 0);
  const quiet = p && !endedAt ? now - Math.max(p.lastActivityAt, lastTurnAt) : 0;
  const idle = quiet >= IDLE_WARN_MS ? { seconds: Math.round(quiet / 1000), ...(tool ? { tool: tool.name } : {}) } : undefined;
  const toolMs = tools.reduce((s, t) => s + ((t.endedAt ?? (endedAt ?? now)) - t.startedAt), 0);
  const sum = (k: keyof ModelTurn) => modelTurns.reduce((s, t) => s + (t[k] as number), 0);
  return {
    director,
    ...(stage ? { stage } : {}),
    ...(tool ? { tool } : {}),
    parts,
    ...(idle ? { idle } : {}),
    turns: modelTurns.map((t) => ({ ms: t.ms, inputTokens: t.inputTokens + t.cacheReadTokens + t.cacheCreationTokens, cacheReadTokens: t.cacheReadTokens })),
    total: {
      seconds: Math.round(((endedAt ?? now) - (p?.startedAt ?? now)) / 1000),
      modelSeconds: Math.round(sum('ms') / 1000), toolSeconds: Math.round(toolMs / 1000), turns: modelTurns.length,
      inputTokens: sum('inputTokens') + sum('cacheReadTokens') + sum('cacheCreationTokens'), ...(outputTokens !== undefined ? { outputTokens } : {}), cacheReadTokens: sum('cacheReadTokens'),
    },
  };
}

/** "12.3k" */
export const tokens = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1000 ? `${(n / 1000).toFixed(n >= 1e4 ? 0 : 1)}k` : String(n));
/** "1:05" or "42 s" */
export const duration = (s: number) => (s >= 60 ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` : `${s} s`);

/** The run's totals in one line: "6:10 · 14 model turns 3:16 · tools 2:52 · 1.3M in (1.2M cached) · 9.8k out". */
export function totalsLine(v: RunProgressView): string {
  const t = v.total;
  const parts = [duration(t.seconds)];
  if (t.turns) parts.push(`${t.turns} model turn${t.turns === 1 ? '' : 's'} ${duration(t.modelSeconds)}`, `tools ${duration(t.toolSeconds)}`, `${tokens(t.inputTokens)} in${t.cacheReadTokens ? ` (${tokens(t.cacheReadTokens)} cached)` : ''}`, ...(t.outputTokens !== undefined ? [`${tokens(t.outputTokens)} out`] : []));
  else if (t.toolSeconds) parts.push(`tools ${duration(t.toolSeconds)}`);
  return parts.join(' · ');
}
