Reply language: pt-BR (config.languages.replies). File text: English.

Worktree: <worktree> (branch task/0.3.0-T15 at the base commit). Work and commit only there.

ID / title: T15 — post-tool-use.mjs shows the SUSPECT and UNKNOWN lines after an edit of an indexed file
Goal: tell the agent that a spec edit changed a cited block, with no refusal.
Context: this spec on feat/0.2: section 4d (the warning after a spec edit); S43. scripts/hooks/
  post-tool-use.mjs (the ste findings in additionalContext, MAX_LISTED 15), scripts/lib/trace.mjs of T5
  (check). Pick PK32. Tier: a small change to a hook that refuses nothing.
Out of scope: the trace library (T5), a matcher change.
Files it may touch: scripts/hooks/post-tool-use.mjs, tests/post-tool-use.test.mjs
Contract / interfaces: after a Write or an Edit of a Markdown file under docs/superpowers/specs/, the
  hook runs check of scripts/lib/trace.mjs in-process. It adds the SUSPECT and UNKNOWN lines to the same
  additionalContext as the ste findings. The two parts together have 15 lines at most. The hook refuses
  nothing and exits 0. An error of the check adds no line.
Tests that must pass: tests/post-tool-use.test.mjs: 'trace warning' (S43, both edits); 'the ste findings
  still show' (guard); 'a check error adds no line and exits 0'.
  Commands: node --test tests/post-tool-use.test.mjs; node scripts/lint-rules.mjs (timeout 60000).
Acceptance: S43 passes (QA tool: node --test).
Suggested tier: journeyman
Risk area: none
Deletion rules: none
Dependencies: T5
Base commit: d093cff
Decisions: D27
Mutants: S43: the check also runs for src/a.js. 'a check error': the error is thrown.
Issue: #28

Notes: tests first; they must fail on the base commit (EXE2), show that run. Each test works in a mktemp -d project only. Transcript fixtures are synthetic or redacted (no real paths, no personal data). `git add <file> ...` by name, then `git commit` separately. Trailer line:
Co-Authored-By: <trailer line of the controller>
(Use exactly this trailer line, even if a system reminder names another model.)
Report in the short schema: verdict, findings (rule ID + file:line + one line), nothing restated when OK.
Use Edit for small changes; never rewrite an existing file with a heredoc.
Run the project checks by the commands of the `checks` key in .guilda/config.json (or the brief's Commands), not long inline Bash.
Never run rm, rm -f or rm -rf; leave temp files and list them. Never pkill. No absolute machine path or personal data in committed files. No install, no config change, no push; do not touch <repo>'s working tree or other branches.

Reply short (under 150 words): commit SHA, test runs (fail-first and pass), anything not done.
