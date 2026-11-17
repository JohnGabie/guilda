Reply language: pt-BR (config.languages.replies). File text: English.

Role: guilda:reviewer. Worktree: <worktree> at bd06551. Review the diff 89c1435..bd06551 against the task briefs below.
Run the checks of each brief again. Write one verdict per task: APPROVED, REJECTED-SMALL or REJECTED-LARGE, with the rule IDs and file:line of each finding.
Never edit code. Base commit: 89c1435. Head commit: bd06551.

--- Brief of T9 ---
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

--- Brief of T21 ---
Reply language: pt-BR (config.languages.replies). File text: English.

Worktree: <worktree> (branch task/0.3.0-W4, head 1d2b15d = release/0.3.0 after wave 3 + T9). Work and commit only there. Spec: `git show feat/0.2:docs/superpowers/specs/2026-11-10-guilda-0.3.0.md`. Note: this is a test-only task; a product failure is a finding for its owner task, reported, not fixed (Out of scope).

ID / title: T21 — tests/compat.test.mjs: a 0.2.0 project layer with 0.3.0 (D40, S31)
Goal: prove that a project from 0.2.0 keeps working with no new notice, gets its ignore lines, and gets
  LEGACY lines for its old plan tasks.
Context: this spec on feat/0.2: section 3d, section 3a (the legacy test); S31, S37. tests/compat.test.mjs,
  tests/fixtures/compat/0.2.0/ (new; next to the 0.1.x fixtures), the session start, status.mjs (T8), trace.mjs (T5), the pre-agent hook. Tier:
  an end-to-end test across tasks.
Out of scope: each product file. A failure of a product file is a finding for its owner task.
Files it may touch: tests/compat.test.mjs, tests/fixtures/compat/0.2.0/
Contract / interfaces: the fixture is the S31 repository: a 0.2.0 config with schemaVersion 2, a plan
  with no Uses: lines in the first commit, a brief file with no Uses: field, and a later commit that sets
  guildaVersion 0.3.0. The test builds it in a tempProject() with git init and a local test identity.
Tests that must pass: tests/compat.test.mjs: 'a 0.2.0 project layer works with 0.3.0' (S31: the session
  start, status, trace check and the dispatch, with each result of S31, and the config bytes unchanged).
  Commands: node --test tests/compat.test.mjs; node scripts/lint-rules.mjs (timeout 60000).
Acceptance: S31 passes (QA tool: node --test).
Suggested tier: journeyman
Risk area: none
Deletion rules: none
Dependencies: T3, T5, T8, T13, T14
Base commit: 89c1435
Decisions: D40
Mutants: S31: trace check prints NO-USES for the old task (no blame read). S31 ignore: one of the eight
  lines is missing.

Notes: tests first (EXE2): show the run of the new test on the base commit; if it passes there because the product already behaves, say so and show a mutant run (one of the Mutants) that fails. Each test works in a mktemp -d project only. Transcript fixtures are synthetic or redacted (no real paths, no personal data). `git add <file> ...` by name, then `git commit` separately. Trailer line:

--- Brief of T10 ---
Reply language: pt-BR (config.languages.replies). File text: English.

Worktree: <worktree> (branch task/0.3.0-W4, head 8dad799 = release/0.3.0 after wave 3 + T9 + T21). Work and commit only there. Spec: `git show feat/0.2:docs/superpowers/specs/2026-11-10-guilda-0.3.0.md` (head d4543b4 has the AL1 result after the '#### AL1' block).
Facts filled by the controller: DU3 (a) audit lines + git-ignored transcript copy. DU4 (a): model IDs as data, one price per model. DU6 (b): the cost records stay local; IGNORED in scripts/lib/violations.mjs gets 'costs/' (T10 adds it, with its test in tests/violations.test.mjs; tests/compat.test.mjs checks the ignore lines with includes, run it once after the change). AL1 note (full): <worktree>-note.md. The analyzer path is found at run time by the test or the caller; never write it in a committed file; the analyzer fixture is synthetic.

ID / title: T10 — cost.mjs writes the cost record of one build (D35)
Goal: write the tokens and the cost of each task, block and build at list price, in US dollars and
  reals, from the audit log, the end signals and an optional session level.
Context: this spec on feat/0.2: section 4e (all), X4 (work ID), X10 (no cswap read); S24, S25. The AL1
  note. scripts/lib/queue.mjs (readJournal, readState), the tokens lines of T7 (section 4c). The installed
  superpowers plugin: analyze-token-usage.py (find it; never write its path in a committed file). Picks
  PK5, PK36, PK37, PK39; DU4, DU6. Tier: money values and a third-party output form.
Out of scope: the prices file (the Architect writes it, T18), the data skill, any network call.
Files it may touch: scripts/cost.mjs, tests/cost.test.mjs, tests/fixtures/cost/; on DU6 (b) also
  scripts/lib/violations.mjs and tests/violations.test.mjs (the line costs/)
Contract / interfaces: node scripts/cost.mjs <projectDir> --prices <file> [--work <work ID>] [--session
  <transcript> --analyzer <path>] [--date <YYYY-MM-DD>]. The sources, the prices file, the refusals, the
  rounding, the record file name, the record form and the summary line of section 4e. The tokens of a
  task go to the blocks of its uses in equal parts (PK5). An agent ID maps to its task through the
  agent events. The analyzer runs as execFileSync('python3', [analyzer, transcript]) with a timeout of
  60000 ms; the script reads only the four token sums. No python3 or no analyzer: session null and the
  summary has 'session: not measured'. [from AL1] a model ID in the prices file is the exact model string
  of the tokens line or the usage list (message.model, cut at 200 characters), with no alias, no tier
  name and no normalizing; the four fields map to the provider's standard row: input = base input,
  output = output, cacheRead = cache hits, cacheCreation = 5-minute cache writes (0 where the page has
  none). One price per model does not cover long-context rows, fast, batch or a regional rate: the
  summary line stays 'at list price' of the base row. DU4 (a): each price is for one model, and the
  record keeps model IDs. The record is written by a temp file and a rename in .guilda/costs/.
Tests that must pass: tests/cost.test.mjs: 'the cost record' (S24, the four runs); 'the session level
  without superpowers' (S25); 'two works with no --work are refused with the work IDs'; 'a rateDate after
  the record date is refused'; 'a rateDate 8 days before is refused'; 'the analyzer fixture gives the four
  sums'; 'cost.mjs reads the tokens lines that agent-end.mjs wrote' (the join test: the test runs
  agent-end.mjs on the transcript fixture, then cost.mjs).
  Commands: node --test tests/cost.test.mjs; node scripts/lint-rules.mjs (timeout 60000).
Acceptance: S24 and S25 pass (QA tool: node --test). QA checks that tests/fixtures/cost/ has no machine
  path.
Suggested tier: master
Risk area: none
Deletion rules: none
Dependencies: T1, T7; AL1; DU3, DU4, DU6
Base commit: 89c1435
Decisions: D35
Mutants: S24: the full count to each block. S24 refusal: no date check. S25: the script throws with no
  python3. 'two works': the script takes the last work. 'a rateDate after': the check uses <=. 'a
  rateDate 8 days before': the limit is 8 days. 'the analyzer fixture': the cache sums are swapped.
Issue: #32

Notes: tests first; they must fail on the base commit (EXE2), show that run. Each test works in a mktemp -d project only. Transcript fixtures are synthetic or redacted (no real paths, no personal data). `git add <file> ...` by name, then `git commit` separately. Trailer line:

