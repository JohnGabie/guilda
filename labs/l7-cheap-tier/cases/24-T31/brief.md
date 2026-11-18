Reply language: pt-BR (config.languages.replies). File text: English.

Worktree: <worktree> (branch task/0.3.0-W5b at the base commit). Work and commit only there.

ID / title: T31 — a PreToolUse hook refuses a question with a bare rule or decision ID (#53, R13)
Goal: each rule or decision ID in a question to the user comes after its plain words.
Context: R13 (core/rules.md); hooks/hooks.json; scripts/lib/hook-io.mjs (runHookMain, resolveProjectDir);
  scripts/lib/violations.mjs (appendViolation); tests/agent-trace.test.mjs (it pins the PreToolUse list). Tier: a
  text check with a fixed pattern.
Out of scope: the Architect text (T35); any other tool.
Files it may touch: scripts/hooks/pre-question.mjs, scripts/lib/bare-ids.mjs, tests/pre-question.test.mjs,
  tests/bare-ids.test.mjs, hooks/hooks.json, tests/agent-trace.test.mjs
Contract / interfaces: scripts/lib/bare-ids.mjs exports bareIds(text) -> the IDs of the pattern
  \b(?:R|D|X|S|T|U|DU|PK|ARC|AIG|SEC|EXE|RL)\d+[a-z]?\b that are not inside parentheses that follow at least two
  words. The hook (matcher 'AskUserQuestion') reads each question text, header and option label and description;
  with one bare ID or more it denies with 'R13: say <ID> in plain words first, then the ID in parentheses: <IDs>'
  and adds one record { rule: 'R13', level: 'guidance', source: 'pre-question', action: 'deny' } with no question
  text. With no .guilda folder it allows. An input it cannot read: allow (a guidance check fails open, X9).
Tests that must pass: tests/bare-ids.test.mjs: 'a bare ID'; 'an ID after its words in parentheses passes'; 'an ID
  in parentheses with one word is bare'; 'no ID'; 'a word like Dx or T-shirt is not an ID'. tests/pre-question.test.mjs:
  'deny names the IDs'; 'the record has no question text'; 'an option description is read'; 'no .guilda folder:
  allow'; 'not JSON: allow'. tests/agent-trace.test.mjs: the PreToolUse list with the new entry. Commands: node
  --test tests/bare-ids.test.mjs tests/pre-question.test.mjs tests/agent-trace.test.mjs; node scripts/lint-rules.mjs
  (timeout 60000).
Acceptance: the tests pass (QA tool: node --test); a live question check is a G6 item.
Suggested tier: journeyman
Risk area: none
Deletion rules: none
Dependencies: none
Base commit: 88a8c8c
Decisions: R13
Mutants: the option descriptions are not read; an ID in parentheses after one word passes; the record holds text.
Issue: #53

Notes: tests first; they must fail on the base commit (EXE2), show that run. Each test works in a mktemp -d project only. Transcript fixtures are synthetic or redacted (no real paths, no personal data). `git add <file> ...` by name, then `git commit` separately. Trailer line:
Co-Authored-By: <trailer line of the controller>
(Use exactly this trailer line, even if a system reminder names another model.)
Report in the short schema: verdict, findings (rule ID + file:line + one line), nothing restated when OK.
Use Edit for small changes; never rewrite an existing file with a heredoc.
Run the project checks by the commands of the `checks` key in .guilda/config.json (or the brief's Commands), not long inline Bash.
Never run rm, rm -f or rm -rf; leave temp files and list them. Never pkill. No absolute machine path or personal data in committed files. No install, no config change, no push; do not touch <repo>'s working tree or other branches.

Reply short (under 150 words): commit SHA, test runs (fail-first and pass), anything not done.
