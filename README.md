# SUBTRACT

**What can we stop asking people to do without losing a decision or customer follow-up?**

An installable Atlassian Forge app for **Codegeist 2026 (Apps for Business Teams)**.

---

## Why SUBTRACT Exists

Five regional leads spend one hour each every Friday preparing update packs. Two coordinators spend 15 minutes each compiling a leadership slide and an operations digest (**5 h 30 min / 330 min**). Dropping one report saves only **15 min** (**315 min**) because the other audience still needs all five packs.

A naive review of past Jira history looks **8/8** accurate at **45 min**. Then Maya (West lead) explains she copies promised dates from her account log into Jira **only while preparing the pack**. Cancelling the pack removes the very edit that made the replacement appear to work — in week 8, **Harbor** vanishes from the follow-up list even though its promised date moved by a week.

SUBTRACT:
1. Makes that erased-edit failure visible via a pure, deterministic provenance engine (including a side-by-side **Constructed comparison**).
2. Finds the smallest supported plan (**60 min**: 45-min history review + one 15-min focused question for West; 4 leads skip), and accounts for monthly close (**310 min** with 5 full packs + 10-min snapshot) — pricing the phrase *"every Friday"* at **+750 min (+12 h 30 min)** across four Fridays.
3. Runs **one reversible, approved trial cycle at a time** with CAS concurrency, versioned approvals, preview-before-write, opaque correlation markers, read-back verification, backward-scheduled recovery windows (**15:00 UTC** fallback for 17:00 deadline), regional or full restoration, and automatic expiry (no silent renewal).

## Repository Layout

- `manifest.yml` / `manifest.template.yml` — Forge manifest (`nodejs24.x`, Jira required, Confluence optional, Forge SQL `mysql`, `jira:globalPage`, `jira:issuePanel`, `confluence:contextMenu`, `rovo:agent`, `rovo:mcp`, `action`, `automation:actionProvider`, async consumers, lifecycle trigger, 5-min scheduled trigger).
- `packages/contracts/` — Zod runtime schemas, inferred TypeScript types, and stable error codes.
- `packages/engine/` — Pure, isomorphic decision engine (`calendar`, `evidence`, `replay`, `optimize`, `compare`, `explain`, `impact`). Zero Forge/Node/browser/fixture imports.
- `packages/fixtures/` — Section 7 commercial reference fixture (with `commercial-reference.ts` strictly isolated for evaluation only) and the HR onboarding transfer case.
- `src/application/` — Ports, trusted context & anti-spoofing guards, authorization, assignment-scoped projections, application services, trial state machine, Rovo/MCP tools, Automation action, and async job processors.
- `src/adapters/forge/` — `@forge/api` (`asUser()` Jira, Confluence v2, Teamwork Graph), `@forge/sql`, `@forge/events`, bounded safe retries.
- `src/adapters/local/` — Deterministic in-memory/browser-persisted adapters and fault-injectable fakes.
- `src/db/migrations/` — 10 ordered, immutable, idempotent MySQL DDL migrations.
- `static/review/` — React + Vite + Atlassian-native Custom UI (global page, Jira issue panel, Confluence context menu dialog, Automation config form).
- `tests/{unit,contracts,integration,e2e}/` — Vitest + Playwright + `axe-core` suite.
- `docs/` — [BUILD_STATUS.md](docs/BUILD_STATUS.md), [INSTALL.md](docs/INSTALL.md), [TESTING.md](docs/TESTING.md), [PILOT.md](docs/PILOT.md), [PRIVACY.md](docs/PRIVACY.md).

## Run Locally

```sh
npm ci
npm run verify
npm run dev:sample
```

See [docs/INSTALL.md](docs/INSTALL.md) for registering and deploying to an authorized Atlassian Forge development site.

## Status

- **Deployed:** `development` v2.21.0 on a Forge demo site (Jira + Confluence, 7 scopes, Runs on Atlassian eligible). Redeploy at least every 90 days from 1 Feb 2027 (Forge TTL; see INSTALL §8).
- **Verified live (2026-12-18):** the sample flow; live Jira capture with a moved-and-reversed date retained; the Confluence phrase menu with Teamwork Graph owner confirmation; a one-cycle trial with staged tasks, 0 duplicates on repeat, a linked follow-up, and restore; Rovo chat `price_request`; a Jira Automation rule returning `FULL`/`CHECK`; and non-participant isolation. Details are in [docs/TESTING.md](docs/TESTING.md) §4.
- **Not yet observed live:** real trial expiry, a `SKIP` output, Rovo Studio MCP, and a supervised business pilot ([docs/PILOT.md](docs/PILOT.md)).
