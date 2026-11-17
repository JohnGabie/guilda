Reply language: pt-BR (config.languages.replies). File text: English.

Worktree: <worktree> (branch task/0.3.0-W2 at the base commit). Work and commit only there.

ID / title: T6 — post-agent.mjs writes dispatch.json for each queued dispatch (D12, X3)
Goal: bind each queued dispatch to its agent ID, with a signal file that the writer folds, and no write
  to the journal.
Context: this spec on feat/0.2: X3, X4, X6, X9 (fail open for a record), section 4b; S17 (hook part),
  S18, S36 (hook part). The L2 report (I1, I7, I9). scripts/lib/queue.mjs of T1 (validId, ADDRESS,
  readState, writeSignal), scripts/lib/hook-io.mjs, scripts/lib/project.mjs, hooks/hooks.json. Tier: a
  hook that builds a path from a value of the host.
Out of scope: the subagent hooks (T7), the queue script (T1), the Architect text (T18).
Files it may touch: scripts/hooks/post-agent.mjs, hooks/hooks.json, tests/post-agent.test.mjs
Contract / interfaces: hooks/hooks.json gets one PostToolUse entry with the matcher Agent and the exec
  form of the other entries. The Write|Edit entry does not change. The hook reads the line
  /^Address: (\S+)$/m of tool_input.prompt and [from L2, I1] tool_response.agentId. With a project state
  none, no .guilda/queue folder, no Address line, an address that fails ADDRESS, or no valid agent ID: exit
  0, no output, no file. Else it finds the address in readState (a task or one of its checks) and writes
  .guilda/queue/signals/agents/<agentId>/dispatch.json with { address, task, attempt, at } through
  writeSignal. When it cannot read the state, task and attempt are null. An existing dispatch.json is
  not changed. The hook never writes journal.jsonl or state.json. Each error gives exit 0.
Tests that must pass: tests/post-agent.test.mjs: 'the identity hook writes a signal file, not the
  journal' (S18, with queue sync after the hook); 'no Address line writes nothing, also with an ID /
  title line' (S18); 'an agent ID ../z writes nothing' (S17); 'a check run address binds its task' (S36);
  'an unreadable state.json gives task null'; 'hooks.json has the PostToolUse Agent entry, and the
  Write|Edit entry is unchanged'.
  Commands: node --test tests/post-agent.test.mjs; node scripts/lint-rules.mjs (timeout 60000);
  claude plugin validate --strict . (timeout 120000).
Acceptance: S18 and the hook parts of S17 and S36 pass (QA tool: node --test). QA also runs one
  background dispatch with an Address line in a live session and reports the dispatch.json that it got.
Suggested tier: master
Risk area: secrets
Deletion rules: none
Dependencies: T1; L2
Base commit: f699c2f
