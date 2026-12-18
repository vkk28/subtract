# SUBTRACT — Installation & Operations Guide

> **Product question:** *What can we stop asking people to do without losing a decision or customer follow-up?*

SUBTRACT is an installable Atlassian Forge app (Codegeist 2026 — Apps for Business Teams) using multiple-app compatibility (Jira required, Confluence optional), Forge SQL (`mysql`), async events, a 5-minute scheduled trigger, a Rovo agent + read-only actions + MCP server (`price_request`), and an opt-in Automation action.

---

## 1. Prerequisites

- **Node.js 22.x or 24.x LTS** recommended locally (Forge runtime is `nodejs24.x`).
  - *Note:* Local build verification ran on Node `v26.14.0` (Forge CLI 16.1.0 prints a warning on Node 26). Before a production release, verify `npm ci && npm run verify && forge deploy` on Node 24 LTS.
- **Atlassian Forge CLI** (`@forge/cli` 16.x+) logged in via `forge login`.
- **Approved non-production Atlassian site** (`ATLASSIAN_TEST_SITE`) with a disposable Jira business project (`SUBTRACT_TEST_PROJECT_KEY`).
- **Organization administrator** (only required for the **full build** that requests `read:graph:*` Teamwork Graph scopes; see §3 for the reduced-scope build).
- **External egress:** None declared by default. No external databases, model APIs, or client-side secrets.

---

## 2. Quick Start (Isolated Local Sample)

Run the entire deterministic engine and interactive sample locally with zero Jira credentials or writes:

```sh
npm ci
npm run verify
npm run dev:sample
```

Open `http://127.0.0.1:4173`. Each browser context receives its own isolated `localStorage` namespace. Use the top **Sample** strip to:
- Switch between **Commercial (8 Fridays)** and **HR Equipment Check**.
- Switch sample identities (sample mode only — ignored in live mode).
- Advance the virtual clock (`+1h`, `+6h`) to test fallback gates and automatic expiry.
- Preview secondary Forge surfaces (`Jira issue panel`, `Confluence context menu`, `Automation action`).
- Click **Reset sample** to restore the initial synthetic state.

To test degraded modes locally, append query parameters:
- `/?rovo=off` — Rovo disabled (deterministic clarification templates remain usable).
- `/?confluence=off` — Confluence disconnected.
- `/?graph=off` — Teamwork Graph disabled.

---

## 3. Scope-to-Operation Table & Reduced-Scope Build

### Full build (`manifest.yml` — 7 scopes)

| Scope | Operations | Notes |
|---|---|---|
| `storage:app` | Forge SQL (`main`, MySQL) & async events | Single installation-scoped database, 17 ordered migrations (latest `017_create_setup_draft`) |
| `read:jira-work` | `POST /rest/api/3/search/jql`, `POST /rest/api/3/changelog/bulkfetch`, `GET /rest/api/3/field`, `GET /rest/api/3/project/search`, `GET /rest/api/3/mypermissions`, `GET /rest/api/3/issue/{id}`, `GET /rest/api/3/issue/{id}/worklog`, `GET /rest/api/3/issue/createmeta/...`, `GET /rest/api/3/issue/{id}/transitions` | Always called `asUser()` for interactive reads |
| `write:jira-work` | `POST /rest/api/3/issue`, `POST /rest/api/3/issueLink`, optional `POST /rest/api/3/issue/{id}/transitions` | Always previewed, authorized, correlation-marked, and read-back verified |
| `read:page:confluence` | `GET /wiki/api/v2/pages/{id}`, `GET /wiki/api/v2/pages/{id}?version=N`, `GET /wiki/api/v2/pages/{id}/versions` | Optional; Confluence compatibility is `required: false` |
| `read:graph:issue:jira` | Teamwork Graph `jiraWorkItemHierarchy` | Requires org-admin install; bounded to configured projects |
| `read:graph:page:confluence` | Teamwork Graph `confluencePageLinkedConfluencePages` | Requires org-admin install; max 25 items/page |
| `read:graph:user:atlassian` | Teamwork Graph `confluencePageOwners` | Requires org-admin install; resolves page owner for cadence confirmation |

> `read:jira-user` is requested on this branch. Setup uses it to resolve and search people (`GET /rest/api/3/user/bulk`, `GET /rest/api/3/user/search`) so a review can name its owners. Adding a scope is a major-version change: a site already running an earlier version must approve the upgrade before the new build takes effect. This has not yet been exercised on a live site.

### Reduced-scope build (without Teamwork Graph scopes)

Atlassian requires **organization administrator** installation for `read:graph:*` scopes. Turning off a UI toggle does not remove that manifest requirement. If a test or judging environment cannot grant Graph scopes, generate and deploy a separately registered reduced-scope app from the exact same source:

```sh
npm run manifest:reduced
# Register a separate Forge app in a separate copy/branch using manifest.reduced.yml, then:
forge variables set --environment development SUBTRACT_GRAPH_DISABLED true
```

In your submission or pilot notes, state explicitly whether the **full build** or **reduced-scope build** is installed.

---

## 4. Registering, Deploying & Installing on a New Tenant

> **Isolation warning:** If registering a fresh copy, run `forge register` from this repository root using `manifest.template.yml` (which holds the unregistered placeholder sentinel `ari:cloud:ecosystem::app/00000000-0000-4000-8000-000000000000`). Never reuse another project's `app.id`. The primary SUBTRACT app is already registered in `manifest.yml` (`ari:cloud:ecosystem::app/c536ed79-b9a3-4dd6-b896-e4dc56377519`, Developer Space `subtract-2026`). `scripts/deploy-dev.mjs` and `scripts/test-site.mjs` refuse to deploy the placeholder ID or any site outside `ATLASSIAN_TEST_ALLOWLIST`.

```sh
# 1. Confirm CLI & identity
forge --version
forge whoami

# 2. Register ONCE to replace the placeholder app.id with a real SUBTRACT app ID
forge register

# 3. Configure approved non-production target
export ATLASSIAN_TEST_SITE="your-dev-sandbox.atlassian.net"
export ATLASSIAN_TEST_ALLOWLIST="your-dev-sandbox.atlassian.net"
export SUBTRACT_TEST_PROJECT_KEY="SUBTEST"

# 4. Build, lint, and deploy to development
npm run build
forge lint
forge deploy --environment development

# 5. Install on Jira (required) and Confluence (optional)
forge install --environment development --product jira --site "$ATLASSIAN_TEST_SITE"
forge install --environment development --product confluence --site "$ATLASSIAN_TEST_SITE"
# Skip the Confluence install line when testing Jira-only behavior.

# 6. Verify site guard & run the live checklist
npm run test:site
```

### `app.rovo` Metadata (5 Jan 2027 Requirement)

`manifest.yml` and `manifest.template.yml` declare the required `app.rovo` metadata block (`rovo:mcp` requirement effective **5 Jan 2027**):

```yaml
  rovo:
    tag: subtract
    description: Compare recurring requests and find the smallest supported change.
    keywords:
      - reports
      - effort
      - handoff
      - review
```

Atlassian's live `forge lint` validator accepts this block with **0 errors, 0 warnings** (`No issues found.`). Because bundled `@forge/manifest` `<= 13.11.x` omits `app.rovo` from its offline JSON schema, `scripts/lint-manifest.mjs` enforces `app.rovo`'s own limits (`tag <= 8`, `description <= 100`, combined `keywords <= 50`) directly before running full `forge lint`.

---

## 5. First-Run SQL Provisioning & Configuration

1. On install or upgrade, `subtract-lifecycle-trigger` queues a serialized migration job on `subtract-migrations` (and the 5-minute `subtract-recovery-sweep` scheduled trigger checks readiness for missed runs and minor upgrades).
2. While Forge SQL provisions and runs the 10 idempotent migrations (`001_create_routine_head` through `010_create_job_checkpoint`), the **My Jira** tab shows **Preparing workspace** with a **Retry provisioning check** button and direct access to the bundled offline sample.
3. Once ready, open **Apps → SUBTRACT** in Jira:
   - Choose **My Jira**, pick an authorized Jira project, and explicitly map:
     - **Status field** and which status IDs mean blocked.
     - **Tracked date field** (e.g. `duedate` or custom Promised date — no silent fallback to similarly named fields).
     - **Scope / region field**.
   - **Create & open routine.** The creator becomes Coordinator and owner of the default scope. The routine list shows only routines you participate in.
   - In the live review, use **Live Jira capture → Capture Jira history** (and **Refresh capture** later). It reads the mapped fields and their changelog as you and never writes to Jira. The capture window is the weekly period that contains now.
   - In **Rehearse**, confirm where the tracked date's edits come from (**Independent / Only during prep / Unsure**).
   - In **Trial**, start in **parallel validation** to collect evidence (submit the scoped check reply), then propose for approval, sign, **Preview & stage** replacement tasks, and **Activate**. **Restore original work** is always available.
   - Assign **approval roles** (Coordinator, Producers per scope, Recipients, Finance close owner) and a **recovery owner / backup** with a manual fallback instruction independent of Forge scheduling.
4. **Confluence:** select a phrase on a page → toolbar overflow (`…`) → **Price this request**. The dialog opens your most recently updated live routine (a picker appears when you have several). **Save wording reference** binds the phrase to the current page version. **Find linked pages (Teamwork Graph)** suggests linked pages, and only a page's owner can confirm or dismiss the dependency.
5. **Rovo:** in Rovo chat, `@SUBTRACT Reviewer` can run the read-only `price_request` and `explain_gap` actions on reviews you participate in.

---

## 6. Automation Rule Setup (Opt-In)

SUBTRACT never modifies or creates Jira Automation rules via the restricted rule management API. To automate weekly reminders:

1. In Jira Project Settings → Automation, choose **Create flow → Create from scratch** and add a trigger (a scheduled trigger such as every Friday at 12:00, or **Manual trigger from work item** for testing).
2. Add the action **Check SUBTRACT cycle mode** (under *Other apps*). The first time, Automation asks you to **Connect** it to SUBTRACT. The action then runs as the connected user, who must be a participant on the review.
3. In SUBTRACT's configuration form, pick the **Review** (only your own live routines are listed), the **Region / scope**, and optionally an **Occurrence date** (`YYYY-MM-DD`; leave it empty to accept any active cycle). Use **Test smart value output** to check the result, then click **Next**. The form submits only the declared inputs (`reviewId`, `region`, `occurrence`).
4. Use the output smart values in later steps: `{{fetchedSubtractCyclemode.mode}}`, `{{fetchedSubtractCyclemode.verified}}` and `{{fetchedSubtractCyclemode.reason}}`. A **Log action** with these values is the quickest check (verified live 2026-12-18: `FULL` when restored, `CHECK` while a verified trial was active). Branch on `mode`:
   - `SKIP` → Do not create the full regional pack task (optionally post an informational note referencing the cycle expiry).
   - `CHECK` → Skip the full pack (SUBTRACT already staged and verified the focused check task).
   - `FULL` → Create the normal full regional pack task.
5. **Fail-safe guarantee:** If the trial is absent, draft, stale, expired, revoked, unauthenticated, or has unverified replacement tasks, `mode` always returns `FULL` without throwing an error.
6. **Mandatory backup:** Keep a named human recovery owner and manual fallback instruction outside Automation in case the rule itself halts or runs late.

---

## 7. Redacted Troubleshooting

Every error response includes a stable `code`, safe message, `retryable` flag, suggested `nextAction`, and `correlationId` (`sub-...`). Server logs emit only structured metadata (`level`, `code`, `correlationId`, `mode`, truncated `tenant`). For `INTERNAL_ERROR`, they also emit a scrubbed diagnostic: error name and code, HTTP status, platform trace ID, the leading SQL text of a failed statement (never bound parameters), and a message and stack with quoted literals, IDs, numbers and emails removed. Logs never contain customer names, account notes, raw payloads, or tokens. Find an entry with `forge logs -e development` and the correlation ID.

| Error code | Meaning & recovery |
|---|---|
| `SCHEMA_PENDING` | Forge SQL is still provisioning/migrating. Click **Retry provisioning check** or use the sample. |
| `ACCESS_REQUIRED` | Missing Jira/Confluence permission or unmapped participant role. Verify project access and re-consent if prompted. |
| `FIELD_UNMAPPED` | Confirm the Jira field mapping preview before capturing history. |
| `PARTIAL_SOURCE` | Missing/denied issue or repeated cursor during capture. Run prospective parallel validation instead of trusting incomplete history. |
| `STALE_REVISION` | Another user updated the routine concurrently. Reload and retry so no signature is overwritten. |
| `PLAN_HASH_MISMATCH` | Configuration changed since the proposal was opened. Inspect the updated plan and sign again. |
| `WRITE_UNCERTAIN` | Jira did not confirm a create response. Click **Reconcile** (never manually create a blind duplicate — indexing can lag!). |
| `RECOVERY_WINDOW_CLOSED` | Latest fallback start already passed. The routine stays in parallel mode; follow the manual escalation instruction. |
| `RATE_LIMITED` | Upstream Atlassian 429 after bounded retries. Wait briefly and retry. |
| `INTERNAL_ERROR` | Unexpected failure. Check `forge logs` for the correlation ID's scrubbed diagnostic (`errName`, `errCode`, `statement`). |

### Live-site notes (found on a real tenant, 2026-12-18)

- **Forge SQL:** `LIMIT ?` placeholders are rejected (`SQL_EXECUTION_ERROR`), so limits are inlined as clamped integers.
- **Jira bulk changelog:** issues with no matching edits are omitted from `POST /rest/api/3/changelog/bulkfetch` responses; SUBTRACT treats them as verified zero-edit.
- **Issue types:** team-managed projects have their own issue type IDs; SUBTRACT resolves the project's Task type through create metadata. Jira fills `reporter` itself.
- **Teamwork Graph:** curated queries are root `Query` fields, operation names must look like `company_operation` (SUBTRACT uses `subtract_…`), and edge `cursor` is not requested because the live API can return null for it.
- **Automation:** changes to an action module can take up to 20 minutes to appear in the rule builder after `forge deploy`.

## 8. Keeping a Development Install Alive

From **1 Feb 2027**, Forge deletes a non-production environment's functions, scheduled triggers and Custom UI after a time to live: **90 days** since the last deploy for `development`, 180 days for `staging`; `production` is unlimited. Installed sites show the app as broken until it is deployed again. Run `forge deploy --environment development` at least every 90 days (each deploy resets the clock), or promote to `production` once that is approved. See [Deployment time to live](https://developer.atlassian.com/platform/forge/deployment-time-to-live/).
