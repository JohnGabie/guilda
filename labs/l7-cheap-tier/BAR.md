# L7 stage 1: the B1 bar (L7P3a, issue #55)

B1 is a journeyman Executor and a journeyman Reviewer (sonnet, high effort), on the 20 cases, k = 2 (40 pipelines).
It ran on 2026-11-18 with the judge that passed L7-V2 (10 of 10, `runs/_v2/round-1.json`). The tables below are the
output of `node bar.mjs B1`. The data is in `runs/B1/<case>-<k>/`.

## Rule (copied from the spec, written before the arms ran)

- A run passes when the checks of its brief pass and the blind judge approves it against the key.
- pass^2 of a case is 1 when both runs pass, else 0. pass^2 of a kind is the share of its cases with pass^2 = 1.
- An arm is fit for a kind when its pass^2 is within 0.10 of the B1 value of that kind.
- GO needs a fit arm at 0.7 or less of the B1 cost (H3). Weighted tokens and USD are both reported.
- Mid-set drop: at the middle of the set, an arm is dropped when its pass^2 is below the bar by more than 0.25.

## B1 pass^2 per kind

| Kind | Cases | B1 pass^2 | Fit range (within 0.10) | Mean weighted tokens | Mean USD |
|---|---|---|---|---|---|
| script with tests | 5 | 0.60 | 0.50 to 1.00 | 268490 | 1.479 |
| hook | 4 | 0.50 | 0.40 to 0.60 | 214009 | 1.178 |
| skill with evals | 5 | 0.20 | 0.10 to 0.30 | 350133 | 2.022 |
| review | 4 | 0.00 | 0.00 to 0.10 | 83937 | 0.506 |
| docs/rule text | 2 | 0.00 | 0.00 to 0.10 | 61538 | 0.375 |

Median per case: 200176 weighted tokens, USD 1.141. All 40 pipelines: USD 49.98.
Runner-marked failure classes over 40 runs: check failed 8, wrong file 2, turn limit 1.

## B1 per case (pipeline = all roles; the judge is listed apart)

Mean of the two runs. Rejections count both runs.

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
| 09-T18 | skill with evals | 0/2 | 0 | 3 | 321105 | 1.994 | 17461 | 0.115 | 501 |
| 10-L58-APPLY | script with tests | 2/2 | 1 | 0 | 74499 | 0.448 | 8403 | 0.051 | 118 |
| 11-SK2 | skill with evals | 2/2 | 1 | 0 | 292423 | 1.606 | 43760 | 0.263 | 437 |
| 12-SK5 | skill with evals | 0/2 | 0 | 6 | 391203 | 2.219 | 34595 | 0.226 | 585 |
| 13-SK6 | skill with evals | 0/2 | 0 | 5 | 389202 | 2.226 | 32702 | 0.209 | 568 |
| 14-SK8 | skill with evals | 0/2 | 0 | 6 | 356735 | 2.064 | 89208 | 0.590 | 521 |
| 15-W2-review-r1 | review | 0/2 | 0 | 2 | 124572 | 0.772 | 9621 | 0.062 | 172 |
| 16-W4-review-r1 | review | 0/2 | 0 | 1 | 88383 | 0.524 | 7032 | 0.042 | 132 |
| 17-SK6-SK8-review-r1 | review | 1/2 | 0 | 2 | 99369 | 0.595 | 10056 | 0.060 | 120 |
| 18-T33-review-r1 | review | 0/2 | 0 | 0 | 23426 | 0.135 | 3711 | 0.024 | 32 |
| 19-T35 | docs/rule text | 0/2 | 0 | 0 | 47087 | 0.289 | 6307 | 0.041 | 55 |
| 20-T19 | docs/rule text | 0/2 | 0 | 0 | 75988 | 0.460 | 6650 | 0.043 | 121 |

## Defects of the bar (read before any use)

1. The check `node scripts/ste-check.mjs skills/architect/SKILL.md` exits 1 at the base commit.
   It also exits 1 at the approved key commit of cases 09 (a08d997, 8d4c973), 19 (2d41fcf, 264fd16) and 20 (324febf, f9cc5fd). Measured with
   `git archive` in a temp folder. So no run can pass that check, and the key itself fails it. It makes 6 runs fail
   (09-T18 k1 and k2, 19-T35 k1 and k2, 20-T19 k1 and k2). The pass^2 of docs/rule text (0.00) and part of the skill
   figure come from this. The case set is the work of phase 2, so the runner did not change it. The Architect decides:
   drop that check or compare its output with the base.
2. Skill cases (12, 13, 14): the judge fails a run that did not run the evals. The brief asks for eval results.
   ARMS.md says a skill case has checks only, so no run ran evals. These 6 runs fail by design of the plan. The
   skill figure measures "evals not run", not the quality of the work. Phase 3 can run the evals or drop the demand.
3. Review cases: 1 of 8 runs passed. The judge needs the same verdict and the same finding as the key for each task.
   That is strict. A run can raise a real finding that the key lacks (case 16, an R8 note on T10).
4. Case 08 (T13) fails on a real defect, the ste-check on core/rules.md and core/glossary.md, which the key repairs.
5. Case 14-SK8 k1 added a `.sz-eval/` copy tree (marked wrong file).
6. Failure classes need a transcript read for the rest. The runner marks only the ones in ARMS.md.
7. Haiku pricing does not apply to B1 (sonnet only). The cache write price used the 1h row when the call reports it.
8. The B1 bar is low (pass^2 0.00 to 0.60). "Within 0.10 of B1" is then easy for a cheap arm to meet. The
   numbers of defects 1 and 2 push it down. A GO from this bar is weak until the Architect decides defects 1 and 2.

## Not verified

- The judge was validated on 10 items only (V2). It agreed 10 of 10. Review cases and skill cases have no V2 item.
- No run was read by a person.
- Mid-set drop applies to the P arms from the first 10 cases (01 to 10) and is not computed here.
