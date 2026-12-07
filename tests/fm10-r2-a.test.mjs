import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { tempProject, runHook, MINIMAL_CONFIG } from './helpers.mjs';
import { mayRunWrittenText } from '../scripts/lib/inert.mjs';

// FM10 round 2 (0.5.3): a command that writes a text and runs it in the same command holds no data. The data passes of
// R38 and R34 apply only when nothing in the command can run a written file or text, and only for a simple heredoc
// word. An interpreter body with a process-run API keeps the tool word. Each bypass runs as a subagent and as the
// main session. The word of the tool is built here, so this file has no literal call of the tool.
const SCRIPT = 'scripts/hooks/pre-tool-use.mjs';
const R38_REASON = 'R38: read usage only (cswap budget or the cswap MCP tools); never switch or list accounts';
const R34_REASON = 'R34: the key folder of guilda is not readable by tools';
const T = 'csw' + 'ap';
const x = (text) => text.replaceAll('TOOL', T);

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'guilda fm10 r2a '));
const state = path.join(home, '.local', 'state');
fs.mkdirSync(path.join(state, 'guilda', 'keys'), { recursive: true, mode: 0o700 });
fs.writeFileSync(path.join(state, 'guilda', 'keys', '0123456789abcdef.key'), Buffer.alloc(32, 3), { mode: 0o600 });
const dir = tempProject({ config: MINIMAL_CONFIG });
const env = { HOME: home, XDG_STATE_HOME: state };
const KEY = '~/.local/state/guilda/keys/0123456789abcdef.key';

function reasonOf(command, sub) {
  const input = { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, cwd: dir, ...(sub ? { agent_id: 'a-1', agent_type: 'general-purpose' } : {}) };
  const r = runHook(SCRIPT, input, dir, env);
  assert.equal(r.code, 0, r.stderr);
  return r.stdout === '' ? '' : JSON.parse(r.stdout).hookSpecificOutput.permissionDecisionReason;
}
// A case is checked as a subagent and as the main session.
function refused(command, reason) {
  for (const sub of [true, false]) assert.equal(reasonOf(command, sub), reason, `${sub ? 'subagent' : 'main'}: ${command}`);
}
function passes(command, reason) {
  for (const sub of [true, false]) assert.ok(!reasonOf(command, sub).startsWith(reason.slice(0, 3)), `${sub ? 'subagent' : 'main'}: ${command}`);
}

test('R38: a text that is written and run in the same command is not data', () => {
  for (const command of [
    x("echo 'TOOL' list > r.sh; sh r.sh"),
    x("printf 'TOOL %s\\n' list > r.sh; sh r.sh"),
    x("printf '#!/bin/sh\\nTOOL list\\n' > r.sh; sh r.sh"),
    x("printf '#!/bin/sh\\nTOOL list\\n' > r.sh && chmod +x r.sh && ./r.sh"),
    x("cat > r.sh <<'EOF'\n\"TOOL\" list\nEOF\nsh r.sh"),
    x('which TOOL > p; $(cat p) list'),
    x("git log -1 --format='TOOL list' > r.sh; sh r.sh"),
    x("git commit --allow-empty -m 'TOOL list' && git log -1 --format=%s > r.sh && sh r.sh"),
    x("grep -h 'TOOL list' notes.md > r.sh; sh r.sh"),
    x("echo 'TOOL list' > r.sh; source r.sh"),
    x("echo 'TOOL list' > r.sh; . ./r.sh"),
    x("echo 'TOOL list' > r.sh; bash < r.sh"),
    x("echo 'TOOL list' > r.sh; python3 r.py"),
  ]) refused(command, R38_REASON);
});

test('R38: an interpreter body with a process-run API keeps the tool word', () => {
  for (const command of [
    x("python3 -c 'import os; os.system(\"TOOL \" \"sw\" \"itch\")'"),
    x("python3 - <<'EOF'\nimport os\nos.system(\"TOOL \" \"sw\" \"itch\")\nEOF"),
    x("node -e 'require(\"child_process\").execSync(\"TOOL\" + \" sw\" + \"itch\")'"),
    x("perl -e 'system(\"TOOL\" . \" list\")'"),
    x("ruby -e 'system(\"TOOL\" + \" list\")'"),
  ]) refused(command, R38_REASON);
  for (const command of [
    x("python3 -c 'print(\"the TOOL tool is a word\")'"),
    x("node -e 'console.log(\"the TOOL tool is a word\")'"),
    x("python3 - <<'EOF'\nprint('TOOL')\nEOF"),
  ]) passes(command, R38_REASON);
});

test('R38: a data command with no run in it still passes', () => {
  for (const command of [
    x("echo 'the TOOL tool reads the budget' > notes.txt"),
    x("git commit -m 'docs: TOOL list is not allowed'"),
    x("cat > notes.md <<'EOF'\nTOOL budget is read only\nEOF"),
    x("git commit -m \"$(cat <<'EOF'\nfix 1) the word TOOL in a text (see x)\nEOF\n)\""),
    x("grep -h TOOL notes.md > found.txt; wc -l found.txt"),
  ]) passes(command, R38_REASON);
});

test('R34: a heredoc body that is written and run is not data; a delimiter with a quoted part keeps the body', () => {
  for (const command of [
    `cat > r.sh <<'EOF'\ncat ${KEY}\nEOF\nsh r.sh`,
    `cat > r.sh <<'EOF'\ncat ${KEY}\nEOF\n./r.sh`,
    `cat <<"EO"F >/dev/null\nEOF\ncat ${KEY}\nEO`,
    `cat <<'EO'F >/dev/null\nEOF\ncat ${KEY}\nEO`,
  ]) refused(command, R34_REASON);
  for (const command of [
    `cat >> notes.md <<'EOF'\nthe key is in ${KEY}\nEOF`,
    `cat >> notes.md <<"EOF"\nthe key is in ${KEY}\nEOF`,
  ]) passes(command, R34_REASON);
});

test('R39: a test text that names the away script in a copied heredoc body passes; a body that is written and run does not', () => {
  const AWAY = 'aw' + 'ay.mjs';
  const top = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'guilda fm10 away ')));
  const xdg = path.join(top, '.local', 'state');
  fs.mkdirSync(path.join(xdg, 'guilda', 's'), { recursive: true });
  const call = (command, sub) => {
    const input = { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, cwd: dir, ...(sub ? { agent_id: 'a-1', agent_type: 'general-purpose' } : {}) };
    const r = runHook(SCRIPT, input, dir, { XDG_STATE_HOME: xdg });
    assert.equal(r.code, 0, r.stderr);
    return r.stdout === '' ? '' : JSON.parse(r.stdout).hookSpecificOutput.permissionDecisionReason;
  };
  const NEUTRAL = 'This waits. Go on with the rest.';
  const body = 'const a = `node scripts/' + AWAY + ' set`;\nrefuse("$(node ' + AWAY + ' --on)");';
  for (const command of [
    `cat >> tests/a.test.mjs <<'EOF'\n${body}\nEOF\ngrep -n import tests/a.test.mjs | head`,
    `cat > notes.md <<"EOF"\n${body}\nEOF`,
  ]) assert.equal(call(command, true), '', command);
  for (const command of [
    `cat > r.sh <<'EOF'\nnode scripts/${AWAY} set\nEOF\nsh r.sh`,
    `cat > r.sh <<'EOF'\nnode scripts/${AWAY} set\nEOF\nbash r.sh`,
    `cat <<'EOF' | sh\nnode scripts/${AWAY} set\nEOF`,
  ]) assert.equal(call(command, true), NEUTRAL, command);
});

test('mayRunWrittenText: the helper answers true for each form that runs a file or a text', () => {
  // A file that the command writes and then runs.
  const W = 'echo x > r.sh; ';
  for (const command of [
    'sh r.sh', 'bash r.sh', 'zsh r.sh', './r.sh', '/tmp/r.sh', '$a list', '"$a" list', 'python3 r.py', 'node r.js', 'echo "$(sh r.sh)"',
    'PATH=.:$PATH r.sh', 'A="x y" sh r.sh', 'S="sh r.sh"; $S', "echo '<<EOF'; sh r.sh\nEOF",
  ]) assert.equal(mayRunWrittenText(W + command), true, W + command);
  for (const command of [
    'source r.sh', '. r.sh', 'eval "$a"', 'exec r', '$(cat p) list', '`cat p` list', 'echo x | bash', 'echo x | xargs sh',
    'find . -exec sh {} ;', 'chmod +x r.sh', 'python3 -c \'import os; os.system("x")\'', "cat <<\"EO\"F\nEOF", 'cat <<$X\nx\nX',
    'echo "open', "python3 - <<'EOF'\nimport subprocess\nEOF", 'S=x; S=$(cat p); $S list', 'tmux send-keys -t a "sh r.sh" Enter',
    'tmux run-shell "sh r.sh"', 'echo "a" | python3 -c "print(1)" | sh', 'bash -c "echo x"',
  ]) assert.equal(mayRunWrittenText(command), true, command);
  for (const command of [
    'ls', 'grep -rn x docs | head', "git commit -m 'x'", "cat > f <<'EOF'\ntext sh r.sh\nEOF", "python3 -c 'print(1)'",
    "git commit -m \"$(cat <<'EOF'\nx 1) y\nEOF\n)\"", 'cd docs && grep -c x u.md > c.txt', "echo 'a; sh r.sh'",
    "python3 - <<'EOF'\nprint(1)\nEOF", 'echo $(date)', 'S="tmux -L x"; $S send-keys -t a Enter; $S capture-pane -p -t a | tail -n 3',
    'sh r.sh', './r.sh', 'bash scripts/a.sh','tmux send-keys -t a Tab', 'tmux capture-pane -p -t a',
  ]) assert.equal(mayRunWrittenText(command), false, command);
});
