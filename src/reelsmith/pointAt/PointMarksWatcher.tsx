// RS-1277: keeps the circles on the Player in step with the chat: a circle whose chip was removed goes, one sent with a
// message stays until the project changes.
import { useEffect } from 'react';
import type { DisplayMessage } from '../../agent/agent-session';
import { pointMarks, syncPointMarks, usePointMarks } from './pointMarks';

function lastSentRefIds(messages: readonly DisplayMessage[]): Set<string> {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const m = messages[i]!;
    if (m.role === 'user') return new Set((m.retry?.references ?? []).map((r) => r.id));
  }
  return new Set();
}

export function PointMarksWatcher({ composerRefs, messages, getDoc }: {
  composerRefs: readonly { id: string }[];
  messages: readonly DisplayMessage[];
  getDoc: () => unknown;
}) {
  const marks = usePointMarks();
  useEffect(() => {
    if (!marks.length) return;
    // a short delay: the composer clears its chips a moment before the sent message is listed
    const sync = () => syncPointMarks(new Set(composerRefs.map((r) => r.id)), lastSentRefIds(messages), getDoc());
    const first = setTimeout(sync, 400);
    const poll = pointMarks().some((m) => m.status === 'sent') ? setInterval(sync, 700) : null;
    return () => { clearTimeout(first); if (poll) clearInterval(poll); };
  }, [marks, composerRefs, messages, getDoc]);
  return null;
}
