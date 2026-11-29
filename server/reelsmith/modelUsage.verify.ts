// RS-1276: each `assistant` line of the claude CLI's stream-json carries that model turn's usage; it becomes a
// `model-usage` event next to the display events. Run: node --import tsx server/reelsmith/modelUsage.verify.ts
import assert from 'node:assert/strict';
import { translateClaudeCodeLine } from '../claude-code/turn-runner.ts';

const pending = new Map();
const events = translateClaudeCodeLine({
  type: 'assistant',
  message: {
    id: 'msg_1', content: [{ type: 'text', text: 'Watching the clips.' }, { type: 'tool_use', id: 'tu1', name: 'mcp__openchatcut__reels_director_options', input: {} }],
    usage: { input_tokens: 4, output_tokens: 210, cache_read_input_tokens: 31_000, cache_creation_input_tokens: 1_200 },
  },
}, pending);
assert.deepEqual(events[0], { type: 'model-usage', messageId: 'msg_1', inputTokens: 4, outputTokens: 210, cacheReadTokens: 31_000, cacheCreationTokens: 1_200 });
assert.deepEqual(events.slice(1).map((e) => e.type), ['text-delta', 'tool-start'], 'the display events are unchanged');

// no id or no usage: no usage event; missing numbers count 0
assert.ok(!translateClaudeCodeLine({ type: 'assistant', message: { content: [], usage: { output_tokens: 1 } } }, pending).length);
assert.ok(!translateClaudeCodeLine({ type: 'assistant', message: { id: 'm', content: [] } }, pending).length);
assert.deepEqual(translateClaudeCodeLine({ type: 'assistant', message: { id: 'm2', content: [], usage: { output_tokens: 7 } } }, pending)[0], {
  type: 'model-usage', messageId: 'm2', inputTokens: 0, outputTokens: 7, cacheReadTokens: 0, cacheCreationTokens: 0,
});
console.log('modelUsage.verify ok');
