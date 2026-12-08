import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { tempProject, runHook, MINIMAL_CONFIG } from './helpers.mjs';

// FM10, round 3: five bypasses that round 2 opened are closed again. Find tests run left to right, so a print action
// before the name test prints each file (R34, R39). An unknown wrapper can run a script that the command wrote (R34).
// `case` is a reserved word only at the start of a simple command (R32). A variable with a blank, a quote or a `#` in
// its value is no literal folder (R36). Each false-refusal fix of FM10 stays.
const SCRIPT = 'scripts/hooks/pre-tool-use.mjs';
const KEY_TEXT = 'R34: the key folder of guilda is not readable by tools';
const R32_AGENT = 'R32: only the writer role calls the queue script; that is the Architect in the main session, never an agent';
const R36_REASON = 'R36: only the launcher starts the supervisor, and only the Architect side runs it';

/** A temp home with a key file and an away folder, and a project folder. */
function world() {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fm10r3-')));
  const state = path.join(home, '.local', 'state');
  const keys = path.join(state, 'guilda', 'keys');
  fs.mkdirSync(keys, { recursive: true, mode: 0o700 });
  fs.writeFileSync(path.join(keys, '0123456789abcdef.key'), Buffer.alloc(32, 3), { mode: 0o600 });
  fs.mkdirSync(path.join(state, 'guilda', 's'), { recursive: true });
  const dir = tempProject({ config: MINIMAL_CONFIG });
  const env = { HOME: home, XDG_STATE_HOME: state };
  const agent = (command) => {
    const r = runHook(SCRIPT, { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, cwd: dir, agent_id: 'a-1', agent_type: 'general-purpose' }, dir, env);
    assert.equal(r.code, 0, r.stderr);
    return r.stdout === '' ? null : JSON.parse(r.stdout).hookSpecificOutput.permissionDecisionReason;
  };
  return { home, state, keys, dir, agent };
}

test('R34, R39: a print action before the name test is refused; after it, it passes', () => {
  const w = world();
  for (const base of [w.state, w.keys, w.home]) {
    for (const tail of [
      '-print -name zzz',
      '-print0 -iname zzz',
      '-ls -name zzz',
      "-printf '%p\\n' -name zzz",
      '-depth -print -name zzz',
      '-name x -prune -o -print -name zzz',
    ]) assert.notEqual(w.agent(`find ${base} ${tail}`), null, `must be refused: find ${base} ${tail}`);
  }
  for (const tail of ['-name zzz -print', '-name zzz -print0', '-iname zzz -ls', "-type f -name zzz -printf '%p\\n'", '-name x -prune -o -name zzz -print', '-depth -name zzz']) {
    assert.equal(w.agent(`find ${w.home} ${tail}`), null, `must pass: find ${w.home} ${tail}`);
  }
});

test('R34: an unknown wrapper that runs a script that the command wrote keeps the key refusal', () => {
  const w = world();
  const key = path.join(w.keys, '0123456789abcdef.key');
  const script = (run) => `cat > r.sh <<'EOF'\ncat ${key}\nEOF\n${run}`;
  for (const run of [
    'prlimit sh r.sh',
    'xvfb-run sh r.sh',
    'numactl sh r.sh',
    'setpriv sh r.sh',
    'uv run sh r.sh',
    'dbus-run-session sh r.sh',
    'systemd-inhibit sh r.sh',
    'direnv exec . sh r.sh',
    'torsocks sh r.sh',
    'valgrind sh r.sh',
    'faketime now sh r.sh',
  ]) assert.equal(w.agent(script(run)), KEY_TEXT, run);
  // A body that goes to a file and is not run stays data.
  assert.equal(w.agent(`cat > r.sh <<'EOF'\ncat ${key}\nEOF\nls`), null);
});

test('R32: `case` after a program, an assignment or `||` is a word, not a clause', () => {
  const w = world();
  for (const command of [
    ': case x in || node scripts/queue.mjs list \\)',
    'x=1 case x in && node scripts/queue.mjs list \\)',
    ': case x in && node scripts/queue.mjs list \\)',
  ]) assert.equal(w.agent(command), R32_AGENT, command);
  // A real clause at the start of a command, and after `;` or `then`, still hides its patterns.
  assert.equal(w.agent('case "$a" in x|y) echo hi ;; esac'), null);
  assert.equal(w.agent('if true; then case "$a" in x|y) echo hi ;; esac; fi'), null);
  assert.equal(w.agent('echo a; case "$a" in x|y) echo hi ;; esac'), null);
});

test('R36: a variable with a blank, a quote or a `#` in its value is no literal folder', () => {
  const w = world();
  for (const command of [
    'R="node scripts/supervisor-launch.mjs"; E=$R/x; $E . start',
    'R="node scripts/supervisor-launch.mjs . start #"; E=$R/x; $E',
    'R="node scripts/supervisor-launch.mjs "; E=$R/abs/proj; $E start',
  ]) assert.equal(w.agent(command), R36_REASON, command);
  assert.equal(w.agent(`E=/opt/x/claudia-engine; $E --sv goal-list '{"session":"s"}'`), null);
  assert.equal(w.agent(`R=/opt/x; E=$R/other-engine; $E --sv goal-list '{"session":"s"}'`), null);
});
