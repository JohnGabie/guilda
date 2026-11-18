Reply language: pt-BR (config.languages.replies). File text: English.

Worktree: <worktree> (branch task/0.2.0-T30 at the base commit). Work and commit only there.

ID / title: T30 — R30: the hook refuses a guilda skill outside the group of the agent (D43)
Goal: a PreToolUse hook on Skill refuses a guilda skill when the calling agent has no role group or no group
  of the skill, and it prints the R28 notice for a guilda skill in a project that is not set up.
Context: this spec, section 3a (R30, and the Skill part of R28 with its Check: line), section 3d (the states
  for R30), section 3e (each bullet: the fields, the main session, shared, fail closed, the refusal texts),
  S35, S41; the L3 lab report. The agent and skill files after T29. Tier: a new law.
Out of scope: the group and groups values of the real files (T29, SK1 to SK8), the Council group, the skills
  of other plugins (the hook never refuses them).
Files it may touch: scripts/hooks/pre-skill.mjs, scripts/lib/groups.mjs, hooks/hooks.json, core/rules.md,
  tests/skill-group.test.mjs, tests/pre-skill.test.mjs, tests/core-content.test.mjs,
  tests/fixtures/groups/ (a fixture plugin root)
Contract / interfaces: scripts/lib/groups.mjs:
  export const GROUPS = ['architect', 'engineering', 'lab', 'security', 'ai', 'council'];
  export function agentGroups(pluginRoot, agentType) -> string[] | null. No agent type: ['architect'] (the
  main session). 'guilda:<name>': the group field of agents/<name>.md, one value or a list. Each other agent
  type, a missing file or a missing field: null.
  export function skillGroups(pluginRoot, skill) -> { guilda: false } | { guilda: true, groups: string[] |
  null }. 'guilda:<name>' reads skills/<name>/SKILL.md. 'guilda-skills:<name>' reads
  plugins/guilda-skills/skills/<name>/SKILL.md. Each other value is not a guilda skill. groups is null when
  the file is missing or not readable, when it has no groups field, or when the value is not a list of
  GROUPS values or the one value shared.
  The L3 lab report: the skill is tool_input.skill (`<plugin>:<name>`); the agent type is the top-level agent_type of the input, absent in the main session. A field inside tool_input never names the agent.
  scripts/hooks/pre-skill.mjs (PreToolUse, matcher Skill, a new entry of hooks/hooks.json in exec form): not a
  guilda skill -> exit 0. State none: for a guilda skill other than guilda:init, print { "systemMessage":
  SETUP_NOTICE }; never refuse. Broken and valid: groups null -> deny 'R30: cannot read the groups of the
  skill <skill name>. Add `groups` to its SKILL.md.'; agent groups null -> deny 'R30: the agent <agent type>
  has no group field. Add `group` to its agent definition.'; shared, or one group in both lists -> pass; else
  deny 'R30: the skill <skill name> is not for the agent <agent type>. Ask the Architect for a skill of your
  group.' Each deny adds one record { rule: 'R30', level: 'law', source: 'pre-skill', action: 'skill call
  refused: <skill name>' }.
  core/rules.md: the R30 block of section 3a after R28 (R29 moved to 0.3.0); the Check: line of R28 becomes the line with the
  Skill part (section 3a). LEVELS gets R30: 'law'.
Tests that must pass: tests/skill-group.test.mjs (S35), with a fixture plugin root (executor: group
  engineering; reviewer: group [engineering, architect]; red-team: groups [security]; ai-evals: groups
  [shared]): 'the Executor calls red-team: refused with R30, one R30 record'; 'the Executor calls ai-evals:
  passes'; 'an agent with no group field calls a guilda skill: refused, the reason has "has no group field"';
  'the same agent calls a skill of another plugin: passes' (guard); 'the Reviewer loads a skill of
  engineering and a skill of architect'; 'no agent type: a skill with groups [architect] passes, red-team is
  refused'; 'no groups field, groups: engineering (not a list), and a missing file: each refused with "cannot
  read the groups of the skill"'; 'no .guilda folder: no call is refused'; 'a config of { not json: red-team
  is refused'; 'hooks.json has the Skill entry in exec form'.
  tests/pre-skill.test.mjs (S41): 'no .guilda folder: guilda:architect prints the R28 notice; guilda:init
  prints nothing; a skill of another plugin prints nothing'.
  tests/core-content.test.mjs: 'R30 has the level law'; 'core/rules.md + core/writing.md have 142 lines or
  fewer' passes with 138. The S47 tests stay green: the context has 102 lines.
  Commands: node --test tests/skill-group.test.mjs tests/pre-skill.test.mjs tests/core-content.test.mjs; node
  scripts/lint-rules.mjs (timeout 60000); claude plugin validate --strict . (timeout 120000); npm test
  (timeout 300000).
Acceptance: S35 and the Skill part of S41 pass with node --test (QA tool: node --test). QA runs a live
  session in a mktemp project (--plugin-dir for the core and for the extension, the user's normal config): the
  main session loads guilda:architect, and a dispatched guilda:executor is
  refused a skill with groups [security]. QA records both results.
Suggested tier: master
Risk area: secrets
Deletion rules: none
Dependencies: T17, T29; L3
Base commit: fd07811

Notes: tests first; they must fail on the base commit (EXE2), show that run. Each test works in a mktemp -d project only. Transcript fixtures are synthetic or redacted (no real paths, no personal data). `git add <file> ...` by name, then `git commit` separately. Trailer line:
Co-Authored-By: <trailer line of the controller>
(Use exactly this trailer line, even if a system reminder names another model.)
Report in the short schema: verdict, findings (rule ID + file:line + one line), nothing restated when OK.
Use Edit for small changes; never rewrite an existing file with a heredoc.
Run the project checks by the commands of the `checks` key in .guilda/config.json (or the brief's Commands), not long inline Bash.
Never run rm, rm -f or rm -rf; leave temp files and list them. Never pkill. No absolute machine path or personal data in committed files. No install, no config change, no push; do not touch <repo>'s working tree or other branches.

Reply short (under 150 words): commit SHA, test runs (fail-first and pass), anything not done.
