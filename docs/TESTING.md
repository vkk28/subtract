# Verification guide

Use Node 24 and the committed lockfile. Run from the SUBTRACT root in an isolated checkout.

```sh
npm ci
npx playwright install chromium
npm run verify
```

The wrapper selects an unused loopback port and refuses an existing server. With the registered SUBTRACT app and authenticated Forge CLI, run `npm run verify:full` to add Forge lint. Neither gate installs an app. To refresh the three synthetic README images run `SUBTRACT_CAPTURE=1 npm run test:e2e -- -g A09` and inspect the changes.

## Evidence for the release

20 December 2026 · [application source 2f81c58](https://github.com/vkk28/subtract/commit/2f81c5834eace70af88ee9e3f77a06ebeadcddf8) · [release and CI](BUILD_STATUS.md) · [test-to-feature map](../PROGRESS.md)

| Role and precondition | Expected | Observed | Status |
|---|---|---|---|
| Developer, Node 24 and locked dependencies | Typecheck, lint, unit, integration, contract, build, asset and manifest gates succeed | See release counts and CI | Local pass |
| Coordinator, producer and evaluator on local ports | Unvalidated work stays original, exact evidence permits progression, stale authority fails | [Regression suite](../tests/regression) and [lifecycle](../tests/integration/trial-lifecycle.test.ts) exercise service commands | Local pass |
| Two simulated identities with a shared store | Draft survives reload and remains private | [Browser test](../tests/e2e/shared.spec.ts) resumes a named draft only as creator | Local pass |
| Three producers and a coordinator, simulated Jira | Create from scratch, confirm origins, compare calendar, capture three cases | 210 today, 35 ordinary, 190 close, 295 for November. Draft alternatives 20 and 55. Three captured | Local pass |
| Synthetic reviewer, Chromium | Recover Harbor without changing Beacon, see break-even reverse | [Browser assertions](../tests/e2e/review.spec.ts), light/dark, axe and narrow widths | Local pass |
| Coordinator, 151 × 26 and 1,001 × 8, local Jira adapter | Review fits [Forge response limit](https://developer.atlassian.com/platform/forge/limits-invocation/) and last issue remains reachable | 2,737 and 1,367 KiB respectively, last page retrieved. Earlier payloads were 5,376,679 and 6,679,101 bytes | Local pass |
| Contributor, full manifest | Authenticated Forge lint returns no issues | CLI accepted eight scopes. Reduced five-scope schema validated offline | Pass for lint only |
| Independent admin with new Jira site | Install, migrate, open sample and create live routine | No independent site or account supplied | Pending |
| Separate business teams | Comparable time and independently verified actions | No participants or measurements | Pending |

The browser host double replaces only the Forge bridge in the test context. The full multi-owner lifecycle is covered in parts by service tests. A continuous browser journey from setup through restoration remains open. Local volume checks measure serialized responses, excluding hosted latency, SQL limits, throttling and large individual field values.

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
