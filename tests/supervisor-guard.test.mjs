import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { tempProject, REPO_ROOT } from './helpers.mjs';
import { supervisorRole, startsSupervisor, launcherCall, roleAction } from '../scripts/lib/supervisor-guard.mjs';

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

test('FM8: launcherCall reads a variable that the text sets to a literal value; other open forms stay null', () => {
  assert.deepEqual(launcherCall('T="tmux -L x"; $T send-keys -t live-sup Enter; $T capture-pane -p'), []);
  assert.deepEqual(launcherCall('T=tmux; ${T} send-keys -t s Enter'), []);
  assert.deepEqual(launcherCall('L="node scripts/supervisor-launch.mjs"; $L . start'), [{ sub: 'start' }]);
  for (const c of ['$L . start', 'T=$X; $T . start', 'T=tmux; read T; $T . start', 'T=tmux; for T in a; do $T . start; done', 'T=tmux; T=node; $T . start', 'export T=tmux; $T . start']) {
    assert.deepEqual(launcherCall(c), [{ sub: null }], c);
  }
});

test('FM8: launcherCall skips a literal launcher path of another plugin; the guilda one and an unknown one count', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fm8-'));
  for (const [name, plugin] of [['other', 'claudia'], ['mine', 'guilda']]) {
    fs.mkdirSync(path.join(root, name, '.claude-plugin'), { recursive: true });
    fs.mkdirSync(path.join(root, name, 'scripts'), { recursive: true });
    fs.writeFileSync(path.join(root, name, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: plugin }));
    fs.writeFileSync(path.join(root, name, 'scripts', 'supervisor-launch.mjs'), '');
  }
  assert.deepEqual(launcherCall(`node ${root}/other/scripts/supervisor-launch.mjs start --goals x`, root), []);
  assert.deepEqual(launcherCall('node other/scripts/supervisor-launch.mjs start', root), []);
  assert.deepEqual(launcherCall(`node ${root}/mine/scripts/supervisor-launch.mjs . start`, root), [{ sub: 'start' }]);
  assert.deepEqual(launcherCall('node missing/scripts/supervisor-launch.mjs . start', root), [{ sub: 'start' }]);
  assert.deepEqual(launcherCall('node scripts/supervisor-launch.mjs . start'), [{ sub: 'start' }]);
});

// The role allow list of command shapes (R40). Each rule has its own action word, so a test sees which rule refuses.
test('roleAction rule 1: one simple command, no substitution, no redirection except 2>&1', () => {
  const dir = repo('work/w1');
  for (const c of ['git status; git push', 'git status && ls', 'git status || ls', 'ls | cat', 'ls &', 'ls\nls', '(ls)', '{ ls; }',
    'echo $(ls)', 'echo `ls`', "echo $'\\x67it'", 'diff <(ls) x', 'cat > x', 'ls 2>/tmp/x', 'cat <<< x', 'cat <<E\nx\nE', 'ls >(cat)',
    'set -a; read GIT_EXTERNAL_DIFF', "flock /tmp/l $SHELL -c 'git push'; ls"]) {
    assert.equal(roleAction(c, dir), 'shell syntax', JSON.stringify(c));
  }
  assert.equal(roleAction('git status 2>&1', dir), null);
  assert.equal(roleAction('git commit -m "a; b | c > d"', dir), 'git commit');
  assert.equal(roleAction("echo 'a; b'", dir), null);
});

test('roleAction rule 2: no assignment word, and no shell word as the program', () => {
  const dir = repo('work/w1');
  for (const c of ['X=1 git status', 'GIT_DIR=/x git status', 'GUILDA_ROLE= git push', 'node a.mjs GIT_DIR=/x', 'A+=1']) {
    assert.equal(roleAction(c, dir), 'assignment', c);
  }
  for (const c of ['alias g=git', 'shopt -s expand_aliases', 'set -a', 'declare -x X', 'export X', 'read X', 'eval ls', 'source f', '. f']) {
    assert.equal(roleAction(c, dir), 'shell word', c);
  }
});

test('roleAction rule 5: the program word is literal', () => {
  const dir = repo('work/w1');
  for (const c of ['$G status', '"$G" status', 'g?t push', 'gi[t] push', '{git,x} status', '${G} push']) assert.equal(roleAction(c, dir), 'open program word', c);
  assert.equal(roleAction('ls $D', dir), null);
  assert.equal(roleAction('grep -rn x *.md', dir), null);
});

test('roleAction rule 3: only the programs of the list (and the task-brief form of bash)', () => {
  const dir = repo('work/w1');
  for (const c of ['python3 -c x', 'printf -v X git', 'mapfile X', 'flock /tmp/l sh -c x', 'nohup git status', 'timeout 9 git push',
    'env git status', 'sudo git push', 'xargs git', 'gh pr view 3', '/usr/bin/git status', './git status', 'bash -c ls', 'bash x.sh',
    'sh f', 'npx x', 'rm -rf x', 'cp a b', 'unset GUILDA_ROLE']) {
    assert.equal(roleAction(c, dir), 'program', c);
  }
  for (const c of ['node --test a.test.mjs', 'ls', 'cat a', 'pwd', 'echo hi', 'grep -n x a', 'head a', 'tail a', 'wc -l a', 'diff a b', 'mkdir -p a/b',
    'find . -name x', `bash ${path.join(REPO_ROOT, 'skills', 'architect', 'scripts', 'task-brief')} plan.md T1 --part 2`]) {
    assert.equal(roleAction(c, dir), null, c);
  }
});

test('P1 roleAction: --output on any git subcommand is refused', () => {
  const dir = repo('work/w1');
  for (const c of ['git log --output=.git/config', 'git diff --output /tmp/x', 'git show --output=x HEAD', 'git log -p --output=../.gitconfig']) {
    assert.match(roleAction(c, dir), /^git /, c);
  }
  assert.equal(roleAction('git log --oneline', dir), null);
});

test('P2 roleAction: git worktree add only into .guilda/worktrees/ or <repo>.worktrees/', () => {
  const dir = repo('main');
  const D = `'${dir}'`;
  const name = path.basename(dir);
  for (const c of [`git -C ${D} worktree add .guilda/worktrees/T1-1 -b task/T1-1 abc`, `git -C ${D} worktree add -b work/w1 '../${name}.worktrees/work-w1' main`]) {
    assert.equal(roleAction(c, dir, dir), null, c);
  }
  for (const c of [`git -C ${D} worktree add /tmp/x -b task/T1 abc`, `git -C ${D} worktree add .guilda/worktrees -b task/T1 abc`,
    `git -C ${D} worktree add ../other.worktrees/x -b task/T1 abc`, `git -C ${D} worktree add .guilda/x -b task/T1 abc`,
    `git -C ${D} worktree add $W -b task/T1 abc`, `git -C ${D} worktree add .guilda/worktrees/../../x -b task/T1 abc`, 'git -C "$P" worktree add .guilda/worktrees/T1']) {
    assert.equal(roleAction(c, dir, dir), 'git worktree', c);
  }
});

test('roleAction: git worktree move is refused; remove only inside the two worktree roots', () => {
  const dir = repo('main');
  const D = `'${dir}'`;
  const name = path.basename(dir);
  for (const c of [`git -C ${D} worktree move .guilda/worktrees/T1-1 .guilda/worktrees/T1-2`, `git -C ${D} worktree remove /tmp/x`,
    `git -C ${D} worktree remove --force ../other/x`, `git -C ${D} worktree remove $W`]) {
    assert.equal(roleAction(c, dir, dir), 'git worktree', c);
  }
  for (const c of [`git -C ${D} worktree remove .guilda/worktrees/T1-1`, `git -C ${D} worktree remove --force '../${name}.worktrees/work-w1'`, `git -C ${D} worktree list`]) {
    assert.equal(roleAction(c, dir, dir), null, c);
  }
});

test('roleAction: after node --test, only file words and the listed test flags', () => {
  const dir = repo('work/w1');
  for (const c of ['node --test --test-name-pattern x a.test.mjs', 'node --test --test-name-pattern=x', 'node --test --test-skip-pattern x',
    'node --test --test-concurrency 1', 'node --test --test-timeout=600000 a.test.mjs', 'node --test --test-reporter spec', 'node --test --test-reporter=tap',
    'node --test --test-only a.test.mjs', 'node --test --test-force-exit']) {
    assert.equal(roleAction(c, dir), null, c);
  }
  for (const c of ['node --test --run build', 'node --test --run=build', 'node --test --test-reporter-destination /tmp/x', 'node --test --test-reporter-destination=x',
    'node --test --watch', 'node --test --experimental-test-coverage', 'node --test --env-file=.env']) {
    assert.equal(roleAction(c, dir), 'node', c);
  }
});

test('roleAction: a plugin root under a symlink passes for node and task-brief; a missing path stays refused', () => {
  const dir = repo('work/w1');
  const link = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'guilda-link-')), 'plugin');
  fs.symlinkSync(REPO_ROOT, link);
  assert.equal(roleAction(`node ${link}/scripts/tick.mjs . --json --session s1`, dir), null);
  assert.equal(roleAction(`bash ${link}/skills/architect/scripts/task-brief p.md T1`, dir), null);
  assert.equal(roleAction(`node ${link}/scripts/no-such-script.mjs`, dir), 'node');
  assert.equal(roleAction(`bash ${link}/skills/architect/scripts/no-such-file`, dir), 'program');
});

test('P3 roleAction: bash runs only the task-brief script of this plugin', () => {
  const dir = repo('work/w1');
  assert.equal(roleAction(`bash ${path.join(REPO_ROOT, 'skills', 'architect', 'scripts', 'task-brief')} p.md T1`, dir), null);
  for (const c of ['bash /p/skills/architect/scripts/task-brief p.md T1', 'bash skills/architect/scripts/task-brief p.md T1', 'bash $R/skills/architect/scripts/task-brief']) {
    assert.equal(roleAction(c, dir), 'program', c);
  }
});

test('P4 roleAction: node runs only --test or a script of this plugin, with no code flag', () => {
  const dir = repo('work/w1');
  const S = path.join(REPO_ROOT, 'scripts');
  for (const c of ['node --test tests/a.test.mjs tests/b.test.mjs', `node ${S}/tick.mjs . --json --session s1`, `node ${S}/queue.mjs . sync --session s1`]) {
    assert.equal(roleAction(c, dir), null, c);
  }
  for (const c of ['node a.mjs', 'node -e x', 'node -p 1', 'node --eval x', 'node --print 1', 'node --import ./x.mjs --test', 'node --test -r ./x.cjs',
    'node --require=./x.cjs --test', `node --loader ./x.mjs ${S}/tick.mjs`, 'node --experimental-loader=./x.mjs --test', 'node --input-type=module',
    `node ${S}/hooks/stop.mjs`, `node ${S}/lib/queue.mjs`, `node ${S}/../x.mjs`, 'node scripts/tick.mjs', 'node $S/tick.mjs', 'node']) {
    assert.equal(roleAction(c, dir), 'node', c);
  }
});

test('P4 roleAction: node runs only the eight named scripts of this plugin', () => {
  const dir = repo('work/w1');
  const S = path.join(REPO_ROOT, 'scripts');
  for (const name of ['queue', 'tick', 'watch', 'bus', 'trace', 'status', 'ste-check', 'check-turn-budget']) {
    assert.equal(roleAction(`node ${S}/${name}.mjs ${dir} x`, dir), null, name);
  }
  for (const c of [`node ${S}/supervisor-run.mjs ${dir} r-x`, `node ${S}/config-write.mjs ${dir}`, `node ${S}/supervisor-launch.mjs ${dir} status`,
    `node ${S}/eval-run.mjs ${dir}`, `node ${S}/bump-version.mjs`, `node ${S}/inbox-wait.mjs ${dir}`]) {
    assert.equal(roleAction(c, dir), 'node', c);
  }
});

test('roleAction rule 4: find runs no program and writes no file; claude runs only plugin eval with no run flag', () => {
  const dir = repo('work/w1');
  for (const c of ['find . -exec ls {} +', 'find . -execdir ls {} +', 'find . -ok ls', 'find . -okdir ls', 'find . -delete', 'find . -fprint /tmp/x', 'find . -fprintf /tmp/x %p', 'find . -fls /tmp/x']) {
    assert.equal(roleAction(c, dir), 'find', c);
  }
  assert.equal(roleAction('claude plugin eval x', dir), null);
  for (const c of ['claude -p x', 'claude plugin install x', 'claude plugin eval x --permission-mode bypassPermissions', 'claude plugin eval x --dangerously-skip-permissions',
    'claude plugin eval x --allowedTools Bash', 'claude plugin eval x --allowed-tools=Bash', 'claude plugin eval x --disallowedTools Read', 'claude plugin eval x --settings s.json',
    'claude plugin eval x --setting-sources user', 'claude plugin eval x --plugin-dir /p', 'claude plugin eval x --mcp-config m.json', 'claude plugin eval x --strict-mcp-config',
    'claude plugin eval x --add-dir /', 'claude plugin eval x --agent guilda:executor']) {
    assert.equal(roleAction(c, dir), 'claude', c);
  }
});

test('roleAction: git tag is an action except a list or a verify', () => {
  const dir = repo('work/w1');
  for (const c of ['git tag v1', 'git tag -a v1 -m x', 'git tag -d v1', 'git -C . tag v1', 'git tag -n']) {
    assert.equal(roleAction(c, dir), 'git tag', c);
  }
  assert.equal(roleAction('sh -c "git tag v1"', dir), 'program');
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
