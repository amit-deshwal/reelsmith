// RS-1295: "Add a voiceover" in the Director box. The agent writes the script (an ad read for the story) and voices it
// with the local voice model; here the user picks the voice (an Indian woman, a man, or both taking turns) and sees
// the model's state. Ticking the box starts the install (about 5 GB, once) so it is ready when the run gets there.
import { useCallback, useEffect, useState } from 'react';
import { analyzeApi } from '../analyzeApi';
import type { AnalyzeApi } from '../runRecipe';
import { VOICES, voiceModelLine, type VoiceModelStatus } from '../../../shared/reelsmith/voiceScript';
import { theme } from '../../theme';

const small: React.CSSProperties = { fontSize: 11.5, color: theme.textDim };
const field: React.CSSProperties = {
  background: theme.inset, color: theme.text, border: `0.5px solid ${theme.border}`, borderRadius: 5, padding: '3px 6px', fontSize: 12,
};

/** The voice choice: a voice id, or both (an Indian woman and man take turns). Empty = no voiceover. */
export type VoiceChoice = '' | 'both' | typeof VOICES[number]['id'];

export function VoiceoverOption({ value, onChange, api = analyzeApi, pollMs = 3000 }: {
  value: VoiceChoice; onChange: (v: VoiceChoice) => void; api?: Pick<AnalyzeApi, 'voiceModel'>; pollMs?: number;
}) {
  const [last, setLast] = useState<Exclude<VoiceChoice, ''>>('both');
  const [status, setStatus] = useState<VoiceModelStatus | null>(null);
  const call = useCallback(async (op: 'status' | 'install') => {
    if (!api.voiceModel) return;
    const r = await api.voiceModel({ op }).catch((e: unknown) => ({ error: String((e as Error)?.message ?? e) }));
    if ('error' in r) setStatus({ state: 'error', note: r.error });
    else if ('status' in r) setStatus(r.status);
  }, [api]);
  const on = value !== '';
  useEffect(() => { if (on) void call('status'); }, [on, call]);
  // ticked and not installed: install now, while the story is written
  useEffect(() => { if (on && status?.state === 'absent') void call('install'); }, [on, status?.state, call]);
  useEffect(() => {
    if (status?.state !== 'installing') return undefined;
    const t = setInterval(() => void call('status'), pollMs);
    return () => clearInterval(t);
  }, [status?.state, call, pollMs]);
  if (!api.voiceModel) return null;
  return (
    <div aria-label="Voiceover" style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
      <label title="Your agent writes a short voice-ad script from your story and the clips, records it with a local voice, and cuts the reel to it, with captions." style={{ ...small, display: 'flex', gap: 4, alignItems: 'center' }}>
        <input type="checkbox" checked={on} onChange={(e) => onChange(e.target.checked ? last : '')} />Add a voiceover
      </label>
      {on && <select aria-label="Voice" value={value} onChange={(e) => { const v = e.target.value as Exclude<VoiceChoice, ''>; setLast(v); onChange(v); }} style={field}>
        <option value="both">Jahnavi and Siddhant, taking turns</option>
        {VOICES.map((v) => <option key={v.id} value={v.id}>{v.label}</option>)}
      </select>}
      {on && <span style={{ ...small, color: status?.state === 'error' ? theme.danger : theme.textDim }}>{voiceModelLine(status)}</span>}
      {on && status?.state === 'error' && <button type="button" style={{ ...field, cursor: 'pointer' }} onClick={() => void call('install')}>Try again</button>}
    </div>
  );
}
