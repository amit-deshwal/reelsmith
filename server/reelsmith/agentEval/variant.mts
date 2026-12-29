// One version of the agent's tooling (tools, skills, prompts), loaded from a checkout through Vite so skills and shaders
// resolve as in the app. Several versions run in one process: that is how a change is compared with the frozen baseline.
import { join } from 'node:path';
import { IncomingMessage, ServerResponse } from 'node:http';
import { Readable } from 'node:stream';
import type { ViteDevServer } from 'vite';
import { cassetteFetch, clipVectors, embedFrame, embedText, MEDIA, type World } from './world.mts';
import type { MediaAsset } from '../../../src/editor/types.ts';

/* eslint-disable @typescript-eslint/no-explicit-any */
export interface Editor { ctx: any; items: () => any[] }
export interface Variant {
  name: string; root: string;
  editor: (projectId: string, world: World) => Editor;
  call: (name: string, args: Record<string, unknown>, ed: Editor) => Promise<unknown>;
  validate: (name: string, args: Record<string, unknown>) => Record<string, unknown>;
  tools: () => any[];
  systemPrompt: (ed: Editor, projectId: string) => string;
  mcp: { instructions: string; project: (v: unknown, tool: string) => unknown; content: (v: unknown) => any; structured: (v: unknown) => any; error: (e: unknown) => any };
  session: (projectId: string) => any;
  directorPrompt: (story: string, ratio: string, songs: number) => string;
  cli: { runtimeRules: string; denied: string; env: (e: NodeJS.ProcessEnv) => NodeJS.ProcessEnv };
  close: () => Promise<void>;
}

/** A route handler asked in process: no port, no dev server. */
function askRoutes(routes: Map<string, (req: any, res: any) => unknown>) {
  return (path: string, body: string) => new Promise<{ status: number; body: string }>((done, fail) => {
    const handler = routes.get(path);
    if (!handler) { done({ status: 404, body: '{"error":"no such route in the eval"}' }); return; }
    const req = Object.assign(Readable.from([Buffer.from(body)]), { method: 'POST', url: '/', headers: { 'content-type': 'application/json', host: 'localhost' } }) as unknown as IncomingMessage;
    const res = new ServerResponse(req);
    const parts: Buffer[] = [];
    (res as any).write = (c: any) => { parts.push(Buffer.from(c)); return true; };
    (res as any).end = (c?: any) => { if (c && typeof c !== 'function') parts.push(Buffer.from(c)); Object.defineProperty(res, 'writableEnded', { value: true }); done({ status: res.statusCode, body: Buffer.concat(parts).toString('utf8') }); return res; };
    Promise.resolve(handler(req, res)).catch(fail);
  });
}

/** The strings the app's turn runner keeps to itself, read from its source, so a changed rule is the one tested. */
function runnerStrings(source: string): { runtimeRules: string; denied: string } {
  const server = 'openchatcut-builtin';
  const block = /const RUNTIME_RULES = \[([\s\S]*?)\n\]\.join\('(.*?)'\)/.exec(source);
  const denied = /const DENIED_TOOLS\s*=\s*([\s\S]*?);\n/.exec(source);
  if (!block || !denied) throw new Error('turn-runner.ts changed: RUNTIME_RULES or DENIED_TOOLS not found');
  const evaluate = (code: string) => new Function('MCP_SERVER_NAME', 'ALLOWED_TOOLS', `return (${code});`)(server, `mcp__${server}__*`);
  const rules = evaluate(`[${block[1]}]`) as string[];
  const d = evaluate(denied[1]!) as string | string[];
  return { runtimeRules: rules.join(block[2] === '\\n' ? '\n' : block[2]), denied: Array.isArray(d) ? d.join(' ') : d };
}

export async function loadVariant(name: string, root: string, fresh = false): Promise<Variant> {
  const { createServer } = await import('vite');
  const { readFileSync } = await import('node:fs');
  const vite: ViteDevServer = await createServer({
    root, configFile: false, logLevel: 'error', appType: 'custom', cacheDir: join(MEDIA, '..', `vite-${name}`),
    server: { middlewareMode: true, hmr: false, watch: null, ws: false }, optimizeDeps: { noDiscovery: true, include: [] },
  } as any);
  const load = (p: string) => vite.ssrLoadModule(join(root, p)) as Promise<any>;
  (await load('server/keystore.ts')).seedKeystore({ MEDIA_DIR: MEDIA });
  const routes = new Map<string, (req: any, res: any) => unknown>();
  const host = { middlewares: { use: (p: string, h: any) => routes.set(p, h) }, config: { logger: { error: (m: string) => console.error(`  [${name}] ${m}`), info() {}, warn() {} } } };
  (await load('server/reelsmith/analyze-plugin.ts')).reelsmithAnalyzePlugin().configureServer(host);
  (await load('server/plugins/extract-frames.ts')).extractFramesPlugin().configureServer(host);
  const fetcher = cassetteFetch(askRoutes(routes), fresh);

  const [apiMod, reels, tools, schemas, policy, shell, reduce, types, prompt, serverPrompt, instructions, controls, result, always, faces, focus, tags, behind, session, director, runner] = await Promise.all([
    'src/reelsmith/analyzeApi.ts', 'src/reelsmith/agent/reelsTools.ts', 'src/agent/tools.ts', 'src/agent/external-tool-schemas.ts', 'src/agent/external-tool-policy.ts', 'src/app/appShell.ts', 'src/editor/reduce.ts', 'src/editor/types.ts',
    'src/agent/systemPrompt.ts', 'server/agent-runs/context.ts', 'server/external-agent/mcp-instructions.ts', 'server/external-agent/mcp-controls.ts', 'server/external-agent/mcp-result.ts', 'server/reelsmith/alwaysLoadTools.ts',
    'server/reelsmith/facePeople.ts', 'server/reelsmith/faceFocus.ts', 'src/reelsmith/shotTags.ts', 'src/reelsmith/director/seenFromBehind.ts', 'src/reelsmith/director/directorSession.ts', 'src/reelsmith/director/directorPrompt.ts', 'server/claude-code/turn-runner.ts',
  ].map(load));
  void policy;

  // face finding runs in the page in the app; here the server's own reader stands in for it
  const plain = apiMod.createAnalyzeApi(fetcher, async () => null);
  const features = new Map<string, Promise<any>>();
  const fileOf = (a: MediaAsset) => join(MEDIA, decodeURIComponent(a.src.replace('/media/uploads/', '')));
  const api = { ...plain, clipFeatures: (a: MediaAsset, fps: number) => {
    const key = `${a.id}@${fps}`;
    if (!features.has(key)) features.set(key, (async () => { const f = await plain.clipMeasure(a, fps); return f ? focus.withFaceFocus(f, a.kind === 'video' ? await faces.clipFaces(fileOf(a), a.id).catch(() => null) : null, fps) : null; })());
    return features.get(key)!;
  } };
  let tagPrompts: Promise<any> | undefined;
  const deps = {
    api,
    shotTags: () => async (assets: MediaAsset[]) => tags.tagClips((await Promise.all(assets.filter((a) => a.kind !== 'audio').map(clipVectors))).flat(), await (tagPrompts ??= tags.embedTagPrompts(embedText))),
    semantic: async (_id: string, assets: MediaAsset[], texts: string[]) => {
      const queries = await Promise.all(texts.map(embedText));
      return assets.length ? { frames: (await Promise.all(assets.filter((a) => a.kind !== 'audio').map(clipVectors))).flat(), queries } : null;
    },
    seenFromBehind: async (a: MediaAsset, atSec: number) => {
      const [back, front] = await Promise.all([Promise.all(behind.BACK_PROMPTS.map(embedText)), Promise.all(behind.FRONT_PROMPTS.map(embedText))]);
      return behind.fromBehind(await embedFrame(a, atSec), back, front);
    },
  };
  installFrames(fetcher);

  const editor: Variant['editor'] = (id, world) => {
    let h = { past: [], present: shell.emptyProjectDoc(), future: [] } as any;
    h = reduce.historyReduce(h, { type: 'batch', label: 'pool', actions: world.assets.map((asset) => ({ type: 'addAsset', asset: { ...asset } })) });
    const act = (action: any) => { h = reduce.historyReduce(h, action); };
    const ctx = {
      getProjectId: () => id, getApprovalMode: () => 'auto', getDoc: () => h.present, audio: [], templates: [], getCreativeMode: () => null,
      getState: () => ({ ...types.activeTimeline(h.present), assets: h.present.assets }),
      commands: { batch: (actions: unknown[], label: string) => act({ type: 'batch', label, actions }), setProjectFps: (fps: number) => act({ type: 'setProjectFps', fps }) },
    };
    return { ctx, items: () => types.activeTimeline(h.present).items };
  };
  const list = schemas.externalToolSchemas() as any[];
  const controlNames = controls.MCP_CONTROL_TOOL_NAMES;
  return {
    name, root, editor,
    call: (tool, args, ed) => (tool.startsWith('reels_') ? reels.execReelsTool(tool, args, ed.ctx, deps) : tools.executeTool(tool, args, ed.ctx)),
    validate: (tool, args) => { const { editorProjectId: _p, ...rest } = args; return schemas.validateExternalInvocation(tool, rest); },
    tools: () => [...controls.MCP_CONTROL_TOOLS, ...list.filter((t) => controlNames[t.name] !== true).map((t) => ({ name: t.name, description: t.description, annotations: t.annotations, inputSchema: { ...t.input_schema, properties: { ...t.input_schema.properties, editorProjectId: { type: 'string', description: 'OpenChatCut project id. It must match the project bound to this MCP transport session.' } } } }))].map(always.withAlwaysLoad),
    systemPrompt: (ed, id) => serverPrompt.buildServerRunPrompt({ messages: [], projectId: id, askOnly: false, references: [], instructions: prompt.buildAgentSystemPrompt(ed.ctx) }).instructions,
    mcp: { instructions: instructions.mcpServerInstructions('2026-09-04.1', 'full'), project: result.projectMcpReply, content: result.toMcpContent, structured: result.toStructuredContent, error: result.mcpToolError },
    session: (id) => session.directorSession(id),
    directorPrompt: (story, ratio, songs) => director.directorPrompt(story, ratio, songs),
    cli: { ...runnerStrings(readFileSync(join(root, 'server/claude-code/turn-runner.ts'), 'utf8')), env: runner.childEnvironment },
    close: () => vite.close(),
  };
}

/**
 * The tools' own relative fetches. A rendered still is replaced by the source frame under it with the on-screen line as
 * its label: real renders take the machine's one heavy slot, and the eval's question is what the agent plans, not pixels.
 */
let framesIn = false;
function installFrames(fetcher: typeof fetch): void {
  if (framesIn) return;
  framesIn = true;
  const web = globalThis.fetch;
  globalThis.fetch = (async (input: any, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : String(input?.url ?? input);
    if (url === '/render-still') {
      const body = JSON.parse(String(init?.body)) as { state: any; frames: number[] };
      const fps = body.state.fps as number;
      const items = body.frames.map((frame) => {
        const on = (body.state.items as any[]).filter((i) => i.startFrame <= frame && frame < i.startFrame + i.durationInFrames);
        const shot = on.find((i) => (i.kind === 'video' || i.kind === 'image') && i.src?.startsWith('/media/uploads/'));
        const line = on.map((i) => i.props?.text ?? i.text).find((t) => typeof t === 'string' && t);
        return shot ? { src: shot.src, kind: shot.kind, atSec: Math.round(((shot.srcInFrame ?? 0) + (frame - shot.startFrame) * (shot.playbackRate ?? 1)) / fps * 100) / 100, label: `f${frame}${line ? ` "${String(line).slice(0, 40)}"` : ''}` } : undefined;
      }).filter(Boolean);
      const r = items.length ? await (await fetcher('/api/reelsmith/selection-sheet', { method: 'POST', body: JSON.stringify({ items }) })).json() as any : {};
      const sheet = r.sheets?.[0]?.base64;
      if (!sheet) return new Response('{"error":"no source frames under these timeline frames"}', { status: 500 });
      return new Response(JSON.stringify({ frames: body.frames.map((frame) => ({ frame, base64: sheet })), gridBase64: sheet, renderedBy: 'eval source frames' }), { status: 200 });
    }
    if (url.startsWith('/api/reelsmith/') || url === '/api/extract-frames') return fetcher(url, init);
    if (url.startsWith('/')) return new Response('{"error":"not available in the eval"}', { status: 404 });
    return web(input, init);
  }) as typeof fetch;
}
