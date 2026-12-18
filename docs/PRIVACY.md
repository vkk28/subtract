# SUBTRACT — Privacy, Security & Data Handling

---

## 1. Access Control & Identity

- **Trusted server context:** Actor (`accountId`), installation (`installContext`), and site (`cloudId`) are derived strictly from Forge's verified invocation context (`src/handlers/runtime.ts`). Client-supplied identity claims, hashes, selections, and `sampleActorId` overrides are ignored in `LIVE` mode.
- **Sample isolation:** The sample workspace uses synthetic `sample:*` identifiers, a virtual clock, and a per-tester isolated store. Sample identifiers are rejected server-side (`SAMPLE_ID_FORBIDDEN`) on all `LIVE` commands. Its write port cannot reach Jira.
- **No privilege escalation from app roles:** Having an app role grants zero access to the underlying Jira or Confluence source. Every live operation executes Jira, Confluence, and Teamwork Graph calls via `@forge/api` `asUser()` and rechecks project/anchor visibility on open, capture, run inspection, and Rovo/MCP invocation.
- **Multi-tenant isolation:** Every Forge SQL table is keyed by `installation_id` as its leading primary-key column, and every query binds `installation_id` as a parameter.
- **Assignment-scoped projections:** `src/application/projections.ts` strips private source references, other regions' targeted replies, and restricted Confluence/Graph titles before returning JSON to the client so a producer never receives another region's private data in hidden DOM or client state.
- **Common disclosure level:** When creating Jira tasks across scopes, SUBTRACT computes the strictest disclosure level and uses a neutral title with an authenticated deep link whenever the project audience is broader than the source scope. Sensitive text and customer IDs are never placed in URLs.

---

## 2. Data Flow & Minimization

- **No external egress:** `manifest.yml` declares no `permissions.external` entries. No data leaves Atlassian's Forge platform and no external model APIs are called.
- **What is stored (Forge SQL, installation-scoped):**
  - Routine configuration, field mappings, participant role assignments, source-origin statements, and versioned snapshots of routine changes.
  - Normalized, mapped-field changelog events (IDs, normalized values, timestamps, sequence numbers) — not raw Jira issue payloads or arbitrary unmapped fields.
  - Permitted customer/case references selected in targeted check responses — **never** raw private account logs or free-form customer notes.
  - Confluence page ID, version number, selected phrase, short surrounding context, and SHA-256 fingerprint — **never** full Confluence page bodies.
  - Frozen runs, plan hashes, prediction digests, separately stored evaluator reference IDs, action records, correlation markers, effort entries, and redacted audit events.
- **What is never stored:** Bearer/OAuth tokens, raw account logs, full Confluence page bodies, unrestricted prompts, or employee performance rankings.
- **No employee scoring:** SUBTRACT never ranks, scores, or grades individual people.
- **No automatic customer contact:** The final business action is an assigned, acknowledged follow-up task. Actual customer contact always requires separate human confirmation.

---

## 3. Rovo & MCP Prompt-Injection Controls

- All Rovo agent actions (`price_request`, `explain_gap`) and the exposed MCP tool (`price_request`) are strictly **read-only** (`actionVerb: GET`).
- Unauthenticated invocations are rejected before accessing protected data.
- Document text quoted from Jira or Confluence is sanitized (`sanitizeEvidenceText`) and treated strictly as evidence, never as tool instructions.
- Private notes and individual worklogs are excluded from tool responses.
- Teamwork Graph payloads are never forwarded to external clients.

---

## 4. Retention, Deletion & Logging

- **Configurable retention:** Each routine defines `retentionDays` (default `90`, configurable `1–3650`).
- **Owner-confirmed purge:** Coordinators can permanently remove a routine and all derived records (versions, snapshot parts, runs, references, cycle records, action records, effort entries, audit events, and job checkpoints) via `purgeReview`, requiring exact confirmation of the routine title.
- **Sample reset:** Any tester can reset and erase their own isolated sample namespace at any time via **Reset sample**.
- **Redacted logs:** Error responses and operational logs emit only error code, safe message, status, correlation ID, mode, and truncated tenant prefix — never raw exceptions, stack traces, inaccessible titles, or customer identifiers.
