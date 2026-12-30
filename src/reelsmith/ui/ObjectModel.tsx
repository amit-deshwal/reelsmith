// RS-1320, RS-1332: the optional local models in the Director box: the object model (finds and cuts out things named in
// words, for the joins between shots) and the shot checker (says whether a clip really shows what the search found).
import { useCallback, useEffect, useState } from 'react';
import type { ObjectModelStatus } from '../../../shared/reelsmith/objectTrack';
import { theme } from '../../theme';
import { analyzeApi } from '../analyzeApi';
import type { AnalyzeApi } from '../runRecipe';

const small: React.CSSProperties = { fontSize: 11.5, color: theme.textDim };
const LINE: Record<ObjectModelStatus['state'], string> = {
  installed: 'Object effects: ready', absent: 'Object effects: not installed (shots that turn into each other need them)', installing: 'Object effects: installing…', error: 'Object effects: the install failed',
};

const CHECK_LINE: typeof LINE = {
  installed: 'Shot checker: ready', absent: 'Shot checker: not installed (it confirms actions such as a jump, which a still cannot show)', installing: 'Shot checker: installing…', error: 'Shot checker: the install failed',
};

export function ObjectModel({ api = analyzeApi, pollMs }: { api?: Pick<AnalyzeApi, 'objectModel'>; pollMs?: number }) {
  return <ModelRow name="Object effects" lines={LINE} about="Installs Grounding DINO and SAM 2.1 with PyTorch into ~/.reelsmith/objects, once" size="about 2 GB" ask={api.objectModel} pollMs={pollMs} />;
}
export function ShotChecker({ api = analyzeApi, pollMs }: { api?: Pick<AnalyzeApi, 'clipCheckModel'>; pollMs?: number }) {
  return <ModelRow name="Shot checker" lines={CHECK_LINE} about="Installs Qwen3.5 4B with MLX into ~/.reelsmith/checker, once (Apple silicon)" size="about 4 GB" ask={api.clipCheckModel} pollMs={pollMs} />;
}

function ModelRow({ name, lines, about, size, ask, pollMs = 3000 }: { name: string; lines: typeof LINE; about: string; size: string; ask: AnalyzeApi['objectModel']; pollMs?: number }) {
  const [status, setStatus] = useState<ObjectModelStatus | null>(null);
  const call = useCallback(async (op: 'status' | 'install') => {
    const r = await ask?.(op).catch((e: unknown) => ({ error: String((e as Error)?.message ?? e) }));
    if (r) setStatus('error' in r ? { state: 'error', note: r.error } : r.status);
  }, [ask]);
  useEffect(() => { void call('status'); }, [call]);
  const busy = status?.state === 'installing';
  useEffect(() => {
    if (!busy) return;
    const t = setInterval(() => void call('status'), pollMs);
    return () => clearInterval(t);
  }, [busy, call, pollMs]);
  if (!status) return null;
  return (
    <div aria-label={name} style={{ display: 'flex', gap: 6, alignItems: 'baseline', flexWrap: 'wrap' }}>
      <span style={small}>{lines[status.state]}{status.note ? ` (${status.note})` : ''}</span>
      {(status.state === 'absent' || status.state === 'error') && (
        <button type="button" title={about} onClick={() => void call('install')}
          style={{ background: 'transparent', color: theme.textDim, border: `0.5px solid ${theme.border}`, borderRadius: 4, padding: '1px 6px', fontSize: 11, cursor: 'pointer' }}>{status.state === 'error' ? 'Try again' : `Install (${size})`}</button>
      )}
    </div>
  );
}
