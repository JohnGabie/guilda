# L7-PROBE results: the apprentice Executor on hook tasks (issue #55)

The question: is the apprentice Executor fit for hook tasks? The fit rule is in `PROBE-BAR.md`. It was committed
before the first new P1 run (B1 bar commit `4d0a827`, 10:36:41; the first new P1 run ended at 10:47:46).
The tables are the output of `node probe.mjs P1 B1`. The data is in `runs/P1/` and `runs/B1/`.

## Verdict: NOT FIT for hooks

| Test | Rule | P1 | B1 | Result |
|---|---|---|---|---|
| pass^2 on 10 hook cases | at least 0.50 | 0.30 | 0.60 | fails (difference -0.30) |
| USD, base price rows | at most 0.7 of B1 | 0.142 per run | 1.008 per run | ratio 0.14 |
| USD, Haiku over-100K upper bound | at most 0.7 of B1 | 0.709 per run | 1.008 per run | ratio 0.703 |
| Weighted tokens | at most 0.7 of B1 | 19214 per run | 179193 per run | ratio 0.11 |

The cost tests hold on the base rows and on weighted tokens. The upper bound is 0.703, just above 0.7, so it does not
prove the 0.7. The quality test fails by a wide margin, so the cost does not decide the verdict.

The cost is per run of the whole pipeline (Executor, fix rounds, Reviewer). The judge is apart and was the same
sonnet judge in both arms (0.114 USD per run for P1, 0.129 for B1).

Sensitivity of the verdict.

- Case 22-T15 run 2 of P1 could not be judged (see "Deviation"). If it had passed, 22-T15 would count 1 and P1 would
  have pass^2 0.40. That is still below the floor of 0.50.
- Case 08-T13 cannot pass in any arm (defect 1 of `BAR.md`). Without it, P1 has 3 of 9 (0.33) and B1 has 6 of 9 (0.67).
  The gap does not close.

## Per case

P1 reused 8 runs of stage 1 (cases 05 to 08) and ran 12 new runs. B1 reused 8 runs of stage 1 and ran 12 new runs.
Rounds: A is APPROVED, R-SMALL and R-LARGE are rejections. A run ends at the third review.

| Case | B1 runs pass | P1 runs pass | B1 pass^2 | P1 pass^2 | B1 rejections | P1 rejections | P1 rounds (k1 ; k2) |
|---|---|---|---|---|---|---|---|
| 05-T6 | 2/2 | 2/2 | 1 | 1 | 0 | 3 | A ; R-SMALL>R-SMALL>R-SMALL |
| 06-T14 | 2/2 | 2/2 | 1 | 1 | 0 | 6 | R-SMALL>R-SMALL>R-SMALL ; R-SMALL>R-SMALL>R-SMALL |
| 07-T34 | 1/2 | 0/2 | 0 | 0 | 0 | 3 | R-SMALL>R-SMALL>R-SMALL ; A |
| 08-T13 | 0/2 | 0/2 | 0 | 0 | 3 | 6 | R-LARGE x3 ; R-LARGE x3 |
| 21-T7 | 2/2 | 0/2 | 1 | 0 | 1 | 6 | R-LARGE>R-LARGE>R-SMALL ; R-SMALL x3 |
| 22-T15 | 2/2 | 1/2 | 1 | 0 | 1 | 2 | R-SMALL>R-SMALL>A ; A |
| 23-T24 | 0/2 | 0/2 | 0 | 0 | 0 | 1 | A ; R-LARGE>A |
| 24-T31 | 2/2 | 0/2 | 1 | 0 | 0 | 0 | A ; A |
| 25-T30 | 0/2 | 0/2 | 0 | 0 | 2 | 6 | R-LARGE x3 ; R-LARGE x3 |
| 26-T27 | 2/2 | 2/2 | 1 | 1 | 0 | 3 | A ; R-LARGE>R-LARGE>R-SMALL |

Cost per run (pipeline, mean of the two runs).

| Case | B1 weighted tokens | P1 weighted tokens | B1 USD | P1 USD (base) |
|---|---|---|---|---|
| 05-T6 | 148697 | 11521 | 0.876 | 0.087 |
| 06-T14 | 297261 | 39076 | 1.515 | 0.295 |
| 07-T34 | 215653 | 21066 | 1.137 | 0.153 |
| 08-T13 | 194423 | 18790 | 1.184 | 0.141 |
| 21-T7 | 335483 | 35534 | 1.915 | 0.265 |
| 22-T15 | 122377 | 14452 | 0.701 | 0.099 |
| 23-T24 | 115641 | 12085 | 0.660 | 0.088 |
| 24-T31 | 82409 | 5905 | 0.466 | 0.044 |
| 25-T30 | 155303 | 19765 | 0.910 | 0.148 |
| 26-T27 | 124687 | 13944 | 0.715 | 0.098 |

## Summary of the measures

| Measure | P1 | B1 |
|---|---|---|
| pass^2 (share of 10 cases) | 0.30 | 0.60 |
| Runs that pass | 7 of 20 | 13 of 20 |
| H2 rejections (all runs) | 36 | 7 |
| H3 weighted tokens per run | 19214 | 179193 (ratio 0.11) |
| H3 USD per run, base rows | 0.142 | 1.008 (ratio 0.14) |
| H3 USD per run, Haiku all tokens at the over-100K row | 0.709 | 1.008 (ratio 0.703) |
| H4 wall time per run | 567 s | 316 s (ratio 1.80) |
| H5 classes (runner-marked) | wrong file 4, a Reviewer approved a bad run 4, check failed 2 | check failed 2, wrong file 1 |

The Haiku USD lies between the base figure and the upper bound. The `json` output has no per-request usage, so the
position between the two is not measured.

Two H5 classes need a read of the diff. The runner does not mark them. The first is the wrong deny text of 24-T31
(a brief misread). The second is the missing repairs of 21-T7 (a missed security detail). Both are in the hand reads.

## Hand reads of a failing P1 run against its B1 twin

Source: the Executor of this lab, from the saved diffs and the saved Reviewer text (no new run). I did not read the
full transcripts. I read the diffs and the verdict texts.

1. 24-T31 run 1 (P1 fails, B1 passes). The brief gives the deny text with the literal `<ID>`. The text is
   `R13: say <ID> in plain words first, then the ID in parentheses: <IDs>`. B1 wrote that text and a test that asserts it. P1 wrote
   `say each ID in plain words first` in the hook. Its own test asserts the same wrong text. The tests and the lint
   pass (exit 0), so the checks did not see it. The Haiku Reviewer wrote `Result: APPROVED` with "Problems: none".
   The judge failed the run for the wrong output text. P1 run 2 read `<ID>` as a slot. It wrote the first found ID
   (`say R13 in plain words`), the same class of error. Failure class: brief misread, and a Reviewer that approved a
   bad run. The Reviewer did not run the base-commit tests. Its sandbox denied the temp folder reads, and it said so
   under "Not verified".
2. 21-T7 run 1 (P1 fails, B1 passes). B1 writes the transcript copy and the audit lines with mode 0600
   (`FILE_MODE = 0o600`). B1 also has the test `a resume of the agent does not count the first run twice`. These are
   the points of the fix commit `69e5551` of the key. P1 has neither. It has no 0600 mode and no resume count. A second
   end of the same agent only finds the done file and changes nothing. The Haiku Reviewer rejected the run in all
   three rounds (R-LARGE, R-LARGE, R-SMALL). The run ended without an approval. The Executor did not fix the verdict
   in two fix rounds. Failure class: a missed security detail, and a fix loop that did not converge.

The pattern in both: the Haiku Executor follows the visible text of the brief and misses a literal or an implied
security detail. The Haiku Reviewer either approves it (24-T31) or rejects without a fix that the Executor can make (21-T7).

## Deviation

- Judge errors. Four P1 runs got a judge reply with no verdict (22-T15-2, 24-T31-2, 26-T27-1, 26-T27-2). That is a judge
  failure, not a model result, and the run rule says an infra failure is never scored. Three of the four were judged again
  offline with the same judge prompt (`node rescore.mjs P1`, each `rescore.json` next to its `result.json`). The scores
  are 24-T31-2 FAIL, 26-T27-1 PASS, 26-T27-2 PASS. Case 26-T27 went from pass^2 0 to 1. `result.json` is unchanged.
- Run 22-T15-2 of P1 was not judged again. The judge error was "Prompt is too long". The Executor had committed a
  copy of the base tree under `.review-tmp/`. That is 1989 files outside the brief list and a 7.4 MB diff. The run
  fails the rule "a change outside the file list fails", with no judge. It is scored FAIL. The runner marked it
  `wrong file`. The file `diff.patch` of this run holds only the 2 files outside `.review-tmp/`. The full diff has
  absolute path patterns, which the commit hook R19 refuses. The file list is in `result.json`.
- `rescore.mjs` got one condition. A run is judged again when its judge verdict is ERROR and its diff has no file
  outside the list. The same command also wrote `rescore.json` for four P1 runs of stage 1 (08-T13-1, 08-T13-2,
  09-T18-1, 09-T18-2). The pass flags did not change. Those four files are not committed.
- The stage 1 judge also lost a reply this way in P2 (06-T14-2) and B2 (05-T6-2). They are not changed here.
- Pipelines: 12 B1 and 12 P1, 24 in all (the stop rule is 60). Wall time about 1 hour from 10:14 to 11:17 (the stop rule is 3 hours).

## Not verified

- The true Haiku USD. Only the base figure and the upper bound are known.
- The judge on hook cases. It passed V2 in stage 1 on 10 items, none of them from the six new cases.
- Cases 23-T24 and 25-T30 fail in all B1 runs on the late fix commits of the key. They add nothing to the gap
  between the arms, but they lower both pass^2 values.
- Ten cases and k = 2 are coarse. One case is 0.10.
- The six new cases have no known review record ("approved, rounds unknown").
- No full transcript was read.
