import test from 'node:test';
import assert from 'node:assert/strict';
import { tempProject, runHook, MINIMAL_CONFIG } from './helpers.mjs';

// FM10: R32 and R36 match the real guilda scripts, not a similar word. A program of another project passes. The
// forms that call the queue script, write the queue files or start the launcher stay refused.
const SCRIPT = 'scripts/hooks/pre-tool-use.mjs';
const R32_AGENT = 'R32: only the writer role calls the queue script; that is the Architect in the main session, never an agent';
const R32_FILE = 'R32: change the queue only through the queue script (node scripts/queue.mjs), never by hand';
const R36_REASON = 'R36: only the launcher starts the supervisor, and only the Architect side runs it';

const setup = () => {
  const dir = tempProject({ config: MINIMAL_CONFIG });
  const agent = (command) =>
    runHook(SCRIPT, { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, cwd: dir, agent_id: 'a-1', agent_type: 'general-purpose' }, dir);
  return { agent };
};
const allowed = (r) => {
  assert.equal(r.code, 0);
  assert.equal(r.stdout, '');
};
const denied = (r) => {
  assert.equal(r.code, 0);
  return JSON.parse(r.stdout).hookSpecificOutput.permissionDecisionReason;
};

test('FM10: a program from a variable with a JSON argument is not a queue call; the queue script stays refused', () => {
  const { agent } = setup();
  allowed(agent(`R=~/.cache/p/run; E=$R/target/release/other-engine; DATA=$R/data $E --sv goal-list '{"session":"cs-1"}' | cut -c1-80`));
  allowed(agent(`E=./other-engine; $E --sv goal-list '{"session":"cs-1","x":2}'`));
  for (const command of [
    'node scripts/queue.mjs . sync --session s1',
    'node "$PLUGIN/scripts/queue.mjs" . sync',
    '$NODE $D/queue.mjs . sync',
    `$NODE $D/queue.mjs . add '{"session":"cs-1"}'`,
  ]) assert.equal(denied(agent(command)), R32_AGENT, command);
  assert.equal(denied(agent('echo x > .guilda/queue/state.json')), R32_FILE);
});

test('FM10: a variable that is an argument of a test or another program is not a queue call', () => {
  const { agent } = setup();
  allowed(agent('end=$(( $(date +%s) + 90 )); until false; do [ $SECS -ge $end ] && { echo TIMEOUT; break; }; sleep 10; done'));
  allowed(agent('ls $A $B; cat $A $B'));
  // An open program word is also an open launcher, so R36 can give the text; the call is refused either way.
  for (const command of ['$S . sync --session s1', 'env $S . sync', 'sudo -u x $S $Q . sync', '"$N" /x/trace.mjs $c']) {
    assert.ok([R32_AGENT, R36_REASON].includes(denied(agent(command))), command);
  }
});

test('FM10: R36 reads a variable set to a folder from a variable and a literal program name as that name', () => {
  const { agent } = setup();
  allowed(agent(`R=~/.cache/p/run; E=$R/target/release/other-engine; $E --help | head -3`));
  for (const command of [
    'R=~/x; E=$R/scripts/supervisor-launch.mjs; $E . start',
    'R=~/x; E=$R/target/engine; $E $R/scripts/supervisor-launch.mjs . start',
    'R=~/x; E=$R/target/*; $E . start',
    'R=~/x; E=$R/target/$N; $E . start',
    'E=$(which x)/engine; $E . start',
  ]) assert.equal(denied(agent(command)), R36_REASON, command);
});

test('FM10: R36 reads the rest of an arithmetic expansion as text, not as a program from a variable', () => {
  const { agent } = setup();
  allowed(agent('end=$(( $(date +%s) + 90 )); echo $end'));
  for (const command of ['end=$(( 1 + 2 )); $L . start', 'end=$((1)); node $L . start']) {
    assert.ok([R32_AGENT, R36_REASON].includes(denied(agent(command))), command);
  }
});

test('FM10: R36 does not count a date format mark as a use of the variable; the variable launcher stays refused', () => {
  const { agent } = setup();
  allowed(agent('T="tmux -L p"; $T send-keys -t s Down; date +%T; $T capture-pane -p'));
  for (const command of [
    'T="tmux -L p"; $T send-keys -t s Down; read T; $T . start',
    'T="tmux -L p"; date +%T; T="node scripts/supervisor-launch.mjs"; $T . start',
  ]) assert.equal(denied(agent(command)), R36_REASON, command);
});
