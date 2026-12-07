import test from 'node:test';
import assert from 'node:assert/strict';
import { tempProject, runHook, MINIMAL_CONFIG } from './helpers.mjs';

// FM10 (0.5.3): R38 refuses a command that can run the usage tool for an account command. A command that only holds
// the word of the tool as data passes: a grep pattern, a find or ls name, a git text, an echo text, a heredoc body
// that goes to a file, a string in a script. Each pass case below is a shortened form of a real refusal of a
// read-only command. Each refuse case has the same shape with a real call, so the boundary is pinned on both sides.
// The word is built here, so this file has no literal call of the tool outside the strings of the cases.
const SCRIPT = 'scripts/hooks/pre-tool-use.mjs';
const R38_REASON = 'R38: read usage only (cswap budget or the cswap MCP tools); never switch or list accounts';
const T = 'csw' + 'ap';
const dir = tempProject({ config: MINIMAL_CONFIG });
const bash = (command) =>
  runHook(SCRIPT, { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, cwd: dir, agent_id: 'a-1', agent_type: 'general-purpose' }, dir);
const reasonOf = (r) => (r.stdout === '' ? '' : JSON.parse(r.stdout).hookSpecificOutput.permissionDecisionReason);
const assertPasses = (command) => assert.ok(!reasonOf(bash(command)).startsWith('R38'), command);
const assertRefused = (command) => assert.equal(reasonOf(bash(command)), R38_REASON, command);
const x = (text) => text.replaceAll('TOOL', T);

test('FM10: the tool word in a pattern or a name of grep, rg, find, ls, which and git passes R38', () => {
  for (const command of [
    x('grep -rn TOOL docs | head'),
    x('grep -n "TOOL list" README.md'),
    x("rg -n 'TOOL' src"),
    x('find . -name TOOL -not -path "./node_modules/*"'),
    x('ls ~/.local/bin/TOOL'),
    x('which TOOL'),
    x('git log --oneline --grep=TOOL'),
    x('git status --short && git grep -n TOOL -- docs'),
    x('git commit -m "docs: say that TOOL list is not allowed"'),
    x('cd docs && grep -c TOOL usage.md > count.txt'),
    x('TOOL budget --json'),
  ]) assertPasses(command);
});

test('FM10: a call of the tool next to those programs, or a program that can run its input, stays refused', () => {
  for (const command of [
    x('TOOL switch x'),
    x('TOOL list --json'),
    x('grep -rn x docs; TOOL switch 1'),
    x('git status && TOOL list'),
    x('git log | TOOL list'),
    x('which TOOL; $(which TOOL) list'),
    x('find . -name x -exec TOOL list ;'),
    x("git -c alias.x='!TOOL list' x"),
    x('git log --grep=TOOL | xargs TOOL switch'),
    x("grep -o TOOL f | sh -c 'TOOL list'"),
    x('a=TOOL; $a list'),
    x('bash -c "TOOL switch a"'),
    x('env TOOL list'),
    x('echo 1 | xargs TOOL switch'),
  ]) assertRefused(command);
});

test('FM10: an echo or printf text with the tool word passes R38, also to a file; its call shape stays refused', () => {
  for (const command of [
    x('echo "the TOOL tool reads the budget"'),
    x("printf '%s\\n' 'TOOL budget is the read command'"),
    x('echo "- [TOOL notes](x.md) read the budget only" >> MEMORY.md'),
    x("printf 'use TOOL budget\\n' > notes.txt"),
  ]) assertPasses(command);
  for (const command of [
    x("echo 'TOOL switch 1'"),
    x('echo "TOOL list" > run.sh'),
    x("printf 'TOOL ' > run.sh"),
    x('echo "run TOOL" >> run.sh'),
    x('echo TOOL list | sh'),
    x("echo TOOL | xargs -I{} {} list"),
    x('echo TOOL switch 1; TOOL budget | cat'),
    x('echo "$(TOOL list)"'),
  ]) assertRefused(command);
});

test('FM10: a quoted heredoc body that cat or git copies passes R38 with the tool word; a call in the body stays refused', () => {
  for (const command of [
    x("cat > notes.md <<'EOF'\n# TOOL\nread the budget with TOOL budget only\nEOF"),
    x("cd docs && cat >> notes.md <<'EOF'\n- TOOL budget\nEOF\ngrep -n TOOL notes.md | tail -3"),
    x("git commit -q -F - <<'EOF'\nfix(hooks): a pattern with TOOL is data\nEOF"),
    x("git commit -m \"$(cat <<'EOF'\nfix: the word TOOL in text\n\n* bullet one\nEOF\n)\""),
  ]) assertPasses(command);
  for (const command of [
    x("cat > run.sh <<'EOF'\nTOOL list\nEOF"),
    x("cat > run.sh <<'EOF'\nTOOL $A\nEOF\nbash run.sh"),
    x("cat > run.sh <<'EOF'\nT=TOOL; $T $A\nEOF\nbash run.sh"),
    x("cat > run.sh <<'EOF'\ntimeout 5 TOOL $A\nEOF\nbash run.sh"),
    x("cat <<'EOF' | bash\nTOOL list\nEOF"),
    x("bash <<'EOF'\nTOOL list\nEOF"),
    x("cat <<EOF\n$(TOOL list)\nEOF"),
    x("git commit -m \"$(cat <<'EOF'\nfix\nEOF\n)\" && TOOL list"),
    x("bash -c \"$(cat <<'EOF'\nTOOL budget\nEOF\n)\""),
  ]) assertRefused(command);
});

test('FM10: an interpreter body passes R38 unless it names the tool with an account word or runs it by argv', () => {
  for (const command of [
    x("python3 - <<'EOF'\np = 'memory.md'\ns = open(p).read()\ns = s.replace('a', '- TOOL budget: read only')\nopen(p, 'w').write(s)\nEOF"),
    x("python3 -I - <<'EOF'\nimport shutil\nprint(shutil.which('TOOL'))\nEOF"),
    // A script body of a shell script inside a python string: words like function and * are text for python.
    "python3 - <<'EOF'\ns = '''for d in /proc/[0-9]*; do\n  stop() { echo ${#found[@]}; }\ndone'''\nEOF",
    x('python3 -c \'print("TOOL is a word")\''),
    x("node - <<'EOF'\nconsole.log(['TOOL', 'budget'].join(' '));\nEOF"),
  ]) assertPasses(command);
  for (const command of [
    x("python3 - <<'EOF'\nimport subprocess\nsubprocess.run([\"TOOL\", \"switch\", \"a\"])\nEOF"),
    x("python3 - <<'EOF'\nimport os\nos.system('TOOL list')\nEOF"),
    x("python3 - <<'EOF'\nimport subprocess\nsubprocess.run(['TOOL', arg])\nEOF"),
    x("node - <<'EOF'\nrequire('child_process').execSync('TOOL use 2');\nEOF"),
    x("python3 - <<'EOF'\nimport os\nos.system('c*ap list')\nEOF"),
    x("python3 -c 'import os; os.system(\"TOOL list\")'"),
    x("perl -e 'system(\"TOOL remove 1\")'"),
    x("python3 - <<'EOF'\nimport subprocess\nsubprocess.run('TOOL ' + arg, shell=True)\nEOF"),
    x("python3 - <<'EOF'\nimport os\nos.execvp('TOOL', ['TOOL', 'list'])\nEOF"),
  ]) assertRefused(command);
});

test('FM10: a $-quote in a read-only program, a sed that prints and a jq filter pass R38; the forms that run text stay refused', () => {
  for (const command of [
    "grep -o $'\\e\\[[0-9;]*m' out.ansi | sort | uniq -c | head",
    "cd logs && grep -n $'\\e\\[2m' a.ansi b.ansi | cat -v | cut -c1-200",
    "grep -c 'FAILED' log.txt; sed 's/test \\([a-z_:]*\\)::tests.*/\\1/' log.txt | sort | uniq -c",
    "jq -r 'select(.type==\"user\") | [.type, (.message.content|map(.input))] | @tsv' run.jsonl | head",
  ]) assertPasses(command);
  for (const command of [
    x("echo $'\\x63' | sh"),
    "echo $'\\x63'",
    "$'\\x63swap' list",
    x("grep -o $'\\e' f | sh"),
    x("echo x | sed 's/x/TOOL list/e'"),
    "sed '1e c?wap list' f",
    "sed -i 's/a/b/' f; $'\\x63swap' list",
    "echo $'a'$'\\x63s'wap",
  ]) assertRefused(command);
});
