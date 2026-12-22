# Subtract — Privacy, Security & Data Handling

**Production distribution.** The private link supports Jira alone. Confluence requires an additional selection. The installer was tested on an isolated site. No installer link, tenant identifier, user identity or live customer record is included in this report.

**Worklog reconciliation.** History capture does not import effort. A coordinator explicitly previews a mapped issue as the current Jira user. Imports retain author, start time, rounded minutes, role, phase and hashed source identifiers. The identifiers are pseudonymous. Reconciliation appends revisions and keeps earlier rows for the review retention period. An inaccessible or removed log becomes unconfirmed on the next successful reconciliation. A failed read cannot establish removal.


> The eight-scope build uses Jira account IDs and display names for setup. Saved drafts may contain this information before a routine exists. Delete abandoned drafts separately. Archive preserves history. Purge leaves a retention tombstone and does not delete Jira work or Confluence pages.

## 1. Access Control & Identity

- **Trusted server context:** Actor (`accountId`), installation (`installContext`), and site (`cloudId`) are derived strictly from Forge's verified invocation context (`src/handlers/runtime.ts`). Client-supplied identity claims, hashes, selections, and `sampleActorId` overrides are ignored in `LIVE` mode.
- **Sample isolation:** The sample workspace uses synthetic `sample:*` identifiers, a virtual clock, and a per-tester isolated store. Sample identifiers are rejected server-side (`SAMPLE_ID_FORBIDDEN`) on all `LIVE` commands. Its write port cannot reach Jira.
- **Source permissions** apply separately from app roles. Interactive capture uses the caller's Jira permissions. A scoped producer receives filtered subjects and personal effort. Independent evaluation omits prediction lists. Recheck visibility after membership changes and stop reductions if the population cannot be verified. Scheduled work has no interactive caller.
- **Isolation** uses installation-scoped storage and per-actor sample namespaces. Review [authorization tests](../tests/integration/authorization.test.ts) and [projection tests](../tests/regression/release.test.ts). Full production permission-revocation testing remains pending.
- **Participant-only routine listing:** In live mode, `listRoutines` returns only routines where the caller is a participant, so routine titles are not visible to other site users. Opening a review, `price_request`, and `explain_gap` return `ACCESS_REQUIRED` for non-participants, and the Automation action fails safe to `FULL`. Verified live on 2026-12-18 with a non-admin second account. Jira's own project permissions still decide who can read the underlying Jira issues.
- **Server-side actor binding:** The live setup form uses a placeholder actor; `createRoutine` replaces it with the authenticated `accountId` from the Forge context. Client-supplied identities are never trusted.
- **Response filtering** takes place in `src/application/review-read.ts` and the command handlers. Role assignment can expose participant names, policy information and derived totals. Limit roles to people who may see that context. A source owner's access can change after capture.
- **Shared projects** may have a wider audience. Inspect the planned Jira title, owner, issue links and project permissions before committing. Avoid sensitive free text in labels, notes and evidence pointers.

## 2. Data Flow & Minimization

- **No external egress:** `manifest.yml` declares no `permissions.external` entries. The app declares no external model endpoint. Users may share permitted results through Jira, Rovo and MCP clients.
- **What is stored (Forge SQL, installation-scoped):**
  - Routine configuration, field mappings, participant role assignments, source-origin statements, and versioned snapshots of routine changes.
  - Normalized, mapped-field changelog events (IDs, normalized values, timestamps, sequence numbers) — not raw Jira issue payloads or arbitrary unmapped fields.
  - Permitted customer/case references selected in targeted check responses — **never** raw private account logs or free-form customer notes.
  - Confluence page ID, version number, selected phrase, short surrounding context, and SHA-256 fingerprint — **never** full Confluence page bodies.
  - Frozen runs, plan hashes, prediction digests, separately stored evaluator reference IDs, action records, correlation markers, effort entries, permission-checked occurrence decision records (`decision_record`), append-only discrepancy/correction logs (`adjudication_record`), and redacted audit events.
- **What is never stored:** Bearer/OAuth tokens, raw account logs, full Confluence page bodies, unrestricted prompts, or employee performance rankings.
- **No employee scoring:** SUBTRACT never ranks, scores, or grades individual people.
- **No automatic customer contact:** The final business action is an assigned, acknowledged follow-up task. Actual customer contact always requires separate human confirmation.

---

## 3. Rovo & MCP Prompt-Injection Controls

- All Rovo agent actions (`price_request`, `explain_gap`) and the same two exposed MCP tools are strictly **read-only** (`actionVerb: GET`).
- Unauthenticated invocations are rejected before accessing protected data.
- Document text quoted from Jira or Confluence is sanitized (`sanitizeEvidenceText`) and treated strictly as evidence, never as tool instructions.
- Private notes and individual worklogs are excluded from tool responses.
- Teamwork Graph payloads are never forwarded to external clients.

---

## 4. Retention, Deletion & Logging

- **Configurable retention:** Each routine defines `retentionDays` (default `90`, configurable `1–3650`).
- **Owner-confirmed purge:** Coordinators can permanently remove a routine and all derived records (versions, snapshot parts, runs, references, cycle records, action records, effort entries, decision records, adjudication records, audit events, and job checkpoints) via `purgeReview`, requiring exact confirmation of the routine title.
- **Sample reset:** Any tester can reset and erase their own isolated sample namespace at any time via **Reset sample**.
- **Diagnostics** can contain timestamps, correlation IDs, operation names, truncated tenant identifiers and sanitized exception context. Restrict access. Do not paste raw logs, private installation links, customer evidence or account identifiers into public issues. Verify deletion separately for drafts, associated routines and external Jira records.
