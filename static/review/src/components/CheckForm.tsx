import { useState } from 'react';
import { useActions } from './actions.js';

interface CheckFormProps {
  scope: string;
  periodKey: string;
  /** When set, the form answers for this single case (a draft). Otherwise it confirms the whole group. */
  itemId?: string;
  onDone?: () => void;
}

/**
 * Producer answers. An answer about one case is a draft for that case only; confirming the whole group
 * requires an explicit review of every case in the scoped list. One click never erases another case.
 */
export function CheckForm({ scope, periodKey, itemId, onDone }: CheckFormProps) {
  const { view, run, busy } = useActions();
  const [changed, setChanged] = useState<Set<string>>(new Set());
  const [reviewed, setReviewed] = useState<Set<string>>(new Set());
  const [pointer, setPointer] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  if (!view) return null;
  const scopeDef = view.config.scopes.find((s) => s.id === scope);
  const cases = view.config.subjects.filter((s) => s.scope === scope);
  const send = async (kind: 'ITEMS' | 'NONE' | 'CANNOT_VERIFY', subjectIds: string[], reviewedIds: string[], confirmation: 'ITEM_DRAFT' | 'GROUP_CONFIRMED', success: string) => {
    setErr(null);
    const res = await run('submitCheck', { periodKey, scope, kind, subjectIds, reviewedSubjectIds: reviewedIds, confirmation, evidencePointer: pointer }, success);
    if (res.ok) {
      setMsg(success);
      setPointer('');
      onDone?.();
    } else if (!res.stale) {
      setErr(res.error.message);
    }
  };

  if (itemId) {
    const item = cases.find((c) => c.id === itemId || c.key === itemId);
    if (!item) return <p className="muted">This case is not in your list for this review.</p>;
    return (
      <div className="stack" style={{ gap: 8 }}>
        <p className="muted">Your answer applies to {item.key} only. It is saved as a draft until you confirm the whole {scopeDef?.label ?? scope} list.</p>
        <div className="field">
          <label htmlFor={`pointer-${item.id}`}>Where you checked (no private notes)</label>
          <input id={`pointer-${item.id}`} className="input" value={pointer} onChange={(e) => setPointer(e.target.value)} placeholder="Account log, call notes…" />
        </div>
        <div className="btn-group" role="group" aria-label={`Answer for ${item.key}`}>
          <button type="button" className="btn btn--sm" disabled={busy} onClick={() => void send('ITEMS', [item.id], [item.id], 'ITEM_DRAFT', `Saved: ${item.key} changed.`)}>These changed</button>
          <button type="button" className="btn btn--sm" disabled={busy} onClick={() => void send('NONE', [], [item.id], 'ITEM_DRAFT', `Saved: ${item.key} did not change.`)}>I checked, none changed</button>
          <button type="button" className="btn btn--sm" disabled={busy} onClick={() => void send('CANNOT_VERIFY', [], [], 'GROUP_CONFIRMED', 'Reported: cannot verify.')}>I can’t verify</button>
        </div>
        {msg ? <div className="callout callout--success" role="status">{msg}</div> : null}
        {err ? <div className="callout callout--danger" role="alert">{err}</div> : null}
      </div>
    );
  }

  const allReviewed = cases.every((c) => reviewed.has(c.id));
  return (
    <div className="stack" style={{ gap: 8 }}>
      <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
        <legend className="muted">Review every {scopeDef?.label ?? scope} case. Tick “reviewed”, and “changed” where the promise moved.</legend>
        {cases.length === 0 ? <p className="muted">No cases are captured for this group yet.</p> : null}
        {cases.map((c) => (
          <div key={c.id} className="row" style={{ gap: 16, padding: '4px 0' }}>
            <span style={{ minWidth: 160 }}>{c.label} <span className="muted">({c.key})</span></span>
            <label className="row" style={{ gap: 4 }}>
              <input type="checkbox" checked={reviewed.has(c.id)} onChange={(e) => setReviewed((s) => { const n = new Set(s); if (e.target.checked) n.add(c.id); else n.delete(c.id); return n; })} />
              reviewed
            </label>
            <label className="row" style={{ gap: 4 }}>
              <input type="checkbox" checked={changed.has(c.id)} onChange={(e) => { setChanged((s) => { const n = new Set(s); if (e.target.checked) n.add(c.id); else n.delete(c.id); return n; }); if (e.target.checked) setReviewed((s) => new Set(s).add(c.id)); }} />
              changed
            </label>
          </div>
        ))}
      </fieldset>
      <div className="field">
        <label htmlFor={`group-pointer-${scope}`}>Where you checked (no private notes)</label>
        <input id={`group-pointer-${scope}`} className="input" value={pointer} onChange={(e) => setPointer(e.target.value)} />
      </div>
      <div className="btn-group" role="group" aria-label="Confirm the whole list">
        <button type="button" className="btn btn--primary btn--sm" disabled={busy || !allReviewed || cases.length === 0} onClick={() => void send(changed.size > 0 ? 'ITEMS' : 'NONE', [...changed], [...reviewed], 'GROUP_CONFIRMED', changed.size > 0 ? `Confirmed: ${changed.size} case(s) changed.` : 'Confirmed: nothing changed.')}>
          {changed.size > 0 ? `Confirm list: ${changed.size} changed` : 'Confirm list: none changed'}
        </button>
        <button type="button" className="btn btn--sm" disabled={busy} onClick={() => void send('CANNOT_VERIFY', [], [], 'GROUP_CONFIRMED', 'Reported: cannot verify.')}>I can’t verify</button>
      </div>
      {!allReviewed && cases.length > 0 ? <p className="muted">Review all {cases.length} cases to confirm the whole list ({reviewed.size}/{cases.length} reviewed).</p> : null}
      {msg ? <div className="callout callout--success" role="status">{msg}</div> : null}
      {err ? <div className="callout callout--danger" role="alert">{err}</div> : null}
    </div>
  );
}
