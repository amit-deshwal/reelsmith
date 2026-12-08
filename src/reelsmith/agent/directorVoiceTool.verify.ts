import assert from 'node:assert/strict';
import type { AgentContext } from '../../agent/context';
import type { MediaAsset } from '../../editor/types';
import type { AnalyzeApi, VoiceModelReply } from '../runRecipe';
import { directorVoiceover, lineVoices } from './directorVoiceTool';
import { DIRECTOR_TOOL_SCHEMAS } from './directorToolSchemas';
import { REELS_TOOL_NAMES } from './reelsTools';
import { directorPrompt } from '../director/directorPrompt';

// voices per line: one voice, both taking turns, a line's own voice
const turns = lineVoices({ script: ['One.', 'Two.', { text: 'Three.', voice: 'nivedita' }, 'Four.'], voice: 'both' });
assert.deepEqual(turns, [{ text: 'One.', voice: 'jahnavi' }, { text: 'Two.', voice: 'siddhant' }, { text: 'Three.', voice: 'nivedita' }, { text: 'Four.', voice: 'siddhant' }]);
assert.deepEqual(lineVoices({ script: ['One.'] }), [{ text: 'One.', voice: 'jahnavi' }], 'an Indian woman by default');
assert.deepEqual(lineVoices({ script: ['One.', 'Two.'], voice: 'both', voices: ['nivedita', 'satvik'] }).valueOf(), [{ text: 'One.', voice: 'nivedita' }, { text: 'Two.', voice: 'satvik' }]);
assert.ok('error' in (lineVoices({ script: ['One.'], voice: 'nobody' }) as object));
assert.ok('error' in (lineVoices({ script: [{ text: 'One.', voice: 'x' }] }) as object));
assert.ok('error' in (lineVoices({ script: [] }) as object));

// a fake model: absent, then installing, then installed; speaks with known times
function fakeApi(states: string[]) {
  const calls: string[] = [];
  let spoken: unknown;
  const api: Pick<AnalyzeApi, 'voiceModel'> = {
    voiceModel: async (body) => {
      calls.push(body.op);
      if (body.op === 'speak') {
        spoken = body;
        return {
          src: '/media/uploads/voiceover-abc.m4a', seconds: 4.2, cached: false, ms: 900,
          lines: body.lines.map((l, k) => ({ ...l, start: 0.1 + k * 2, end: 1.8 + k * 2 })),
          words: [{ text: 'No', start: 100, end: 300 }, { text: 'fee.', start: 350, end: 800 }],
        } satisfies VoiceModelReply;
      }
      if (body.op === 'install') return { status: { state: 'installing' } };
      return { status: { state: (states.length > 1 ? states.shift() : states[0]) as 'installed' } };
    },
  };
  return { api, calls, spoken: () => spoken };
}

function fakeCtx(assets: MediaAsset[] = []) {
  const added: MediaAsset[] = [];
  const notes: string[] = [];
  const ctx = {
    getState: () => ({ fps: 30 }),
    getDoc: () => ({ assets }),
    commands: { addAsset: (a: MediaAsset) => { added.push(a); assets.push(a); } },
    onToolProgress: (m: string) => notes.push(m),
  } as unknown as AgentContext;
  return { ctx, added, notes };
}

{
  const { api, calls, spoken } = fakeApi(['absent', 'installing', 'installed']);
  const { ctx, added, notes } = fakeCtx();
  const r = await directorVoiceover({ script: ['No joining fee.', 'See you on the trail!'], voice: 'both', style: 'calm and heartfelt', gap: 9 }, ctx, api, { installWaitMs: 60_000, pollMs: 5, newId: () => 'vo1' }) as Record<string, unknown>;
  assert.equal(r.ok, true);
  assert.deepEqual(calls.slice(0, 2), ['status', 'install'], 'installs when absent');
  assert.equal(calls.at(-1), 'speak');
  assert.ok(notes.some((n) => /Installing the local voice model/.test(n)));
  const body = spoken() as { lines: unknown[]; style: string; gap: number };
  assert.equal(body.style, 'calm and heartfelt');
  assert.equal(body.gap, 1.5, 'gap clamped');
  assert.equal(r.assetId, 'vo1');
  assert.deepEqual(r.lines, ['0.1-1.8 [jahnavi] No joining fee.', '2.1-3.8 [siddhant] See you on the trail!']);
  assert.match(String(r.next), /plan\.voiceover/);
  // the asset: audio, its length at the timeline rate, the script's words as its transcript (no transcription), not a song
  assert.equal(added.length, 1);
  const a = added[0]!;
  assert.equal(a.kind, 'audio');
  assert.equal(a.durationInFrames, 126);
  assert.equal(a.transcribeStatus, 'done');
  assert.deepEqual(a.transcript?.map((w) => w.text), ['No', 'fee.']);
  assert.ok(a.props?.rsVoiceScript);
  assert.equal(a.name, 'Voiceover (Jahnavi + Siddhant).m4a');
  // the same script again: the same file, no second asset
  const again = await directorVoiceover({ script: ['No joining fee.', 'See you on the trail!'], voice: 'both' }, ctx, api) as Record<string, unknown>;
  assert.equal(again.assetId, 'vo1');
  assert.equal(added.length, 1);
}

{
  // still downloading after the wait: asks to be called again, adds nothing
  const { api } = fakeApi(['installing']);
  const { ctx, added } = fakeCtx();
  const r = await directorVoiceover({ script: ['Hi.'] }, ctx, api, { installWaitMs: 0 }) as Record<string, unknown>;
  assert.equal(r.installing, true);
  assert.match(String(r.next), /again/);
  assert.equal(added.length, 0);
}

{
  // the install failed
  const { api } = fakeApi(['absent', 'error']);
  const { ctx } = fakeCtx();
  const r = await directorVoiceover({ script: ['Hi.'] }, ctx, api, { installWaitMs: 60_000, pollMs: 5 }) as Record<string, unknown>;
  assert.match(String(r.error), /install failed/);
}

// no model here (tests, web without the plugin)
assert.match(String((await directorVoiceover({ script: ['Hi.'] }, fakeCtx().ctx, {}) as { error: string }).error), /not available/);

// registered, and the box's choice reaches the prompt
assert.ok(REELS_TOOL_NAMES.has('reels_director_voiceover'));
assert.ok(DIRECTOR_TOOL_SCHEMAS.some((t) => t.name === 'reels_director_voiceover'));
const withVoice = directorPrompt('Pune Trekkers, a free trekking community', '9:16', 1, undefined, false, 'both');
assert.match(withVoice, /reels_director_voiceover \(voice "both"/);
assert.match(withVoice, /Indian woman and an Indian man/);
assert.doesNotMatch(directorPrompt('x', '9:16', 1), /reels_director_voiceover/);
console.log('directorVoiceTool ok');
