// RS-1312: the big moment lands on somebody's face; a hook may be one shot that opens on a sound.
import assert from 'node:assert/strict';
import { opensOnSound, reactionFinding } from './reactionCheck';
import type { ShotLogClip } from './shotLog';
import type { SoundMoment } from '../../../shared/reelsmith/clipSounds';

const hour = 3_600_000, t0 = 1_700_000_000_000;
const clip = (n: number, at: number, sounds: SoundMoment[] = [], scores?: Record<string, number>): ShotLogClip => ({ n, kind: 'video', seconds: 60, features: { assetId: `${n}`, dHash: '0', windows: [], captureTimeMs: t0 + at * hour, sounds }, ...(scores ? { tags: { scores } as never } : {}) });
const m = (tag: SoundMoment['tag'], from: number, to: number, peak = 0.9): SoundMoment => ({ tag, from, to, peak });
const pool = clip(18, 0, [m('splash', 32.5, 34.5, 0.74), m('laughter', 51.5, 54.5, 0.92)]);
const parts = [
  { role: 'hook', beats: 4, move: 'zoom-punch', clips: ['#17@23'] }, { role: 'drop', beats: 8, move: 'zoom-punch', clips: ['#24@3'] },
  { role: 'peak', beats: 8, move: 'rewind', clips: ['#18@32'] }, { role: 'payoff', beats: 4, move: 'flash-cuts', clips: ['#17@30', '#20@1'] }, { role: 'ending', beats: 8, move: 'hold', clips: ['#20@1'] },
];
const sec = (b: number) => b * 0.48;
const all = [pool, clip(17, 12), clip(20, 8), clip(24, 24), clip(14, 1, [m('laughter', 12, 15)])];
const f = reactionFinding(parts, all, sec)!;
assert.match(f.issue, /part 2, rewind on #18@32/);
assert.match(f.fix, /#18@51\.2 \(laughter, the same clip\)/);
// without it, the laugh filmed an hour later; none that day: nothing to say
assert.match(reactionFinding(parts, [clip(18, 0), ...all.slice(1)], sec)!.fix, /#14@11\.7 \(laughter, filmed around then\)/);
assert.equal(reactionFinding(parts, [clip(18, 0), ...all.slice(1, 4)], sec), undefined);
// someone already reacts: heard in the next part, or seen
const next = (refs: string[]) => parts.map((p, i) => (i === 3 ? { ...p, clips: refs } : p));
assert.equal(reactionFinding(next(['#18@52']), all, sec), undefined);
assert.equal(reactionFinding(next(['#30']), [...all, clip(30, 0, [], { laughing: 0.4 })], sec), undefined);
assert.equal(reactionFinding(parts.map((p) => ({ ...p, move: 'cut' })), all, sec), undefined, 'no big action');

assert.ok(opensOnSound('#16@10', [clip(16, 0, [m('shouting', 10.5, 11.5)])]));
assert.ok(!opensOnSound('#16@5', [clip(16, 0, [m('shouting', 10.5, 11.5)])]));
assert.ok(!opensOnSound(undefined, all));
console.log('reactionCheck.verify ok');
