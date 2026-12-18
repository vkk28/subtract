# SUBTRACT — Impact & Pilot Evaluation Protocol

> Status: no pilot has been run. Every effort figure in this repository is modeled from the configured routine. Do not quote a measured saving until a supervised pilot records one.

> **Current status:** No supervised live business-team pilot has been run yet. Sample-workspace numbers are **synthetic modeled/fixture results** from the §7 reference case. The 2026-12-18 live checks in a disposable `SUBTEST` sandbox (5 seeded tasks, one-scope routine, 100 min modeled over 4 cycles) verified behavior, not business outcomes, and recorded no effort entries. Never report synthetic or sandbox figures as measured pilot outcomes.

---

## 1. Blind Comparison & Validation Rules

Before revealing SUBTRACT's recommended plan to a pilot team:

1. **Manual baseline:** Ask an experienced operations coordinator to propose the best manual redesign (for example, replacing all 5 full packs with 5 short checks plus a 10-minute snapshot on ordinary Fridays, keeping 5 full packs at close).
2. **Recipient obligations:** Ask each recipient (e.g. Leadership, Operations, Account Lead, Finance) to specify the exact decisions and required customer/case follow-ups independently.
3. **Held-out exception period:** Reserve at least one period containing a real exception for blind validation.
4. **Freeze first:** Run `rehearse` with `freezeRun: true` to persist the plan hash and prediction digest **before** sealing or comparing against the evaluator's reference set (`sealReference` → `evaluateRun`).
5. **Adjudicate discrepancies:** Reconcile every mismatch against independently held evidence (never assume an old report is automatically right). Do **not** auto-fit a plan to held-out answers.

---

## 2. Effort & Outcome Ledger

Record one entry per distinct task or imported Jira worklog (deduplicated by `(routineId, cycleKey, sourceKey)`). Keep the three categories strictly separate:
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
- **Withholding rule:** Whenever evidence is incomplete, an effort entry is `UNCONFIRMED`, or a required case is missed, verified savings are **withheld** (`null`).
- **Release blocker:** Treat any missed required case as a release blocker for the affected routine until repaired and retested on a new independent period.
