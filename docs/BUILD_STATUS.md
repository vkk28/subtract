# Release record

## Forge production 2.4.0 · 22 December 2026

[Application merge 21d701b](https://github.com/vkk28/subtract/commit/21d701b) (`PR #10`) merged `codex/subtract-podium` (`9447218`). [Main CI](https://github.com/vkk28/subtract/actions/runs/51079745831) passed (`verify`, 4m0s).

- **Local release gate (Node v24.24.0 / npm 11.21.3):** Clean `npm ci`, `npm audit --omit=dev` (0 vulnerabilities), `npm audit` (0 vulnerabilities), `npm run guard:isolation` (passed), `npm run typecheck` (0 errors), `npm run lint` (0 errors), **171 Vitest tests across 33 files** (including `cross-surface-parity`, `a1`–`a5`, `adjudication-recovery-migrations`, `brand-assets`), **46 Chromium Playwright tests** (including `journey.spec.ts`, WCAG 2A/2AA axe light/dark, 320–1280px, 200% zoom, brand checks, WhatIf presets/Undo/Redo/branches, SandboxBuilder, RecoveryRehearsal, DecisionRecordModal), and authenticated **`forge lint`** (`No issues found.`).
- **Deploy & scope integrity:** Minor upgrade **`2.4.0`** deployed to Forge `production` (`ari:cloud:ecosystem::app/c536ed79-b9a3-4dd6-b896-e4dc56377519`), Eligible for Runs on Atlassian, zero scope changes (all 8 scopes unchanged, major version `2` preserved, distribution link preserved, demo slot untouched). `forge install list` confirmed `subtract-proof-2811.atlassian.net` (Jira required + Confluence) is Version `2`, `Up-to-date`.
- **Developer Console branding (directly verified after reload):** App Name updated from `"SUBTRACT"` to exact mixed-case **`Subtract`**; App Avatar updated from default orange `"S"` square to **`brand/subtract-512.png`** (white-minus indigo/mint mark).
- **Live proof-site verification (production `2.4.0` on `subtract-proof-2811.atlassian.net`, 22 December 2026):**
  - **Jira sidebar & global page:** Displays exact mixed-case **`Subtract`** with the new white-minus indigo/mint icon in both Jira navigation and the embedded Custom UI header. Multi-review selector shows `Choose a review…`. Both existing live reviews persisted cleanly across the `2.3.0 → 2.4.0` minor upgrade (`My work 2`).
  - **Decision & Validation tabs:** `SUBTRACT Friday verification` rendered the `Per-date policy` badge, `CLOSE PROPOSAL · 25 MIN`, `2026-12-25` close chip, `Fragility & fallback check before approval` (`FRAGILE TO SINGLE FAULT`, check gate `2026-12-25 15:20 UTC`, latest fallback `2026-12-25 15:35 UTC`), `Open decision record`, and `5 · Append-only adjudication & discrepancy log` with zero errors (confirming migrations `001`–`019` ready on live Forge SQL MySQL).
  - **Jira issue panel (`SRV-1` → `Subtract Review`):** Displays the new `Subtract` icon and mixed-case label, lists both matching reviews, and opening `SUBTRACT Friday verification` reports `do the original work.` with unconfirmed `duedate` origin controls.
  - **Remaining live checks:** Write-side smoke test of creating/reopening a live Decision Record row, Confluence `ADD`/`REPLACE` context menu re-check on `2.4.0`, and Rovo Chat remain unverified.

## Forge production 2.3.0 · 21 December 2026

[Application merge e6141ca](https://github.com/vkk28/subtract/commit/e6141ca64c3299783cde122eab1ad1349d23ae99) matched the tested tree. [PR checks](https://github.com/vkk28/subtract/actions/runs/50823172011) · [Main checks](https://github.com/vkk28/subtract/actions/runs/50823887216)

The local release gate passed 155 Vitest checks, 39 Chromium tests and authenticated Forge lint. The administrator saw version 2.3.0 on the independent site. No scope or dependency changes.

**Hosted MCP retest.** The client listed exactly two tools. Given the review name and a 25 December start, `price_request` now offered blocked items and date changes separately. Returning the date-change ID prompted for the missing biweekly anchor. The anchored request, explicit dates (25 December and 8 January) and month-end request each returned OK for four cycles and one requirement. `explain_gap` resolved the named group and returned CHECK. The client disconnected and the administrator verified exposure was Disabled again.

**How to interpret 100 → 100.** MCP priced an additional request while retaining weekly work. The Confluence preview below replaced the schedule and modeled 100 → 55. Neither calculation measured savings or changed a commitment.

## Hosted checks on 21 December 2026

One administrator used a dedicated production installation with synthetic data. These checks exercise the integration boundaries and do not establish team outcomes.

| Surface | What happened | Limit |
|---|---|---|
| Scheduler, 2.2.0 | A parallel trial started at 09:07:31 UTC with zero signatures and a 09:12 deadline. The audit showed a single `EXPIRE_TRIAL` by `system:scheduler` at 09:15:50. Hours later there was one expired cycle and the producer still had the original work. | No work was suppressed. Recovery of an active reduction and retries after partial writes need separate tests. |
| Teamwork Graph, 2.2.0 | A second Confluence page linked to the weekly template. Selecting “weekly” and choosing **Find related work** returned one suggestion. The matching template appeared in Jira under **Wording**. | Left unconfirmed. One link does not exercise pagination or revocation. |
| Automation, 2.2.0 | **Test smart value output** returned FULL for 25 December without an approved reduction. The saved review, group and date survived a reload. | Manual trigger draft stayed disabled. No live execution. |
| MCP, 2.2.0 | OAuth exposed exactly `price_request` and `explain_gap`. The latter explained a CHECK. The former asked which request to price but offered zero choices for unbound Jira requirements. | [Fix and regression test](https://github.com/vkk28/subtract/pull/8) |
| Rovo Chat | No launcher appeared in Jira or Confluence. The site administrator saw an empty Rovo blocklist and zero agents. | Shared action tests and MCP calls do not verify agent selection or conversation in Chat. |

## Forge production 2.2.0 · 21 December 2026

[Application merge 5e006f8](https://github.com/vkk28/subtract/commit/5e006f87f6e87fb078a548d380a2a845747c9986) has the same tree as [tested head 79d36b3](https://github.com/vkk28/subtract/commit/79d36b3279197458e855bc7774de626bee29b80e). [Pull request CI](https://github.com/vkk28/subtract/actions/runs/50705923291) · [Main CI](https://github.com/vkk28/subtract/actions/runs/50706291958)

| Check and operator | Expected | Observed |
|---|---|---|
| Contributor, clean Node 24.24.0 install | Verify dependencies, tests, assets and Forge lint | Passed 154 Vitest checks across 25 files and 39 Chromium tests. Both npm audits reported zero vulnerabilities. Forge CLI 16.2.0 reported no issues |
| Contributor, full eight-scope build | Deploy the tested source without changing permissions | CLI reported production 2.2.0. Forge listed Jira and Confluence together on the dedicated installation, major 2 up to date |
| Administrator, existing 2.1.0 review | Check minor update and a labeled synthetic Jira task | Review persisted. One issue page and one changelog page produced one case with zero changes at 01:17:52 UTC. The published snapshot replaced the empty one |
| Coordinator, same issue and no worklogs | Preview the weekly interval and withhold savings | Preview returned zero minutes and zero restricted entries. No import submitted. Observed effort remained unrecorded and verified results withheld |

## Connected surfaces · 21 December 2026, 08:47 UTC

The same non-contributor site administrator used production 2.2.0 after [documentation merge 8b157f2](https://github.com/vkk28/subtract/actions/runs/50762550237). The deployed application tree is unchanged.

| Scope | Expected | Observed |
|---|---|---|
| Jira, synthetic captured task | Identify the review and fail safely before approval | **View app actions → SUBTRACT Review** showed the right group and review, an unconfirmed date source and “do the original work” |
| Confluence, site-generated weekly report template | Read a selected phrase with page version and context | **Price this request** showed “week” in context on version 1 with the correct Jira review |
| Teamwork Graph, same page | Show suggestions without assuming completeness | **Find related work** returned zero suggestions. The later linked-page check above returned one |
| Coordinator, synthetic schedule preview | Price a change to one requirement and preserve the other | Month-end date changes reduced the modeled total from 100 to 55 minutes. One obligation remained unchanged. No passage was bound and no page was edited |
| GitHub, published README | Present all walkthrough images and process diagram | The logo and three screenshots loaded. The Mermaid frame rendered the independent comparison decision |

## First installation · production 2.1.0

The registered full build uses Jira as its required product and Confluence as an optional connection. The developer account and the clean-site administrator were separate Atlassian accounts. The administrator had no contributor role. Both accounts were operated for this test. No independent business evaluator participated.

| Check and operator | Expected | Observed |
|---|---|---|
| Contributor, locked Node 24 dependencies | Clean install, CI and authenticated lint | Passed [dependency PR](https://github.com/vkk28/subtract/actions/runs/50675992838) and [main](https://github.com/vkk28/subtract/actions/runs/50703467545). Full and runtime npm audits each reported zero vulnerabilities |
| Contributor, full manifest | Deploy [c0b7982](https://github.com/vkk28/subtract/commit/c0b7982f3a03d5adc2d508d22051ae14e22ba5f0) | Forge reported production 2.1.0 |
| Owner, distribution console | Verify sharing eligibility and products | Enabled sharing by link. No Marketplace listing or paid license. Personal data declared. Support and privacy linked |
| Non-contributor admin, dedicated new site | Install Jira alone with Graph scopes | Installer reported success. Forge reported production major 2 up to date |
| Same admin, first open | Keep sample available during SQL setup | Provisioning notice appeared. Sample recovered Harbor, retained Beacon and reset. Live My work was empty |
| Same admin, live Jira | Test account lookup, scope discovery and persistence | Selected site account and project. Saved draft, reloaded, restored Labels group, created review. Unconfirmed dependency remained visible |
| Same site, optional connection | Add Confluence after Jira | Installer reported success. Forge listed Jira and Confluence together |
| Coordinator, blank project | Distinguish empty from failed capture | One Jira page, zero cases, zero changes, confirmed empty at 01:03:55 UTC |
| Two operations teams | Measure effort and independent decisions | Pending. No consenting teams, matched observations or measured savings |

The earlier production 2.0.0 deployment from [2f81c58](https://github.com/vkk28/subtract/commit/2f81c5834eace70af88ee9e3f77a06ebeadcddf8) was verified on 20 December. The later installation supersedes the earlier pending distribution status.

## Operational limits

- Protect the original workflow on a new installation until the [clean-site checks](TESTING.md) pass. A deployment is insufficient evidence of sharing or installation. The reduced manifest passed offline validation only. No reduced variant was registered or judged.
- Local tests exercise individual transitions, role projections, recovery, command races and simulated adapters. The live site had one test operator. Distinct approvers, a restricted viewer, active reduction recovery, interrupted migrations, a major scope upgrade, Graph pagination and revocation, passage approval and change detection, Rovo Chat, restricted MCP access and live Automation execution still need live checks. Keep the original routine until those checks pass.
- Independent scoring rejects duplicate seals. A complete correction and adjudication history is still needed. The replacement gate uses a conservative one-day lead time and captured changes. Event timing alone cannot establish that an edit happened at the business commitment. Test a genuine monitored period before depending on it.
- Shared-task economics and confirmations have local tests. A single review cannot authorize removal of a linked current step. Do not rely on atomic withdrawal across multiple routines. Reconciliation requires a fresh preview and import. No background deletion feed is assumed. Live independent outcome scoring and measured savings remain unproven.
- Last observed older sandbox checks on 18 December through development 2.21.0 included restricted access, seeded tasks and a manual Automation rule. See the [testing history](TESTING.md). Those checks do not transfer to current production.

Use the [install and recovery guide](INSTALL.md), [privacy review](PRIVACY.md), [worksheet](PILOT.md) and [traceability map](../PROGRESS.md). Preserve the reviewed source and follow the [Codegeist rules](https://codegeist2026.devpost.com/rules) for any submission changes.
