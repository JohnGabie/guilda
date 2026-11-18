# L7 stage 1: the B1 bar (L7P3a, issue #55)

B1 is a journeyman Executor and a journeyman Reviewer (sonnet, high effort), on the 20 cases, k = 2 (40 pipelines).
It ran on 2026-11-18. The bar was fixed after B1 ran: see "Deviation". The judge passed L7-V2 before B1 (round 1)
and again after the fix (round 2), both 10 of 10, in `runs/_v2/`. The tables below are the output of `node bar.mjs B1`. The data is in `runs/B1/<case>-<k>/`.

## Rule (copied from the spec, written before the arms ran)

- A run passes when the checks of its brief pass and the blind judge approves it against the key.
- A check passes when it exits 0, or when it already fails at the case base and the run adds no new finding
  against the same check (the Architect, 2026-11-18). `base-checks.json` records the base output.
- pass^2 of a case is 1 when both runs pass, else 0. pass^2 of a kind is the share of its cases with pass^2 = 1.
- An arm is fit for a kind when its pass^2 is within 0.10 of the B1 value of that kind.
- GO needs a fit arm at 0.7 or less of the B1 cost (H3). Weighted tokens and USD are both reported.
- Mid-set drop: at the middle of the set, an arm is dropped when its pass^2 is below the bar by more than 0.25.

## B1 pass^2 per kind (after the fix)

| Kind | Cases | B1 pass^2 | Fit range (within 0.10) | Mean weighted tokens | Mean USD |
|---|---|---|---|---|---|
| script with tests | 5 | 0.60 | 0.50 to 0.70 | 268490 | 1.479 |
| hook | 4 | 0.50 | 0.40 to 0.60 | 214009 | 1.178 |
| skill with evals | 5 | 0.40 | 0.30 to 0.50 | 350133 | 2.022 |
| review | 4 | 0.00 | 0.00 to 0.10 | 83937 | 0.506 |
| docs/rule text | 2 | 1.00 | 0.90 to 1.00 | 61538 | 0.375 |

Median per case: weighted tokens 200176, USD 1.141. Total USD of pipelines 49.98.
Failure classes (runner-marked): {"check failed":8,"wrong file":2,"turn limit":1}

## B1 per case (pipeline = all roles; the judge is listed apart)

Mean of the two runs. Rejections count both runs; a review case has no Reviewer of the arm, so it has none.

| Case | Kind | Runs pass | pass^2 | Rejections | Weighted tokens (pipeline, mean) | USD (pipeline, mean) | Judge WT (mean) | Judge USD (mean) | Wall s (mean) |
|---|---|---|---|---|---|---|---|---|---|
| 01-T2 | script with tests | 2/2 | 1 | 0 | 239987 | 1.364 | 23272 | 0.141 | 456 |
| 02-T5 | script with tests | 1/2 | 0 | 3 | 745365 | 4.033 | 43409 | 0.260 | 1270 |
| 03-T9 | script with tests | 2/2 | 1 | 0 | 205929 | 1.144 | 25058 | 0.144 | 302 |
| 04-T33 | script with tests | 1/2 | 0 | 0 | 76671 | 0.404 | 10734 | 0.065 | 102 |
| 05-T6 | hook | 2/2 | 1 | 0 | 148697 | 0.876 | 13911 | 0.082 | 239 |
| 06-T14 | hook | 2/2 | 1 | 0 | 297261 | 1.515 | 32848 | 0.181 | 628 |
| 07-T34 | hook | 1/2 | 0 | 0 | 215653 | 1.137 | 41976 | 0.227 | 374 |
| 08-T13 | hook | 0/2 | 0 | 3 | 194423 | 1.184 | 13358 | 0.086 | 330 |
| 09-T18 | skill with evals | 2/2 | 1 | 3 | 321105 | 1.994 | 17461 | 0.115 | 501 |
| 10-L58-APPLY | script with tests | 2/2 | 1 | 0 | 74499 | 0.448 | 8403 | 0.051 | 118 |
| 11-SK2 | skill with evals | 2/2 | 1 | 0 | 292423 | 1.606 | 43760 | 0.263 | 437 |
| 12-SK5 | skill with evals | 0/2 | 0 | 6 | 391203 | 2.219 | 34595 | 0.226 | 585 |
| 13-SK6 | skill with evals | 1/2 | 0 | 5 | 389202 | 2.226 | 32702 | 0.209 | 568 |
| 14-SK8 | skill with evals | 1/2 | 0 | 6 | 356735 | 2.064 | 89208 | 0.590 | 521 |
| 15-W2-review-r1 | review | 0/2 | 0 | 0 | 124572 | 0.772 | 9621 | 0.062 | 172 |
| 16-W4-review-r1 | review | 1/2 | 0 | 0 | 88383 | 0.524 | 7032 | 0.042 | 132 |
| 17-SK6-SK8-review-r1 | review | 1/2 | 0 | 0 | 99369 | 0.595 | 10056 | 0.060 | 120 |
| 18-T33-review-r1 | review | 0/2 | 0 | 0 | 23426 | 0.135 | 3711 | 0.024 | 32 |
| 19-T35 | docs/rule text | 2/2 | 1 | 0 | 47087 | 0.289 | 6307 | 0.041 | 55 |
| 20-T19 | docs/rule text | 2/2 | 1 | 0 | 75988 | 0.460 | 6650 | 0.043 | 121 |

## Deviation

The bar was fixed after B1 ran. The Architect asked for each fix. No B1 pipeline was run again (about USD 50). The 40
saved runs were re-scored offline. Each re-scored run has a `rescore.json` next to its `result.json`; `result.json` is unchanged.
The runs that the fixes cannot change keep their first score. The new judge prompt judged only the 22 runs that the fixes
touch: the 8 runs with a failed check, the skill cases and the review cases.

| Fix | Reason | Effect |
|---|---|---|
| Baseline rule for checks | `ste-check` on `skills/architect/SKILL.md` and on the core files exits 1 at the case base. A run cannot pass a check that fails before it starts. | The 6 runs of cases 09, 19, 20 pass the checks. Cases 19 and 20 go from pass^2 0 to 1, and case 09 from 0 to 1 (its judge verdict also changed with fix 2). |
| Judge: skill cases judge no eval | ARMS.md says a skill case has checks only, no eval run. The first judge failed runs for missing eval results. | Case 14 run 2 and case 13 run 1 pass. Case 13 run 2, case 12 (both) and case 14 run 1 still fail on other reasons (a README with no run record, a grader that matches bare words, a copied `.sz-eval` tree). |
| Judge: review notes | A minor note on an approved task failed the run. A key can name a task that the brief lacks (case 18 names T34). | Case 16 run 1 passes (all three APPROVED, as the key). |
| Review rejections | The runner counted a verdict word of a review case as a rejection. | The rejections of cases 15 to 18 go from 5 to 0. |

Pass^2 per kind, before and after:

| Kind | Before | After |
|---|---|---|
| script with tests | 0.60 | 0.60 |
| hook | 0.50 | 0.50 |
| skill with evals | 0.20 | 0.40 |
| review | 0.00 | 0.00 |
| docs/rule text | 0.00 | 1.00 |

## Defects that remain (read before any use)

1. Case 08 (T13): the key head itself adds 2 `long-sentence` findings in `core/glossary.md` against the base, so the key
   does not pass the baseline rule. Both runs fail. This case cannot show a pass until the Architect decides.
2. Review cases: 2 of 8 runs pass now. The misses are real: a run approved T2 or T33 where the key rejects it, or
   rejected T9 and T10 where the key approves. The runs got the right range (base to head of the case) and the spec
   of the branch as it is today, not as it was then. The Reviewer role could not run `mktemp` or `mkdir` (the allowed
   tools of the brief), so it could not apply mutants (ARC9). It reported that. This weakens every review run.
3. The judge of review cases compares the verdict word. A SMALL against a LARGE rejection fails (case 15, T13).
4. Judge variance: case 13 run 2 still fails for a README without a run record, although the fixed prompt says no eval.
5. Case 14-SK8 run 1 added a `.sz-eval/` copy tree (marked wrong file).
6. The runner marks only the failure classes it can find. The rest need a transcript read.
7. Haiku pricing does not apply to B1. The cache write price used the 1h row when the call reports it.

## Not verified

- The judge was validated on 10 items (V2, twice, 10 of 10). Review cases and skill cases have no V2 item of their own.
- No run was read by a person.
- The 12 runs that the fixes did not touch were not judged again with the new prompt.
- Mid-set drop applies to the P arms from the first 10 cases (01 to 10).

## Deviation 2: the first mid-set drop is void (infra)

The first run of stage P1, P2, P3 recorded a drop of P1, P2 and P3 at the middle of the set (03:44 local time). It is void.
The cause was an infra error: the temp folder (a tmpfs) ran out of inodes, so 70 of 76 runs failed at the clone with
no `result.json`. They were not model results, and the drop rule counted them as failures. Six P1 runs finished before
the failure (01-T2 k1 and k2, 02-T5 k1, 03-T9 k1 and k2, 04-T33 k1). Each has a judge verdict and all its role calls
exit 0, so they are valid and kept.
Fix: the stage runs with `TMPDIR` on disk. `run-stage.mjs` retries a run that exits non-zero with no `result.json`
(3 tries), marks it `INFRA-FAILED` if it keeps failing, and leaves such a case out of the drop rule (the B1 bar is
taken on the same valid cases; with fewer than 5 valid cases there is no drop decision).
