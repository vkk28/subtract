# Verification guide

Use Node 24 and the committed lockfile. Run from the SUBTRACT root in an isolated checkout.

```sh
npm ci
npx playwright install chromium
npm run verify
```

The wrapper selects an unused loopback port and refuses an existing server. With the registered SUBTRACT app and authenticated Forge CLI, run `npm run verify:full` to add Forge lint. Neither gate installs an app. To refresh the three synthetic README images run `SUBTRACT_CAPTURE=1 npm run test:e2e -- -g A09` and inspect the changes.

## Evidence for the release

22 December 2026 · [release source and CI](BUILD_STATUS.md) · [test-to-feature map](../PROGRESS.md)

| Role and precondition | Expected | Observed | Status |
|---|---|---|---|
| Developer, Node 24 and locked dependencies | Typecheck, lint, unit, acceptance, contract, integration, regression, build, asset and manifest gates succeed | 171 Vitest tests (33 files), 46 Chromium tests, both audits 0 vulnerabilities, authenticated Forge lint 0 issues | Local & CI pass |
| Acceptance suites (`a1`–`a5`, `cross-surface-parity`, `adjudication-recovery-migrations`, `brand-assets`) | Dec 4 Harbor/Beacon, Nov 1,320/565/490/+75/+90/1,240, 3-group variants (210/35/190/295/20/55), oracle vs 40 seeded instances, 151×26 security redaction, ADD/REPLACE/all parity, migrations 001–019 & append-only adjudications, SHA-256 brand assets | All passed in CI run `51079745831` | Local & CI pass |
| Continuous multi-session browser journey ([`journey.spec.ts`](../tests/e2e/journey.spec.ts)) | Separate contexts for Lead, Moss, Slate, Coral, Examiner, Outsider on SQLite store: draft isolation, 3-group setup, capture, blind evaluator, Decision Record, concern pause, `STALE_REVISION`, duplicate sweeps, shared-step link | Passed inside 46/46 Chromium suite (simulated Forge host transport only) | Local & CI pass |
| Coordinator, producer and evaluator on local ports | Unvalidated work stays original, exact evidence permits progression, stale authority fails | [Regression suite](../tests/regression) and [lifecycle](../tests/integration/trial-lifecycle.test.ts) exercise service commands | Local pass |
| Two simulated identities with a shared store | Draft survives reload and remains private | [Browser test](../tests/e2e/shared.spec.ts) resumes a named draft only as creator | Local pass |
| Three producers and a coordinator, simulated Jira | Create from scratch, confirm origins, compare calendar, capture three cases | 210 today, 35 ordinary, 190 close, 295 for November. Draft alternatives 20 and 55. Three captured. Previewed and imported seven Jira fixture minutes. Verified savings stayed withheld | Local pass |
| Synthetic reviewer, Chromium | Recover Harbor without changing Beacon, see break-even reverse | [Browser assertions](../tests/e2e/review.spec.ts), light/dark, axe and narrow widths | Local pass |
| Coordinator, 151 × 26 and 1,001 × 8, local Jira adapter | Review fits [Forge response limit](https://developer.atlassian.com/platform/forge/limits-invocation/) and last issue remains reachable | 2,734 and 1,366 KiB respectively, last page retrieved. Earlier payloads were 5,376,679 and 6,679,101 bytes | Local pass |
| Contributor, full manifest | Authenticated Forge lint returns no issues | CLI accepted eight scopes. Reduced five-scope schema validated offline | Pass for lint only |
| Non-contributor administrator, fresh isolated site, production 2.1.0 | Install Jira alone, wait for storage, open sample, create a live review | Installation succeeded. Sample recovered Harbor while provisioning. Restored saved group and Labels mapping after reload, created a review, captured one empty Jira page | Pass |
| Same administrator and site | Add Confluence without replacing Jira | Installer confirmed success. Forge listed both products on major 2 | Pass for installation only |
| Site administrator, production 2.2.0 | Open the captured Jira task and compare a Confluence selection | Correct group and original work. Matched page version and one requirement changed in preview. [Receipt](BUILD_STATUS.md) | Pass for these surfaces |
| Administrator, production 2.2.0 | Leave a parallel cycle unopened after its deadline | One scheduler expiry, original work retained. Graph suggested one linked page. Automation preview returned FULL | [Bounded checks](BUILD_STATUS.md) |
| Administrator, production 2.3.0 | Round-trip a requirement ID and missing anchor over MCP | Two choices, three successful schedule previews and a CHECK explanation. Exposure restored to Disabled | [Pass for MCP](BUILD_STATUS.md) |
| Separate business teams | Comparable time and independently verified actions | No participants or measurements | Pending |

The browser host double replaces only the Forge bridge in the test context. The full multi-owner lifecycle is covered in parts by service tests. A continuous browser journey from setup through restoration remains open. Local volume checks measure serialized responses, excluding hosted latency, SQL limits, throttling and large individual field values.

## Built sample measurements

On 22 December 2026 (production 2.4.0 build, commit `21d701b`), Node 24.24.0 and local headless Chromium ran the production assets with the synthetic eight-Friday sample. After `npm run build`, run `node scripts/measure-sample.mjs`. Each pair uses a fresh context followed by a second page in that context. Times are medians of three pairs, from navigation to a visible control. These timings exclude Atlassian hosting, bridge and product latency.

| Local path | Cold ms | Warm ms | Entry JS (raw / gzip) | Total JS (raw / gzip) |
|---|---:|---:|---:|---:|
| Workspace to Decisions button | 512 | 337 | 936,967 / 273,899 | 986,254 / 289,873 |
| Issue panel to Open review | 1,378 | 1,076 | 941,910 / 275,774 | 941,910 / 275,774 |
| Workspace click-to-change response | 30 | 27 | 936,967 / 273,899 | 986,254 / 289,873 |

One in-memory capture run measured 8 ms for 151 issues over one week (780 KiB), 8 ms over 26 weeks (3,227 KiB, under the 3,500 KB budget after trimming redundant `policyReplay` fields on paged views), and 27 ms for 1,001 issues over eight weeks (1,518 KiB). Repeat the [volume tests](../tests/regression/capture-budget.test.ts) to check the payloads. Hosted capture, recovery latency and long-history SQL throughput still require live measurements.

## Clean-site verification checklist

Record app version, environment, source commit, UTC timestamp, role, expected and actual outcome and redacted evidence for each line. Use a dedicated SUBTRACT site, project, space, accounts and rule. A hostname allowlist alone cannot establish ownership. Keep the original routine running until all necessary approvals are current.

1. Follow [installation](INSTALL.md). Test Jira alone if offered, then optional Confluence. Check migrations through 017, first open, sample reset, restricted visibility, upgrade and interrupted retry.
2. Create three new groups from mapped Jira fields. Save and resume a draft. Exercise overlapping, unmapped and restricted issues, multi-page capture and continuation. Resolve distinct producers, coordinator, recipient, evaluator, Finance and backup. Have owners confirm their own dependencies.
3. Reproduce the three-group design with 210 minutes today, 35 ordinary, 190 close and 295 across four dates. Change dependencies to reach 20 and 55. Shuffle names and order. Include a case where current work wins.
4. Freeze before answering. Check that the evaluator receives no predictions. Reject an early seal. Include an explicit quiet week, a reversed move and close. Record a miss, block approval, repair and validate against new dates. Reject stale signatures.
5. Preview, stage and read back Jira actions for one later date. Activate, correct a response, assign and acknowledge follow-up. Withdraw one owner, restore only affected groups, fail a shared dependency, check unrelated work. Simulate slow and conflicting clients and unconfirmed Jira writes. Observe genuine expiry without changing a clock. Repeat recovery and inspect the next cycle for duplicates and accurate history.
6. Verify the permitted page passage, bounded Graph links, Rovo and MCP reads, and a dedicated log-only Automation rule in FULL, CHECK and SKIP. Repeat with access revoked and optional products absent. Compare real payloads and timings against both volume fixtures. Retire only disposable records recorded in the test ledger.

### Historical context

On 18 December the development walkthrough through 2.21.0 recorded seeded Jira work, a restricted second user and manual Automation output FULL → CHECK → FULL. Those results predate this release and supply no evidence of production installation or measured savings.
