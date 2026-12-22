# Subtract — Installation & Operations Guide

## Install from an invitation

Production sharing is enabled for the full Jira app. A non-contributor administrator tested the private link on a new site. See the [release record](BUILD_STATUS.md) for the source and build.

1. Obtain a private SUBTRACT installation invitation from the app owner. For this full build use an organization administrator with Jira installation rights on an isolated site. Check the app name, publisher, destination and permissions against the table below before accepting. Stop if a product, site or scope differs.
2. Select your approved site. Leave Confluence unchecked and install Jira first. Wait for **Installation successful**. To add Confluence, reopen the same private invitation, check that Jira shows **Installation already exists**, select Confluence on that same site and click **Install**. This authorizes the optional page integration. Confirm the site before both steps.
3. In Jira open **Apps → SUBTRACT**. While SQL provisions, try the isolated sample. Reset it, return to live work and verify that there is no sample routine in your list. A second non-participant should see no new routine after setup.
4. Use **Start a review** with a disposable project, then follow section 5. Finish the [clean-site checklist](TESTING.md) before allowing any skipped work.

The owner enabled sharing in the [Forge console](https://developer.atlassian.com/platform/forge/distribute-your-apps/). The full manifest declares no paid license. The console showed no Marketplace listing. Keep the invitation private and recheck distribution eligibility before changing licensing or listing status.

## 1. Prerequisites

- **Node.js 22.x or 24.x LTS** recommended locally (Forge runtime is `nodejs24.x`).
  - Release verification uses Node 24.24.0 and Forge CLI 16.2.0.
- **Atlassian Forge CLI** (`@forge/cli` 16.x+) logged in via `forge login`.
- **Approved non-production Atlassian site** (`ATLASSIAN_TEST_SITE`) with a disposable Jira business project (`SUBTRACT_TEST_PROJECT_KEY`).
- **Organization administrator** (only required for the **full build** that requests `read:graph:*` Teamwork Graph scopes; see §3 for the reduced-scope build).
- **External egress:** None declared by default. No external databases, model APIs, or client-side secrets.

---

## 2. Quick Start (Isolated Local Sample)

Run the entire deterministic engine and interactive sample locally with zero Jira credentials or writes:

```sh
npm ci
npx playwright install chromium
npm run verify
npm --workspace=@subtract/review-ui run dev -- --host 127.0.0.1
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

### Full build (`manifest.yml` — 8 scopes)

| Scope | Operations | Notes |
|---|---|---|
| `storage:app` | Forge SQL (`main`, MySQL) & async events | Single installation-scoped database, 19 ordered migrations (latest `019_create_adjudication_record`) |
| `read:jira-work` | `POST /rest/api/3/search/jql`, `POST /rest/api/3/changelog/bulkfetch`, `GET /rest/api/3/field`, `GET /rest/api/3/project/search`, `GET /rest/api/3/mypermissions`, `GET /rest/api/3/issue/{id}`, `GET /rest/api/3/issue/{id}/worklog`, `GET /rest/api/3/issue/createmeta/...`, `GET /rest/api/3/issue/{id}/transitions` | Always called `asUser()` for interactive reads |
| `read:jira-user` | Participant lookup | Choose named owners |
| `write:jira-work` | `POST /rest/api/3/issue`, `POST /rest/api/3/issueLink`, optional `POST /rest/api/3/issue/{id}/transitions` | Always previewed, authorized, correlation-marked, and read-back verified |
| `read:page:confluence` | `GET /wiki/api/v2/pages/{id}`, `GET /wiki/api/v2/pages/{id}?version=N`, `GET /wiki/api/v2/pages/{id}/versions` | Optional; Confluence compatibility is `required: false` |
| `read:graph:issue:jira` | Teamwork Graph `jiraWorkItemHierarchy` | Requires org-admin install; bounded to configured projects |
| `read:graph:page:confluence` | Teamwork Graph `confluencePageLinkedConfluencePages` | Requires org-admin install; max 25 items/page |
| `read:graph:user:atlassian` | Teamwork Graph `confluencePageOwners` | Requires org-admin install; resolves page owner for cadence confirmation |

> `read:jira-user` is included. Setup uses it to resolve and search people (`GET /rest/api/3/user/bulk`, `GET /rest/api/3/user/search`) so a review can name its owners. Adding a scope is a major-version change: a site already running an earlier version must approve the upgrade before the new build takes effect. This has not yet been exercised on a live site.

### Reduced-scope build (without Teamwork Graph scopes)

[Atlassian requires](https://developer.atlassian.com/platform/teamwork-graph/limitations-and-considerations/) **organization administrator** installation for `read:graph:*` scopes. Turning off a UI toggle does not remove that manifest requirement. If a test or judging environment cannot grant Graph scopes, generate and deploy a separately registered reduced-scope app from the exact same source:

```sh
npm run manifest:reduced
# Register a separate Forge app in a separate copy/branch using manifest.reduced.yml, then:
forge variables set --environment development SUBTRACT_GRAPH_DISABLED true
```

In your submission or pilot notes, state explicitly whether the **full build** or **reduced-scope build** is installed.

---

## 4. Contributor deployment and upgrades

The primary app is already registered. Match the app ID in the repository manifest to the SUBTRACT console and verify the remote before deploying. Use a project-local Forge CLI. For a development install set `ATLASSIAN_TEST_SITE`, `ATLASSIAN_TEST_ALLOWLIST` and `SUBTRACT_TEST_PROJECT_KEY` for a verified SUBTRACT-only site. The guard checks configuration only. Leave existing installations alone if exclusivity is unclear.

```sh
npm run test:site
npm run verify:full
forge deploy --environment development
forge install --environment development --product jira --site "$ATLASSIAN_TEST_SITE"
```

For an existing site, record its installed major, deployed source, open cycles and fallback owners first. Restore original duties and close outstanding tasks before an incompatible change. Keep an approved record of configuration and audit references under the site's retention controls. Review new scopes in app management and approve the upgrade for each installed product. Contributors can use `forge install --upgrade --environment development --product jira --site "$ATLASSIAN_TEST_SITE"` on their dedicated development site. Repeat for Confluence only if installed.

If provisioning stops, keep manual work in place, retry readiness and inspect the migration job using its correlation ID. Versions 011–019 add response records, capture parts, archive, shared tasks, notifications, retention tombstones, setup drafts, `018_create_decision_record` (reopenable permission-checked occurrence snapshots), and `019_create_adjudication_record` (append-only run discrepancy and correction log). To forward-repair a partially migrated installation: re-run the readiness trigger (`subtract-migrations` queue retries safely with `CREATE TABLE IF NOT EXISTS`), verify both `decision_record` and `adjudication_record` accept writes in `listDecisionRecords` / `listAdjudications`, and confirm existing rows remain intact. Never delete tables or uninstall to retry. Roll forward with a compatible fix using the same app and environment. Rebuild from the last known working source only after checking compatibility with the current schema. Repeat the restricted-user and Automation FULL tests before restarting trials.

## 5. First-Run SQL Provisioning & Configuration

1. On install or upgrade, `subtract-lifecycle-trigger` queues a serialized migration job on `subtract-migrations` (and the 5-minute `subtract-recovery-sweep` scheduled trigger checks readiness for missed runs and minor upgrades).
2. While Forge SQL provisions and runs 19 migrations (`001_create_routine_head` through `019_create_adjudication_record`), the app can show **Subtract is still setting up storage**. Select **Try again** or **Open the sample instead**.
3. Once ready, open **Apps → SUBTRACT** in Jira:
   - Name the output, audiences and close requirement. Map the exact project, group values and promised date. Preview field values and resolve missing or ambiguous groups. Assign distinct producers, recipients, evaluator, Finance and backup. Save a draft and check it after reload.
   - Confirm cadence, local cutoff, delivery and manual fallback. Create the routine. Capture Jira history, resolve gaps and obtain owner confirmation of where edits originate.
   - Freeze closed dates in Validation. A separate evaluator must enter the complete reference, including quiet dates, and compare results. Keep full work during parallel validation. Any miss requires correction and fresh evidence.
   - For a later occurrence verify the plan and signatures, preview and stage the Jira tasks, check their assignees and only then activate. On loss of evidence, restore original work and confirm each owner resumed. If the app is unavailable use the independent manual fallback.
4. **Confluence:** select a phrase on a page → toolbar overflow (`…`) → **Price this request**. The dialog opens your most recently updated live routine (a picker appears when you have several). **Use this passage** binds the phrase to the current page version. **Find related work** uses Teamwork Graph to suggest linked pages, and only a page's owner can confirm or dismiss the dependency.
5. **Jira issue panel** — open a captured work item, choose **View app actions → SUBTRACT Review**, and check the matched group. Until an approved cycle takes effect the panel should say to do the original work.
6. **Rovo:** on sites with Rovo Chat and agent access, `@SUBTRACT Reviewer` can run the read-only `price_request` and `explain_gap` actions on reviews you participate in.

### Optional MCP check

A site administrator can open **Connected apps → SUBTRACT → Expose tools to MCP-compatible apps**. Record the current setting. Enable it only if the site intends to allow MCP access. Keep it disabled for a Jira-only walkthrough.

Connect an OAuth-capable client to the [Forge MCP endpoint](https://developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-mcp/) at `https://mcp.atlassian.com/forge/<app-uuid>`. Use the UUID from the installed app's manifest. Check the account, site and **Read and Search** consent before accepting. Custom clients must include the [Atlassian OAuth base scopes](https://support.atlassian.com/rovo/kb/mcp-v2-oauth-required-base-scopes-for-custom-clients/).

1. List the tools. Expect only `price_request` and `explain_gap`.
2. For a review with multiple unbound requirements, call `price_request` with `reviewName`, `cadence` set to `BIWEEKLY` and a local `startDate` in YYYY-MM-DD format. Choose the intended requirement from the clarification. Pass its returned value as the string `requirementIds`.
3. Verify that the tool asks for the missing anchor. Repeat with `anchorDate` set to the first intended occurrence. Check all four dates. This action adds the request while preserving existing obligations. A replacement preview can give a different total. For `AD_HOC`, provide comma-separated `dates`.
4. Call `explain_gap` with the same review name and exact `group` label (or `group: "all"` / omitted `group` with optional `occurrence` for a routine-wide summary of what breaks and the smallest safe alternative). For `price_request`, pass `changeMode: "ADD"` (default) to keep existing obligations or `"REPLACE"` to swap schedules on the target requirements, and optionally `requirementQuery` to match by human label. Optional client instructions live in [`skills/subtract-mcp/SKILL.md`](../skills/subtract-mcp/SKILL.md). A modeled CHECK does not authorize skipping the original work. Disconnect and restore the site's prior setting after a temporary test.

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
| `SCHEMA_PENDING` | While storage provisions, choose **Try again** or **Open the sample instead**. Return to live work after provisioning. |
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
