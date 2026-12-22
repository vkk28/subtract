# Subtract — Impact & Pilot Evaluation Protocol

> No live business pilot has run. All sample effort figures are synthetic. The December sandbox walkthrough collected no time measurements.

## Two-team worksheet

Make a separate private copy for each consenting operations team. Use different Jira configurations and pseudonymous IDs. Before revealing the recommendation, record consent scope and date, configuration version, case inclusion rules, fallback time, independent evaluator and the coordinator’s best manual alternative. Run parallel first. Keep synthetic exercises on a separate sheet.

| Team | Project mapping and period | Baseline minutes and people | Manual design and cost | Freeze and seal references | Exceptions and disposition |
|---|---|---|---|---|---|
| A | | | | | |
| B | | | | | |

Repeat this row for each actor and task on each date. Preserve worklog revisions and evidence references privately.

| Date and role | Task and phase | Minutes and evidence | Required and predicted actions | Due and acknowledged | Correction, fallback and outcome |
|---|---|---|---|---|---|
| | | | | | |

For each team mark ordinary, close, quiet, moved then reversed, late reply, unexpected consumer and held-out genuine exception as observed, absent or unknown. Record misses, false alerts, delays and withdrawal reasons. Stop reductions after a miss. Compare only matched cohorts. Report zero and negative outcomes alongside positive ones.

## 1. Blind Comparison & Validation Rules

Before revealing SUBTRACT's recommended plan to a pilot team:

1. **Manual baseline:** Ask an experienced operations coordinator to propose the best manual redesign (for example, replacing all 5 full packs with 5 short checks plus a 10-minute snapshot on ordinary Fridays, keeping 5 full packs at close).
2. **Recipient obligations:** Ask each recipient (e.g. Leadership, Operations, Account Lead, Finance) to specify the exact decisions and required customer/case follow-ups independently.
3. **Held-out exception period:** Reserve at least one period containing a real exception for blind validation.
4. **Freeze first:** Run `rehearse` with `freezeRun: true` to persist the plan hash and prediction digest **before** sealing or comparing against the evaluator's reference set (`sealReference` → `evaluateRun`).
5. **Adjudicate discrepancies:** Reconcile every mismatch against independently held evidence (never assume an old report is automatically right). Do **not** auto-fit a plan to held-out answers.

---

## 2. Effort & Outcome Ledger

In **Results**, choose the scheduled date and phase. Select a captured issue or verified task, preview the interval and check corrections and missing entries. Import only after reconciling the mapping. Repeat the preview for edits, removals and access changes. The app does not poll Jira for worklog changes. Refresh the old window before moving a log to another occurrence. A worklog can be allocated once per installation. Count shared work once in the worksheet too.

Closing a completed live cycle freezes its own predictions. In **Validation**, have a separate evaluator select the dated outcome, seal every answer and score it before changing the capture or configuration. Results use the latest completed occurrence and its recorded actions. Historical counts remain visible by date. A scored outcome cannot authorize a future trial. Keep the following categories separate.
- **ESTIMATED** — baseline estimates before running the trial.
- **MODELED** — solver-calculated recurring minutes.
- **OBSERVED** — actual recorded time (self-reported or verified Jira worklogs).

Include every phase so hidden overhead is never erased:
- `SETUP` (one-time configuration, field mapping, approval discussions)
- `PARALLEL` (running the new workflow alongside the old one)
- `RECURRING` (steady-state cycle work)
- `RECOVERY` (failed short check time **plus** restored full work — note the prospective 105-minute option is **not** an actual recovery cost!)
- `CORRECTION`, `COORDINATION`, `MAINTENANCE`

---

## 3. Formulas (Implemented in `packages/engine/src/impact.ts`)

```text
net time returned       = original cost for comparable cycles − all trial costs
increment over manual   = best manual cost for the same cycles − all trial costs
missed required cases   = expected subject/action pairs − predicted pairs
unnecessary escalations = predicted subject/action pairs − expected pairs
on-time acknowledgment  = required pairs acknowledged on time / all required pairs
```

- Always report denominators. When `all required pairs == 0`, display **Not applicable (0 required cases)**.
- Allow **negative savings** whenever setup or recovery exceeds gross time saved.
- In the synthetic 4-Friday calendar (Nov 6, 13, 20, 27, 2026):
  - Original: **1,320 min** (4 × 330)
  - All full + snapshot every Friday: **1,240 min** (4 × 310)
  - Short checks everywhere + full close (manual baseline): **565 min** (3 × 85 + 310)
  - Targeted optimal: **490 min** (3 × 60 + 310)
  - Gross difference vs original: **830 min** (13 h 50 min)
  - Difference vs "every Friday" full detail: **750 min** (12 h 30 min)
  - Difference vs good manual alternative: **75 min** — setup overhead can easily erase that advantage!
- **Withholding rule:** Whenever evidence is incomplete, an effort entry is `UNCONFIRMED`, any adjudication discrepancy remains unresolved (`DISCREPANCY_OPEN` / `CONFIRM_MISS` without an independent `DISCREPANCY_RESOLVED`), or a required case is missed, verified savings are **withheld** (`null`). Run authors cannot self-adjudicate discrepancies on their own run.
- **Buyer economics & stress tests:** The break-even panel supports editing the manual comparator per occurrence (and locking it prospectively in live mode via `saveValidationPlan`), exact reversal triggers, role-level effort shifts, and a seeded sensitivity sweep. Generated sensitivity scenarios are strictly modeling aids — never customer traction or empirical probabilities.
- **Release blocker:** Treat any missed required case as a release blocker for the affected routine until repaired and retested on a new independent period.
