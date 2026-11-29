// RS-1275: the user's taste rules in the Director box. The agent saves them (reels_remember) when the user corrects or
// praises something; here each one can be reworded or deleted, and the next run reads what is left.
import { useCallback, useEffect, useState } from 'react';
import { analyzeApi } from '../analyzeApi';
import type { AnalyzeApi } from '../runRecipe';
import type { TasteRule } from '../../../shared/reelsmith/taste';
import { theme } from '../../theme';

const small: React.CSSProperties = { fontSize: 11.5, color: theme.textDim };
const button: React.CSSProperties = {
  background: 'transparent', color: theme.textDim, border: `0.5px solid ${theme.border}`, borderRadius: 4, padding: '1px 6px', fontSize: 11, cursor: 'pointer',
};

export function TasteRules({ api = analyzeApi }: { api?: Pick<AnalyzeApi, 'taste'> }) {
  const [rules, setRules] = useState<TasteRule[] | null>(null);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState<{ id: string; rule: string } | null>(null);
  const call = useCallback(async (body: Parameters<NonNullable<AnalyzeApi['taste']>>[0]) => {
    if (!api.taste) return;
    const r = await api.taste(body).catch((e: unknown) => ({ error: String((e as Error)?.message ?? e) }));
    if ('error' in r) setError(r.error);
    else { setRules(r.rules); setError(''); }
  }, [api]);
  useEffect(() => { void call({ op: 'list' }); }, [call]);
  if (!api.taste) return null;
  const list = [...(rules ?? [])].reverse();
  return (
    <details aria-label="Your rules" onToggle={(e) => { if ((e.target as HTMLDetailsElement).open) void call({ op: 'list' }); }}>
      <summary style={{ ...small, cursor: 'pointer' }}>Your rules ({rules?.length ?? 0})</summary>
      <div style={{ display: 'grid', gap: 4, marginTop: 6 }}>
        {!list.length && <span style={small}>None yet. When you tell the agent something you always or never want ("no zoom-blur on faces"), it keeps it here for your next reels.</span>}
        {list.map((r) => (
          <div key={r.id} style={{ display: 'flex', gap: 6, alignItems: 'baseline', fontSize: 12 }}>
            {editing?.id === r.id ? (
              <form style={{ display: 'flex', gap: 4, flex: 1 }} onSubmit={(e) => { e.preventDefault(); void call({ op: 'edit', id: r.id, patch: { rule: editing.rule } }); setEditing(null); }}>
                <input aria-label="Rule" autoFocus value={editing.rule} maxLength={160} onChange={(e) => setEditing({ id: r.id, rule: e.target.value })} style={{ flex: 1, background: theme.inset, color: theme.text, border: `0.5px solid ${theme.border}`, borderRadius: 4, padding: '2px 5px', fontSize: 12 }} />
                <button type="submit" style={button} disabled={!editing.rule.trim()}>Save</button>
                <button type="button" style={button} onClick={() => setEditing(null)}>Cancel</button>
              </form>
            ) : (
              <>
                <span style={{ flex: 1 }} title={`${r.reason ? `${r.reason}. ` : ''}From ${r.reel ? `${r.reel}, ` : ''}${r.date}`}>
                  {r.rule}{r.reason ? <span style={small}>: {r.reason}</span> : null}
                </span>
                <button type="button" style={button} aria-label={`Edit rule: ${r.rule}`} onClick={() => setEditing({ id: r.id, rule: r.rule })}>Edit</button>
                <button type="button" style={button} aria-label={`Delete rule: ${r.rule}`} onClick={() => void call({ op: 'delete', id: r.id })}>Delete</button>
              </>
            )}
          </div>
        ))}
        {error && <span style={{ ...small, color: theme.danger }}>{error}</span>}
      </div>
    </details>
  );
}
