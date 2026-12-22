# Subtract verification map

22 December 2026 · [Release record](docs/BUILD_STATUS.md) · [Test procedure](docs/TESTING.md)

A check marks the named local observation only. The Forge deployment, installation by a non-contributor and measured business outcomes have separate evidence requirements. The [original brief](SUBTRACT_CODEGEIST_2026_IMPLEMENTATION.md) sets the broader goals.

| Section | Implementation and local evidence | Outstanding proof |
|---|---|---|
| 1 · Scope | ✓ Node 24, fresh loopback ports, dedicated cloud tenant | Additional test identities |
| 2 · Regressions | ✓ [R01–R11](tests/regression/r01-r11.test.ts) and cases below | Multi-account replay |
| 3 · Boundaries | ✓ `src/application/auth.ts`, [authorization](tests/integration/authorization.test.ts) | Product permission changes |
| 4 · Capture and retention | ✓ `capture.ts`, `jobs.ts`, [volume](tests/regression/capture-budget.test.ts), [retention](tests/regression/connected-flows.test.ts) | Real SQL retries and revocation between pages |
| 5 · Calculation | ✓ [engine](packages/engine/src), [unit tests](tests/unit) including HR and optimizer | New team inputs |
| 6 · Setup | ✓ [wizard](static/review/src/components/SetupWizard.tsx), [two contexts](tests/e2e/shared.spec.ts) save, resume, create three groups and confirm as producers | Site identities |
| 7 · Decisions | ✓ [DecisionScreen](static/review/src/components/DecisionScreen.tsx), [Harbor](tests/e2e/review.spec.ts) | Unfamiliar production data |
| 8 · Presentation | ✓ Same browser suite, narrow widths, motion, themes and axe | Additional hosted screen sizes |
| 9 · Validation | ✓ [validation](src/application/validation.ts), [release cases](tests/regression/release.test.ts) | Prospective independent study |
| 10 · Execution | ✓ [service](src/application/service.ts), [lifecycle](tests/integration/trial-lifecycle.test.ts), [persistence](tests/integration/persistence.test.ts) | Active reduction recovery, duplicate delivery and uncertain writes after [parallel expiry](docs/BUILD_STATUS.md) |
| 11 · Outcomes | ✓ [Closed cycle](src/application/outcomes.ts), [versioned worklog tests](tests/regression/worklog.test.ts), [withholding](tests/unit/engine-impact.test.ts) | Independent live scoring and paired pilot |
| 12 · Wording | ✓ [extensions](src/application/extensions.ts), [connected flows](tests/regression/connected-flows.test.ts) | Page changes and pagination after [one Graph match](docs/BUILD_STATUS.md) |
| 13 · Last dependency | ✓ [replacement](tests/regression/replace-at-source.test.ts) rejects invented evidence | Real source timing and separate monitored cycle |
| 14 · Reuse | ✓ [shared work](tests/regression/release.test.ts), [reminders](tests/regression/connected-flows.test.ts) | Cross-routine recovery under concurrency |
| 15 · Release | ✓ [Production 2.4.0, Developer Console Subtract brand + avatar, live Jira global/issue-panel verification, and independent installation](docs/BUILD_STATUS.md) · [operations](docs/INSTALL.md) | Live write-side Decision Record smoke, Confluence 2.4.0 re-check, Rovo Chat, and major scope upgrade |
| 16 · README | ✓ [Walkthrough](README.md), canonical Subtract mark, refreshed A09 screenshots, MCP skill | Actual pilot evidence remains absent |

## Acceptance & podium additions (22 December 2026)

| Suite | Coverage | Result |
|---|---|---|
| [A1 Dec 4](tests/acceptance/a1-commercial-dec4.test.ts) | 45m drops Harbor/keeps Beacon, 60m restores Harbor, missing reply ≠ negative, close 310m, 7/8 vs 8/8 vs 6/8 vs 8/8 | ✓ Pass |
| [A2 November](tests/acceptance/a2-november-pricing.test.ts) | 1,320 / 565 / 490 / +75 tie / +90 manual wins by 15 / weekly full 1,240 (`ADD` & `REPLACE`) | ✓ Pass |
| [A3 3-group variants](tests/acceptance/a3-three-group-variants.test.ts) | 210 / 35 / 190 / 295 / 20 / 55, renamed/reordered, `STATUS_ONLY`, 5th group, reversed, quiet, no-reduction | ✓ Pass |
| [A4 Oracle & properties](tests/acceptance/a4-property-oracle.test.ts) | 40 seeded random instances vs `exhaustiveOracleChoose`, invariance, monotonicity, DST, bounded search | ✓ Pass |
| [A5 Scale & security](tests/acceptance/a5-scale-security.test.ts) | `151×26` paged retrieval + byte budget, blind evaluator/scoped owner/outsider redaction across records & endpoints | ✓ Pass |
| [Cross-surface parity](tests/contracts/cross-surface-parity.test.ts) | UI `previewWording`, MCP, Rovo exact parity (`ADD`/`REPLACE`), human labels, `group: "all"`, sanitization, page revocation | ✓ Pass |
| [Migrations 018–019 & sweeps](tests/integration/adjudication-recovery-migrations.test.ts) | SQLite `001`–`019`, non-superseded decision snapshots, append-only adjudications, idempotent sweep dedup | ✓ Pass |
| [Brand assets](tests/regression/brand-assets.test.ts) | SHA-256 master equality, required colors, absence of legacy checkmark path | ✓ Pass |
| [Multi-session journey](tests/e2e/journey.spec.ts) | Continuous browser contexts across roles, capture, blind eval, Decision Record, `STALE_REVISION`, sweeps, shared-step link | ✓ Pass |

## Regression observations

Unless linked separately, see [release.test.ts](tests/regression/release.test.ts). These observations use local adapters.

| Case | Path | Result |
|---|---|---|
| A01 | validation, service, Automation | ✓ No validation keeps FULL |
| A02 | review-read, validation | ✓ Blind response hides predicted cases, orphan and incomplete seals rejected |
| A03 | service | ✓ Close override and contradictory dates rejected |
| A04 | validation | ✓ Wednesday resolves to scheduled Friday |
| A05 | service | ✓ Parallel cannot close as completed |
| A06 | [impact tests](tests/unit/engine-impact.test.ts) | ✓ Mismatched effort cannot support verified savings |
| A07 | extensions | ✓ One shared charge, no retirement on partial consent |
| A08 | review-read | ✓ Producer response omits unrelated subjects and private effort |
| A09 | [browser](tests/e2e/review.spec.ts) | ✓ Same calendar, Harbor recovered, 90 minutes reverses advantage |
| A10 | [capture budget](tests/regression/capture-budget.test.ts) | ✓ 151 × 26 and 1,001 × 8 fit and final detail loads |
