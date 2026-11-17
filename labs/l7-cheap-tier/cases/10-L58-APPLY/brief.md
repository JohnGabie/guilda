Reply language: pt-BR (config.languages.replies). File text: English.

Worktree: <worktree> (branch task/0.2.0-L58A from release/0.2.0 = 67ecf46). Work and commit only there.

ID / title: L58-APPLY — The turn-budget rule of lab #58 in AIG6, the check script, and the SK3/SK7 budgets
Goal: AIG6 states how a case sets its turn budget and how a run is checked against it; the check script is a
  product script with tests; the provisional SK3/SK7 budget lines are replaced by the lab's numbers.
Context: lab #58 report `git show lab/0.2-eval-turn-budget:docs/labs/2026-11-17-eval-turn-budget.md` ("Proposed rule
  text (not applied)", "Lessons") and its script `docs/labs/data/2026-11-17-eval-turn-budget/check-turn-budget.mjs`
  with `check-turn-budget.test.mjs` on that branch; verdict GO recorded in the "### L58" block of
  `git show feat/0.2:docs/superpowers/specs/2026-11-09-guilda-0.2.0.md`; agents/reviewer.md AIG6 row (line ~71).
Out of scope: the other AIG rows; other skills' eval suites (they keep their budgets; RL4 checks them with the
  script); re-running any eval.
Files it may touch: agents/reviewer.md (the AIG6 row only), scripts/check-turn-budget.mjs (new, from the lab script),
  tests/check-turn-budget.test.mjs (new, from the lab test), plugins/guilda-skills/evals/ai-evals/README.md,
  plugins/guilda-skills/evals/agent-creator/README.md
Contract / interfaces: AIG6 row: keep its existing meaning (a budget for cost, latency and tokens; the largest session
  is inside it) and add the lab rule in short sentences: the turn budget of a case comes from 2 pilot runs with the
  skill (larger num_turns x 1.5, rounded up), written with its date in the suite README before the scored runs;
  max_turns is a cap of the tool, not a budget; each scored run is checked with
  `node scripts/check-turn-budget.mjs <case>=<n> <trace.jsonl>`, and exit 1 is a finding, with no change to the score.
  scripts/check-turn-budget.mjs: the lab script moved as is, except a header comment naming lab #58; same CLI and
  exits. The two READMEs: the "Provisional ... pending lab #58" note and the post-run budget lines become: "Turn
  budget (lab #58, 2026-11-17, from 2 pilots): write-suite 129" / "reviewer-agent 66, hook-limit 59", with the lab
  report path; keep the history lines of the old budgets (they record what happened). Add the lab lesson in one
  line: a run needs --allow-tools Write (agent-creator) and a plugin copy without dependencies, or it is void.
Tests that must pass: tests/check-turn-budget.test.mjs (the lab tests, now against scripts/); node --test
  tests/skills/ai-evals.test.mjs tests/skills/agent-creator.test.mjs; node scripts/lint-rules.mjs; node
  scripts/ste-check.mjs agents/reviewer.md; npm test once at the end (timeout 600000).
Acceptance: the tests pass; AIG6 has the rule; the two READMEs carry the lab numbers.
Suggested tier: journeyman
Risk area: none
Deletion rules: none
Dependencies: L58 (GO)
Issue: #58
Base commit: 67ecf46

Notes: tests first for the script move (the test must fail before scripts/check-turn-budget.mjs exists). `git add
<file> ...` by name, then `git commit` separately. Trailer line:
Co-Authored-By: <trailer line of the controller>
(Use exactly this trailer line, even if a system reminder names another model.)
Report in the short schema: verdict, findings (rule ID + file:line + one line), nothing restated when OK.
Use Edit for small changes; never rewrite an existing file with a heredoc.
Run the project checks by the commands of the `checks` key in .guilda/config.json (or the brief's Commands), not long inline Bash.
Never run rm, rm -f or rm -rf; leave temp files and list them. Never pkill. No absolute
machine path or personal data in committed files. No install, no config change, no push; do not touch
<repo>'s working tree or other branches.

Reply short (under 120 words): commit SHA, fail-first and pass runs, npm totals, anything not done.
