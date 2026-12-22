import { useEffect, useState } from 'react';
import { formatIsoShort, formatMinutes } from '../utils/format.js';
import { useActions } from './actions.js';
import { Modal } from './Modal.js';

interface DecisionRecordPayload {
  record: {
    recordId: string;
    routineId: string;
    periodKey: string;
    configVersion: number;
    createdBy: string;
    createdAt: string;
    payload: {
      title: string;
      occurrenceDate: string;
      isClose: boolean;
      zone: string;
      selectedPlanKind: string;
      planKey: string;
      planMinutes: number;
      baselineMinutes: number;
      modeByScope: Record<string, string>;
      summaryNote: string;
      evidenceStatus: string;
      unknownAssumptions: string[];
      openQuestionsCount: number;
      topQuestion: string | null;
      resilience: {
        fragile: boolean;
        fallbackTooLate: boolean;
        resilienceNote: string;
        cheapestResilientMinutes: number | null;
        checkGateAt: string;
        latestFallbackStart: string;
        backupOwnerName: string;
      } | null;
      owners: Array<{ scope: string; label: string; ownerName: string }>;
      authorityAtSnapshot: { state: string; authorizedGroupCount: number; cycleKey: string | null };
      calendarTotals: { originalMinutes: number | null; manualMinutes: number | null; targetedMinutes: number | null };
      environment: string;
    };
  };
  currentAuthority: {
    status: 'SUPERSEDED' | 'EXPIRED' | 'STILL_IN_FORCE' | 'NOT_IN_FORCE';
    state: string;
    currentConfigVersion: number;
    authorizedGroupCount: number;
    checkedAt: string;
    note: string;
  };
}

export function DecisionRecordModal({
  recordId,
  onClose,
}: {
  recordId: string;
  onClose: () => void;
}) {
  const { view, read } = useActions();
  const [data, setData] = useState<DecisionRecordPayload | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let active = true;
    setData(null);
    setErr(null);
    void (async () => {
      const r = await read<DecisionRecordPayload>('getDecisionRecord', { recordId });
      if (!active) return;
      if (r.ok) setData(r.data);
      else setErr(r.error.message);
    })();
    return () => { active = false; };
  }, [recordId, read]);

  const buildMarkdown = () => {
    if (!data) return '';
    const p = data.record.payload;
    const ca = data.currentAuthority;
    return [
      `# Subtract Decision Record — ${p.title}`,
      ``,
      `- **Occurrence:** ${p.occurrenceDate}${p.isClose ? ' (month-end close)' : ''} · ${p.zone}`,
      `- **Recorded at:** ${formatIsoShort(data.record.createdAt)} (config v${data.record.configVersion}, ${p.environment})`,
      `- **Selected plan:** ${p.selectedPlanKind} — ${formatMinutes(p.planMinutes)} vs ${formatMinutes(p.baselineMinutes)} today`,
      `- **Evidence status:** ${p.evidenceStatus}`,
      `- **Authority when recorded:** ${p.authorityAtSnapshot.state} (${p.authorityAtSnapshot.authorizedGroupCount} group(s) authorized)`,
      `- **Authority right now (${formatIsoShort(ca.checkedAt)}):** ${ca.status} — ${ca.note}`,
      p.summaryNote ? `- **Note:** ${p.summaryNote}` : '',
      p.resilience ? `- **Fallback check:** ${p.resilience.resilienceNote} · check gate ${p.resilience.checkGateAt} · latest fallback ${p.resilience.latestFallbackStart} · backup ${p.resilience.backupOwnerName}` : '',
      p.topQuestion ? `- **Top open question:** ${p.topQuestion}` : '',
      `- **Calendar totals (redacted):** Today ${formatMinutes(p.calendarTotals.originalMinutes)} · Manual ${formatMinutes(p.calendarTotals.manualMinutes)} · Targeted ${formatMinutes(p.calendarTotals.targetedMinutes)}`,
    ]
      .filter(Boolean)
      .join('\n');
  };

  return (
    <Modal
      open
      title="Decision record"
      subtitle="Permission-checked snapshot comparing the historical recommendation with what is authorized now."
      onClose={onClose}
      testId="decision-record-modal"
      footer={
        <>
          <button
            type="button"
            className="btn"
            disabled={!data}
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(buildMarkdown());
                setCopied(true);
              } catch {
                setCopied(false);
              }
            }}
          >
            {copied ? 'Copied summary' : 'Copy redacted summary'}
          </button>
          <button type="button" className="btn btn--primary" onClick={onClose}>Close</button>
        </>
      }
    >
      {err ? <div className="callout callout--danger" role="alert">{err}</div> : null}
      {!data && !err ? <p className="muted" role="status">Loading decision record…</p> : null}
      {data ? (
        <div className="stack" style={{ gap: 12 }}>
          <div className={`callout ${data.currentAuthority.status === 'STILL_IN_FORCE' ? 'callout--success' : 'callout--warn'}`}>
            <strong>Current authority: {data.currentAuthority.status.replace(/_/g, ' ').toLowerCase()}</strong>
            <div>{data.currentAuthority.note}</div>
            <div className="muted">
              Snapshot config v{data.record.configVersion} · Live config v{data.currentAuthority.currentConfigVersion} · Checked {formatIsoShort(data.currentAuthority.checkedAt)}
            </div>
          </div>

          <div className="grid-2">
            <div className="kpi">
              <div className="kpi__label">Occurrence</div>
              <div className="kpi__value" style={{ fontSize: 18 }}>{data.record.payload.occurrenceDate}{data.record.payload.isClose ? ' · close' : ''}</div>
              <div className="kpi__meta">{data.record.payload.zone} · {data.record.payload.environment}</div>
            </div>
            <div className="kpi">
              <div className="kpi__label">Modeled effort</div>
              <div className="kpi__value num" style={{ fontSize: 18 }}>{formatMinutes(data.record.payload.planMinutes)}</div>
              <div className="kpi__meta">vs {formatMinutes(data.record.payload.baselineMinutes)} today · {data.record.payload.selectedPlanKind}</div>
            </div>
          </div>

          {data.record.payload.summaryNote ? (
            <div><strong>Coordinator note</strong><p style={{ margin: '4px 0 0' }}>{data.record.payload.summaryNote}</p></div>
          ) : null}

          <div>
            <strong>Evidence &amp; uncertainty</strong>
            <div className="muted">Capture status: {data.record.payload.evidenceStatus} · Open questions: {data.record.payload.openQuestionsCount}</div>
            {data.record.payload.topQuestion ? <p style={{ margin: '4px 0 0' }}>{data.record.payload.topQuestion}</p> : null}
            {data.record.payload.unknownAssumptions.length > 0 ? (
              <ul>{data.record.payload.unknownAssumptions.map((u) => <li key={u}>{u}</li>)}</ul>
            ) : null}
          </div>

          {data.record.payload.resilience ? (
            <div className={`callout ${data.record.payload.resilience.fallbackTooLate ? 'callout--danger' : 'callout--info'}`}>
              <strong>Fallback readiness</strong>
              <div>{data.record.payload.resilience.resilienceNote}</div>
              <div className="muted">
                Gate {formatIsoShort(data.record.payload.resilience.checkGateAt)} · Latest fallback {formatIsoShort(data.record.payload.resilience.latestFallbackStart)} · Backup {data.record.payload.resilience.backupOwnerName}
              </div>
            </div>
          ) : null}

          <div>
            <strong>Owners &amp; scope instructions (at snapshot)</strong>
            <table className="data-table" style={{ width: '100%', marginTop: 6 }}>
              <thead><tr><th scope="col">Group</th><th scope="col">Owner</th><th scope="col">Mode</th></tr></thead>
              <tbody>
                {data.record.payload.owners.map((o) => (
                  <tr key={o.scope}>
                    <th scope="row">{o.label}</th>
                    <td>{o.ownerName}</td>
                    <td>{data.record.payload.modeByScope[o.scope] ?? 'Withheld'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {view ? (
            <div className="muted">
              Share link: <code>?reviewId={encodeURIComponent(data.record.routineId)}&amp;recordId={encodeURIComponent(data.record.recordId)}&amp;view=decisions</code> (permission-checked on every open)
            </div>
          ) : null}
        </div>
      ) : null}
    </Modal>
  );
}
