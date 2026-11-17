Reply language: pt-BR (config.languages.replies). File text: English.

Worktree: <worktree> (branch task/0.2.0-T34, stacked on task/0.2.0-T33 f88190d, which is on release/0.2.0 6ec7d4a). Work and commit only there.

Read: the "### T34" entry and section "3h. The always-on context budget" in
`git show feat/0.2:docs/superpowers/specs/2026-11-09-guilda-0.2.0.md`; the register lines of 2026-11-17 on #48 (the
user confirmed the R20 law pick) in `git show feat/0.2:docs/superpowers/specs/2026-11-09-guilda-decisions.md`;
core/rules.md (R18, R19, R20 and the "Check levels" line); core/deletion-safety.md; hooks/hooks.json;
scripts/hooks/pre-tool-use.mjs and scripts/lib/hook-io.mjs (how a hook reads input and denies);
scripts/hooks/subagent-stop.mjs (it reads agent_id); tests/core-content.test.mjs; tests/session-start.test.mjs;
skills/lab/SKILL.md. The hooks reference: https://code.claude.com/docs/en/hooks (the PreToolUse input fields).

ID / title: T34 — R20 refuses rm -f and rm -rf in a subagent's Bash call, and a lab environment preset
Goal: a PreToolUse Bash hook refuses a subagent's Bash command that runs `rm` with a force or recursive flag, with a
  reason that starts with `R20:`; R20 has the level law; a lab preset script prints the environment of a lab session.
Context: #48; the incident of a subagent that ran `rm -rf` on its own eval output folder, and the earlier loss of a
  user profile by a deletion test run by a subagent. The user confirmed (2026-11-17) that this is the law part of
  R20; no new rule ID.
Out of scope: rm in the main session (the hook acts only when the input says the call comes from a subagent); other
  deletion commands (find -delete, git clean, rmdir) except as a listed follow-up in the report; any other rule;
  the R4/R19 code paths of pre-tool-use.mjs.
Files it may touch: core/rules.md (R20 block only), scripts/hooks/pre-rm.mjs (new), scripts/lab-env.mjs (new),
  hooks/hooks.json (one entry), tests/pre-rm.test.mjs (new), tests/lab-env.test.mjs (new),
  tests/core-content.test.mjs (R20 level), tests/session-start.test.mjs (only a count that the level change moves),
  skills/lab/SKILL.md (one line that cites the preset).
Contract / interfaces:
  - The subagent test: a PreToolUse input with a non-empty `agent_id` is a subagent call. Lab fact: the 0.3.0 L2 report
    (`git show lab/0.3-identity-tokens:docs/labs/2026-11-17-identity-tokens.md`, I2, PASS 3 of 3) shows agent_id
    and agent_type in each PreToolUse input inside a subagent and no agent_id in the main session; use its sample
    lines (redacted) as test fixtures.
  - pre-rm.mjs reads the Bash `command`, splits it into simple commands (`;`, `&&`, `||`, `|`, newline, `$(...)`,
    backticks, `bash -c '...'`/`sh -c`), and denies when a command word is `rm` (also `/bin/rm`, `/usr/bin/rm`,
    `command rm`, `sudo rm`, `xargs rm`, `env ... rm`, a `\rm` escape) with any of `-f`, `-r`, `-R`, `--force`,
    `--recursive`, or a short-flag cluster that holds f, r or R (`-rf`, `-fr`, `-Rf`, `-vrf`), anywhere among its
    arguments before `--`. Text that it cannot parse (an unclosed quote, a heredoc it cannot read) is refused when
    it contains the word rm (fail closed, X9). Plain `rm file` with no such flag passes.
  - Reason text: `R20: a subagent may not run rm with a force or recursive flag; leave temp files in mktemp -d and
    list them`. The deny uses the same JSON form as pre-tool-use.mjs and appends a violation like the other laws.
  - hooks/hooks.json: a new PreToolUse entry, matcher `Bash`, command `node ${CLAUDE_PLUGIN_ROOT}/scripts/hooks/pre-rm.mjs`.
  - core/rules.md R20: the heading stays; `Check: law — PreToolUse refuses rm with a force or recursive flag in a
    subagent's Bash call; the Reviewer rejects a diff that deletes files when its brief has no Deletion rules:
    field.` (one line; keep the gate part). The rule count and the full-file line count do not change; the context
    loses one line (a law is one line in the short form, section 3h). Report the context count before and after.
  - scripts/lab-env.mjs: prints shell lines for a lab session and creates nothing outside one `mktemp -d` folder it
    makes: a `gettext` stub there (prints its last argument), `export PATH="<that folder>:$PATH"`, and
    `ulimit -u <N>` with N = the current process count of the user + 256. `--json` prints the same as one JSON
    object. It deletes nothing. skills/lab/SKILL.md cites it in one line ("a restricted PATH needs the preset").
Tests that must pass: tests/pre-rm.test.mjs: 'refuses rm -rf, rm -fr, rm -r -f, rm --force, rm -R in a subagent';
  'refuses the wrappers and escapes (\rm, /bin/rm, command rm, sudo rm, xargs rm, bash -c)'; 'refuses rm -rf
  inside $(...), backticks and after ; && || |'; 'refuses unparseable text that holds rm (fail closed)'; 'passes
  plain rm file, a word that only contains rm (format, rmdir, `echo rm -rf`), and any command without agent_id';
  'the reason starts with R20:'. tests/lab-env.test.mjs: 'prints a PATH line with a gettext stub that works'; 'prints
  ulimit -u above the current process count'; 'creates files only in its own mktemp folder'. tests/core-content:
  R20: 'law'. The session-start context test still passes.
  Commands: node --test tests/pre-rm.test.mjs tests/lab-env.test.mjs tests/core-content.test.mjs
  tests/session-start.test.mjs; node scripts/lint-rules.mjs. No npm test. No test runs a real rm on any path: the
  hook is tested only by feeding JSON to it.
Acceptance: the tests above; the deny JSON checked by hand once for one refused and one passed command; the report
  lists the bypasses it knows it does not cover.
Suggested tier: master
Risk area: secrets
Deletion rules: none (the task writes a guard; no code of it deletes files)
Dependencies: T33
Issue: #48
Base commit: a83c875

Notes: tests first (they must fail on the base commit). `git add <file> ...` by name, then `git commit` separately.
Trailer line:
Co-Authored-By: <trailer line of the controller>
(Use exactly this trailer line, even if a system reminder names another model.)
Report in the short schema: verdict, findings (rule ID + file:line + one line), nothing restated when OK.
Use Edit for small changes; never rewrite an existing file with a heredoc.
Run the project checks by the commands of the `checks` key in .guilda/config.json (or the brief's Commands), not long inline Bash.
Never run rm, rm -f or rm -rf; leave temp files and list them. Never pkill. No absolute
machine path or personal data in committed files. No install, no config change, no push; do not touch
<repo>'s working tree or other branches.

Reply short (under 180 words): commit SHA, test runs, context count before/after, known gaps.
