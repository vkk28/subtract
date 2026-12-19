<p align="center">
  <img src="static/review/public/subtract-logo.svg" alt="SUBTRACT logo: a check mark inside a rounded square" width="96" height="96">
</p>

<h1 align="center">SUBTRACT</h1>

<p align="center"><strong>Can we retire five Friday reports without missing a customer promise?</strong></p>

<p align="center">
  An Atlassian Forge app for Jira, Confluence and Rovo, built for <strong>Codegeist 2026</strong> (Apps for Business Teams).
</p>

Team leads and operations coordinators use SUBTRACT to decide which recurring work can stop. It prices the work, shows which evidence would disappear if it stopped, and runs the smaller plan for one reversible cycle with every affected owner's approval. A missing answer sends the work back to the original routine.

**Contents:** [The consequence](#the-consequence) · [Why the numbers can be trusted](#why-the-numbers-can-be-trusted) · [How it works](#how-it-works) · [Quick start](#quick-start) · [Install on a Forge site](#install-on-a-forge-site) · [Troubleshooting](#troubleshooting) · [Verify the claims](#verify-the-claims) · [Limits](#limits)

---

## The consequence

<p align="center">
  <img src="docs/images/decision-screen.png" alt="The SUBTRACT decision screen in the synthetic sample. Three plans are compared: current work at 5 h 30 min, the cheapest rejected plan at 45 min, and the smallest supported plan at 1 h." width="860">
  <br><em>Decision screen, synthetic sample data. Nothing here comes from a real customer.</em>
</p>

The sample is a weekly regional campaign update. Five leads each spend an hour preparing a pack, and two coordinators spend 15 minutes each on a leadership slide and an operations digest. That is **5 h 30 min** a Friday.

1. **Dropping one report saves less than it seems.** The other audience still needs all five packs, so the cost falls only from 330 to 315 minutes.
2. **The obvious replacement looks safe and is not.** A review of past Jira history matches the follow-up list in 8 of 8 weeks at **45 min**. But Maya, the West lead, copies promised dates from her account log into Jira *only while preparing the pack*. Cancel the pack and that edit never happens. Harbor's promised date moves from Dec 11 to Dec 18, and Harbor drops off the follow-up list.
3. **The targeted check fixes it.** One 15-minute question to West keeps the date change visible. Four leads skip their packs, and the smallest supported plan costs **60 min**.
4. **The month-end exception holds.** Month-end close needs full detail, so that cycle costs **310 min**, not 60. Pricing the phrase "every Friday" across four Fridays adds **+750 min (12 h 30 min)**.

The same engine handles a different domain. The HR equipment-receipt check in the sample workspace uses no commercial logic, and it is a transfer test of the same code.

## Why the numbers can be trusted

All figures below are **modeled** from the configured routine. None is measured in a live team. The sample is synthetic.

| Item | Per | Unit | Modeled value | Source |
|---|---|---|---|---|
| Today's routine | Friday | minutes | 330 | 5 × 60 + 2 × 15 |
| Drop one report only | Friday | minutes | 315 | the other audience still needs all five packs |
| History review alone | Friday | minutes | 45, **rejected** | misses West's edit; fails the coverage check |
| History review plus West check | Friday | minutes | 60 | smallest plan that covers every requirement |
| Month-end close | cycle | minutes | 310 | five full packs plus a 10-minute snapshot |
| "Every Friday" request change | four Fridays | minutes | +750 | priced per date, not per name |

A second, multi-owner routine built from the setup answers on a fresh site prices 210 minutes of original work, 35 minutes on an ordinary date, 190 minutes on a close date, and 295 minutes over three ordinary dates plus one close ([test](tests/regression/r08-fresh-site.test.ts)). Each plan's cost includes the check questions it adds.

**Measured outcomes: none yet.** No supervised pilot has been run, so no measured saving is claimed. The impact ledger keeps modeled and recorded effort apart, and shows a result as withheld when the evidence is missing. The protocol is in [docs/PILOT.md](docs/PILOT.md). Self-reported effort is never presented as verified work-log time.

## How it works

```mermaid
flowchart LR
  A[Jira and Confluence evidence] --> B[Plan: price and check coverage]
  B --> C[Independent validation against a sealed reference]
  C --> D[Every affected owner approves one cycle]
  D --> E[Preview, then Jira action]
  E --> F{Answer on time?}
  F -- yes --> G[Smaller work in force]
  F -- no --> H[Original work restored]
  G --> I[Recorded outcome]
  H --> I
```

- **Three places to work.** *My work* lists what is waiting for you. *Decisions* compares plans and what each would miss. *Trials & results* shows the cycle in force and the recorded outcome.
- **Evidence before savings.** The engine traces each requirement from its source to the evidence left behind. A plan that drops the only source of a fact is rejected, however cheap.
- **Independent validation.** In a live site the person who evaluates a trial cannot be its creator or the person who sealed the reference.
- **Jira writes are previewed and reserved.** Each write is claimed before it is sent, so a retry cannot create a duplicate. Follow-ups need a server-issued preview.
- **Rovo.** Two actions, *Compare schedules* and *Explain what would be missed*, answer from the same engine. If the anchor date or request is missing, Rovo asks instead of guessing.
- **Privacy.** Data stays in Forge SQL for the installation. Each person sees only the groups they own. Archive keeps history. Purge deletes it, leaves a tombstone, and is blocked while a cycle is in force. See [docs/PRIVACY.md](docs/PRIVACY.md).
- **Sample mode is isolated.** It runs in the browser on synthetic data and cannot write to Jira.

## Quick start

Prerequisites: Node.js 22 or later (24 LTS is the Forge target) and npm.

```sh
git clone <this repository>
cd SUBTRACT
npm ci
npm run dev:sample
```

Open the printed local address. **Expected first result:** a dark top strip labeled *Sample*, three destinations, and under *Decisions* the three plan cards (5 h 30 min, 45 min rejected, 1 h smallest supported).

To run every credential-free check (typecheck, lint, tests, build, manifest check, browser tests):

```sh
npx playwright install chromium
npm run verify
```

## Install on a Forge site

Prerequisites: a Forge developer account, the Forge CLI, and a Jira site you are authorized to test on. Confluence is optional.

There are two builds from the same source:

| Build | Scopes | Needs |
|---|---|---|
| Full (`manifest.yml`) | Jira, Confluence, Teamwork Graph and `read:jira-user` | An organization admin to approve the `read:graph:*` scopes |
| Reduced (`npm run manifest:reduced`) | Without Teamwork Graph | A separately registered app; set `SUBTRACT_GRAPH_DISABLED=true` |

`read:jira-user` is new on this branch. A site on an earlier version must approve it as a major-version upgrade. Registration, deployment and the install checklist are in [docs/INSTALL.md](docs/INSTALL.md).

## Troubleshooting

| Symptom | Cause and fix |
|---|---|
| `npm run verify` fails at the browser step | Run `npx playwright install chromium`. |
| Port 4173 is busy | Stop the other server. The browser tests start their own on that port. |
| The app says storage is still being set up | Forge SQL migrations are running. Wait a minute and reload. |
| A live page shows an error and "Open the sample instead" | Live mode never falls back to sample data on its own. Retry, or check that your account can see the Jira project. |
| Setup cannot find a person | The app needs the `read:jira-user` scope approved on the site. |
| `forge lint` is skipped | It needs Forge credentials. Run `npm run verify:full` after `forge login`. |

## Verify the claims

| Claim | Where to check |
|---|---|
| Eleven trust fixes, one named test group each | [tests/regression/r01-r11.test.ts](tests/regression/r01-r11.test.ts) |
| Fresh-site totals from four setup answers | [tests/regression/r08-fresh-site.test.ts](tests/regression/r08-fresh-site.test.ts) |
| Wording, shared work, retirement and change detection | [tests/regression/connected-flows.test.ts](tests/regression/connected-flows.test.ts) |
| Engine is pure, deterministic, and has a second domain | [tests/unit/](tests/unit/) (`engine-purity`, `engine-golden`, `engine-hr`) |
| Accessibility, narrow screens, logo sizes, isolation | [tests/e2e/review.spec.ts](tests/e2e/review.spec.ts) |
| What was run and what was not | [docs/BUILD_STATUS.md](docs/BUILD_STATUS.md), [docs/TESTING.md](docs/TESTING.md) |

Last local run: 137 unit, contract, integration and regression tests and 18 browser tests passed. CI runs the same `npm run verify` ([workflow](.github/workflows/ci.yml)); it has not yet run on GitHub.

## Limits

- **Deployed to `development` as 3.0.0 and the demo-site installation is upgraded, but no live walkthrough has been run on it.** The earlier live Jira, Confluence, Rovo and Automation behavior was observed on an earlier build. It has not been repeated on this code, and authenticated `forge lint` has not been run on the new manifest.
- **No measured outcomes** and no pilot. Every saving shown is modeled.
- A 151-issue capture was measured only against in-memory adapters (about 16 ms, review payload about 714 KiB). Capture time against a real Jira site is not measured.
- Real trial expiry, a `SKIP` output and Rovo Studio MCP have not been observed live.

## Repository map

`packages/contracts` (schemas) · `packages/engine` (pure decision engine) · `packages/fixtures` (synthetic cases) · `src/application` (service, authorization, trial state machine) · `src/adapters` (Forge and local) · `src/db/migrations` · `static/review` (React Custom UI) · `docs/` · `tests/`
