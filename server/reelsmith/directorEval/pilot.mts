// Director eval pilot: grade the directed Goa projects already saved in the dev profiles (no new director runs), to
// check the grader against the user's own eye before the eval spends any runs.
//   node --import tsx server/reelsmith/directorEval/pilot.mts <flow dir>
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import type { EvalCase } from './checks.ts';
import { gradeAndWrite } from './grade.mts';

const flow = process.argv[2];
if (!flow) throw new Error('usage: pilot.mts <flow dir>');
const cases: EvalCase[] = readFileSync(join(flow, '..', 'director-run', 'cases.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
const profiles = join(homedir(), '.reelsmith', 'dev-profiles');
const GOA = join(homedir(), 'Downloads', 'Gao trip reels video');

const seen = new Map<string, { project: any; uploads: string }>();
for (const p of readdirSync(profiles)) {
  const db = join(profiles, p, 'project-store-v1.sqlite3');
  if (!existsSync(db)) continue;
  let rows = '';
  try {
    rows = execFileSync('sqlite3', ['-json', db, "select k, v from kv where k like 'project:%' and v like '%director@1%' and v like '%IMG_26%'"], { maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'ignore'] }).toString();
  } catch { continue; } // a profile with no project table yet
  for (const { k, v } of (rows.trim() ? JSON.parse(rows) : []) as Array<{ k: string; v: string }>) {
    const project = JSON.parse(v);
    if (seen.has(k)) continue;
    const profileUploads = join(profiles, p, 'media', 'uploads');
    // only what the frames draw has to be on disk (stills carry no sound); a cleaned-away upload is linked back to the
    // Goa original of the same name (pilot only: the eval's own runs keep their uploads)
    const srcs: string[] = [...new Set<string>(project.timelines.flatMap((t: any) => t.items).filter((it: any) => it.kind !== 'audio' && it.src?.startsWith('/media/uploads/')).map((it: any) => it.src.slice('/media/uploads/'.length)))];
    const missing = srcs.filter((f) => !existsSync(join(profileUploads, f)));
    let uploads = profileUploads;
    if (missing.length) {
      const byName = (f: string) => {
        const a = project.assets.find((x: any) => x.src === `/media/uploads/${f}` || f.startsWith(String(x.src ?? '').slice('/media/uploads/'.length).split('.')[0]));
        const orig = a && join(GOA, a.sourceFilename ?? a.name);
        return orig && existsSync(orig) ? orig : undefined;
      };
      if (!missing.every(byName)) continue;
      uploads = mkdtempSync(join(tmpdir(), 'rs-pilot-uploads-'));
      for (const f of srcs) symlinkSync(existsSync(join(profileUploads, f)) ? join(profileUploads, f) : byName(f)!, join(uploads, f));
    }
    seen.set(k, { project, uploads });
  }
}

/** The case a saved run answers: the eval case with the same brief, else one made from the brief alone. */
function caseFor(project: any, i: number): EvalCase {
  const run = project.timelines.flatMap((t: any) => t.items).find((it: any) => it.props?.rsDirector)?.props.rsDirector;
  const story: string = run?.treatment?.story ?? '';
  const known = cases.find((c) => c.story.trim() === story.trim());
  if (known) return { ...known, id: `pilot-${known.id}` };
  const secs = /(\d+)\s*(?:s\b|sec|second)/i.exec(story);
  return {
    id: `pilot-${i + 1}`, tags: ['pilot', run?.build?.plan?.ratio ?? '?'], ratio: run?.build?.plan?.ratio ?? '9:16',
    song: !/no music|no song/i.test(story), story,
    checks: secs ? { seconds: [Number(secs[1]) - 3, Number(secs[1]) + 3] } : {},
  };
}

rmSync(join(flow, 'baseline'), { recursive: true, force: true });
let i = 0;
for (const [key, { project, uploads }] of seen) {
  const c = caseFor(project, i++);
  const t0 = Date.now();
  const row = await gradeAndWrite(flow, 'baseline', c, 0, project, uploads, { meta: { project: key } });
  console.log(`${c.id}: ${row ? `pass ${row.grade.pass}, share ${row.grade.share.toFixed(2)}` : 'error (see errors.jsonl)'} (${((Date.now() - t0) / 1000).toFixed(0)} s)`);
}
