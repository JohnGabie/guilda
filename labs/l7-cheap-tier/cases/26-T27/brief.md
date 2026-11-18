Reply language: pt-BR (config.languages.replies). File text: English.

Worktree: <worktree> (branch task/0.2.0-T27 at the base commit). Work and commit only there.

ID / title: T27 — The session start notice for an extension that did not load (S13)
Goal: in a project with a valid project layer, the session shows one notice when the extension plugin did
  not load, and the notice names skill-creator and superpowers as the two things to check.
Context: this spec, section 3c (the one hook that the extension may have), S13, O1; the L4 lab report (the
  method as a contract). scripts/hooks/session-start.mjs after T17. Tier: a hook with a method from a lab.
Out of scope: doctor (T10), the README, the laws.
Files it may touch: scripts/hooks/session-start.mjs, tests/session-start.test.mjs,
  plugins/guilda-skills/hooks/hooks.json and plugins/guilda-skills/scripts/extension-marker.mjs (only when the
  method of L4 is the marker file), tests/extension-marker.test.mjs (the same condition)
Contract / interfaces: the notice text: 'guilda: the extension plugin guilda-skills did not load. Its skills
  are off; the core laws are on. Check its two dependencies, skill-creator and superpowers, and their
  marketplaces.' It is one context part and the systemMessage, only at startup and clear, only in a valid or
  broken project layer.
  The L4 lab report: the method is a marker file. The core hook reads .guilda/.extension-live.json and counts the extension as loaded when it parses and holds the session ID of this session; it waits a short bounded time for it at startup, and a missing or unreadable file is "not loaded".
  The extension has one SessionStart hook (matcher startup|resume|clear|compact, exec form) that runs plugins/guilda-skills/scripts/extension-marker.mjs. With a .guilda folder in the project it writes .guilda/.extension-live.json with { sessionId, at } and nothing else. It prints nothing and exits 0 on each error.
Tests that must pass: tests/session-start.test.mjs: 'S13: the extension did not load: one notice with
  skill-creator and superpowers, and it does not say which one is missing'; 'the extension loaded: no
  notice'; 'no notice at compact'; 'no .guilda folder: only the R28 notice'. [from L4] The fixture of each
  state. With the marker method, tests/extension-marker.test.mjs: 'the hook writes the marker and nothing
  else'.
  Commands: node --test tests/session-start.test.mjs; claude plugin validate --strict plugins/guilda-skills
  (timeout 120000); npm test (timeout 300000).
Acceptance: the node --test part of S13 passes (QA tool: node --test). QA also starts two live sessions in a
  mktemp project with a valid config, one with the core alone and one with the core and the extension (--plugin-dir
  for each folder, the user's normal config), and records the notice in the first and no notice in the second.
  The case of a config with no marketplace is the manual check of S13 by the user (gate G6, step RL4).
Suggested tier: journeyman
Risk area: none
Deletion rules: none
Dependencies: T11, T17; L4
Base commit: d4d86f9

Notes: tests first; they must fail on the base commit (EXE2), show that run. Each test works in a mktemp -d project only. Transcript fixtures are synthetic or redacted (no real paths, no personal data). `git add <file> ...` by name, then `git commit` separately. Trailer line:
Co-Authored-By: <trailer line of the controller>
(Use exactly this trailer line, even if a system reminder names another model.)
Report in the short schema: verdict, findings (rule ID + file:line + one line), nothing restated when OK.
Use Edit for small changes; never rewrite an existing file with a heredoc.
Run the project checks by the commands of the `checks` key in .guilda/config.json (or the brief's Commands), not long inline Bash.
Never run rm, rm -f or rm -rf; leave temp files and list them. Never pkill. No absolute machine path or personal data in committed files. No install, no config change, no push; do not touch <repo>'s working tree or other branches.

Reply short (under 150 words): commit SHA, test runs (fail-first and pass), anything not done.
