import { flushTextEvents, flushThinkingEvents } from '../agent-runs/executor-events.ts';
import type { ServerRun } from '../agent-runs/store-types.ts';

/** The least time between two paced events, and how much each flush adds to it. */
const FIRST_GAP_MS = 250;
const GAP_STEP_MS = 40;

export interface RunTextStream {
  text(delta: string): void;
  thinking(delta: string): void;
  /** Sends what is waiting now; call it before a tool event so the order stays right. */
  flush(): void;
  /** Sends the rest and stops the timer. Deltas after this are ignored. */
  close(): void;
}

/**
 * Sends a CLI turn's text to the browser while the turn runs. The turns used to
 * send only at 8,192 characters, so a run's narration arrived when it ended.
 *
 * The first delta after a quiet spell goes out at once: Claude's CLI prints
 * whole messages, seconds apart. Codex and Copilot send many small deltas, and
 * every event rewrites the stored run history and takes a place in the run's
 * replay window (192), so deltas close together share one event. The gap grows
 * with each event: about 10 a minute late in a 10-minute stream, 170 in all.
 */
export function createRunTextStream(run: ServerRun): RunTextStream {
  let text = '';
  let thinking = '';
  let timer: ReturnType<typeof setTimeout> | undefined;
  let nextAt = 0;
  let flushes = 0;
  let closed = false;
  const flush = (): void => {
    clearTimeout(timer);
    timer = undefined;
    if (!text && !thinking) return;
    text = flushTextEvents(run, text, true);
    thinking = flushThinkingEvents(run, thinking, true);
    nextAt = performance.now() + FIRST_GAP_MS + GAP_STEP_MS * flushes;
    flushes += 1;
  };
  const pace = (): void => {
    if (timer) return;
    const wait = nextAt - performance.now();
    if (wait <= 0) flush();
    else timer = setTimeout(flush, wait);
  };
  return {
    text(delta) {
      if (closed) return;
      text = flushTextEvents(run, text + delta, false);
      pace();
    },
    thinking(delta) {
      if (closed) return;
      thinking = flushThinkingEvents(run, thinking + delta, false);
      pace();
    },
    flush,
    close() {
      closed = true;
      flush();
    },
  };
}
