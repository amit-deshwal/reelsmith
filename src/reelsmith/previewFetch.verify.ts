// Run: npx tsx src/reelsmith/previewFetch.verify.ts
import assert from 'node:assert/strict';
import { limitedFetch } from './previewFetch';

const tick = () => new Promise((r) => setTimeout(r, 0));
const open: Array<{ url: string; answer: (r: Response) => void; fail: (e: Error) => void }> = [];
const get = limitedFetch(((url: string) => new Promise<Response>((answer, fail) => { open.push({ url, answer, fail }); })) as never, 2);
const live = () => new AbortController().signal;

const a = get('a', { signal: live() }), b = get('b', { signal: live() });
const gone = new AbortController();
const c = get('c', { signal: gone.signal }), d = get('d', { signal: live() }), e = get('e', { signal: live() });
await tick();
assert.deepEqual(open.map((o) => o.url), ['a', 'b'], 'two at a time');
gone.abort(new Error('left'));
await assert.rejects(c, /left/);
open[0]!.answer(new Response('{"peaks":[1]}', { status: 200 }));
assert.deepEqual(await (await a).json(), { peaks: [1] });
await tick();
assert.deepEqual(open.map((o) => o.url), ['a', 'b', 'd'], 'a request that left is never sent');
open[1]!.fail(new Error('down'));
await assert.rejects(b, /down/);
await tick();
assert.equal(open[3]!.url, 'e', 'a failed request gives its place up');
open[2]!.answer(new Response('no', { status: 503 }));
assert.equal((await d).status, 503);
open[3]!.answer(new Response('ok'));
assert.equal(await (await e).text(), 'ok');
await assert.rejects(get('f', { signal: AbortSignal.abort(new Error('before')) }), /before/);
assert.equal(open.length, 4);
console.log('previewFetch.verify: ok');
