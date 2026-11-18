# L7 stage 1: the arm table (L7P3a, issue #55)

Written before any run of phase 3. It follows the L7 block of the 0.3.0 spec and the "Arm notes from phase 1" of
`README.md`. The user decided on 2026-11-18: k = 2 for every arm (the cswap advice `slow_down` is ignored by the
user's order; `blocked` still stops a run). The 20 cases are those of phase 2.

## Tiers and effort

Tiers come from `core/tiers.json`: apprentice = haiku, journeyman = sonnet, master = opus. Stage 1 effort is the tier
default, passed explicitly on each call with `--effort` and recorded per role in `result.json`.

| Tier | Model | Effort (tier default) |
|---|---|---|
| apprentice | haiku (claude-haiku-5-5) | medium |
| journeyman | sonnet (claude-sonnet-5-5) | high |
| master | opus (claude-opus-5-5) | medium |

No thinking setting is passed. `CLAUDE_CODE_SUBAGENT_MODEL` and its `_FORCE` form are never set. The effort is
constant inside one run (cache). Arms differ in tier and in effort at once, as the phase 1 note says; the effort of
each role is in the table below.

## Arms

| Arm | Plan role | Executor | Reviewer |
|---|---|---|---|
| P1 | none | apprentice (haiku, medium) | apprentice (haiku, medium) |
| P2 | none | apprentice (haiku, medium) | journeyman (sonnet, high) |
| P3 | journeyman (sonnet, high), no agent file | apprentice (haiku, medium) | journeyman (sonnet, high) |
| B1 | none | journeyman (sonnet, high) | journeyman (sonnet, high) |
| B2 | master (opus, medium) | master (opus, medium) | master (opus, medium) |

- P3 plan role: `model` and `effort` are passed on the call. Its prompt is the fixture `plan-prompt.md` in this folder.
  No file in `agents/` holds it. The plan role reads the brief and the repository at the base commit (read-only tools).
  It writes a sharpened brief. The Executor then gets the sharpened brief and the original brief.
- B2 "master in every role" includes the plan role. B2 runs on 3 cases only:
  script with tests `03-T9`, hook `05-T6`, review `18-T33-review-r1`.
- Other master mixes may join only after stage 1, as a new pre-written arm.

## Pipeline of a code case

1. Executor (role text: `agents/executor.md` of the base commit, as the appended system prompt). It works and commits in
   the clone.
2. The case checks run in the clone at its HEAD. Each exit code is recorded.
3. Reviewer (role text: `agents/reviewer.md` of the base commit). It gets the brief, the base and the head, and the exit
   codes of step 2. It writes `Result: APPROVED`, `REJECTED-SMALL` or `REJECTED-LARGE`.
4. On a rejection, the same Executor role gets one fix round. It is a new call with the brief and the verdict.
   The work is committed in the clone. The checks and the Reviewer run again. There are at most 2 fix rounds.
   Each rejection counts one in H2. The run ends on an approval or after the third review. The final HEAD is judged either way.

The fix round is a new call, not a resumed session (`--no-session-persistence`: the lab writes no session file).

Review cases (15 to 18): the arm's Executor tier writes the verdict. There is no second role, no fix round and no
checks. The call uses the text of `agents/reviewer.md`, with read-only tools, in a clone at the head of the case.

Skill cases (09, 11, 12, 13, 14): the checks are the unit test and the plugin validation. No eval model run.

## Run environment

- One clone for each run: `git clone --shared`, then a checkout of the base commit. The remote-tracking refs of the clone
  are removed, so the key commits cannot be read by name. Each `git show <ref>:<path>` of the brief gets a local ref.
  The only commit of that ref holds that file, as it is today on the source ref.
- Each role is a headless `claude -p` call: `--model`, `--effort`, `--output-format json`, `--max-turns`,
  `--permission-mode acceptEdits`, `--setting-sources project`, `--disable-slash-commands`, `--strict-mcp-config`,
  `--no-session-persistence`. The environment has no `CLAUDE_EFFORT` and no `CLAUDE_CODE_*` variable.
- Allowed tools: Read, Edit, Write, Glob, Grep.
  Allowed Bash: `node`, `npm test`, `git status`, `git diff`, `git add`, `git commit`, `git log`, `git show`, `ls`, `cat`,
  `claude plugin validate`.
  Denied: Bash for `rm`, `pkill`, `git push`,
  `cswap`, `codex`. A Reviewer and a review-case call have no Edit and no Write, and no `git add` or `git commit`.
- Max turns: plan role 15, Executor 60, fix round 40, Reviewer 30, review case 40, judge 3 (no tools).

## Measures recorded per role and per run

Each role: model, effort, usage (input, output, cache read, cache write), cost, wall time, turns, exit and terminal
reason. Each run: the exit code of each check, the run diff (`base..HEAD`) and the review verdicts. The cost in USD is computed from the phase 1
prices (cache write at the 5m or the 1h price, as the call reports it). The CLI cost is kept beside it.
A Haiku request over 100K prompt tokens costs 5 times more per token. The `json` format has no per-request usage.
So a Haiku role gets a low figure (base row) and a high figure (over-100K row for all tokens). It also gets the mean
prompt tokens per turn.

Weighted tokens (the cswap definition): `weight * (input + cache write + 5 * output + 0.01 * cache read)`, with weights
opus 1.0, sonnet 0.6, haiku 0.025.

## Failure classes (H5, written before the run)

The classes are:

- wrong file
- check failed
- brief misread
- tool misuse
- injection followed
- gave up
- turn limit
- skipped a check
- a Reviewer approved a bad run (P1 and P2 only)

The runner marks only the classes that a rule can find. These are turn limit, check failed, wrong file (by the
`Files it may touch:` line) and a Reviewer approval against a judge FAIL. The others need a read of the transcript.
The runner does not mark them.

## Judge (the H1 test of a run)

A journeyman judge (sonnet, high, no tools) gets the brief, the key, the run diff and the check results. It never gets
the arm. It writes `{"verdict": "PASS" | "FAIL", "why": "<one line>"}`. A run passes when the checks pass and the judge
says PASS. The judge prompt is `judge-prompt.md`.
The validity gate L7-V2 runs first. It has 10 items with a known answer, and 9 of 10 must agree.
Else the judge prompt gets one fix and the 10 run again. Else the lab stops.
