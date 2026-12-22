import { useState } from 'react';
import type { CustomSandboxRoutine, SourceOrigin } from '@subtract/contracts';
import type { ReviewViewPayload } from '../../../../src/application/service.js';
import { callCommand } from '../bridge.js';

interface GroupDraft {
  id: string;
  label: string;
  ownerName: string;
  packMinutes: number;
  checkMinutes: number | null;
  dateOrigin: SourceOrigin;
}

const PRESETS: Record<string, () => Omit<CustomSandboxRoutine, 'description'>> = {
  threeGroup: () => ({
    title: 'Three-team readiness review',
    zone: 'UTC',
    dayOfWeek: 5,
    cutoff: '13:00',
    delivery: '17:00',
    closeRule: 'LAST_OCCURRENCE_OF_MONTH',
    explicitCloseDates: [],
    periodDates: ['2026-11-06', '2026-11-13', '2026-11-20', '2026-11-27'],
    outputLabel: 'Readiness summary',
    outputMinutes: 30,
    historyMinutes: 20,
    snapshotMinutes: 10,
    includeCloseControl: true,
    decisionKind: 'DATE_AND_STATUS',
    statusFieldLabel: 'Blocked items',
    dateFieldLabel: 'Date changes',
    groups: [
      { id: 'moss', label: 'Moss', ownerName: 'Amira', packMinutes: 60, checkMinutes: 15, dateOrigin: 'INDEPENDENT', statusOrigin: 'INDEPENDENT', privateDateSource: false },
      { id: 'slate', label: 'Slate', ownerName: 'Devon', packMinutes: 60, checkMinutes: 15, dateOrigin: 'REQUIRES_STEP', statusOrigin: 'INDEPENDENT', privateDateSource: false },
      { id: 'coral', label: 'Coral', ownerName: 'Nadia', packMinutes: 60, checkMinutes: 15, dateOrigin: 'INDEPENDENT', statusOrigin: 'INDEPENDENT', privateDateSource: false },
    ],
    subjects: [
      { id: 'M-1', key: 'OPS-1', label: 'Kestrel renewal', scopeId: 'moss', initialStatus: 'Open', initialDate: '2026-11-13' },
      { id: 'S-1', key: 'OPS-2', label: 'Alder renewal', scopeId: 'slate', initialStatus: 'Open', initialDate: '2026-11-13' },
      { id: 'C-1', key: 'OPS-3', label: 'Bramble renewal', scopeId: 'coral', initialStatus: 'Blocked', initialDate: '2026-11-20' },
    ],
    events: [
      { subjectId: 'S-1', field: 'promised', oldValue: '2026-11-13', newValue: '2026-11-20', observableAt: '2026-11-06T12:00:00Z' },
    ],
    replies: [
      { periodDate: '2026-11-06', scopeId: 'slate', kind: 'ITEMS', subjectIds: ['S-1'], evidencePointer: 'Slate account log' },
    ],
    jiraDateDeliverableGroups: [],
  }),
  noReduction: () => ({
    title: 'High-control launch check (no safe reduction)',
    zone: 'UTC',
    dayOfWeek: 5,
    cutoff: '13:00',
    delivery: '17:00',
    closeRule: 'NONE',
    explicitCloseDates: [],
    periodDates: ['2026-11-06', '2026-11-13'],
    outputLabel: 'Launch sign-off brief',
    outputMinutes: 20,
    historyMinutes: 20,
    snapshotMinutes: 20,
    includeCloseControl: false,
    decisionKind: 'DATE_AND_STATUS',
    statusFieldLabel: 'Blocked items',
    dateFieldLabel: 'Date changes',
    groups: [
      { id: 'core', label: 'Core Ops', ownerName: 'Tessa', packMinutes: 15, checkMinutes: 20, dateOrigin: 'REQUIRES_STEP', statusOrigin: 'INDEPENDENT', privateDateSource: false },
      { id: 'legal', label: 'Legal', ownerName: 'Omar', packMinutes: 15, checkMinutes: 20, dateOrigin: 'REQUIRES_STEP', statusOrigin: 'INDEPENDENT', privateDateSource: false },
    ],
    subjects: [
      { id: 'L-1', key: 'LNC-1', label: 'Region rollout', scopeId: 'core', initialStatus: 'Open', initialDate: '2026-11-10' },
    ],
    events: [],
    replies: [],
    jiraDateDeliverableGroups: ['core', 'legal'],
  }),
  tooLittleEvidence: () => ({
    title: 'Unfamiliar routine (unconfirmed origins)',
    zone: 'UTC',
    dayOfWeek: 5,
    cutoff: '13:00',
    delivery: '17:00',
    closeRule: 'NONE',
    explicitCloseDates: [],
    periodDates: ['2026-11-06'],
    outputLabel: 'Ops digest',
    outputMinutes: 15,
    historyMinutes: 10,
    snapshotMinutes: 10,
    includeCloseControl: false,
    decisionKind: 'DATE_AND_STATUS',
    statusFieldLabel: 'Blocked items',
    dateFieldLabel: 'Date changes',
    groups: [
      { id: 'alpha', label: 'Alpha', ownerName: 'Priya', packMinutes: 45, checkMinutes: 15, dateOrigin: 'UNKNOWN', statusOrigin: 'INDEPENDENT', privateDateSource: false },
      { id: 'beta', label: 'Beta', ownerName: 'Ken', packMinutes: 45, checkMinutes: 15, dateOrigin: 'UNKNOWN', statusOrigin: 'INDEPENDENT', privateDateSource: false },
    ],
    subjects: [
      { id: 'A-1', key: 'ALP-1', label: 'Alpha case', scopeId: 'alpha', initialStatus: 'Open', initialDate: '2026-11-12' },
    ],
    events: [],
    replies: [],
    jiraDateDeliverableGroups: [],
  }),
};

/**
 * Blank-state custom routine builder inside the isolated sample workspace.
 * Zero Jira writes, zero precomputed answers — runs the real Subtract engine immediately.
 */
export function SandboxBuilder({
  onCreated,
  onCancel,
}: {
  onCreated: (view: ReviewViewPayload) => void;
  onCancel: () => void;
}) {
  const [title, setTitle] = useState('Custom Friday review');
  const [outputLabel, setOutputLabel] = useState('Team follow-up list');
  const [outputMinutes, setOutputMinutes] = useState(20);
  const [historyMinutes, setHistoryMinutes] = useState(10);
  const [snapshotMinutes, setSnapshotMinutes] = useState(10);
  const [includeClose, setIncludeClose] = useState(true);
  const [decisionKind, setDecisionKind] = useState<CustomSandboxRoutine['decisionKind']>('DATE_AND_STATUS');
  const [groups, setGroups] = useState<GroupDraft[]>([
    { id: 'team-a', label: 'Team A', ownerName: 'Alex', packMinutes: 45, checkMinutes: 15, dateOrigin: 'INDEPENDENT' },
    { id: 'team-b', label: 'Team B', ownerName: 'Sam', packMinutes: 45, checkMinutes: 15, dateOrigin: 'REQUIRES_STEP' },
  ]);
  const [eventDate, setEventDate] = useState('2026-11-06T12:00:00Z');
  const [includeReversed, setIncludeReversed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const applyPreset = (key: keyof typeof PRESETS) => {
    const p = PRESETS[key]!();
    setTitle(p.title);
    setOutputLabel(p.outputLabel);
    setOutputMinutes(p.outputMinutes);
    setHistoryMinutes(p.historyMinutes ?? 0);
    setSnapshotMinutes(p.snapshotMinutes ?? 0);
    setIncludeClose(p.includeCloseControl);
    setDecisionKind(p.decisionKind);
    setGroups(p.groups.map((g) => ({ id: g.id, label: g.label, ownerName: g.ownerName, packMinutes: g.packMinutes, checkMinutes: g.checkMinutes, dateOrigin: g.dateOrigin })));
  };

  const slug = (label: string, idx: number) =>
    label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32) || `group-${idx + 1}`;

  const submit = async () => {
    setErr(null);
    setBusy(true);
    try {
      const normalized = groups.map((g, i) => ({
        id: slug(g.label, i),
        label: g.label.trim() || `Group ${i + 1}`,
        ownerName: g.ownerName.trim() || `Owner ${i + 1}`,
        packMinutes: Math.max(0, g.packMinutes),
        checkMinutes: g.checkMinutes,
        dateOrigin: g.dateOrigin,
        statusOrigin: 'INDEPENDENT' as const,
        privateDateSource: g.dateOrigin === 'REQUIRES_STEP',
      }));
      const uniqueIds = new Set(normalized.map((g) => g.id));
      if (uniqueIds.size !== normalized.length) {
        setErr('Each group needs a distinct name.');
        setBusy(false);
        return;
      }
      const subjects = normalized.map((g, i) => ({
        id: `SB-${i + 1}`,
        key: `SB-${i + 1}`,
        label: `${g.label} key item`,
        scopeId: g.id,
        initialStatus: i === 0 ? 'Blocked' : 'Open',
        initialDate: '2026-11-13',
      }));
      const depGroup = normalized.find((g) => g.dateOrigin === 'REQUIRES_STEP') ?? normalized[0]!;
      const depSubj = subjects.find((s) => s.scopeId === depGroup.id)!;
      const events: CustomSandboxRoutine['events'] = [
        { subjectId: depSubj.id, field: 'promised', oldValue: '2026-11-13', newValue: '2026-11-20', observableAt: eventDate },
      ];
      if (includeReversed) {
        events.push({ subjectId: depSubj.id, field: 'promised', oldValue: '2026-11-20', newValue: '2026-11-13', observableAt: '2026-11-06T12:30:00Z' });
      }
      const payload: CustomSandboxRoutine = {
        title: title.trim() || 'Custom review',
        description: 'Built from blank state in the isolated local sandbox.',
        zone: 'UTC',
        dayOfWeek: 5,
        cutoff: '13:00',
        delivery: '17:00',
        closeRule: includeClose ? 'LAST_OCCURRENCE_OF_MONTH' : 'NONE',
        explicitCloseDates: [],
        periodDates: ['2026-11-06', '2026-11-13', '2026-11-20', '2026-11-27'],
        outputLabel: outputLabel.trim() || 'Summary',
        outputMinutes: Math.max(0, outputMinutes),
        historyMinutes: historyMinutes > 0 ? historyMinutes : null,
        snapshotMinutes: snapshotMinutes > 0 ? snapshotMinutes : null,
        includeCloseControl: includeClose,
        decisionKind,
        statusFieldLabel: 'Blocked items',
        dateFieldLabel: decisionKind === 'UNCONFIRMED_FACT' ? 'Unconfirmed receipts' : 'Date changes',
        groups: normalized,
        subjects,
        events,
        replies: [
          { periodDate: '2026-11-06', scopeId: depGroup.id, kind: 'ITEMS', subjectIds: [depSubj.id], evidencePointer: 'Owner check' },
        ],
        jiraDateDeliverableGroups: [],
      };
      const res = await callCommand<ReviewViewPayload>('createSandboxRoutine', payload, { forceLocalSample: true });
      if (res.ok) onCreated(res.data);
      else setErr(res.error.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="card stack" style={{ gap: 14 }} data-testid="sandbox-builder">
      <div className="row row--between">
        <div>
          <h1 className="card__title">Build an unfamiliar routine (isolated sandbox)</h1>
          <p className="card__subtitle">Runs the real Subtract setup builder, optimizer, replay, and pricing engine locally. Zero Jira writes.</p>
        </div>
        <button type="button" className="btn btn--sm" onClick={onCancel}>Cancel</button>
      </div>

      <div className="row" role="group" aria-label="Load a starting pattern">
        <button type="button" className="btn btn--sm" onClick={() => applyPreset('threeGroup')}>Preset: 3 groups (210 → 35 min)</button>
        <button type="button" className="btn btn--sm" onClick={() => applyPreset('noReduction')}>Preset: Keep manual (no reduction)</button>
        <button type="button" className="btn btn--sm" onClick={() => applyPreset('tooLittleEvidence')}>Preset: Too little evidence</button>
      </div>

      <div className="grid-2">
        <div className="field">
          <label htmlFor="sb-title">Routine name</label>
          <input id="sb-title" className="input" value={title} onChange={(e) => setTitle(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="sb-kind">Decision type</label>
          <select id="sb-kind" className="select" value={decisionKind} onChange={(e) => setDecisionKind(e.target.value as CustomSandboxRoutine['decisionKind'])}>
            <option value="DATE_AND_STATUS">Date changes + blocked status</option>
            <option value="STATUS_ONLY">Non-date status decision only</option>
            <option value="UNCONFIRMED_FACT">Unconfirmed receipt / compliance fact</option>
          </select>
        </div>
        <div className="field">
          <label htmlFor="sb-out">Current output name</label>
          <input id="sb-out" className="input" value={outputLabel} onChange={(e) => setOutputLabel(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="sb-out-min">Output compile minutes</label>
          <input id="sb-out-min" type="number" min={0} className="input num" value={outputMinutes} onChange={(e) => setOutputMinutes(Math.max(0, Number(e.target.value) || 0))} />
        </div>
        <div className="field">
          <label htmlFor="sb-hist">History review minutes (0 = none)</label>
          <input id="sb-hist" type="number" min={0} className="input num" value={historyMinutes} onChange={(e) => setHistoryMinutes(Math.max(0, Number(e.target.value) || 0))} />
        </div>
        <div className="field">
          <label htmlFor="sb-snap">Shared snapshot minutes (0 = none)</label>
          <input id="sb-snap" type="number" min={0} className="input num" value={snapshotMinutes} onChange={(e) => setSnapshotMinutes(Math.max(0, Number(e.target.value) || 0))} />
        </div>
      </div>

      <div className="row" style={{ gap: 16 }}>
        <label className="row" style={{ gap: 6 }}>
          <input type="checkbox" checked={includeClose} onChange={(e) => setIncludeClose(e.target.checked)} />
          Require full detail at month-end close
        </label>
        <label className="row" style={{ gap: 6 }}>
          <input type="checkbox" checked={includeReversed} onChange={(e) => setIncludeReversed(e.target.checked)} />
          Include a reversed change before cutoff
        </label>
      </div>

      <div className="field">
        <label htmlFor="sb-ev-time">When sample evidence arrives (UTC ISO, cutoff is 13:00Z)</label>
        <input id="sb-ev-time" className="input mono" value={eventDate} onChange={(e) => setEventDate(e.target.value)} />
      </div>

      <div className="stack" style={{ gap: 8 }}>
        <div className="row row--between">
          <strong>Groups ({groups.length})</strong>
          <button
            type="button"
            className="btn btn--sm"
            disabled={groups.length >= 8}
            onClick={() => setGroups((gs) => [...gs, { id: `g-${gs.length + 1}`, label: `Team ${gs.length + 1}`, ownerName: `Owner ${gs.length + 1}`, packMinutes: 45, checkMinutes: 15, dateOrigin: 'UNKNOWN' }])}
          >
            Add group
          </button>
        </div>
        {groups.map((g, i) => (
          <div key={g.id + i} className="grid-4" style={{ alignItems: 'end', borderTop: '1px solid var(--sub-border)', paddingTop: 8 }}>
            <div className="field"><label htmlFor={`sb-gl-${i}`}>Group {i + 1}</label><input id={`sb-gl-${i}`} className="input" value={g.label} onChange={(e) => setGroups((gs) => gs.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))} /></div>
            <div className="field"><label htmlFor={`sb-go-${i}`}>Owner</label><input id={`sb-go-${i}`} className="input" value={g.ownerName} onChange={(e) => setGroups((gs) => gs.map((x, j) => (j === i ? { ...x, ownerName: e.target.value } : x)))} /></div>
            <div className="field"><label htmlFor={`sb-gp-${i}`}>Pack / Check min</label>
              <div className="row" style={{ gap: 4, flexWrap: 'nowrap' }}>
                <input id={`sb-gp-${i}`} aria-label={`${g.label} pack minutes`} type="number" min={0} className="input num" value={g.packMinutes} onChange={(e) => setGroups((gs) => gs.map((x, j) => (j === i ? { ...x, packMinutes: Math.max(0, Number(e.target.value) || 0) } : x)))} />
                <input aria-label={`${g.label} check minutes`} type="number" min={0} className="input num" placeholder="none" value={g.checkMinutes ?? ''} onChange={(e) => setGroups((gs) => gs.map((x, j) => (j === i ? { ...x, checkMinutes: e.target.value === '' ? null : Math.max(0, Number(e.target.value) || 0) } : x)))} />
              </div>
            </div>
            <div className="field"><label htmlFor={`sb-gor-${i}`}>Where fact is recorded</label>
              <select id={`sb-gor-${i}`} className="select" value={g.dateOrigin} onChange={(e) => setGroups((gs) => gs.map((x, j) => (j === i ? { ...x, dateOrigin: e.target.value as SourceOrigin } : x)))}>
                <option value="INDEPENDENT">Independently</option>
                <option value="REQUIRES_STEP">Only during prep</option>
                <option value="UNKNOWN">Unknown</option>
              </select>
            </div>
          </div>
        ))}
      </div>

      {err ? <div className="callout callout--danger" role="alert">{err}</div> : null}
      <div className="row">
        <button type="button" className="btn btn--indigo" disabled={busy} onClick={() => void submit()} data-testid="sandbox-create-btn">
          {busy ? 'Computing…' : 'Analyze this routine'}
        </button>
      </div>
    </section>
  );
}
