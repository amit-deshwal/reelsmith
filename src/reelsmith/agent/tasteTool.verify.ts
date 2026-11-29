// RS-1275 check: a rule saved in one project reaches the next project's stage 1, treatment findings and critique; a
// rule on the same subject replaces the older one; deleting it takes it out of the next run. The browser's taste API is
// backed by the real store on a temp file. Run: node --import tsx src/reelsmith/agent/tasteTool.verify.ts
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { emptyProjectDoc } from '../../app/appShell';
import { historyReduce, type History } from '../../editor/reduce';
import { activeTimeline, type MediaAsset } from '../../editor/types';
import { tasteFile, tasteOp } from '../../../server/reelsmith/tasteStore';
import { directorSession, updateDirectorSession } from '../director/directorSession';
import { directorBuild, directorOptions, directorTreatment } from './directorTools';
import { critiqueOfLastBuild } from './directorRepairTools';
import { execReelsTool } from './reelsTools';
import { REELS_READ_TOOL_NAMES, REELS_TOOL_NAMES } from './reelsToolSchemas';
import { ALWAYS_LOAD_TOOL_NAMES } from '../../../server/reelsmith/alwaysLoadTools';
import { planIds } from './tasteTool';

const video = (id: string): MediaAsset => ({ id, name: `${id}.MOV`, kind: 'video', src: `/media/uploads/${id}.mov`, durationInFrames: 300, width: 1080, height: 1920 } as MediaAsset);
const assets = [video('v1'), video('v2'), video('v3')];

function editor(id: string) {
  let h: History = { past: [], present: emptyProjectDoc(), future: [] };
  h = historyReduce(h, { type: 'batch', label: 'pool', actions: assets.map((asset) => ({ type: 'addAsset', asset })) } as never);
  const ctx = {
    getProjectId: () => id,
    getState: () => ({ ...activeTimeline(h.present), assets: h.present.assets }),
    getDoc: () => h.present,
    audio: [], templates: [], getCreativeMode: () => null,
    commands: { batch: (actions: unknown[], label: string) => { h = historyReduce(h, { type: 'batch', label, actions } as never); }, setProjectFps: () => undefined },
  };
  return ctx as never;
}

const dir = await mkdtemp(join(tmpdir(), 'rs-taste-flow-'));
const file = tasteFile(dir);
const api = {
  clipFeatures: async () => null, mediaFps: async (s: string[]) => s.map(() => 30), musicGrid: async () => null,
  taste: (body: Record<string, unknown>) => tasteOp(file, body).catch((e: Error) => ({ error: e.message })),
} as never;
const deps = { api } as never;

const treatment = {
  story: 'two days on the trek', concepts: [{ name: 'Earned', idea: 'a royal climb' }, { name: 'Rain', idea: 'a moody slog' }], chosen: 0, tone: 'epic', heroes: ['#1@2', '#2@4', '#3@1'],
  parts: [
    { role: 'hook', beats: 4, move: 'zoom-punch', clips: ['#1', '#2'], line: 'bro said two days?', purpose: 'where we are' },
    { role: 'build', beats: 4, move: 'cut', clips: ['#2', '#1'], purpose: 'how hard it was' },
    { role: 'ending', beats: 8, move: 'hold', clips: ['#3'], purpose: 'we made it' },
  ],
  signature: 'the hold', textStyles: ['rise-lines'], transitions: [], effects: [], graphics: [],
};
const plan = { ratio: '9:16', sections: [{ move: 'zoom-punch', beats: 4, clips: ['#1', '#2'], text: 'bro said two days?', textStyle: 'rise-lines', params: { every: 1 } }, { move: 'cut', beats: 4, clips: ['#2', '#1'] }, { move: 'hold', beats: 8, clips: ['#3'] }] };

try {
  assert.ok(REELS_TOOL_NAMES.has('reels_remember') && (REELS_READ_TOOL_NAMES as readonly string[]).includes('reels_remember') && ALWAYS_LOAD_TOOL_NAMES.has('reels_remember'));

  // no rules yet: stage 1 says nothing about them
  const a = editor('taste-a');
  const first = await directorOptions({}, a, deps) as Record<string, any>;
  assert.equal(first.yourRules, undefined);

  // project A: the user corrects the reel; the agent saves it, then a newer rule on the same subject replaces it
  assert.match((await execReelsTool('reels_remember', { rule: 'x' }, a, deps) as any).error, /subject is required/);
  directorTreatment(treatment, a);
  const saved = await execReelsTool('reels_remember', { subject: 'zoom-punch', rule: 'less zoom-punch' }, a, deps) as Record<string, any>;
  assert.equal(saved.ok, true);
  assert.match(saved.saved, /less zoom-punch \(two days on the trek, \d{4}-\d\d-\d\d\)/, 'the reel it came from defaults to its story');
  const replaced = await execReelsTool('reels_remember', { subject: 'Zoom-Punch', rule: 'no zoom-punch on the hook', reason: 'it feels cheap', reel: 'Goa trip' }, a, deps) as Record<string, any>;
  assert.match(replaced.replaced, /^less zoom-punch/);
  assert.equal(replaced.rules, 1);

  // project B, a new run: stage 1 carries the rule, the treatment is told its kit breaks it
  const b = editor('taste-b');
  const opts = await directorOptions({}, b, deps) as Record<string, any>;
  assert.deepEqual(opts.yourRules, [`no zoom-punch on the hook: it feels cheap (Goa trip, ${new Date().toISOString().slice(0, 10)})`]);
  assert.match(opts.yourRulesNote, /follow every one/);
  const t = directorTreatment(treatment, b) as Record<string, any>;
  assert.ok(t.findings.some((f: any) => /zoom-punch is in the kit and the user said "no zoom-punch on the hook"/.test(f.issue)), JSON.stringify(t.findings));

  // its critique: the rule is on the checklist and the plan's use of it is named
  const built = await directorBuild({ plan }, b, deps, async () => ({ images: [], body: {} })) as Record<string, any>;
  assert.equal(built.ok, true, JSON.stringify(built).slice(0, 300));
  const c = await critiqueOfLastBuild(b) as { body: Record<string, any> };
  assert.match(c.body.checklist, /10\. The user's rules from earlier reels .*"no zoom-punch on the hook: it feels cheap/);
  assert.match(c.body.yourRulesBroken[0], /the reel uses zoom-punch and the user said "no zoom-punch on the hook"/);

  // a critique in a later chat (the session lost its rules) reads them again
  updateDirectorSession('taste-b', { taste: undefined });
  const later = await execReelsTool('reels_director_critique', {}, b, deps) as Record<string, any>;
  assert.match(later.checklist, /no zoom-punch on the hook/);

  // deleted in the Director box: the next run has no rule, and a plan with the move is not flagged
  const id = ((await tasteOp(file, { op: 'list' })).rules as Array<{ id: string }>)[0]!.id;
  await tasteOp(file, { op: 'delete', id });
  const c2 = editor('taste-c');
  const again = await directorOptions({}, c2, deps) as Record<string, any>;
  assert.equal(again.yourRules, undefined);
  assert.deepEqual(directorSession('taste-c')?.taste, []);
  const t2 = directorTreatment(treatment, c2) as Record<string, any>;
  assert.ok(!t2.findings.some((f: any) => /the user said/.test(f.issue)));

  // the cached stage 1 (same media, same arguments) still reads the rules fresh
  await tasteOp(file, { op: 'remember', subject: 'ending', rule: 'never end on black' });
  // (a stage 1 is kept only when the visual model read the clips)
  const tagged = { api, shotTags: () => async (list: MediaAsset[]) => new Map(list.map((x) => [x.id, { scores: { scenery: 0.3 } }])) } as never;
  const e = editor('taste-e');
  await directorOptions({}, e, tagged);
  const cached = await directorOptions({}, e, tagged) as Record<string, any>;
  assert.ok(cached.cached, 'served from the stage 1 cache');
  assert.match(cached.yourRules[0], /never end on black/);

  // no taste API (tests, an older server): stage 1 works, remembering says so
  const plain = { api: { clipFeatures: async () => null, mediaFps: async (s: string[]) => s.map(() => 30), musicGrid: async () => null } } as never;
  assert.ok(Array.isArray((await directorOptions({}, editor('taste-d'), plain) as any).clips));
  assert.match((await execReelsTool('reels_remember', { subject: 'x', rule: 'y' }, editor('taste-d'), plain) as any).error, /not available/);

  assert.deepEqual(planIds({ look: 'teal', sections: [{ move: 'cut', transition: 'whip-pan', effects: [{ id: 'zoom-blur' }] } as never], graphics: [{ graphic: 'route-map' } as never], overlays: [{ style: 'slam' } as never] }).sort(), ['cut', 'route-map', 'slam', 'teal', 'whip-pan', 'zoom-blur']);
} finally {
  await rm(dir, { recursive: true, force: true });
}
console.log('tasteTool.verify ok');
