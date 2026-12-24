// RS-1317: the blind side-by-side over two variants of an eval flow, from the sheets the runs saved.
//   node --import tsx server/reelsmith/directorEval/compareRuns.mts <flowDir> <variantA> <variantB> [case,case] 
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { compareReels, type PairReel } from './compare.mts';

const [flow, a, b, only] = process.argv.slice(2);
if (!flow || !a || !b) throw new Error('usage: compareRuns.mts <flowDir> <variantA> <variantB> [case,case]');
type Row = { prompt_id: string; rep: number; prompt: string; meta: { lines: string[] } };
const rows = (v: string) => readFileSync(join(flow, v, 'results.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as Row);
const reel = (v: string, r: Row): PairReel => {
  const dir = join(flow, v, 'sheets'), head = `${r.prompt_id}_rep${r.rep}_`;
  const sheets = readdirSync(dir).filter((n) => n.startsWith(head)).map((n) => ({ section: Number(/_s(\d+)\.jpg$/.exec(n)?.[1] ?? 0), from: 0, to: 0, times: [], jpeg: readFileSync(join(dir, n)) }));
  return { lines: r.meta.lines, sheets: sheets.sort((x, y) => x.section - y.section) };
};
const pairs = rows(a).flatMap((x) => rows(b).filter((y) => y.prompt_id === x.prompt_id && y.rep === x.rep).map((y) => [x, y] as const)).filter(([x]) => !only || only.split(',').includes(x.prompt_id));
const done = await Promise.all(pairs.map(async ([x, y]) => ({ id: x.prompt_id, r: await compareReels(x.prompt, reel(a, x), reel(b, y)) })));
for (const { id, r } of done) {
  console.log(`${id}: ${b} over ${a}: overall ${r.b.overall} · opening ${r.b.opening} · story ${r.b.story} · look ${r.b.look}`);
  for (const v of r.votes) console.log(`   ${v.overall === 'same' ? 'same' : (v.overall === 'first') === (v.firstIs === 'b') ? b : a}: ${v.why}`);
}
// the votes on one pair agree with each other far more than two runs of one brief do: the briefs are the sample
console.log(`${b} wins ${done.filter((d) => d.r.b.overall > 0.5).length} of ${done.length} briefs, ${a} ${done.filter((d) => d.r.b.overall < 0.5).length}`);
