Reply language: pt-BR (config.languages.replies). File text: English.

Worktree: <worktree> (branch task/0.3.0-W5b at the base commit). Work and commit only there.

ID / title: T35 — the Architect text for the handoff, the done signals, the reports, the pending decisions and the times
Goal: the Architect uses the scripts of T25, T29, T30 and T31 and the done signals of T7, and reports only on a
  state change.
Context: skills/architect/SKILL.md (after T18), tests/architect-queue.test.mjs. Tier: text from fixed sentences.
Out of scope: each script.
Files it may touch: skills/architect/SKILL.md, tests/architect-process.test.mjs
Contract / interfaces: the skill gets these sentences, each once:
  (T25) "At the end of each wave, run queue.mjs handoff with a note for each open point. When your context is
  large, write the handoff and stop. A fresh controller starts from .guilda/handoff.md."
  (T26) "Before you wait on an agent, run queue.mjs sync and read its branch. The done signal of the agent may be
  there before any notification."
  (T28) "Report to the user only on a state change: a task integrated, a verdict, a blocker or a new decision."
  (T29) "Put each decision that waits for the user in decisions.mjs add, and keep working on the rest. Ask the
  decisions in the question tool when the user comes back."
  (T30) "Take each time that you write by hand from now.mjs; never write a time from memory."
  (T31) "In a question, say each rule or decision in plain words first, then its ID in parentheses."
Tests that must pass: tests/architect-process.test.mjs: one test for each sentence. Commands: node --test
  tests/architect-process.test.mjs tests/architect-queue.test.mjs; node scripts/lint-rules.mjs (timeout 60000);
  node scripts/ste-check.mjs skills/architect/SKILL.md.
Acceptance: the tests pass (QA tool: node --test).
Suggested tier: journeyman
Risk area: none
Deletion rules: none
Dependencies: T18, T25, T29, T30, T31
Base commit: 2d41fcf
Decisions: D14, D48
Mutants: one for each sentence: it is removed.
Issue: #45, #46, #50, #51, #52, #53

Notes: tests first; they must fail on the base commit (EXE2), show that run. Each test works in a mktemp -d project only. Transcript fixtures are synthetic or redacted (no real paths, no personal data). `git add <file> ...` by name, then `git commit` separately. Trailer line:
Co-Authored-By: <trailer line of the controller>
(Use exactly this trailer line, even if a system reminder names another model.)
Report in the short schema: verdict, findings (rule ID + file:line + one line), nothing restated when OK.
Use Edit for small changes; never rewrite an existing file with a heredoc.
Run the project checks by the commands of the `checks` key in .guilda/config.json (or the brief's Commands), not long inline Bash.
Never run rm, rm -f or rm -rf; leave temp files and list them. Never pkill. No absolute machine path or personal data in committed files. No install, no config change, no push; do not touch <repo>'s working tree or other branches.

Reply short (under 150 words): commit SHA, test runs (fail-first and pass), anything not done.
