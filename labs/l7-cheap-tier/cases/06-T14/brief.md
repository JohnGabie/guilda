Reply language: pt-BR (config.languages.replies). File text: English.

Worktree: <worktree> (branch task/0.3.0-W3, head 27f5cff: T7 is there). Work and commit only there. Spec: `git show feat/0.2:docs/superpowers/specs/2026-11-10-guilda-0.3.0.md`. L2 report: `git show lab/0.3-identity-tokens:docs/labs/2026-11-17-identity-tokens.md`.
Facts filled by the controller: [L2, I2] PASS (agent_id inside a subagent, none in the main session). [L2, I6] PASS (session_id in each hook input), so the hook reads --session and compares it. DU1 = (a). Note: an earlier Bash-line parser of this release was rejected three times by Security for shell bypasses (expansions, globs, quoting, comments); queueFileWrites must fail closed on text it cannot parse when it names a queue file, and it must not try to be a full shell parser.

ID / title: T14 — PreToolUse refuses a write to the queue files and a queue call from a non-writer (R32)
Goal: make R32 a law: no hand edit of the queue files, and no queue script call from a caller that is
  not the writer role of 0.3.0.
Context: this spec on feat/0.2: section 3a (R32: the forms, the role check, the texts), X2, X9; S16. The
  L2 report (I2, I6). scripts/hooks/pre-tool-use.mjs (the R4 and R19 checks, the form of a deny and of a
  record), scripts/lib/shell-writes.mjs (findCreatedFiles), scripts/lib/git-command.mjs, scripts/lib/
  violations.mjs. DU1. Tier: a new law that fails closed.
Out of scope: the rule block (T13), the queue script (T1), a matcher change of hooks/hooks.json.
Files it may touch: scripts/hooks/pre-tool-use.mjs, scripts/lib/queue-guard.mjs, tests/pre-tool-use.test.mjs,
  tests/queue-guard.test.mjs
Contract / interfaces: scripts/lib/queue-guard.mjs exports queueFileWrites(command, cwd, projectDir) ->
  the queue files that a Bash command writes or removes (a redirection, tee, cp, mv, touch, rm), and
  queueScriptCall(command) -> null | { session: string | null }. A queue script call has node as its
  first program and a script path that ends in scripts/queue.mjs. The queue files are journal.jsonl,
  state.json, lock and writer.json in .guilda/queue/.
  The hook, with a .guilda folder: a Write or an Edit of a queue file -> deny. A Bash write of a queue
  file -> deny. A queue script call with [from L2, I2] agent_id -> deny. A queue script call with no
  --session -> deny 'R32: no --session'. A --session value that is not session_id -> deny. [from L2, I6]
  on a FAIL, the hook does not read --session. An input that is not JSON -> deny 'R32: cannot read the
  hook input' (X9). Each deny text starts with 'R32:' and adds one record { rule: 'R32', level: 'law',
  source: 'pre-tool-use', action } with no command text. A path from a variable passes (the stated
  limit). With no .guilda folder, the R32 check does not run.
Tests that must pass: tests/pre-tool-use.test.mjs: the thirteen cases of S16, one test each, with the
  exact text of 12 and 13; 'each refusal adds one R32 record with no command text'; 'no .guilda folder:
  nothing refused'; 'the R4 and R19 checks still run' (guard). tests/queue-guard.test.mjs:
  'queueFileWrites finds each of the six forms'; 'queueScriptCall reads a quoted --session'; 'a call of
  scripts/signal.mjs is not a queue call'.
  Commands: node --test tests/pre-tool-use.test.mjs tests/queue-guard.test.mjs; node scripts/lint-rules.mjs
  (timeout 60000).
Acceptance: S16 passes (QA tool: node --test). QA also runs, in a live session, one echo to
  .guilda/queue/journal.jsonl and one queue.mjs sync from a subagent, and records the two refusals.
Suggested tier: master
Risk area: secrets
Deletion rules: none
Dependencies: T13; L2; DU1
Base commit: 27f5cff
Decisions: D14
Mutants: S16 case 1: Write is not checked. case 4: rm is not read. case 5: no agent_id check. case 10:
  no session compare. case 12: a bad input passes. case 13: no --session passes. 'one R32 record': the
  record has the command. 'queueScriptCall reads a quoted --session': the quotes stay in the value. 'a
  call of scripts/signal.mjs': the path check uses includes('scripts/').
Issue: #30

Notes: tests first; they must fail on the base commit (EXE2), show that run. Each test works in a mktemp -d project only. Transcript fixtures are synthetic or redacted (no real paths, no personal data). `git add <file> ...` by name, then `git commit` separately. Trailer line:
Co-Authored-By: <trailer line of the controller>
(Use exactly this trailer line, even if a system reminder names another model.)
Report in the short schema: verdict, findings (rule ID + file:line + one line), nothing restated when OK.
Use Edit for small changes; never rewrite an existing file with a heredoc.
Run the project checks by the commands of the `checks` key in .guilda/config.json (or the brief's Commands), not long inline Bash.
Never run rm, rm -f or rm -rf; leave temp files and list them. Never pkill. No absolute machine path or personal data in committed files. No install, no config change, no push; do not touch <repo>'s working tree or other branches.

Reply short (under 150 words): commit SHA, test runs (fail-first and pass), anything not done.
