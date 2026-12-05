import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tempProject } from './helpers.mjs';
import { supervisorRole, startsSupervisor, startsClaude, setsRole, launcherCall, roleAction } from '../scripts/lib/supervisor-guard.mjs';

test('supervisorRole is true only for GUILDA_ROLE=supervisor', () => {
  assert.equal(supervisorRole({ GUILDA_ROLE: 'supervisor' }), true);
  for (const env of [{}, { GUILDA_ROLE: '' }, { GUILDA_ROLE: 'Supervisor' }, { GUILDA_ROLE: 'supervisor ' }, { GUILDA_ROLE: 'architect' }]) {
    assert.equal(supervisorRole(env), false, JSON.stringify(env));
  }
});

test('startsSupervisor: claude with the agent guilda:supervisor, in each form', () => {
  for (const c of [
    'claude -p --agent guilda:supervisor',
    'claude --agent=guilda:supervisor',
    '/usr/local/bin/claude --agent "guilda:supervisor" -p hi',
    'claude --agent $A',
    'claude --agent "$A"',
    'claude --agent=$A',
    'claude --agent `cat f`',
    'sh -c "claude --agent guilda:supervisor"',
    "bash -lc 'claude -p --agent guilda:supervisor'",
    'eval claude --agent guilda:supervisor',
    'cd x && nohup claude -p --agent guilda:supervisor > log &',
    'X=1 claude --agent guilda:supervisor',
    'env -S "claude --agent guilda:supervisor"',
    'timeout 60 claude --agent',
    '$C --agent guilda:supervisor',
    'cl?ude --agent guilda:supervisor',
    '{claude,x} --agent guilda:supervisor',
    'claude --agent guilda:super*',
    'claude --agent "guilda:$R"',
  ]) {
    assert.equal(startsSupervisor(c), true, c);
  }
});

test('startsSupervisor: other commands pass', () => {
  for (const c of [
    'claude -p hi',
    'claude --agent guilda:executor',
    'grep "claude --agent guilda:supervisor" agents/supervisor.md',
    'echo guilda:supervisor',
    'git log --grep claude',
    'node scripts/queue.mjs . claim --session s1',
  ]) {
    assert.equal(startsSupervisor(c), false, c);
  }
});

test('launcherCall: the subcommand of each launcher call; a variable or a missing one is null', () => {
  assert.deepEqual(launcherCall('node /p/scripts/supervisor-launch.mjs . start --auto --session s1'), [{ sub: 'start' }]);
  assert.deepEqual(launcherCall('node scripts/supervisor-launch.mjs . stop'), [{ sub: 'stop' }]);
  assert.deepEqual(launcherCall('node scripts/supervisor-launch.mjs . status'), [{ sub: 'status' }]);
  assert.deepEqual(launcherCall('node scripts/supervisor-launch.mjs . $S'), [{ sub: null }]);
  assert.deepEqual(launcherCall('node scripts/supervisor-launch.mjs $D status'), [{ sub: null }]);
  assert.deepEqual(launcherCall('node scripts/supervisor-launch.mjs .'), [{ sub: null }]);
  assert.deepEqual(launcherCall('node scripts/supervisor-launch.mjs'), [{ sub: null }]);
  assert.deepEqual(launcherCall('sh -c "node scripts/supervisor-launch.mjs . start"'), [{ sub: 'start' }]);
  assert.deepEqual(launcherCall('node a/supervisor-launch.mjs . status; node a/supervisor-launch.mjs . stop'), [{ sub: 'status' }, { sub: 'stop' }]);
  assert.deepEqual(launcherCall('cat scripts/supervisor-launch.mjs'), []);
  assert.deepEqual(launcherCall('git add scripts/supervisor-launch.mjs'), []);
  assert.deepEqual(launcherCall('node scripts/tick.mjs . --json'), []);
});

/** A git project on `branch`, with one commit. */
function repo(branch) {
  const dir = fs.realpathSync(tempProject({ git: true }));
  spawnSync('git', ['commit', '--allow-empty', '-m', 'init'], { cwd: dir, stdio: 'ignore' });
  spawnSync('git', ['checkout', '-B', branch], { cwd: dir, stdio: 'ignore' });
  return dir;
}

test('F4: launcherCall reads an open script word or program word as a launcher call with sub null', () => {
  for (const c of ['node scripts/supervisor-l*.mjs . status', 'node $S . status', 'node a/$S . status', '$L . status', 'nohup node $S . status']) {
    assert.deepEqual(launcherCall(c), [{ sub: null }], c);
  }
  for (const c of ['node ${ROOT}/scripts/tick.mjs . --json', 'node --test tests/a.test.mjs', 'node --test tests/*.mjs']) {
    assert.deepEqual(launcherCall(c), [], c);
  }
});

test('F5: startsClaude and setsRole', () => {
  for (const c of ['claude', 'claude -p hi', 'nohup claude &', 'timeout 9 claude', 'xargs claude', '$C hi', 'cl?ude', 'env -S "claude -p x"']) {
    assert.equal(startsClaude(c), true, c);
  }
  for (const c of ['grep -rn claude docs', 'git commit -m claude', 'ls .claude', 'node a.mjs', 'claude plugin eval x']) assert.equal(startsClaude(c), false, c);
  for (const c of ['nohup claude plugin eval x', 'claude plugin install x']) assert.equal(startsClaude(c), true, c);
  for (const c of ['GUILDA_ROLE= x', 'GUILDA_ROLE=supervisor node a', 'export GUILDA_ROLE', 'unset GUILDA_ROLE', 'env -u GUILDA_ROLE x', 'env -uGUILDA_ROLE x', 'env --unset=GUILDA_ROLE x', 'env --unset GUILDA_ROLE x']) {
    assert.equal(setsRole(c), true, c);
  }
  for (const c of ['grep GUILDA_ROLE a.mjs', 'echo $GUILDA_ROLE']) assert.equal(setsRole(c), false, c);
});

test('roleAction: git tag is an action except a list or a verify', () => {
  const dir = repo('work/w1');
  for (const c of ['git tag v1', 'git tag -a v1 -m x', 'git tag -d v1', 'git -C . tag v1', 'sh -c "git tag v1"', 'git tag -n']) {
    assert.equal(roleAction(c, dir), 'git tag', c);
  }
  for (const c of ['git tag', 'git tag -l', "git tag -l 'v*'", 'git tag --list', 'git tag -v v1', 'git tag --verify v1', 'git status']) {
    assert.equal(roleAction(c, dir), null, c);
  }
});

test('roleAction: else the action of needsUserAction', () => {
  const work = repo('work/w1');
  const main = repo('main');
  assert.equal(roleAction('git push', work), 'git push');
  assert.equal(roleAction(`git -C '${work}' merge task/T1`, work), null);
  assert.equal(roleAction('git merge task/T1', work), 'git merge');
  assert.equal(roleAction('git merge task/T1', main), 'git merge');
  assert.equal(roleAction(`git -C '${work}' merge task/T1`, main), null);
  assert.equal(roleAction(`git -C '${main}' merge task/T1`, work), 'git merge');
  // A variable -C folder cannot be read: it counts as main (fail closed).
  assert.equal(roleAction('git -C "$W" merge task/T1', work), 'git merge');
});
