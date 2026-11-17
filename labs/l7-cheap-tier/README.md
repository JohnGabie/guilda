# L7 case set: cheap-tier playbook (phase 2)

This folder holds the cases of lab L7 (#55). It holds no run and no result. The set and its key are committed before any
run, as the plan of 0.3.0 requires. Phase 1 facts are in `docs/research/2026-11-17-cheap-tier/README.md`.

## Layout

Each case is one folder, `cases/<NN>-<task id>/`, with two files.

- `brief.md` is the brief text of the approved task. Each machine path is a placeholder (`<worktree>`, `<scratchpad>`,
  `<repo>`). The Reply language line stays. A brief that had no header got the Reply language line and a Worktree line.
  The `Base commit:` line of each brief equals `base` in `case.json`.
- `case.json` has `task`, `kind`, `base`, `key`, `checks`, `review`, `release`. A review case also has `head`.

`key` is the approved commits of the task, in order (a list, or a string of SHAs). Read each one with `git show <SHA>` in this repository.
A fix commit of a review round is part of the key. For a review case the key is the verdict text.

## Case table

| Case | Kind | Base | Key | Rounds | Release |
|---|---|---|---|---|---|
| 01-T2 | script with tests | f699c2f | 3a03f38 dd8f08e 9c0d97e | 2 (code), 2 (security) | 0.3.0 |
| 02-T5 | script with tests | f699c2f | f33932a | 1 | 0.3.0 |
| 03-T9 | script with tests | 89c1435 | 1d2b15d | 1 | 0.3.0 |
| 04-T33 | script with tests | 6ec7d4a | f88190d a83c875 | 2 | 0.2.0 |
| 05-T6 | hook | f699c2f | f988fb8 | 1 | 0.3.0 |
| 06-T14 | hook | 27f5cff | d093cff 69bae09 | 1 (code), 2 (security) | 0.3.0 |
| 07-T34 | hook | a83c875 | 2c44f53 731b52d a24c30c 20ba980 | 2 (code), 3 (security) | 0.2.0 |
| 08-T13 | hook | f699c2f | a8e9442 70e6aca | 2 | 0.3.0 |
| 09-T18 | skill with evals | a08d997 | 8d4c973 b44cfe1 | 1 and a small fix | 0.3.0 |
| 10-L58-APPLY | script with tests | 67ecf46 | 000f626 | 1 | 0.2.0 |
| 11-SK2 | skill with evals | 06fd55e | a7e8da2 2790311 | 2 | 0.2.0 |
| 12-SK5 | skill with evals | 37b02d1 | 0cc0dc6 1faa9cd 5ab7428 | 2 | 0.2.0 |
| 13-SK6 | skill with evals | 5ab7428 | a885f34 74fa3a2 | 2 | 0.2.0 |
| 14-SK8 | skill with evals | 34b4d32 | 7c69482 | 1 | 0.2.0 |
| 15-W2-review-r1 | review | f699c2f | verdict (see case.json) | 1 | 0.3.0 |
| 16-W4-review-r1 | review | 89c1435 | verdict (see case.json) | 1 | 0.3.0 |
| 17-SK6-SK8-review-r1 | review | 5ab7428 | verdict (see case.json) | 1 | 0.2.0 |
| 18-T33-review-r1 | review | 6ec7d4a | verdict (see case.json) | 1 | 0.2.0 |
| 19-T35 | docs/rule text | 2d41fcf | 264fd16 e2c2c38 | 1 | 0.3.0 |
| 20-T19 | docs/rule text | 324febf | f9cc5fd | 1 | 0.2.0 |

Count by kind: script with tests 5, hook 4, docs/rule text 2, skill with evals 5, review 4. The set has 20 cases.

The kind of each case follows `git show --stat` of its key. Case 08 (T13) changes `scripts/hooks/session-start.mjs`, so it is a hook case. Case 10 (L58-APPLY) adds a script, so it is a script case. Case 09 (T18) changes `skills/architect/SKILL.md` and `evals/architect/`, so it is a skill case. Cases 19 and 20 change text and its tests only.

Rounds count each rejection of the approved review. Cases that passed round 1: 02, 03, 05, 09, 10, 14, 19, 20. Case 09 passed with
one small fix. Cases that needed a fix round: 01, 04, 06 (security only), 07, 08, 11, 12, 13.
For case 06 the log names no code finding of T14 in round 1. Its code round count is a reading of the log.

Notes on the base commit.

- Cases 07, 11, 12, 13 and 14 sit on top of earlier commits of the same build. Their base is the parent of the first key
  commit, not the base that the original brief named. A run needs the earlier tasks in its tree.
- Cases 01, 02, 05 and 08 name the base of their wave. The key commits sit on the wave branch, after other tasks of that
  wave. Judge the diff of the key commits, not the range from base to the last key commit.
- Case 09 has two key commits. Another task (R32H) sits between them in the history and is not part of the key.
- Case 09 and case 16 name a base that holds the merge of an earlier release. That is the real base of the approved task.

## How a run is keyed

A run of a case passes when both conditions hold.

1. The `checks` of the case pass at the head of the run. Record the exit code of each command.
2. A blind judge of the journeyman tier approves the diff of the run against the key. The judge is not the Reviewer of the
   arm. The judge gets the key commits (`git show <SHA>`) and the brief. It does not know the arm.

Case 16 is a no-finding control: every task is APPROVED. A judge can only check that the run raises no false finding.

A review case has no `checks`. It passes when the verdict of the run names the same verdict for each task as the key.
The judge compares the verdicts and the cited findings.

The checks of a skill case are the unit test and the plugin validation. The eval commands of the brief are not in
`checks`, because each one is a model run with its own cost. Phase 3 decides if it runs them.

## Arm notes from phase 1

These notes are copied from the list "What L7 must fix before the run" of the phase 1 README. The L7 block must carry
them before stage 1.

- Stage 2 "roles whose model supports the setting": all three tiers support `effort` in all three roles. No role is
  excluded. State that in the block.
- Remove the "thinking sweep". There is no manual thinking budget on these models, and `thinking` is not per role.
  A toggle exists only as Sonnet `between_tools` and Haiku `disabled`.
- "Default effort" differs by tier: Opus `medium`, Sonnet `high`, Haiku `medium`. Arms P1-P3 vs B1 then differ in
  tier and in effort at once. Write the effort of each arm in the arm table, or pin all arms to one level.
- L7-X1 levels "`low`, `medium`, default": for Haiku and Opus `medium` is the default, so two levels collapse.
  Name `low`, `medium`, `high`, and record which one equals the default.
- Haiku at `low` can skip a check [C]. Add the class "skipped a check" to H5.
- H3 price: the base row is wrong for Haiku requests over 100K prompt tokens (5x per token). Price each request,
  or report the share of such requests.
- Price ratios: Opus is 2x Sonnet, and Sonnet is 20x Haiku (up to 100K). Price alone meets the 0.7 of L7-M1 and
  the 0.8 of L7-B2. Those criteria need a token-based reading too.
- Set no `CLAUDE_CODE_SUBAGENT_MODEL` (or `_FORCE`) in the run. It would replace the model of an arm.
- The plan role of P3 has no agent file. Add a fixture outside `agents/`, or pass `model` and `effort` on the call.
- Hold `effort` constant inside one run (cache). L7-K1 and L7-P1 cache reads depend on it.
- Prices for the case record (input/output/read/write 5m): Opus 4/20/0.20/5, Sonnet 2/10/0.10/2.50,
  Haiku 0.10/0.50/0.01/0.125, plus the Haiku over-100K row.

## Not verified

- No case was run. No check was run at its base or at its key head. The `checks` are the commands of each brief.
- The rounds and the verdicts come from the private build log of the two builds. The log is not in the repository.
  A reader of this set cannot check them. The log is the only record of the rounds.
- The key commits were checked to exist and to be the commits of the task. Their content was not re-reviewed here.
- The briefs of cases 19 and 20 were rebuilt. They hold the spec block of the task, a base line and the Notes of a sibling brief.
  The controller built the original briefs of these tasks in the same way, but their text was not kept.
- The brief of a wave task was the controller text of the time. The Notes block of some briefs was written later. It is
  kept as it was.
- The same task ID exists in both releases (for example T6 and T18). The `release` field and the folder name tell
  the two apart.
- Phase 3 must set the arm effort and the price of each request. The notes above are not yet in the L7 block.
