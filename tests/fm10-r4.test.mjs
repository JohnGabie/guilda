import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { tempProject, runHook, MINIMAL_CONFIG } from './helpers.mjs';

// FM10, round 4: three regressions of round 3 are closed again. A program that has an option that runs a program (tar,
// zip, wget, install, sort) is a runner when the command writes a text (R34). A simple value of a variable has only
// [A-Za-z0-9_./-], and a command that reads or sets IFS keeps the wide reading (R36, R32). `case` is a reserved word
// only outside quotes (R32). A heredoc body that goes to an interpreter keeps its clauses (fm10-r2-c pins it).
const SCRIPT = 'scripts/hooks/pre-tool-use.mjs';
const KEY_TEXT = 'R34: the key folder of guilda is not readable by tools';
const R32_AGENT = 'R32: only the writer role calls the queue script; that is the Architect in the main session, never an agent';
const R36_REASON = 'R36: only the launcher starts the supervisor, and only the Architect side runs it';

function world() {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fm10r4-')));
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

test('R34: tar, zip, wget, install and sort can run a written script, so the key refusal stays', () => {
  const w = world();
  const key = path.join(w.keys, 'x');
  const script = (run) => `cat > r.sh <<'EOF'\ncat ${key}\nEOF\n${run}`;
  for (const run of [
    "tar cf a.tar -I 'sh r.sh' r.sh",
    "tar cf /dev/null --checkpoint=1 --checkpoint-action=exec='sh r.sh' r.sh",
    "tar xf a.tar --to-command='sh -s'",
    'tar -cf a.tar r.sh --to-command=sh',
    "zip -T -TT 'sh r.sh' a.zip r.sh",
    'cp r.sh r2.sh && tar cf a.tar -I \'bash r2.sh\' r2.sh',
    "mkdir -p d && tar cf a.tar -I 'sh r.sh' r.sh",
    'wget --use-askpass=./r.sh http://localhost/',
    'install -s --strip-program=./r.sh r.sh r2',
    'sort --compress-program=./r.sh x',
  ]) assert.equal(w.agent(script(run)), KEY_TEXT, run);
  // A program with no such option, after a heredoc that goes to a file, stays data.
  assert.equal(w.agent(`cat > r.sh <<'EOF'\ncat ${key}\nEOF\ncp r.sh r2.sh && mkdir -p d`), null);
});

test('R36, R32: IFS and a value with `:` or `,` do not make a literal folder', () => {
  const w = world();
  for (const command of [
    'IFS=:; R=node:scripts/supervisor-launch.mjs:; E=$R/x; $E . start',
    'IFS=,; R=node,scripts/supervisor-launch.mjs,; E=$R/x; $E . start',
    'export IFS=:; R=node:scripts/supervisor-launch.mjs:; E=$R/x; $E . start',
    // `_` is a simple character, so only the IFS rule refuses this one.
    'IFS=_; R=node_scripts/supervisor-launch.mjs_; E=$R/x; $E . start',
    'declare IFS=:; R=node:scripts/supervisor-launch.mjs:; E=$R/x; $E . start',
  ]) assert.equal(w.agent(command), R36_REASON, command);
  // The queue form is refused by the variable-program law of R36 (the program is unknown), not by the R32 text.
  assert.equal(w.agent('IFS=:; R=node:scripts/queue.mjs:; E=$R/x; $E list'), R36_REASON);
  // Without IFS, a plain folder value still gives a literal program name.
  assert.equal(w.agent(`R=/opt/x; E=$R/other-engine; $E --sv goal-list '{"session":"s"}'`), null);
  assert.equal(w.agent(`E=/opt/x/claudia-engine; $E --sv goal-list '{"session":"s"}'`), null);
});

test('R32: `case` inside quotes is no clause', () => {
  const w = world();
  for (const command of [
    "git commit -m 'x\ncase x in' && node scripts/queue.mjs list \\)",
    "git log --grep 'x\ncase x in' && node scripts/queue.mjs list \\)",
    'git commit -m "x\ncase x in" && node scripts/queue.mjs list \\)',
    "git commit -m $'x\ncase x in' && node scripts/queue.mjs list \\)",
    "cat <<'EOF'\nx\ncase x in\nEOF\nnode scripts/queue.mjs list \\)",
  ]) assert.equal(w.agent(command), R32_AGENT, command);
  assert.equal(w.agent('case "$a" in x|y) echo hi ;; esac'), null);
  assert.equal(w.agent('echo a; case "$a" in x|y) echo hi ;; esac'), null);
  assert.equal(w.agent('echo a\ncase "$a" in x|y) echo hi ;; esac'), null);
});
