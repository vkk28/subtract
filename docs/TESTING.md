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

## 1a. Codegeist 2026 regression suites
- `npm run test:regression` runs `tests/regression/`: `r01-r11.test.ts` (one named test group per fix R01–R11; R10 also runs on a SQLite-backed store), `r08-fresh-site.test.ts` (fresh-site totals 210/35/190/295/20/55) and `connected-flows.test.ts` (wording, shared work, retirement, change detection, retention).
- `npm run test:e2e` runs `tests/e2e/review.spec.ts` against the sample UI: three destinations, HR transfer case, deep link reload, keyboard, logo sizes, two-context isolation, widths 320/420/640/1280, reduced motion, and axe WCAG 2 A/AA in light and dark.
- CI (`.github/workflows/ci.yml`) runs `npm run verify`. Authenticated `forge lint` is separate: `npm run verify:full`.
- Last local run: 137 vitest tests and 18 Playwright tests passed. No live-site run has been made on this branch.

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
| Jira adapter contracts | `tests/contracts/jira-adapter.test.ts` | Safe JQL escaping, invalid project key rejection, 429 (`Retry-After`) & 5xx retries on reads, no retry on 401/403/404, **zero retry** on `createIssue` 5xx/network drop → `WRITE_UNCERTAIN`, `bulkFetchChangelogs`: issues omitted from the final page are verified zero-edit (live Jira behavior), absent issues on a non-final page are not classified, ADF formatting |
| Runtime & queue | `tests/contracts/runtime-queue.test.ts` | `sanitizeConcurrencyKey` (`^[a-zA-Z0-9_-]{1,64}$`, collision-free hash suffix for ARIs), `normalizeInstallationId` (Jira + Confluence on same site share `cloudId`, distinct sites stay isolated) |
| Confluence & Graph contracts | `tests/contracts/confluence-graph.test.ts` | Safe ADF & storage XHTML text extraction (strips scripts/styles), draft rejected, `getPageVersion` rejects wrong version, Teamwork Graph curated root-field response shape with the owner taken from the page node, `first <= 25`, HTTP 200 GraphQL partial errors, repeated cursor stop, 403/429 mapping, project allowlist filtering by issue-key prefix |
| Rovo, MCP & Automation | `tests/contracts/rovo-automation.test.ts` | Prompt-injection sanitization, `price_request` exact totals (490 → 1,240, +750), unauthenticated/non-participant/sample-ID rejection, cross-scope redaction, Automation action fail-safe `FULL` across every invalid state |
| Authorization & privacy | `tests/integration/authorization.test.ts` | Spoofed `sampleActorId` ignored in live mode, sample ID forbidden in live mode, two-installation isolation, live routine list shown only to participants, revoked Jira permission after capture, cross-region reply/subject/origin rejection, assignment-scoped projections hiding private notes |
| Persistence & crash recovery | `tests/integration/persistence.test.ts` | Idempotent reapplication of 10 migrations + transient failure retries, concurrent signer race (`STALE_REVISION`), idempotent `commandId` retry, outdated `planHash` rejection, crash-after-create → `WRITE_UNCERTAIN` → indexing lag (no duplicate!) → reconcile `VERIFIED`, duplicate async jobs, obsolete version skip, overdue recovery sweep, title-confirmed purge |
| Trial lifecycle | `tests/integration/trial-lifecycle.test.ts` | Full state machine (`DRAFT` → `PARALLEL` → `AWAITING_APPROVAL` → `STAGING` → `ACTIVE` → `EVALUATING` → `REVIEWING_OUTCOME` → `CLOSED`), activation blocked before verification, late fallback (`RECOVERY_WINDOW_CLOSED`), regional restore, lazy expiry without scheduler, config change invalidating pending approvals, no silent renewal |
| Connected context | `tests/integration/connected-context.test.ts` | Confluence selection repeated-text disambiguation, Graph discovery (`SUGGESTED`), unconfirmed link blocks approval, **only owner** alters binding requirement, live Jira capture with date reversal preserved and denied issue marked `PARTIAL_ACCESS` |
| End-to-end UI & a11y | `tests/e2e/review.spec.ts` | Full keyboard/browser flow (330 → 315, 45 → rejected → 60, G05/G06/G08/G09/G11/G15, Harbor constructed comparison + Escape focus return, Rovo `price_request`), renamed project invariance, two-context isolation + reload + reset, full simulated trial + restore + effort entry, HR transfer case, private-note DOM redaction, degraded modes (`rovo=off`, `confluence=off`, `graph=off`), `issuePanel`/`contextMenu`/`automationConfig` surfaces, dark mode, 320px/640px/1280px viewports, `axe-core` WCAG 2.0 A/AA scan |

---

## 3. Clean-Site Verification Recipe

Do **not** mark a live path verified until it has been executed on a clean disposable Jira business project (`ATLASSIAN_TEST_SITE`). Optional current-work sandbox seeding (dry-run preview first; never fabricates history or alters workflows):

```sh
node scripts/sandbox-seed.mjs              # prints preview only
node scripts/sandbox-seed.mjs --confirm    # requires allowlisted site + API token
```

### Live checklist

Status on `$ATLASSIAN_TEST_SITE` (`SUBTEST` sandbox, `development` v2.18.0–v2.21.0, 2026-12-18) is recorded in §4 "Live interactive walkthrough". `[x]` = observed live; `[~]` = partly observed (gaps listed in §4).

1. [x] **Fresh install & sample:** Install on Jira, open SUBTRACT, verify SQL migrations complete (or **Preparing workspace** → retry works). Enter sample, confirm 45 → rejected → 60 and 85-minute alternative. Reset, reload, confirm isolation between two distinct Atlassian users.
2. [x] **Live Jira read & reversal:** Select disposable test project, map fields (status, `duedate` or custom date, scope). Capture initial state. Move a date on one test issue, then immediately reverse it back. Refresh and inspect retrieved changelog — confirm the moved case remains in the moved set. Do not backdate records or alter the clock.
3. [x] **Confluence & Teamwork Graph:** Open a Confluence operating brief linked to a Finance checklist. Select `"every Friday"` → **Price this request**. Verify page version, Graph-discovered owner, owner-only confirmation, and 4-Friday calendar comparison. Log in as a restricted user and verify inaccessible details remain hidden.
4. [~] **One-cycle trial & recovery** (only real expiry remains)**:** Run an authorized trial on scoped test work. Verify preview modal, staging of replacement tasks, and creation of one linked follow-up. Repeat the commit command and confirm zero duplicate issues. Test **Restore original work**, then verify expiry and the next cycle's `FULL` default. Record actual Jira issue keys privately in the pilot log.
5. [~] **Rovo, MCP & Automation** (Rovo Studio MCP and `SKIP` remain)**:** Exercise **SUBTRACT Reviewer** clarification and `price_request` (including via Rovo Studio MCP) against the same authorized review; confirm totals match the UI. Add **Check SUBTRACT cycle mode** to a test Automation rule and verify `CHECK`, `SKIP`, and expired `FULL` outputs.

---

## 4. Recorded Verification Results

### Latest local verification (`2026-12-18`, after the live fixes up to v2.21.0)

- `npm run verify` — **PASSED (exit 0)**: Vitest **16/16 files, 79/79 tests**; build + 3 relative asset refs; `forge lint` **`No issues found.`**; Playwright **7/7**. New or changed tests: `bulkFetchChangelogs` omission handling (2 tests), Teamwork Graph live response shape, and live routine listing restricted to participants.

### Earlier local verification (`2026-12-18`, v2.3.0, macOS arm64, Node `v26.14.0`, npm `11.21.3`, Forge CLI `16.1.0`)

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
### Live interactive walkthrough (`2026-12-18`, `development` v2.4.0 → v2.18.0)

Driven through the real Jira/Confluence UI and SUBTRACT's Forge iframe as the signed-in site admin, strictly inside `SUBTEST`. Local results above are separate; only what is listed here was observed live.

1. **Sample & Forge SQL — observed.** Sample: `5 h 30 min` → history-only `45 min` (0/8 overall passing, Wk 8 misses Harbor) → repaired `1 h` (8/8 list, coverage, overall). **Reset sample** works. **My Jira** showed the routine form directly (all migrations ready; no **Preparing workspace**, no OAuth consent prompt).
2. **Live capture & reversal — observed.** Created a live routine on `SUBTEST` (`status`, `duedate`, default scope). Capture read all 5 tasks (`SUBTEST-1`–`SUBTEST-5`), snapshot `COMPLETE`. `SUBTEST-4` due date moved `2026-12-11` → `2026-12-18` → `2026-12-11` (confirmed `2026-12-11` first). After **Refresh capture** and confirming the `duedate` origin as Independent, **Date changes in window (1): SUBTEST-4** is retained. Pricing used live dates (`2026-12-18 → 2027-01-08`, later `2026-12-25 → 2027-01-15` with `12-25 (CLOSE)`), not `2026-11-06`.
3. **Confluence & Teamwork Graph — observed, with a gap.** On `SUBTRACT Operating Brief`, selecting `every Friday` → overflow → **Price this request (Development)** opens the live routine (not sample). **Save wording reference** → `Bound to page v1 (occurrence 1 of 2)`. **Find linked pages (Teamwork Graph)** → 1 linked page, `Monthly Finance Close Checklist`, owner resolved; owner confirmation **needed at close only** → `CONFIRMED_CLOSE_ONLY`. 4-Friday total for this one-scope live routine is 100 min for both cadences (delta 0); the sample's `+750 min` is a sample-fixture figure. *Not done:* restricted-user check (no second test account).
4. **One-cycle trial & recovery — observed, with gaps.** Proposed in parallel validation → scoped reply (`SUBTEST-4` listed) → restored → proposed for approval (approval blocks cleared) → COORDINATOR and PRODUCER signed → preview modal listed 2 tasks, both `Project: SUBTEST` with `subtract-ref-…` markers → **Confirm & create (2)** created `SUBTEST-6` and `SUBTEST-7` (type Task, labels `subtract-managed` + marker, due `2026-12-25`), both `VERIFIED` by read-back. Repeating `stageTrial` with a new command ID, then replaying the same command ID, created **0 duplicate issues** (still 7 in `SUBTEST`). **Activate** → `ACTIVE` (`expiresAt 2026-12-25T17:00:00Z`). **Restore original work** → `RESTORED`, cycle mode `FULL`. *Not done:* a linked follow-up (`commitActions`) and real expiry (needs 2026-12-25 17:00 UTC to pass; the clock was not altered).
5. **Rovo, MCP & Automation — first pass partly observed (see the third pass below for the Automation rule and Rovo chat).** `price_request` via the SUBTRACT resolver and the Repair **Run price_request** button: base 100 min / proposed 100 min, matching the UI's targeted total (100 min). `checkAutomationMode` (same handler the Automation action uses) on the live review: `FULL` while STAGING; `CHECK` (verified) while ACTIVE; `FULL` for a wrong occurrence or an unmapped region; `FULL` after restore. *Not done:* Rovo chat with the SUBTRACT Reviewer agent, Rovo Studio MCP, a real Automation rule in `SUBTEST`, and a `SKIP` output (this one-scope plan only produces `CHECK`).

**Second pass (`2026-12-18`, `development` v2.19.0):**
- **Restricted (non-admin) user — observed.** A second site user who is not a participant: `listRoutines` returned **0** routines (v2.18.0 leaked all 5 titles; fixed in v2.19.0), `openReview` and `price_request` on the live review → `ACCESS_REQUIRED`, cycle mode → fail-safe `FULL`, and the app shows the isolated sample landing. That user can still read `SUBTEST` issues in Jira, which is governed by Jira project permissions, not SUBTRACT.
- **Linked follow-up — observed.** A new trial on the same review reused the verified `SUBTEST-6`/`SUBTEST-7` (0 duplicates). In `ACTIVE`, the follow-up preview for `SUBTEST-4` listed `Project: SUBTEST`, a neutral title, a `subtract-ref-…` marker and the human-contact notice. **Confirm & create (1)** created `SUBTEST-8`, linked to `SUBTEST-4`, acknowledgment `PENDING`. Then **Restore original work** → `RESTORED`.

**Third pass (`2026-12-18`, `development` v2.21.0):**
- **Rovo chat — observed.** In Jira's Rovo panel, `@SUBTRACT Reviewer` was asked for `price_request` on the live review (WEEKLY, from `2026-12-25`). The agent called **Price recurring request** and replied with 4 cycles of 25 min, total base 100 / proposed 100 / delta 0, matching the UI. The Forge log shows the action invocation (input keys `cadence`, `reviewId`, `startDate`).
- **Automation rule — observed.** `[SUBTRACT-TEST] Check SUBTRACT cycle mode (manual)` was created in `SUBTEST` → Automation: manual trigger → **Check SUBTRACT cycle mode** (Automation connected as the site admin with no extra consent; SUBTRACT's config form lists the user's routines and scopes) → **Log action** with `{{fetchedSubtractCyclemode.mode}}`, `.verified` and `.reason`. Run from `SUBTEST-4`, the audit log showed `mode=FULL verified=false` (RESTORED), then `mode=CHECK verified=true` after activating a trial, then `FULL` again after **Restore original work** (Forge log `automation_mode_result`). The rule is left enabled; it only runs when triggered by hand.
- *Not done:* Rovo Studio MCP, a `SKIP` output (one-scope routines only produce `CHECK`), and real expiry after `2026-12-25 17:00 UTC`.

**Live bugs found and fixed during the walkthrough** (each redeployed and re-checked): see `docs/BUILD_STATUS.md` decision 11.

**Test data left on the site:** five `[SUBTRACT-TEST] Weekly regional update …` live routines in SUBTRACT's own Forge SQL (earlier ones created while bugs were being fixed) and Jira tasks `SUBTEST-6`, `SUBTEST-7`, `SUBTEST-8`. All are inside the SUBTEST sandbox.

**Keeping the development app alive through 15 Feb 2027:** from 1 Feb 2027 Forge deletes the functions, triggers and Custom UI of a `development` environment 90 days after its last deploy ([Deployment time to live](https://developer.atlassian.com/platform/forge/deployment-time-to-live/)). The last deploy was 2026-12-18, so cleanup would start about 2027-03-18. That is after 15 Feb 2027 and after the demo site expiry (2027-03-13). Any later `forge deploy -e development` resets the 90 days. Only `production` is exempt.
