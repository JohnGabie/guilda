Reply language: pt-BR (config.languages.replies). File text: English.

Worktree: <worktree> (branch task/0.3.0-W2 at the base commit). Work and commit only there.

ID / title: T2 — The signal script and the run wrapper of an external run (D14, D35)
Goal: give a worker outside the conversation one command that writes its signals, and a wrapper that
  writes them around an external command, with the usage of each model and a log for the panel.
Context: this spec on feat/0.2: section 4a (Signals, The signal command), X4, X5; S17, S40. The L2
  report (lab/0.3-identity): the usage fields of the JSON events. scripts/lib/queue.mjs of T1
  (writeSignal, validId, readState). The lab branch lab/agent-bus: stdin of a run is /dev/null. Tier:
  paths from IDs, and a log that can hold command text.
Out of scope: the journal (the wrapper never writes it), the hooks, the panel.
Files it may touch: scripts/signal.mjs, tests/signal.test.mjs, tests/fixtures/signal/
Contract / interfaces: node scripts/signal.mjs <projectDir> <command> <task> <attempt> [args]: the
  commands, outputs and exits of the table of section 4a. It never takes the lock and never reads the
  journal. run <task> <attempt> [--timeout <seconds>] -- <command...>: it writes started, then a
  heartbeat at each stdout line, then done (exit code 0) or failed (reason error, or timeout after
  SIGTERM and SIGKILL 5 s later). Its stdin is /dev/null. Its exit code is the exit code of the command.
  It writes .guilda/logs/<address>.jsonl, with the address of the attempt from readState; with no
  address it writes no log. Each log line is { t, kind, text }: state lines at the start and the end, a
  message line for each stdout line cut at 500 characters, a tokens line for an event with usage fields.
  [from L2, I10] the usage fields of codex exec --json and claude -p stream-json, and the event field of a
  usage limit (reason limit). Until L2 records them, usage is null and a limit end is error.
  The usage list item: { model, input, cacheRead, cacheCreation, output } (DU4 sets what model holds).
Tests that must pass: tests/signal.test.mjs: 'the signal commands and the usage of an external run'
  (S40); 'run writes started, heartbeat and failed, and exits with the code of the command' (S40,
  second fixture); 'run --timeout ends the command and writes failed with reason timeout'; 'run writes
  the log of the address, and cuts a message at 500 characters'; 'an ID with a slash exits 1 and writes
  nothing' (S17, the signal part); 'no .guilda folder: refused and no folder'.
  Commands: node --test tests/signal.test.mjs; node scripts/lint-rules.mjs (timeout 60000).
Acceptance: S40 and the signal part of S17 pass (QA tool: node --test). QA reads one log file and
  reports that it has no environment value of the test.
Suggested tier: journeyman
Risk area: secrets
Deletion rules: none
Dependencies: T1; L2 (I10); DU4
Base commit: f699c2f
