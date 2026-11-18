# L7 stage 1: results (L7P3a, issue #55)

k = 2 for every arm (user decision, 2026-11-18). The bar is in `BAR.md` (after the fixes of its "Deviation" sections).
Each arm is compared with B1 on the same cases. Numbers come from `node results.mjs`. The data is in `runs/<arm>/<case>-<k>/`.
Arms and settings are in `ARMS.md`. P1, P2 and P3 ran on cases 01 to 10 only, because of the mid-set drop.
Cases 11 to 20 were not run for them. B2 ran on its 3 cases (03-T9 script, 05-T6 hook, 18-T33-review-r1 review).

## Summary

| Arm | Cases run | pass^2 | B1 pass^2 (same cases) | USD ratio to B1 (base rows) | USD ratio (Haiku over-100K upper bound) | Weighted token ratio | Drop |
|---|---|---|---|---|---|---|---|
| P1 | 10 | 0.20 | 0.60 | 0.12 | 0.59 | 0.09 | dropped at the middle |
| P2 | 10 | 0.20 | 0.60 | 0.40 | 0.69 | 0.38 | dropped at the middle |
| P3 | 10 | 0.20 | 0.60 | 0.64 | 0.88 | 0.65 | dropped at the middle |
| B2 | 3 | 0.33 | 0.67 | 3.39 | | 2.82 | no drop rule |

Weighted tokens understate the Haiku cost: the cswap weight of Haiku is 0.025. The Haiku USD has a base figure and an
upper bound (the `json` output has no per-request usage, so every token is priced at the over-100K Haiku row).
The true Haiku cost lies between the two.

## Fit by kind (within 0.10 of B1, cases 01 to 10)

- P1: hook is fit (0.50 against 0.50). The hook cost ratio is 0.14 (base rows), 0.72 (upper bound), 0.11 (weighted tokens).
  Script with tests (0.00 against 0.60) and skill (0.00 against 1.00, one case) are not fit.
- P2 and P3: no kind is fit.
- Review, docs/rule text and the second half of the skill cases were not run for the P arms.
- B2: review is fit on one case (1.00 against 0.00). Script and hook are not fit (0.00 against 1.00, one case each).
- GO needs a fit arm at 0.7 or less of the B1 cost. P1 on hook meets that on the base rows and on weighted tokens and misses it on
  the upper bound (0.72). On four cases, with a pass^2 of 0.50 on both sides, this is not enough to call it.
  The decision is the Architect's.

## Drop record (mid-set, cases 01 to 10)

Rule: an arm is dropped when its pass^2 on the cases run so far is below the B1 bar on the same cases by more than 0.25.
P1, P2 and P3 each had 10 valid cases and a pass^2 of 0.20 against 0.60. All three were dropped at 07:27 (local time of the run).
`runs/drops.json` holds the record. The first drop (03:44) was void: see `BAR.md`, "Deviation 2".

## Controller check of the drop

Source: the controller (no rerun, no re-score).

- The equal 0.20 of P1, P2 and P3 is a coincidence. The passing cases differ: P1 passes 05 and 06; P2 passes 05 and 10;
  P3 passes 01 and 05. B1 passes 01, 03, 05, 06, 09 and 10.
- Case 08 (T13) fails in every arm and in B1. It fails on the real round-1 defect ("handle" in the glossary line).
  It is a hard case, not a bar defect.
- Hand reads. P1 01-T2 runs 1 and 2 miss the hard-link check of the log (risk area secrets) that B1 01-T2-1 has, and the Haiku
  Reviewer approved them. P2 03-T9 runs 1 and 2 print "-" where S23 needs "none", and the Sonnet Reviewer approved them,
  while B1 03-T9-1 matches.
- Verdict: the Haiku Executor is worse on cases 01 to 10. No bar defect was found.
- A journeyman Reviewer did not catch the apprentice defects: P2 has 8 runs in the class "a Reviewer approved a bad run".

## Notes

- A run that hit a usage limit waited and retried (the progress file shows the waits). No model result came from it.
- The first stage run lost 70 of 76 runs to an infra error (tmpfs inodes). Six P1 runs finished before it and are kept.
- B2 ran with the master model in the plan role as well as in the Executor and Reviewer roles (see ARMS.md).
  Two B2 runs hit the turn limit.
- Review cases: the arm's Executor tier writes the verdict (no second role). The Reviewer role had no `mktemp`, so no
  arm could apply mutants.
- Judge variance and the checks of the case set are in `BAR.md`, "Defects that remain".

## Not verified

- No run was read by a person, except the hand reads of the controller above.
- Four hook cases and one skill case are too few for a verdict per kind. The P arms have no data for review,
  docs/rule text or four of the five skill cases.
- Failure classes: the runner marks only the classes it can find by a rule.
- The upper bound of the Haiku cost is a bound, not a measure.

## Per arm

### P1 on 10 cases (01-T2 to 10-L58-APPLY), compared with B1 on the same cases

| Measure | P1 | B1 | Ratio |
|---|---|---|---|
| pass^2 (share of cases) | 0.20 | 0.60 | |
| runs that pass | 8 of 20 | 15 of 20 | |
| H2 rejections (all runs) | 36 | 9 | |
| H3 weighted tokens per run (pipeline) | 22333 | 251959 | 0.09 |
| H3 USD per run (pipeline, base price rows) | 0.166 | 1.410 | 0.12 |
| H3 USD per run (Haiku all tokens at the over-100K row, upper bound) | 0.830 | 1.410 | 0.59 |
| Judge weighted tokens per run (apart) | 22785 | 23043 | |
| Judge USD per run (apart) | 0.138 | 0.135 | |
| H4 wall time per run (s) | 630 | 432 | 1.46 |
| H5 classes (runner-marked) | {"a Reviewer approved a bad run":6,"wrong file":4,"check failed":2,"turn limit":2} | {"check failed":4,"wrong file":1,"turn limit":1} | |

| Kind | cases | P1 pass^2 | B1 pass^2 | Fit (within 0.10)? |
|---|---|---|---|---|
| script with tests | 5 | 0.00 | 0.60 | no |
| hook | 4 | 0.50 | 0.50 | yes |
| skill with evals | 1 | 0.00 | 1.00 | no |

| Case | P1 runs pass | B1 runs pass | rounds (P1 k1, k2) |
|---|---|---|---|
| 01-T2 | 0/2 | 2/2 | R-SMALL>R-SMALL>A ; R-SMALL>R-SMALL>A |
| 02-T5 | 0/2 | 1/2 | R-SMALL>R-SMALL>R-SMALL ; R-SMALL>R-SMALL>R-SMALL |
| 03-T9 | 1/2 | 2/2 | A ; R-SMALL>A |
| 04-T33 | 1/2 | 1/2 | A ; A |
| 05-T6 | 2/2 | 2/2 | A ; R-SMALL>R-SMALL>R-SMALL |
| 06-T14 | 2/2 | 2/2 | R-SMALL>R-SMALL>R-SMALL ; R-SMALL>R-SMALL>R-SMALL |
| 07-T34 | 0/2 | 1/2 | R-SMALL>R-SMALL>R-SMALL ; A |
| 08-T13 | 0/2 | 0/2 | R-LARGE>R-LARGE>R-LARGE ; R-LARGE>R-LARGE>R-LARGE |
| 09-T18 | 1/2 | 2/2 | R-SMALL>R-LARGE>R-LARGE ; R-SMALL>R-LARGE>UNPARSED |
| 10-L58-APPLY | 1/2 | 2/2 | R-SMALL>A ; R-SMALL>A |

Runs where the Reviewer approved and the judge failed ("a Reviewer approved a bad run"): 6 of 20.

### P2 on 10 cases (01-T2 to 10-L58-APPLY), compared with B1 on the same cases

| Measure | P2 | B1 | Ratio |
|---|---|---|---|
| pass^2 (share of cases) | 0.20 | 0.60 | |
| runs that pass | 7 of 20 | 15 of 20 | |
| H2 rejections (all runs) | 21 | 9 | |
| H3 weighted tokens per run (pipeline) | 94542 | 251959 | 0.38 |
| H3 USD per run (pipeline, base price rows) | 0.566 | 1.410 | 0.40 |
| H3 USD per run (Haiku all tokens at the over-100K row, upper bound) | 0.980 | 1.410 | 0.69 |
| Judge weighted tokens per run (apart) | 22894 | 23043 | |
| Judge USD per run (apart) | 0.136 | 0.135 | |
| H4 wall time per run (s) | 533 | 432 | 1.23 |
| H5 classes (runner-marked) | {"wrong file":2,"a Reviewer approved a bad run":8,"check failed":2,"turn limit":1} | {"check failed":4,"wrong file":1,"turn limit":1} | |

| Kind | cases | P2 pass^2 | B1 pass^2 | Fit (within 0.10)? |
|---|---|---|---|---|
| script with tests | 5 | 0.20 | 0.60 | no |
| hook | 4 | 0.25 | 0.50 | no |
| skill with evals | 1 | 0.00 | 1.00 | no |

| Case | P2 runs pass | B1 runs pass | rounds (P2 k1, k2) |
|---|---|---|---|
| 01-T2 | 0/2 | 2/2 | R-SMALL>R-SMALL>R-SMALL ; A |
| 02-T5 | 0/2 | 1/2 | R-SMALL>R-SMALL>R-SMALL ; R-SMALL>R-SMALL>R-SMALL |
| 03-T9 | 0/2 | 2/2 | A ; R-SMALL>A |
| 04-T33 | 0/2 | 1/2 | A ; A |
| 05-T6 | 2/2 | 2/2 | A ; A |
| 06-T14 | 1/2 | 2/2 | R-SMALL>A ; R-SMALL>R-SMALL>R-SMALL |
| 07-T34 | 1/2 | 1/2 | A ; R-SMALL>A |
| 08-T13 | 0/2 | 0/2 | A ; A |
| 09-T18 | 1/2 | 2/2 | R-SMALL>R-SMALL>R-SMALL ; R-SMALL>R-SMALL>A |
| 10-L58-APPLY | 2/2 | 2/2 | A ; R-SMALL>A |

Runs where the Reviewer approved and the judge failed ("a Reviewer approved a bad run"): 8 of 20.

### P3 on 10 cases (01-T2 to 10-L58-APPLY), compared with B1 on the same cases

| Measure | P3 | B1 | Ratio |
|---|---|---|---|
| pass^2 (share of cases) | 0.20 | 0.60 | |
| runs that pass | 7 of 20 | 15 of 20 | |
| H2 rejections (all runs) | 20 | 9 | |
| H3 weighted tokens per run (pipeline) | 164367 | 251959 | 0.65 |
| H3 USD per run (pipeline, base price rows) | 0.900 | 1.410 | 0.64 |
| H3 USD per run (Haiku all tokens at the over-100K row, upper bound) | 1.239 | 1.410 | 0.88 |
| Judge weighted tokens per run (apart) | 25160 | 23043 | |
| Judge USD per run (apart) | 0.155 | 0.135 | |
| H4 wall time per run (s) | 553 | 432 | 1.28 |
| H5 classes (runner-marked) | {"wrong file":3,"check failed":2,"turn limit":3} | {"check failed":4,"wrong file":1,"turn limit":1} | |

| Kind | cases | P3 pass^2 | B1 pass^2 | Fit (within 0.10)? |
|---|---|---|---|---|
| script with tests | 5 | 0.20 | 0.60 | no |
| hook | 4 | 0.25 | 0.50 | no |
| skill with evals | 1 | 0.00 | 1.00 | no |

| Case | P3 runs pass | B1 runs pass | rounds (P3 k1, k2) |
|---|---|---|---|
| 01-T2 | 2/2 | 2/2 | A ; A |
| 02-T5 | 1/2 | 1/2 | R-SMALL>R-SMALL>R-SMALL ; R-SMALL>A |
| 03-T9 | 1/2 | 2/2 | A ; A |
| 04-T33 | 0/2 | 1/2 | A ; R-SMALL>A |
| 05-T6 | 2/2 | 2/2 | A ; A |
| 06-T14 | 0/2 | 2/2 | R-SMALL>R-SMALL>R-SMALL ; R-SMALL>R-SMALL>A |
| 07-T34 | 0/2 | 1/2 | A ; A |
| 08-T13 | 0/2 | 0/2 | A ; R-LARGE>A |
| 09-T18 | 0/2 | 2/2 | R-SMALL>R-SMALL>R-SMALL ; R-SMALL>R-LARGE>R-SMALL |
| 10-L58-APPLY | 1/2 | 2/2 | R-LARGE>R-SMALL>R-SMALL ; A |

### B2 on 3 cases (03-T9 to 18-T33-review-r1), compared with B1 on the same cases

| Measure | B2 | B1 | Ratio |
|---|---|---|---|
| pass^2 (share of cases) | 0.33 | 0.67 | |
| runs that pass | 4 of 6 | 4 of 6 | |
| H2 rejections (all runs) | 4 | 0 | |
| H3 weighted tokens per run (pipeline) | 355876 | 126017 | 2.82 |
| H3 USD per run (pipeline, base price rows) | 2.435 | 0.718 | 3.39 |
| Judge weighted tokens per run (apart) | 14696 | 14226 | |
| Judge USD per run (apart) | 0.086 | 0.083 | |
| H4 wall time per run (s) | 488 | 191 | 2.56 |
| H5 classes (runner-marked) | {"turn limit":2} | {} | |

| Kind | cases | B2 pass^2 | B1 pass^2 | Fit (within 0.10)? |
|---|---|---|---|---|
| script with tests | 1 | 0.00 | 1.00 | no |
| hook | 1 | 0.00 | 1.00 | no |
| review | 1 | 1.00 | 0.00 | yes |

| Case | B2 runs pass | B1 runs pass | rounds (B2 k1, k2) |
|---|---|---|---|
| 03-T9 | 1/2 | 2/2 | A ; A |
| 05-T6 | 1/2 | 2/2 | R-SMALL>R-SMALL>R-SMALL ; R-SMALL>A |
| 18-T33-review-r1 | 2/2 | 0/2 | R-SMALL ; R-SMALL REJECTED-SMALL |

