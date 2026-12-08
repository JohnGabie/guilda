import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { tempProject, runHook, MINIMAL_CONFIG } from './helpers.mjs';

// FM10, round 5: three findings of the fourth review are refused again by a fail-closed rule. A builtin that reads an
// array subscript can run a substitution, so it is no data builtin (R34). A name of IFS that hides behind a quote or a
// backslash, and a command that sets a variable by name, turn the literal pass off (R36). A text with a comment, a here
// string, a substitution in a quoted text or a heredoc word that is not simple blanks no `case` pattern (R32).
const SCRIPT = 'scripts/hooks/pre-tool-use.mjs';
const KEY_TEXT = 'R34: the key folder of guilda is not readable by tools';
const R32_AGENT = 'R32: only the writer role calls the queue script; that is the Architect in the main session, never an agent';
const R36_REASON = 'R36: only the launcher starts the supervisor, and only the Architect side runs it';

function world() {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fm10r5-')));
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
  return { keys, agent };
}

test('R34: a builtin that reads an array subscript can run a substitution, so the key refusal stays', () => {
  const w = world();
  const script = (run) => `cat > r.sh <<'X'\nls ${w.keys}\nX\n${run}`;
  for (const run of [
    "declare -i n='a[$(sh r.sh)]'",
    "v='a[$(sh r.sh)]'; declare -i n=v",
    "typeset -i n='a[$(sh r.sh)]'",
    "f(){ local -i n='a[$(sh r.sh)]'; }; f",
    "a=(1); read 'a[$(sh r.sh)]' <<< x",
    "a=(1); unset 'a[$(sh r.sh)]'",
  ]) assert.equal(w.agent(script(run)), KEY_TEXT, run);
});

test('R36: a hidden IFS name or a variable set by name turns the literal pass off', () => {
  const w = world();
  for (const set of [
    "declare IF''S=_",
    'export IF\\S=_',
    "IF''S=_",
    "printf -v IF''S _",
    "read -r IF''S <<< _",
    "declare -n v=IF''S; v=_",
    'local IF""S=_ 2>/dev/null',
    "mapfile -d _ a <<< x",
  ]) assert.equal(w.agent(`${set}; R=node_scripts/supervisor-launch.mjs_; E=$R/x; $E . start`), R36_REASON, set);
});

test('R32: a comment, a here string, a substitution in a quoted text or a partly quoted heredoc word blanks no pattern', () => {
  const w = world();
  for (const cmd of [
    "true #'\necho '\ncase x in' && node scripts/queue.mjs list \\) #'",
    "cat <<\"EO\"F\nEO\nx'\nEOF\necho '\ncase x in' && node scripts/queue.mjs list \\) #'",
    "echo \"$(echo '\"')'\ncase x in\" && node scripts/queue.mjs list \\) #\"",
    "cat <<<'X'\necho '\ncase x in' && node scripts/queue.mjs list \\) #'\nX",
  ]) assert.equal(w.agent(cmd), R32_AGENT, cmd);
});
