// The timeline's thumbnail strips and waveforms, asked for a few at a time. A browser opens six connections to one HTTP/1.1
// server; two of them are the agent bridge's long polls. A built reel puts 30 new clips on the timeline at once: their 60
// requests took the other four for 13-20 s, and the save that ends the agent's review_edit_session (and any autosave)
// waited behind them (Goa runs, 2026-12-22). The server makes two at a time (server/derivative-queue.ts), so asking for
// more only holds connections: the strips are ready no later.
const AT_ONCE = 2;

export function limitedFetch(run: typeof fetch, atOnce: number): (url: string, init: { signal: AbortSignal }) => Promise<Response> {
  let active = 0;
  const waiting: Array<() => void> = [];
  const next = () => { while (active < atOnce && waiting.length) { active += 1; waiting.shift()!(); } };
  return async (url, { signal }) => {
    signal.throwIfAborted();
    await new Promise<void>((resolve, reject) => {
      const leave = () => { const i = waiting.indexOf(go); if (i >= 0) waiting.splice(i, 1); reject(signal.reason); };
      const go = () => { signal.removeEventListener('abort', leave); resolve(); };
      signal.addEventListener('abort', leave, { once: true });
      waiting.push(go);
      next();
    });
    // the connection is free once the body is here, not at the headers
    try {
      const response = await run(url, { signal });
      const body = await response.arrayBuffer();
      return new Response(body, { status: response.status, statusText: response.statusText, headers: response.headers });
    } finally { active -= 1; next(); }
  };
}

export const previewFetch = limitedFetch((...args) => fetch(...args), AT_ONCE);
