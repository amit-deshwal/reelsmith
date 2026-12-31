// What the CLI-backed turns (codex-turn.ts, claude-code-turn.ts) share: context preparation and the turn timeout.
import type { ModelMessage } from 'ai';
import { estimateTextTokens, prepareContext } from '../../src/agent/context-compaction';
import { summarizeConversation } from '../../src/agent/context-summary';
import type { AgentToolSchema } from '../../src/agent/tool-schema';
import { persistServerCheckpoint, type ServerRun } from './store';

interface TurnContextInput {
  readonly run: ServerRun;
  readonly messages: readonly ModelMessage[];
  readonly instructions: string;
  readonly model: string;
  readonly schemas: readonly AgentToolSchema[];
  readonly contextWindowTokens: number;
  readonly contextWindowEstimated: boolean;
  readonly maxInputTokens: number;
  readonly maxOutputTokens: number;
}

export async function prepareTurnContext(
  input: TurnContextInput,
  summarize: (prompt: string, maxOutputTokens: number, systemPrompt: string) => Promise<string>,
): Promise<Awaited<ReturnType<typeof prepareContext>>> {
  const prepared = await prepareContext({
    messages: [...input.messages],
    system: input.instructions,
    modelId: input.model,
    contextWindowTokens: input.contextWindowTokens,
    contextWindowEstimated: input.contextWindowEstimated,
    maxInputTokens: input.maxInputTokens,
    maxOutputTokens: input.maxOutputTokens,
    requestOverheadTokens: estimateTextTokens(JSON.stringify(input.schemas)),
    summarize: (messages) => summarizeConversation(
      messages,
      input.contextWindowTokens,
      input.maxInputTokens,
      input.maxOutputTokens,
      (prompt: string, maxOutputTokens: number, systemPrompt?: string) => {
        if (!systemPrompt) throw new Error('Context summary system prompt is unavailable.');
        return summarize(prompt, maxOutputTokens, systemPrompt);
      },
    ),
  });
  if (prepared.checkpoint) {
    await persistServerCheckpoint(input.run, prepared.checkpoint);
  }
  return prepared;
}

/** Rejects after `timeoutMs`. `onTimeout` stops the work: a timed-out turn must not keep a CLI editing the project. */
export function withTurnTimeout(promise: Promise<void>, timeoutMs: number, label: string, onTimeout: () => void): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      onTimeout();
      reject(new Error(`${label} turn timed out after ${Math.round(timeoutMs / 1000)}s.`));
    }, timeoutMs);
    promise.then(
      () => { clearTimeout(timer); resolve(); },
      (error) => { clearTimeout(timer); reject(error); },
    );
  });
}
