import { useEffect, useState } from 'react';
import type { JiraFieldSummary, JiraProjectSummary } from '../../../../src/application/ports.js';
import type { SchemaStatus } from '../../../../src/db/migrations/runner.js';
import { callCommand, makeCmdId } from '../bridge.js';

interface LiveSetupViewProps {
  isForge: boolean;
  onOpenSample: () => void;
  onOpenLiveReview: (reviewId: string) => void;
}

export function LiveSetupView({ isForge, onOpenSample, onOpenLiveReview }: LiveSetupViewProps) {
  const [schema, setSchema] = useState<SchemaStatus | null>(null);
  const [routines, setRoutines] = useState<Array<{ reviewId: string; title: string; state: string; updatedAt: string }>>([]);
  const [projects, setProjects] = useState<JiraProjectSummary[]>([]);
  const [fields, setFields] = useState<JiraFieldSummary[]>([]);
  const [selectedProject, setSelectedProject] = useState('');
  const [title, setTitle] = useState('Weekly Campaign Review');
  const [dateFieldId, setDateFieldId] = useState('duedate');
  const [scopeFieldId, setScopeFieldId] = useState('components');
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const loadLive = async () => {
    if (!isForge) return;
    setLoading(true);
    setStatusMsg(null);
    const st = await callCommand<SchemaStatus>('getSchemaStatus');
    if (st.ok) {
      setSchema(st.data);
      if (!st.data.ready) {
        setLoading(false);
        return;
      }
    }
    const list = await callCommand<{ routines: typeof routines }>('listRoutines', { mode: 'LIVE' });
    if (list.ok) setRoutines(list.data.routines);
    const projs = await callCommand<{ projects: JiraProjectSummary[] }>('listJiraProjects');
    if (projs.ok) {
      setProjects(projs.data.projects);
      if (projs.data.projects[0] && !selectedProject) setSelectedProject(projs.data.projects[0].key);
    }
    const flds = await callCommand<{ fields: JiraFieldSummary[] }>('listJiraFields');
    if (flds.ok) setFields(flds.data.fields);
    setLoading(false);
  };

  useEffect(() => {
    void loadLive();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isForge]);

  if (!isForge) {
    return (
      <section className="card" data-testid="live-unavailable-card">
        <h1 className="card__title">Review my Jira work</h1>
        <p className="card__subtitle">
          You are running the standalone local preview. Live Jira reads, Forge SQL persistence, Confluence context menus, Teamwork Graph discovery, Rovo, and Automation require installing SUBTRACT on an authorized Atlassian Forge development site.
        </p>
        <div className="callout callout--info section-gap">
          <strong>Safety guarantee:</strong> The local sample workspace cannot reach Jira and never silently substitutes fixture data for failed live calls. Follow <code>docs/INSTALL.md</code> to register and deploy SUBTRACT into an approved sandbox site.
        </div>
        <div className="row section-gap">
          <button type="button" className="btn btn--primary" onClick={onOpenSample}>
            Continue in sample workspace
          </button>
        </div>
      </section>
    );
  }

  if (schema && !schema.ready) {
    return (
      <section className="card" data-testid="schema-pending-card">
        <h1 className="card__title">Preparing workspace</h1>
        <p className="card__subtitle">
          Forge SQL is applying ordered schema migrations ({schema.appliedMigrations.length} applied, {schema.pendingMigrations.length} pending).
          {schema.error ? ` ${schema.error}` : ''}
        </p>
        <div className="row section-gap">
          <button
            type="button"
            className="btn btn--primary"
            disabled={loading}
            onClick={async () => {
              setLoading(true);
              await callCommand('retryMigrations');
              await loadLive();
            }}
          >
            {loading ? 'Checking…' : 'Retry provisioning check'}
          </button>
          <button type="button" className="btn" onClick={onOpenSample}>
            Explore sample while waiting
          </button>
        </div>
      </section>
    );
  }

  const handleCreate = async () => {
    if (!selectedProject) return;
    setLoading(true);
    setStatusMsg(null);
    const id = `live-${selectedProject.toLowerCase()}-${Date.now().toString(36)}`;
    const dateField = fields.find((f) => f.id === dateFieldId);
    const res = await callCommand<{ reviewId: string }>('createRoutine', {
      commandId: makeCmdId('create'),
      mode: 'LIVE',
      config: {
        schemaVersion: 1,
        id,
        version: 1,
        title,
        domain: 'CUSTOM',
        coordinatorId: 'self',
        sourceProjectKeys: [selectedProject],
        targetProjectKey: selectedProject,
        anchor: { kind: 'JIRA_PROJECT', id: selectedProject, key: selectedProject, title: selectedProject },
        fieldMap: {
          statusFieldId: 'status',
          blockedStatusIds: ['Blocked'],
          trackedDateFieldId: dateFieldId,
          trackedDateFieldName: dateField?.name ?? dateFieldId,
          scopeFieldId,
          confirmed: true,
        },
        zone: 'UTC',
        cutoff: '13:00',
        delivery: '17:00',
        closeRule: 'LAST_OCCURRENCE_OF_MONTH',
        participants: [{ actorId: 'self', displayName: 'Coordinator', roles: ['COORDINATOR'], scopes: ['default'] }],
        // The creator owns the single default scope (bound server-side from "self") so scoped replies are possible.
        scopes: [{ id: 'default', label: `${selectedProject} Scope`, ownerId: 'self' }],
        steps: [
          { id: 'st-full-default', label: `${selectedProject} full update`, owner: 'self', role: 'PRODUCER', scope: 'default', minutes: 60, elapsedMinutes: 60, isCurrent: true, kind: 'PREP' },
          { id: 'st-check-default', label: `${selectedProject} focused check`, owner: 'self', role: 'PRODUCER', scope: 'default', minutes: 15, elapsedMinutes: 15, isCurrent: false, kind: 'CHECK' },
          { id: 'st-history', label: 'Shared history review', owner: 'self', role: 'COORDINATOR', minutes: 45, elapsedMinutes: 45, isCurrent: false, kind: 'DELIVERY' },
          { id: 'st-snapshot', label: 'Shared snapshot', owner: 'self', role: 'COORDINATOR', minutes: 10, elapsedMinutes: 10, isCurrent: false, kind: 'DELIVERY' },
        ],
        choiceGroups: [
          {
            id: 'delivery',
            label: 'Delivery method',
            kind: 'DELIVERY',
            options: [
              { id: 'history', label: 'History review', mode: 'delivery', stepIds: ['st-history'], isBaseline: true, deliveryMethod: 'history' },
              { id: 'snapshot', label: 'Shared snapshot', mode: 'delivery', stepIds: ['st-snapshot'], isBaseline: false, deliveryMethod: 'snapshot' },
            ],
          },
          {
            id: 'scope:default',
            label: `${selectedProject} input`,
            kind: 'SCOPE_INPUT',
            scope: 'default',
            options: [
              { id: 'skip', label: 'Skip', mode: 'skip', stepIds: [] },
              { id: 'check', label: 'Check', mode: 'check', stepIds: ['st-check-default'] },
              { id: 'full', label: 'Full', mode: 'full', stepIds: ['st-full-default'], isBaseline: true },
            ],
          },
        ],
        sourceRules: [
          { id: 'rule-status-default', field: 'status', scope: 'default', origin: 'INDEPENDENT', owner: 'self', confirmed: true },
          { id: `rule-${dateFieldId}-default`, field: dateFieldId, scope: 'default', origin: 'UNKNOWN', requiredStepIds: ['st-full-default'], owner: 'self', confirmed: false },
        ],
        routes: [
          { id: 'r-blk', label: 'Current status', outputFactKey: 'blocked:default', requiredSourceRuleIds: ['rule-status-default'], scope: 'default', evidenceClass: 'CURRENT_STATE', confirmed: true },
          { id: 'r-mv-h', label: 'Jira history', outputFactKey: 'moved:default', requiredStepIds: ['st-history'], requiredSourceRuleIds: [`rule-${dateFieldId}-default`], scope: 'default', evidenceClass: 'HISTORY_EVENT', conveysField: dateFieldId, confirmed: true },
          { id: 'r-mv-c', label: 'Focused check', outputFactKey: 'moved:default', requiredStepIds: ['st-snapshot', 'st-check-default'], scope: 'default', evidenceClass: 'TARGETED_REPLY', requiresReplyForScope: true, confirmed: true },
          { id: 'r-mv-f', label: 'Full update', outputFactKey: 'moved:default', requiredStepIds: ['st-snapshot', 'st-full-default'], scope: 'default', evidenceClass: 'FULL_PACK', requiresReplyForScope: true, confirmed: true },
        ],
        requirements: [
          { id: 'req-blk', label: 'Blocked items', recipientRole: 'RECIPIENT', audience: 'ops', use: 'Track blocked items', scope: 'default', predicate: 'blocked', requiredFactKey: 'blocked:default', cadence: 'WEEKLY', obligationId: 'blocked' },
          { id: 'req-mv', label: 'Date changes', recipientRole: 'RECIPIENT', audience: 'ops', use: 'Track promised date shifts', scope: 'default', predicate: 'moved', requiredFactKey: 'moved:default', cadence: 'WEEKLY', obligationId: 'moved' },
        ],
        obligations: [
          { id: 'blocked', label: 'Blocked items', kind: 'CURRENT_STATE_EQUALS', field: 'status', targetValue: 'Blocked', predicate: 'blocked', factKeyPrefix: 'blocked' },
          { id: 'moved', label: 'Date changes', kind: 'CHANGED_IN_WINDOW', field: dateFieldId, valueType: 'DATE', predicate: 'moved', acceptsTargetedReply: true, requiresHistoryRoute: true, factKeyPrefix: 'moved' },
        ],
      },
    });
    if (res.ok) onOpenLiveReview(res.data.reviewId);
    else setStatusMsg(`${res.error.code}: ${res.error.message}`);
    setLoading(false);
  };

  return (
    <div className="stack" style={{ gap: 16 }}>
      <section className="card">
        <div className="card__header">
          <div>
            <h1 className="card__title">Live Jira routines</h1>
            <p className="card__subtitle">
              All Jira reads execute as the signed-in user via <code>POST /rest/api/3/search/jql</code> and <code>POST /rest/api/3/changelog/bulkfetch</code>.
            </p>
          </div>
          <button type="button" className="btn" onClick={onOpenSample}>Open sample</button>
        </div>
        {routines.length === 0 ? (
          <p className="muted">No live routines created on this site yet. Start with one recurring task below.</p>
        ) : (
          <div className="stack">
            {routines.map((r) => (
              <div key={r.reviewId} className="toggle-row">
                <div>
                  <strong>{r.title}</strong>
                  <div className="muted">{r.state}</div>
                </div>
                <button type="button" className="btn btn--sm btn--primary" onClick={() => onOpenLiveReview(r.reviewId)}>
                  Open review
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="card">
        <h2 className="card__title">Create a live routine from a Jira project</h2>
        <div className="grid-2 section-gap">
          <div className="field">
            <label htmlFor="live-title">Routine title</label>
            <input id="live-title" className="input" value={title} onChange={(e) => setTitle(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="live-proj">Authorized Jira project</label>
            <select id="live-proj" className="select" value={selectedProject} onChange={(e) => setSelectedProject(e.target.value)}>
              {projects.map((p) => (
                <option key={p.id} value={p.key}>{p.name} ({p.key})</option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="live-date-field">Tracked date field (no silent fallback)</label>
            <select id="live-date-field" className="select" value={dateFieldId} onChange={(e) => setDateFieldId(e.target.value)}>
              {fields.filter((f) => f.schemaType === 'date' || f.id === 'duedate').map((f) => (
                <option key={f.id} value={f.id}>{f.name} ({f.id})</option>
              ))}
              {fields.length === 0 ? <option value="duedate">Due date (duedate)</option> : null}
            </select>
          </div>
          <div className="field">
            <label htmlFor="live-scope-field">Scope / region field</label>
            <input id="live-scope-field" className="input" value={scopeFieldId} onChange={(e) => setScopeFieldId(e.target.value)} />
          </div>
        </div>
        {statusMsg ? <div className="callout callout--danger section-gap">{statusMsg}</div> : null}
        <div className="row section-gap">
          <button type="button" className="btn btn--primary" onClick={handleCreate} disabled={!selectedProject || loading}>
            {loading ? 'Creating…' : 'Create & open routine'}
          </button>
        </div>
      </section>
    </div>
  );
}
