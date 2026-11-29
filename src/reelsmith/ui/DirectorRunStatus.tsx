// RS-1276: the run status under the chat: the director's stage, the tool running and its note, the treatment's parts
// ticked as builds land, a warning when nothing has happened for 90 s, and time and tokens per model turn and in all.
// After the run it stays as one line with the totals until the next one starts. The data: ../agent/runProgress.ts.
import { useEffect, useState, useSyncExternalStore } from 'react';
import { readStoredServerRun } from '../../agent/serverRunSessionStorage';
import { theme } from '../../theme';
import {
  STAGE_LABEL, beginRunProgress, duration, projectProgress, totalsLine, runProgressVersion, runOutput, runProgressView, runTurns, subscribeRunProgress, tokens,
  type StageId,
} from '../agent/runProgress';

const STAGES: StageId[] = ['options', 'treatment', 'build', 'critique', 'fix'];
const mono: React.CSSProperties = { fontFamily: 'Geist Mono, ui-monospace, SFMono-Regular, Menlo, monospace' };
const dim: React.CSSProperties = { color: theme.textDim, fontSize: 11.5 };

export function DirectorRunStatus({ projectId, running }: { projectId: string; running: boolean }) {
  useSyncExternalStore(subscribeRunProgress, runProgressVersion);
  const [now, setNow] = useState(Date.now);
  // the run this panel follows: its id (read while it runs; the stored run is cleared at the end) and when it ended
  const [run, setRun] = useState<{ runId?: string; endedAt?: number } | null>(null);
  useEffect(() => {
    if (!running) {
      const ended = Date.now();
      setRun((r) => (r && !r.endedAt ? { ...r, endedAt: ended } : r));
      return undefined;
    }
    beginRunProgress(projectId, Date.now());
    setRun({});
    const tick = () => {
      setNow(Date.now());
      const runId = readStoredServerRun(projectId)?.runId;
      if (runId) setRun((r) => (r && !r.runId ? { ...r, runId } : r));
    };
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [running, projectId]);
  if (!run) return null;
  const v = runProgressView(projectProgress(projectId), runTurns(run.runId), now, running ? undefined : run.endedAt, runOutput(run.runId));
  if (!running) {
    if (!v.director) return null;
    return <div aria-label="Last run" style={{ ...dim, margin: '6px 0' }}>Last run: {totalsLine(v)}</div>;
  }
  return (
    <div aria-label="Run status" style={{ display: 'grid', gap: 5, margin: '8px 0', padding: '7px 9px', border: `0.5px solid ${theme.border}`, borderRadius: 7, fontSize: 12 }}>
      {v.director && v.stage && (
        <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', alignItems: 'center' }}>
          {STAGES.map((s) => {
            const current = v.stage!.id === s;
            const done = v.stage!.done.includes(s) && !current;
            const label = s === 'fix' && v.stage!.round ? `${STAGE_LABEL.fix} ${v.stage!.round}` : STAGE_LABEL[s];
            return (
              <span key={s} style={{ padding: '1px 7px', borderRadius: 10, fontSize: 11, border: `0.5px solid ${current ? theme.accent : theme.border}`, color: current ? theme.text : done ? theme.textDim : theme.textDim, opacity: current || done ? 1 : 0.5 }}>
                {done ? '✓ ' : current ? '● ' : ''}{label}
              </span>
            );
          })}
          {v.stage.id === 'qa' && <span style={{ ...dim }}>● {STAGE_LABEL.qa}</span>}
        </div>
      )}
      {v.tool && (
        <div style={{ ...dim, display: 'flex', gap: 6 }}>
          <span style={mono}>{v.tool.name}</span>
          {v.tool.note && <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{v.tool.note}</span>}
          <span style={{ marginLeft: 'auto', fontVariantNumeric: 'tabular-nums' }}>{duration(v.tool.seconds)}</span>
        </div>
      )}
      {v.director && v.parts.length > 0 && (
        <div aria-label="Treatment parts" style={{ display: 'flex', gap: 8, flexWrap: 'wrap', ...dim }}>
          {v.parts.map((p, i) => (
            <span key={i} style={{ color: p.built ? theme.text : theme.textDim }}>
              {p.built ? '✓' : '○'} {p.role}{p.move ? ` · ${p.move}` : ''}{p.fixed ? ' (fixed)' : ''}
            </span>
          ))}
        </div>
      )}
      {v.idle && (
        <div role="status" style={{ fontSize: 11.5, color: theme.danger }}>
          Nothing new for {duration(v.idle.seconds)}{v.idle.tool ? ` (${v.idle.tool} is still running)` : ' (the agent is still thinking)'}. You can wait, or Stop and ask again.
        </div>
      )}
      <details style={dim}>
        <summary style={{ cursor: v.turns.length ? 'pointer' : 'default', listStyle: v.turns.length ? undefined : 'none' }}>{totalsLine(v)}</summary>
        {v.turns.map((t, i) => (
          <div key={i} style={{ ...mono, fontSize: 10.5 }}>{i + 1}. {(t.ms / 1000).toFixed(1)} s · {tokens(t.inputTokens)} in{t.cacheReadTokens ? ` (${tokens(t.cacheReadTokens)} cached)` : ''}</div>
        ))}
      </details>
    </div>
  );
}
