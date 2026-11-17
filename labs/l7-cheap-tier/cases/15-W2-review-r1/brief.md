Reply language: pt-BR (config.languages.replies). File text: English.

Role: guilda:reviewer. Worktree: <worktree> at ace86bb. Review the diff f699c2f..ace86bb against the task briefs below.
Run the checks of each brief again. Write one verdict per task: APPROVED, REJECTED-SMALL or REJECTED-LARGE, with the rule IDs and file:line of each finding.
Never edit code. Base commit: f699c2f. Head commit: ace86bb.

--- Brief of T2 ---
Reply language: pt-BR (config.languages.replies). File text: English.

Worktree: <worktree> (branch task at the base commit). Work and commit only there.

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

--- Brief of T5 ---
Reply language: pt-BR (config.languages.replies). File text: English.

Worktree: <worktree> (branch task at the base commit). Work and commit only there.

ID / title: T5 — The block index, the keys, the citations and trace.mjs (D27)
Goal: build .guilda/trace/index.json from the specs, the plan files and the journal, and give the
  commands index, check, show and ack of section 4d.
Context: this spec on feat/0.2: section 4d (all), section 3a (R31: the scope and the legacy test), 3d;
  S1 to S7, S35, S37. The L3 report and its prototype (lab/0.3-trace; start point lab/trace-index).
  scripts/lib/queue.mjs of T1 (readJournal, readState). Picks PK6, PK30, PK31, PK33. Tier: the data of a
  gate (R31) and git calls with values from files.
Out of scope: the PostToolUse warning (T15), the Reviewer and the Architect texts (T16, T18), status
  --agent (T9).
Files it may touch: scripts/lib/trace.mjs, scripts/trace.mjs, tests/trace.test.mjs, tests/fixtures/trace/
Contract / interfaces: scripts/lib/trace.mjs exports parseBlocks(text, file), blockHash(title, body),
  keyOf(block, index), buildIndex(projectDir) -> the index object of section 4d, check(projectDir,
  { short }) -> [finding], showBlock(projectDir, key, { at }) -> text. A block, an ID, a hash and a key
  are those of section 4d. The hash also reads \r\n as \n. The citers are the Uses: lines of the plan
  tasks and the last work-run dispatch event of each task whose state is not done or dead. The read
  commit of a plan task is the oldest commit that added '<key>@<hash>' to the plan file; a commit that is
  not in the history gives readCommit null. The legacy test of section 3a: the install commit is the
  first commit whose .guilda/config.json has a guildaVersion of 0.3.0 or higher; git blame of the
  heading line; each case that cannot be decided is in the R31 scope. Each git call uses execFileSync
  with an argument list, no shell, and a timeout of 10000 ms.
  scripts/trace.mjs <projectDir> <command>: the commands, outputs and exits of the table of section 4d.
  index.json is written by a temp file and a rename, with generator 'guilda <version>'. With no .guilda
  folder: the R28 refusal of section 3d. [from L3] on a NO-GO: the index covers only the decision
  register, and a citation of another file is UNKNOWN.
Tests that must pass: tests/trace.test.mjs: 'index skips a heading in a code fence' (S1); 'hash ignores
  tags and white space' (S2); 'suspect link, then ack' (S3); 'unknown, ambiguous and qualified keys'
  (S4); 'moved ID and plan parts' (S5); 'no-owner only for covered IDs' (S6); 'show by ID and lost read
  commit' (S7); 'only the last attempt of an open task cites' (S35); 'legacy only before the install
  commit' (S37); 'a file with \r\n has the hash of the same file with \n'; 'two files with one stem give
  DUPLICATE-FILE'; 'ack refuses a journal citer with not a plan task'; 'the register of 1,400 lines is
  indexed in under 1 s'.
  Commands: node --test tests/trace.test.mjs; node scripts/lint-rules.mjs (timeout 60000).
Acceptance: S1 to S7, S35 and S37 pass (QA tool: node --test). QA also runs trace.mjs index on a mktemp
  clone of feat/0.2 and reports the counts of blocks and errors.
Suggested tier: master
Risk area: none
Deletion rules: none
Dependencies: T1; L3
Base commit: f699c2f

--- Brief of T6 ---
Reply language: pt-BR (config.languages.replies). File text: English.

Worktree: <worktree> (branch task at the base commit). Work and commit only there.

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

--- Brief of T8 ---
Reply language: pt-BR (config.languages.replies). File text: English.

Worktree: <worktree> (branch task at the base commit). Work and commit only there.

ID / title: T8 — status.mjs, the status.md file and the record lines of queue sync (D21, X10)
Goal: print the state of the flow for any model, keep .guilda/status.md for other tools, and print one
  record line for each folded end when usage.source is cswap.
Context: this spec on feat/0.2: section 4g (all), X10, section 3d; S22, S34 (the file part), S46 (the
  record fields). scripts/lib/queue.mjs of T1 (readState, lateMark, ROLE_NAMES), scripts/queue.mjs of T1,
  scripts/lib/project.mjs of T3 (projectHash, usage.source). Picks PK4, PK7, PK9, PK25. Tier: a text
  that each model reads, and a record that leaves the project.
Out of scope: --agent (T9), the AGENTS.md line (T17), the cswap call (T18), the panel.
Files it may touch: scripts/lib/status.mjs, scripts/status.mjs, scripts/queue.mjs, tests/status.test.mjs,
  tests/fixtures/status/
Contract / interfaces: scripts/lib/status.mjs exports renderStatus(state, events, { now, count }) -> the
  text of section 4g, and statusJson(...) -> the object of section 4g. scripts/status.mjs <projectDir>
  [--json] [--events <n>] [--now <ISO>]: the outputs and exits of section 4g. It writes no file.
  scripts/queue.mjs: after each command that changes a state, it writes renderStatus to
  .guilda/status.md by a temp file and a rename. After the first line of sync, when projectState gives
  usage.source cswap, one line 'record_task <JSON>' for each end signal that this sync folded. The JSON
  has the fields of the X10 table: role (the role name), started_at, ended_at, tier, model
  (config.tiers[tier], omitted when not known), tool ('claude-code', or the tool of a run with inSession
  false), task_id, address, attempt, agent_id, session_id, project_hash (projectHash), outcome. With off,
  no record line.
Tests that must pass: tests/status.test.mjs: 'status prints the state' (S22, the 12 lines and the JSON);
  'no queue yet'; 'no .guilda folder: refused and no folder'; 'queue writes status.md' (S34);
  'record lines only with cswap'; 'a record line has no path and a 16-hex project hash'; 'a bad
  state.json folds the journal in memory'.
  Commands: node --test tests/status.test.mjs tests/queue.test.mjs; node scripts/lint-rules.mjs (timeout 60000).
Acceptance: S22 and the file part of S34 pass (QA tool: node --test). QA compares the output of S22 with
  the text of section 4g, character for character.
Suggested tier: journeyman
Risk area: none
Deletion rules: none
Dependencies: T1, T3; G0
Base commit: f699c2f

--- Brief of T12 ---
Reply language: pt-BR (config.languages.replies). File text: English.

Worktree: <worktree> (branch task at the base commit). Work and commit only there.

ID / title: T12 — init-progress.mjs, the one writer of .guilda/.init-progress.json (D24)
Goal: give guilda:init one command that records its steps for the panel.
Context: this spec on feat/0.2: section 4h (.init-progress.json and the command); S44. The IGNORED line
  of T3. Pick PK28. Tier: a small script with a fixed contract.
Out of scope: the init skill text (T17), the panel (T20).
Files it may touch: scripts/init-progress.mjs, tests/init-progress.test.mjs
Contract / interfaces: node scripts/init-progress.mjs <projectDir> start <name>... | set <n> <state>. The
  file form and the exits of section 4h. Each write is a temp file and a rename. With no .guilda folder:
  the R28 refusal of section 3d.
Tests that must pass: tests/init-progress.test.mjs: 'guilda:init writes its progress file' (S44, each
  step of the scenario, and git status --short does not list the file); 'no .guilda folder: refused'.
  Commands: node --test tests/init-progress.test.mjs; node scripts/lint-rules.mjs (timeout 60000).
Acceptance: S44 passes (QA tool: node --test).
Suggested tier: apprentice
Risk area: none
Deletion rules: none
Dependencies: T3
Base commit: f699c2f

--- Brief of T13 ---
Reply language: pt-BR (config.languages.replies). File text: English.

Worktree: <worktree> (branch task at the base commit). Work and commit only there.

ID / title: T13 — R31 and R32 in core/rules.md, the guilda session line, and the 0.3.0 glossary lines
Goal: add the two new core rules, the line that gives each session its ID, and the eight glossary
  terms of 0.3.0.
Context: this spec on feat/0.2: X1, X2, section 3a (R31, R32), section 3b (the files of the rules, the
  glossary table); S9. The 0.4.0 spec, section 3 (the address line). core/rules.md, core/glossary.md,
  scripts/hooks/session-start.mjs, scripts/lib/rules-context.mjs, tests/core-content.test.mjs,
  tests/session-start.test.mjs. The L2 report (I2, I6). DU1; picks PK10, PK11, PK12. Tier: core rule text
  and the always-on context.
Out of scope: the R32 hook (T14), R29 (T22), the Reviewer and the Architect texts.
Files it may touch: core/rules.md, core/glossary.md, scripts/hooks/session-start.mjs,
  tests/core-content.test.mjs, tests/session-start.test.mjs
Contract / interfaces: core/rules.md gets the R31 and R32 blocks of section 3a after R30, word for word.
  [from L2, I2] on a FAIL, R32 has its second Check: line. LEVELS gets R31: 'gate' and R32: 'law'. The
  limit of the full files becomes 150. The session start adds the last line 'guilda session:
  <session_id>' when session_id matches /^[A-Za-z0-9._-]{1,128}$/; [from L2, I6] on a FAIL, no line. The
  pin of 110 becomes the DU9 number: 108 on (a); 107 on (b), with a fixture with no notice of the extension; 107
  on (c). core/glossary.md gets the eight lines of section 3b (block, agent ID, address
  with the 0.4.0 text, queue journal, signal, audit log, block index, cost record), each in the fixed
  format, after the last term.
Tests that must pass: tests/core-content.test.mjs: the rule list test with R31 and R32 (S9); 'the full
  files have 150 lines or fewer' (146 now); 'R31 has the level gate'; 'R32 has the level law'; the
  glossary test with the eight new terms in order. tests/session-start.test.mjs: 'S9: the context has
  the short forms of R31 and R32 and the session line' (session_id 's-1'); 'context has 107 non-blank
  lines or fewer with a 20-line project rules file and a version notice'; 'a session_id with a space
  gives no session line'. The 107 of the test name is the DU9 pin.
  Commands: node --test tests/core-content.test.mjs tests/session-start.test.mjs; node
  scripts/lint-rules.mjs (timeout 60000); node scripts/ste-check.mjs core/rules.md core/glossary.md.
Acceptance: S9 passes (QA tool: node --test). The Reviewer compares the two blocks with section 3a, word
  for word.
Suggested tier: master
Risk area: none
Deletion rules: none
Dependencies: G0; L2; DU1, DU9
Base commit: f699c2f

--- Brief of T24 ---
Reply language: pt-BR (config.languages.replies). File text: English.

Worktree: <worktree> (branch task/0.3.0-W2, head f988fb8: T2, T5, T6 are there; T6 added a PostToolUse Agent entry to hooks/hooks.json, keep it). Work and commit only there. Spec: `git show feat/0.2:docs/superpowers/specs/2026-11-10-guilda-0.3.0.md`.

ID / title: T24 — The Architect executor writes only Markdown files of the project, and has no Bash
Goal: guilda:architect-executor has no Bash, and a hook lets it Write or Edit only a .md file inside the
  project; each other write of that agent is refused.
Context: this spec, "### The user's answers of 2026-11-17, afternoon"; agents/architect-executor.md;
  skills/architect/SKILL.md (the Dispatch types section, the procedure step that reads an executor report);
  scripts/lib/queue.mjs of T1 (the path checks: inside the project, no symlink, one link);
  scripts/hooks/pre-agent.mjs (the form of a deny and a record); core/knowledge/security.md (LLM06).
  The hook input: tool_input.file_path for Write and Edit; agent_type only inside a subagent. Tier: a law part.
Out of scope: the Write of other agents, R29, a Bash check.
Files it may touch: agents/architect-executor.md, skills/architect/SKILL.md (one line in Dispatch types and one
  line in the procedure), scripts/hooks/pre-architect-write.mjs, scripts/lib/paths.mjs (the path checks, moved
  out of queue.mjs only if both use them), scripts/lib/queue.mjs (only to import the moved checks),
  hooks/hooks.json, tests/pre-architect-write.test.mjs, tests/new-agents.test.mjs (the tools line)
Contract / interfaces: agents/architect-executor.md: tools Read, Grep, Glob, Write, Edit (no Bash); its text
  says it runs no command, and its report has the line 'Checks: not run; the Architect runs them'.
  skills/architect/SKILL.md: after an Architect executor reports, the Architect runs the checks of the task (the
  commands of the checks key and node --test on test files tracked by git). scripts/hooks/pre-architect-write.mjs
  (PreToolUse, matcher Write|Edit|MultiEdit|NotebookEdit, exec form): state none -> exit 0; agent_type other than
  guilda:architect-executor (trimmed, lower case) -> exit 0. For that agent: MultiEdit and NotebookEdit -> deny;
  Write or Edit -> deny unless file_path is a string that ends in '.md' (lower case), resolves inside the project
  root (the real path; no '..' out; the parent folders are not symlinks out; an existing file is a plain file with
  one link), and is not under .git/ or .guilda/. A missing or odd input -> deny (fail closed). The deny text:
  'AEX: guilda:architect-executor writes only Markdown files inside the project, not under .git or .guilda.'; one
  record { rule: 'AEX', level: 'law', source: 'pre-architect-write', action: 'write refused' }, with no path.
Tests that must pass: tests/pre-architect-write.test.mjs: 'a .md file inside the project passes'; 'a .js file,
  a file under .git/ and a file under .guilda/ are refused'; 'a path with .. out of the project is refused'; 'a
  symlinked folder that points out is refused'; 'a hard link is refused'; 'MultiEdit and NotebookEdit are
  refused'; 'a missing file_path is refused'; 'the same Write from guilda:executor passes'; 'the main session
  passes'; 'no .guilda folder: nothing is refused'; 'the record has no path'; 'hooks.json has the entry in exec
  form'. tests/new-agents.test.mjs: 'architect-executor has no Bash'.
  Commands: node --test tests/pre-architect-write.test.mjs tests/new-agents.test.mjs tests/queue.test.mjs; node
  scripts/lint-rules.mjs (timeout 60000).
Acceptance: the tests pass (QA tool: node --test). QA runs one live dispatch of the Architect executor that
  tries to write notes.txt, and records the refusal.
Suggested tier: master
Risk area: secrets
Deletion rules: none
Dependencies: G0; T1
Issue: none
Base commit: f699c2f


Notes: tests first; they must fail on the base commit (EXE2), show that run. Each test works in a mktemp -d project only. The full suite runs once at the wave end, not here. `git add <file> ...` by name, then `git commit` separately. Trailer line:

