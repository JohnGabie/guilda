Reply language: pt-BR (config.languages.replies). File text: English.

Worktree: <worktree> (branch task/0.3.0-W3 from release/0.3.0 = 71006b4, wave 2 integrated). Work and commit only there. Spec: `git show feat/0.2:docs/superpowers/specs/2026-11-10-guilda-0.3.0.md`. L2 report: `git show lab/0.3-identity-tokens:docs/labs/2026-11-17-identity-tokens.md` (and its data folder).
Facts filled by the controller: DU3 = (a) audit lines and the transcript copy in .guilda/transcripts/; DU4 = (a) model IDs kept as data. [L2, I2] PASS: agent_id and agent_type inside a subagent. [L2, I3] PASS: SubagentStop names the transcript path (read the field name in the report). [L2, I4] PASS: each assistant line has message.usage and message.model. [L2, I11] not found: each end is done. [L2, I12] recorded: read the SubagentStop field with the last reply from the report.

ID / title: T7 — The subagent hooks write the signals, the audit lines and the token lines (D13, D22)
Goal: record each tool call of a subagent with no secret, and write its started, heartbeat and end
  signals and the tokens of each model, from inside the agent.
Context: this spec on feat/0.2: section 4a (Signals, the subagent column), section 4c (all), X6, X9;
  S20, S21, S42. The L2 report (I2, I3, I4, I8, I11, I12). scripts/lib/queue.mjs of T1 (writeSignal,
  validId), scripts/lib/verdict.mjs (parseVerdict of T4), scripts/hooks/subagent-start.mjs,
  hooks/hooks.json. Picks PK8, PK15, PK26; DU3, DU4. DU3 (c) writes no audit line and no copy. Tier:
  secrets in logs (security zone of section 4c).
Out of scope: dispatch.json (T6), the journal, status (T8, T9), the cost record (T10).
Files it may touch: scripts/hooks/subagent-start.mjs, scripts/hooks/agent-trace.mjs,
  scripts/hooks/agent-end.mjs, hooks/hooks.json, tests/subagent-start.test.mjs, tests/agent-trace.test.mjs,
  tests/agent-end.test.mjs, tests/fixtures/transcripts/
Contract / interfaces: hooks/hooks.json gets a PreToolUse and a PostToolUse entry with the matcher * for
  agent-trace.mjs (one file, two modes from hook_event_name), and a SubagentStop entry with no matcher for
  agent-end.mjs. The entries of 0.2.0 do not change. Each hook: with no .guilda folder or no [from L2, I2]
  agent_id, exit 0 and nothing. The signals also need a .guilda/queue folder (choice 14).
  subagent-start.mjs: it keeps its context output, and it also writes the started signal { at }.
  agent-trace.mjs, PreToolUse: the heartbeat { at, busyUntil, tokens: null }. busyUntil is at plus
  tool_input.timeout of a Bash call, or plus 10 min. PostToolUse: one audit line { kind: 'tool', t,
  session, agentId, agentType, task, tool, target }. target is the rule of section 4c: a relative path
  for Write, Edit and NotebookEdit; 'outside' for a path outside the project; the first program word of a
  Bash command, after each NAME=value word, cd <dir> && and timeout <n>; else null. task comes from
  dispatch.json, or null.
  agent-end.mjs: the end line { kind: 'end', t, agentId, agentType, task, transcript, copy }, with the
  [from L2, I3] transcript path; one tokens line for each model with the sums of [from L2, I4]
  message.usage; for guilda:reviewer, guilda:security and guilda:qa a verdict line { kind: 'verdict', t,
  agentId, task, result, stage } from parseVerdict of [from L2, I12] the last reply; then the done signal
  with reason finished and the usage list. [from L2, I11] the field of an error end gives failed; until
  then each end is done. A transcript line that is not JSON is skipped. DU3 (a): the copy goes to
  .guilda/transcripts/<task or none>/<agentId>.jsonl, and copy is that relative path; DU3 (b): copy is
  null and nothing is copied. DU4 sets the model field. Each audit line is one appendFileSync of less
  than 4 KB; a value longer than 200 characters is cut. Each error gives exit 0 and no partial line.
Tests that must pass: tests/agent-trace.test.mjs: 'the audit line keeps no secret' (S20); 'heartbeat'
  (S42); 'a value of 300 characters is cut at 200'; 'a write error of the audit log exits 0'.
  tests/agent-end.test.mjs: 'the end of an agent records its tokens' (S21, three cases); 'a bad transcript
  line is skipped'; 'a reviewer end writes a verdict line'; 'after the done signal, queue sync moves the
  task to review'. tests/subagent-start.test.mjs: 'started signal' (S42); 'the context output does not
  change' (guard). One test: 'hooks.json has the 0.3.0 entries of X6 and the 0.2.0 entries unchanged'.
  Commands: node --test tests/agent-trace.test.mjs tests/agent-end.test.mjs tests/subagent-start.test.mjs;
  node scripts/lint-rules.mjs (timeout 60000); claude plugin validate --strict . (timeout 120000).
Acceptance: S20, S21 and S42 pass (QA tool: node --test). QA also runs a wave of 3 subagents in a live
  session, and reports the audit lines, the time that the hooks added, and that no line has command text.
Suggested tier: master
Risk area: secrets
Deletion rules: none
Dependencies: T1, T4, T6; L2; DU3, DU4
Base commit: 71006b4
Decisions: D13, D22, D14
Mutants: S20: target is the whole command. 'heartbeat': the hook writes with no agent_id. 'cut at 200':
  no cut. 'a write error': the hook throws. S21: the sums skip cacheCreation. 'a bad transcript line':
  JSON.parse with no try. 'a verdict line': the line is written for each agent type. 'queue sync moves the
  task': done has no usage key and sync refuses it. 'started signal': no write. 'hooks.json': the
  PostToolUse matcher is Write|Edit.
Issue: #29, #32

Notes: tests first; they must fail on the base commit (EXE2), show that run. Each test works in a mktemp -d project only. Transcript fixtures are synthetic or redacted (no real paths, no personal data). `git add <file> ...` by name, then `git commit` separately. Trailer line:
Co-Authored-By: <trailer line of the controller>
(Use exactly this trailer line, even if a system reminder names another model.)
Report in the short schema: verdict, findings (rule ID + file:line + one line), nothing restated when OK.
Use Edit for small changes; never rewrite an existing file with a heredoc.
Run the project checks by the commands of the `checks` key in .guilda/config.json (or the brief's Commands), not long inline Bash.
Never run rm, rm -f or rm -rf; leave temp files and list them. Never pkill. No absolute machine path or personal data in committed files. No install, no config change, no push; do not touch <repo>'s working tree or other branches.

Reply short (under 150 words): commit SHA, test runs (fail-first and pass), anything not done.
