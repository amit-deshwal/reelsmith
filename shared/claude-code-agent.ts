export interface ClaudeCodeAccountSummary {
  readonly loggedIn: boolean;
  readonly email: string | null;
  readonly subscriptionType: string | null;
  readonly authMethod: string | null;
}

export interface ClaudeCodeAgentStatus {
  readonly installed: boolean;
  readonly version: string | null;
  readonly account: ClaudeCodeAccountSummary | null;
  readonly error?: string;
}

export interface ClaudeCodeAgentModel {
  readonly id: string;
  readonly label: string;
  readonly isDefault: boolean;
}

export interface ClaudeCodeAgentModelsResponse {
  readonly models: readonly ClaudeCodeAgentModel[];
  readonly error?: string;
}

export interface ClaudeCodeTurnRequest {
  readonly requestId: string;
  readonly system: string;
  readonly prompt: string;
  readonly projectId: string;
  readonly model?: string;
  readonly sessionId?: string;
  /**
   * The composer's auto-apply (YOLO) state for this run. Declared to the
   * turn's own MCP server so begin_edit_session cannot fall back to "manual"
   * when the model omits the argument. Omitted means "leave it to the model",
   * which is the pre-existing behaviour.
   */
  readonly approvalMode?: 'manual' | 'auto';
  /** Ask mode: the only editor tools the turn may call. Omitted means all of them. */
  readonly readOnlyTools?: readonly string[];
  /** Reelsmith RS-1277: stills sent beside the prompt (stream-json input); the circled frame the user pointed at. */
  readonly images?: readonly { readonly mediaType: 'image/jpeg'; readonly data: string; readonly label: string }[];
}

/**
 * Unlike Codex's dynamicTools RPC bridge, Claude Code CLI's own MCP client
 * calls OpenChatCut's MCP server directly and executes tools itself — these
 * events are for chat-UI display only, never for OpenChatCut to act on.
 */
export type ClaudeCodeTurnStreamEvent =
  | { readonly type: 'session'; readonly sessionId: string }
  // `startsMessage` marks the first text/thinking chunk of a NEW CLI assistant
  // message. Each `assistant` line the CLI prints is a complete message rather
  // than a partial delta, so two messages either side of a tool call have to be
  // separated on display; without it they render as one run-on paragraph
  // ("…properly.Now adding…").
  | { readonly type: 'text-delta'; readonly delta: string; readonly startsMessage?: true }
  | { readonly type: 'thinking-delta'; readonly delta: string; readonly startsMessage?: true }
  | {
      readonly type: 'tool-start';
      readonly callId: string;
      readonly name: string;
      readonly args: unknown;
    }
  | {
      readonly type: 'tool-end';
      readonly callId: string;
      readonly name: string;
      readonly args: unknown;
      readonly result: unknown;
      readonly success: boolean;
    }
  // Reelsmith (RS-1276): one model turn's own usage, from the CLI's `assistant` line. A message printed as several
  // lines (one per content block) repeats its id; the last one counts.
  | {
      readonly type: 'model-usage';
      readonly messageId: string;
      readonly inputTokens: number;
      readonly outputTokens: number;
      readonly cacheReadTokens: number;
      readonly cacheCreationTokens: number;
    }
  | {
      readonly type: 'context-usage';
      readonly inputTokens: number;
      readonly contextWindowTokens?: number;
      readonly outputTokens?: number;
      readonly cacheReadTokens?: number;
    }
  | { readonly type: 'error'; readonly message: string }
  | { readonly type: 'done' };
