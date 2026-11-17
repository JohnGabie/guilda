Reply language: pt-BR (config.languages.replies). File text: English.

Worktree: <worktree> (branch task/0.2.0-T33 from release/0.2.0 6ec7d4a). Work and commit only there.

Read: the "### T33" entry in `git show feat/0.2:docs/superpowers/specs/2026-11-09-guilda-0.2.0.md`; the register line of
2026-11-17 (#47) in `git show feat/0.2:docs/superpowers/specs/2026-11-09-guilda-decisions.md`;
skills/architect/scripts/task-start; skills/architect/SKILL.md around "Brief file."; tests/architect-scripts.test.mjs.

ID / title: T33 — Durable worktrees next to the repository (the user, 2026-11-17)
Goal: a task worktree lives in `../<repo>.worktrees/<branch>` (next to the repository, not in a temporary folder),
  task-start can create or reuse it, and the Architect skill says how to rebuild every worktree from its branch
  after a restart.
Context: #47; a restart cleared the scratchpad and every worktree of a build had to be pruned and recreated by
  hand. Branches are durable; worktrees are rebuilt from them.
Out of scope: sdd-workspace, task-brief, review-package, task-done, any hook, any rule text in core/, any change to
  where briefs are written.
Files it may touch: skills/architect/scripts/task-start, skills/architect/SKILL.md (one short section),
  tests/architect-scripts.test.mjs
Contract / interfaces: `task-start PLAN_FILE TASK_ID [--part N] [--worktree BRANCH]`. With `--worktree BRANCH`:
  the folder is `<parent of the repository top level>/<basename of the top level>.worktrees/<BRANCH>` (a `/` in
  BRANCH makes subfolders). If the folder is already a worktree of this repository on BRANCH, it is reused. If it
  does not exist, `git worktree add` creates it (with `-b BRANCH` from HEAD when the branch does not exist, else on
  the existing branch). If the folder exists and is not a worktree of this repository on BRANCH, the script exits
  1 with a message and changes nothing. It prints a third line `worktree: <path>`; `base:` is the HEAD of that
  worktree. Without `--worktree` the output is as today. The script never deletes, moves or prunes anything.
  SKILL.md: a section "Worktrees" (8 lines or fewer): where they live, that a temporary folder is never used for a
  worktree, and the rebuild after a restart: `git worktree prune` is the user's or controller's choice, then
  `task-start ... --worktree <branch>` for each open task branch.
Tests that must pass: tests/architect-scripts.test.mjs: 'task-start --worktree creates ../<repo>.worktrees/<branch>
  and prints worktree:'; 'task-start --worktree reuses an existing worktree of the same branch'; 'task-start
  --worktree refuses a folder that is not a worktree of the branch and changes nothing'; 'task-start without
  --worktree prints the same two lines as before'. Each test works in a mktemp -d repository only.
  Commands: node --test tests/architect-scripts.test.mjs. No npm test.
Acceptance: the four tests pass; the existing task-start tests still pass; a run by hand in a mktemp repository shows
  the folder next to the repository.
Suggested tier: journeyman
Risk area: none
Deletion rules: none
Dependencies: none
Issue: #47
Base commit: 6ec7d4a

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

Reply short (under 150 words): commit SHA, test runs, anything not done.
