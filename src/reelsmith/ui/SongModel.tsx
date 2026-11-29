// RS-1294: the local song model in the Director box. Installed once (about 1 GB), it names each song's sections
// (intro, verse, chorus, bridge, outro); songs are analysed in the background when their beats are read.
import { useCallback, useEffect, useState } from 'react';
import { analyzeApi } from '../analyzeApi';
import type { AnalyzeApi } from '../runRecipe';
import { songModelLine, type SongModelStatus } from '../../../shared/reelsmith/songStructure';
import { theme } from '../../theme';

const small: React.CSSProperties = { fontSize: 11.5, color: theme.textDim };
const button: React.CSSProperties = {
  background: 'transparent', color: theme.textDim, border: `0.5px solid ${theme.border}`, borderRadius: 4, padding: '1px 6px', fontSize: 11, cursor: 'pointer',
};

export function SongModel({ api = analyzeApi, pollMs = 3000 }: { api?: Pick<AnalyzeApi, 'songModel'>; pollMs?: number }) {
  const [status, setStatus] = useState<SongModelStatus | null>(null);
  const [error, setError] = useState('');
  const call = useCallback(async (op: 'status' | 'install') => {
    if (!api.songModel) return;
    const r = await api.songModel({ op }).catch((e: unknown) => ({ error: String((e as Error)?.message ?? e) }));
    if ('error' in r) setError(r.error);
    else { setStatus(r.status); setError(''); }
  }, [api]);
  useEffect(() => { void call('status'); }, [call]);
  // while it installs or analyses, keep the line current
  const busy = status?.state === 'installing' || !!status?.running;
  useEffect(() => {
    if (!busy) return;
    const t = setInterval(() => void call('status'), pollMs);
    return () => clearInterval(t);
  }, [busy, call, pollMs]);
  if (!api.songModel) return null;
  const canInstall = status?.state === 'absent' || status?.state === 'error';
  return (
    <div aria-label="Song model" style={{ display: 'flex', gap: 6, alignItems: 'baseline', flexWrap: 'wrap' }}>
      <span style={small}>{songModelLine(status)}</span>
      {canInstall && <button type="button" style={button} title="Installs All-In-One (MIT) with PyTorch into ~/.reelsmith/structure, about 1 GB, once" onClick={() => void call('install')}>{status?.state === 'error' ? 'Try again' : 'Install (1 GB)'}</button>}
      {error && <span style={{ ...small, color: theme.danger }}>{error}</span>}
    </div>
  );
}
