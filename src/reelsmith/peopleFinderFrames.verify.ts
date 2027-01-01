import assert from 'node:assert/strict';
import { firstReady } from './peopleFinder';

const after = <T,>(ms: number, value: T) => new Promise<T>((r) => setTimeout(() => r(value), ms));
let asked = 0;
const server = (ms: number) => () => { asked += 1; return after(ms, 'server'); };
assert.deepEqual(await firstReady(() => after(5, 'page'), server(5), 100), { by: 'first', value: 'page' }); assert.equal(asked, 0, 'the server is not asked when the page answers');
assert.deepEqual(await firstReady(() => new Promise<string>(() => {}), server(5), 20), { by: 'second', value: 'server' }, 'a video that hangs');
assert.deepEqual(await firstReady(() => Promise.reject(new Error('no')), server(5), 5_000), { by: 'second', value: 'server' }, 'a failed one is not waited for');
assert.deepEqual(await firstReady(() => after(40, 'page'), () => Promise.reject(new Error('no')), 10), { by: 'first', value: 'page' }, 'a slow page beats a failed server');
await assert.rejects(firstReady(() => Promise.reject(new Error('a')), () => Promise.reject(new Error('b')), 5));
console.log('peopleFinderFrames.verify: ok');
