import assert from 'node:assert/strict';
import { parsePlan, type ReelPlan } from '../../../shared/reelsmith/directorPlan';
import { assemble, type AssemblyClip } from '../assembler';
import { directorRecipe } from './assembleDirector';
import { clipPeopleText, peopleCastScore, peopleFindings, peopleSummary, resolvePerson, screenSeconds, wanted, type PeopleOf } from './people';

const of: PeopleOf = {
  people: [{ id: 'P1', name: 'Rohan', clips: 2, seen: 20 }, { id: 'P2', clips: 2, seen: 12 }, { id: 'P3', clips: 1, seen: 4 }],
  byClip: {
    a: [{ id: 'P1', share: 0.8, size: 0.3, spans: [[0, 8]] }, { id: 'P2', share: 0.1, size: 0.08, spans: [[6, 8]] }],
    b: [{ id: 'P2', share: 0.5, size: 0.15, spans: [[2, 6]] }, { id: 'P1', share: 0.3, size: 0.1, spans: [[0, 3]] }],
    c: [{ id: 'P3', share: 0.4, size: 0.2, spans: [[3, 7]] }],
    d: [],
  },
};

// the shot log's words and stage 1's list
assert.equal(clipPeopleText(of.byClip.a, of.people), 'with Rohan (close, most of it), P2 (small, 6-8 s)');
assert.equal(clipPeopleText(of.byClip.d, of.people), '');
assert.equal(peopleSummary(of, (id) => ({ a: 1, b: 2, c: 3, d: 4 } as Record<string, number>)[id]!), 'P1 Rohan: 2 clips (#1 #2); P2: 2 clips (#1 #2); P3: 1 clip (#3)');
assert.equal(resolvePerson('rohan', of.people), 'P1');
assert.equal(resolvePerson('p3', of.people), 'P3');
assert.equal(resolvePerson('Asha', of.people), undefined);

// the plan field
{
  const ok = parsePlan({ sections: [{ move: 'hold', beats: 4 }], people: { everyone: true, hero: 'Rohan', more: ['P2'] } });
  assert.ok(ok.ok);
  assert.deepEqual((ok as { plan: ReelPlan }).plan.people, { everyone: true, hero: 'Rohan', more: ['P2'] });
  const bad = parsePlan({ sections: [{ move: 'hold', beats: 4 }], people: { hero: 3 } });
  assert.ok(!bad.ok);
}
assert.deepEqual(wanted({ hero: 'Rohan', more: ['P2', 'nobody'] }, of.people), { everyone: false, favour: ['P1', 'P2'] });
assert.equal(peopleCastScore(['P3'], { everyone: true, favour: [] }, new Set(['P1', 'P2'])), 2);
assert.equal(peopleCastScore(['P1'], { everyone: true, favour: ['P1'] }, new Set(['P1'])), 1);

// screen time and the review
const fps = 30;
const shot = (assetId: string, fromSec: number, sec: number) => ({ assetId, inFrame: fromSec * fps, frames: sec * fps });
{
  const secs = screenSeconds([shot('a', 0, 2), shot('b#1', 2, 2)], of.byClip, fps);
  assert.deepEqual(Object.fromEntries(secs), { P1: 2 + 1, P2: 2 });
  const label = (id: string) => `#${'abcd'.indexOf(id) + 1}`;
  // everyone: P3 never shows; the fix names where they are
  const f1 = peopleFindings({ plan: { everyone: true }, of, used: [shot('a', 0, 2), shot('b', 2, 2)], fps, label });
  assert.deepEqual(f1.map((f) => f.issue), ['P3 is never on screen']);
  assert.match(f1[0]!.fix, /#3@3\.0/);
  // without everyone only a named person (a friend the user named) is missed
  const f2 = peopleFindings({ plan: undefined, of, used: [shot('c', 3, 2)], fps, label });
  assert.deepEqual(f2.map((f) => f.issue), ['Rohan is never on screen']);
  // the hero seen less than someone else
  const f3 = peopleFindings({ plan: { hero: 'P2' }, of, used: [shot('a', 0, 6), shot('b', 2, 1)], fps, label });
  assert.equal(f3.length, 1);
  assert.match(f3[0]!.issue, /the hero P2 is on screen 1\.0 s, less than Rohan/);
  assert.match(peopleFindings({ plan: { hero: 'Asha' }, of, used: [shot('a', 0, 2)], fps, label })[0]!.issue, /not one of the people found/);
}

// the build: with people.everyone, an open section casts the clip with the one friend not seen yet, though it scores lowest
{
  const clip = (id: string, score: number, people?: string[]): AssemblyClip => ({ assetId: id, name: id, src: `/media/uploads/${id}.mp4`, kind: 'video', width: 1080, height: 1920, durationInFrames: 20 * fps, score, ...(people ? { people } : {}) });
  const clips = [clip('a', 0.9, ['P1']), clip('b', 0.8, ['P2', 'P1']), clip('x', 0.7), clip('y', 0.6), { ...clip('c', 0.1, ['P3']), peopleAt: { P3: [[12, 16]] as Array<[number, number]> } }];
  let last: Array<{ assetId: string; inFrame: number }> = [];
  const build = (people?: object) => {
    const parsed = parsePlan({ sections: [{ move: 'hold', beats: 4, clips: ['a'] }, { move: 'hold', beats: 4 }, { move: 'hold', beats: 4 }], ...(people ? { people } : {}) });
    assert.ok(parsed.ok);
    const plan = (parsed as { plan: ReelPlan }).plan;
    const res = assemble({ recipe: directorRecipe(plan), clips, texts: {}, params: {}, seed: 1, plan, people: of });
    assert.ok(res.action); last = res.report.momentUse ?? []; return [...new Set(res.report.usedAssetIds)];
  };
  assert.ok(!build().includes('c'), 'by score alone the P3 clip is left out');
  const everyone = build({ everyone: true });
  assert.ok(everyone.includes('c') && everyone.includes('b'), `everyone is cast: ${everyone.join(',')}`);
  assert.equal(last.find((m) => m.assetId === 'c')?.inFrame, 12 * fps, 'cast for P3, the clip starts where P3 shows');
  assert.ok(build({ hero: 'P3' }).includes('c'), 'the hero is cast');
}

console.log('people ok');
