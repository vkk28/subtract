import { useState } from 'react';
import { formatIsoShort } from '../utils/format.js';
import { useActions } from './actions.js';
import { Modal } from './Modal.js';

interface PurgePreview {
  exactTitle: string;
  blocked: string | null;
  willDelete: Record<string, number>;
  preserved: { sharedRecordsStillNeededElsewhere: number; jiraIssuesAndConfluencePages: string };
  consequences: string[];
}

/** Missing-use reports, people, retention, archive and a separately confirmed purge. */
export function SettingsPanel({ onPurged }: { onPurged: () => void }) {
  const { view, run, read, busy, isSample } = useActions();
  const [preview, setPreview] = useState<PurgePreview | null>(null);
  const [typed, setTyped] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [resolution, setResolution] = useState<Record<string, string>>({});
  if (!view) return null;
  const cfg = view.config;
  const isCoord = view.actorRoles.includes('COORDINATOR');
  const open = cfg.concerns.filter((c) => c.status === 'OPEN');
  return (
    <div className="stack" style={{ gap: 16 }}>
      <section className="card" aria-labelledby="cn-h">
        <h2 id="cn-h" className="card__title">“I still use this” reports</h2>
        {cfg.concerns.length === 0 ? <p className="muted">No one has reported a missing use.</p> : (
          <ul style={{ listStyle: 'none', padding: 0 }}>{cfg.concerns.map((c) => (
            <li key={c.id} className="work-item">
              <div>
                <strong>{c.decision || c.message}</strong> <span className={`lozenge ${c.status === 'OPEN' ? 'lozenge--danger' : 'lozenge--success'}`}>{c.status === 'OPEN' ? 'Open' : 'Resolved'}</span>
                <div className="muted">{cfg.participants.find((p) => p.actorId === c.actorId)?.displayName ?? 'A participant'} · {c.affectedWork || 'work not named'}{c.deadline ? ` · by ${c.deadline}` : ''} · {formatIsoShort(c.raisedAt)}</div>
                <div>{c.message}</div>
                {c.status === 'RESOLVED' ? <div className="muted">Resolved: {c.resolution}</div> : null}
              </div>
              {c.status === 'OPEN' && isCoord ? (
                <div className="field"><label htmlFor={`res-${c.id}`}>Resolution</label><input id={`res-${c.id}`} className="input" value={resolution[c.id] ?? ''} onChange={(e) => setResolution((r) => ({ ...r, [c.id]: e.target.value }))} />
                  <button type="button" className="btn btn--sm" disabled={busy || !(resolution[c.id] ?? '').trim()} onClick={() => void run('resolveConcern', { concernId: c.id, resolution: resolution[c.id] }, 'Resolved.')}>Resolve</button></div>
              ) : null}
            </li>))}</ul>
        )}
        {open.length > 0 ? <p className="muted">Affected reductions stay paused until each open report is resolved.</p> : null}
      </section>

      <section className="card" aria-labelledby="pp-h">
        <h2 id="pp-h" className="card__title">People</h2>
        <table className="table-wrap" style={{ width: '100%' }}>
          <caption className="sr-only">People and roles</caption>
          <thead><tr><th scope="col">Person</th><th scope="col">Roles</th><th scope="col">Groups</th></tr></thead>
          <tbody>{cfg.participants.map((p) => <tr key={p.actorId}><th scope="row">{p.displayName}</th><td>{p.roles.map((r) => r.toLowerCase()).join(', ')}</td><td>{p.scopes.map((s) => cfg.scopes.find((x) => x.id === s)?.label ?? s).join(', ') || '—'}</td></tr>)}</tbody>
        </table>
      </section>

      {isCoord && !isSample ? (
        <section className="card" aria-labelledby="rt-h">
          <h2 id="rt-h" className="card__title">Retention</h2>
          <p className="muted">Records are kept for {cfg.retentionDays} days after the review ends. The nightly sweep removes older records for finished reviews only. Jira and Confluence content is never touched.</p>
          {err ? <div className="callout callout--danger" role="alert">{err}</div> : null}
          <div className="row">
            <button type="button" className="btn btn--sm" disabled={busy} onClick={async () => { const r = await run('archiveReview', { reason: 'Archived by coordinator' }, 'Archived. History is kept and it no longer appears in My work.'); if (!r.ok && !r.stale) setErr(r.error.message); }}>Archive</button>
            <button type="button" className="btn btn--danger btn--sm" disabled={busy} onClick={async () => { const r = await read<PurgePreview>('previewPurge', {}); if (r.ok) { setPreview(r.data); setTyped(''); } else setErr(r.error.message); }}>Delete this review…</button>
          </div>
        </section>
      ) : null}

      {preview ? (
        <Modal open title="Delete this review" onClose={() => setPreview(null)}
          footer={<><button type="button" className="btn" onClick={() => setPreview(null)}>Cancel</button><button type="button" className="btn btn--danger" disabled={busy || Boolean(preview.blocked) || typed !== preview.exactTitle} onClick={async () => { const r = await read<{ purged: boolean }>('purgeReview', { commandId: `purge-${Date.now()}`, confirmTitle: typed }); if (r.ok) { setPreview(null); onPurged(); } else setErr(r.error.message); }}>Delete permanently</button></>}>
          {preview.blocked ? <div className="callout callout--warn">{preview.blocked}</div> : null}
          <p>This removes SUBTRACT’s records: {Object.entries(preview.willDelete).map(([k, v]) => `${v} ${k.replace(/([A-Z])/g, ' $1').toLowerCase()}`).join(', ')}.</p>
          <p className="muted">{preview.preserved.jiraIssuesAndConfluencePages}</p>
          <ul>{preview.consequences.map((c) => <li key={c}>{c}</li>)}</ul>
          <div className="field"><label htmlFor="purge-title">Type the exact title to confirm: <strong>{preview.exactTitle}</strong></label><input id="purge-title" className="input" value={typed} onChange={(e) => setTyped(e.target.value)} /></div>
        </Modal>
      ) : null}
    </div>
  );
}
