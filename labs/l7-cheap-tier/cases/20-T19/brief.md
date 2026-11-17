Reply language: pt-BR (config.languages.replies). File text: English.

Worktree: <worktree> (branch task/0.2.0-W3 at the base commit). Work and commit only there.

ID / title: T19 — The brief format with Base commit, the optional fields and the brief file
Goal: the section '## Brief format' of skills/architect/SKILL.md has the 13 required fields, the four optional fields, the Brief
  file: line with the five scripts, and the lines that each dispatch needs.
Context: this spec, S22, section 3f (the five scripts, the file names of .guilda/work/); the register, D5,
  D9 (the last item), D10 (the reply language), D28 (Skills). scripts/lib/formats.mjs after T2 (BRIEF_FIELDS,
  OPTIONAL_BRIEF_FIELDS), skills/architect/scripts/ after T6. Tier: text with a written list.
Out of scope: the other sections of skills/architect/SKILL.md, scripts/lib/formats.mjs, the scripts.
Files it may touch: skills/architect/SKILL.md (only the section '## Brief format'), tests/architect-brief.test.mjs, tests/roles.test.mjs
  (only the field list of the template test)
Contract / interfaces: the template in the code fence keeps the line 'Base commit: <the SHA that the task
  starts from>' of T2 as its last required line. It gets the optional lines 'Skills:', 'Decisions:', 'Mutants:'
  and 'Conflict cases:' under a line that marks them optional. The text says: Base commit is required in each new
  brief, inline or in a file (U6); Mutants is required at full (ARC9); Skills names each domain skill that
  the Executor and the Reviewer load (D28). Brief file: 'bash <plugin root>/skills/architect/scripts/task-start
  <plan file> <task ID> [--part N]' prints the brief path and the base (T6 added `--part N`, which goes to
  task-brief for a task ID that is in two parts of the plan; the text names it); the dispatch prompt then has the line 'Brief
  file: <path>'; the path is inside the project. review-package saves the diff file for Security. Each
  dispatch states the reply language of config.languages.replies. Each brief asks for a timeout on each long
  command and a commit for each green item.
Tests that must pass: tests/architect-brief.test.mjs: 'the template filled with sample values passes
  validateBrief' (the join test of T2); 'the template has the 13 required names in the order of
  BRIEF_FIELDS'; 'each name of OPTIONAL_BRIEF_FIELDS is in the template'; 'the text names task-start,
  review-package and Brief file:'; 'the text names the reply language and the timeout'.
  tests/roles.test.mjs: the template test (13 names after T2) reads only the lines above the optional marker,
  so the four optional lines do not break it.
  Commands: node --test tests/architect-brief.test.mjs tests/roles.test.mjs; node scripts/ste-check.mjs
  skills/architect/SKILL.md; npm test (timeout 300000).
Acceptance: the Architect part of S22 passes with node --test (QA tool: node --test).
Suggested tier: journeyman
Risk area: none
Deletion rules: none
Dependencies: T2, T6, T13, T18; L2 (the user, 2026-11-17)
Base commit: 324febf

Notes: tests first; they must fail on the base commit (EXE2), show that run. Each test works in a mktemp -d project only. Transcript fixtures are synthetic or redacted (no real paths, no personal data). `git add <file> ...` by name, then `git commit` separately. Trailer line:
Co-Authored-By: <trailer line of the controller>
(Use exactly this trailer line, even if a system reminder names another model.)
Report in the short schema: verdict, findings (rule ID + file:line + one line), nothing restated when OK.
Use Edit for small changes; never rewrite an existing file with a heredoc.
Run the project checks by the commands of the `checks` key in .guilda/config.json (or the brief's Commands), not long inline Bash.
Never run rm, rm -f or rm -rf; leave temp files and list them. Never pkill. No absolute machine path or personal data in committed files. No install, no config change, no push; do not touch <repo>'s working tree or other branches.

Reply short (under 150 words): commit SHA, test runs (fail-first and pass), anything not done.
