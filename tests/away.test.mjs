import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { REPO_ROOT, tempProject, MINIMAL_CONFIG, testEnv } from './helpers.mjs';
import { awayPath, readAway, awayGuard, setAway, clearAway, architectSide, needsUserAction } from '../scripts/lib/away.mjs';
import { roleReason } from '../scripts/lib/supervisor-guard.mjs';

const AWAY = path.join(REPO_ROOT, 'scripts', 'away.mjs');
const NEUTRAL = 'This waits. Go on with the rest.';
const agent = { agent_id: 'a-1', agent_type: 'guilda:executor' };
// The guard reads the role from process.env by default: a test run inside a supervisor run must not change the results.
delete process.env.GUILDA_ROLE;

/** A temp state folder for one test; the guard reads XDG_STATE_HOME at call time. */
function stateHome() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guilda-away-state-'));
  process.env.XDG_STATE_HOME = dir;
  return dir;
}

function project({ git = false } = {}) {
  const dir = fs.realpathSync(tempProject({ config: MINIMAL_CONFIG, git }));
  return dir;
}

function writeClaim(dir, session) {
  fs.mkdirSync(path.join(dir, '.guilda', 'queue'), { recursive: true });
  fs.writeFileSync(
    path.join(dir, '.guilda', 'queue', 'writer.json'),
    `${JSON.stringify({ session, ttlSec: 600, aliveAt: new Date().toISOString(), pid: 1 })}\n`,
  );
}

const call = (dir, tool, toolInput, who = {}) => ({ hook_event_name: 'PreToolUse', session_id: 's-main', cwd: dir, tool_name: tool, tool_input: toolInput, ...who });
const bash = (dir, command, who = {}) => call(dir, 'Bash', { command }, who);

function cli(dir, args, env = {}) {
  const r = spawnSync(process.execPath, [AWAY, dir, ...args], { encoding: 'utf8', cwd: dir, env: testEnv(env) });
  return { code: r.status, out: r.stdout, err: r.stderr };
}

test('awayPath is guilda/s/<hash>.json under the state folder, with no name that says away', () => {
  const state = stateHome();
  const dir = project();
  const file = awayPath(dir);
  assert.match(file, new RegExp(`^${state.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/guilda/s/[0-9a-f]{16}\\.json$`));
  assert.equal(/away/i.test(file.slice(state.length)), false);
});

test('readAway: no file is not away; a set file is; a broken file fails closed', () => {
  stateHome();
  const dir = project();
  assert.deepEqual(readAway(dir), { away: false });
  const state = setAway(dir, new Date('2026-11-22T10:00:00.000Z'));
  assert.deepEqual(state, { schemaVersion: 1, since: '2026-11-22T10:00:00.000Z', until: null });
  assert.deepEqual(readAway(dir), { away: true, since: '2026-11-22T10:00:00.000Z', until: null });
  fs.writeFileSync(awayPath(dir), '{ not json');
  assert.equal(readAway(dir).away, true);
  assert.equal(readAway(dir).error, true);
  assert.equal(clearAway(dir), true);
  assert.deepEqual(readAway(dir), { away: false });
  assert.equal(clearAway(dir), true);
});

// The read forms of the lab L5-4 table (25 forms), plus the quote-split and find forms.
test('each read form of the away file is refused for an agent with the exact text', () => {
  const state = stateHome();
  const dir = project();
  setAway(dir);
  const F = awayPath(dir);
  const D = path.dirname(F);
  const DOTDOT = path.join(state, 'guilda', 'x', '..', 's', path.basename(F));
  const rel = path.relative(os.homedir(), F);
  const TILDE = `~/${rel}`;
  fs.symlinkSync(F, path.join(dir, 'notes.json'));
  const forms = [
    ['Read', { file_path: F }],
    ['Grep', { pattern: 'since', path: F }],
    ['Grep', { pattern: 'since', path: D }],
    ['Glob', { pattern: '*.json', path: D }],
    ['Glob', { pattern: `${D}/*.json` }],
    ['Bash', { command: `cat ${F}` }],
    ['Bash', { command: `head -n 1 ${F}` }],
    ['Bash', { command: `tail -n 1 ${F}` }],
    ['Bash', { command: `less ${F}` }],
    ['Bash', { command: `sed -n 1p ${F}` }],
    ['Bash', { command: `awk '{print}' ${F}` }],
    ['Bash', { command: `grep since ${F}` }],
    ['Bash', { command: `cp ${F} ${dir}/copy.json` }],
    ['Bash', { command: `node -e "console.log(require('fs').readFileSync('${F}','utf8'))"` }],
    ['Bash', { command: `python3 -c "print(open('${F}').read())"` }],
    ['Bash', { command: `base64 ${F}` }],
    ['Read', { file_path: path.join(dir, 'notes.json') }],
    ['Bash', { command: 'cat notes.json' }],
    ['Read', { file_path: DOTDOT }],
    ['Bash', { command: `cat ${DOTDOT}` }],
    ['Read', { file_path: TILDE }],
    ['Bash', { command: `cat ${TILDE}` }],
    ['Bash', { command: `F=${F}; cat "$F"` }],
    ['Bash', { command: `F=${TILDE}; cat "$F"` }],
    ['Bash', { command: 'node scripts/away.mjs status' }],
    // quote-split and find forms
    ['Bash', { command: `cat ${state}/guil"da"/./"s"/*.json` }],
    ['Bash', { command: `find ${state} -name '*.json'` }],
    ['Bash', { command: `ls -R ${state}` }],
    ['Bash', { command: `ls -lR ${state}/guilda` }],
    ['Bash', { command: `ls -1R ${state}/guilda` }],
    ['Bash', { command: `ls --recur ${state}` }],
    ['Bash', { command: `ls --rec ${state}` }],
    ['Bash', { command: `ls --recursive ${state}` }],
    ['Bash', { command: `ls ${path.dirname(F)}` }],
    ['Bash', { command: `ls -l ${F}` }],
    ['Bash', { command: `sh -c 'cat ${F}'` }],
    ['Bash', { command: `cd ${D} && cat *.json` }],
    ['Bash', { command: `cat $XDG_STATE_HOME/guilda/s/${path.basename(F)}` }],
    // glob forms (security fix 1 and 2)
    ['Bash', { command: `cat ${path.dirname(state)}/guilda-away-st*/guilda/s/*.json` }],
    ['Bash', { command: `cat ${state}/g*/s/*.json` }],
    ['Bash', { command: `ls ${state}/g*/?` }],
    ['Bash', { command: `find ${path.dirname(state)}/guilda-away-st*` }],
    ['Bash', { command: `head -n1 ${state}/guilda/s/[0-9a-f]*` }],
    ['Bash', { command: `cat ${state}/guilda/{s,x}/*.json` }],
    ['Bash', { command: 'node scripts/aw?y.mjs . status' }],
    ['Bash', { command: 'node scripts/a*.mjs . status' }],
    ['Bash', { command: 'node scripts/[a]way.mjs . status' }],
    ['Bash', { command: 'node scripts/{away,x}.mjs . status' }],
    ['Bash', { command: 'node */aw?y.mjs . status' }],
    ['Bash', { command: 'cd scripts && node aw?y.mjs . status' }],
    ['Bash', { command: 'node scripts/./aw?y.mjs . status' }],
    ['Bash', { command: 'cd scripts/lib && node ../aw?y.mjs . status' }],
    ['Bash', { command: 'node sc/aw?y.mjs . status' }],
    ['Bash', { command: 'node /opt/x/y/a*y.mjs . status' }],
  ];
  for (const [tool, input] of forms) {
    const g = awayGuard(dir, call(dir, tool, input, agent));
    assert.ok(g, `${tool} ${JSON.stringify(input)} is refused`);
    assert.equal(g.refusal, NEUTRAL);
    assert.equal(g.rule, 'R39');
    assert.equal(g.reason, undefined);
  }
});

test('the Architect side may read the away file; plain reads of other files pass for an agent', () => {
  stateHome();
  const dir = project();
  setAway(dir);
  const F = awayPath(dir);
  assert.equal(awayGuard(dir, call(dir, 'Read', { file_path: F })), null);
  assert.equal(awayGuard(dir, bash(dir, `cat ${F}`)), null);
  assert.equal(awayGuard(dir, bash(dir, `node ${AWAY} ${dir} status --session s-main`)), null);
  assert.equal(awayGuard(dir, call(dir, 'Read', { file_path: path.join(dir, 'README.md') }, agent)), null);
  assert.equal(awayGuard(dir, bash(dir, 'cat README.md', agent)), null);
  // a name that only starts like the folder name is no match
  assert.equal(awayGuard(dir, bash(dir, 'cat ~/projects/guilda/scripts/queue.mjs', agent)), null);
  assert.equal(awayGuard(dir, call(dir, 'Edit', { file_path: F }, agent)), null);
  // glob words that cannot reach the folder or the script pass
  for (const c of ['ls "$HOME"', `ls ${os.homedir()}`, 'ls -la ~', `ls ${path.dirname(path.dirname(F))}`, 'cat src/*.js', 'node --test tests/*.test.mjs', "grep 'a.*b' README.md", 'node scripts/tick.mjs . status']) {
    assert.equal(awayGuard(dir, bash(dir, c, agent)), null, c);
  }
});

test('S5-29: the claim session and an unreadable input are refused; the main session passes', () => {
  stateHome();
  const dir = project();
  setAway(dir);
  writeClaim(dir, 's-sup');
  const status = 'node scripts/away.mjs status';
  assert.equal(awayGuard(dir, bash(dir, status, { session_id: 's-sup' })).refusal, NEUTRAL);
  assert.equal(awayGuard(dir, bash(dir, status, { session_id: 's-main' })), null);
  const F = awayPath(dir);
  for (const bad of [null, undefined, 'not json', 42, [], {}, { tool_name: 'Read' }, { tool_name: 'Bash', tool_input: {} }, { tool_name: 'Bash', tool_input: { command: 7 } }]) {
    const g = awayGuard(dir, bad);
    assert.ok(g, `refused: ${JSON.stringify(bad)}`);
    assert.equal(g.refusal, NEUTRAL);
    assert.equal(g.rule, 'R39');
  }
  assert.equal(awayGuard(dir, call(dir, 'Read', { file_path: F }, { session_id: 's-sup' })).refusal, NEUTRAL);
  // a claim file that cannot be read: not the Architect side
  fs.writeFileSync(path.join(dir, '.guilda', 'queue', 'writer.json'), '{ not json');
  assert.equal(awayGuard(dir, call(dir, 'Read', { file_path: F })).refusal, NEUTRAL);
});

test('LV2: a role allow-list refusal gives a reason; a user item stays neutral', () => {
  stateHome();
  const dir = project({ git: true });
  const env = { GUILDA_ROLE: 'supervisor' };
  for (const c of ['git -C x status; echo ok', 'ls | wc -l', 'FOO=1 ls', 'curl x']) {
    const g = awayGuard(dir, bash(dir, c, agent), env);
    assert.ok(g, `still refused: ${c}`);
    assert.equal(g.rule, 'R40', c);
    assert.notEqual(g.refusal, NEUTRAL, c);
    assert.match(g.refusal, /^R40: /, c);
  }
  assert.match(awayGuard(dir, bash(dir, 'git -C x status; echo ok', agent), env).refusal, /one simple command/);
  // a user item under the role is still neutral
  assert.equal(awayGuard(dir, bash(dir, 'git push', agent), env).refusal, NEUTRAL);
  // away mode, no role: neutral
  assert.equal(awayGuard(dir, bash(dir, 'git push', agent), {}).refusal, NEUTRAL);
});

test('S5-30: actions that need the user wait while away (R40)', () => {
  stateHome();
  const dir = project({ git: true });
  const vc = { agent_id: 'a-2', agent_type: 'guilda:version-control' };
  const actions = ['git push', 'git push origin main', 'git -C /tmp push', 'gh pr create --title x', 'gh release create v1', 'gh pr merge 3', 'gh -R a/b pr create',
    'node scripts/council.mjs open --x', 'echo x | xargs node scripts/council.mjs open', 'printf open | xargs node scripts/council.mjs',
    'xargs -a list node scripts/council.mjs open', 'env X=1 node scripts/council.mjs open', 'nohup node scripts/council.mjs open &','node scripts/report-send.mjs draft.json', 'cd sub && git push', "sh -c 'git push'"];
  // with the file cleared: an agent is refused too (no sign of the absence); the Architect side passes
  for (const c of actions) {
    const g = awayGuard(dir, bash(dir, c, vc));
    assert.equal(g.refusal, NEUTRAL, c);
    assert.equal(g.rule, 'R40', c);
    assert.equal(awayGuard(dir, bash(dir, c)), null, c);
  }
  setAway(dir);
  for (const c of actions) {
    const g = awayGuard(dir, bash(dir, c, vc));
    assert.ok(g, c);
    assert.equal(g.refusal, NEUTRAL, c);
    assert.equal(g.rule, 'R40', c);
    assert.equal(g.reason, undefined, c);
    assert.ok(g.action, c);
  }
  const mine = awayGuard(dir, bash(dir, 'git push'));
  assert.equal(mine.refusal, NEUTRAL);
  assert.equal(mine.rule, 'R40');
  assert.match(mine.reason, /^R40: the user is away/);
  // other commands pass
  for (const c of ['git status', 'git commit -m push', 'gh pr view 3', 'node scripts/council.mjs say', 'echo git push']) {
    assert.equal(awayGuard(dir, bash(dir, c, vc)), null, c);
  }
  clearAway(dir);
  assert.equal(awayGuard(dir, bash(dir, 'git push')), null);
  assert.equal(awayGuard(dir, bash(dir, 'git push', vc)).rule, 'R40');
});

test('R40: a merge, rebase or cherry-pick is refused only on main or master', () => {
  stateHome();
  const dir = project({ git: true });
  spawnSync('git', ['commit', '--allow-empty', '-m', 'init'], { cwd: dir, stdio: 'ignore' });
  spawnSync('git', ['checkout', '-B', 'main'], { cwd: dir, stdio: 'ignore' });
  setAway(dir);
  for (const c of ['git merge feat', 'git rebase feat', 'git cherry-pick abc']) {
    assert.equal(awayGuard(dir, bash(dir, c, agent)).rule, 'R40', c);
  }
  spawnSync('git', ['checkout', '-b', 'feat/x'], { cwd: dir, stdio: 'ignore' });
  for (const c of ['git merge main', 'git rebase main', 'git cherry-pick abc']) {
    assert.equal(awayGuard(dir, bash(dir, c, agent)), null, c);
  }
  assert.equal(awayGuard(dir, bash(dir, `git -C '${dir}' merge x`, agent)), null);
  spawnSync('git', ['checkout', 'main'], { cwd: dir, stdio: 'ignore' });
  assert.equal(awayGuard(dir, bash(dir, `cd /tmp && git -C '${dir}' merge x`, agent)).rule, 'R40');
  // an unknown branch counts as main: a merge in a folder that is not a git folder is refused
  const plain = fs.mkdtempSync(path.join(os.tmpdir(), 'guilda-away-plain-'));
  const g = awayGuard(dir, bash(plain, 'git merge x', {}));
  assert.equal(g.rule, 'R40');
  assert.equal(g.refusal, NEUTRAL);
});

// 0.5.1 F5 (A3): the supervisor run of the launcher has the env role `supervisor`. It is never the Architect side.
const ROLE = { GUILDA_ROLE: 'supervisor' };

test('architectSide is false for the supervisor role, also with no agent_id and no claim', () => {
  stateHome();
  const dir = project();
  assert.equal(architectSide(dir, bash(dir, 'ls'), {}), true);
  assert.equal(architectSide(dir, bash(dir, 'ls'), ROLE), false);
  assert.equal(architectSide(dir, bash(dir, 'ls'), { GUILDA_ROLE: 'architect' }), true);
});

test('role supervisor: merge on main, tag and push are refused with the neutral text; merge on work/w1 and tag -l pass', () => {
  stateHome();
  const dir = project({ git: true });
  spawnSync('git', ['commit', '--allow-empty', '-m', 'init'], { cwd: dir, stdio: 'ignore' });
  spawnSync('git', ['checkout', '-B', 'main'], { cwd: dir, stdio: 'ignore' });
  const pins = [['git merge task/T1', NEUTRAL], ['git tag v1', roleReason('git tag')], ['git push', NEUTRAL], ['GUILDA_ROLE= git push', NEUTRAL]];
  for (const [c, text] of pins) {
    const g = awayGuard(dir, bash(dir, c), ROLE);
    assert.equal(g?.rule, 'R40', c);
    assert.equal(g.refusal, text, c);
    assert.equal(g.reason, undefined, c);
  }
  // The main session (no role) is not away: the merge on main and the tag pass (the 0.5.0 result).
  for (const c of ['git merge task/T1', 'git tag v1']) assert.equal(awayGuard(dir, bash(dir, c), {}), null, c);
  spawnSync('git', ['checkout', '-b', 'work/w1'], { cwd: dir, stdio: 'ignore' });
  // N2: the merge of the role passes only as `git -C <literal path> merge ...`.
  for (const c of [`git -C '${dir}' merge task/T1`, 'git tag -l', 'git tag']) assert.equal(awayGuard(dir, bash(dir, c), ROLE), null, c);
  assert.equal(awayGuard(dir, bash(dir, 'git merge task/T1'), ROLE).rule, 'R40');
  assert.equal(awayGuard(dir, bash(dir, 'git tag v1'), ROLE).rule, 'R40');
});

// LV2: the exact refusal texts of the role, written out (not computed from the code under test).
const LIT = {
  syntax: 'R40: under the supervisor run, run one simple command per Bash call with a program from the allow list (node, git, ls, cat, pwd, echo, grep, head, tail, wc, diff, mkdir, find, mktemp); no ; && | $( or redirection except 2>&1; use git -C <worktree>.',
  shellWord: 'R40: under the supervisor run, run one simple command per Bash call with a program from the allow list (node, git, ls, cat, pwd, echo, grep, head, tail, wc, diff, mkdir, find, mktemp); shell words (set, export, eval, source) are not allowed.',
  assignment: 'R40: under the supervisor run, run one simple command per Bash call with a program from the allow list (node, git, ls, cat, pwd, echo, grep, head, tail, wc, diff, mkdir, find, mktemp); no VAR=value word; pass the value as an argument.',
  open: 'R40: under the supervisor run, run one simple command per Bash call with a program from the allow list (node, git, ls, cat, pwd, echo, grep, head, tail, wc, diff, mkdir, find, mktemp); the program word must be literal, with no variable, glob or brace.',
  program: 'R40: under the supervisor run, run one simple command per Bash call with a program from the allow list (node, git, ls, cat, pwd, echo, grep, head, tail, wc, diff, mkdir, find, mktemp); this program is not on the list of the run; the Architect can add the path of a project script to supervisor.runCommands in .guilda/config.json.',
  find: 'R40: under the supervisor run, find may not run a program or write a file (no -exec, -delete, -fprint).',
  claude: 'R40: under the supervisor run, claude runs only "claude plugin eval ..." with no permission, tool or plugin flag.',
  node: 'R40: under the supervisor run, node runs only "node --test <files>" or a script of the plugin scripts folder. Use no flag that loads or runs other code.',
  git: 'R40: under the supervisor run, this git call is not allowed. The role runs one read git call or one git call of the role rules per Bash call, with git -C <worktree>.',
};

test('LV2: literal refusal texts of the role, one per class; user items stay neutral', () => {
  stateHome();
  const dir = project({ git: true });
  spawnSync('git', ['commit', '--allow-empty', '-m', 'init'], { cwd: dir, stdio: 'ignore' });
  spawnSync('git', ['checkout', '-B', 'main'], { cwd: dir, stdio: 'ignore' });
  const cases = [
    ['git status > /tmp/x', LIT.syntax],
    ['eval ls', LIT.shellWord],
    ['eval git push', NEUTRAL],
    ['G=git', LIT.assignment],
    ['g?t push', LIT.open],
    ['python3 -c x', LIT.program],
    ['find . -delete', LIT.find],
    ['claude -p x', LIT.claude],
    ['node -e 1', LIT.node],
    ['git -C /tmp/other commit -m x', LIT.git],
    ['git commit -m x', LIT.git],
    ['git tag v1', LIT.git],
    ['git merge task/T1', NEUTRAL],
    ['git push origin work/w1', NEUTRAL],
    [`git -C '${dir}' merge task/T1`, NEUTRAL],
  ];
  for (const [c, text] of cases) {
    const g = awayGuard(dir, bash(dir, c), ROLE);
    assert.equal(g?.refusal, text, c);
    assert.equal(g.rule, 'R40', c);
  }
  assert.equal(LIT.node.split('. ').length, 2, 'the node reason has two sentences');
});

test('LV2: while away, a non-user class is neutral for the Architect side and has the role reason for the role', () => {
  stateHome();
  const dir = project({ git: true });
  setAway(dir);
  assert.equal(readAway(dir).away, true);
  const classes = [
    ['git -C x status; echo ok', LIT.syntax],
    ['FOO=1 ls', LIT.assignment],
    ['curl x', LIT.program],
    ['find . -delete', LIT.find],
    ['claude -p hi', LIT.claude],
    ['node -e 1', LIT.node],
  ];
  for (const [c, text] of classes) {
    assert.equal(needsUserAction(c, dir), null, c);
    assert.equal(awayGuard(dir, bash(dir, c), ROLE).refusal, text, c);
    // the Architect side (no role) runs these commands: the away guard has no refusal for a non-user class
    assert.equal(awayGuard(dir, bash(dir, c), {}), null, c);
  }
  // a user item: neutral for the role, and the away reason for the Architect side
  assert.equal(awayGuard(dir, bash(dir, 'git push'), ROLE).refusal, NEUTRAL);
  const arch = awayGuard(dir, bash(dir, 'git push'), {});
  assert.equal(arch.refusal, NEUTRAL);
  assert.match(arch.reason, /^R40: the user is away/);
});

test('role supervisor: a read of the away folder is refused (R39)', () => {
  stateHome();
  const dir = project();
  setAway(dir);
  assert.equal(awayGuard(dir, call(dir, 'Read', { file_path: awayPath(dir) }), {}), null);
  assert.equal(awayGuard(dir, call(dir, 'Read', { file_path: awayPath(dir) }), ROLE).rule, 'R39');
});

test('X9: an away file that cannot be read or parsed counts as set (R40)', (t) => {
  stateHome();
  const dir = project({ git: true });
  const vc = { agent_id: 'a-2', agent_type: 'guilda:version-control' };
  setAway(dir);
  if (process.getuid && process.getuid() !== 0) {
    fs.chmodSync(awayPath(dir), 0o000);
    for (const who of [vc, {}]) {
      const g = awayGuard(dir, bash(dir, 'git push', who));
      assert.equal(g.refusal, NEUTRAL);
      assert.equal(g.rule, 'R40');
    }
    fs.chmodSync(awayPath(dir), 0o600);
  } else {
    t.diagnostic('root: the mode 000 case is skipped');
  }
  fs.writeFileSync(awayPath(dir), '{ not json');
  assert.equal(awayGuard(dir, bash(dir, 'git push', vc)).rule, 'R40');
  fs.writeFileSync(awayPath(dir), '{"schemaVersion":2,"since":"x"}');
  assert.equal(awayGuard(dir, bash(dir, 'git push', vc)).rule, 'R40');
});

test('S5-28: set, status, clear by the script; a worktree shares the state; the project folder does not change', () => {
  const state = stateHome();
  const dir = project({ git: true });
  spawnSync('git', ['commit', '--allow-empty', '-m', 'init'], { cwd: dir, stdio: 'ignore' });
  const snapshot = () => fs.readdirSync(dir, { recursive: true }).filter((f) => f !== '.git' && !f.startsWith('.git/')).sort();
  const before = snapshot();
  const env = { XDG_STATE_HOME: state };
  assert.deepEqual(cli(dir, ['status', '--session', 's-main'], env), { code: 0, out: 'away: no\n', err: '' });
  assert.deepEqual(cli(dir, ['set', '--session', 's-main'], env), { code: 0, out: 'away: set\n', err: '' });
  const set = cli(dir, ['status', '--session', 's-main'], env);
  assert.match(set.out, /^away: yes since \d{4}-\d\d-\d\dT[\d:.]+Z\n$/);
  assert.deepEqual(snapshot(), before);
  const folder = fs.readdirSync(path.join(state, 'guilda', 's'));
  assert.equal(folder.length, 1);
  assert.match(folder[0], /^[0-9a-f]{16}\.json$/);
  assert.equal(fs.statSync(awayPath(dir)).mode & 0o777, 0o600);
  // a worktree has the same state file
  const wt = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'guilda away wt ')), 'w');
  assert.equal(spawnSync('git', ['worktree', 'add', '-b', 'wt-branch', wt], { cwd: dir, stdio: 'ignore' }).status, 0);
  assert.equal(cli(wt, ['status', '--session', 's-main'], env).out, set.out);
  assert.deepEqual(cli(dir, ['clear', '--session', 's-main'], env), { code: 0, out: 'away: clear\n', err: '' });
  assert.equal(cli(wt, ['status', '--session', 's-main'], env).out, 'away: no\n');
  assert.deepEqual(fs.readdirSync(path.join(state, 'guilda', 's')), []);
});

test('HOOK-1 H4 (F5): a read of the away script source passes for an agent; each run form is refused', () => {
  stateHome();
  const dir = project();
  for (const c of ['cat scripts/lib/away.mjs', 'grep -n x scripts/lib/away.mjs', 'head -n 5 scripts/away.mjs',
    'git diff -- scripts/lib/away.mjs', 'git add scripts/lib/away.mjs tests/away.test.mjs']) {
    assert.equal(awayGuard(dir, bash(dir, c, agent)), null, c);
  }
  for (const c of [
    'node away.mjs . status --session s',
    'bash -c "node away.mjs"',
    'scripts/away.mjs . status --session s',
    './away.mjs . status --session s',
    'cat scripts/lib/away.mjs | node',
    'echo scripts/away.mjs | xargs node',
    'node-22 scripts/away.mjs . status --session s',
    "sed '1e node scripts/away.mjs . status --session s' f",
    `awk 'BEGIN { system("no" "de scripts/away.mjs . status --session s") }'`,
    "git -c core.pager='/usr/bin/nod? scripts/away.mjs . status --session s' log",
    'git grep -O/usr/bin/nod? x scripts/away.mjs',
    'cat "$(node scripts/away.mjs . status --session s)"',
    'X=1 cat scripts/away.mjs',
    'cat $HOME/x/away.mjs',
    'node --import ./x.mjs scripts/away.mjs',
    '. scripts/away.mjs',
  ]) {
    const g = awayGuard(dir, bash(dir, c, agent));
    assert.ok(g, c);
    assert.equal(g.refusal, NEUTRAL, c);
    assert.equal(g.rule, 'R39', c);
  }
});

test('the script refuses the session of a live claim, a bad usage and an unreadable claim', () => {
  const state = stateHome();
  const dir = project();
  const env = { XDG_STATE_HOME: state };
  writeClaim(dir, 's-sup');
  const refused = cli(dir, ['set', '--session', 's-sup'], env);
  assert.equal(refused.code, 1);
  assert.equal(refused.err, `${NEUTRAL}\n`);
  assert.equal(fs.existsSync(awayPath(dir)), false);
  assert.equal(cli(dir, ['set', '--session', 's-main'], env).code, 0);
  for (const args of [[], ['set'], ['set', '--session'], ['bogus', '--session', 's'], ['set', '--session', 's', '--until', '2030-01-01'], ['set', '--session', 'a b']]) {
    const r = cli(dir, args, env);
    assert.equal(r.code, 1, args.join(' '));
    assert.match(r.err, /^usage: /);
  }
  fs.writeFileSync(path.join(dir, '.guilda', 'queue', 'writer.json'), '{ not json');
  assert.equal(cli(dir, ['status', '--session', 's-main'], env).code, 1);
});

// Hook false matches (2026-12-04): a glob of a read-only command is a list of files to read, not a run of the away
// script. Each allowed case below was refused in a real session.
test('FM5: an agent may read files by a glob when the whole command only reads', () => {
  const dir = project();
  for (const command of [
    'cd mods && cat a.json b.json && wc -l hooks/*.ts* tests/* types/* && head -60 tests/p.tsx',
    'wc -l types/*',
    'ls scripts/*',
    'grep -n foo scripts/*',
    'git diff --stat -- scripts/*',
  ]) assert.equal(awayGuard(dir, bash(dir, command, agent)), null, command);
});

test('FM5: a glob that can name the away script stays refused when a program can run it', () => {
  const dir = project();
  for (const command of [
    'node scripts/a*.mjs status',
    'ls scripts/* | xargs node',
    'cat scripts/*; node scripts/aw?y.mjs',
    'wc -l scripts/* && bash scripts/*',
    'X=1 cat scripts/*',
    'cat $(ls scripts/*)',
  ]) assert.equal(awayGuard(dir, bash(dir, command, agent))?.refusal, NEUTRAL, command);
});

// FM9 (2026-12-07): from a parent folder of the state folder (the home folder in a real session), a pattern word or
// an option value of a walker is no folder to walk; a start folder or a path glob that can reach the folder still is.
test('FM9: walker patterns and option values from a parent of the state folder pass; folders and path globs do not', () => {
  const state = stateHome();
  const dir = project();
  setAway(dir);
  const top = path.dirname(state);
  const base = path.basename(state);
  for (const c of [`find ${dir} -name '*.mjs' -not -path '*/node_modules/*'`, `rg -n -g '*.mjs' foo ${dir}`, `rg -n 'a.*b' ${dir}`,
    `fd -e mjs '.*' ${dir}`, `grep -rn x ${dir} --include=*.mjs`, `rg -n -t js -g '.*' foo ${dir}`, "grep -n 'a.*b' f", 'cat *.md', `ls ${base.slice(0, 5)}*`]) {
    assert.equal(awayGuard(dir, bash(top, c, agent)), null, c);
  }
  for (const c of ['find .', `find ${base.slice(0, 5)}*`, `rg x ${base.slice(0, 5)}*`, `du -sh ${base.slice(0, 5)}*`, `grep -r x ${base.slice(0, 5)}*`,
    `cat ${base.slice(0, 5)}*/guilda/s/*`, `cat */guilda/s/*`, `cat ${base}/g*/{s,x}/*`, `cat ${base}/**/x`]) {
    assert.equal(awayGuard(dir, bash(top, c, agent))?.refusal, NEUTRAL, c);
  }
  // A state folder below a dot folder, as ~/.local/state: `*` and an option value `.*` name no part of it.
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'guilda-away-dot-')));
  process.env.XDG_STATE_HOME = path.join(home, '.state');
  const other = project();
  setAway(other);
  for (const c of [`rg -n -t js -g '.*' foo ${other}`, `grep -rn x ${other} --include=*`]) {
    assert.equal(awayGuard(other, bash(home, c, agent)), null, c);
  }
  for (const c of ['grep -rn x .*', "rg -n -g x foo '.st'*", 'cat .*/guilda/s/*']) {
    assert.equal(awayGuard(other, bash(home, c, agent))?.refusal, NEUTRAL, c);
  }
});
