// RS-1282: the people in the clips, named once. Faces are grouped into people on the server (Apple Vision and a local
// face model); here each person shows their clearest face and takes a name ("me", "Rohan"). Names are kept in the
// profile with the person's face print, so the same friends are named in the next project too, and the director's
// shot log and plan use them.
import { useCallback, useState } from 'react';
import type { MediaAsset } from '../../editor/types';
import { theme } from '../../theme';
import { peopleApi, type FoundPerson, type PeopleApi } from './peopleApi';

const small: React.CSSProperties = { fontSize: 11.5, color: theme.textDim };
const button: React.CSSProperties = {
  background: 'transparent', color: theme.textDim, border: `0.5px solid ${theme.border}`, borderRadius: 4, padding: '1px 6px', fontSize: 11, cursor: 'pointer',
};

export function PeopleNames({ assets, api = peopleApi }: { assets: MediaAsset[]; api?: PeopleApi }) {
  const [people, setPeople] = useState<FoundPerson[] | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const videos = assets.filter((a) => a.kind === 'video');
  const find = useCallback(async () => {
    setBusy(true);
    setNote('');
    const r = await api.find(videos).catch((e: unknown) => ({ error: String((e as Error)?.message ?? e) }));
    setBusy(false);
    if ('people' in r) { setPeople(r.people); setDrafts({}); if (!r.people.length) setNote('No one is seen clearly enough in more than a moment.'); }
    else setNote('unavailable' in r ? r.unavailable : r.error);
    // videos are read through their ids: the same clips do not read again
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, videos.map((a) => a.id).join(',')]);
  if (!videos.length) return null;
  const save = async (p: FoundPerson) => {
    const name = (drafts[p.id] ?? '').trim();
    const r = await api.name(name, p.centroid, p.name);
    if ('error' in r) { setNote(r.error); return; }
    setPeople((list) => (list ?? []).map((x) => (x.id === p.id ? { ...x, ...(name ? { name } : { name: undefined }) } : x)));
    setDrafts((d) => { const { [p.id]: _gone, ...rest } = d; return rest; });
  };
  return (
    <details aria-label="People in the clips" onToggle={(e) => { if ((e.target as HTMLDetailsElement).open && !people && !busy) void find(); }}>
      <summary style={{ ...small, cursor: 'pointer' }}>People in the clips{people ? ` (${people.length})` : ''}</summary>
      <div style={{ display: 'grid', gap: 5, marginTop: 6 }}>
        {busy && <span style={small}>Finding the faces in {videos.length} clips (the first time takes about a minute)…</span>}
        {people?.length ? <span style={small}>Name the people once ("me", "Rohan"): the agent then puts them in the plan by name, and keeps the names for your next reels.</span> : null}
        {(people ?? []).map((p) => (
          <form key={p.id} style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 12 }} onSubmit={(e) => { e.preventDefault(); void save(p); }}>
            {p.thumb ? <img src={`data:image/jpeg;base64,${p.thumb}`} alt={p.name ?? p.id} width={36} height={36} style={{ borderRadius: 18, objectFit: 'cover' }} /> : <span style={{ width: 36 }} />}
            <span style={{ ...small, minWidth: 22 }}>{p.id}</span>
            <input aria-label={`Name of ${p.id}`} placeholder={p.name ?? 'name'} value={drafts[p.id] ?? p.name ?? ''} maxLength={40}
              onChange={(e) => setDrafts((d) => ({ ...d, [p.id]: e.target.value }))}
              style={{ flex: 1, minWidth: 0, background: theme.inset, color: theme.text, border: `0.5px solid ${theme.border}`, borderRadius: 4, padding: '2px 5px', fontSize: 12 }} />
            <span style={small} title={`seen in ${p.seen} moments`}>{p.clips} clip{p.clips === 1 ? '' : 's'}</span>
            <button type="submit" style={button} disabled={drafts[p.id] === undefined || (drafts[p.id] ?? '').trim() === (p.name ?? '')}>Save</button>
          </form>
        ))}
        {people && !busy && <button type="button" style={{ ...button, justifySelf: 'start' }} onClick={() => void find()}>Look again</button>}
        {note && <span style={{ ...small, color: people === null ? theme.danger : theme.textDim }}>{note}</span>}
      </div>
    </details>
  );
}
