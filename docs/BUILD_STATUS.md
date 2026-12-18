# SUBTRACT — Build Status

> Maintained continuously during implementation per `SUBTRACT_IMPLEMENTATION_PLAN.md` §1.
> Standalone `git` repository, completely isolated from all other Forge apps and projects.

## Environment

- Local Node.js: `v26.14.0` (Forge target runtime: `nodejs24.x`; Forge CLI 16.1.0 warns on Node 26 — verify deployment on Node 24 LTS before release)
- npm: `11.21.3` (committed lockfile: `package-lock.json`)
- Forge CLI: `16.1.0`
- Developer Space: **`subtract-2026`** (`3abe0f96-f2b1-4f5b-8ebd-559dd33b71fb`) — dedicated space, completely isolated from all other developer spaces.
- Registered App ID: `ari:cloud:ecosystem::app/c536ed79-b9a3-4dd6-b896-e4dc56377519` (name: `SUBTRACT`)
- Deployed version: **`2.3.0`** in `development` (`53ef3cc8-5c4b-4f82-8c19-5d8aa205de2b`) — **eligible for the Runs on Atlassian program**; `forge lint` reports **0 errors, 0 warnings** (including `app.rovo` for the 5 Jan 2027 deadline).
- Installed tenant: Authorized Forge demo site (`$ATLASSIAN_TEST_SITE` in gitignored `.env`, active, expires `2027-03-13` — past `2027-02-01`), installed on **both Jira (required) and Confluence (optional)** with all 7 scopes (installation ID `17bdbf4a-f485-4a54-aba9-1de9123ac1aa`). Isolated disposable Jira team-managed project `SUBTEST` (`SUBTRACT Sandbox`) and Confluence space `SUBTEST` created with 2 linked pages and 5 labeled `[SUBTRACT-TEST]` tasks.
- Companion files: `SUBTRACT.md` and `SUBTRACT_replay.zip` not present; implemented directly from the self-contained §7 fixture and specification.

## Milestone Tracker

| Milestone | Status | Local Verification | Live Verification |
|---|---|---|---|
| M0 • Foundation | Done (installed) | Passed (`npm run verify`: `typecheck`, `lint` 0/0, `build`, asset check, `manifest:lint` + real `forge lint` **0 errors, 0 warnings**) | Registered in `subtract-2026`, deployed `development` **v2.3.0** (**Runs on Atlassian** eligible), installed on Jira + Confluence (7 scopes) |
| M1 • Core calculation | Done | Passed (G01–G15, 64 independent oracle masks, purity guardrail, provenance, time/DST, B&B vs exhaustive) | N/A (pure offline engine) |
| M2 • Interactive review | Done (globalPage loaded live) | Passed (7 Playwright E2E tests incl. 330→315, 45→rejected→60, G05/G06/G08/G09/G11/G15, Harbor constructed comparison, rename invariance, 2-context isolation, reload/reset) | Global page (`SUBTRACT - Jira`) loaded cleanly in Jira with landing view; `SUBTRACT Review` confirmed in `SUBTEST-4` Apps menu; interactive inside-iframe walkthrough remains manual |
| M3 • Live read | Done (local + contracts) | Passed (10 idempotent SQL migrations + transient retries, `ForgeJiraAdapter` contract tests for JQL search/bulkfetch/401/403/404/429/5xx, live capture integration tests) | Pending live Jira project test |
| M4 • Trial | Done (local + integration) | Passed (full state machine, CAS signer race, idempotent `commandId` & `effectKey`, crash-after-create `WRITE_UNCERTAIN` + indexing lag + reconcile, withdrawal, regional restore, late fallback, lazy expiry, scheduled sweep) | Pending live Jira trial test |
| M5 • Connected context | Done (menu verified live) | Passed (`ForgeConfluenceAdapter` ADF/storage extraction & version fidelity, `ForgeGraphAdapter` ≤25/page + HTTP 200 GraphQL errors + repeated cursor, owner-only confirmation integration tests, `contextMenu` surface E2E) | `SUBTEST` Confluence space + 2 linked pages created; `Price this request (Development)` confirmed in selection toolbar; interactive bind & Graph owner walkthrough remains manual |
| M6 • Agent and rule integration | Done (local + contracts) | Passed (`rovo:agent`, `rovo:mcp`, `action`, `automation:actionProvider` in manifest, `price_request` & `explain_gap` prompt-injection/auth/redaction contracts, Automation fail-safe `FULL` tests, `rovo=off` E2E) | Pending Rovo Studio MCP & live Automation rule test |
| M7 • Generalization and proof | Done (local) | Passed (HR transfer case unit + E2E, impact ledger unit + E2E, `axe-core` WCAG 2.0 A/AA light & dark, 320px/640px/1280px viewports, docs `INSTALL`/`TESTING`/`PILOT`/`PRIVACY`) | Pending supervised pilot |

## Decisions & Deviations from Plan

1. **Registered app ID & template:** `manifest.yml` now holds the registered `SUBTRACT` app ID (`ari:cloud:ecosystem::app/c536ed79-b9a3-4dd6-b896-e4dc56377519`) in `subtract-2026`. `manifest.template.yml` remains the unregistered placeholder template (`ari:cloud:ecosystem::app/00000000-0000-4000-8000-000000000000`) for clean re-registration.
2. **`app.rovo` metadata & 5 Jan 2027 deadline:** Added `app.rovo` (`tag: subtract`, 8 chars; `description`, 66 chars; `keywords: [reports, effort, handoff, review]`, 26 combined chars) to `manifest.yml` and `manifest.template.yml`. Atlassian's live `forge lint` validator accepts it with **0 errors, 0 warnings**, clearing the 5 Jan 2027 deployment deadline for `rovo:mcp`. Because bundled `@forge/manifest` `<= 13.11.x` omits `app.rovo` from its offline JSON schema, `scripts/lint-manifest.mjs` validates `app.rovo`'s own field constraints directly and strips it only from the cloned offline AJV input before running full `forge lint` on the untouched manifest.
3. **Forge CLI webpack bundler fixes (verified during `forge deploy`):**
   - Removed `"noEmit": true` from root `tsconfig.json` (replaced with `"outDir": "dist"`; `npm run typecheck` still runs `tsc --noEmit` explicitly) because Forge CLI's `ts-loader` reads root `tsconfig.json` directly and threw `TypeScript emitted no output`.
   - Removed `.js` extensions from relative TypeScript imports across 44 files in `src/` and `packages/` because Forge CLI's webpack configures `resolve.extensions` without `extensionAlias`. Extensionless relative imports work uniformly across `tsc` (`moduleResolution: "Bundler"`), Vitest, Vite, and Forge webpack.
4. **Offline manifest validation in `npm run manifest:lint`:** Forge CLI `16.1.0` `forge lint` calls Atlassian's remote API to verify `app.id` exists, rejecting unregistered placeholders. `scripts/lint-manifest.mjs` validates both `manifest.yml` and `manifest.reduced.yml` directly against the official `@forge/manifest` `manifest-schema.json` plus cross-reference and asset checks while placeholder ID is set, and runs full `forge lint --non-interactive` automatically once registered.
5. **Dynamic `@forge/bridge` import:** `@forge/bridge` eagerly calls `getCallBridge()` at module load and throws outside an Atlassian iframe. `static/review/src/bridge.ts` dynamically imports `@forge/bridge` only when `window.self !== window.top`, enabling seamless standalone `npm run dev:sample` and offline sample browsing during Forge SQL provisioning while using the real bridge inside Jira/Confluence.
6. **Parallel validation plan matching:** `completeParallel` and `proposeTrial` check `run.routineVersion === config.version && run.planKey === planKey && !run.hypothetical && run.frozen && run.comparison.allOverallPass` so a frozen validation run from an earlier independent period validly qualifies a subsequent trial cycle (whereas `planHash` remains strictly bound to the exact cycle for approval signatures).
7. **JSON-serializable `CoverageResult`:** `supportedFacts`, `historyCoveredScopes`, `witnessByRequirement`, and `replyRequiredScopes` use plain JSON objects/arrays rather than `Map`/`Set` so Forge Bridge and Forge SQL round-trips preserve every field identically.
8. **Deferred inner-loop `planHash` & `price()` close-flag caching:** `choose()` skips SHA-256 hashing on dominated candidates and hydrates hashes only on returned plans; `price()` reuses solved models across identical `isClose` periods when base/proposed inputs match.
9. **Reduced-scope manifest isolation:** `scripts/generate-reduced-manifest.mjs` resets `app.id` to the placeholder UUIDv4 when writing gitignored `manifest.reduced.yml`, preventing accidental deployment over the registered 7-scope app ID.
10. **Live-install runtime fixes (`v2.1.0` → `v2.3.0`):**
    - **Async Events v2/v3 consumer (`v2.2.0`):** `@forge/events` `3.0.13` returned `400 Bad Request` on `Queue.push` when `consumer` used legacy v1 `resolver:` syntax. Migrated both `consumer` modules in `manifest.yml` and `manifest.template.yml` to direct `function:` handlers (`migrationConsumer`, `computeConsumer` reading `event.body` with `timeoutSeconds: 120`).
    - **Concurrency key & multi-app tenant normalization (`v2.1.0`):** Sanitized `concurrency.key` to `^[a-zA-Z0-9_-]{1,64}$` in `src/adapters/forge/queue.ts` (using `'migrations'`), normalized `installationId` across Jira and Confluence invocations on the same site via `cloudId` in `src/handlers/runtime.ts`, added non-fatal direct `runMigrations` fallback + redacted structured logs, bumped Forge bridge `getContext()` timeout from 1.2 s to 5 s, and added `tests/contracts/runtime-queue.test.ts`.
    - **2027 live-mode dates & page version (`v2.3.0`):** Anchored `'2026-11-06'` / `v7` strictly to `SAMPLE` mode while `LIVE` mode uses the active period date (supporting Jan/Feb 2027 rollover) and the resolved Confluence page version.
11. **Live walkthrough fixes (`v2.4.0` → `v2.18.0`, 2026-12-18; results in `docs/TESTING.md` §4):**
    - **Forge SQL `LIMIT ?`:** Forge SQL rejected a bound `LIMIT` placeholder (`SQL_EXECUTION_ERROR`), so every live `createRoutine`/`openReview` returned `INTERNAL_ERROR`. `listAuditEvents` now inlines a clamped integer (`clampLimit`). Unexpected errors now log redacted diagnostics (`describeUnexpectedError`: error name/code, HTTP status, trace ID, leading SQL text only, scrubbed message and stack; no params, IDs, or emails).
    - **Live capture UI:** the live review had no way to call `capturePage`. Added `LiveCapturePanel` (capture / refresh, `continueCapture` paging, captured items, date-change and blocked sets). The period is the one whose window contains now.
    - **Bulk changelog omissions:** live `POST /rest/api/3/changelog/bulkfetch` omits issues with no matching edits, which were counted as missing (snapshot `INCOMPLETE`). Absent issues on the final page are now verified zero-edit.
    - **Placeholder actor:** the live setup form's `self` placeholder was never bound to the signed-in account, so field-origin confirmation and scoped replies were impossible. `createRoutine` now rebinds `self` everywhere (`bindPlaceholderActor`), and the creator owns the default scope.
    - **Confluence context menu:** it always rendered the sample (`v7`, `2026-11-06`). It now opens the user's most recently updated live routine (with a picker) and offers Teamwork Graph discovery plus owner-only confirmation.
    - **Teamwork Graph:** queries used a non-existent `graphStore` wrapper and old type names. They now use the curated root fields and the `ConfluencePage` / `AtlassianUser` / `JiraWorkItem` types from the live SDL, `company_operation` operation names (`subtract_…`), and no edge `cursor` (the live API returned null for it). The page owner comes from the page node.
    - **Parallel validation start:** **Propose trial** required approval-ready evidence even for parallel validation, which is how evidence gets collected. Parallel proposals are now allowed when a plan exists.
    - **Routine titles visible to non-participants (`v2.19.0`):** `listRoutines` returned every live routine in the installation. It now returns only routines where the caller is a participant (`tests/integration/authorization.test.ts`).
    - **Automation action configuration (`v2.20.0`–`v2.21.0`):** the action's config form never called `view.submit()`, so Automation could not save its inputs, and the action module had no `resolver`, so the form could not reach the backend. The form now lists the user's live routines and scopes, submits declared inputs on change and on `AUTOMATION_ACTION_SUBMIT`, and the module declares `resolver: subtract-resolver` (both manifests). Action handlers accept inputs at the top level or under `payload`, and log input key names only.
    - **Project-specific issue types and auto-filled fields:** staging used issue type `10001` (absent in the team-managed project) and treated `reporter` (auto-filled by Jira) as unsupported. `getCreateMeta` resolves the project's own Task type, and required fields with defaults or `reporter` no longer block creation.

## Command Log (2026-12-17)

| Command | Result |
|---|---|
| `npm install` | Passed (333 packages, `package-lock.json` created) |
| `npm run verify` | **Passed** (34s total): `typecheck` 0 errors; `lint` 0 errors / 0 warnings; `vitest` **15/15 files, 75/75 tests** (6.43s); `build` + asset check (3 relative refs); `manifest:reduced` (4 scopes); `manifest:lint` (7 & 4 scopes validated against official `@forge/manifest` schema); `playwright` **7/7 tests** (13.8s, 0 serious/critical `axe-core` violations in light & dark) |
| `node scripts/sandbox-seed.mjs` | Passed (dry-run preview only; 0 Jira writes) |
| `node scripts/test-site.mjs` | Passed guard check (exited 2: `ATLASSIAN_TEST_SITE` unset) |
| `npx esbuild src/index.ts --bundle --platform=node --target=node24 --format=cjs` | Passed (verifies workspace imports resolve for Forge bundler) |
| `forge whoami` | Verified CLI auth present (no tenant commands executed) |

| `forge developer-spaces create subtract-2026 --non-interactive --json` | **Passed** — created `3abe0f96-f2b1-4f5b-8ebd-559dd33b71fb` |
| `forge register SUBTRACT --developer-space-id 3abe0f96-f2b1-4f5b-8ebd-559dd33b71fb --accept-terms --non-interactive` | **Passed** — registered `ari:cloud:ecosystem::app/c536ed79-b9a3-4dd6-b896-e4dc56377519` (`development`, `staging`, `production`) |
| `forge lint --non-interactive` | **Passed** (exit 0) — **0 errors, 1 warning** (`app.rovo` required before 5 Jan 2027 for `rovo:mcp`) |
| `forge deploy --environment development --non-interactive` | **Passed** — deployed version **`2.0.0`**; eligible for **Runs on Atlassian** (0 installations) |
| Post-bundler-fix `npm run typecheck && npm run lint && npm test && npm run build && npm run manifest:reduced && npm run manifest:lint && npm run test:e2e` | **Passed** — `typecheck` 0 errors; `lint` 0 errors / 0 warnings; `vitest` **15/15 files, 75/75 tests** (6.47s); `build` + 3 relative asset refs (1.44s); `manifest:reduced` (4 scopes, placeholder `app.id`); `manifest:lint` (schema + real `forge lint`, 0 errors / 1 warning); `playwright` **7/7 tests** (14.5s) |

| `forge install` (Jira + Confluence, `development`, 7 scopes) | **Passed** — installation `17bdbf4a-f485-4a54-aba9-1de9123ac1aa` (`Up-to-date`, major v2) on authorized Forge demo site |
| `forge logs` (2026-12-18) | Caught `Queue.push` `400 Bad Request` on v2.0.0; direct migration fallback ran at `13:20:12Z`; **0 new errors** logged across subsequent 20+ min and after v2.2.0 consumer fix |
| `npm run test:site` (with gitignored `.env`) | **Passed** — allowlist & `SUBTEST` guard verified |
| `npm run verify && forge deploy --environment development --non-interactive` (2026-12-18) | **Passed** (exit 0) — `typecheck` 0 errors; `lint` 0/0; `vitest` **16/16 files, 77/77 tests**; `build` + 3 relative asset refs; `manifest:reduced` (4 scopes, placeholder `app.id`); `manifest:lint` + real `forge lint` **`No issues found.`** (0 errors, **0 warnings**); `playwright` **7/7 tests** (14.4 s); deployed **`2.3.0`** (**Runs on Atlassian** eligible) |

| `npm run verify` + `forge deploy --environment development` (2026-12-18, live walkthrough) | **Passed** — `vitest` **16/16 files, 78/78 tests**; `build` + 3 relative asset refs; `forge lint` **`No issues found.`**; `playwright` **7/7**; deployed through **`2.18.0`** |

## Remaining Live Checks

The 5-step walkthrough in `docs/TESTING.md` §3 was run live on 2026-12-18 (see §4 there), including restricted-user visibility and a linked follow-up. Still not observed live:
- Real trial expiry after `2026-12-25 17:00 UTC` (the clock must not be altered).
- Rovo Studio MCP, and a `SKIP` output (one-scope live routines only produce `CHECK`). Rovo chat with the SUBTRACT Reviewer agent and a real Automation rule in `SUBTEST` were verified live on 2026-12-18.
- Run `npm ci` + `npm run verify` on Node 24 LTS before any production/Marketplace release (and upgrade `@forge/cli` when ready).
- Run a supervised pilot (if desired) per `docs/PILOT.md` before quoting any measured outcomes.
