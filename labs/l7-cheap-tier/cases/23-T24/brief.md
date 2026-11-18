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
Base commit: f988fb8


Notes: tests first; they must fail on the base commit (EXE2), show that run. Each test works in a mktemp -d project only. The full suite runs once at the wave end, not here. `git add <file> ...` by name, then `git commit` separately. Trailer line:
Co-Authored-By: <trailer line of the controller>
Never run rm, rm -f or rm -rf; leave temp files and list them. Never pkill. No absolute machine path or personal data in committed files. No install, no config change, no push; do not touch <repo>'s working tree or other branches.

Reply short (under 150 words): commit SHA, test runs (fail-first and pass), anything not done.
