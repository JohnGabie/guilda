import test from 'node:test';
import assert from 'node:assert/strict';
import { queueScriptCall } from '../scripts/lib/queue-guard.mjs';
import { tempProject, runHook, MINIMAL_CONFIG } from './helpers.mjs';

// FM10, round 2, task C: R36 reads `E=<prefix>/name` by its base name only when the prefix is literal. R32 does not
// read a script body, or a case pattern, as a queue write or a queue call. Real writes and real calls stay refused.
const SCRIPT = 'scripts/hooks/pre-tool-use.mjs';
const R32_AGENT = 'R32: only the writer role calls the queue script; that is the Architect in the main session, never an agent';
const R32_FILE = 'R32: change the queue only through the queue script (node scripts/queue.mjs), never by hand';
const R36_REASON = 'R36: only the launcher starts the supervisor, and only the Architect side runs it';

const dir = tempProject({ config: MINIMAL_CONFIG });
const agent = (command) =>
  runHook(SCRIPT, { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, cwd: dir, agent_id: 'a-1', agent_type: 'general-purpose' }, dir);
const allowed = (r, note) => {
  assert.equal(r.code, 0, note);
  assert.equal(r.stdout, '', note);
};
const denied = (r) => {
  assert.equal(r.code, 0);
  return JSON.parse(r.stdout).hookSpecificOutput.permissionDecisionReason;
};

test('R36: a folder from a substitution or a read does not give a literal base name', () => {
  for (const command of [
    'R=$(cat cfg); E=$R/foo; $E . start',
    'read R < cfg; E=$R/x; $E . start',
    'E=$(cat cfg)/foo; $E . start',
    'E=`cat cfg`/foo; $E . start',
    'E=$HOME/foo; $E . start',
  ]) assert.equal(denied(agent(command)), R36_REASON, command);
});

test('R36: a literal folder, or a folder from a literal variable, still gives the base name of another program', () => {
  allowed(agent(`E=/opt/x/claudia-engine; $E --sv goal-list '{"session":"s"}'`));
  allowed(agent(`R=~/.cache/p/run; E=$R/target/release/other-engine; $E --sv goal-list '{"session":"s"}'`));
  allowed(agent(`R=/opt/x; E=\${R}/other-engine; $E --sv goal-list '{"session":"s"}'`));
  assert.equal(denied(agent('R=/opt/x; E=$R/supervisor-launch.mjs; $E . start')), R36_REASON);
});

test('R32: `=> {` in a quoted heredoc body to cat is not a write to a queue file', () => {
  const body = "const walk = (d) => { for (const e of d) { go(e); } };\nconst run = async () => {\n  walk(1);\n};";
  allowed(agent(`cat > out.mjs <<'EOF'\n${body}\nEOF\nnode out.mjs ~/a /tmp/b`));
  allowed(agent(`cat >> out.test.mjs <<'EOF'\n${body}\nEOF\nnode --test out.test.mjs 2>&1 | head`));
  // A real hand write to the queue folder stays refused, also beside such a body.
  assert.equal(denied(agent(`cat > out.mjs <<'EOF'\n${body}\nEOF\necho x > .guilda/queue/state.json`)), R32_FILE);
  assert.equal(denied(agent(`echo x > .guilda/queue/{state.json,lock}`)), R32_FILE);
  assert.equal(denied(agent(`bash <<'EOF'\n{ echo x > .guilda/queue/state.json; }\nEOF`)), R32_FILE);
  assert.equal(denied(agent(`cat > out.mjs <<EOF\n$(echo x > .guilda/queue/state.json)\nEOF`)), R32_FILE);
});

test('R32: a case pattern with a variable and a glob is not a queue call', () => {
  const shell = '  case "$a" in "$root"|"$root"/*|*="$root"/*) found=1 ;; esac';
  allowed(agent(`python3 - <<'EOF'\ns = '''\n${shell}\n'''\nopen('f.sh', 'w').write(s)\nEOF`));
  allowed(agent('bash -c \'sleep 3\' x "--user-data-dir=$R/chrome" &'));
  // A real call stays refused, also in a case body and in a pattern that runs a substitution.
  assert.equal(denied(agent('case "$a" in x) node scripts/queue.mjs . sync --session s1 ;; esac')), R32_AGENT);
  assert.equal(denied(agent('case "$a" in x) echo hi ;; esac; node scripts/queue.mjs . sync --session s1')), R32_AGENT);
  assert.equal(denied(agent('case "$a" in $(node scripts/queue.mjs . sync --session s1)) x ;; esac')), R32_AGENT);
  // A pipe into a program from a variable and a glob is still read as a possible queue call.
  assert.ok(queueScriptCall('echo hi | "$root"/*'));
  assert.equal(queueScriptCall('case "$a" in "$root"/*) x ;; esac'), null);
  assert.equal(denied(agent('bash $V/x $V/queue.mjs . sync --session s1')), R32_AGENT);
});
