import { useCallback, useEffect, useMemo, useState } from 'react';
import type { RoutineSetup, SourceOrigin } from '@subtract/contracts';
import { buildPeriodWindow, buildRoutineFromSetup, choose, compile, price, type RecurringCandidate } from '@subtract/engine';
import type { JiraFieldSummary, JiraProjectSummary } from '../../../../src/application/ports.js';
import { callCommand, makeCmdId } from '../bridge.js';
import { formatMinutes } from '../utils/format.js';
import { useActions } from './actions.js';

interface Person {
  accountId: string;
  displayName: string;
}
interface GroupDraft {
  key: string;
  label: string;
  fieldValues: string;
  owner: Person | null;
  backup: Person | null;
  packMinutes: number;
  checkMinutes: number | null;
  /** The answer being proposed. Only the group owner can confirm it. */
  dateOrigin: SourceOrigin;
}
interface OutputDraft {
  key: string;
  label: string;
  audience: string;
  recipient: Person | null;
  minutes: number;
}
interface Draft {
  title: string;
  entry: 'PROJECT' | 'ISSUE' | 'SELECTION' | 'MANUAL';
  projectKey: string;
  seedKeys: string;
  groupFieldId: string;
  dateFieldId: string;
  statusFieldId: string;
  outputs: OutputDraft[];
  groups: GroupDraft[];
  closeRecipient: Person | null;
  closeLabel: string;
  historyMinutes: number;
  snapshotMinutes: number;
  evaluator: Person | null;
  backup: Person | null;
  zone: string;
  dayOfWeek: number;
  cutoff: string;
  delivery: string;
  statusLabel: string;
  dateLabel: string;
}

const EMPTY: Draft = {
  title: '',
  entry: 'PROJECT',
  projectKey: '',
  seedKeys: '',
  groupFieldId: 'components',
  dateFieldId: 'duedate',
  statusFieldId: 'status',
  outputs: [{ key: 'o1', label: '', audience: 'readers', recipient: null, minutes: 15 }],
  groups: [],
  closeRecipient: null,
  closeLabel: 'Full packs for month-end close',
  historyMinutes: 20,
  snapshotMinutes: 10,
  evaluator: null,
  backup: null,
  zone: 'UTC',
  dayOfWeek: 5,
  cutoff: '13:00',
  delivery: '17:00',
  statusLabel: 'Blocked items',
  dateLabel: 'Date changes',
};

const STEPS = ['Who uses this report?', 'Who supplies it?', 'What does everyone do today?', 'What would disappear?'];

function PersonPicker({ id, label, value, onChange, optional }: { id: string; label: string; value: Person | null; onChange: (p: Person | null) => void; optional?: boolean }) {
  const [q, setQ] = useState('');
  const [results, setResults] = useState<Person[]>([]);
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => {
    if (q.trim().length < 2) {
      setResults([]);
      return;
    }
    let live = true;
    const t = window.setTimeout(async () => {
      const res = await callCommand<{ people: Person[] }>('listPeople', { query: q });
      if (!live) return;
      if (res.ok) {
        setResults(res.data.people);
        setNote(res.data.people.length === 0 ? 'No matching active accounts you can see.' : null);
      } else setNote('People search is unavailable. Check your connection.');
    }, 250);
    return () => {
      live = false;
      window.clearTimeout(t);
    };
  }, [q]);
  return (
    <div className="field">
      <label htmlFor={id}>{label}{optional ? ' (optional)' : ''}</label>
      {value ? (
        <div className="row">
          <span className="lozenge lozenge--brand">{value.displayName}</span>
          <button type="button" className="btn btn--subtle btn--sm" onClick={() => onChange(null)} aria-label={`Remove ${value.displayName}`}>Change</button>
        </div>
      ) : (
        <>
          <input id={id} className="input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by name" aria-describedby={`${id}-hint`} />
          <div id={`${id}-hint`} className="muted">{note ?? 'Pick a real Atlassian account so approvals and tasks reach the right person.'}</div>
          {results.length > 0 ? (
            <ul role="listbox" aria-label={`${label} results`} style={{ listStyle: 'none', padding: 0, margin: '4px 0 0' }}>
              {results.map((r) => (
                <li key={r.accountId}><button type="button" className="btn btn--subtle btn--sm" role="option" aria-selected={false} onClick={() => { onChange(r); setQ(''); setResults([]); }}>{r.displayName}</button></li>
              ))}
            </ul>
          ) : null}
        </>
      )}
    </div>
  );
}

function toSetup(d: Draft): RoutineSetup | null {
  const slug = (s: string, i: number) => (s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30) || `g${i + 1}`);
  if (!d.title.trim() || d.groups.length === 0 || d.outputs.some((o) => !o.label.trim() || !o.recipient)) return null;
  if (d.groups.some((g) => !g.label.trim() || !g.owner)) return null;
  const ids = d.groups.map((g, i) => slug(g.label, i));
  if (new Set(ids).size !== ids.length) return null;
  const people = new Map<string, { actorId: string; displayName: string; roles: Array<'COORDINATOR' | 'PRODUCER' | 'RECIPIENT' | 'FINANCE' | 'BACKUP' | 'EVALUATOR' | 'VIEWER'>; available: boolean; backupFor: string[] }>();
  const add = (p: Person | null, role: 'PRODUCER' | 'RECIPIENT' | 'FINANCE' | 'BACKUP' | 'EVALUATOR') => {
    if (!p) return;
    const cur = people.get(p.accountId);
    if (cur) cur.roles = [...new Set([...cur.roles, role])];
    else people.set(p.accountId, { actorId: p.accountId, displayName: p.displayName, roles: [role], available: true, backupFor: [] });
  };
  d.groups.forEach((g) => { add(g.owner, 'PRODUCER'); add(g.backup, 'BACKUP'); });
  d.outputs.forEach((o) => add(o.recipient, 'RECIPIENT'));
  add(d.closeRecipient, 'FINANCE');
  add(d.evaluator, 'EVALUATOR');
  add(d.backup, 'BACKUP');
  const me = { actorId: 'self', displayName: 'You', roles: ['COORDINATOR' as const], available: true, backupFor: [] };
  return {
    id: `live-${slug(d.title, 0)}-${Date.now().toString(36)}`,
    title: d.title.trim(),
    description: '',
    coordinatorId: 'self',
    evaluatorIds: d.evaluator ? [d.evaluator.accountId] : [],
    backupId: d.backup?.accountId,
    people: [me, ...people.values()],
    anchor: { kind: 'JIRA_PROJECT', id: d.projectKey, key: d.projectKey, title: d.projectKey },
    sourceProjectKeys: [d.projectKey],
    targetProjectKey: d.projectKey,
    fieldMap: { statusFieldId: d.statusFieldId, blockedStatusIds: ['Blocked'], trackedDateFieldId: d.dateFieldId, trackedDateFieldName: d.dateLabel, scopeFieldId: d.groupFieldId, firstAssignmentCounts: false, clearingCounts: true, confirmed: true },
    statusLabel: d.statusLabel,
    dateLabel: d.dateLabel,
    zone: d.zone,
    dayOfWeek: d.dayOfWeek,
    cutoff: d.cutoff,
    delivery: d.delivery,
    closeRule: 'LAST_OCCURRENCE_OF_MONTH',
    explicitCloseDates: [],
    groups: d.groups.map((g, i) => ({
      id: ids[i]!,
      label: g.label.trim(),
      ownerId: g.owner!.accountId,
      backupOwnerId: g.backup?.accountId,
      fieldValues: g.fieldValues.split(',').map((v) => v.trim()).filter(Boolean),
      packMinutes: g.packMinutes,
      checkMinutes: g.checkMinutes,
      checkAvailable: true,
      packAvailable: true,
      statusOrigin: 'INDEPENDENT' as const,
      // Proposal only: the server confirms it solely when the group's own producer is the signed-in creator.
      dateOrigin: g.dateOrigin,
      privateDateSource: g.dateOrigin === 'REQUIRES_STEP',
      dateSourceReference: '',
    })),
    outputs: d.outputs.map((o, i) => ({ id: slug(o.label, i), label: o.label.trim(), ownerId: 'self', minutes: o.minutes, audience: slug(o.audience || o.label, i), recipientActorId: o.recipient!.accountId, decisions: ['status', 'date'] as Array<'status' | 'date'> })),
    alternatives: {
      history: d.historyMinutes > 0 ? { minutes: d.historyMinutes, ownerId: 'self', available: true } : null,
      snapshot: d.snapshotMinutes > 0 ? { minutes: d.snapshotMinutes, ownerId: 'self', available: true } : null,
    },
    close: d.closeRecipient ? { recipientActorId: d.closeRecipient.accountId, label: d.closeLabel, groups: '*' } : null,
    jiraDateDeliverableGroups: [],
    retentionDays: 90,
  };
}

export function SetupWizard({ onCreated, onCancel, hostIssueKey, onOpenSandbox }: { onCreated: (reviewId: string) => void; onCancel: () => void; hostIssueKey?: string; onOpenSandbox?: () => void }) {
  const { isSample } = useActions();
  const [step, setStep] = useState(0);
  const [draft, setDraft] = useState<Draft>({ ...EMPTY, entry: hostIssueKey ? 'ISSUE' : 'PROJECT', seedKeys: hostIssueKey ?? '' });
  const [draftId, setDraftId] = useState<string | undefined>();
  const [drafts, setDrafts] = useState<Array<{ draftId: string; step: number; draft: Partial<Draft>; updatedAt: string }>>([]);
  const [projects, setProjects] = useState<JiraProjectSummary[]>([]);
  const [fields, setFields] = useState<JiraFieldSummary[]>([]);
  const [values, setValues] = useState<{ values: Array<{ value: string; count: number }>; total: number; withoutValue: number; multiValue: number; restricted: number; complete: boolean } | null>(null);
  const [coldStart, setColdStart] = useState<{ totalVisible: number; restrictedCount: number; complete: boolean; factsRead: Array<{ id: string; key: string; summary: string; groupValue: string }>; provisional: { baselineMinutes: number | null; smallestKnownMinutes: number | null; unknownOriginCount: number; note: string }; highestValueQuestion: { prompt: string; explanation: string } | null } | null>(null);
  const [cands, setCands] = useState<RecurringCandidate[] | null>(null);
  const [candNote, setCandNote] = useState<string | null>(null);
  const [dismissed, setDismissed] = useState<Set<string>>(new Set());
  const [merge, setMerge] = useState<Set<string>>(new Set());
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);

  const set = useCallback(<K extends keyof Draft>(k: K, v: Draft[K]) => setDraft((d) => ({ ...d, [k]: v })), []);

  useEffect(() => {
    void (async () => {
      const [ps, fs, ds] = await Promise.all([callCommand<{ projects: JiraProjectSummary[] }>('listJiraProjects'), callCommand<{ fields: JiraFieldSummary[] }>('listJiraFields'), callCommand<{ drafts: typeof drafts }>('listSetupDrafts', { mode: 'LIVE' })]);
      if (ps.ok) {
        setProjects(ps.data.projects);
        setDraft((d) => (d.projectKey || !ps.data.projects[0] ? d : { ...d, projectKey: hostIssueKey ? (hostIssueKey.split('-')[0] ?? ps.data.projects[0]!.key) : ps.data.projects[0]!.key }));
      } else setErr(ps.error.message);
      if (fs.ok) setFields(fs.data.fields);
      if (ds.ok) setDrafts(ds.data.drafts);
    })();
  }, [hostIssueKey]);

  const setup = useMemo(() => toSetup(draft), [draft]);
  const preview = useMemo(() => {
    if (!setup) return null;
    try {
      const cfg = buildRoutineFromSetup({ ...setup, people: setup.people });
      const start = '2026-11-06';
      const p = buildPeriodWindow(start, '2026-10-30', { zone: cfg.zone, cutoff: cfg.cutoff, delivery: cfg.delivery, closeRule: 'NONE' });
      const c = compile(cfg, p);
      if (!c.ok) return null;
      const r = choose(c.model, { maxAlternatives: 1 });
      const cal = price({ config: cfg, startDate: start, count: 4 });
      return { original: r.baselinePlan.recurringMinutes, ordinary: r.chosenPlan?.recurringMinutes ?? null, total: cal.proposedTotalMinutes, base: cal.baseTotalMinutes, unknown: cfg.sourceRules.filter((x) => x.origin === 'UNKNOWN').length };
    } catch {
      return null;
    }
  }, [setup]);

  const saveDraft = async () => {
    setBusy(true);
    const res = await callCommand<{ draftId: string; savedAt: string }>('saveSetupDraft', { mode: 'LIVE', draftId, step, draft });
    setBusy(false);
    if (res.ok) {
      setDraftId(res.data.draftId);
      setSaved(`Draft saved ${res.data.savedAt.replace('T', ' ').replace(/:\d\dZ$/, ' UTC')}`);
    } else setErr(res.error.message);
  };

  const loadValues = async () => {
    setErr(null);
    const res = await callCommand<NonNullable<typeof values>>('previewSource', { mode: 'LIVE', projectKeys: [draft.projectKey], groupFieldId: draft.groupFieldId, dateFieldId: draft.dateFieldId });
    if (res.ok) setValues(res.data);
    else setErr(res.error.message);
  };
  const runColdStart = async () => {
    setErr(null);
    const res = await callCommand<NonNullable<typeof coldStart>>('previewColdStart', {
      mode: 'LIVE',
      projectKeys: [draft.projectKey],
      groupFieldId: draft.groupFieldId,
      dateFieldId: draft.dateFieldId,
      statusFieldId: draft.statusFieldId,
      maxResults: 25,
    });
    if (res.ok) setColdStart(res.data);
    else setErr(res.error.message);
  };
  const findRecurring = async () => {
    setErr(null);
    const res = await callCommand<{ candidates: RecurringCandidate[]; complete: boolean; notice: string }>('suggestRoutines', { mode: 'LIVE', projectKeys: [draft.projectKey] });
    if (res.ok) {
      setCands(res.data.candidates);
      setCandNote(res.data.notice);
    } else setErr(res.error.message);
  };

  const create = async () => {
    if (!setup) return;
    setBusy(true);
    setErr(null);
    const res = await callCommand<{ reviewId: string }>('createRoutine', { commandId: makeCmdId('create'), mode: 'LIVE', setup, draftId });
    setBusy(false);
    if (res.ok) onCreated(res.data.reviewId);
    else setErr(res.error.message);
  };

  const dateFields = fields.filter((f) => f.schemaType === 'date' || f.schemaType === 'datetime' || f.id === 'duedate');
  const addGroupFromValue = (value: string) => setDraft((d) => (d.groups.some((g) => g.fieldValues.split(',').map((x) => x.trim().toLowerCase()).includes(value.toLowerCase())) ? d : { ...d, groups: [...d.groups, { key: `g${Date.now()}${d.groups.length}`, label: value, fieldValues: value, owner: null, backup: null, packMinutes: 60, checkMinutes: 15, dateOrigin: 'UNKNOWN' }] }));

  if (isSample) {
    return (
      <section className="card" aria-labelledby="setup-h">
        <h1 id="setup-h" className="card__title">Start a review</h1>
        <p className="card__subtitle">Live Jira setup runs in the installed app. In the isolated sample workspace, you can build any unfamiliar routine right now without writing to Jira.</p>
        <div className="row">
          {onOpenSandbox ? <button type="button" className="btn btn--indigo" onClick={onOpenSandbox}>Build a custom routine in the sandbox</button> : null}
          <button type="button" className="btn" onClick={onCancel}>Back</button>
        </div>
      </section>
    );
  }

  return (
    <div className="stack" style={{ gap: 16 }}>
      <section className="card" aria-labelledby="setup-h">
        <div className="card__header">
          <div>
            <h1 id="setup-h" className="card__title">Start a review</h1>
            <p className="card__subtitle">Answer four questions. Nothing is written to Jira and nobody is contacted until you approve a change later.</p>
          </div>
          <button type="button" className="btn btn--sm" onClick={onCancel}>Cancel</button>
        </div>
        {drafts.length > 0 && step === 0 && !draftId ? (
          <div className="callout callout--info">
            <strong>Resume a draft</strong>
            <ul style={{ margin: '4px 0 0 16px' }}>
              {drafts.map((d) => (
                <li key={d.draftId}>
                  <button type="button" className="btn btn--subtle btn--sm" onClick={() => { setDraft({ ...EMPTY, ...(d.draft as Draft) }); setDraftId(d.draftId); setStep(d.step); }}>
                    {(d.draft as Draft).title || 'Untitled'} · step {d.step + 1} · saved {d.updatedAt.slice(0, 16).replace('T', ' ')}
                  </button>
                  <button type="button" className="btn btn--subtle btn--sm" onClick={async () => { await callCommand('deleteSetupDraft', { mode: 'LIVE', draftId: d.draftId }); setDrafts((x) => x.filter((y) => y.draftId !== d.draftId)); }} aria-label="Delete draft">Delete</button>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        <ol className="stepper section-gap" aria-label="Setup steps">
          {STEPS.map((s, i) => (
            <li key={s} className={`stepper__item ${i === step ? 'stepper__item--current' : i < step ? 'stepper__item--done' : ''}`} aria-current={i === step ? 'step' : undefined}>{i + 1}. {s}</li>
          ))}
        </ol>
        {err ? <div className="callout callout--danger section-gap" role="alert">{err}</div> : null}
      </section>

      {step === 0 ? (
        <section className="card" aria-labelledby="q1">
          <h2 id="q1" className="card__title">Who uses this report?</h2>
          <div className="grid-2 section-gap">
            <div className="field"><label htmlFor="s-title">Name of the recurring report</label><input id="s-title" className="input" value={draft.title} onChange={(e) => set('title', e.target.value)} /></div>
            <div className="field"><label htmlFor="s-entry">Start from</label>
              <select id="s-entry" className="select" value={draft.entry} onChange={(e) => set('entry', e.target.value as Draft['entry'])}>
                <option value="PROJECT">A Jira project</option>
                <option value="ISSUE">One Jira task{hostIssueKey ? ` (${hostIssueKey})` : ''}</option>
                <option value="SELECTION">A saved selection of issues</option>
                <option value="MANUAL">Manual setup (new site or little history)</option>
              </select></div>
          </div>
          <p className="muted">Each output below is a report someone reads to make a decision. “Call customers whose dates changed” and “update the promised date in Jira” are different needs: add the second as a separate requirement after setup.</p>
          {draft.outputs.map((o, i) => (
            <fieldset key={o.key} className="card" style={{ margin: '8px 0' }}>
              <legend>Output {i + 1}</legend>
              <div className="grid-2">
                <div className="field"><label htmlFor={`o-label-${i}`}>What is it called?</label><input id={`o-label-${i}`} className="input" value={o.label} onChange={(e) => setDraft((d) => ({ ...d, outputs: d.outputs.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)) }))} /></div>
                <div className="field"><label htmlFor={`o-min-${i}`}>Minutes to compile it each time</label><input id={`o-min-${i}`} type="number" min={0} className="input num" value={o.minutes} onChange={(e) => setDraft((d) => ({ ...d, outputs: d.outputs.map((x, j) => (j === i ? { ...x, minutes: Math.max(0, Number(e.target.value) || 0) } : x)) }))} /></div>
                <div className="field"><label htmlFor={`o-aud-${i}`}>Who reads it (team or audience)</label><input id={`o-aud-${i}`} className="input" value={o.audience} onChange={(e) => setDraft((d) => ({ ...d, outputs: d.outputs.map((x, j) => (j === i ? { ...x, audience: e.target.value } : x)) }))} /></div>
                <PersonPicker id={`o-rec-${i}`} label="Person who decides from it" value={o.recipient} onChange={(p) => setDraft((d) => ({ ...d, outputs: d.outputs.map((x, j) => (j === i ? { ...x, recipient: p } : x)) }))} />
              </div>
              {draft.outputs.length > 1 ? <button type="button" className="btn btn--subtle btn--sm" onClick={() => setDraft((d) => ({ ...d, outputs: d.outputs.filter((_, j) => j !== i) }))}>Remove output</button> : null}
            </fieldset>
          ))}
          <button type="button" className="btn btn--sm" onClick={() => setDraft((d) => ({ ...d, outputs: [...d.outputs, { key: `o${Date.now()}`, label: '', audience: '', recipient: null, minutes: 15 }] }))}>Add another output</button>
          <hr className="divider" />
          <h3 className="card__title" style={{ fontSize: 14 }}>Hard controls and month-end exceptions</h3>
          <div className="grid-2">
            <PersonPicker id="close-rec" label="Who needs full detail at month-end (for example Finance)" value={draft.closeRecipient} onChange={(p) => set('closeRecipient', p)} optional />
            <div className="field"><label htmlFor="close-label">What do they need?</label><input id="close-label" className="input" value={draft.closeLabel} onChange={(e) => set('closeLabel', e.target.value)} /></div>
          </div>
        </section>
      ) : null}

      {step === 1 ? (
        <section className="card" aria-labelledby="q2">
          <h2 id="q2" className="card__title">Who supplies it?</h2>
          <div className="callout callout--info">
            <strong>This review covers:</strong> {draft.entry === 'MANUAL' ? 'only what you describe (no Jira history until you capture it)' : `project ${draft.projectKey || '—'}`}, the {draft.statusFieldId} and {draft.dateFieldId} fields, grouped by {draft.groupFieldId}, for the people you name here. Single-person exploration is allowed; it cannot certify independent validation.
          </div>
          <div className="grid-2 section-gap">
            <div className="field"><label htmlFor="s-proj">Jira project</label>
              <select id="s-proj" className="select" value={draft.projectKey} onChange={(e) => set('projectKey', e.target.value)}>
                {projects.map((p) => <option key={p.id} value={p.key}>{p.name} ({p.key})</option>)}
              </select>
              {projects.length === 0 ? <div className="muted">No projects loaded yet. Check you can browse a project, or retry.</div> : null}</div>
            <div className="field"><label htmlFor="s-gfield">Field that says which group a case belongs to</label>
              <select id="s-gfield" className="select" value={draft.groupFieldId} onChange={(e) => set('groupFieldId', e.target.value)}>
                {[{ id: 'components', name: 'Components', custom: false }, ...fields.filter((f) => f.id !== 'components')].map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
              </select></div>
            <div className="field"><label htmlFor="s-dfield">Date that people promise</label>
              <select id="s-dfield" className="select" value={draft.dateFieldId} onChange={(e) => set('dateFieldId', e.target.value)}>
                {(dateFields.length ? dateFields : [{ id: 'duedate', name: 'Due date', custom: false }]).map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
              </select></div>
          </div>
          <div className="row section-gap">
            <button type="button" className="btn btn--sm" onClick={() => void loadValues()} disabled={!draft.projectKey}>Preview field values</button>
            <button type="button" className="btn btn--sm" onClick={() => void findRecurring()} disabled={!draft.projectKey}>Find recurring work</button>
            <button type="button" className="btn btn--indigo btn--sm" onClick={() => void runColdStart()} disabled={!draft.projectKey}>Cold-start preview (read-only)</button>
          </div>
          {coldStart ? (
            <div className="callout callout--info section-gap" data-testid="cold-start-preview">
              <strong>Live cold-start preview ({coldStart.totalVisible} visible, {coldStart.restrictedCount} restricted{coldStart.complete ? '' : ', partial scan'}):</strong>
              <div>
                Baseline {formatMinutes(coldStart.provisional.baselineMinutes)} · Provisional smallest {formatMinutes(coldStart.provisional.smallestKnownMinutes)} · <strong>{coldStart.provisional.unknownOriginCount} origin(s) kept UNKNOWN</strong>. {coldStart.provisional.note}
              </div>
              {coldStart.highestValueQuestion ? (
                <div className="muted" style={{ marginTop: 4 }}>Next question: {coldStart.highestValueQuestion.prompt} — {coldStart.highestValueQuestion.explanation}</div>
              ) : null}
            </div>
          ) : null}
          {values ? (
            <div className="section-gap" data-testid="source-preview">
              <p className="muted">{values.total} case(s) read{values.complete ? '' : ' (partial scan)'}. {values.withoutValue} have no group value, {values.multiValue} match more than one group, {values.restricted} are hidden from you.</p>
              <table className="data-table" style={{ width: '100%' }}>
                <caption className="sr-only">Group field values</caption>
                <thead><tr><th scope="col">Value</th><th scope="col">Cases</th><th scope="col"><span className="sr-only">Action</span></th></tr></thead>
                <tbody>{values.values.map((v) => (<tr key={v.value}><th scope="row">{v.value}</th><td className="num">{v.count}</td><td><button type="button" className="btn btn--sm" onClick={() => addGroupFromValue(v.value)}>Make a group</button></td></tr>))}</tbody>
              </table>
            </div>
          ) : null}
          {cands ? (
            <div className="section-gap" data-testid="recurring-suggestions">
              <h3 className="card__title" style={{ fontSize: 14 }}>Recurring work found</h3>
              <p className="muted">{candNote} Suggestions commit nothing.</p>
              {cands.filter((c) => !dismissed.has(c.id)).length === 0 ? <p className="muted">No repeated pattern found. You can still start from scratch.</p> : null}
              <ul style={{ listStyle: 'none', padding: 0 }}>
                {cands.filter((c) => !dismissed.has(c.id)).map((c) => (
                  <li key={c.id} className="work-item">
                    <div>
                      <label className="row" style={{ gap: 6 }}><input type="checkbox" checked={merge.has(c.id)} onChange={(e) => setMerge((s) => { const n = new Set(s); if (e.target.checked) n.add(c.id); else n.delete(c.id); return n; })} /> <strong>{c.label}</strong></label>
                      <div className="muted">{c.reason}</div>
                      <div className="muted">Examples: {c.occurrences.slice(-3).map((o) => o.key).join(', ')}</div>
                    </div>
                    <div className="row">
                      <button type="button" className="btn btn--primary btn--sm" onClick={() => setDraft((d) => ({ ...d, title: d.title || c.label.replace(/\b\w/g, (m) => m.toUpperCase()) }))}>Use as report name</button>
                      <button type="button" className="btn btn--sm" onClick={() => setDismissed((s) => new Set(s).add(c.id))}>Dismiss</button>
                    </div>
                  </li>
                ))}
              </ul>
              {merge.size > 1 ? <button type="button" className="btn btn--sm" onClick={() => { const list = cands.filter((c) => merge.has(c.id)); setCands((cs) => [...(cs ?? []).filter((c) => !merge.has(c.id)), { ...list[0]!, label: list.map((c) => c.label).join(' / '), occurrences: list.flatMap((c) => c.occurrences), assigneeIds: [...new Set(list.flatMap((c) => c.assigneeIds))] }]); setMerge(new Set()); }}>Merge {merge.size} selected</button> : null}
            </div>
          ) : null}
          <hr className="divider" />
          <h3 className="card__title" style={{ fontSize: 14 }}>Groups and who owns each</h3>
          {draft.groups.length === 0 ? <p className="muted">Add one group per supplier (for example a region or team). Make them from the field values above or add one manually.</p> : null}
          {draft.groups.map((g, i) => (
            <fieldset key={g.key} className="card" style={{ margin: '8px 0' }}>
              <legend>{g.label || `Group ${i + 1}`}</legend>
              <div className="grid-2">
                <div className="field"><label htmlFor={`g-l-${i}`}>Group name</label><input id={`g-l-${i}`} className="input" value={g.label} onChange={(e) => setDraft((d) => ({ ...d, groups: d.groups.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)) }))} /></div>
                <div className="field"><label htmlFor={`g-v-${i}`}>Matches field values (comma separated)</label><input id={`g-v-${i}`} className="input" value={g.fieldValues} onChange={(e) => setDraft((d) => ({ ...d, groups: d.groups.map((x, j) => (j === i ? { ...x, fieldValues: e.target.value } : x)) }))} /></div>
                <PersonPicker id={`g-o-${i}`} label="Producer who owns this group" value={g.owner} onChange={(p) => setDraft((d) => ({ ...d, groups: d.groups.map((x, j) => (j === i ? { ...x, owner: p } : x)) }))} />
                <PersonPicker id={`g-b-${i}`} label="Authorized backup" value={g.backup} onChange={(p) => setDraft((d) => ({ ...d, groups: d.groups.map((x, j) => (j === i ? { ...x, backup: p } : x)) }))} optional />
              </div>
              <button type="button" className="btn btn--subtle btn--sm" onClick={() => setDraft((d) => ({ ...d, groups: d.groups.filter((_, j) => j !== i) }))}>Remove group</button>
            </fieldset>
          ))}
          <button type="button" className="btn btn--sm" onClick={() => setDraft((d) => ({ ...d, groups: [...d.groups, { key: `g${Date.now()}`, label: '', fieldValues: '', owner: null, backup: null, packMinutes: 60, checkMinutes: 15, dateOrigin: 'UNKNOWN' }] }))}>Add a group</button>
          <div className="grid-2 section-gap">
            <PersonPicker id="s-eval" label="Independent evaluator" value={draft.evaluator} onChange={(p) => set('evaluator', p)} optional />
            <PersonPicker id="s-backup" label="Recovery backup" value={draft.backup} onChange={(p) => set('backup', p)} optional />
          </div>
        </section>
      ) : null}

      {step === 2 ? (
        <section className="card" aria-labelledby="q3">
          <h2 id="q3" className="card__title">What does everyone do today?</h2>
          <p className="muted">Today’s work is the packs and outputs below. The history review, snapshot and targeted checks are candidates, so they are priced separately and never counted in today’s cost.</p>
          <div className="table-wrap section-gap">
            <table style={{ width: '100%' }}>
              <caption className="sr-only">Minutes per group</caption>
              <thead><tr><th scope="col">Group</th><th scope="col">Pack today (min)</th><th scope="col">Targeted check (min)</th></tr></thead>
              <tbody>{draft.groups.map((g, i) => (
                <tr key={g.key}>
                  <th scope="row">{g.label || `Group ${i + 1}`}</th>
                  <td><input aria-label={`${g.label} pack minutes`} type="number" min={0} className="input num" value={g.packMinutes} onChange={(e) => setDraft((d) => ({ ...d, groups: d.groups.map((x, j) => (j === i ? { ...x, packMinutes: Math.max(0, Number(e.target.value) || 0) } : x)) }))} /></td>
                  <td><input aria-label={`${g.label} check minutes`} type="number" min={0} className="input num" value={g.checkMinutes ?? ''} placeholder="none" onChange={(e) => setDraft((d) => ({ ...d, groups: d.groups.map((x, j) => (j === i ? { ...x, checkMinutes: e.target.value === '' ? null : Math.max(0, Number(e.target.value) || 0) } : x)) }))} /></td>
                </tr>))}</tbody>
            </table>
          </div>
          <div className="grid-3 section-gap">
            <div className="field"><label htmlFor="a-h">Shared history review (min, 0 = not an option)</label><input id="a-h" type="number" min={0} className="input num" value={draft.historyMinutes} onChange={(e) => set('historyMinutes', Math.max(0, Number(e.target.value) || 0))} /></div>
            <div className="field"><label htmlFor="a-s">Shared snapshot (min, 0 = not an option)</label><input id="a-s" type="number" min={0} className="input num" value={draft.snapshotMinutes} onChange={(e) => set('snapshotMinutes', Math.max(0, Number(e.target.value) || 0))} /></div>
            <div className="field"><label htmlFor="a-z">Time zone</label><input id="a-z" className="input" value={draft.zone} onChange={(e) => set('zone', e.target.value)} /></div>
            <div className="field"><label htmlFor="a-d">Day of the week</label>
              <select id="a-d" className="select" value={draft.dayOfWeek} onChange={(e) => set('dayOfWeek', Number(e.target.value))}>
                {['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'].map((n, i) => <option key={n} value={i + 1}>{n}</option>)}
              </select></div>
            <div className="field"><label htmlFor="a-c">Cutoff</label><input id="a-c" className="input" value={draft.cutoff} onChange={(e) => set('cutoff', e.target.value)} /></div>
            <div className="field"><label htmlFor="a-dl">Delivery</label><input id="a-dl" className="input" value={draft.delivery} onChange={(e) => set('delivery', e.target.value)} /></div>
          </div>
        </section>
      ) : null}

      {step === 3 ? (
        <section className="card" aria-labelledby="q4">
          <h2 id="q4" className="card__title">What would disappear?</h2>
          <p className="muted">For each group: is the promised date recorded in Jira independently of the report, or only while the pack is prepared? Only the group’s own producer can confirm this. Your answer for someone else’s group is a proposal and stays a question for them.</p>
          {draft.groups.map((g, i) => {
            const mine = g.owner?.accountId === 'self';
            return (
              <fieldset key={g.key} className="card" style={{ margin: '8px 0' }}>
                <legend>{g.label || `Group ${i + 1}`} · owner {g.owner?.displayName ?? '—'}</legend>
                <div className="btn-group" role="radiogroup" aria-label={`Where the date is recorded for ${g.label}`}>
                  {([['INDEPENDENT', 'Independent'], ['REQUIRES_STEP', 'Only during this task'], ['UNKNOWN', 'Unsure']] as const).map(([val, label]) => (
                    <button key={val} type="button" role="radio" aria-checked={g.dateOrigin === val} className={`btn btn--sm ${g.dateOrigin === val ? 'btn--active' : ''}`} onClick={() => setDraft((d) => ({ ...d, groups: d.groups.map((x, j) => (j === i ? { ...x, dateOrigin: val } : x)) }))}>{label}</button>
                  ))}
                </div>
                <p className="muted">{mine ? 'You own this group, so your answer counts.' : g.dateOrigin === 'UNKNOWN' ? `${g.owner?.displayName ?? 'The owner'} will be asked.` : `This is a proposal. ${g.owner?.displayName ?? 'The owner'} must confirm it before it can justify skipping anything.`}</p>
              </fieldset>
            );
          })}
        </section>
      ) : null}

      {preview ? (
        <section className="card" aria-labelledby="prev-h" data-testid="setup-preview">
          <h2 id="prev-h" className="card__title">What you have described so far</h2>
          <p>Today’s work costs <strong className="num">{formatMinutes(preview.original)}</strong> per occurrence. {preview.ordinary !== null ? <>The smallest supported alternative on current answers is <strong className="num">{formatMinutes(preview.ordinary)}</strong>.</> : 'No supported alternative exists yet.'}{' '}
            {preview.unknown > 0 ? `${preview.unknown} answer(s) are still unconfirmed, so the lower number is a modeled preview, not an approval.` : 'This is a modeled preview, not an approval.'}</p>
        </section>
      ) : null}

      <div className="row row--between">
        <div className="row">
          <button type="button" className="btn" disabled={step === 0 || busy} onClick={() => setStep((s) => s - 1)}>Back</button>
          <button type="button" className="btn" disabled={busy} onClick={() => void saveDraft()}>Save draft</button>
          {saved ? <span className="muted" role="status">{saved}</span> : null}
        </div>
        {step < 3 ? (
          <button type="button" className="btn btn--primary" disabled={busy} onClick={() => { void saveDraft(); setStep((s) => s + 1); }}>Next</button>
        ) : (
          <button type="button" className="btn btn--primary" disabled={busy || !setup} onClick={() => void create()} data-testid="create-review-btn">
            {busy ? 'Creating…' : 'Create review'}
          </button>
        )}
      </div>
      {step === 3 && !setup ? <p className="muted">To create the review: name it, add at least one output with a person who decides from it, and add groups that each have a unique name and an owner.</p> : null}
    </div>
  );
}
