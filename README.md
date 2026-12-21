<p align="center">
  <img src="static/review/public/subtract-logo.svg" width="72" height="72" alt="SUBTRACT">
</p>

<h1 align="center">SUBTRACT</h1>

**Can we stop preparing five Friday reports without losing a customer promise?**

On December 4, a 45-minute shortcut drops Harbor from the call list. One question to the West team brings Harbor back.

![Synthetic Friday review. The selected 45-minute plan misses Harbor, keeps Beacon and offers a 15-minute West check.](docs/images/decision-screen.png)

SUBTRACT is an Atlassian Forge app for business teams. It replays what people would have known if they had stopped doing a task. A coordinator can see who would miss a decision, test a smaller routine and ask its owners to approve one occurrence.

[Try the sample](#try-the-sample) · [Install on Jira](#install-on-jira) · [Release evidence](docs/BUILD_STATUS.md)

## The edit hidden inside the report

*All names, dates and results in this walkthrough are synthetic.*

Maya leads West. She learns that Harbor’s promised date has moved from **December 11 to December 18**. She records the change in Jira while preparing the weekly pack. The account lead calls customers whose dates moved.

![The missing West edit leaves December 11 in Jira. Harbor is dropped while Beacon stays on the list.](docs/images/harbor-dropped.png)

Remove the pack and that edit disappears too. A history review still sees December 11. It finds Beacon because the blocked status was already visible, but it has no reason to flag Harbor. The shortcut matches seven of eight weekly lists and still fails the decision that matters.

Choose **Add West check**. Maya’s reply supplies the missing change for this occurrence. Harbor returns to the call list. Beacon stays put. The reply leaves the Jira date untouched.

| Ordinary Friday | Minutes | What changes |
|---|---:|---|
| Five packs and both outputs | 330 | Today’s routine |
| Drop one output | 315 | Five teams still prepare their packs |
| Review history alone | 45 | Harbor disappears |
| Review history and ask West | **60** | Both follow-ups survive |
| Check every group and share a snapshot | 85 | The strongest manual alternative in this example |

At month-end, Finance needs full detail from every group. The plan keeps all five packs and a shared snapshot for **310 minutes**. A request for that detail *every Friday* would add 250 minutes on each ordinary date, taking November from 490 to 1,240 minutes. [Check the replay and calendar arithmetic](tests/unit/engine-golden.test.ts).

## Would you spend 90 minutes to save 75?

The fair comparison is against what an experienced coordinator could redesign without the app. Count the same four Fridays in November 2026, including the close on the 27th.

| Modeled minutes | Nov 6, 13 and 20 | Nov 27 | Total |
|---|---:|---:|---:|
| Today | 3 × 330 | 330 | 1,320 |
| Manual redesign | 3 × 85 | 310 | 565 |
| Targeted check | 3 × 60 | 310 | 490 |

The targeted plan costs 830 fewer minutes than today. Its advantage over the manual redesign is just **75 minutes**. Give setup 90 extra minutes and the total rises to 580. **The manual plan wins by 15 minutes.**

![Break-even forecast with 90 minutes of setup. The targeted plan costs 580 minutes against 565 for the manual plan.](docs/images/break-even.png)

These are forecasts. No supervised business pilot has run. The [two-team worksheet](docs/PILOT.md) records the manual proposal before recommendations, then tracks overhead, missed actions and recovery. [Impact tests](tests/unit/engine-impact.test.ts) check when evidence is too weak to claim savings.

## Try the sample

Use Node 24 and npm. From a new directory with an unused loopback port 4173, run

```sh
git clone https://github.com/vkk28/subtract.git
cd subtract
npm ci
npm --workspace=@subtract/review-ui run dev -- --host 127.0.0.1
```

Open the local URL printed by Vite. The standalone sample uses synthetic records and cannot write to Jira.

1. Open **Decisions** and select the December 4 replay. Compare **Cheapest rejected** with **Add West check**.
2. In **What if**, change the assumption about when West records the date. Inspect which work returns.
3. Open **Trials & results → Results**. Find **Is it worth it?** and enter 90 minutes of setup. Compare the final totals.

For a repeatable check, stop the sample and run

```sh
npx playwright install chromium
npm run verify
```

The [browser tests](tests/e2e) include a second scenario built from an empty store. Three producers answer separately. The [four-session test](tests/e2e/shared.spec.ts) checks a 210-minute routine, a 35-minute ordinary plan and a 190-minute close. It uses a simulated Forge host.

## Install on Jira

**[Forge production 2.3.0](docs/BUILD_STATUS.md)** is shared by private invitation. A site administrator outside the app’s contributor list installed Jira alone on a new site, then connected Confluence. The same review captured a synthetic Jira task and remained available after both minor updates.

1. Ask the owner for the private installation link. Use an organization administrator with Jira installation rights. Check the [eight scopes](docs/INSTALL.md) and [data handling](docs/PRIVACY.md).
2. Choose the dedicated site and install Jira. Connect Confluence on that site only if you want passage analysis.
3. Go to **Apps → SUBTRACT**. While storage provisions, choose **Open the sample instead**. Try the 45-minute shortcut, then **Add West check**. Reset the sample before starting a live review.

[Installation and upgrades](docs/INSTALL.md) · [What the administrator tested](docs/BUILD_STATUS.md) · [Local performance measurements](docs/TESTING.md)

After capture, open a Jira task and choose **View app actions → SUBTRACT Review** to see what its owner should do today. In Confluence, select a phrase and choose **… → Price this request** to compare schedules before changing the document. [See both live checks](docs/BUILD_STATUS.md).

## What permits a team to stop?

A price is a proposal. The original work stays in force while people test it in parallel. A separate evaluator supplies the expected follow-ups for frozen dates. A missed case blocks approval.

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
  J --> L[Review acknowledgments and effort]
  K --> L
  L --> M[Compare with the manual plan]
```

Closing a completed cycle freezes that date’s cases. A separate evaluator scores them against an independent list. Results keep the original follow-ups and acknowledgments with that cycle. If a Jira worklog changes, the coordinator can preview the correction before importing it. [See the ledger tests](tests/regression/worklog.test.ts).

The [hosted checks](docs/BUILD_STATUS.md) show how the scheduler expired a parallel trial while original work continued and how [MCP](docs/INSTALL.md#optional-mcp-check) priced a request without changing it. Rovo Chat remains unverified. Automation checks the current occurrence and defaults to FULL when authority cannot be verified. The team retains a manual fallback. No customer is contacted automatically.

[Validation rules](src/application/validation.ts) · [Recovery tests](tests/integration/trial-lifecycle.test.ts) · [Volume tests](tests/regression/capture-budget.test.ts) · [Known limits](docs/BUILD_STATUS.md) · [Verification map](PROGRESS.md)
