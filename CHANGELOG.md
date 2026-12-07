# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to
[Semantic Versioning](https://semver.org/spec/v2.0.0.html), with the 0.x rule of `RELEASING.md`. Each entry lists
the rule IDs that changed. The plan for the next releases is in `ROADMAP.md`.

## [Unreleased]

### Fixed

- R39 (FM10): a find over a parent of the away folder passes for a subagent when it only lists names that the away state cannot have, as for R34. A find with `-exec`, `-delete`, a negation, an `-o` that is no `-prune -o`, a name that can match an away file, or a start point inside the away folder stays refused.
- R32, R36 (FM10): a variable is a program only in the command position or after a wrapper, a JSON argument is not an open script word, and `E=$DIR/name` is read by its literal base name. `$E --sv goal-list '{"session":"s"}'` of another project passes; the queue script, the queue files and the launcher stay refused.
  `E=$R/name` is read by its base name only when the folder part is literal or names a literal variable. A lone `{` in a quoted heredoc body is not a write target. A `case` pattern is not a queue call.
- R39 (FM10): a glob that ends with `/`, `node --check`, `sleep`, `date`, a plain `sed` print and a `python3 -` script
  from a here-document no longer make a read-only text count as a run of the away script. Real away reads and runs stay refused.
  The body of a quoted heredoc that cat or tee copies is data, unless the command writes a text and runs it.
- R38 (FM10): the usage tool word is refused as a command, not as a word. A grep pattern, a commit text, an echo text,
  a quoted heredoc body that cat copies, and an interpreter body with no process-run API are data.
  A call shape (the tool, then switch, list, login, logout, add, remove, use or run) stays refused in each of them.
  A command that writes a text and runs it keeps every word. A body with a process-run API keeps the word.
  A heredoc word with a quoted part keeps its body in the checked text.
- R32, R38: the quoted text of an inert simple command is data (FM1 to FM4). An inert command has a first word that
  never runs or loads an argument (grep, echo, head, cat, ls, and find with no `-exec`), no substitution, no heredoc,
  no write to a file other than `/dev/null`, and no pipe into a program that can run its input. A grep pattern such
  as `"a\|queue.mjs"` is no longer a queue script call; `grep "Files it may touch" .` is no longer a queue file write;
  `find -path '*x/*'` is no longer a cswap glob. `echo '...' | bash`, `| xargs sh -c`, `echo ... > a.sh; bash a.sh`
  and an escaped glob (`echo cs\?ap`) stay refused. Accepted limit: `| tee FILE` ends a pipe of inert commands.
- R38: rule 3 reads a `[` as the shell does, so a Python list in a quoted heredoc to python3 is not a glob (FM4).
- R39: a glob of a command that only reads (cat, wc, grep, ls, git diff, ...) lists files to read; it is no longer
  taken as a run of the away script (FM5). A glob that a program can run (`ls scripts/* | xargs node`) stays refused.
- ARC6: a brief with no field line at all is told the `Name: value` line form, not only the list of fields (FM6).
- R34 (FM10): the key folder check reads only the folder operands of find, rg, fd and grep -r, not the values of their
  options. A find on a parent folder that prints only names with no key name passes.
  The body of a quoted heredoc to cat or tee is data. A command that writes a text and runs it keeps the body.
  A heredoc word with a quoted part keeps its body in the checked text.

- R38: a quoted Markdown link (`[Read docs](file.md)`) is data. In a quoted text, a `[` whose class closes only after a
  separator is a literal character, and a closed class is also read as one word (lab HOOK-1, F1).
- R38: rules 2 and 3 do not read the body of a quoted heredoc to cat or tee when the rest of the text has only safe
  first words and plain words. A Python file written by a heredoc, then run, passes. Rule 1 still reads each body (F2).
- R38: xargs with `-I`, `-i`, `-J` or `--replace` builds its command position from its input, so a glob that can
  match cswap refuses the command (X1). The same holds for a wrapper after xargs with no command word after it
  (`xargs env`, `xargs nohup`) and for parallel. The glob arguments of `npm exec`, `npm x` and `npm explore` are
  checked as command words.
- R32: after a literal `node` and its known options, the script word is the first other word. A variable argument of
  another script is not a queue script call. A variable, a glob or an unknown option still counts (F4). A literal
  queue script name after the script word (the argument of a launcher) still counts (A5).
- R32, R38: a heredoc delimiter word ends only at a space, a tab, a new line or a shell operator. A text with a CR,
  VT, FF or non-ASCII space keeps every heredoc body (A1).
- R38: in a quoted text, only a shell separator makes a `[` literal (`:` and `=` do not), and the words inside a
  class that is read as one part are read too (A2). A class with `[.x.]` or `[=x=]` is read as one character (A3).
- R38: perl and ruby are not first words that let a heredoc body to cat or tee be dropped: perl runs the program of
  a `#!` line (A4). node lets a body be dropped only with a script file as its next word, not an option such as
  `--run` (B1). A NUL or another control character in the text also keeps every body (B3).
- R39: a Bash read of the away script source (cat, grep, git diff) passes for an agent. A run form still refuses it:
  an interpreter, a module load, a wrapper, a substitution, a variable or a glob (F5).

## [0.5.2] - 2026-12-07

### Fixed

- `slow_down` no longer sends a task with no tier to `apprentice`. Lab L7 gave NO-GO, and the tiers stay. A task
  with no tier keeps `tier: null` under every advice. `slow_down` still lowers the slots to 1.

### Changed

- The Executor never makes a local workaround of a foundation that another task owns. It stops and reports the
  gap (#8).
- The Reviewer rejects a missing or not-run join test that the brief names (#8). It also rejects a local workaround
  of a foundation.
- The Architect searches the code and the tests before each brief and puts their paths in `Context:` (#2, #5).
- The Architect skill names who prepares a merge into main: the user decides, and `guilda:version-control` prepares
  it on request (#2).
- A spec lists each conflict case of two tasks with its outcome. The traceability table has the columns
  `Decision or scenario | Owner task` (#5).
- The project layer of this repository gets P3: plugin files stay agnostic (#5).
- `npm test` removes its parent temp folder `guilda-test-run-*` at the end of the run. A direct `node --test` run gets
  its own parent through `tests/helpers.mjs` and removes it at exit. The removal runs only when each
  check of `checkRemovable` passes. It checks the path, the place in the OS temp folder, the prefix, the folder
  type and the marker token. `--keep` or `GUILDA_TEST_KEEP=1` keeps the parent. P2 names this
  exception. It is the user's decision of 2026-12-07.

## [0.5.1] - 2026-12-07

### Added

- `docs/SECURITY.md`: what `bus.mjs pending` shows and to whom (the R34 limit). It also lists the commands that
  R32 refuses. The safe form is a script file made with the Write tool and run with `node`.
- `docs/CLEANUP.md`: commands for the user to list and remove the test temp parents. They also list and remove the
  live QA folders and the reviewer copies. Agents never run them.
- `scripts/supervisor-launch.mjs`: the launcher, with `start [--auto]`, `stop` and `status`. The supervisor wrapper
  lives only while work exists. It waits for the items of the user. It ends only when no work is left.
- `scripts/inbox-wait.mjs` waits for a message with no tokens. The option `--delivered` is new.
- R40, the law of the supervisor role.
- The supervisor role allow list. It allows one simple command at a time. It allows 14 programs and the plugin
  `task-brief` script. It allows `node` only as `--test` or as one of 8 named plugin scripts. It also allows
  `supervisor-launch status`.
- The run write rules: Write and Edit only in the worktree roots, never in the project folder. Their `.git` and `.claude` folders and the guilda state
  paths are denied.
- The config key `supervisor.autoStart` (default `true`) turns the automatic start off.

### Changed

- R31: the gate applies only to a project whose block index (`.guilda/trace/index.json`)
  has at least one block. With no file, or with an empty `blocks`, the Reviewer writes
  "R31: no block index, not applied".
- R41: the guard reads `run` as a word, so it no longer refuses a command that only holds that text.
- R36: the launcher starts the supervisor. The user changed D15 G5, D38 and D18.
  The version stays 0.5.1 by a decision of the user, as an exception to the version rule: R36 changes meaning.
  The floor of the budget is a pause, not a stop. The supervisor works in its own worktree
  `../<repo>.worktrees/work-<work id>`.
- `npm test` keeps the temp folders of one run in one parent folder.
- The new `usage.source` `auto` is the default. A missing or invalid value also reads as `auto`. With `auto`, the
  supervisor reads the budget with `cswap budget --json` when `cswap` is installed, and sets the number of agents.
  With no `cswap`, the budget control is off. `"off"` still turns it off. The user changed U5-1 ("off by default").
  The init template writes `auto`, and `queue.mjs` prints the `record_task` lines with `auto` when `cswap` is
  installed. `guilda:update` offers `auto` for a config with `off`, because the old template wrote `off`.

## [0.5.0] - 2026-11-23

### Added

- New rules: R36 and SUP1 to SUP3. R36: only the user starts the supervisor session. SUP1: one precise question to
  the Architect. SUP2: talk to the Architect, never to the user. SUP3: stop an agent only after a safe save.
- The supervisor agent, `guilda:supervisor`, which runs the queue in a long session.
- The claim: `queue claim` and `queue unclaim` set and clear `writer.json`, the one writer of the queue while live.
- `scripts/tick.mjs`: the decision engine of the supervisor, with the steps and the records of its journal.
- `scripts/watch.mjs`: the sleep with no tokens, which keeps the claim alive.
- The pace: the supervisor reads the budget and sets the slots. It stops at the 5% floor.
- The Stop hook branch for the supervisor session.
- New rules: R37, R39, R40 and R41, and the Architect rules ARC11 to ARC13. R36 is a gate. R37: red team limits are laws.
  R39: only the Architect reads the away state. R40: actions that need the user wait. R41: a resume runs only in its project.
- New glossary terms: pace, usage source, Security Lead, Security Executor, council, Judge, away mode and held.
- The Architect skill calls the Security Lead for a security decision (D44).
- The ignore list of `.guilda/.gitignore` has `resume/` and `security/`.
- The council skill has no argument style section (the L5-3 lab did not run).
- R38 is an allow list: PreToolUse refuses each `Bash` command that names `cswap`, except `cswap budget [--json]`.
  Limits: the hook does not see interpreter forms (`node -e`, `python3 -c`). It does not see a script file made with Write.
  It does not see a renamed binary, a program that runs the text it gets, or a glob with dotglob.
- R37 limit: the hook sees only the tool calls of the Security Executor. A script that the agent writes and runs is seen only by the sandbox.
- The Security Executor needs the project sandbox on (U5-8). The pre-agent hook refuses it with the sandbox off.
- The red team and blue team skills wait for the curation of the user (U5-7).
- U5-1 is open, so `usage.source` stays `off` by default.
- The matcher of the hook on skills, agents and notebook edits changes to `Skill|Agent|NotebookEdit`.

## [0.4.1] - 2026-11-22

### Fixed

- R32: the writer of the queue is the Architect in the main session again, as in 0.3.0. In 0.4.0 the R32 hook
  passed only the Architect agent, which the L4-1 NO-GO removed, so no session could write the queue. Each agent
  is refused.
- R34: an agent of the type `guilda:architect` no longer gets the address `architect`. `architect` is a second
  name of the main session. Such an agent needs a binding, as each other agent does.

## [0.4.0] - 2026-11-20

### Added

- New rules: R34 and R35. R34: the bus changes only through `scripts/bus.mjs`. R35: a user decision needs a user
  record, which `bus.mjs verify` checks.
- The bus: the mailbox of each address in `.guilda/bus/`, and the commands `send`, `join`, `who` and `pending` of
  `scripts/bus.mjs`.
- The binding table, derived from the queue journal, with the new fields of `dispatch.json`.
- User records: a hook writes one for each user prompt and each question answer. `bus.mjs verify` checks the code.
- The R34 and R35 hooks, with the PreToolUse matcher that also refuses a read of the key folder.
- The read-only router: `bus.mjs deliver` lists the pending messages of one address with their routes. It starts no
  agent and writes no receipt.
- The @mention: the UserPromptSubmit hook routes a prompt that starts with `@<target>`.
- The `guilda-panel` mod: rows for external agents, the detail pane, the `/guilda-agents` command, the doctor mark
  and the init progress. The mod also shows the binding rows of each address.
- The config keys of 0.4.0 in `scripts/config-check.mjs`, with tolerant readers.

### Changed

- The line limits of `core/rules.md`, `core/writing.md` and `core/subagent.md`, and the pin of the session
  context, move for R34 and R35.
- Glossary: new terms mailbox, binding table, user channel and user record.

### Not in this release

- The Architect agent (P4, D31). The L4-1 lab is a NO-GO. ARC1 and the lines of architect, controller and main
  session keep their 0.3.x text.
- R33. The rule is removed from the 0.4.0 core rules.
- The reply contract.
- Codex: P6, gate G3, the Codex adapter and the codex adapter line of `doctor`.
- Links in the chat (P8). The L4-5 lab is cut.

## [0.3.1] - 2026-11-19

### Fixed

- R32: the queue-file check takes out a heredoc body only for a plain chain. Each part of the chain starts with
  cat, tee, mkdir, touch, echo, cd, ls or true. Any other text keeps the body, so a PATH change cannot hide a write.
- R32: the read of the queue journal refuses a symbolic link, a hard link and a FIFO. The check also covers the
  .guilda and .guilda/queue folders, as the writers do.
- `status.mjs` prints the io-error prefix one time.
- R13: the bare-ID check of a question skips an ID-like part of a file name, for example S3.md.

## [0.3.0] - 2026-11-19

### Added

- New rules: R31 and R32. R31: each plan task and each brief cites the blocks that it uses, with a hash. R32: one
  writer for the queue.
- The block index and the citation check: `scripts/trace.mjs` (`index`, `check`, `show`, `ack`).
- The task queue and the signal script: `scripts/queue.mjs` and `scripts/signal.mjs`. A worker writes its signals,
  and `signal.mjs run` wraps an external command.
- The identity hook: it binds a queued dispatch to the agent that runs it. The audit log `.guilda/audit.jsonl`
  records the tool calls of each subagent.
- The status script `scripts/status.mjs`, and the file `.guilda/status.md` that the queue script writes for other
  tools. `status.mjs --agent <name>` shows one agent.
- The cost record: `scripts/cost.mjs` writes the tokens and the cost of each task, block and build at list price.
- The `guilda-panel` plugin entry in the marketplace, with the shared version. The panel module is not in this
  release.
- The eval result cache: `scripts/eval-run.mjs` keeps a passed eval case.

### Changed

- The Reviewer runs the trace check and can ask questions (R31).
- The Architect runs the queue and records each run (R32).
- The tier of each role is pinned by a test, `tests/tiers.test.mjs`. The tiers are the same as in 0.2.0.
- R17: research files and lab files may quote model names and prices as dated records.

### Not in this release

- The `doctor` status line and the Codex checks of the status file: not in this release.
  They wait for live labs. They move to 0.3.1.
- The agent panel module: not in this release.
- The production approval rule R29: not in this release.
- The cheaper tier for a role: lab L7 gave NO-GO, and the tiers stay as they are.

## [0.2.0] - 2026-11-19

### Added

- New rules: R26, R27, R28 and R30. R26: labs run in a dispatched agent. R27: truth first. R28: tell the user when
  guilda is not set up. R30: skills by role group.
- New rule IDs in `guilda:architect`: ARC7 to ARC10. ARC7: concrete scenarios. ARC8: one owner task for each
  decision. ARC9: a mutant for each new test. ARC10: a glossary for each new term.
- Two process levels, `light` and `full`, set in `.guilda/config.json` (`process` and `explain`). `guilda:init`
  asks for the level. A project with no setting runs `full`.
- `guilda:report`: a field report skill. It scrubs private data and files an issue the user approves.
- `guilda:lab` and the lab roles: `lab-researcher`, `lab-experimenter` and `lab-reader`, with a lab report
  template (R26).
- `scripts/doctor.mjs`: an activation check of the installed plugins and of the project layer.
- The extension plugin `guilda-skills`, with `superpowers` and `skill-creator` as dependencies. It has eight skills:
  - `data`: turn raw data and lab results into a verdict.
  - `ai-engineering`: design, write and review a prompt, an LLM call or an agent.
  - `ai-evals`: write, run and grade the eval suite of an AI artifact.
  - `lab-experiment`: run an experiment or a spike and give a verdict.
  - `devops`: CI/CD, infrastructure code, deploy and rollback plans.
  - `ai-data`: estimate and report the tokens and the cost of an AI feature.
  - `agent-creator`: create, change and review a subagent definition.
  - `security-zones`: decide which spec blocks are security zones.
- The plugin `ios-on-linux`: control a real iPhone from a Linux PC.
- Four new agents: `architect-executor`, `ai-lead`, `coherence-validator` and `devops-advisor`.
- Role groups, and the R30 hook: a `Skill` call is checked against the role group of the agent (R30).
- An AI artifact gate in the Reviewer and in QA. A prompt, a skill or an agent file is checked with a tool.
  It must pass a suite of runs before approval.
- `scripts/bump-version.mjs`: one version for the three plugins, with `--check` and `--audit`.
- `THIRD-PARTY-NOTICES.md`: the MIT notice for the pieces adapted from `superpowers`.
- The decision register (D1 to D50, E1, E2), the 0.1.1 and 0.2.0 specs, and a backlog for 0.3.0 to 0.5.0.
- `ROADMAP.md`, with one GitHub milestone for each release.
- `skill-creator` is a plugin dependency of the extension plugin. The core plugin has no dependency (D40).

### Changed

- R4: one MD for each feature. The plan is a `## Plan: Part N` section of it, or one plan file next to it.
- R11: rejections are counted for each review unit. A small or a large rejection; 3 rejections escalate.
- R13 and ARC1: decisions go through the question tool, one decision at a time.
- R24: one review cycle for each review unit, by process level.
- EXE2: the new test fails against the old code first.
- The task brief format: `Base commit:` is a required field.
- The version notice sends the user to `guilda:update`.
- ARC4 is a law. The main session may dispatch `guilda:*`, `Explore` and `Plan`. It may also dispatch the types
  that the user lists in the new config key `dispatch.agentTypes`. Each other type is refused.
- R20 is a law. In a project with `.guilda`, a hook refuses `rm` with a force or recursive flag. The hook reads
  the Bash call of a subagent. `scripts/lab-env.mjs` makes a safe temporary folder for a lab.
- Task worktrees are durable. They live in `../<repo>.worktrees/`, and `task-start --worktree` makes one.
- A rule changes in place, so no project runs `guilda:init` again. `guilda:update` saves the new version and the
  0.2.0 config form (`schemaVersion` 2).
- The CHANGELOG uses the Keep a Changelog form. `scripts/changelog.mjs` reads the new headings and the old ones.
- `RELEASING.md`: while the major number is 0, a core rule that changes meaning raises the minor number. Each tag
  gets a GitHub release with notes.

### Fixed

- R4 also refuses a plan file that a Bash command creates.

### Not in this release

- R29 (production commands need the user's approval) moved to 0.3.0. The ID R29 stays reserved.

### Known gaps

- The R20 hook does not see an `rm` hidden in a variable or in a script file that `bash` runs.
  It does not see an `rm` in a remote command.
- The turn budgets of two skill eval suites are provisional until lab #58.

## [0.1.1] - 2026-11-10

### Fixed

- Fix: the QA report check keeps a scenario line with a colon, and an unindented continuation line, in the `Scenarios` section (D4, issue #6). No rule IDs changed.
- Fix: `lint-rules` accepts a blank line after a rule title and between `Rule:`, `Why:` and `Check:` (D11, issue #13). No rule IDs changed.
- Fix: the README says when a project-scope install loads (D2, issues #2 and #11).
- Fix: when `.guilda/config.json` is missing or invalid, the laws R4, R18, R19 and ARC6 run with safe defaults (D40).
  The session start tells the user. With no `.guilda/` folder, the laws do not run, as in 0.1.0. A refusal creates no folder. No rule IDs changed.
- Fix: `guilda:update` reads the old and the "Keep a Changelog" heading forms, for the update to 0.2.0.

## [0.1.0] - 2026-11-02

### Added

- Plugin skeleton and marketplace entry. No rule IDs changed.
- Core rules, roles, hooks, `guilda:architect`, `guilda:init` and `guilda:update`. New rule IDs: R1 to R25, and ARC1
  to ARC6 in `guilda:architect`. The brief check of the Executor dispatch cites ARC6, not R3.

[unreleased]: https://github.com/JohnGabie/guilda/compare/guilda--v0.5.2...HEAD
[0.5.2]: https://github.com/JohnGabie/guilda/compare/guilda--v0.5.1...guilda--v0.5.2
[0.5.1]: https://github.com/JohnGabie/guilda/compare/guilda--v0.5.0...guilda--v0.5.1
[0.5.0]: https://github.com/JohnGabie/guilda/compare/guilda--v0.4.1...guilda--v0.5.0
[0.4.1]: https://github.com/JohnGabie/guilda/compare/guilda--v0.4.0...guilda--v0.4.1
[0.4.0]: https://github.com/JohnGabie/guilda/compare/guilda--v0.3.1...guilda--v0.4.0
[0.3.1]: https://github.com/JohnGabie/guilda/compare/guilda--v0.3.0...guilda--v0.3.1
[0.3.0]: https://github.com/JohnGabie/guilda/compare/guilda--v0.2.0...guilda--v0.3.0
[0.2.0]: https://github.com/JohnGabie/guilda/compare/guilda--v0.1.1...guilda--v0.2.0
[0.1.1]: https://github.com/JohnGabie/guilda/releases/tag/guilda--v0.1.1
[0.1.0]: https://github.com/JohnGabie/guilda/releases/tag/guilda--v0.1.0
