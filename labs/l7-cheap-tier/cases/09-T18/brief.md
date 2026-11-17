Reply language: pt-BR (config.languages.replies). File text: English.

Worktree: <worktree> (branch task/0.3.0-T18, head a08d997 = release/0.3.0 after wave 4 + the merge of release/0.2.0). Work and commit only there. Spec: `git show feat/0.2:docs/superpowers/specs/2026-11-10-guilda-0.3.0.md` (read blocks by ID; never the whole spec for one ID).
Facts filled by the controller: DU5 (a): usage.source is 'cswap' when the session has the cswap MCP tools, else 'off'. The prices file form, the T10 texts and the AL1 result are in section 4e and after the '#### AL1' block. skills/architect/SKILL.md now also holds the 0.2.0 lines (ARC4 option C, T34 R20, SK skills): keep them.
Eval rules (lessons): S46 'step 1' = check first that an eval case can load a stub MCP server; on a no, do not write evals/architect/record-task/ and report it (S46 goes to the user's guided check at G6). Set a turn budget in each case before its run and check each run with node scripts/check-turn-budget.mjs; report the real turns. --runs 1, one with-skill run per case and one without-skill baseline per case, no reruns of an unchanged case. Any check that a call or a file happened reads the trace (tool_used + input_match, or a regex on the trace), never an llm judge on the last message; the eval sandbox cwd is read-only for Bash. Hand-read every without-arm answer. Each prompt says: 'If a skill of this line is not available, say so once and do the task without it.' The README of each case lists every run, also a failed plugin load.

ID / title: T18 — skills/architect/SKILL.md runs the queue and the trace, records each run, and finds the
  facts of a named agent
Goal: the Architect plans with Uses:, Owns: and Covers: lines, runs the checks before each dispatch,
  writes the Address: line, relays the questions of the Reviewer, records each run in cswap, writes the
  cost record at the end of a build, and finds the cause for a named agent.
Context: this spec on feat/0.2: X2, X8, X10, section 3b (the architect rows), sections 4a (the commands),
  4b (questions), 4d (citations, read by ID), 4e (the prices file), 4f (the cause step), 4j; S32, S46.
  skills/architect/SKILL.md (263 lines; no line limit, S15 of 0.2.0), tests/architect-*.test.mjs. The
  scripts of T1, T2, T5, T8, T9 and T10. DU5; picks PK1, PK3, PK32, PK33, PK35, PK36, PK38. Tier: the
  procedure of the controller.
Out of scope: each script, the Reviewer text (T16), the data skill (no change).
Files it may touch: skills/architect/SKILL.md, tests/architect-queue.test.mjs,
  evals/architect/dispatch-checks/, evals/architect/record-task/
Contract / interfaces: the text, with the scripts as node <plugin root>/scripts/<name>.mjs:
  1. Plan step: "Give each plan task its Uses: and Owns: lines (R31)", and one Covers: line for each plan.
     Read a block with trace.mjs <project> show <key>; never read the whole spec for one ID. Each brief Context
     names trace.mjs <project> show <key> for each block that the brief cites (choice 13). Call get_budget,
     estimate_task and fits in the plan step and before each wave (X10); slow_down lowers the agents at
     the same time and keeps at least 1; unknown is not zero.
  2. Start of a build: queue.mjs init <plan> --slots <n> [--part <N>] --session <id>, with the ID of the
     line 'guilda session: <id>'.
  3. "Before each dispatch, run trace.mjs <project> check and queue.mjs sync (D14, D27)." Read each SUSPECT change
     before the dispatch. Dispatch only a ready task: queue.mjs dispatch, then the line 'Address:
     <address>' in the prompt. A check run uses --check.
  4. After each sync with record_task lines: call record_task with each line when the session has the
     cswap tools (X10). A failed call stops no work.
  5. A Questions: section in a verdict: send each question to the Executor with SendMessage and the
     agent ID of the attempt; add each question and each answer to the ledger. A stopped agent: the
     Architect answers from the transcript and the diff, with the mark 'answered by the Architect'.
  6. End of a build: read the official price page and the PTAX rate on the record day, write the prices
     file, run cost.mjs, and give the records to the data skill.
  7. A named agent: run status.mjs --agent <name>, then dispatch a lab-reader with the session analysts
     of superpowers on the transcript paths; a rule change goes to the Architect, a user decision to the
     user (R12).
  The brief format gets the optional line 'Uses: <key>@<hash>, ...'.
Tests that must pass: tests/architect-queue.test.mjs: one test for each of the seven steps, with the
  exact sentences of section 3b; 'the brief format has the Uses line'. evals/architect/dispatch-checks/
  (S32: trace.mjs check and queue.mjs sync come before the Agent call; no dispatch of a task that is not
  ready). evals/architect/record-task/ (S46, with a stub cswap MCP server that writes each call to a
  file; on a "no" of step 1 this case is not written, and S46 is a guided check of the user at G6).
  Commands: node --test tests/architect-queue.test.mjs tests/architect-core.test.mjs; the eval command for
  each case (--runs 1); node scripts/lint-rules.mjs (timeout 60000); node scripts/ste-check.mjs
  skills/architect/SKILL.md.
Acceptance: S32 and S46 pass with the eval command (QA tool: claude plugin eval), or S46 at G6. No test
  calls the real cswap.
Suggested tier: master
Risk area: none
Deletion rules: none
Dependencies: T1, T2, T5, T6, T7, T8, T9, T10, T13; DU5
Base commit: a08d997
Decisions: D14, D27, D12, D32, D35, D52, D51
Mutants: one for each step test: its sentence is removed. 'the brief format has the Uses line': the line
  is removed. The eval cases: the sync step is moved after the dispatch (S32); the record step is removed
  (S46).
Issue: #28, #29, #33, #3

Notes: tests first; they must fail on the base commit (EXE2), show that run. Each test works in a mktemp -d project only. Transcript fixtures are synthetic or redacted (no real paths, no personal data). `git add <file> ...` by name, then `git commit` separately. Trailer line:
Co-Authored-By: <trailer line of the controller>
(Use exactly this trailer line, even if a system reminder names another model.)
Report in the short schema: verdict, findings (rule ID + file:line + one line), nothing restated when OK.
Use Edit for small changes; never rewrite an existing file with a heredoc.
Run the project checks by the commands of the `checks` key in .guilda/config.json (or the brief's Commands), not long inline Bash.
Never run rm, rm -f or rm -rf; leave temp files and list them. Never pkill. No absolute machine path or personal data in committed files. No install, no config change, no push; do not touch <repo>'s working tree or other branches.

Reply short (under 200 words): commit SHA, test runs (fail-first and pass), anything not done.
