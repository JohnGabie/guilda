Reply language: pt-BR (config.languages.replies). File text: English.

Worktree: <worktree> (branch task/0.3.0-W4, head 89c1435 = release/0.3.0 after wave 3: T5, T7, T8 are there). Work and commit only there. Spec: `git show feat/0.2:docs/superpowers/specs/2026-11-10-guilda-0.3.0.md`.

ID / title: T9 — status.mjs --agent prints the facts of one named agent (D32)
Goal: give the user and the Architect the facts of an agent from its role and task, its address or its
  agent ID.
Context: this spec on feat/0.2: section 4f (all); S23. scripts/lib/status.mjs and scripts/status.mjs of
  T8, scripts/lib/queue.mjs (ROLE_NAMES, readState), scripts/lib/trace.mjs of T5 (the hash now of a key),
  the audit lines that the hooks of T7 write (section 4c). Picks PK3, PK34; DU3. Tier: copy work from a fixed text.
Out of scope: the cause step with a lab-reader (T18), the audit hooks (T7).
Files it may touch: scripts/lib/status.mjs, scripts/status.mjs, tests/status.test.mjs,
  tests/fixtures/status-agent/
Contract / interfaces: --agent <name>, where name is '<role name> <task ID>' (one argument or two), an
  address, or an agent ID. The output is the eight lines of section 4f, in that order, with the rules
  of section 4f: in session or outside; one block for each attempt of a role and a task; each check run
  of a check role; commits: not measured with no git repository; no copy part when copy is null (DU3);
  'no agent ID' with no agent event. An unknown name: 'status: no agent <name>', exit 1. The commits
  line counts git rev-list <base>..<head> with execFileSync and no shell.
Tests that must pass: tests/status.test.mjs: 'name an agent' (S23: the three forms give equal text, and
  the unknown name exits 1); 'two attempts give two blocks'; 'no agent event'; 'no copy'; 'no git
  repository: commits not measured'; 'status --agent reads the audit lines that the hooks of T7 wrote' (the
  join test: the test runs agent-trace.mjs and agent-end.mjs on a fixture input, then status --agent).
  Commands: node --test tests/status.test.mjs; node scripts/lint-rules.mjs (timeout 60000).
Acceptance: S23 passes (QA tool: node --test), character for character.
Suggested tier: journeyman
Risk area: none
Deletion rules: none
Dependencies: T5, T7, T8; DU3
Base commit: 89c1435
Decisions: D32
Mutants: S23: the role form reads only one word. 'two attempts': only the last attempt. 'no agent
  event': the line keeps an empty agent part. 'no copy': '(copy: null)'. 'no git repository': the
  script throws.
Issue: #33

Notes: tests first; they must fail on the base commit (EXE2), show that run. Each test works in a mktemp -d project only. Transcript fixtures are synthetic or redacted (no real paths, no personal data). `git add <file> ...` by name, then `git commit` separately. Trailer line:
Co-Authored-By: <trailer line of the controller>
(Use exactly this trailer line, even if a system reminder names another model.)
Report in the short schema: verdict, findings (rule ID + file:line + one line), nothing restated when OK.
Use Edit for small changes; never rewrite an existing file with a heredoc.
Run the project checks by the commands of the `checks` key in .guilda/config.json (or the brief's Commands), not long inline Bash.
Never run rm, rm -f or rm -rf; leave temp files and list them. Never pkill. No absolute machine path or personal data in committed files. No install, no config change, no push; do not touch <repo>'s working tree or other branches.

Reply short (under 150 words): commit SHA, test runs (fail-first and pass), anything not done.
