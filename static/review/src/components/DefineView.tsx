import { useState } from 'react';
import type { ReviewViewPayload } from '../../../../src/application/service.js';
import { actorShortName } from '../utils/format.js';

interface DefineViewProps {
  view: ReviewViewPayload;
  onSaveVersion: (patch: Record<string, unknown>, reason: string) => Promise<void>;
  onConfirmUse: (input: { discoveryLinkId?: string; routeId?: string; requirementId?: string; decision: string }) => Promise<void>;
  onNext: () => void;
  busy: boolean;
}

export function DefineView({ view, onSaveVersion, onConfirmUse, onNext, busy }: DefineViewProps) {
  const { config } = view;
  const [title, setTitle] = useState(config.title);
  const [cutoff, setCutoff] = useState(config.cutoff);
  const [delivery, setDelivery] = useState(config.delivery);
  const [bufferMin, setBufferMin] = useState(String(config.recoveryPolicy.bufferMinutes));
  const depScope = config.sourceRules.find((r) => r.origin === 'REQUIRES_STEP')?.scope ?? config.scopes[0]?.id;
  const editableSubject = config.subjects.find((s) => s.scope === depScope) ?? config.subjects[0];
  const editableScope = config.scopes.find((s) => s.id === depScope) ?? config.scopes[0];
  const [renameSubject, setRenameSubject] = useState(editableSubject?.label ?? '');
  const [renameScope, setRenameScope] = useState(editableScope?.label ?? '');

  const isCoordinator = view.actorRoles.includes('COORDINATOR');

  const handleSave = async () => {
    const patch: Record<string, unknown> = {
      title: title.trim() || config.title,
      cutoff,
      delivery,
      recoveryBufferMinutes: Math.max(0, Number(bufferMin) || 0),
    };
    if (editableSubject && renameSubject && editableSubject.label !== renameSubject) {
      patch.renameSubjects = { [editableSubject.id]: { key: editableSubject.key, label: renameSubject.trim() } };
    }
    if (editableScope && renameScope && editableScope.label !== renameScope) {
      patch.renameScopes = { [editableScope.id]: renameScope.trim() };
    }
    await onSaveVersion(patch, 'Updated routine scope/schedule from Define view');
  };

  return (
    <div className="stack" style={{ gap: 16 }}>
      <section className="card">
        <div className="card__header">
          <div>
            <h1 className="card__title">Define the recurring request</h1>
            <p className="card__subtitle">
              Start with one recurring task. Every suggested dependency is editable and attributed to its source.
            </p>
          </div>
          <button type="button" className="btn btn--primary" onClick={onNext}>
            Next: Inspect shared cost
          </button>
        </div>

        <div className="grid-2">
          <div className="field">
            <label htmlFor="def-title">Routine title</label>
            <input id="def-title" className="input" value={title} onChange={(e) => setTitle(e.target.value)} disabled={!isCoordinator || busy} />
          </div>
          <div className="field">
            <label htmlFor="def-zone">Time zone & close rule</label>
            <input id="def-zone" className="input" value={`${config.zone} • ${config.closeRule}`} disabled readOnly />
          </div>
          <div className="field">
            <label htmlFor="def-cutoff">Cutoff (local time)</label>
            <input id="def-cutoff" className="input" value={cutoff} onChange={(e) => setCutoff(e.target.value)} disabled={!isCoordinator || busy} />
          </div>
          <div className="field">
            <label htmlFor="def-delivery">Delivery deadline (local time)</label>
            <input id="def-delivery" className="input" value={delivery} onChange={(e) => setDelivery(e.target.value)} disabled={!isCoordinator || busy} />
          </div>
          <div className="field">
            <label htmlFor="def-buffer">Recovery buffer (minutes)</label>
            <input id="def-buffer" className="input num" type="number" min={0} max={240} value={bufferMin} onChange={(e) => setBufferMin(e.target.value)} disabled={!isCoordinator || busy} />
          </div>
          <div className="field">
            <label htmlFor="def-fieldmap">Mapped Jira fields</label>
            <input
              id="def-fieldmap"
              className="input"
              value={`Status: ${config.fieldMap.statusFieldId} | Date: ${config.fieldMap.trackedDateFieldName} (${config.fieldMap.trackedDateFieldId}) | Scope: ${config.fieldMap.scopeFieldId}`}
              disabled
              readOnly
            />
          </div>
          {editableSubject && editableScope ? (
            <>
              <div className="field">
                <label htmlFor="def-rename-harbor">Rename tracked item {editableSubject.key} (verify invariance)</label>
                <input id="def-rename-harbor" className="input" value={renameSubject} onChange={(e) => setRenameSubject(e.target.value)} disabled={!isCoordinator || busy} />
              </div>
              <div className="field">
                <label htmlFor="def-rename-west">Rename scope label ({editableScope.id})</label>
                <input id="def-rename-west" className="input" value={renameScope} onChange={(e) => setRenameScope(e.target.value)} disabled={!isCoordinator || busy} />
              </div>
            </>
          ) : null}
        </div>

        <div className="row" style={{ marginTop: 14 }}>
          <button type="button" className="btn btn--primary" onClick={handleSave} disabled={!isCoordinator || busy} data-testid="save-define-btn">
            Save version {config.version + 1}
          </button>
          {!isCoordinator ? <span className="muted">Switch to Coordinator to save configuration changes.</span> : null}
        </div>
      </section>

      <section className="card">
        <h2 className="card__title">Discovered dependencies & connected context</h2>
        <p className="card__subtitle">
          Links found via Teamwork Graph or Confluence are tagged with their source. Only the declared owner can alter a binding requirement.
        </p>
        {!view.capabilities.graphEnabled ? (
          <div className="callout callout--warn section-gap">
            Teamwork Graph is disabled in this session. Enter linked checklists and downstream uses manually. An empty graph never proves absence of obligations.
          </div>
        ) : null}
        {!view.capabilities.confluenceConnected ? (
          <div className="callout callout--warn section-gap">
            Confluence is disconnected. Confluence context-menu pricing is unavailable; manual requirements remain usable.
          </div>
        ) : null}

        {config.discoveryLinks.length === 0 ? (
          <p className="muted section-gap">No external dependency links recorded yet.</p>
        ) : (
          <div className="table-wrap section-gap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Linked record</th>
                  <th>Source</th>
                  <th>Owner</th>
                  <th>Status</th>
                  <th>Owner confirmation</th>
                </tr>
              </thead>
              <tbody>
                {config.discoveryLinks.map((link) => {
                  const isOwner = !link.ownerActorId || link.ownerActorId === view.actorId;
                  return (
                    <tr key={link.id}>
                      <td>
                        <strong>{link.toTitle}</strong>
                        {link.pageVersion ? <div className="muted">Page v{link.pageVersion}</div> : null}
                      </td>
                      <td>
                        <span className="lozenge lozenge--discovery">{link.sourceSystem}</span>
                        {link.queryName ? <div className="mono muted">{link.queryName}</div> : null}
                      </td>
                      <td>{link.ownerDisplayName ?? actorShortName(config.participants, link.ownerActorId)}</td>
                      <td>
                        <span className={`lozenge ${link.status === 'SUGGESTED' ? 'lozenge--warn' : link.status === 'DISMISSED' ? '' : 'lozenge--success'}`}>
                          {link.status}
                        </span>
                      </td>
                      <td>
                        <div className="btn-group">
                          <button
                            type="button"
                            className="btn btn--sm"
                            disabled={!isOwner || busy}
                            onClick={() => onConfirmUse({ discoveryLinkId: link.id, decision: 'BINDING_CLOSE_ONLY' })}
                          >
                            Close only
                          </button>
                          <button
                            type="button"
                            className="btn btn--sm"
                            disabled={!isOwner || busy}
                            onClick={() => onConfirmUse({ discoveryLinkId: link.id, decision: 'BINDING_WEEKLY' })}
                          >
                            Every Friday
                          </button>
                          <button
                            type="button"
                            className="btn btn--sm btn--subtle"
                            disabled={!isOwner || busy}
                            onClick={() => onConfirmUse({ discoveryLinkId: link.id, decision: 'DISMISS' })}
                          >
                            Not required
                          </button>
                        </div>
                        {!isOwner ? <div className="muted">Switch to owner to answer</div> : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {config.confluenceBindings.length > 0 && view.capabilities.confluenceConnected ? (
          <div className="section-gap">
            <h3 className="card__title" style={{ fontSize: 14 }}>Bound Confluence wording</h3>
            {config.confluenceBindings.map((b) => (
              <div key={b.id} className="callout callout--info" style={{ marginTop: 8 }}>
                <strong>{b.pageTitle}</strong> (version {b.pageVersion}): “{b.contextBefore}
                <mark>{b.selectedText}</mark>
                {b.contextAfter}”
                {b.needsReconfirmation ? <span className="lozenge lozenge--warn" style={{ marginLeft: 8 }}>Needs reconfirmation</span> : null}
              </div>
            ))}
          </div>
        ) : null}
      </section>

      <section className="card">
        <h2 className="card__title">Participants & authority</h2>
        <div className="table-wrap section-gap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Person</th>
                <th>Roles</th>
                <th>Scopes</th>
                <th>Disclosure level</th>
              </tr>
            </thead>
            <tbody>
              {config.participants.map((p) => (
                <tr key={p.actorId}>
                  <td><strong>{p.displayName}</strong></td>
                  <td>{p.roles.map((r) => <span key={r} className="lozenge" style={{ marginRight: 4 }}>{r}</span>)}</td>
                  <td>{p.scopes.length > 0 ? p.scopes.join(', ') : '—'}</td>
                  <td><span className="muted">{p.disclosureLevel}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
