// Director eval: grade one directed project against its case (code checks + judge) and write the row, trace and section
// images in the build-eval layout (results.jsonl, traces/<id>_rep<k>.json, errors.jsonl).
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CODE_CHECKS, codeChecks, directedReel, type EvalCase } from './checks.ts';
import { JUDGE_CHECKS, JUDGE_MODEL, JUDGE_RATINGS, judgeReel, purposes, SYSTEM } from './judge.mts';
import { sectionSheets } from './sheet.mts';

export interface RunInfo { model?: string; usage?: Record<string, number>; perf?: Record<string, number | string>; meta?: Record<string, unknown> }

/** Grades and writes; returns the row, or undefined when the attempt went to errors.jsonl. */
export async function gradeAndWrite(flowDir: string, variant: string, c: EvalCase, rep: number, project: any, uploadsDir: string, info: RunInfo = {}) {
  const vdir = join(flowDir, variant);
  const rel = (p: string) => `${variant}/${p}`;
  mkdirSync(join(vdir, 'traces'), { recursive: true });
  mkdirSync(join(vdir, 'sheets'), { recursive: true });
  const code = codeChecks(project, c);
  const reel = directedReel(project);
  const grade: Record<string, number> = {};
  const explanation: Record<string, string> = {};
  for (const k of CODE_CHECKS) { if (code[k].pass !== null) grade[k] = code[k].pass ? 1 : 0; explanation[k] = code[k].evidence; }

  let judge: Awaited<ReturnType<typeof judgeReel>> | undefined;
  const attachments: Array<{ kind: string; ref: string; alt: string }> = [];
  if (code.applied.pass) {
    try {
      const sheets = await sectionSheets(project, uploadsDir);
      for (const s of sheets) {
        const name = s.section === 0 ? 'hook' : `s${s.section}`;
        const ref = `sheets/${c.id}_rep${rep}_${name}.jpg`;
        writeFileSync(join(vdir, ref), s.jpeg);
        attachments.push({ kind: 'image', ref: rel(ref), alt: `${name} ${s.from.toFixed(1)}-${s.to.toFixed(1)} s` });
      }
      judge = await judgeReel(c, reel!.lines, sheets, purposes(reel!.shotPlan));
    } catch (e: any) {
      appendFileSync(join(vdir, 'errors.jsonl'), `${JSON.stringify({ prompt_id: c.id, rep, failure: e.failure ?? 'grader-error', error: String(e.message ?? e).slice(0, 500), model: info.model, usage: info.usage })}\n`);
      return undefined;
    }
    for (const k of JUDGE_CHECKS) {
      const v = judge.checks[k];
      if (v.verdict !== 'n/a') grade[k] = v.verdict === 'yes' ? 1 : 0;
      explanation[k] = `${v.verdict} (${v.votes}): ${v.evidence}`;
    }
  }
  const scored = Object.entries(grade);
  // 1-5 scores ride along (scaled to 0-1) but do not decide the pass
  const ratings: Record<string, number> = {};
  for (const k of JUDGE_RATINGS) {
    const r = judge?.ratings[k];
    if (!r) continue;
    ratings[k] = (r.score - 1) / 4;
    explanation[k] = `${r.score}/5 (${r.votes.join(', ')}): ${r.evidence}`;
  }
  // the hillclimb target (2026-12-04, the user: "best hooks into reels and interesting"): the two 1-5 scores and the
  // hook and payoff checks, each 0-1, averaged; a reel that did not build scores 0
  // RS-1317: the number to compare reels by is this one, not `share`: length, format, sound and the like pass on every
  // reel (0.56 was the lowest share of 14 runs), so they are gates and only pull the share up
  const mean = (v: Array<number | undefined>) => v.reduce((a: number, x) => a + (x ?? 0), 0) / v.length;
  const parts = [ratings.stopScroll, ratings.watchToEnd, mean([grade.hookFirstFrame, grade.hookChanges, grade.hookBestShot]), grade.hookWords, grade.payoff];
  ratings.hookPayoff = code.applied.pass ? parts.reduce((a: number, v) => a + (v ?? 0), 0) / parts.length : 0;
  const row = {
    prompt_id: c.id, rep, prompt: c.story, tags: c.tags,
    grade: { hookPayoff: ratings.hookPayoff ?? 0, pass: scored.length && scored.every(([, v]) => v === 1) ? 1 : 0, share: scored.length ? scored.filter(([, v]) => v === 1).length / scored.length : 0, ...grade, ...ratings },
    explanation, status: 'ok', stop_reason: 'end_turn',
    model: info.model, usage: info.usage, judge_model: judge?.model ?? JUDGE_MODEL, judge_usage: judge?.usage,
    ...info.perf, attachments, meta: { lines: reel?.lines ?? [], seconds: reel?.seconds, ...info.meta },
  };
  appendFileSync(join(vdir, 'results.jsonl'), `${JSON.stringify(row)}\n`);
  const trace = [
    { role: 'system', content: SYSTEM },
    { role: 'user', content: judge?.prompt ?? '(not judged: no reel applied)', attachments },
    { role: 'assistant', content: JSON.stringify({ code, judge: judge?.checks, ratings: judge?.ratings, votes: judge ? JSON.parse(judge.raw) : undefined }, null, 2) },
  ];
  writeFileSync(join(vdir, 'traces', `${c.id}_rep${rep}.json`), JSON.stringify(trace, null, 2));
  return row;
}
