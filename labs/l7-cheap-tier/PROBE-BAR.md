# L7-PROBE: the B1 bar for hook tasks (issue #55)

This file was written after the B1 runs of the six new hook cases and before any P1 run of this probe. Its commit time
is earlier than the first new P1 run. The user ordered the probe on 2026-11-18 in the question tool. The order: about
10 hook cases, k = 2, an apprentice Executor with the P1 Reviewer, against a B1 bar for hooks.

## Question

Is the apprentice Executor fit for hook tasks? Fit means two things. First, pass^2 is within 0.10 of B1 on the same
hook cases. Second, the cost is 0.7 or less of the B1 cost.

## Cases

The probe has ten hook cases. Four come from stage 1 (05-T6, 06-T14, 07-T34, 08-T13). Six are new (21-T7, 22-T15,
23-T24, 24-T31, 25-T30, 26-T27).

The new cases were committed first, in commit `0080492`. That commit also holds the checks of each base and of each
key head. All key heads pass under the baseline rule.

Each new case is an approved task of 0.2.0 or 0.3.0. Its key commits change `scripts/hooks/` or `hooks/hooks.json`.
The review field says "approved, rounds unknown" because the build log is not in the repository. The fix commits that
the log names are in `key`.

## Rule (fixed before any P1 run)

- A run passes when two things hold. The checks pass (the baseline rule of `BAR.md`). The blind judge approves it against the key.
  The judge prompt is `judge-prompt.md` of stage 1, unchanged.
- pass^2 of a case is 1 when both runs pass, else 0. pass^2 of the set is the share of the 10 cases with pass^2 = 1.
- The arm is fit when its pass^2 is at least the B1 value minus 0.10.
- The cost of a case is the cost of the pipeline (all roles). The judge is apart. The cost ratio is the mean per run
  over the 10 cases, P1 against B1.
- Three ratios are reported. The first is USD at the base price rows. The second is USD with every Haiku token at the
  over-100K row, as in `RESULTS.md` (the upper bound). The `json` output has no per-request usage. The third is
  weighted tokens (cswap weights: opus 1.0, sonnet 0.6, haiku 0.025).
- The verdict FIT needs four things. The pass^2 is fit. Each of the three ratios is 0.7 or less.
- The true Haiku USD lies between the base figure and the upper bound. Only the upper bound proves the 0.7.
- Suppose the upper bound is above 0.7 and the rest hold. Then the verdict is NOT FIT, and the result says that the
  cost is inside the unresolved band.
- There is no mid-set drop. The ten cases are the whole probe.
- P1 is the apprentice Executor and the apprentice Reviewer (haiku, medium effort), as in `ARMS.md`. B1 is sonnet
  with high effort in both roles. The settings, the run environment, the tools and the turn limits are those of `ARMS.md`.
- The 8 P1 runs of cases 05 to 08 are reused. They ran in stage 1 with the same runner and the same judge prompt.
  Each has a result.json, and all its role calls exit 0. Only the 12 runs of the new cases are run.
- An infra failure (clone, disk, spawn) is retried and never scored.

## B1 bar (the output of `node probe.mjs B1`)

The four old cases use the saved B1 runs with their rescore (`rescore.json`). The six new cases use B1 runs of this
probe (`runs/B1/21-..` to `26-..`). Those 12 pipelines ran only for the bar.

| Case | B1 runs pass | pass^2 | Rejections | WT per run | USD per run | Rounds (k1 ; k2) |
|---|---|---|---|---|---|---|
| 05-T6 | 2/2 | 1 | 0 | 148697 | 0.876 | A ; A |
| 06-T14 | 2/2 | 1 | 0 | 297261 | 1.515 | A ; A |
| 07-T34 | 1/2 | 0 | 0 | 215653 | 1.137 | A ; A |
| 08-T13 | 0/2 | 0 | 3 | 194423 | 1.184 | A ; R-SMALL>R-SMALL>R-SMALL |
| 21-T7 | 2/2 | 1 | 1 | 335483 | 1.915 | A ; R-SMALL>A |
| 22-T15 | 2/2 | 1 | 1 | 122377 | 0.701 | R-SMALL>A ; A |
| 23-T24 | 0/2 | 0 | 0 | 115641 | 0.660 | A ; A |
| 24-T31 | 2/2 | 1 | 0 | 82409 | 0.466 | A ; A |
| 25-T30 | 0/2 | 0 | 2 | 155303 | 0.910 | R-LARGE>R-LARGE>A ; A |
| 26-T27 | 2/2 | 1 | 0 | 124687 | 0.715 | A ; A |

| Measure | B1 on the 10 hook cases |
|---|---|
| pass^2 | 0.60 (6 of 10 cases) |
| Fit range for P1 | 0.50 to 0.70 |
| Runs that pass | 13 of 20 |
| H2 rejections | 7 |
| Weighted tokens per run (pipeline) | 179193 |
| USD per run (pipeline) | 1.008 |
| Wall time per run | 316 s |
| Largest P1 cost that fits (0.7 of B1) | 125435 weighted tokens, USD 0.706 |

The bar for hooks moved from 0.50 (4 cases, `BAR.md`) to 0.60 (10 cases). This file holds the value after the six
new B1 cases and before any P1 run.

## Known limits of the bar

- Case 08-T13: the key head adds 2 `long-sentence` findings against the base (defect 1 of `BAR.md`). No arm can pass
  it. It counts as pass^2 = 0 for both arms.
- Cases 23-T24 and 25-T30 fail in B1 in 4 of 4 runs, on the same pattern. The judge requires the repairs of the late
  fix commits of the key. These are security notes of the review, and the brief does not name them. The bar is hard for any arm.
- The judge is the stage 1 journeyman judge. It was validated on 10 items in stage 1, not on the hook cases of this set.
- Ten cases and k = 2 give a coarse pass^2. One case moves it by 0.10.
