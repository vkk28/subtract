# Release record

**20 December 2026 · Forge production 2.0.0 · full manifest**

[Application merge 2f81c58](https://github.com/vkk28/subtract/commit/2f81c5834eace70af88ee9e3f77a06ebeadcddf8) has the same Git tree as the [tested PR head](https://github.com/vkk28/subtract/commit/454a48ec0482d14ef89f6456a56144d67aaed2ef). The follow-up verification and documentation change adds one browser test. It changes no deployed modules.

| Check | Preconditions and operator | Expected | Observed |
|---|---|---|---|
| Local release | Contributor, Node 24.24.0, lockfile, dedicated Chromium | Tests, build, assets, schema and authenticated lint pass | Pass · 152 tests in 24 Vitest files, 38 Playwright tests, Forge CLI 16.2.0 reported no issues |
| Expanded verification | Same code plus shared-site browser journey | Three producers answer separately and calendar matches the design | Pass · 152 Vitest and 39 Playwright, including synthetic capture and pricing |
| GitHub | Node 24 clean CI install | Verify before merge and rerun on main | [PR checks passed](https://github.com/vkk28/subtract/actions/runs/50673589883) · [main passed](https://github.com/vkk28/subtract/actions/runs/50673940749) |
| Forge production | App contributor, registered SUBTRACT, full build | Package and deploy | Pass · CLI reported 2.0.0, deploy history returned production major 2, Success at 20:09:58 UTC |
| Existing development | Read-only app installation listing | Identify upgrade status | Development major 3 reported up to date. Earlier record identifies 3.0.0. No development redeployment or site changes |
| Distribution | Fresh session at app-specific console link | Verify products, licensing, Marketplace status and sharing | Pending · redirected to Atlassian login. CLI deployment access did not establish a console session |
| Independent install | Non-contributor organization admin and clean isolated site | Jira-only if offered, then Confluence, upgrade, SQL and complete live journey | Pending · no production installation in listing. Existing site exclusivity unverified. Account-level provisioning can reuse a site. No safe independent tenant or separate admin was available |
| Business outcomes | Two consenting teams, matched actuals and blinded references | Record signed outcome and full effort | Pending · no participants, no measured savings |

## Operational limits

- Protect the original workflow on a new installation until the [clean-site checks](TESTING.md) pass. A deployment is insufficient evidence of sharing or installation. The reduced manifest passed offline validation only. No reduced variant was registered or judged.
- Local tests exercise individual transitions, role projections, recovery, command races and simulated adapters. The entire journey through live product permissions, multi-account approvals, SQL, Graph pagination, real scheduled expiry, Rovo, MCP and Automation remains unverified on this release.
- Independent scoring rejects duplicate seals. A complete correction and adjudication history is still needed. The replacement gate uses a conservative one-day lead time and captured changes. Event timing alone cannot establish that an edit happened at the business commitment. Test a genuine monitored period before depending on it.
- Shared-task economics and confirmations have local tests. Do not rely on atomic withdrawal across multiple routines. Worklog imports require manual reconciliation for edits and deletions. Historical independently verified savings remain withheld.
- Last observed older sandbox checks on 18 December through development 2.21.0 included restricted access, seeded tasks and a manual Automation rule. See the [testing history](TESTING.md). Those checks do not transfer to 2.0.0 production.

Use the [install and recovery guide](INSTALL.md), [privacy review](PRIVACY.md), [worksheet](PILOT.md) and [traceability map](../PROGRESS.md). Preserve the reviewed source and follow the [Codegeist rules](https://codegeist2026.devpost.com/rules) for any submission changes.
