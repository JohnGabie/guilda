Reply language: pt-BR (config.languages.replies). File text: English.

Worktree: <worktree> (branch task/0.3.0-W2 at the base commit). Work and commit only there.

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
