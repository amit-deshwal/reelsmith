// RS-1320: the object model in the Director box: finds and cuts out things named in words, for the joins between shots.
import { useCallback, useEffect, useState } from 'react';
import type { ObjectModelStatus } from '../../../shared/reelsmith/objectTrack';
import { theme } from '../../theme';
import { analyzeApi } from '../analyzeApi';
import type { AnalyzeApi } from '../runRecipe';

const small: React.CSSProperties = { fontSize: 11.5, color: theme.textDim };
const LINE: Record<ObjectModelStatus['state'], string> = {
  installed: 'Object effects: ready', absent: 'Object effects: not installed (shots that turn into each other need them)', installing: 'Object effects: installing…', error: 'Object effects: the install failed',
};

export function ObjectModel({ api = analyzeApi, pollMs = 3000 }: { api?: Pick<AnalyzeApi, 'objectModel'>; pollMs?: number }) {
  const [status, setStatus] = useState<ObjectModelStatus | null>(null);
  const call = useCallback(async (op: 'status' | 'install') => {
    const r = await api.objectModel?.(op).catch((e: unknown) => ({ error: String((e as Error)?.message ?? e) }));
    if (r) setStatus('error' in r ? { state: 'error', note: r.error } : r.status);
  }, [api]);
  useEffect(() => { void call('status'); }, [call]);
  const busy = status?.state === 'installing';
  useEffect(() => {
    if (!busy) return;
    const t = setInterval(() => void call('status'), pollMs);
    return () => clearInterval(t);
  }, [busy, call, pollMs]);
  if (!status) return null;
  return (
    <div aria-label="Object effects" style={{ display: 'flex', gap: 6, alignItems: 'baseline', flexWrap: 'wrap' }}>
      <span style={small}>{LINE[status.state]}{status.note ? ` (${status.note})` : ''}</span>
      {(status.state === 'absent' || status.state === 'error') && (
        <button type="button" title="Installs Grounding DINO and SAM 2.1 with PyTorch into ~/.reelsmith/objects, once" onClick={() => void call('install')}
          style={{ background: 'transparent', color: theme.textDim, border: `0.5px solid ${theme.border}`, borderRadius: 4, padding: '1px 6px', fontSize: 11, cursor: 'pointer' }}>{status.state === 'error' ? 'Try again' : 'Install (about 2 GB)'}</button>
      )}
    </div>
  );
}
