# SUBTRACT verification map

21 December 2026 · [Release record](docs/BUILD_STATUS.md) · [Test procedure](docs/TESTING.md)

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
| 15 · Release | ✓ [Production sharing and independent installation](docs/BUILD_STATUS.md) · [operations](docs/INSTALL.md) | Major scope upgrade |
| 16 · README | [Walkthrough](README.md) and screenshots from A09 | Actual pilot evidence remains absent |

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
