<p align="center">
  <img src="static/review/public/subtract-logo.svg" width="72" height="72" alt="Subtract">
</p>

<h1 align="center">Subtract</h1>

**Can we stop preparing five Friday reports without losing a customer promise?**

On December 4, a 45-minute shortcut drops Harbor from the call list. One question to the West team brings Harbor back.

![Synthetic Friday review in Subtract. The selected 45-minute shortcut misses Harbor, keeps Beacon, highlights the removed-vs-retained split, shows fragility/fallback timing, and offers a 15-minute West check.](docs/images/decision-screen.png)

Subtract is an Atlassian Forge app for business teams. It replays what people would have known if they had stopped doing a task. A coordinator can see who would miss a decision, inspect the exact epistemic provenance and fallback window before approving anything, test a smaller routine, build an unfamiliar routine in an isolated sandbox, and ask owners to approve one occurrence.

[Try the sample](#try-the-sample) · [Install on Jira](#install-on-jira) · [Release evidence](docs/BUILD_STATUS.md) · [MCP client skill](skills/subtract-mcp/SKILL.md)

## The edit hidden inside the report

*All names, dates and results in this walkthrough are synthetic.*

Maya leads West. She learns that Harbor’s promised date has moved from **December 11 to December 18**. She records the change in Jira while preparing the weekly pack. The account lead calls customers whose dates moved.

![The missing West edit leaves December 11 in Jira. Harbor is dropped while Beacon stays on the list, with epistemic badges distinguishing observed events, owner assertions, missing facts, and independent scoring.](docs/images/harbor-dropped.png)

Remove the pack and that edit disappears too. A history review still sees December 11. It finds Beacon because the blocked status was already visible, but it has no reason to flag Harbor. The shortcut matches seven of eight weekly lists and still fails the decision that matters. Fixed ordinary diagnostics (`8/8` under ordinary rules vs `6/8` with month-end close rules enforced) stay strictly separate from the per-date policy (`8/8`, switching to 310 minutes on close dates).

Choose **Add West check**. Maya’s reply supplies the missing change for this occurrence. Harbor returns to the call list. Beacon stays put. The reply leaves the Jira date untouched.

| Ordinary Friday | Minutes | What changes |
|---|---:|---|
| Five packs and both outputs | 330 | Today’s routine |
| Drop one output | 315 | Five teams still prepare their packs |
| Review history alone | 45 | Harbor disappears |
| Review history and ask West | **60** | Both follow-ups survive |
| Check every group and share a snapshot | 85 | The strongest manual alternative in this example |

At month-end, Finance needs full detail from every group. The plan keeps all five packs and a shared snapshot for **310 minutes**. A request for that detail *every Friday* would add 250 minutes on each ordinary date, taking November from 490 to 1,240 minutes. [Check the replay and calendar arithmetic](tests/unit/engine-golden.test.ts) and [Dec 4 acceptance tests](tests/acceptance/a1-commercial-dec4.test.ts).

## Would you spend 90 minutes to save 75?

The fair comparison is against what an experienced coordinator could redesign without the app. Count the same four Fridays in November 2026, including the close on the 27th.

| Modeled minutes | Nov 6, 13 and 20 | Nov 27 | Total |
|---|---:|---:|---:|
| Today | 3 × 330 | 330 | 1,320 |
| Manual redesign | 3 × 85 | 310 | 565 |
| Targeted check | 3 × 60 | 310 | 490 |

The targeted plan costs 830 fewer minutes than today. Its advantage over the manual redesign is just **75 minutes**. Give setup 90 extra minutes and the total rises to 580. **The manual plan wins by 15 minutes.**

![Break-even forecast with 90 minutes of setup. The targeted plan costs 580 minutes against 565 for the manual plan, with collision-free end labels, reversal triggers, role shifts, and a seeded sensitivity sweep.](docs/images/break-even.png)

These are forecasts. No supervised business pilot has run. The buyer-economics panel lets you edit the manual comparator (and lock it prospectively in live mode), inspect exact break-even thresholds and reversal triggers, review role-level effort shifts, run a seeded sensitivity stress test (generated scenarios only, never customer traction), and copy a redacted summary. The [two-team worksheet](docs/PILOT.md) records the manual proposal before recommendations, then tracks overhead, missed actions and recovery. [Impact tests](tests/unit/engine-impact.test.ts) and [November pricing tests](tests/acceptance/a2-november-pricing.test.ts) check when evidence is too weak to claim savings.

## Try the sample

Use Node 24 and npm. From a new directory with an unused loopback port 4173, run

```sh
git clone https://github.com/vkk28/subtract.git
cd subtract
npm ci
npm --workspace=@subtract/review-ui run dev -- --host 127.0.0.1
```

Open the local URL printed by Vite. The standalone sample uses synthetic records and cannot write to Jira.

1. Open **Decisions** and select the December 4 replay. Compare **Cheapest rejected** with **Add West check**, switch to **2026-11-27** to see month-end jump to `5 h 10 min`, toggle **Show all 5 groups**, expand a case for epistemic provenance, inspect **Fragility & fallback check before approval**, and click **Open decision record**.
2. Open **What if** (**Break the recommendation**): trigger challenge presets (withhold a reply, mark an owner unavailable, push an edit past cutoff, treat an occurrence as month-end), step through **Undo / Redo**, and save named branches to compare side by side. Sandbox changes never grant approval or consent.
3. Open **My work → Build your own routine** to build an unfamiliar routine from blank state (including the 3-group preset: `210 → 35` min, `190` min close, `295` min across November — or a no-reduction case where manual wins).
4. Open **Trials & results → Failure rehearsal** to simulate a missed reply, shared failure, or late fallback and separate issuing a fallback from owner-acknowledged resumption (`jiraWrites=0`).
5. Open **Trials & results → Results**. Enter `90` minutes of setup under **Is it worth it? Buyer economics & break-even** to watch the manual alternative win by 15 minutes.

For a repeatable check, stop the sample and run

```sh
npx playwright install chromium
npm run verify
```

The [browser tests](tests/e2e) include a continuous multi-session journey ([`journey.spec.ts`](tests/e2e/journey.spec.ts)) and a second scenario built from an empty store ([`shared.spec.ts`](tests/e2e/shared.spec.ts)) using separate browser contexts per actor with a simulated Forge host.

## Install on Jira

**[Forge production 2.4.0](docs/BUILD_STATUS.md)** is shared by private invitation. The app display name and avatar in the Atlassian Developer Console are updated to **Subtract** and [`brand/subtract-512.png`](brand/subtract-512.png). On the dedicated proof site (`subtract-proof-2811.atlassian.net`, major version `2`, zero scope changes), live `2.4.0` verified **Subtract** branding in the Jira sidebar, global page, and `SRV-1` **Subtract Review** issue panel, preserved existing reviews across upgrade, and loaded migrations `001`–`019` cleanly (including the append-only adjudication log).

1. Ask the owner for the private installation link. Use an organization administrator with Jira installation rights. Check the [eight scopes](docs/INSTALL.md) and [data handling](docs/PRIVACY.md).
2. Choose the dedicated site and install Jira. Connect Confluence on that site only if you want passage analysis.
3. Go to **Apps → Subtract**. While storage provisions, choose **Open the sample instead**. Try the 45-minute shortcut, then **Add West check**. Reset the sample before starting a live review.

[Installation and upgrades](docs/INSTALL.md) · [What the administrator tested](docs/BUILD_STATUS.md) · [Local performance measurements](docs/TESTING.md)

After capture, open a Jira task and choose **View app actions → Subtract Review** to see what its owner should do today. In Confluence, select a phrase and choose **… → Price this request** to compare `ADD` vs `REPLACE` schedules and paginate Teamwork Graph suggestions before changing the document. [See live checks](docs/BUILD_STATUS.md).

## Optional MCP & client skill

Subtract exposes two read-only tools over `rovo:mcp`: `price_request` (supporting `changeMode: "ADD" | "REPLACE"` and human-label `requirementQuery`) and `explain_gap` (supporting `occurrence` and routine-wide `group: "all"` summaries). See [`skills/subtract-mcp/SKILL.md`](skills/subtract-mcp/SKILL.md) for an optional client instruction file and [MCP setup steps](docs/INSTALL.md#optional-mcp-check).

## What permits a team to stop?

A price is a proposal. The original work stays in force while people test it in parallel. A separate evaluator supplies the expected follow-ups for frozen dates. A missed case blocks approval. Corrections and discrepancies are recorded in an append-only adjudication log (run authors cannot self-adjudicate their own run, and unresolved discrepancies withhold verified savings).

```mermaid
flowchart TD
  A[Jira history and owner answers] --> C[Replay by date]
  B[Confluence requirements] --> C
  C --> D[Freeze cases and predictions]
  D --> E{Independent comparison passes?}
  E -->|No| F[Keep original work]
  E -->|Yes| G[Collect signatures for one date]
  G --> H[Preview and verify Jira tasks]
  H --> I{Current authority and evidence?}
  I -->|Yes| J[Run checks and assign follow-ups]
  I -->|No or expired| K[Restore affected work]
  J -->|Check fails| K
  J --> L[Review acknowledgments, adjudications and effort]
  K --> L
  L --> M[Compare with the manual plan]
```

Closing a completed cycle freezes that date’s cases. A separate evaluator scores them against an independent list. Results keep the original follow-ups and acknowledgments with that cycle. If a Jira worklog changes, the coordinator can preview the correction before importing it. [See the ledger tests](tests/regression/worklog.test.ts).

The [hosted checks](docs/BUILD_STATUS.md) show how the scheduler expired a parallel trial while original work continued and how [MCP](docs/INSTALL.md#optional-mcp-check) priced a request without changing it. Rovo Chat remains unverified. Automation checks the current occurrence and defaults to FULL when authority cannot be verified. The team retains a manual fallback. No customer is contacted automatically.

[Validation rules](src/application/validation.ts) · [Recovery tests](tests/integration/trial-lifecycle.test.ts) · [Volume tests](tests/regression/capture-budget.test.ts) · [Known limits](docs/BUILD_STATUS.md) · [Verification map](PROGRESS.md)
