// Director stage 4 (RS-1214, RS-1216): the critique looks closer at the built reel and asks for the three largest
// defects; the fix repairs them in place, rebuilding only the sections they name while every other section comes back
// with the same clips and moments. The fix is also how a later chat edits a director reel (RS-1222): with no changes
// it returns the treatment and plan saved with the reel.
import type { AgentContext } from '../../agent/context';
import { execFramesTool } from '../../agent/tools/frames-tool';
import { framesAllowed } from '../framePrivacy';
import { lintReel } from '../reelLint';
import { critiqueFrames, critiquePlan, criticBrief, parseDefects } from '../director/critique';
import { NOT_BUILT, builtOnTimeline, directorSession, restoreDirectorSession, updateDirectorSession } from '../director/directorSession';
import { checkAgainstReference } from '../director/reference';
import type { Treatment } from '../director/treatment';
import { directorVisuals, runBuild } from './directorTools';
import { tasteForCritique } from './tasteTool';
import { factsReportLine } from '../director/ownKnowledge';
import { songReportLine } from '../exportMusic';
import { shotReelAnswer } from './shotReel';
import { projectId, type ReelsDeps } from './reelsTools';

/** Frames the frame tool renders in one call (one contact sheet each). */
const FRAMES_PER_SHEET = 8;

/**
 * Render frames in sheets of eight, labelled for the agent ("image 2: [1] 4.5s s1 hold mid · ..."). RS-1258: the sheets
 * render at once (each in a few tabs on the server): 18 critique frames took 12.6 s one sheet after another, ~5 s now.
 */
export async function frameSheets(picks: Array<{ frame: number; label: string }>, fps: number, ctx: AgentContext, render: (frames: number[]) => Promise<unknown> = (frames) => execFramesTool('view_timeline_frames', { frames }, ctx)): Promise<{ images: unknown[]; sheets: string[]; error?: string }> {
  const images: unknown[] = [];
  const sheets: string[] = [];
  if (!framesAllowed(projectId(ctx))) return { images, sheets };
  const chunks: Array<typeof picks> = [];
  for (let i = 0; i < picks.length; i += FRAMES_PER_SHEET) chunks.push(picks.slice(i, i + FRAMES_PER_SHEET));
  ctx.onToolProgress?.(`Looking closer (${picks.length} frames)`);
  // a failed render says why (a missing media file, a render error): swallowed, the agent saw "frames unavailable" and
  // called view_timeline_frames only to read the error (5 of 9 runs, 2026-11-06/07)
  let error: string | undefined;
  type Out = { __images?: unknown[]; error?: unknown } | null;
  const once = (chunk: typeof picks) => render(chunk.map((p) => p.frame))
    .catch((e: unknown) => ({ error: e instanceof Error ? e.message : String(e) })) as Promise<Out>;
  // a crash of the render browser fails a sheet that renders fine a moment later: try it once more (Goa run, 2026-12-01)
  const rendered = await Promise.all(chunks.map(async (chunk) => {
    const out = await once(chunk);
    return typeof out?.error === 'string' && RENDERER_CRASH.test(out.error) ? once(chunk) : out;
  }));
  rendered.forEach((out, i) => {
    if (typeof out?.error === 'string' && out.error) error ??= out.error;
    if (!out?.__images?.length) return;
    images.push(...out.__images);
    sheets.push(`image ${images.length}: ${chunks[i]!.map((p, j) => `[${j + 1}] ${(p.frame / fps).toFixed(1)}s ${p.label}`).join(' · ')}`);
  });
  return { images, sheets, ...(error ? { error } : {}) };
}

/** The frame renderer's own browser went away (Remotion "Target closed", a lost session): nothing wrong with the reel. */
export const RENDERER_CRASH = /target closed|session closed|browser has disconnected|browser (?:was )?closed|page crashed/i;

/**
 * What a stage says when its frames did not render: the reason, and that the section is broken until it is fixed. A
 * renderer crash is not the reel's fault: on 2026-12-01 "Target closed" sent the agent to recast three good sections.
 */
export const framesFailed = (error: string | undefined, fallback: string) => (!error ? fallback
  : RENDERER_CRASH.test(error)
    ? `frames did not render: the frame renderer crashed (${error.slice(0, 160)}), not the reel. Judge from the plan and the checks; do not change sections for this, and do not call view_timeline_frames.`
    : `frames did not render: ${error.slice(0, 400)}. The reel cannot render or export like this: fix the section that uses that file (drop the effect or move, or cast another clip) with reels_director_fix; do not call view_timeline_frames.`);

/** The checks that need no frames, on the last build: the plan against the treatment, the sound, the reference. */
function buildChecks(session: NonNullable<ReturnType<typeof directorSession>>, ctx: AgentContext) {
  const built = session.lastBuild!;
  const ref = session.reference?.profile;
  return {
    findings: critiquePlan(built.plan, built.spans, session.treatment, (ref) => (directorVisuals(ctx).findIndex((a) => a.id === ref.split('@')[0]) + 1) || undefined),
    soundFindings: built.sound ?? [],
    ...(ref ? {
      referenceFindings: checkAgainstReference(ref, { shotSec: built.shotSec ?? [], ...(built.plan.look ? { look: built.plan.look } : {}), sectionLooks: built.plan.sections.flatMap((x) => (x.look ? [x.look] : [])) }),
    } : {}),
  };
}

/** The treatment in brief, as the critique and the fix hand it back. */
const treatmentBrief = (t?: Treatment) => (t ? {
  // (a key named "signature" is redacted as a secret on its way to an external agent: runtime-artifact.ts SIGNED_QUERY)
  tone: t.tone, signatureMoment: t.signature, concept: t.concepts[t.chosen]?.name,
  ...(t.styleGuide ? { styleGuide: t.styleGuide } : {}),
} : undefined);

/**
 * RS-1214 stage 4: a closer look at the built reel (about three frames a section and every line at its fullest, in
 * sheets of eight) with the critic's checklist and the checks frames cannot show. RS-1216: it asks for the three
 * largest defects, which reels_director_fix repairs section by section.
 */
export async function directorCritique(ctx: AgentContext): Promise<unknown> {
  const shotReel = shotReelAnswer(ctx, 'critique');
  if (shotReel) return shotReel;
  const critique = await critiqueOfLastBuild(ctx);
  if ('error' in critique) return critique;
  const { images, body } = critique;
  return {
    ...(images.length ? { __images: images } : {}),
    ...body,
    next: `Name the three largest defects (section, at, evidence, fix) and call reels_director_fix with them and the changed sections only; every other section comes back exactly as it is. If nothing is wrong, ${FINISH}` + songReportLine(ctx.getState()) + factsLine(projectId(ctx)),
  };
}

/** RS-1315: what the agent put on screen from its own knowledge, for the report. */
const factsLine = (id: string) => factsReportLine(directorSession(id)?.treatment, directorSession(id)?.lastBuild?.plan);

/** How every director stage that can end the run says to end it (RS-1258: the report was 1-4k characters, 7-20 s). */
export const FINISH = 'finish: review_edit_session if you opened an edit session (nothing reaches the timeline until it returns applied), then report in at most three short lines (under 60 words in all: the concept and structure in one sentence, the length and song, two things they could ask next). No list of sections, no times per part, no "how it plays".';

/**
 * The critique of the last build: about three frames a section and each line at its fullest, the checks frames cannot
 * show and the critic's checklist. RS-1258: the first build of a run returns it itself (the agent always called the
 * critique next without a thought: 2-5 s of model time and a second render of frames).
 */
export async function critiqueOfLastBuild(ctx: AgentContext): Promise<{ error: string } | { images: unknown[]; body: Record<string, unknown> }> {
  const id = projectId(ctx);
  const session = restoreDirectorSession(id, ctx.getState().items as never);
  const built = session?.lastBuild;
  if (!session || !built) return { error: 'Nothing to critique yet: build the reel with reels_director_build first (the critique reads the last director build).' };
  if (!builtOnTimeline(session, ctx.getState().items as never)) return { error: `${NOT_BUILT}. Build the plan again with reels_director_build (replaceTimeline true); then critique.` };
  const fps = ctx.getState().fps;
  const { images, sheets, error: frameError } = await frameSheets(critiqueFrames(built.plan, built.spans, fps), fps, ctx);
  updateDirectorSession(id, { lastBuild: { ...built, fixes: 0, defects: [] } });
  const lint = lintReel(ctx.getState());
  const brief = treatmentBrief(session.treatment);
  // RS-1275: the user's rules, on the checklist and against the ids the plan uses
  const taste = tasteForCritique(session.taste ?? directorSession(id)?.taste ?? [], built.plan);
  return {
    images,
    body: {
      frames: images.length && !frameError ? sheets : framesFailed(frameError, 'frames unavailable: judge from the plan and the checks'),
      ...(images.length && frameError ? { sheets } : {}),
      sections: built.spans.map((sp, k) => `s${k} ${built.plan.sections[k]!.move} ${sp.from.toFixed(1)}-${sp.to.toFixed(1)} s`),
      ...buildChecks(session, ctx),
      textWarnings: lint.issues.slice(0, 8).map((x) => x.message),
      ...(brief ? { treatment: brief } : {}),
      ...(taste.breaks.length ? { yourRulesBroken: taste.breaks } : {}),
      checklist: criticBrief(session.treatment, taste.lines),
    },
  };
}

/** Fix rounds after a critique; then the run finishes and says what is left. */
const MAX_FIX_ROUNDS = 3;

/** Plan fields a fix may change besides sections. */
const PLAN_FIELDS = ['look', 'sfx', 'musicStart', 'overlays', 'graphics', 'tone'] as const;

/**
 * RS-1216: repair named defects in place. The changed sections are rebuilt; every other one comes back with the same
 * clips and the same moments (the plan's `keep`), and only the changed sections are shown again. With no changes it
 * returns the saved treatment and plan (RS-1222), so a later chat edit starts from the director's intent.
 */
/** RS-1273 (3): the user's words ask for clips the reel left out, or another length. */
export function needsRebuild(request: string): boolean {
  const r = request.toLowerCase();
  const clips = /\b(clips?|videos?|footage|shots)\b/.test(r) && /\b(missing|missed|left out|leave out|all (of )?(my|the)|every (clip|video|shot)|include|rest of)\b|\b(add|use) (\w+ )?(more|other) /.test(r);
  // a number of seconds is the reel's length only when said of the reel ("make the freeze 2 seconds" is a fix)
  const secs = '\\d{1,3}\\s*(s|sec|secs|seconds)\\b';
  const length = new RegExp(`\\b(reel|it|video|length)\\b[^.,;]{0,20}?\\b${secs}|\\b${secs}[\\s-]*(long|reel|video)\\b|\\b(up to|feel free)\\b.*\\b${secs}`).test(r) || /\b(longer|shorter)\b/.test(r);
  return clips || length;
}

/**
 * The round this fix is. A change the user asks for starts a new count: the rounds after a critique are the agent's own,
 * and a later chat message ("the clip at 0:04 is just the car's handle") is the user's. Counted across messages, one
 * reel's fourth request came back "round 5 of 3" and told the agent to stop before it checked its fix (run of 2026-11-30).
 * The user's words come as `request`, or as a defect whose evidence quotes them ("user: ...").
 */
export function fixRound(previous: number | undefined, request: unknown, defects: ReadonlyArray<{ evidence: string }>): number {
  const asked = (typeof request === 'string' && request.trim() !== '') || defects.some((d) => /^\s*(the\s+)?user\b/i.test(d.evidence));
  return asked ? 1 : (previous ?? 0) + 1;
}

export async function directorFix(args: Record<string, unknown>, ctx: AgentContext, deps: ReelsDeps): Promise<unknown> {
  const shotReel = shotReelAnswer(ctx, 'fix');
  if (shotReel) return shotReel;
  const id = projectId(ctx);
  const session = restoreDirectorSession(id, ctx.getState().items as never);
  const built = session?.lastBuild;
  if (!session || !built) return { error: 'There is no director reel to fix: the timeline has no director build (build one with reels_director_build).' };
  const n = built.plan.sections.length;
  const raw = (args.sections && typeof args.sections === 'object' && !Array.isArray(args.sections) ? args.sections : {}) as Record<string, unknown>;
  const top = (args.plan && typeof args.plan === 'object' ? args.plan : {}) as Record<string, unknown>;
  const changes = Object.keys(raw).length + PLAN_FIELDS.filter((k) => k in top).length;
  if (!changes) {
    const onTimeline = builtOnTimeline(session, ctx.getState().items as never);
    return {
      ...(onTimeline ? {} : { built: false, warning: NOT_BUILT }),
      ...(session.treatment ? { treatment: { ...treatmentBrief(session.treatment), story: session.treatment.story, parts: session.treatment.parts } } : {}),
      plan: built.plan,
      sections: built.spans.map((sp, k) => `s${k} ${built.plan.sections[k]!.move} ${sp.from.toFixed(1)}-${sp.to.toFixed(1)} s`),
      ...(built.defects?.length ? { openDefects: built.defects } : {}),
      next: !onTimeline ? 'Nothing of this plan is on the timeline: build it with reels_director_build (this plan, replaceTimeline true) before you critique, fix or report it.' : 'This is the reel as directed. To change it, call reels_director_fix again with `sections` ({ "<index>": the whole new section }) and/or `plan` (look, sfx, musicStart, overlays, graphics, tone), plus `request` (the user\'s words) or `defects`. Keep the treatment\'s tone and kit unless the user asks for a new feel.',
    };
  }
  // RS-1273 (3): more clips or a new length cannot come from a fix (it keeps the sections there are)
  if (typeof args.request === 'string' && needsRebuild(args.request)) {
    return { error: `"${args.request.slice(0, 120)}" needs a rebuild, not a fix: a fix only swaps shots inside the sections there are. Call reels_director_options again (cached: it returns at once when the media did not change), then reels_director_build with replaceTimeline true, the length in brief, and brief.useAll true when they want all their clips (add flash-cuts or zoom-punch sections so every clip fits).` };
  }
  if (args.defects === undefined && typeof args.request !== 'string') return { error: 'Say why: `defects` (from the critique: section, at, evidence, fix) or `request` (the user\'s words for this change).' };
  let defects: ReturnType<typeof parseDefects> | undefined;
  if (args.defects !== undefined) {
    defects = parseDefects(args.defects, n, built.spans);
    if (!defects.ok) return { error: `The defects are incomplete: ${defects.errors.join('; ')}` };
  }
  const rounds = fixRound(built.fixes, args.request, defects?.ok ? defects.defects : []);
  const changed = new Set<number>();
  const sections = built.plan.sections.map((s) => ({ ...s }));
  for (const [key, section] of Object.entries(raw)) {
    const k = Number(key);
    if (!Number.isInteger(k) || k < 0 || k >= n) return { error: `sections: "${key}" is not a section index (0-${n - 1}); to add or remove sections, rebuild with reels_director_build` };
    if (!section || typeof section !== 'object') return { error: `sections["${key}"]: give the whole new section` };
    sections[k] = section as never;
    changed.add(k);
  }
  // a change to a line or graphic across sections shows in every section it touches; a reel-wide change in all of them
  for (const field of ['overlays', 'graphics'] as const) {
    if (!(field in top) || !Array.isArray(top[field])) continue;
    const key = (x: unknown) => JSON.stringify(x);
    const before = (built.plan[field] ?? []) as Array<{ from?: number; to?: number }>;
    const after = top[field] as Array<{ from?: number; to?: number }>;
    const was = new Set(before.map(key)), is = new Set(after.map(key));
    for (const x of [...before.filter((b) => !is.has(key(b))), ...after.filter((a) => !was.has(key(a)))]) {
      for (let k = Number(x.from ?? 0); k <= Number(x.to ?? x.from ?? 0) && k < n; k += 1) changed.add(k);
    }
  }
  if (['look', 'musicStart', 'tone', 'sfx'].some((f) => f in top)) for (let k = 0; k < n; k += 1) changed.add(k);
  const { keep: _replayed, ...last } = built.plan;
  const plan = { ...last, ...Object.fromEntries(PLAN_FIELDS.filter((k) => k in top).map((k) => [k, top[k]])), sections };
  // a section rebuilt with new beats moves the ones after it; they keep their shots
  const keep = sections.map((_, k) => (changed.has(k) || !built.clips?.[k] ? null : { clips: built.clips[k]!, moments: built.moments?.[k] ?? [] }));
  ctx.onToolProgress?.(`Fixing section${changed.size === 1 ? '' : 's'} ${[...changed].join(', ')}`);
  const out = await runBuild({ plan, keep, replaceTimeline: true, fixRound: rounds, defects: defects?.ok ? defects.defects : [], ...(typeof args.request === 'string' && args.request.trim() ? { userRequest: true } : {}) }, ctx, deps);
  if ('error' in out) return out;
  if ('building' in out) return { building: `still waiting for ${out.building}; nothing changed yet`, next: 'Call reels_director_fix again now with the same arguments (the analysis goes on meanwhile). Do not change the fix for this.' };
  const fps = ctx.getState().fps;
  const picks = critiqueFrames(out.plan, out.spans, fps).filter((p) => [...changed].some((k) => p.label.startsWith(`s${k} `) || (p.frame >= out.spans[k]!.from * fps && p.frame < out.spans[k]!.to * fps)));
  const { images, sheets, error: frameError } = await frameSheets(picks, fps, ctx);
  const last1 = rounds >= MAX_FIX_ROUNDS;
  return {
    ...(images.length ? { __images: images } : {}),
    ok: true, round: `${rounds} of ${MAX_FIX_ROUNDS}`, rebuilt: [...changed].sort((a, b) => a - b), seconds: out.seconds,
    frames: images.length && !frameError ? sheets : framesFailed(frameError, 'frames unavailable'),
    ...(images.length && frameError ? { sheets } : {}),
    ...(defects?.ok ? { defects: defects.defects } : {}),
    ...buildChecks(directorSession(id)!, ctx),
    review: out.findings, notes: out.notes,
    next: (last1
      ? 'That was the last fix round: finish, and say in one line what still looks off, if anything.'
      : 'Judge only these frames: is each defect gone, and is nothing new broken? If so, finish. If not, name what remains (up to three, worst first) and call reels_director_fix again.')
      + ` To ${FINISH}` + songReportLine(ctx.getState()) + factsLine(id),
  };
}
