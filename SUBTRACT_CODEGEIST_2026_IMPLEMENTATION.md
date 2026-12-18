# SUBTRACT | Codegeist 2026 implementation brief

**Build for Apps for Business Teams.** Help an operations lead answer one question with evidence.

> What can we stop asking people to do without losing a decision, a control or a customer follow-up?

## 1. Instructions for the implementing agent

Implement the complete brief in this repository. Start by reading the current code and checking the findings below against the current branch. Carry the work through implementation, migrations, tests, UX review, release preparation and documentation. Finish with the [GitHub README](#16-final-task--write-an-exceptional-github-readme).

- Every numbered section is in scope. Priority sets the implementation order. Complexity and deadline are not reasons to omit work. Keep working through the later features after the release blockers pass.
- Deliver working vertical slices across contracts, engine, storage, Forge handlers, UI and tests. A button backed only by fixtures, a manifest declaration or a mocked response is incomplete for a live feature.
- Use this document as a checklist. Track each section, changed files, test evidence, open dependencies and remaining live checks in [docs/BUILD_STATUS.md](docs/BUILD_STATUS.md). Re-read the checklist when resuming work. Preserve unrelated changes.
- Keep development, authorized sandbox checks, production distribution and business pilots distinct. Use existing authorized access within its scope. This brief alone grants no permission to deploy to production, publish a listing, contact people, alter real team workflows or delete external records. Continue all independent work if external access or participants are unavailable. Record precisely what remains unverified.
- Prioritize engineering, design, innovation and credible business outcomes. Video, pitch and demo production are outside this assignment. The [official Codegeist rules](https://codegeist2026.devpost.com/rules) give the five criteria equal weight and use technical implementation, then design, as the first tiebreakers. No placement is guaranteed.

### The product to build

A revenue operations team prepares five regional packs every Friday. Leadership and Operations reuse those inputs. An account lead must know which customer promises moved. Finance requires full detail at month-end. Maya updates Jira only while writing the West pack. Removing the pack could remove the edit that made Jira history look sufficient.

**The distinctive feature is showing the information that would disappear with the work.** Calculate the smallest supported alternative, explain the exact consequence, validate it independently, authorize a reversible change for one cycle and measure what happened. Atlassian already [supports automated status reporting](https://community.atlassian.com/learning/lesson/use-rovo-to-instantly-summarize-project-status-risks-and-blockers). Keep the product focused on deciding which work can safely end.

### Build sequence

| Order | Work | Completion signal |
|---|---|---|
| P0 · Trust | [2–5 · Baseline and architecture](#2-reproduce-the-known-failures-before-fixing-them) | Reliable capture, permissions, calculations, concurrency and reproducible decisions |
| P0 · Usability | [6–7 · Setup and decisions](#6-build-a-real-multi-owner-workflow-from-first-use) and [8 · Logo and design](#8-polish-the-interface-and-use-the-supplied-logo) | A new team can create and review a multi-owner routine from its own data |
| P0 · Execution | [9–11 · Validation and trials](#9-make-independent-validation-a-first-class-workflow) | Independent validation, safe Jira actions, recovery and honest impact work end to end |
| P1 · Connected work | [12–13 · Confluence and shared tasks](#12-show-what-one-sentence-in-confluence-costs) | A wording change affects the right work, and shared work can be retired across routines |
| P2 · Continued use | [14 · Follow-up](#14-keep-the-product-useful-after-the-first-cycle) | New dependencies surface proactively and Rovo explains the next decision |
| Release | [15 · Verification](#15-verify-the-finished-product-and-its-installation-path) and [16 · README](#16-final-task--write-an-exceptional-github-readme) | Evidence is recorded, the installation path is checked and the README reflects the finished product |

## 2. Reproduce the known failures before fixing them

Baseline reviewed at commit `f7d15a6`. At that revision all 79 Vitest tests and 7 Playwright tests passed. The additional local checks below exposed gaps outside those suites. These were synthetic checks with in-memory adapters or the engine. They do not establish how often a fault occurs on a live tenant.

Add named regression tests using [the integration harness](tests/integration/helpers.ts), Forge adapter contracts and browser tests as appropriate. Reproduce the failing behavior before fixing it wherever it still exists. Preserve the original tests' intent through the redesign.

| ID | Baseline observation | Required result |
|---|---|---|
| R01 | No trial and zero effort entries produced 1,320 “verified” minutes. Removing the reference labeled 10 predictions unnecessary. | Net verified savings remain unavailable. Unscored misses and extras remain unknown. Sample figures are always modeled. |
| R02 | On 51 issues the checkpoint completed at 51, but the stored population contained 50 and remained pending. | All 51 survive reload. Repeat with 151 issues and a moved-and-reversed date on the last page. |
| R03 | After restoring only West, the trial still showed North as SKIP but Automation returned FULL for North. | All surfaces agree per region. A local failure preserves independent authority. A failed shared dependency revokes every affected region. |
| R04 | Changing history review from 45 to 10 minutes showed a 25-minute ordinary week but kept the old calendar total of 490. | The same proposed scenario costs 385 minutes for three ordinary weeks and one close. Saved and draft numbers are labeled separately. |
| R05 | The fixed 60-minute method passed 8/8 under ordinary rules and 6/8 with month-end rules enforced. Oct 30 and Nov 27 failed. | Keep these as distinct diagnostics. Separately validate the actual per-date policy with full close evidence. Never transfer the ordinary score to that policy. |
| R06 | Rovo priced weekly, biweekly and ad hoc full-detail requests at 310 minutes on every Friday. | Price only dates that match the requested recurrence and applicable controls. Require an anchor or explicit dates where needed. |
| R07 | Opening a captured issue by issue anchor in a project review returned `NOT_FOUND`. The issue panel can then show unrelated sample content. | Resolve membership and authorization. Show the correct review, a permitted picker or a recoverable empty state. |
| R08 | The live form recommended CHECK at 25 minutes for both field origins. A discovered Finance page changed status but left both four-week totals at 100 minutes. | Model editable costs, independent routes and specific downstream requirements. Test a consequential change and a genuine cost tie. Explain both. |
| R09 | Two simultaneous `stageTrial` requests with different command IDs, the same signed revision and the same two previewed effects created **four fake issues**. One call then returned `STALE_REVISION`. | Exactly two issues in this test. Repeat the race for follow-ups, timeouts, retries and a crash after creation. |
| R10 | Two `saveVersion` requests from revision 1 returned success for A and a conflict for B. Reopening showed B in the local store. | Only the winning configuration can become current. Reopened data, hash, audit, returned view and invalidated approvals all match the winner. Test both adapters. |
| R11 | A reply submitted at 11:30 UTC received coverage through the future 13:00 cutoff and replay marked evidence complete. | Keep early answers provisional. A noon edit must be considered before final confirmation through 13:00. No client can certify future observations. |

## 3. Establish reliable application boundaries

Keep TypeScript, React Custom UI, Forge SQL, the pure isomorphic engine, Zod contracts, identity from trusted Forge context, approval hashes, read-back verification, accessibility and one-cycle expiry. Evolve [the existing service](src/application/service.ts) incrementally behind its public commands.

| Responsibility | Implementation contract |
|---|---|
| Capture | Persist resumable reads, source access, populations, timestamps and immutable snapshots. An observation has its own ID. It does not automatically create a new policy version. |
| Planning | Derive effective requirements, alternatives, coverage, costs, explanations and recovery from the same versioned inputs. Keep optimization independent of evaluation answers. |
| Validation | Freeze predictions, capture independent references and attach immutable results to the exact run. |
| Execution | Resolve authorization per scope and occurrence. Own approvals, effects, recovery, withdrawal, expiry and outstanding acknowledgments. |
| Outcome accounting | Match actual effort, decisions, actions and corrections to comparable completed cycles. |
| Read models | Return small role-specific views for the inbox, decision, evidence details and results. Centralize disclosure rules for every surface. |

- [ ] Extend [contracts](packages/contracts/src) and [ports](src/application/ports.ts) first. Keep live and sample policies consistent while preventing sample IDs, clocks, identities, data and write adapters from crossing into live operations. Keep the [engine](packages/engine/src) free of Forge, UI, fixture and network imports.
- [ ] Append ordered migrations under [src/db/migrations](src/db/migrations). Preserve existing migration history. Backfill versioned records safely, keep old trials readable, and retain prior evidence without inventing missing confirmations. Provide an upgrade, interrupted migration and rollback or forward-repair plan.
- [ ] Publish immutable candidate versions using unique identifiers or verified content hashes and a conditional head update. A lost race cannot overwrite a winning candidate or attach a different payload to its version. Match [local](src/adapters/local/store.ts) and [SQL](src/adapters/forge/sql.ts) behavior. Preserve audit entries across retries and partial failure.
- [ ] Use bounded, resumable jobs for expensive work. Key results by installation, authorized population, routine, policy version, evidence digest and relevant scenario inputs. Ignore stale completions, preserve current work on refresh, and expose progress, retry and cancel. Measure latency and data volume before and after with realistic multi-page data. Load long histories on demand.
- [ ] Log safe operation names, durations, counts, retries, conflicts and correlation IDs. Keep customer details, raw notes, secrets and unrestricted document text out of logs and URLs.

## 4. Fix capture, permissions and retention

Start in [Jira](src/adapters/forge/jira.ts), [Confluence](src/adapters/forge/confluence.ts), [Teamwork Graph](src/adapters/forge/graph.ts), [capture jobs](src/application/jobs.ts), [authorization](src/application/auth.ts), [projections](src/application/projections.ts), [Automation](src/application/automation.ts) and [live capture UI](static/review/src/components/LiveCapturePanel.tsx).

### Capture a trustworthy population

- [ ] Persist each issue page and **its changelog pages**, relevant worklog pages, cursors, query identity, actor, cutoff and counts under one capture ID. Resume exactly that capture after reload. Handle repeated cursors, throttling, access changes, deleted items, timeouts, overlapping pages and interrupted writes. Avoid silent page caps.
- [ ] Replace comparisons between unrelated page hashes with a stable capture boundary and an explicit consistency check. Detect changes during capture. Recheck affected pages or mark the run incomplete. Preserve original filters and selected issue IDs across continuations. Constrain them to the authorized selection.
- [ ] Publish only after verifying contiguous parts, complete iteration, correct population and digest. Keep the prior complete snapshot available with its date and stale status. A partial refresh cannot grant fresh authority. Distinguish a confirmed empty set, no edits, incomplete data and denied access.
- [ ] Support prior windows and multiple historical occurrences. Account for issue creation, group changes and items entering or leaving scope. Reconstruct membership as of each cutoff where evidence permits. Label unverifiable history and offer prospective parallel collection.
- [ ] Normalize actual status IDs, tracked dates, single and multi-value field IDs, renamed values and missing values. Exclude SUBTRACT-generated tasks and their derivative activity from source discovery and replay by default. Keep them available for execution and costs.
- [ ] Verify a 51st project, a 26th Graph result containing a binding dependency, worklogs spanning two pages, a missing middle snapshot part, repeated cursors and an interrupted capture resumed by the correct actor. Require matching totals in the checkpoint, persisted snapshot, model and UI.

### Apply permission rules at the data boundary

- [ ] Check trusted installation and actor, membership, assigned scope, action eligibility and current source access for every read or write. Cover listings, issue lookups, cached runs, comparisons, generated explanations, audit, notes, worklogs, Graph responses, Rovo, MCP and Automation. Use the correct source adapter for each anchor type. Reject unknown types.
- [ ] Project all derived data before serialization. A user who lacks access cannot recover restricted titles, IDs, history, case counts, private replies or wording from hidden fields, error messages, suggested questions or links. Preserve legitimate decision summaries at the approved disclosure level.
- [ ] For insufficient authority return a generic unverified `FULL` from Automation without exposing whether a routine or scope exists. Test a nonparticipant while another user has an active SKIP and a participant whose source permission was just revoked. Inspect serialized payloads as well as the screen.
- [ ] Enforce retention with an installation-scoped, retryable sweep. Provide coordinator controls for retention, archive and a separately confirmed purge with the exact title and clear consequences. Resolve active authority safely first. Remove derived records and indexes, preserve shared records still needed elsewhere and prevent delayed jobs from resurrecting deleted data. Leave underlying Jira and Confluence records intact. Test retries and isolation across installations.
- [ ] Preserve the Forge-hosted, no-external-egress design. Collect the minimum data needed and keep private customer logs outside SUBTRACT. Update [privacy documentation](docs/PRIVACY.md) to reflect tested behavior.

## 5. Use one reproducible calculation everywhere

Work in [calendar](packages/engine/src/calendar.ts), [provenance](packages/engine/src/evidence.ts), [optimization](packages/engine/src/optimize.ts), [replay](packages/engine/src/replay.ts), [comparison](packages/engine/src/compare.ts) and [pricing](packages/engine/src/explain.ts).

- [ ] Define an explicit scenario with a version, population, evidence, owner decisions, time zone, as-of instant, occurrence, obligation schedule, costs, availability and overrides. Generate a single result used by comparisons, calendar totals, explanations, trial previews and integrations. Show the saved plan and any unsaved scenario distinctly. A preview cannot grant authority.
- [ ] Resolve recurrence in the routine's local time. Support weekly, biweekly with an anchor, monthly close, explicit exceptions and ad hoc dates. A Wednesday visit must find the correct Friday. Handle holidays, month/year boundaries, daylight saving changes and cutoff inclusivity consistently. Separate staff-minutes from elapsed time and account for two tasks assigned to the same person.
- [ ] Compile actual requirements per occurrence. Cache by effective inputs, including which obligations apply. Keep ongoing close obligations in force when pricing a particular change unless the authorized change specifically replaces them. Changing the trial date recomputes costs, affected people, approvals, evidence and fallback before signing.
- [ ] Calculate baseline work strictly from current steps and shared prerequisites. In the old single-group template the baseline could count a 45-minute proposed review alongside 60 minutes of preparation. Eliminate such contradictions. A report can be dropped in a preview without suggesting all its obligations disappeared.
- [ ] Optimize feasible plans by staff-minutes, then contributors interrupted, changes from baseline and a stable tie-breaker. Preserve the independent oracle and small-case exhaustive checks. Show “Best found so far” on an interrupted search, distinguish missing information from infeasibility and claim an optimum only when proved. Keep the original routine if that is the best supported choice.
- [ ] Track how initial values, edits, copies and downstream facts were produced. Removing a step removes dependent evidence and derived copies. Preserve independent observations. Unknown origin stays unknown. Count a date that moved and moved back. Ask the producer to confirm a suspected relationship before treating it as causal.
- [ ] Explain a selected case using the exact date, field, event, obligation and plan. Compare the recorded change to a clearly labeled constructed alternative with the dependency removed. Recompute both outcomes. If another source or qualifying edit still distinguishes them, show it. Never hardcode that one world requires follow-up and the other does not. Test a preceding status edit, multiple date moves, reversals, absent replies and independent corroboration.
- [ ] Rank unresolved questions by whether the answer changes action, then effort difference. Show the affected role and both possible results. Keep mandatory questions visible even on a tie. Show what would have to change for a cheaper rejected plan to become supportable.

## 6. Build a real multi-owner workflow from first use

Begin with [LiveSetupView](static/review/src/components/LiveSetupView.tsx), [DefineView](static/review/src/components/DefineView.tsx), [the command schemas](packages/contracts/src/commands.ts) and the `createRoutine` and `saveVersion` handlers. The current form creates one default scope and makes the creator responsible for everything. Replace this shortcut throughout the live workflow.

### Entry and discovery

- [ ] Offer “Review this report” from an existing Jira task, project, saved selection of issues or highlighted Confluence sentence. Show exactly which sources, time window, fields and audience the review covers. Keep a manual setup path for new sites, missing integrations and teams with little history.
- [ ] Discover recurring work through permitted repeated creation patterns, cadence, similar titles or descriptions, assignees, shared inputs, linked documents and edit clusters near deadlines. Cluster candidates with explainable rules. Show the dates, matching occurrences, source links and reason for each suggestion. Avoid retaining unnecessary raw text.
- [ ] Allow accept, edit, merge, split, dismiss and start from scratch. Suggestions create no commitments or Jira writes. An empty Graph or an inaccessible source cannot establish that a dependency is absent.
- [ ] Support saved drafts, resumption, edit after creation, archiving and explicit version history. Address long project lists, custom workflows, no components, renamed fields, multiple values, missing owners and empty results. Provide search, progress, retry and a meaningful next action.

### Four setup questions

1. **Who uses this report?** Capture recipients, decisions, required evidence, acceptable alternatives and deadlines. “Call customers whose dates changed” and “Update the promised date in Jira for scheduling” are distinct obligations. Include hard controls and month-end exceptions.
2. **Who supplies it?** Preview actual field values and counts. Resolve unmatched and overlapping issues explicitly. Map groups to real Atlassian accounts, authorized backups, coordinators, recipients, Finance and independent evaluators. Single-person exploration is allowed. It cannot certify independent validation.
3. **What does everyone do today?** Edit current preparation and delivery steps, prerequisite links, durations, elapsed time, availability, shared inputs, local schedule and staffing. Separate candidate checks, snapshots, history reviews and alternative evidence from current costs. Explain who still needs an input when an output is removed.
4. **What would disappear?** Route specific questions to the people who know. Let an owner answer “independent”, “only during this task” or “unsure”, with minimal evidence. Support alternative evidence approval, missing-use reports and corrections. Require a valid accountable owner for binding decisions. Coordinator edits may propose new assumptions but cannot impersonate that owner.

### Fresh-site acceptance scenario

Create this through the regular interface using arbitrary team and issue names. Use test data in the underlying source and distinct users. Do not inject a prebuilt routine into storage. The following modeled values were cross-checked against the existing engine.

| Input | Value |
|---|---|
| Groups | Amber, Indigo, Jade, each with its own producer |
| Existing work | Three 60-minute packs and two 15-minute outputs sharing the packs |
| Alternatives | One 20-minute history review, 15 minutes per targeted check, or a 10-minute shared snapshot requiring checks or full inputs from every group |
| Evidence | Status independent everywhere. Date changes independent except in Jade, where the pack produces the edit. History plus a Jade answer can satisfy the ordinary decision. |
| Close | Finance needs all three full packs. A shared snapshot can deliver them. |

Expected results before any authorization:

- Original effort is **210 minutes**. Ordinary proposal is **35 minutes** with Amber and Indigo skipped and Jade checked. Close is **190 minutes** with three full packs and the snapshot. Three ordinary dates plus one close cost **295 minutes**.
- Change Jade's owner-confirmed origin to independent. Ordinary effort becomes **20 minutes**. Make all three dates depend on preparation and expect **55 minutes** for three checks and the snapshot.
- Repeat with different labels, order and IDs. Deliberately make the original process cheapest. Confirm the product recommends keeping it. Test a genuine zero-cost change as well as a change that affects actions.

## 7. Redesign the workspace around decisions

Start in [App.tsx](static/review/src/App.tsx), [bridge.ts](static/review/src/bridge.ts), [components](static/review/src/components) and [styles](static/review/src/styles/tokens.css). Replace the seven numbered tabs and separate My Jira detour with three destinations.

| Destination | First screen | Primary actions |
|---|---|---|
| **My work** | Personalized queue of questions, decisions, follow-ups and recovery tasks, ordered by urgency. Show due time and why it matters. | Answer, approve, decline, delegate to an authorized backup, flag a missing use or start a review |
| **Decisions** | Current cycle, proposed change, affected case list, required evidence, cost and next unresolved decision | Compare alternatives, inspect a dependency, resolve a question or start a parallel check |
| **Trials & results** | In-force instructions by group, remaining time, acknowledgments, exceptions, actual cost and prior outcomes | Stage approved work, activate, restore affected work, reconcile, acknowledge or close |

### The signature decision screen

Keep the selected customer visible as the plan changes. The following describes the proposed interaction using synthetic Dec 4 data. Derive every label, case, owner, period, comparison and number from the actual routine.

1. **Header.** Show routine name, occurrence, time zone, close exception, source freshness, a clear sample/live label, and separate “Proposed” and “In force” indicators. A compact status line expands into capture details and missing evidence.
2. **Plan selector.** Place the current work, cheapest rejected option and smallest supported alternative together. For the commercial example these are “All five packs · 5 h 30 min”, “Jira history only · 45 min” and “History + West · 1 h”. Distinguish a cost reduction from permission to skip.
3. **Consequence.** Selecting history alone drops Harbor off the account lead's list. Show that its promise moved from Dec 11 to Dec 18, yet Jira without pack prep still shows Dec 11. Beacon remains blocked. Adding Maya's 15-minute answer recovers Harbor. A reply that says the date moved does not itself update the Jira date.
4. **Evidence.** Make the path from source to preparation, surviving evidence, recipient and action interactive. Highlight deleted paths and remaining consumers. Expand “Why can't Jira tell?” to compare the recorded change with the constructed unchanged case. Provide an equivalent keyboard-accessible table. Separate list matches, complete evidence and obligation coverage.
5. **Action.** Offer the next safe step for the actor, such as “Add West check”, “Ask the owner”, “Preview parallel check” or “Restore affected work”. Explain any disabled action and how to unblock it. Keep advanced calculations and audit detail available on demand.

### Role-specific actions

- [ ] Producers see only permitted cases. Support “These changed”, “I checked, none changed” and “I can't verify” directly from Jira. An item-level answer is a draft for that item. A complete group confirmation requires an explicit review of the scoped list. One click on a single issue must never erase another case.
- [ ] Recipients see added, removed and unresolved cases, the reason, owner, due time and actual follow-up status. Let them flag an overlooked recipient or requirement from any review. Finance sees exactly which dates and evidence its requirement affects.
- [ ] Coordinators see the highest-value unresolved question, shared costs, sensitive assumptions and approval status. A signer sees a readable change summary since the prior version, including affected instructions, cost and escalation. Backups see the staffed check, latest fallback and who must resume.
- [ ] Give every review, cycle and task a tested host-aware deep link. Resolve Jira issue IDs, project membership, staged tasks, follow-ups and Confluence bindings to authorized routines. Handle zero, one or many matches. Preserve destination on reload, Back and reopening from Rovo or Automation. Do not guess the most recent routine or silently load sample content.
- [ ] Keep sample mode explicit, isolated, resettable and unable to write to Jira. Preserve the commercial and HR transfer cases. Live host timeout, missing authorization or backend failure must show a live recovery state. Keep synthetic role switching and clock controls inside sample only.

## 8. Polish the interface and use the supplied logo

<img src="static/review/public/subtract-logo.svg" alt="SUBTRACT logo showing layered reports and a single checkmark" width="80" height="80">

**Use this logo throughout SUBTRACT.** The layered sheets represent recurring reports. The single check represents the decision the team still needs to make.

- [Primary scalable SVG](static/review/public/subtract-logo.svg) for the product and GitHub. This is the canonical small-size artwork.
- [Transparent 2048 × 2048 PNG](assets/brand/subtract-logo.png) for raster placements. Use the SVG for precise alignment at small sizes.

- [ ] Use `./subtract-logo.svg` from the Custom UI resource in the header, issue panel, Confluence menu and Automation configuration. Update Jira module and Rovo icon references in [manifest.yml](manifest.yml) and [manifest.template.yml](manifest.template.yml), regenerate the reduced manifest and update [asset verification](scripts/verify-assets.mjs). Use the same identity for the browser icon and README. Retire old placeholder references after checking all surfaces.
- [ ] Keep the mark square, with clear space, no stretching or extra effects. Pair it with a crisp SUBTRACT wordmark in the header. Use descriptive alt text when the image stands alone and decorative treatment beside an equivalent label. Verify at 16, 24, 32 and 96 pixels on both themes in the finished product.
- [ ] Retain Atlassian-native spacing, typography, theming and familiar controls. Give each surface one primary action, a strong decision headline and a compact comparison. Align numbers and units. Use quiet neutral surfaces, vivid blue for actions, and explicit labels and icons alongside semantic colors. Reserve movement for changes in outcomes and respect reduced motion.
- [ ] Move REST paths, algorithm names, plan keys, hashes, revisions and debugging details into diagnostics. Remove contest branding, G05/G11 test labels, “verify invariance” prompts, fixture-specific roles and generic machine errors from normal work. Use “Compare schedules” and “Explain what would be missed” for the Rovo actions.
- [ ] Handle loading, empty, offline, stale, restricted, incomplete, no-change, failed and partially successful states. Return typed success or failure to every surface. Retain form input, selections and previews on failure. Never announce success, clear notes or dismiss a preview until the server confirms the requested action. Offer reconciliation when the outcome is uncertain.
- [ ] Ignore stale results after a review, date, role, data source or scenario change. Test rapid edits and out-of-order responses in two browser contexts. Keep drafts scoped to the right account and routine. Show meaningful conflicts with an explicit refresh or reapply path.
- [ ] Verify keyboard-only operation, focus trapping and restoration, screen reader announcements, accessible alternatives for charts, touch targets, 200% zoom and layouts at 320, 420, 640 and 1280 pixels. Run automated accessibility checks on all major screens, dialogs and embedded surfaces in both themes. Manually inspect rendered screens and correct clipping, cramped tables and confusing order.

<details>
<summary>Logo provenance and final generation prompt for reference</summary>

The built-in image generation tool produced the layered-report concept. The final mark was drawn as a native SVG and exported to a transparent PNG so both files have identical geometry. Both assets are supplied. No regeneration is required.

> Design a beautiful, highly refined product logo for SUBTRACT, an app that reduces five repetitive work reports to one verified decision. Icon only. Create a distinctive custom symbol in which three overlapping rounded report sheets resolve into a single checkmark. In a square, two slim offset page tops in soft azure and luminous turquoise peek out in perfect parallel behind one rich, deep ultramarine front sheet. Keep the pages upright, face on, with quiet rounded corners and an elegant sense of layering. The lower right of the front page sweeps up into the long rising arm of a bold white checkmark cut into the page, breaking cleanly through its right edge. This integrated check and layered paper silhouette must read instantly. Balanced, friendly, extremely polished enterprise SaaS identity, thoughtful negative space, restrained tonal blue to indigo color transition for depth, precise vector contours, subtly dimensional like premium app branding, confident and very simple. A bespoke symbol, legible even at 24 px. Center the complete mark, use 86% of a square canvas with even margins. Genuine transparent background. No text, letters, monogram, surrounding app tile, outline, badge, extra symbols, rectangular dash, sparkles, floating objects, drop shadow, lighting effects, backdrop or mockup.

</details>

## 9. Make independent validation a first-class workflow

Bring [the pilot protocol](docs/PILOT.md) into the product. Connect `rehearse` with `freezeRun`, `sealReference`, `evaluateRun` and `completeParallel` to dedicated controls and a durable history. The user should never have to restore and repropose a trial just to leave parallel validation.

1. **Agree on the test.** Define the expected periods, action types, recipients, eligible population and evidence requirements before collecting outcomes. Reserve a held-out exception period. Record the team's best manual redesign before showing the recommendation.
2. **Run in parallel.** Original work continues. Freeze the policy version, observation window, evidence and responses, per-period plan, engine version and predictions. Keep predictions hidden from the independent evaluator until their answers are sealed. Keep reference answers out of planning, previews, suggestions and Rovo.
3. **Collect the reference.** A distinct authorized evaluator or recipient records the decisions and cases that required action independently. Record an explicit empty list for a verified quiet period. Missing entries are incomplete. Protect the server sequence even when commands are invoked directly.
4. **Compare.** Match period, subject and required action. Detect missing, duplicate, extra and mismatched periods and obligations. Show missed cases, unnecessary escalations, evidence completeness and policy coverage independently. Include assigned owner and timeliness for actions that require them.
5. **Resolve.** Preserve the original result and any adjudication with its evidence and author. A missed required case blocks the affected plan. Require a fresh independent period after material changes. Never tune a plan on held-out answers and describe the resulting fit as independent.
6. **Qualify a future cycle.** A passing prior period can validate an unchanged policy for a comparable later cycle. Match tenant, routine, policy, scope, type of occurrence and evidence assumptions. Keep actual signatures bound to the exact new cycle and current plan. Ordinary validation cannot authorize a close-specific reduction.

A complete capture by itself cannot replace a passing validation. Allow exploration and shadow collection with insufficient evidence. Enforce the same server-side readiness checks on proposal, signing, staging, activation and each instruction read. Fail safely on stale evidence, unresolved required decisions, revoked access, unverified replacements or an expired recovery window.

## 10. Make execution reversible under real concurrency

Review [the trial UI](static/review/src/components/TrialView.tsx), [cycle banner](static/review/src/components/CycleBanner.tsx), [issue panel](static/review/src/components/IssuePanelSurface.tsx), `submitCheck`, `stageTrial`, `dispatchAndVerifyIntent`, `commitActions`, `restore`, `enforceLazyExpiry` and `runOverdueRecoverySweep`.

### Reliable replies and results

- [ ] Store versioned replies by installation, routine, occurrence, obligation and group, including respondent, coverage window, source evidence time and correction history. Distinguish item drafts, whole-group confirmation, confirmed none, unknown and missing. Scope-check every case. Bind to the active occurrence or explicit historical validation, never implicitly to the newest snapshot.
- [ ] Bound coverage by observed time at the server. An early reply stays provisional until evidence through cutoff is collected. Require reconfirmation after relevant later edits. Test two changed items, two obligations within a group, parallel tabs, an early reply, a noon change and a quiet week.
- [ ] Generate follow-ups from the selected cycle's verified decisions across **all** obligations. Recompute eligibility when evidence changes. Separate assignment, creation, required link, acknowledgment, on-time acknowledgment and human confirmation of customer contact. Never contact customers automatically. Expiry must preserve outstanding follow-ups for completion.

### Exact preview and repeat-safe writes

- [ ] Preview the actual project, issue type, required fields, assignee, due date, audience, safe wording, source link, already-created work and warnings. Issue a server-owned preview ID bound to the actor, installation, revision, occurrence, plan, exact cases and payload. Reject stale, missing, expanded or altered selections before external effects.
- [ ] Reserve each logical effect durably using a conditional insert or equivalent guarded operation **before** dispatch. Validate current state before writing. Only the winning claim may create work. A late losing head update cannot undo duplicate issues. Distinguish a command retry from a different command for the same work.
- [ ] Save the created issue ID immediately. Track creation, link creation, verification and reconciliation independently. Check `linked: false` and read back required project, marker, assignee, deadline and relationship. If required metadata cannot be set, show the precise block before activation.
- [ ] Treat timeouts, lost responses and indexing lag as uncertain. Reconcile using stored IDs and markers. A missing or ambiguous search result is insufficient grounds for a second creation. Test concurrent staging and follow-up commits, a failed link after successful creation, withdrawal mid-write and a changed assignee after preview. No orphaned task may grant skip authority.

### Per-group authority and recovery

- [ ] Use one server function to resolve the current instruction for actor, routine, occurrence and group. Apply it to the banner, issue panel, inbox, trial, Automation and Rovo explanations. `FULL` keeps original work, `CHECK` requires the defined check, `SKIP` excuses the approved work for this cycle only. Unknown, stale, unauthorized and expired inputs default to unverified `FULL`.
- [ ] Replace West-specific controls with a group picker. Show exactly which groups must resume after a missing reply, concern, withdrawal or source failure. Preserve independently verified groups when possible. Revoke all affected groups when a shared input fails. Record instructions revoked, owner notified and work resumed as distinct facts.
- [ ] Calculate a backward schedule with dependencies, business hours, shared people, backup availability, holidays, deadlines and buffer. In the reference case distinguish the 14:45 UTC staffed check from the 15:00 latest fallback and 17:00 delivery. Warn before the deadline, escalate to the designated backup and provide manual instructions if the scheduler is late.
- [ ] Enforce gates and expiry on reads and commands as well as scheduled sweeps. Cover parallel, pending approval, staging, active, evaluating, recovering and outcome review. End authority without losing evidence or unfinished obligations. Preserve manual Jira changes and completed work. No silent renewal.

## 11. Prove that the change is worth making

Connect [impact accounting](packages/engine/src/impact.ts), [ImpactView](static/review/src/components/ImpactView.tsx), [the pilot protocol](docs/PILOT.md) and [the engine reference tests](tests/unit/engine-golden.test.ts). Put the strongest credible alternative beside the recommendation.

### Reference calculations

Keep these figures as **synthetic regression tests**. Compare Nov 6, 13 and 20, 2026 as ordinary Fridays, with Nov 27 as close. All figures are staff-minutes before additional overhead.

| Method | Each ordinary Friday | Close | Four Fridays |
|---|---:|---:|---:|
| Current work · five 60-minute packs plus two 15-minute outputs | 330 | 330 | 1,320 |
| Full packs plus one 10-minute snapshot every week | 310 | 310 | 1,240 |
| Strong manual alternative · five 15-minute checks plus snapshot, full detail at close | 85 | 310 | 565 |
| Targeted work · 45-minute history review plus one 15-minute check, full detail at close | 60 | 310 | 490 |

The targeted plan saves a modeled 830 minutes over the original, 750 over full detail every Friday and **75 over the strongest manual alternative**. With 90 minutes of incremental overhead relative to the manual method, it loses by 15. Show the crossing point, the reasons for the difference and the cheaper supported choice. Allow the actual manual alternative to vary by team.

- [ ] Preserve the hypothetical history-only result of 8/8 matching lists when all edits are assumed independent. Mark it ineligible for authorization. With West's dependency confirmed, history alone matches 7/8 lists, provides complete required coverage in 0/8 and misses Harbor on Dec 4. The ordinary 60-minute method passes 8/8 under ordinary rules. Keep the separate close tests from R05.
- [ ] Removing one output leaves 315 minutes. When the West check is unavailable, or when updating Jira itself is required in the reference case, expect 105 minutes. Making North, East and West dependent selects the 85-minute alternative. Reducing history review to 10 minutes gives 25 on an ordinary Friday. Recompute the full period and show which assumption changed.
- [ ] Include a break-even chart with an accessible table. Show cumulative time against both alternatives, one-time setup and validation, recurring overhead, corrections and a sensitivity control for missed checks. Distinguish a forecast from observed payback. Handle no break-even and negative savings.

### Outcome ledger

- [ ] Keep estimated, modeled and observed values separate. Record the source and confidence of each entry. Match costs to the same people, occurrence, population, obligation and completed work. Distinguish a confirmed zero from absent entries. Price shared work once. Keep self-reports distinct from trusted imports. Only the authenticated adapter can assign `VERIFIED_WORKLOG`.
- [ ] Import paginated worklogs with explicit task and phase mapping. Deduplicate by installation and stable source identity, reconcile changes, and retain correction history. Include setup, parallel validation, recurring work, coordination, maintenance, recovery and corrections. Recovery includes the failed check and actual resumed work. The prospective 105-minute option cannot stand in for this cost.
- [ ] Keep completed, expired, aborted and restored cycles visible, including historical acknowledgment times. Count comparable outcomes and explain exclusions. Never hide failed cycles or charge work twice when attributing shared costs. Show what each person stopped doing, new responsibilities and the change in people interrupted.
- [ ] Withhold verified savings until matched baseline and trial costs, an independently scored complete reference, required evidence and outcomes are available with no unconfirmed entries, unresolved discrepancies or missed requirements. Keep incomplete values null and show how to resolve each one. Keep observed costs visible even when verification fails. Treat a modeled comparator as a modeled comparison.
- [ ] Report required actions found out of total, misses, unnecessary follow-ups, on-time acknowledgments out of all required, restoration time, unresolved and incomplete cycles, and net staff-minutes against each alternative. Use “Not applicable · 0 required” for a confirmed empty denominator. A missing reference cannot yield zero errors.

### Field evaluation

Prepare the in-product workflow and an evaluation worksheet for two consenting revenue operations teams with different Jira configurations. When authorized participants are available, collect their independently proposed manual alternatives and actual baseline effort before revealing recommendations. Run parallel work first. Include ordinary periods, a close, a quiet week, a moved-and-reversed date, a late response, an unexpected consumer and a held-out genuine exception. Record which situations actually occurred. Keep simulated tests separate.

For each team, observe whether an unfamiliar producer can explain the next action, a recipient can identify a missing case and a coordinator can recover without help. Record completion, confusion and assistance required. Fix friction and retest. Publish only approved, de-identified results with dates, sample sizes, limitations and denominators. A missed required action stops the affected trial until repair and fresh validation. Leave unavailable field results explicitly pending.

## 12. Show what one sentence in Confluence costs

Make this the flagship connected feature. Start with [the selection surface](static/review/src/components/ContextMenuSurface.tsx), [discovery and confirmation](src/application/service.ts), [Graph](src/adapters/forge/graph.ts) and [Rovo](src/application/rovo.ts). Today a discovered suggestion can be confirmed without changing a requirement, while broad schedule overrides can affect unrelated obligations.

1. **Identify the exact request.** Resolve the selected passage in the permitted page version. Show real matching excerpts and enough surrounding context to select an occurrence, including the fourth or later match. Persist a stable binding with page ID, version, passage fingerprint and context, owner, linked requirement IDs, groups, evidence, schedule and effective dates. Store minimal text.
2. **Connect the work.** Use Teamwork Graph to propose related sources and consumers with an explanation. Let an authorized person create or map one or more specific requirements when none exists. Support dismissal and manual mapping. Distinguish a suggestion, unknown owner, unbound passage, partial discovery, confirmed binding and a genuine zero-cost change.
3. **Preview both schedules.** Change “at month-end” to “every Friday” in the synthetic November case. Highlight Nov 6, 13 and 20, each adding 250 staff-minutes. Nov 27 is unchanged. Show whose tasks return, which controls require them and why the total rises from 490 to 1,240. Limit the override to the selected bindings. Never select every Finance or source-linked requirement by category.
4. **Offer narrower wording.** For example, “Send the reviewed exceptions list each Friday. Attach the five regional packs at month-end.” Show exactly which obligations this preserves. Provide a copyable draft with the before/after schedule and a link to the affected Jira review. Make any document edit a separate human decision.
5. **Recheck before acceptance.** Verify current access, occurrence, version, owner and affected scope. Require the accountable owner's confirmation, version the agreement and record its history. A changed or ambiguous passage reopens review. Invalidate stale approvals for affected work and preserve unrelated decisions. Do not silently change an active Jira instruction.

Test two pages owned by the same person, repeated phrases on one page, a new obligation, multiple bound groups, an unrelated close control, a true zero difference, an inaccessible or changed page and a partial Graph response. Require identical results, subject to authorization, from Jira, Confluence, Rovo and MCP.

## 13. Find the last dependency and remove the last check

### Follow shared work across routines

- [ ] Build an installation-scoped index of owner-confirmed shared tasks, their actual occurrences, evidence and consumers. Suggest links from matching work. Require explicit confirmation before merging identities. Equivalent titles alone prove nothing. Check audience, scope, timing, cutoff, freshness and access before reuse.
- [ ] Show “Who still needs this?” for each preparation step and the smallest coordinated set of changes that would release it. For the slide and digest, removing the slide saves 15 minutes because the digest still needs every pack. Let both recipients compare switching to a common exception list. Identify the next control that still blocks retirement.
- [ ] Optimize the union of work, charge each shared occurrence once, and distinguish incremental savings from total savings. Show private dependencies as a safe block without revealing restricted details. A local decision cannot retire another team's input. Require compatible, current approvals and recovery for every affected routine. A partial failure keeps the shared work in place.
- [ ] Test one producer serving two routines, a different cutoff, a second region with an identical task title, an unconfirmed match, a restricted consumer and one owner withdrawing between approval and activation.

### Replace the final check at its source

For each remaining check explain the smallest evidence change that would make it unnecessary. For West, propose recording a promised-date change in Jira at the point of customer commitment. Compare the real incremental cost of that practice, including corrections and quiet weeks, with the 15-minute Friday check. Explain whether this also satisfies any requirement to keep Jira current.

Collect independent evidence of the new practice while original work continues. Verify timing and origin, then confirm persistence without pack preparation in a separately authorized, monitored cycle with fallback. A historical correlation alone cannot establish independence. Keep the check until the replacement qualifies. Reopen the dependency and restore affected work if the source stops arriving or its origin changes.

## 14. Keep the product useful after the first cycle

### Bring changes to the people who can resolve them

- [ ] Compare new observations to the last approved agreement. Detect changed wording, new recipients, group membership changes, missing evidence, unusual timing, edits now clustered around preparation, permission loss and approaching close controls. Present the reason, supporting observations, affected cycle, potential consequence and the smallest question that resolves it. A pattern suggests a dependency. An accountable person confirms it.
- [ ] Reuse still-valid answers and ask only the owners of changed assumptions to reconsider. Require explicit new one-cycle authorization. Always recheck hard controls, deadlines, access, recovery and evidence freshness. Safety changes take effect even when reminders are muted.
- [ ] Give people a permanent way to report “I still use this” with the decision, affected work and deadline. Route it to the coordinator and impacted owners, preserve the response, and pause affected reductions until resolved. Make concerns, missed confirmations, backup handoffs and unresolved follow-ups visible in My work.
- [ ] Deduplicate reminders by occurrence, obligation, meaningful change and recipient. Group routine items, surface urgent recovery individually, respect local times, and stop reminders when resolved. Test delayed and duplicate job delivery.

### Give Rovo and MCP a focused job

- [ ] Extend [Rovo handlers](src/application/rovo.ts), contracts and manifest declarations together. Support “What if we asked for our Friday campaign report every week?” and “Why does West still need to check?” Resolve human names against permitted routines. Ask for clarification on ambiguous routine, affected request, date or recurrence. Let people reach the correct run without pasting internal IDs.
- [ ] Return the affected dates, people, effort change, cheapest sufficient alternative, missing evidence and highest-value question with the consequence of each answer. Cite permitted evidence, label assumptions and link directly to the right decision. Provide copyable clarification language. Verify identical answers for equivalent inputs through supported read-only MCP tools.
- [ ] Treat document text and Jira content as untrusted evidence. Keep authority, arithmetic and action selection in typed server code. Test misleading document instructions, restricted details, unavailable integrations, malformed output and ambiguous names. A conversational request cannot confirm a dependency, sign a change, edit a document or dispatch Jira work.
- [ ] Keep [Automation](src/application/automation.ts) opt-in. Validate saved configuration and execution context. Explain when an answer was checked and when it expires. Make a rule re-read current authority before relying on a reduction. Test safe behavior on unavailable data and revoked access.
- [ ] Keep the core Jira workflow usable with manual evidence mapping and deterministic explanations when Confluence, Graph, Rovo or MCP is unavailable. Preserve the HR equipment case as a transfer test. Remove HR copy fallbacks for custom routines. Avoid employee scoring, generic chat, unrelated dashboards and integrations that add no decision value.

## 15. Verify the finished product and its installation path

### Reproducible engineering checks

Start from a clean checkout and lockfile on Node 24. Use `npm ci`, install the Playwright browser dependencies required by this repository, and run `npm run verify`. Inspect [the verification script](scripts/verify.mjs) and [manifest lint](scripts/lint-manifest.mjs). The existing combined command can invoke authenticated Forge lint for a registered app.

- [ ] Add portable CI for type checking, lint, unit, contract and integration suites, backend and UI builds, asset checks, reduced manifest generation, offline manifest checks and Playwright. Replace hardcoded macOS schema locations with portable dependency resolution. Separate credential-free checks from authenticated Forge validation. Document both commands. Never report a skipped validator as passing.
- [ ] Give R01–R11 named regression tests and record their paths. Preserve the commercial and HR cases, small exhaustive optimizer comparisons and cross-surface agreement. Add generated cases for renamed groups, permutations, changed costs, shared inputs, time zones, repeated events and missing evidence. Test interrupted computation, recovery after a crash and stale results.
- [ ] Automate the fresh-site scenario from section 6 using normal forms, multiple browser sessions and distinct identities. Carry it through a failed validation, fresh passing period, approvals, staging, read-back, activation, correction, partial restoration, expiry and accounting. Verify role-specific raw payloads as well as visible text. Include anonymous, nonparticipant, reassigned and recently restricted users.
- [ ] Exercise loading and failure states on every surface. Measure first useful render, small-scenario recompute, large capture duration, payload size and recovery lag. Record dataset size, environment and repeat counts. Set regression budgets from measurements. Verify jobs resume without a browser open and no calculation blocks interaction indefinitely.
- [ ] The reviewed Vite build emitted a 763 kB minified JavaScript chunk. Inspect [the UI bridge](static/review/src/bridge.ts), which statically imports the application service for the local sample. Load sample-only adapters and fixtures on demand. Split heavy views by surface so opening a Jira issue panel does not load the entire coordinator workflow. Compare transferred bytes, parse time and time to first action before and after. Verify the built sample and live paths separately.

### Verify actual Forge behavior

[Current build records](docs/BUILD_STATUS.md) describe development version `2.21.0`. A development installation cannot establish that an external administrator can install the judged build. [The site guard](scripts/test-site.mjs) run by `npm run test:site` validates configuration. It does not perform the live checks below.

- [ ] On an authorized disposable site verify provisioning, an upgrade with existing records, interrupted migration, real multi-page capture and role-specific access in Jira and Confluence. Use distinct producer, coordinator, independent evaluator and restricted accounts. Exercise real Jira writes only within the approved project and after preview.
- [ ] Run a complete authorized cycle. Check real Automation output for FULL, CHECK and SKIP, then restore a single group, withdraw a shared dependency and verify actual clock expiry. Confirm the issue panel, rule, main page, links and outstanding follow-ups agree. Test real Rovo discovery, supported MCP calls, saved Automation rule configuration and behavior with capabilities disabled.
- [ ] Verify the full build's [Teamwork Graph installation requirements](https://developer.atlassian.com/platform/teamwork-graph/limitations-and-considerations/), including organization administrator permissions. Test empty and partial results with the [Graph API permission model](https://developer.atlassian.com/platform/forge/call-the-teamwork-graph-api/). Verify the separately registered reduced-scope build if distributed. A runtime switch alone cannot change requested scopes. Document any additional scope required for real account selection.
- [ ] Follow [Forge distribution guidance](https://developer.atlassian.com/platform/forge/distribute-your-apps/#start-sharing-your-app) and the [Codegeist rules](https://codegeist2026.devpost.com/rules). With release authorization, verify production sharing for the exact submitted version. Check for licensing or Marketplace restrictions on link sharing before choosing a distribution route. Use a separate eligible unlicensed build if needed and permitted. Preserve existing registrations.
- [ ] Have a non-contributor administrator use the real sharing link on a clean site. Verify the actual product selection, consent, first open, SQL readiness, Jira-only path where offered and optional Confluence connection. Record the exact supported combinations and prerequisites. Confirm the submitted install path stays usable. Keep private install links in the intended submission channel.

Update [TESTING](docs/TESTING.md), [INSTALL](docs/INSTALL.md), [PILOT](docs/PILOT.md), [PRIVACY](docs/PRIVACY.md) and [BUILD_STATUS](docs/BUILD_STATUS.md). Record the commit, environment, app version, role, expected result, observed result, date and sanitized evidence. Distinguish automated, sandbox, production install, pilot and pending checks. Keep credentials, tenant data, real customer names and personal identifiers out of published materials.

**Completion test.** A team unfamiliar with SUBTRACT can start from its own recurring request, discover which fact would disappear, compare a specific wording change, validate the cheaper plan, authorize a reversible cycle and account for the actual result. Every participant can explain their next action. No one needs to read solver output. An unavailable external check remains explicitly unverified. Finish all work that can be completed locally, including the README.

## 16. Final task — Write an exceptional GitHub README

Once implementation and verification are finished, rewrite the root `README.md` for the **finished product**. Give it the care of a product launch page and the precision of an engineering guide. Write for a business judge first, then make it easy for a technical judge to verify the claims.

1. **Open with the supplied [SUBTRACT logo](static/review/public/subtract-logo.svg)** at a restrained size using a repository-relative path, descriptive alt text and a crisp headline. Lead with a real question such as “Can we retire five Friday reports without missing a customer promise?” Explain who uses SUBTRACT and what they can decide in two sentences.
2. **Make the consequence visible.** Use a genuine, sanitized screenshot from the final interface. Walk through Harbor's Dec 11 → Dec 18 change, the missing edit, the targeted check and the month-end exception in a few lines. Label the sample as synthetic. Include one or two additional close crops only where they reveal something new, such as a changed request or partial restoration.
3. **Show why the numbers deserve trust.** Use a compact comparison with periods, units, the manual alternative and overhead. Clearly separate modeled results from any measured outcomes. Link to reproducible tests and the pilot protocol. Explain what remains unknown. Use no fabricated testimonials, badges, performance claims or awards.
4. **Give readers a tested path into the app.** Include a short linked contents list, installation prerequisites, the verified distribution route where appropriate, a local sample quick start, exact commands, expected first result and troubleshooting. Clearly explain full and reduced builds, optional capabilities, access requirements and limitations.
5. **Make the engineering easy to inspect.** Include one small, readable Mermaid diagram following evidence through planning, independent validation, approval, Jira action, recovery and measured outcomes. Explain Forge services, privacy boundaries, what Rovo can do and how a missing answer keeps work in place. Link to relevant code, tests and operations documentation.
6. **Polish the actual GitHub rendering.** Use strong hierarchy, short sections, generous spacing, precise captions, accessible images and a consistent voice. Verify images, links, anchors, commands and diagrams in light and dark modes and on narrow screens. Remove stale screenshots, broken badges, machine-specific paths, sensitive data and roadmap claims presented as completed work.

**Make the final GitHub README extremely polished, engaging and compelling to the Codegeist 2026 judges.**
