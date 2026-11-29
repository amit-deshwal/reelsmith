// RS-1277: a circled frame's still reaches the Claude CLI: saved by id, found from the run's references (waiting for a
// still still being uploaded), and sent as an image beside the prompt on stdin (stream-json); without stills the turn's
// command line and stdin are as before.
// Run: node --import tsx server/reelsmith/pointStills.verify.ts
import assert from 'node:assert/strict';
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pointStillIds, pointStillImages, savePointStill, streamJsonUserLine } from './pointStills.ts';
import { runClaudeCodeTurn } from '../claude-code/turn-runner.ts';

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 0xff, 0xd9]);
const dir = await mkdtemp(join(tmpdir(), 'rs-point-still-'));
const pointRef = (id: string) => ({ id: `point:${id}`, name: 'circle 00:05.2 "WEEKEND"', kind: 'canvas-region', metadata: { rsPoint: { stillId: id } } });
try {
  // save: ids and JPEGs only
  await assert.rejects(savePointStill(dir, { id: '../etc', jpegBase64: JPEG.toString('base64') }), /id must be/);
  await assert.rejects(savePointStill(dir, { id: 'abcdef12', jpegBase64: Buffer.from('not a jpeg').toString('base64') }), /JPEG/);
  assert.deepEqual(await savePointStill(dir, { id: 'still-aaaa1111', jpegBase64: `data:image/jpeg;base64,${JPEG.toString('base64')}` }), { id: 'still-aaaa1111', bytes: JPEG.length });

  // the ids come from point references only, once each, at most 4
  const refs = [pointRef('still-aaaa1111'), { id: 'time:0-30', kind: 'timerange', metadata: {} }, pointRef('still-aaaa1111'), null];
  assert.deepEqual(pointStillIds(refs), [{ id: 'still-aaaa1111', label: 'circle 00:05.2 "WEEKEND"' }]);
  assert.equal(pointStillIds(Array.from({ length: 9 }, (_, i) => pointRef(`still-${i}xxxxx`))).length, 4);

  // a still that is still uploading is waited for; one that never comes is skipped
  setTimeout(() => { void savePointStill(dir, { id: 'still-late2222', jpegBase64: JPEG.toString('base64') }); }, 300);
  const images = await pointStillImages([pointRef('still-aaaa1111'), pointRef('still-late2222'), pointRef('still-never333')], dir, 1_200);
  assert.deepEqual(images.map((i) => [i.label, Buffer.from(i.data, 'base64').equals(JPEG)]), [['circle 00:05.2 "WEEKEND"', true], ['circle 00:05.2 "WEEKEND"', true]]);

  // the stream-json line: the prompt, then a label and the image per still
  const line = JSON.parse(streamJsonUserLine('USER: smaller', images.slice(0, 1)));
  assert.equal(line.type, 'user');
  assert.deepEqual(line.message.content.map((c: { type: string }) => c.type), ['text', 'text', 'image']);
  assert.equal(line.message.content[0].text, 'USER: smaller');
  assert.equal(line.message.content[2].source.media_type, 'image/jpeg');

  // turn-runner: a fake CLI records its args and stdin
  const record = join(dir, 'seen.json');
  const cli = join(dir, 'fake-claude.mjs');
  await writeFile(cli, `#!/usr/bin/env node
import { writeFileSync } from 'node:fs';
let input = '';
process.stdin.on('data', (c) => { input += c; });
process.stdin.on('end', () => {
  writeFileSync(${JSON.stringify(record)}, JSON.stringify({ args: process.argv.slice(2), input }));
  const send = (e) => process.stdout.write(JSON.stringify(e) + '\\n');
  send({ type: 'system', subtype: 'init', session_id: 's1' });
  send({ type: 'result', subtype: 'success', result: 'ok', is_error: false });
  process.exit(0);
});
`, 'utf8');
  await chmod(cli, 0o755);
  const turn = async (request: Parameters<typeof runClaudeCodeTurn>[1]) => {
    await runClaudeCodeTurn(cli, request, 'http://127.0.0.1:1/api/external-mcp/mcp', 'tok', () => undefined, new AbortController().signal);
    return JSON.parse(await readFile(record, 'utf8')) as { args: string[]; input: string };
  };
  const plain = await turn({ requestId: 'r1', system: 'sys', prompt: 'USER: hello', projectId: 'p1' });
  assert.equal(plain.args[plain.args.indexOf('-p') + 1], 'USER: hello', 'no stills: the prompt stays on the command line');
  assert.ok(!plain.args.includes('--input-format'));
  assert.equal(plain.input, '', 'no stills: stdin is empty');
  const withStill = await turn({ requestId: 'r2', system: 'sys', prompt: 'USER: smaller', projectId: 'p1', images: images.slice(0, 1) });
  assert.equal(withStill.args[withStill.args.indexOf('--input-format') + 1], 'stream-json');
  assert.ok(!withStill.args.includes('USER: smaller'), 'with a still the prompt is not on the command line');
  const sent = JSON.parse(withStill.input.trim());
  assert.equal(sent.message.content[0].text, 'USER: smaller');
  assert.equal(sent.message.content[2].type, 'image');
  console.log('pointStills.verify: ok');
} finally {
  await rm(dir, { recursive: true, force: true });
}
