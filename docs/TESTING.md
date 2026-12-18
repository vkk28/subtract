# SUBTRACT — Testing & Verification Guide

This document distinguishes **deterministic local checks (verified in this workspace)** from **live clean-site checks (requiring an authorized Atlassian development tenant)**. A mocked adapter never qualifies as live verification.

---

## 1. Automated Verification Commands

```sh
# Run every deterministic local gate (typecheck, lint, unit/contract/integration, build, assets, manifest schema, Playwright E2E + axe-core)
npm run verify

# Individual commands
npm run typecheck
npm run lint
npm test
npm run build
npm run manifest:reduced
npm run manifest:lint
npm run test:e2e

# Guarded live-site check (fails early if ATLASSIAN_TEST_SITE is unset or not in ATLASSIAN_TEST_ALLOWLIST)
npm run test:site
```

---

## 2. Automated Test Matrix Coverage

| Suite | File(s) | What is tested |
|---|---|---|
| Engine golden & oracle | `tests/unit/engine-golden.test.ts` | G01–G15, all 64 independent oracle comparisons (32 independence masks × close on/off), Harbor constructed comparison, renamed & reordered item/scope invariance |
| Provenance & masking | `tests/unit/engine-provenance.test.ts` | Dependent edit + copied comment + derived summary removal, independent alternative kept, cyclic route/event rejection, later `oldValue` never discloses erased date (absolute vs non-absolute) |
| Time & recovery | `tests/unit/engine-time.test.ts` | `(previousCutoff, cutoff]` boundaries, DST transitions (`America/New_York`), 5-Friday months (Oct 2026), Jan rollover (Dec 25 → Jan 1), baseline changelog reversal & continuity errors, duplicate pages, out-of-order & ambiguous timestamps, backward recovery scheduling (17:00 → 15:00 fallback, 14:45 gate, window closed, unavailable backup/source) |
| Evidence & questions | `tests/unit/engine-evidence.test.ts` | Equal totals with different IDs, `NONE` vs `PENDING`/`CANNOT_VERIFY`/missing, late/stale/backdated/wrong-respondent/cross-scope replies, skipped-region reply ignored, missing/inaccessible subjects, unconfirmed population, VOI question ranking |
| Optimizer | `tests/unit/engine-optimize.test.ts` | Exhaustive vs branch-and-bound equivalence across 20 seeded random configurations, 7-region scaling vs oracle, `BEST_FOUND` / `UNRESOLVED` / `INFEASIBLE` / `OPTIMAL`, deterministic lexicographic ties, `compile` validation errors |
| HR transfer case | `tests/unit/engine-hr.test.ts` | Zero campaign/regional/Friday constants, identical shipping status vs independent ack vs manager checklist copy, shipping never proves delivery, 60 → 25 min, independent delivery confirmation → 20 min with mandatory sign-off retained |
| Impact ledger | `tests/unit/engine-impact.test.ts` | Net time returned, increment over manual (including negative savings), `sourceKey` deduplication, `ESTIMATED` vs `MODELED` vs `OBSERVED` separation, zero-denominator `Not applicable`, withheld verified savings on incomplete evidence or missed cases |
| Jira adapter contracts | `tests/contracts/jira-adapter.test.ts` | Safe JQL escaping, invalid project key rejection, 429 (`Retry-After`) & 5xx retries on reads, no retry on 401/403/404, **zero retry** on `createIssue` 5xx/network drop → `WRITE_UNCERTAIN`, `bulkFetchChangelogs` zero-edit vs missing distinction, ADF formatting |
| Runtime & queue | `tests/contracts/runtime-queue.test.ts` | `sanitizeConcurrencyKey` (`^[a-zA-Z0-9_-]{1,64}$`, collision-free hash suffix for ARIs), `normalizeInstallationId` (Jira + Confluence on same site share `cloudId`, distinct sites stay isolated) |
| Confluence & Graph contracts | `tests/contracts/confluence-graph.test.ts` | Safe ADF & storage XHTML text extraction (strips scripts/styles), draft rejected, `getPageVersion` rejects wrong version, Teamwork Graph `first <= 25`, HTTP 200 GraphQL partial errors, repeated cursor stop, 403/429 mapping, project allowlist filtering |
| Rovo, MCP & Automation | `tests/contracts/rovo-automation.test.ts` | Prompt-injection sanitization, `price_request` exact totals (490 → 1,240, +750), unauthenticated/non-participant/sample-ID rejection, cross-scope redaction, Automation action fail-safe `FULL` across every invalid state |
| Authorization & privacy | `tests/integration/authorization.test.ts` | Spoofed `sampleActorId` ignored in live mode, sample ID forbidden in live mode, two-installation isolation, revoked Jira permission after capture, cross-region reply/subject/origin rejection, assignment-scoped projections hiding private notes |
| Persistence & crash recovery | `tests/integration/persistence.test.ts` | Idempotent reapplication of 10 migrations + transient failure retries, concurrent signer race (`STALE_REVISION`), idempotent `commandId` retry, outdated `planHash` rejection, crash-after-create → `WRITE_UNCERTAIN` → indexing lag (no duplicate!) → reconcile `VERIFIED`, duplicate async jobs, obsolete version skip, overdue recovery sweep, title-confirmed purge |
| Trial lifecycle | `tests/integration/trial-lifecycle.test.ts` | Full state machine (`DRAFT` → `PARALLEL` → `AWAITING_APPROVAL` → `STAGING` → `ACTIVE` → `EVALUATING` → `REVIEWING_OUTCOME` → `CLOSED`), activation blocked before verification, late fallback (`RECOVERY_WINDOW_CLOSED`), regional restore, lazy expiry without scheduler, config change invalidating pending approvals, no silent renewal |
| Connected context | `tests/integration/connected-context.test.ts` | Confluence selection repeated-text disambiguation, Graph discovery (`SUGGESTED`), unconfirmed link blocks approval, **only owner** alters binding requirement, live Jira capture with date reversal preserved and denied issue marked `PARTIAL_ACCESS` |
| End-to-end UI & a11y | `tests/e2e/review.spec.ts` | Full keyboard/browser flow (330 → 315, 45 → rejected → 60, G05/G06/G08/G09/G11/G15, Harbor constructed comparison + Escape focus return, Rovo `price_request`), renamed project invariance, two-context isolation + reload + reset, full simulated trial + restore + effort entry, HR transfer case, private-note DOM redaction, degraded modes (`rovo=off`, `confluence=off`, `graph=off`), `issuePanel`/`contextMenu`/`automationConfig` surfaces, dark mode, 320px/640px/1280px viewports, `axe-core` WCAG 2.0 A/AA scan |

---

## 3. Clean-Site Verification Recipe (Pending Authorized Tenant)

Do **not** mark the live path verified until executed on a clean disposable Jira business project (`ATLASSIAN_TEST_SITE`). Optional current-work sandbox seeding (dry-run preview first; never fabricates history or alters workflows):

```sh
node scripts/sandbox-seed.mjs              # prints preview only
node scripts/sandbox-seed.mjs --confirm    # requires allowlisted site + API token
```

### Live checklist

1. [ ] **Fresh install & sample:** Install on Jira, open SUBTRACT, verify SQL migrations complete (or **Preparing workspace** → retry works). Enter sample, confirm 45 → rejected → 60 and 85-minute alternative. Reset, reload, confirm isolation between two distinct Atlassian users.
2. [ ] **Live Jira read & reversal:** Select disposable test project, map fields (status, `duedate` or custom date, scope). Capture initial state. Move a date on one test issue, then immediately reverse it back. Refresh and inspect retrieved changelog — confirm the moved case remains in the moved set. Do not backdate records or alter the clock.
3. [ ] **Confluence & Teamwork Graph:** Open a Confluence operating brief linked to a Finance checklist. Select `"every Friday"` → **Price this request**. Verify page version, Graph-discovered owner, owner-only confirmation, and 4-Friday calendar comparison. Log in as a restricted user and verify inaccessible details remain hidden.
4. [ ] **One-cycle trial & recovery:** Run an authorized trial on scoped test work. Verify preview modal, staging of replacement tasks, and creation of one linked follow-up. Repeat the commit command and confirm zero duplicate issues. Test **Restore original work**, then verify expiry and the next cycle's `FULL` default. Record actual Jira issue keys privately in the pilot log.
5. [ ] **Rovo, MCP & Automation:** Exercise **SUBTRACT Reviewer** clarification and `price_request` (including via Rovo Studio MCP) against the same authorized review; confirm totals match the UI. Add **Check SUBTRACT cycle mode** to a test Automation rule and verify `CHECK`, `SKIP`, and expired `FULL` outputs.

---

## 4. Recorded Verification Results

### Latest local verification (`2026-12-18`, macOS arm64, Node `v26.14.0`, npm `11.21.3`, Forge CLI `16.1.0`)

- `npm run verify` — **PASSED (exit 0)**
  - `typecheck`: `tsc --noEmit` passed for root workspace and `@subtract/review-ui` (0 errors).
  - `lint`: ESLint passed across `src`, `packages`, `static/review/src`, `tests`, and `scripts` (0 errors, 0 warnings).
  - `test`: Vitest **16/16 files, 77/77 tests passed** — includes G01–G15, 64 independent oracle comparisons, HR transfer case, provenance/masking, DST/calendar/recovery, optimizer B&B equivalence, impact ledger, engine purity guardrail, Forge adapter contract tests, runtime/queue multi-app contract tests, Rovo/MCP/Automation contracts, authorization, persistence/crash recovery, trial lifecycle, and connected context.
  - `build`: Backend `tsc` and Vite Custom UI build passed (1.55 s). `verify-assets.mjs` confirmed 3 relative asset references and bundled `icon.svg` / `agent-icon.svg`.
  - `manifest:reduced`: Generated gitignored `manifest.reduced.yml` with 4 scopes (Teamwork Graph scopes omitted; placeholder `app.id` reset to avoid overwriting the main app).
  - `manifest:lint`: Both `manifest.yml` (7 scopes) and `manifest.reduced.yml` (4 scopes) validated (`app.rovo` constraints + offline `@forge/manifest` JSON schema + cross-references), plus real `forge lint --non-interactive` against the registered app ID (**`No issues found.`** — 0 errors, **0 warnings**).
  - `test:e2e`: Playwright Chromium **7/7 tests passed** (14.4 s) — includes `axe-core` WCAG 2.0 A/AA scan with 0 critical/serious violations in both light and dark modes, 320px/640px/1280px viewports, 200% zoom, Escape focus return, two-context isolation, reload/reset, renamed projects, simulated trial + restore, HR transfer case, degraded modes (`rovo=off`, `confluence=off`, `graph=off`), and secondary surfaces (`issuePanel`, `contextMenu`, `automationConfig`).
- `node scripts/sandbox-seed.mjs` — **PASSED** (dry-run preview; 0 Jira writes).
- `npm run test:site` (with unset env) — **PASSED GUARD** (exited 2); with gitignored `.env` (`$ATLASSIAN_TEST_SITE` + `SUBTEST`) — **PASSED**.

### Forge registration, deployment & live installation (`2026-12-18`)

- **Registered:** `SUBTRACT` (`ari:cloud:ecosystem::app/c536ed79-b9a3-4dd6-b896-e4dc56377519`) in dedicated Developer Space `subtract-2026` (`3abe0f96-f2b1-4f5b-8ebd-559dd33b71fb`).
- **Deployed:** `development` version **`2.3.0`** — `forge lint` **`No issues found.`**, eligible for **Runs on Atlassian**, ready past the **5 Jan 2027** `app.rovo` deadline.
- **Installed:** Installation `17bdbf4a-f485-4a54-aba9-1de9123ac1aa` on the authorized Forge demo site (`$ATLASSIAN_TEST_SITE`, expires `2027-03-13`), connected to **both Jira (required) and Confluence (optional)** with all 7 scopes.
- **Verified live on site:**
  - Global page (`SUBTRACT - Jira`) loaded cleanly inside Jira (landing view: `5 h 30 min`, `45 min`, `1 h`, `Explore eight sample Fridays`, `Review my Jira work`, `Try HR onboarding example`).
  - Disposable team-managed Jira project `SUBTEST` (`SUBTRACT Sandbox`) created and seeded with 5 labeled `[SUBTRACT-TEST]` tasks (`SUBTEST-1`–`SUBTEST-5`). `SUBTRACT Review` appears in `SUBTEST-4`'s Apps menu.
  - Disposable Confluence space `SUBTEST` (`SUBTRACT Sandbox`) created with 2 linked published pages (`Monthly Finance Close Checklist` and `SUBTRACT Operating Brief`). `Price this request (Development)` appears in the selection toolbar overflow when highlighting `"every Friday"`.
  - `forge logs`: caught legacy v1 `consumer` `resolver:` `400 Bad Request` on `Queue.push` (migrated to direct `function:` handlers in `v2.2.0`); direct migration fallback ran at `13:20:12Z` with 0 subsequent errors logged.
- **Remaining interactive live checks:** Clicking through the cross-site Forge iframe for items 1–5 above (SQL ready confirmation in **My Jira**, live Jira field mapping & date-reversal changelog capture, Confluence phrase bind & Teamwork Graph owner confirmation, scoped one-cycle trial + restore, and Rovo/MCP/Automation execution). Do not claim those interactive paths verified until executed.
