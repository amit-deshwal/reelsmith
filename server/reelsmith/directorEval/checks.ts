// Director eval (build-eval, 2026-12-02): the code checks on a directed project, graded against the eval case it came
// from. Pure: reads the saved project document. The judge checks (faces, readability, hook, tone, must-show) are in
// judge.mts; a run passes only when every check that applies to it holds.
import { copiedRun } from '../../../src/reelsmith/director/copyLines.ts';
import { BLACK, type ShotPlan } from '../../../shared/reelsmith/shotPlan.ts';

export interface EvalCase {
  id: string;
  tags: string[];
  ratio: string;
  song: boolean;
  story: string;
  checks: { seconds?: [number, number]; mustShow?: string[]; endsOn?: string; songStart?: number; noSong?: boolean; calm?: boolean };
}

/** yes / no, or null when the check does not apply to this case */
export interface Verdict { pass: boolean | null; evidence: string }
export const CODE_CHECKS = ['applied', 'length', 'ratio', 'sound', 'ownLines', 'lineAtStart', 'quickFirstCut', 'noRepeatShots'] as const;
export type CodeCheck = (typeof CODE_CHECKS)[number];

type Item = { kind: string; startFrame: number; durationInFrames: number; sourceAssetId?: string; srcInFrame?: number; playbackRate?: number; name?: string; props?: Record<string, any> };
type Timeline = { fps: number; width: number; height: number; items: Item[] };
type Project = { assets: Array<{ id: string; kind: string; name: string }>; timelines: Timeline[]; activeTimelineId?: string };

export interface DirectedReel {
  timeline: Timeline;
  run: Record<string, any> | undefined;
  seconds: number;
  /** the on-screen lines the director placed */
  lines: string[];
  /** section spans in seconds, from the run */
  spans: Array<{ from: number; to: number }>;
  /** a reel built from a shot plan (RS-1320): when its first shot ends, and whether it has title cards on black */
  shotPlan?: { firstCut: number; blackCards: boolean; wordsBehind: boolean };
}

/** Sections of a shot plan for the judge: its parts, and a long part in pieces of about this many beats. */
const SECTION_BEATS = 6;

/** What the grader reads off a shot plan. The song keeps one tempo, so a beat is the reel's length over the plan's beats. */
function shotPlanReel(plan: ShotPlan, seconds: number): Pick<DirectedReel, 'spans' | 'lines'> & { shotPlan: NonNullable<DirectedReel['shotPlan']> } {
  const beat = seconds / plan.shots.reduce((n, s) => n + s.beats, 0);
  const starts: number[] = [];
  let at = 0, part: string | undefined;
  for (const s of plan.shots) {
    if (!starts.length || (s.part && s.part !== part) || (part !== 'burst' && at - starts.at(-1)! >= SECTION_BEATS)) starts.push(at);
    part = s.part ?? part;
    at += s.beats;
  }
  const lines = [
    ...plan.shots.flatMap((s) => (s.text ? [s.text.text] : [])),
    ...[...(plan.words ?? [])].sort((a, b) => a.beat - b.beat).flatMap((w) => [w.parts === 'swap' ? w.text.split('|').filter((t, k, all) => !all.slice(k + 1).some((l) => l.includes(t.trim()))).join(' / ') : w.text.replace(/\|/g, ''), ...(w.sub ? [w.sub.text] : [])]),
  ];
  return {
    spans: starts.map((b, i) => ({ from: b * beat, to: (starts[i + 1] ?? at) * beat })), lines,
    shotPlan: { firstCut: plan.shots[0]!.beats * beat, blackCards: plan.shots.some((s) => s.clip === BLACK), wordsBehind: !!plan.words?.some((w) => w.behind) },
  };
}

export function directedReel(project: Project): DirectedReel | undefined {
  const timeline = (project.timelines.find((t: any) => t.id === project.activeTimelineId) ?? project.timelines[0]);
  if (!timeline) return undefined;
  const run = timeline.items.find((i) => i.props?.rsDirector)?.props?.rsDirector;
  const end = Math.max(0, ...timeline.items.filter((i) => i.kind !== 'audio').map((i) => i.startFrame + i.durationInFrames));
  const plan = timeline.items.find((i) => i.props?.rsShotPlan)?.props?.rsShotPlan as ShotPlan | undefined;
  if (plan?.shots.length && end > 0) return { timeline, run: { rsShotPlan: plan }, seconds: end / timeline.fps, ...shotPlanReel(plan, end / timeline.fps) };
  // lines are text items and the text engine's motion graphics (word slam, rising lines, ...); a graphic's kicker counts too
  const lines = timeline.items.filter((i) => (i.kind === 'text' || i.kind === 'motion-graphic') && (typeof i.props?.text === 'string' || typeof i.props?.rsLineText === 'string'))
    .sort((a, b) => a.startFrame - b.startFrame)
    .flatMap((i) => [i.props?.rsLineText ?? i.props?.text, typeof i.props?.kicker === 'string' ? i.props.kicker : undefined])
    .map((t) => String(t ?? '').replace(/\*/g, '').replace(/\s+/g, ' ').trim()).filter(Boolean); // *word* marks a highlight
  return { timeline, run, seconds: end / timeline.fps, lines, spans: run?.build?.spans ?? [] };
}

const ratioOf = (r: string) => { const [w, h] = r.split(':').map(Number); return w! / h!; };

export function codeChecks(project: Project, c: EvalCase): Record<CodeCheck, Verdict> {
  const reel = directedReel(project);
  if (!reel?.run || reel.seconds <= 0) {
    const none = { pass: false, evidence: 'no directed reel on the timeline' };
    return { applied: none, length: none, ratio: none, sound: none, ownLines: none, lineAtStart: none, quickFirstCut: none, noRepeatShots: none };
  }
  const { timeline, seconds, lines } = reel;
  const applied = { pass: true, evidence: `${seconds.toFixed(1)} s, ${reel.spans.length} sections` };

  const range = c.checks.seconds;
  const length = range
    ? { pass: seconds >= range[0] && seconds <= range[1], evidence: `${seconds.toFixed(1)} s, asked ${range[0]}-${range[1]} s` }
    : { pass: null, evidence: `${seconds.toFixed(1)} s, no length asked` };

  const got = timeline.width / timeline.height;
  const ratio = { pass: Math.abs(got - ratioOf(c.ratio)) < 0.01, evidence: `${timeline.width}x${timeline.height}, asked ${c.ratio}` };

  // the user's song is an imported audio asset; library tracks have ids like "aud_drive"
  const imported = new Set(project.assets.filter((a) => a.kind === 'audio').map((a) => a.id));
  const songs = timeline.items.filter((i) => i.kind === 'audio' && i.sourceAssetId && imported.has(i.sourceAssetId));
  const library = timeline.items.filter((i) => i.kind === 'audio' && i.sourceAssetId && !imported.has(i.sourceAssetId));
  let sound: Verdict;
  if (!c.song) {
    sound = { pass: songs.length === 0 && library.length === 0, evidence: songs.length || library.length ? `a song is on the timeline (${[...songs, ...library].map((i) => i.name).join(', ')})` : 'no song, clips keep their sound' };
  } else if (!songs.length) {
    sound = { pass: false, evidence: library.length ? `library song used instead (${library.map((i) => i.name).join(', ')})` : 'no song on the timeline' };
  } else if (c.checks.songStart !== undefined) {
    const start = (songs[0]!.srcInFrame ?? 0) / timeline.fps;
    sound = { pass: Math.abs(start - c.checks.songStart) <= 1, evidence: `song starts at ${start.toFixed(1)} s, asked ${c.checks.songStart} s` };
  } else {
    sound = { pass: true, evidence: `imported song on the timeline (${songs[0]!.name})` };
  }

  const copied = lines.map((l) => [l, copiedRun(l, c.story)] as const).filter(([, run]) => run);
  const ownLines = !lines.length
    ? { pass: null, evidence: 'no on-screen lines' }
    : { pass: copied.length === 0, evidence: copied.length ? copied.map(([l, r]) => `"${l}" copies "${r}"`).join('; ') : `${lines.length} lines, none copied` };

  return { applied, length, ratio, sound, ownLines, ...hookAndVariety(timeline, reel, c) };
}

/** A line read at frame 0 stops the scroll; the hook's first picture has to give way to the next by this. */
export const LINE_BY_SEC = 0.3;
export const FIRST_CUT_BY_SEC = 2;

const isLine = (i: Item) => (i.kind === 'text' || i.kind === 'motion-graphic') && (typeof i.props?.text === 'string' || typeof i.props?.rsLineText === 'string');
const isShot = (i: Item) => (i.kind === 'video' || i.kind === 'image') && !!i.sourceAssetId;

/** The hook (a line on screen at once, a first cut by 2 s; a calm brief may hold) and the same shot shown twice. */
function hookAndVariety(timeline: Timeline, { spans, shotPlan }: DirectedReel, c: EvalCase): { lineAtStart: Verdict; quickFirstCut: Verdict; noRepeatShots: Verdict } {
  const { fps } = timeline;
  const first = timeline.items.filter(isLine).sort((a, b) => a.startFrame - b.startFrame)[0];
  const lineAtStart = !first
    ? { pass: false, evidence: 'no line on screen anywhere' }
    : { pass: first.startFrame / fps <= LINE_BY_SEC, evidence: `first line at ${(first.startFrame / fps).toFixed(2)} s` };
  // the first picture change: the end of the earliest shot that starts at 0 (a shot under it, a split grid, still counts)
  const opening = timeline.items.filter((i) => isShot(i) && i.startFrame === 0);
  // (a shot plan's shots are cut in pieces where their speed changes, so its first cut is read off the plan)
  const firstCut = shotPlan ? shotPlan.firstCut : opening.length ? Math.min(...opening.map((i) => i.durationInFrames)) / fps : 0;
  const quickFirstCut = c.checks.calm
    ? { pass: null, evidence: `first cut at ${firstCut.toFixed(1)} s (calm brief: a hold is fine)` }
    : { pass: firstCut > 0 && firstCut <= FIRST_CUT_BY_SEC, evidence: opening.length ? `first cut at ${firstCut.toFixed(1)} s` : 'no shot at 0 s' };
  return { lineAtStart, quickFirstCut, noRepeatShots: repeatShots(timeline, spans[0]?.to ?? 0) };
}

/**
 * The same moment of a clip shown twice with other shots between: the viewer has seen it. A repeat straight after itself
 * (a stutter or echo cut) and a shot layered over another (split grid, cut-out) are moves, not repeats; so is a flash in the
 * hook (before `hookEndSec`) of a moment the reel comes back to, which is the tease (RS-1271).
 */
export function repeatShots(timeline: Timeline, hookEndSec = 0): Verdict {
  const { fps } = timeline;
  const shots = timeline.items.filter(isShot).map((i) => {
    const rate = i.playbackRate ?? 1;
    const from = i.srcInFrame ?? 0;
    return { i, from, to: from + i.durationInFrames * rate };
  }).sort((a, b) => a.i.startFrame - b.i.startFrame);
  const found: string[] = [];
  for (let a = 0; a < shots.length; a++) {
    for (let b = a + 1; b < shots.length; b++) {
      const x = shots[a]!, y = shots[b]!;
      if (x.i.sourceAssetId !== y.i.sourceAssetId || x.i.startFrame < hookEndSec * fps) continue;
      const gap = y.i.startFrame - (x.i.startFrame + x.i.durationInFrames);
      if (gap <= fps / 2) continue; // back to back, or on screen together
      const overlap = Math.min(x.to, y.to) - Math.max(x.from, y.from);
      if (overlap > 0.5 * Math.min(x.to - x.from, y.to - y.from)) found.push(`${(x.i.startFrame / fps).toFixed(1)} s again at ${(y.i.startFrame / fps).toFixed(1)} s`);
    }
  }
  return { pass: found.length === 0, evidence: found.length ? `same shot twice: ${found.slice(0, 4).join('; ')}` : `${shots.length} shots, none shown twice` };
}
