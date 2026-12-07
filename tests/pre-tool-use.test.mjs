import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { tempProject, runHook, MINIMAL_CONFIG, REPO_ROOT, testEnv } from './helpers.mjs';
import { needsUserAction } from '../scripts/lib/away.mjs';
import { readMailbox } from '../scripts/lib/bus.mjs';
import { roleAction, roleReason } from '../scripts/lib/supervisor-guard.mjs';

const SCRIPT = 'scripts/hooks/pre-tool-use.mjs';
const isRoot = typeof process.getuid === 'function' && process.getuid() === 0;
// Fake secrets are built in code so this file holds no literal token.
const GH = 'ghp_' + 'A'.repeat(36);

const bash = (dir, command) =>
  runHook(SCRIPT, { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, cwd: dir }, dir);
const file = (dir, tool, file_path) =>
  runHook(SCRIPT, { hook_event_name: 'PreToolUse', tool_name: tool, tool_input: { file_path }, cwd: dir }, dir);

const violations = (dir) => {
  try {
    return fs
      .readFileSync(path.join(dir, '.guilda', 'violations.jsonl'), 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((l) => JSON.parse(l));
  } catch {
    return [];
  }
};
const stage = (dir, rel, content) => {
  const full = path.join(dir, rel);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content);
  spawnSync('git', ['add', rel], { cwd: dir, stdio: 'ignore' });
};
const assertAllow = (r) => {
  assert.equal(r.code, 0);
  assert.equal(r.stdout, '');
};
const assertDeny = (r) => {
  assert.equal(r.code, 0);
  const d = JSON.parse(r.stdout).hookSpecificOutput;
  assert.equal(d.hookEventName, 'PreToolUse');
  assert.equal(d.permissionDecision, 'deny');
  return d.permissionDecisionReason;
};

test('no config: allow, nothing written', () => {
  const dir = tempProject({ git: true });
  stage(dir, 'a.txt', GH);
  assertAllow(bash(dir, 'git commit -m x'));
  assertAllow(file(dir, 'Write', path.join(dir, 'docs/superpowers/plans/new.md')));
  assert.equal(fs.existsSync(path.join(dir, '.guilda')), false);
});

// A config that fails checkSchema: MINIMAL_CONFIG without tiers.
const { tiers: _tiers, ...NO_TIERS } = MINIMAL_CONFIG;

/** A git project with a .guilda folder. `config` is a string, an object, or undefined for no config.json. */
const brokenProject = (config) => {
  const dir = tempProject({ git: true });
  fs.mkdirSync(path.join(dir, '.guilda'));
  if (config !== undefined) {
    const text = typeof config === 'string' ? config : JSON.stringify(config, null, 2);
    fs.writeFileSync(path.join(dir, '.guilda', 'config.json'), text);
  }
  return dir;
};

test('broken project layer: a staged token is refused with R19 (S9)', () => {
  for (const [name, config] of [
    ['no config.json', undefined],
    ['not JSON', '{ not json'],
    ['no tiers', NO_TIERS],
  ]) {
    const dir = brokenProject(config);
    stage(dir, 'a.txt', GH);
    assert.match(assertDeny(bash(dir, 'git commit -m x')), /^R19:/, name);
    const v = violations(dir);
    assert.equal(v.length, 1, name);
    assert.equal(v[0].rule, 'R19', name);
  }
});

test('broken project layer: a new plan file is refused with R4 (S10)', () => {
  const dir = brokenProject('{ not json');
  assert.match(assertDeny(file(dir, 'Write', path.join(dir, 'docs/superpowers/plans/new.md'))), /^R4:/);
  const v = violations(dir);
  assert.equal(v.length, 1);
  assert.equal(v[0].rule, 'R4');
});

test('broken project layer: the scan.ignore of a broken config is not used', () => {
  const dir = brokenProject({ ...NO_TIERS, scan: { ignore: ['**'] } });
  stage(dir, 'a.txt', GH);
  assert.match(assertDeny(bash(dir, 'git commit -m x')), /^R19:/);
});

test('git commit with a staged fake ghp_ token: deny, one R19 record, reason holds no secret', () => {
  const dir = tempProject({ config: MINIMAL_CONFIG, git: true });
  stage(dir, 'src/a.txt', `ok\n${GH}\n`);
  const r = bash(dir, 'git commit -m "add"');
  const reason = assertDeny(r);
  assert.equal(reason, 'R19: secret in src/a.txt:2 — remove it before commit');
  assert.ok(!r.stdout.includes(GH));
  const v = violations(dir);
  assert.equal(v.length, 1);
  assert.equal(v[0].rule, 'R19');
  assert.equal(v[0].level, 'law');
  assert.equal(v[0].source, 'pre-tool-use');
  assert.ok(!JSON.stringify(v[0]).includes(GH));
});

test('a commit chained after other commands is scanned', () => {
  const dir = tempProject({ config: MINIMAL_CONFIG, git: true });
  stage(dir, 'a.txt', GH);
  assertDeny(bash(dir, 'git status && git commit -m x'));
});

test('git add chained before a commit: deny with a reason, no R19 record', () => {
  const dir = tempProject({ config: MINIMAL_CONFIG, git: true });
  fs.writeFileSync(path.join(dir, 'new.txt'), GH);
  for (const cmd of ['git add new.txt && git commit -m x', 'git add -A; git commit -m x']) {
    assert.match(assertDeny(bash(dir, cmd)), /^R19: run git add in its own command/);
  }
  assert.equal(violations(dir).length, 0);
});

test('a staged token passes no scan after the working file is cleaned', () => {
  const dir = tempProject({ config: MINIMAL_CONFIG, git: true });
  seed(dir, 'a.txt', 'clean\n');
  fs.writeFileSync(path.join(dir, 'a.txt'), `${GH}\n`);
  spawnSync('git', ['add', 'a.txt'], { cwd: dir });
  fs.writeFileSync(path.join(dir, 'a.txt'), 'clean\n');
  assertDeny(bash(dir, 'git commit -m x'));
});

test('a new staged file that is gone from the working tree: deny', () => {
  const dir = tempProject({ config: MINIMAL_CONFIG, git: true });
  seed(dir, 'a.txt', 'clean\n');
  stage(dir, 'b.txt', GH);
  fs.rmSync(path.join(dir, 'b.txt'));
  assertDeny(bash(dir, 'git commit -m x'));
});

test('no commits yet and an unstaged tracked token: deny', () => {
  const dir = tempProject({ config: MINIMAL_CONFIG, git: true });
  stage(dir, 'a.txt', 'clean\n');
  fs.writeFileSync(path.join(dir, 'a.txt'), GH);
  assertDeny(bash(dir, 'git commit -am x'));
});

test('cd before a commit scans that directory', () => {
  const dir = tempProject({ config: MINIMAL_CONFIG });
  const wt = path.join(dir, 'wt dir');
  fs.mkdirSync(wt);
  spawnSync('git', ['init'], { cwd: wt, stdio: 'ignore' });
  stage(wt, 'a.txt', GH);
  assertDeny(bash(dir, 'cd "wt dir" && git commit -m x'));
});

test('the session cwd is the start of the scan, the config stays in the project', () => {
  const dir = tempProject({ config: MINIMAL_CONFIG });
  const wt = path.join(dir, 'wt');
  fs.mkdirSync(wt);
  spawnSync('git', ['init'], { cwd: wt, stdio: 'ignore' });
  stage(wt, 'a.txt', GH);
  const r = runHook(
    SCRIPT,
    { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'git commit -m x' }, cwd: wt },
    dir,
  );
  assertDeny(r);
  assert.equal(violations(dir).length, 1);
});

test('the second commit of a chain is scanned', () => {
  const dir = tempProject({ config: MINIMAL_CONFIG });
  fs.mkdirSync(path.join(dir, 'clean'));
  fs.mkdirSync(path.join(dir, 'dirty'));
  spawnSync('git', ['init'], { cwd: path.join(dir, 'clean'), stdio: 'ignore' });
  spawnSync('git', ['init'], { cwd: path.join(dir, 'dirty'), stdio: 'ignore' });
  stage(path.join(dir, 'dirty'), 'a.txt', GH);
  assertDeny(bash(dir, 'git -C clean commit -m a && git -C dirty commit -m b'));
});

test('an added line that looks like a file header does not hide the next line', () => {
  const dir = tempProject({ config: MINIMAL_CONFIG, git: true });
  stage(dir, 'a.txt', `++ /dev/null\n${GH}\n`);
  assert.match(assertDeny(bash(dir, 'git commit -m x')), /a\.txt:2/);
});

test('an added line that names an ignored path does not move later lines there', () => {
  const dir = tempProject({ config: { ...MINIMAL_CONFIG, scan: { ignore: ['tests/**'] } }, git: true });
  stage(dir, 'a.txt', `++ b/tests/x\n${GH}\n`);
  assert.match(assertDeny(bash(dir, 'git commit -m x')), /a\.txt:2/);
});

test('git config cannot change what the scan reads', () => {
  for (const [key, value] of [
    ['diff.external', 'true'],
    ['diff.noprefix', 'true'],
    ['diff.relative', 'true'],
    ['color.ui', 'always'],
  ]) {
    const dir = tempProject({ config: MINIMAL_CONFIG, git: true });
    spawnSync('git', ['config', key, value], { cwd: dir });
    stage(dir, 'a.txt', GH);
    assert.match(assertDeny(bash(dir, 'git commit -m x')), /in a\.txt:1/, key);
  }
});

test('a textconv filter cannot hide a token', () => {
  const dir = tempProject({ config: MINIMAL_CONFIG, git: true });
  spawnSync('git', ['config', 'diff.hide.textconv', 'true'], { cwd: dir });
  fs.writeFileSync(path.join(dir, '.gitattributes'), '*.txt diff=hide\n');
  stage(dir, 'a.txt', GH);
  assertDeny(bash(dir, 'git commit -m x'));
});

test('diff.mnemonicPrefix does not break an ignored path', () => {
  const dir = tempProject({ config: { ...MINIMAL_CONFIG, scan: { ignore: ['tests/**'] } }, git: true });
  spawnSync('git', ['config', 'diff.mnemonicPrefix', 'true'], { cwd: dir });
  seed(dir, 'a.txt', 'clean\n');
  stage(dir, 'tests/f.txt', GH);
  assertAllow(bash(dir, 'git commit -m x'));
});

test('a commit message that holds shell words: allow', () => {
  const dir = tempProject({ config: MINIMAL_CONFIG, git: true });
  stage(dir, 'a.txt', 'clean\n');
  assertAllow(bash(dir, 'git commit -m "git add x && git commit y"'));
});

test('echo of a commit command: scanned, fail closed', () => {
  const dir = tempProject({ config: MINIMAL_CONFIG, git: true });
  assertAllow(bash(dir, 'echo "git commit -m x"'));
  stage(dir, 'a.txt', GH);
  assertDeny(bash(dir, 'echo "git commit -m x"'));
});

test('ignored path: allow', () => {
  const dir = tempProject({
    config: { ...MINIMAL_CONFIG, scan: { ignore: ['tests/**'] } },
    git: true,
  });
  stage(dir, 'tests/fixture.txt', GH);
  assertAllow(bash(dir, 'git commit -m x'));
  assert.equal(violations(dir).length, 0);
});

test('ignore skips only the matching file', () => {
  const dir = tempProject({
    config: { ...MINIMAL_CONFIG, scan: { ignore: ['tests/**'] } },
    git: true,
  });
  stage(dir, 'tests/fixture.txt', GH);
  stage(dir, 'src/b.txt', GH);
  assert.match(assertDeny(bash(dir, 'git commit -m x')), /src\/b\.txt:1/);
});

test('an absolute Windows path in a staged file: deny', () => {
  const dir = tempProject({ config: MINIMAL_CONFIG, git: true });
  stage(dir, 'notes.md', 'see ' + 'C:' + '\\Users\\name\\x\n');
  assert.match(assertDeny(bash(dir, 'git commit -m x')), /^R19: abs-path in notes\.md:1 /);
});

test('only added lines are scanned', () => {
  const dir = tempProject({ config: MINIMAL_CONFIG, git: true });
  fs.writeFileSync(path.join(dir, 'old.txt'), GH + '\n');
  spawnSync('git', ['add', 'old.txt'], { cwd: dir });
  spawnSync('git', ['commit', '-m', 'seed', '--no-verify'], { cwd: dir, stdio: 'ignore' });
  fs.writeFileSync(path.join(dir, 'old.txt'), 'clean\n');
  spawnSync('git', ['add', 'old.txt'], { cwd: dir });
  assertAllow(bash(dir, 'git commit -m x'));
});

test('not a git repository: allow', () => {
  const dir = tempProject({ config: MINIMAL_CONFIG });
  assertAllow(bash(dir, 'git commit -m x'));
});

test('nothing staged: allow', () => {
  const dir = tempProject({ config: MINIMAL_CONFIG, git: true });
  assertAllow(bash(dir, 'git commit -m x'));
});

test('git status: allow', () => {
  const dir = tempProject({ config: MINIMAL_CONFIG, git: true });
  stage(dir, 'a.txt', GH);
  assertAllow(bash(dir, 'git status'));
  assert.equal(violations(dir).length, 0);
});

test('Write of a new file in docs/superpowers/plans: deny, one R4 record', () => {
  const dir = tempProject({ config: MINIMAL_CONFIG });
  const reason = assertDeny(file(dir, 'Write', path.join(dir, 'docs', 'superpowers', 'plans', 'new.md')));
  assert.equal(reason, 'R4: plans are a "## Plan: Part N" section of the feature MD, or <feature>.plan.md next to it');
  const v = violations(dir);
  assert.equal(v.length, 1);
  assert.equal(v[0].rule, 'R4');
});

test('a relative path and backslashes are resolved against the project', () => {
  const dir = tempProject({ config: MINIMAL_CONFIG });
  assertDeny(file(dir, 'Write', 'docs\\superpowers\\plans\\new.md'));
  assertDeny(file(dir, 'Write', 'docs/superpowers/plans/sub/new.md'));
});

test('Edit of an existing plan file: allow', () => {
  const dir = tempProject({ config: MINIMAL_CONFIG });
  const p = path.join(dir, 'docs', 'superpowers', 'plans', 'old.md');
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, 'x');
  assertAllow(file(dir, 'Edit', p));
  assert.equal(violations(dir).length, 0);
});

test('Write elsewhere: allow', () => {
  const dir = tempProject({ config: MINIMAL_CONFIG });
  assertAllow(file(dir, 'Write', path.join(dir, 'docs', 'superpowers', 'specs', 'new.md')));
  assertAllow(file(dir, 'Write', 'src/a.js'));
});

const seed = (dir, rel, content) => {
  fs.writeFileSync(path.join(dir, rel), content);
  spawnSync('git', ['add', rel], { cwd: dir });
  spawnSync('git', ['commit', '-m', 'seed'], { cwd: dir, stdio: 'ignore' });
};

test('git commit -am with an unstaged tracked token: deny', () => {
  const dir = tempProject({ config: MINIMAL_CONFIG, git: true });
  seed(dir, 'a.txt', 'clean\n');
  fs.writeFileSync(path.join(dir, 'a.txt'), `clean\n${GH}\n`);
  assert.match(assertDeny(bash(dir, 'git commit -am x')), /^R19: secret in a\.txt:2 /);
  assertDeny(bash(dir, 'git commit -a -m x'));
});

test('git commit with a pathspec and an unstaged tracked token: deny', () => {
  const dir = tempProject({ config: MINIMAL_CONFIG, git: true });
  seed(dir, 'a.txt', 'clean\n');
  fs.writeFileSync(path.join(dir, 'a.txt'), `clean\n${GH}\n`);
  assertDeny(bash(dir, 'git commit -m x a.txt'));
});

test('global git options before commit do not skip the scan', () => {
  const dir = tempProject({ config: MINIMAL_CONFIG, git: true });
  stage(dir, 'a.txt', GH);
  for (const cmd of [
    'git -C . commit -m x',
    'git -c core.x=y commit -m x',
    'git --no-pager commit -m x',
    'git -C "." -c a=b --no-pager commit -m x',
  ]) {
    assertDeny(bash(dir, cmd));
  }
});

test('-C runs the scan in that directory', () => {
  const dir = tempProject({ config: MINIMAL_CONFIG });
  const sub = path.join(dir, 'sub dir');
  fs.mkdirSync(sub);
  spawnSync('git', ['init'], { cwd: sub, stdio: 'ignore' });
  stage(sub, 'a.txt', GH);
  assertDeny(bash(dir, 'git -C "sub dir" commit -m x'));
});

test('a repository with no commits and a staged token: deny (cached fallback)', () => {
  const dir = tempProject({ config: MINIMAL_CONFIG, git: true });
  stage(dir, 'a.txt', GH);
  assertDeny(bash(dir, 'git commit -m x'));
});

test('a tracked change that is clean: allow with -a', () => {
  const dir = tempProject({ config: MINIMAL_CONFIG, git: true });
  seed(dir, 'a.txt', 'clean\n');
  fs.writeFileSync(path.join(dir, 'a.txt'), 'still clean\n');
  assertAllow(bash(dir, 'git commit -am x'));
});

test('forms that the reader cannot resolve still scan: deny', () => {
  for (const cmd of [
    'true && \\\n  git commit -m x',
    'cd "$PWD" && git commit -m x',
    'cd $(git rev-parse --show-toplevel) && git commit -m x',
    'git -C "$PWD" commit -m x',
    'git --git-dir="$PWD/.git" commit -m x',
    'cd /no/such/place; git commit -m x',
    'timeout 30 git commit -m x',
    'echo x | xargs git commit -m',
    'out="$(git commit -m x)"',
    "cat >f <<'E'\nit's\nE\ngit commit -m x",
  ]) {
    const dir = tempProject({ config: MINIMAL_CONFIG, git: true });
    stage(dir, 'a.txt', GH);
    assert.match(assertDeny(bash(dir, cmd)), /^R19: secret/, cmd);
  }
});

test('a subshell or popd cannot move the scan away from the session directory', () => {
  const dir = tempProject({ config: MINIMAL_CONFIG, git: true });
  const other = tempProject({ git: true });
  stage(dir, 'a.txt', GH);
  assertDeny(bash(dir, `(cd "${other}" && git status); git commit -m x`));
  assertDeny(bash(dir, `pushd "${other}"; popd; git commit -m x`));
});

test('a heredoc that writes a script with git commands: allow', () => {
  const dir = tempProject({ config: MINIMAL_CONFIG, git: true });
  assertAllow(bash(dir, "cat > d.sh <<'EOF'\ngit add .\ngit commit -m release\nEOF"));
});

test('attributes and config cannot make a text file binary for the scan', () => {
  const setups = [
    (d) => fs.writeFileSync(path.join(d, '.gitattributes'), '*.txt -diff\n'),
    (d) => fs.writeFileSync(path.join(d, '.gitattributes'), '*.txt binary\n'),
    (d) => fs.writeFileSync(path.join(d, '.git', 'info', 'attributes'), '*.txt -diff\n'),
  ];
  for (const setup of setups) {
    const dir = tempProject({ config: MINIMAL_CONFIG, git: true });
    setup(dir);
    stage(dir, 'a.txt', GH);
    assertDeny(bash(dir, 'git commit -m x'));
  }
  const nul = tempProject({ config: MINIMAL_CONFIG, git: true });
  stage(nul, 'a.txt', `x\0y\n${GH}\n`);
  assertDeny(bash(nul, 'git commit -m x'));
});

test('diff.orderFile cannot stop the scan', () => {
  const dir = tempProject({ config: MINIMAL_CONFIG, git: true });
  spawnSync('git', ['config', 'diff.orderFile', '/no/such/file'], { cwd: dir });
  stage(dir, 'a.txt', GH);
  assert.match(assertDeny(bash(dir, 'git commit -m x')), /^R19: secret/);
});

test('blank context lines cannot move a token to an ignored file', () => {
  const dir = tempProject({ config: { ...MINIMAL_CONFIG, scan: { ignore: ['f.txt'] } }, git: true });
  spawnSync('git', ['config', 'diff.suppressBlankEmpty', 'true'], { cwd: dir });
  spawnSync('git', ['config', 'diff.interHunkContext', '5'], { cwd: dir });
  seed(dir, 'f.txt', 'a\n\nb\n');
  fs.writeFileSync(path.join(dir, 'f.txt'), 'x\n\ny\n');
  stage(dir, 'z.txt', `${GH}\n`);
  spawnSync('git', ['add', 'f.txt'], { cwd: dir });
  assert.match(assertDeny(bash(dir, 'git commit -m x')), /z\.txt:1/);
});

test('a repository whose diff git cannot read: deny, no record', () => {
  const dir = tempProject({ config: MINIMAL_CONFIG, git: true });
  spawnSync('git', ['config', 'diff.algorithm', 'nonsense'], { cwd: dir });
  stage(dir, 'a.txt', 'clean\n');
  assert.match(assertDeny(bash(dir, 'git commit -m x')), /^R19: the scan cannot read the diff/);
  assert.equal(violations(dir).length, 0);
});

test('a lone git add of a file named for commits: allow', () => {
  const dir = tempProject({ config: MINIMAL_CONFIG, git: true });
  assertAllow(bash(dir, 'git add .pre-commit-config.yaml'));
});

test('a text mention in another directory names that directory and records nothing', () => {
  const dir = tempProject({ config: MINIMAL_CONFIG, git: true });
  const wt = tempProject({ git: true });
  stage(dir, 'a.txt', GH);
  const r = runHook(
    SCRIPT,
    { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'gh pr create --body "git commit done"' }, cwd: wt },
    dir,
  );
  const reason = assertDeny(r);
  assert.ok(reason.includes(dir), reason);
  assert.equal(violations(dir).length, 0);
});

test('a worktree commit with the session directory form ignores a dirty main project', () => {
  const dir = tempProject({ config: MINIMAL_CONFIG, git: true });
  const wt = tempProject({ git: true });
  stage(dir, 'a.txt', GH);
  stage(wt, 'b.txt', 'clean\n');
  for (const command of ['cd "$(git rev-parse --show-toplevel)" && git commit -m y', 'git -C "$PWD" commit -m y']) {
    const r = runHook(SCRIPT, { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, cwd: wt }, dir);
    assertAllow(r);
  }
});

test('a session directory form after a cd to another repository scans that repository', () => {
  const dir = tempProject({ config: MINIMAL_CONFIG, git: true });
  const other = tempProject({ git: true });
  stage(other, 'k.txt', GH);
  for (const command of [
    `cd "${other}" && cd "$(git rev-parse --show-toplevel)" && git commit -m x`,
    `cd "${other}" && cd "$PWD" && git commit -m x`,
  ]) {
    const r = runHook(SCRIPT, { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, cwd: dir }, dir);
    assertDeny(r);
  }
});

test('a NUL byte in a target does not throw, and the session directory is still scanned', () => {
  const dir = tempProject({ config: MINIMAL_CONFIG, git: true });
  stage(dir, 'k.txt', GH);
  for (const command of ['cd \u0000 && git commit -m x', 'GIT_DIR=\u0000 git commit -m x']) {
    const r = runHook(SCRIPT, { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, cwd: dir }, dir);
    assertDeny(r);
    assert.doesNotMatch(r.stderr, /options\.cwd|null bytes/, command);
  }
});

const PLANS_TEXT = 'R4: plans are a "## Plan: Part N" section of the feature MD, or <feature>.plan.md next to it';
const ORPHAN_TEXT = 'R4: <name>.plan.md needs <name>.md in the same folder';

/** A project with a .guilda folder and docs/superpowers/specs/login.md, but no billing.md and no plan file. */
const specProject = (config = MINIMAL_CONFIG, opts = {}) => {
  const dir = tempProject({ config, ...opts });
  fs.mkdirSync(path.join(dir, 'docs', 'superpowers', 'specs'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'docs', 'superpowers', 'specs', 'login.md'), '# login\n');
  fs.writeFileSync(path.join(dir, 'notes.md'), 'notes\n');
  return dir;
};

test('S11: login.plan.md next to login.md passes; docs/superpowers/plans/login.md is refused; billing.plan.md with no billing.md is refused', () => {
  const dir = specProject();
  assertAllow(file(dir, 'Write', path.join(dir, 'docs', 'superpowers', 'specs', 'login.plan.md')));
  assert.equal(violations(dir).length, 0);
  assert.match(assertDeny(file(dir, 'Write', path.join(dir, 'docs', 'superpowers', 'plans', 'login.md'))), /^R4:/);
  assert.equal(assertDeny(file(dir, 'Write', path.join(dir, 'docs', 'superpowers', 'specs', 'billing.plan.md'))), ORPHAN_TEXT);
  const v = violations(dir);
  assert.equal(v.length, 2);
  assert.deepEqual(
    v.map((r) => [r.rule, r.level, r.source, r.action]),
    [
      ['R4', 'law', 'pre-tool-use', 'new file refused in docs/superpowers/plans'],
      ['R4', 'law', 'pre-tool-use', 'orphan plan file refused'],
    ],
  );
});

test('S11: an existing orphan plan file can be edited', () => {
  const dir = specProject();
  const p = path.join(dir, 'docs', 'superpowers', 'specs', 'billing.plan.md');
  fs.writeFileSync(p, 'x');
  assertAllow(file(dir, 'Edit', p));
  assert.equal(violations(dir).length, 0);
});

// The commands of S46 and the result of each: a deny text, or null for a pass.
const S46 = [
  ['cat > docs/superpowers/plans/x.md', PLANS_TEXT],
  ['echo text | tee docs/superpowers/plans/x.md', PLANS_TEXT],
  ['echo text >> docs/superpowers/plans/x.md', PLANS_TEXT],
  ['cp notes.md docs/superpowers/plans/x.md', PLANS_TEXT],
  ['touch docs/superpowers/specs/billing.plan.md', ORPHAN_TEXT],
  ['echo text > docs/superpowers/specs/login.plan.md', null],
  ['cat docs/superpowers/plans/x.md', null],
  ['P=docs/superpowers/plans/x.md; cat > "$P"', null],
  ['mv notes.md docs/superpowers/plans/x.md', PLANS_TEXT],
  ['cd docs/superpowers && touch plans/x.md', PLANS_TEXT],
  ['cd "$DOCS" && touch plans/x.md', null],
];

S46.forEach(([command, expected], i) => {
  test(`S46 command ${i + 1}: ${command} -> ${expected ? 'refused with R4' : 'passes'}`, () => {
    const dir = specProject();
    const r = bash(dir, command);
    if (expected) assert.equal(assertDeny(r), expected);
    else {
      assertAllow(r);
      assert.equal(violations(dir).length, 0);
    }
  });
});

test('S46: each refusal adds one R4 record', () => {
  const dir = specProject();
  let refused = 0;
  for (const [command, expected] of S46) {
    const r = bash(dir, command);
    if (!expected) continue;
    assertDeny(r);
    refused += 1;
    const v = violations(dir);
    assert.equal(v.length, refused, command);
    const last = v[v.length - 1];
    assert.equal(last.rule, 'R4', command);
    assert.equal(last.level, 'law', command);
    assert.equal(last.source, 'pre-tool-use', command);
    const action = expected === ORPHAN_TEXT ? 'orphan plan file refused' : 'new file refused in docs/superpowers/plans';
    assert.equal(last.action, action, command);
  }
  assert.equal(refused, 7);
});

test('S46: a cd that the session started in a subfolder is followed from the hook cwd', () => {
  const dir = specProject();
  const cwd = path.join(dir, 'docs', 'superpowers');
  const r = runHook(SCRIPT, { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'touch plans/x.md' }, cwd }, dir);
  assert.equal(assertDeny(r), PLANS_TEXT);
});

test('S46: a redirection with no space and a quoted path with a space are refused', () => {
  const dir = specProject();
  assert.equal(assertDeny(bash(dir, 'echo x >docs/superpowers/plans/x.md')), PLANS_TEXT);
  assert.equal(assertDeny(bash(dir, 'touch "docs/superpowers/plans/my plan.md"')), PLANS_TEXT);
});

test('the R19 scan still runs after the R4 check', () => {
  const dir = specProject(MINIMAL_CONFIG, { git: true });
  stage(dir, 'a.txt', GH);
  assert.match(assertDeny(bash(dir, 'echo text > notes.txt && git commit -m x')), /^R19:/);
  const v = violations(dir);
  assert.equal(v.length, 1);
  assert.equal(v[0].rule, 'R19');
});

test('S2: the R4 and R19 cases with process light', () => {
  const light = { ...MINIMAL_CONFIG, process: 'light' };
  const dir = specProject(light, { git: true });
  assert.match(assertDeny(file(dir, 'Write', path.join(dir, 'docs', 'superpowers', 'plans', 'new.md'))), /^R4:/);
  stage(dir, 'a.txt', GH);
  assert.match(assertDeny(bash(dir, 'git commit -m x')), /^R19:/);
  assert.deepEqual(
    violations(dir).map((r) => [r.rule, r.level]),
    [
      ['R4', 'law'],
      ['R19', 'law'],
    ],
  );
});

test('no .guilda folder: command 1 passes', () => {
  const dir = tempProject();
  assertAllow(bash(dir, 'cat > docs/superpowers/plans/x.md'));
  assert.equal(fs.existsSync(path.join(dir, '.guilda')), false);
});

test('S46: a quoted > in a commit message or an echo passes with no R4 record', () => {
  const dir = specProject();
  for (const command of ['git commit -m "docs: plan -> login.plan.md"', 'echo "a>docs/superpowers/plans/x.md"']) {
    assertAllow(bash(dir, command));
  }
  assert.equal(violations(dir).length, 0);
});

// R32 (S16): the queue files and the queue script calls.
const queueProject = () => {
  const dir = tempProject({ config: MINIMAL_CONFIG });
  fs.mkdirSync(path.join(dir, '.guilda', 'queue'), { recursive: true });
  return dir;
};
const call = (dir, tool, toolInput, extra = {}) =>
  runHook(SCRIPT, { hook_event_name: 'PreToolUse', tool_name: tool, tool_input: toolInput, cwd: dir, ...extra }, dir);
const rawHook = (dir, text) =>
  spawnSync(process.execPath, [path.join(REPO_ROOT, SCRIPT)], {
    input: text,
    encoding: 'utf8',
    cwd: dir,
    env: testEnv({ CLAUDE_PROJECT_DIR: dir, CLAUDE_PLUGIN_ROOT: REPO_ROOT }),
  });
const queuePath = (dir, name) => path.join(dir, '.guilda', 'queue', name);

// Each case of S16: a run of the hook, and the deny text (true for any R32 text) or null for a pass.
// The writer role (0.4.1, the 0.3.0 row of X2 after the L4-1 NO-GO): the Architect in the main session, with no agent_id.
const ARC = {};
const S16 = [
  ['1 Write of journal.jsonl, no agent_id', (d) => call(d, 'Write', { file_path: queuePath(d, 'journal.jsonl'), content: 'x' }), true],
  ['2 Edit of state.json', (d) => call(d, 'Edit', { file_path: queuePath(d, 'state.json') }), true],
  ['3 echo >> journal.jsonl', (d) => call(d, 'Bash', { command: 'echo x >> .guilda/queue/journal.jsonl' }), true],
  ['4 rm lock', (d) => call(d, 'Bash', { command: 'rm .guilda/queue/lock' }), true],
  ['5 queue sync from a subagent', (d) => call(d, 'Bash', { command: 'node scripts/queue.mjs . sync' }, { agent_id: 'a1', session_id: 's1' }), true],
  ['6 queue sync with its own --session', (d) => call(d, 'Bash', { command: 'node scripts/queue.mjs . sync --session s1' }, { session_id: 's1', ...ARC }), null],
  ['7 signal call from a subagent', (d) => call(d, 'Bash', { command: 'node scripts/signal.mjs . started T1 1' }, { agent_id: 'a1', session_id: 's1' }), null],
  ['8 cat journal.jsonl', (d) => call(d, 'Bash', { command: 'cat .guilda/queue/journal.jsonl' }), null],
  ['9 a path from a variable (the stated limit)', (d) => call(d, 'Bash', { command: 'P=.guilda/queue/journal.jsonl; echo x >> "$P"' }), null],
  ['10 --session of another session', (d) => call(d, 'Bash', { command: 'node scripts/queue.mjs . sync --session s2' }, { session_id: 's1', ...ARC }), true],
  ['11 Write of writer.json', (d) => call(d, 'Write', { file_path: queuePath(d, 'writer.json'), content: '{}' }), true],
  ['12 a hook input that is not JSON', (d) => {
    const r = rawHook(d, '{ not json');
    return { code: r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
  }, 'R32: cannot read the hook input'],
  ['13 queue sync with no --session', (d) => call(d, 'Bash', { command: 'node scripts/queue.mjs . sync' }, { session_id: 's1', ...ARC }), 'R32: no --session'],
];

S16.forEach(([name, run, expected]) => {
  test(`S16 case ${name}: ${expected ? 'refused with R32' : 'passes'}`, () => {
    const dir = queueProject();
    const r = run(dir);
    if (expected === null) {
      assertAllow(r);
      assert.equal(violations(dir).length, 0);
    } else if (expected === true) assert.match(assertDeny(r), /^R32: /);
    else assert.equal(assertDeny(r), expected);
  });
});

test('S16: each refusal adds one R32 record with no command text', () => {
  const dir = queueProject();
  let refused = 0;
  for (const [name, run, expected] of S16) {
    const r = run(dir);
    if (expected === null) continue;
    assertDeny(r);
    refused += 1;
    const v = violations(dir);
    assert.equal(v.length, refused, name);
    const last = v[v.length - 1];
    assert.equal(last.rule, 'R32', name);
    assert.equal(last.level, 'law', name);
    assert.equal(last.source, 'pre-tool-use', name);
    assert.equal(typeof last.action, 'string', name);
    for (const text of ['echo', '.guilda/queue', 'scripts/queue.mjs', 'sync', 's2', 'not json']) {
      assert.equal(last.action.includes(text), false, `${name}: the action holds ${text}`);
    }
  }
  assert.equal(refused, 9);
});

test('S16: no .guilda folder: nothing refused', () => {
  const dir = tempProject();
  for (const [name, run] of S16) {
    if (name.startsWith('12')) {
      const r = rawHook(dir, '{ not json');
      assert.equal(r.status, 0, name);
      assert.equal(r.stdout, '', name);
      continue;
    }
    assertAllow(run(dir));
  }
  assert.equal(fs.existsSync(path.join(dir, '.guilda')), false);
});

test('S16: the R4 and R19 checks still run with the R32 check', () => {
  const dir = specProject(MINIMAL_CONFIG, { git: true });
  fs.mkdirSync(path.join(dir, '.guilda', 'queue'), { recursive: true });
  assert.equal(assertDeny(bash(dir, 'touch docs/superpowers/plans/x.md')), PLANS_TEXT);
  assert.equal(assertDeny(file(dir, 'Write', path.join(dir, 'docs', 'superpowers', 'plans', 'new.md'))), PLANS_TEXT);
  stage(dir, 'a.txt', GH);
  assert.match(assertDeny(bash(dir, 'git commit -m x')), /^R19:/);
  assert.deepEqual(violations(dir).map((r) => r.rule), ['R4', 'R4', 'R19']);
});

test('R32: a queue script call by a short path or run directly is refused for a subagent', () => {
  const dir = queueProject();
  fs.mkdirSync(path.join(dir, 'scripts'));
  const sub = { agent_id: 'a1', session_id: 's1' };
  const cases = [
    ['cd scripts && node queue.mjs . sync', dir],
    ['(cd scripts; node queue.mjs . sync)', dir],
    ['node ./queue.mjs .. sync', path.join(dir, 'scripts')],
    ['./scripts/queue.mjs . sync', dir],
  ];
  for (const [command, cwd] of cases) {
    const r = runHook(SCRIPT, { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, cwd, ...sub }, dir);
    assert.match(assertDeny(r), /^R32: /, command);
  }
  assert.equal(violations(dir).length, cases.length);
});

test('R32: an error in the check refuses the call with one record (fail closed)', () => {
  const dir = queueProject();
  const r = spawnSync(process.execPath, [path.join(REPO_ROOT, SCRIPT)], {
    input: JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'ls' }, cwd: dir }),
    encoding: 'utf8',
    cwd: dir,
    env: testEnv({ CLAUDE_PROJECT_DIR: dir, CLAUDE_PLUGIN_ROOT: REPO_ROOT, GUILDA_TEST_HOOK_THROW: '1' }),
  });
  assert.equal(assertDeny({ code: r.status, stdout: r.stdout }), 'R32: cannot check the call');
  const v = violations(dir);
  assert.equal(v.length, 1);
  assert.equal(v[0].rule, 'R32');
  assert.equal(v[0].action.includes('ls'), false);
});

// R34 (S4-14): the bus law. A project with T3-exe-7f2a bound to the agent ID a-7.
const BOUND = 'T3-exe-7f2a';
const BUS_SCRIPT = path.join(REPO_ROOT, 'scripts', 'bus.mjs');
const NO_BINDING = 'R34: no address is bound to this agent yet. Report to your controller in your reply.';
const NO_READ = 'R34: cannot read the bindings';
const KEY_TEXT = 'R34: the key folder of guilda is not readable by tools';
function busProject() {
  const dir = queueProject();
  const evs = [
    { type: 'task', task: 'T3', work: null, key: null, title: 'C', deps: [], uses: [], owns: [] },
    { type: 'dispatch', task: 'T3', attempt: 1, address: BOUND, role: 'exe', tool: 'claude', inSession: true, check: false, tier: 'master' },
    { type: 'agent', task: 'T3', attempt: 1, address: BOUND, agentId: 'a-7', agentType: 'guilda:executor', parentSession: 's1', parentAgent: null },
  ];
  const t0 = Date.parse('2026-11-17T10:00:00.000Z');
  const text = evs.map((e, i) => JSON.stringify({ seq: i + 1, t: new Date(t0 + i * 1000).toISOString(), ...e })).join('\n');
  fs.writeFileSync(queuePath(dir, 'journal.jsonl'), `${text}\n`);
  return dir;
}
const sendCmd = (from) => `node "${BUS_SCRIPT}" . send --from ${from} --to architect --type notice --text "hi > there"`;
/** Run the hook with exactly this entry point value ('none': no value) and this GUILDA_ADDRESS ('none': no value). */
function hookEnv(dir, input, { entry = 'cli', address, env = {}, raw } = {}) {
  const e = testEnv({ ...env, CLAUDE_PROJECT_DIR: dir, CLAUDE_PLUGIN_ROOT: REPO_ROOT });
  delete e.GUILDA_ADDRESS;
  if (address !== undefined) e.GUILDA_ADDRESS = address;
  if (entry === 'none') delete e.CLAUDE_CODE_ENTRYPOINT;
  else e.CLAUDE_CODE_ENTRYPOINT = entry;
  const r = spawnSync(process.execPath, [path.join(REPO_ROOT, SCRIPT)], {
    input: raw ?? JSON.stringify(input),
    encoding: 'utf8',
    cwd: dir,
    env: e,
  });
  return { code: r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
}
const sub = (dir, toolName, toolInput, extra = {}) => ({
  hook_event_name: 'PreToolUse',
  tool_name: toolName,
  tool_input: toolInput,
  cwd: dir,
  session_id: 's1',
  agent_id: 'a-7',
  agent_type: 'guilda:executor',
  ...extra,
});

const R34_CASES = [
  ['1 Write to a mailbox', (d) => hookEnv(d, sub(d, 'Write', { file_path: path.join(d, '.guilda', 'bus', 'architect.jsonl'), content: 'x' })), /^R34: /],
  ['2 echo >> a mailbox', (d) => hookEnv(d, sub(d, 'Bash', { command: 'echo x >> .guilda/bus/architect.jsonl' })), /^R34: /],
  ['3 send --from main from a subagent', (d) => hookEnv(d, sub(d, 'Bash', { command: sendCmd('main') })), 'R34: --from is not your address'],
  ['4 send --from its own address', (d) => hookEnv(d, sub(d, 'Bash', { command: sendCmd(BOUND) })), null],
  ['5 send from an agent ID with no binding', (d) => hookEnv(d, sub(d, 'Bash', { command: sendCmd(BOUND) }, { agent_id: 'a-9' })), NO_BINDING],
  ['6 a guilda:architect agent cannot send --from architect', (d) => hookEnv(d, sub(d, 'Bash', { command: sendCmd('architect') }, { agent_id: 'a-9', agent_type: 'guilda:architect' })), NO_BINDING],
  ['7 an input that is not JSON', (d) => hookEnv(d, null, { raw: `{"tool_name":"Bash","tool_input":{"command":${JSON.stringify(sendCmd(BOUND))}}` }), NO_READ],
  ['8 a state.json that cannot be read', (d) => {
    fs.writeFileSync(queuePath(d, 'state.json'), '{}');
    fs.chmodSync(queuePath(d, 'state.json'), 0o000);
    return hookEnv(d, sub(d, 'Bash', { command: sendCmd(BOUND) }));
  }, NO_READ],
];

test('R34', () => {
  for (const [name, run, expected] of R34_CASES) {
    if (name.startsWith('8') && isRoot) continue;
    const dir = busProject();
    const r = run(dir);
    if (expected === null) {
      assertAllow(r);
      assert.equal(violations(dir).length, 0, name);
      continue;
    }
    const reason = assertDeny(r);
    if (expected instanceof RegExp) assert.match(reason, expected, name);
    else assert.equal(reason, expected, name);
    const v = violations(dir);
    assert.equal(v.length, 1, name);
    assert.deepEqual([v[0].rule, v[0].level, v[0].source], ['R34', 'law', 'pre-tool-use'], name);
    for (const text of ['echo', 'bus.mjs', 'architect.jsonl', 'hi > there', '--from', BOUND]) {
      assert.equal(v[0].action.includes(text), false, `${name}: the action holds ${text}`);
    }
  }
});

test('R34: the caller of the main session, print mode and GUILDA_ADDRESS', () => {
  const dir = busProject();
  const main = (command, opts) => hookEnv(dir, { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, cwd: dir, session_id: 's1' }, opts);
  assertAllow(main(sendCmd('main')));
  assert.equal(assertDeny(main(sendCmd('architect'))), 'R34: --from is not your address');
  assert.equal(assertDeny(main(sendCmd('main'), { entry: 'sdk-cli' })), 'R34: this print-mode session has no address');
  assert.equal(assertDeny(main(sendCmd('main'), { entry: 'none' })), 'R34: this print-mode session has no address');
  assertAllow(main(sendCmd('T5-exe-1a2b'), { entry: 'sdk-cli', address: 'T5-exe-1a2b' }));
  assert.equal(assertDeny(main(sendCmd('main'), { entry: 'sdk-cli', address: 'T5-exe-1a2b' })), 'R34: --from is not your address');
});

test('R34: the --from value comes from the command text, not from a variable', () => {
  const dir = busProject();
  const run = (command) => hookEnv(dir, sub(dir, 'Bash', { command }), { env: { X: BOUND } });
  assert.match(assertDeny(run(`node "${BUS_SCRIPT}" . send --from "$X" --to architect --type notice --text hi`)), /^R34: --from is not your address/);
  assert.match(assertDeny(run(`X=${BOUND}; node scripts/bus.mjs . send --from $X --to main --type notice --text hi`)), /^R34: /);
  assert.match(assertDeny(run(`node scripts/bus.mjs . send --to main --type notice --text hi`)), /^R34: /);
  assert.match(assertDeny(run(`F=--from; node scripts/bus.mjs . send $F main --from ${BOUND} --to main --type notice --text hi`)), /^R34: --from is not your address$/);
  assert.match(assertDeny(run(`node scripts/bus.mjs . send --from ${BOUND} --from main --to main --type notice --text hi`)), /^R34: --from is not your address$/);
  assert.match(assertDeny(run(`sh -c "node scripts/bus.mjs . send --from main --to main --type notice --text hi"`)), /^R34: /);
  assert.match(assertDeny(run(`true && node scripts/bus.mjs . send --from main --to main --type notice --text hi`)), /^R34: /);
  assertAllow(run(`node scripts/bus.mjs . pending --address ${BOUND}`));
  assertAllow(run(`cat .guilda/bus/${BOUND}.jsonl`));
});

test('R34: a bus write from the main session is refused too, and the bus script call is not a write', () => {
  const dir = busProject();
  const main = (toolName, toolInput) => hookEnv(dir, { hook_event_name: 'PreToolUse', tool_name: toolName, tool_input: toolInput, cwd: dir, session_id: 's1' });
  assert.match(assertDeny(main('Edit', { file_path: '.guilda/bus/user.jsonl' })), /^R34: /);
  assert.match(assertDeny(main('Bash', { command: 'tee -a .guilda/bus/user.jsonl < x' })), /^R34: /);
  assert.match(assertDeny(main('Bash', { command: 'cd .guilda && touch bus/main.jsonl' })), /^R34: /);
  assertAllow(main('Bash', { command: sendCmd('main') }));
  assertAllow(main('Write', { file_path: path.join(dir, '.guilda', 'busy.txt'), content: 'x' }));
});

// S4-35: no agent reads the key.
test('key folder', () => {
  const dir = busProject();
  const state = fs.mkdtempSync(path.join(os.tmpdir(), 'guilda state '));
  const keys = path.join(state, 'guilda', 'keys');
  fs.mkdirSync(keys, { recursive: true, mode: 0o700 });
  const keyFile = path.join(keys, '0123456789abcdef.key');
  fs.writeFileSync(keyFile, Buffer.alloc(32, 1), { mode: 0o600 });
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'guilda home '));
  const env = { XDG_STATE_HOME: state, HOME: home };
  const calls = [
    ['Read', { file_path: keyFile }],
    ['Grep', { pattern: '.', path: keys }],
    ['Glob', { pattern: '*.key', path: keys }],
    ['Bash', { command: `cat ${keyFile}` }],
    ['Glob', { pattern: `${keys}/*` }],
    ['Bash', { command: 'cat ~/.local/state/guilda/keys/*.key' }],
    ['Read', { file_path: path.relative(dir, keyFile) }],
  ];
  for (const [toolName, toolInput] of calls) {
    for (const extra of [{}, { agent_id: undefined, agent_type: undefined }]) {
      const r = hookEnv(dir, sub(dir, toolName, toolInput, extra), { env });
      assert.equal(assertDeny(r), KEY_TEXT, `${toolName} ${JSON.stringify(toolInput)}`);
      assert.equal(r.stdout.includes(Buffer.alloc(32, 1).toString('hex')), false);
    }
  }
  const v = violations(dir);
  assert.equal(v.length, calls.length * 2);
  assert.ok(v.every((x) => x.rule === 'R34' && !x.action.includes(keys) && !x.action.includes('cat')));
  assertAllow(hookEnv(dir, sub(dir, 'Read', { file_path: path.join(dir, 'a.txt') }), { env }));
  assertAllow(hookEnv(dir, sub(dir, 'Grep', { pattern: 'x', path: dir }), { env }));
});

// S4-40 after the L4-1 NO-GO: the writer row is the main session. An agent_id is always refused.
const AGENT_REASON = 'R32: only the writer role calls the queue script; that is the Architect in the main session, never an agent';
const queueCall = (dir, command, extra) => call(dir, 'Bash', { command }, { session_id: 's1', ...extra });
const SYNC = 'node scripts/queue.mjs . sync --session s1';

test('the main session with no agent_id and its own --session runs queue.mjs', () => {
  const dir = queueProject();
  assertAllow(queueCall(dir, SYNC, {}));
  assertAllow(queueCall(dir, SYNC, { agent_type: undefined, agent_id: undefined }));
  assert.equal(violations(dir).length, 0);
});

test('an agent with agent_type guilda:architect is refused', () => {
  const dir = queueProject();
  assert.equal(assertDeny(queueCall(dir, SYNC, { agent_type: 'guilda:architect', agent_id: 'a-9' })), AGENT_REASON);
  assert.deepEqual(violations(dir).map((x) => x.rule), ['R32']);
});

test('any other agent is refused', () => {
  const dir = queueProject();
  assert.equal(assertDeny(queueCall(dir, SYNC, { agent_type: 'guilda:executor', agent_id: 'a-7' })), AGENT_REASON);
  assert.equal(assertDeny(queueCall(dir, SYNC, { agent_id: 'a-8' })), AGENT_REASON);
  assert.deepEqual(violations(dir).map((x) => x.rule), ['R32', 'R32']);
});

test('the main session with no --session is refused (noSession)', () => {
  const dir = queueProject();
  assert.equal(assertDeny(queueCall(dir, 'node scripts/queue.mjs . sync', {})), 'R32: no --session');
});

test('the main session with the --session of another session is refused (session)', () => {
  const dir = queueProject();
  assert.match(assertDeny(queueCall(dir, 'node scripts/queue.mjs . sync --session s2', {})), /^R32: the --session value is not the session of this call/);
});

// S4-35, the robust forms (Security, round 1): other quoting, a cd, a walk of a parent, a search in a parent.
test('key folder: other quoting, a cd, a walk of a parent and a search in a parent', () => {
  const dir = busProject();
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'guilda home '));
  const state = path.join(home, '.local', 'state');
  const keys = path.join(state, 'guilda', 'keys');
  fs.mkdirSync(keys, { recursive: true, mode: 0o700 });
  fs.writeFileSync(path.join(keys, '0123456789abcdef.key'), Buffer.alloc(32, 2), { mode: 0o600 });
  const other = fs.mkdtempSync(path.join(os.tmpdir(), 'guilda xdg '));
  for (const env of [{ HOME: home }, { HOME: home, XDG_STATE_HOME: other }]) {
    const refused = [
      ['Bash', { command: `cd "${state}/guilda"; cat keys/*` }],
      ['Bash', { command: 'cd ~/.local/state/guilda && cat keys/*' }],
      ['Bash', { command: "cat ~/.local/state/guil'da/keys'/x.key" }],
      ['Bash', { command: 'cat ~/.local/state/gui\\lda/ke\\ys/x.key' }],
      ['Bash', { command: "find ~/.local/state -name '*.key'" }],
      ['Bash', { command: `find "${home}"` }],
      ['Bash', { command: 'grep -r . "$HOME/.local"' }],
      ['Bash', { command: `rg -a . "${state}"` }],
      ['Bash', { command: `ls -R "${state}"` }],
      ['Bash', { command: `tar -czf x.tgz "${path.join(state, 'guilda')}"` }],
      ['Bash', { command: `cp -r "${state}" ./copy` }],
      ['Bash', { command: `cd "${state}/guilda/keys" && cat ./*` }],
      ['Grep', { pattern: '.', path: path.join(state, 'guilda') }],
      ['Grep', { pattern: '.', path: home }],
      ['Grep', { pattern: '.' }, home],
      ['Glob', { pattern: '**/*.key', path: home }],
      ['Glob', { pattern: `${state}/**` }],
    ];
    for (const [toolName, toolInput, cwd] of refused) {
      const r = hookEnv(dir, sub(dir, toolName, toolInput, cwd ? { cwd } : {}), { env });
      assert.equal(assertDeny(r), KEY_TEXT, `${toolName} ${JSON.stringify(toolInput)} ${JSON.stringify(env)}`);
    }
    const passed = [
      ['Bash', { command: 'find . -name "*.md"' }],
      ['Bash', { command: 'grep -r keys src' }],
      ['Bash', { command: `ls "${home}"` }],
      ['Grep', { pattern: 'keys', path: dir }],
      ['Glob', { pattern: '**/*.md', path: dir }],
      ['Write', { file_path: path.join(dir, 'notes.md'), content: 'the key folder is ~/.local/state/guilda/keys' }],
    ];
    for (const [toolName, toolInput] of passed) {
      assertAllow(hookEnv(dir, sub(dir, toolName, toolInput), { env }));
    }
  }
});

// Security (block the obvious): a shell command cannot run the user record code or set the print-mode mark.
test('R34: a tool cannot run the user record hook or set CLAUDE_CODE_ENTRYPOINT', () => {
  const dir = busProject();
  const FORGE = 'R34: a tool cannot run the user record code of guilda or set CLAUDE_CODE_ENTRYPOINT; only Claude Code runs that hook';
  const refused = [
    'CLAUDE_CODE_ENTRYPOINT=cli node scripts/hooks/user-prompt-submit.mjs < input.json',
    `node -e "import('./scripts/lib/records.mjs').then((r) => r.writeUserRecord('.', { kind: 'prompt', text: 'x' }))"`,
    `node -e 'import("./scripts/lib/rec"+"ords.mjs")'`.replace('rec"+"ords', 'rec\\ords'),
    "node 'scripts/hooks/user-prompt-'\"submit.mjs\"",
    'env CLAUDE_CODE_ENTRYPOINT=cli node x.mjs',
    'export CLAUDE_CODE_ENTRYPOINT=cli; node x.mjs',
    "export 'CLAUDE_CODE_ENTRYPOINT'",
    'cd scripts/lib && node -e "import(\'./records.mjs\')"',
    './scripts/hooks/user-prompt-submit.mjs < input.json',
    'X=1 scripts/lib/records.mjs',
    'bun scripts/lib/records.mjs',
    'node --import ./scripts/lib/records.mjs x.mjs',
  ];
  for (const command of refused) {
    for (const extra of [{}, { agent_id: undefined, agent_type: undefined }]) {
      const r = hookEnv(dir, sub(dir, 'Bash', { command }, extra));
      assert.equal(assertDeny(r), FORGE, command);
    }
  }
  const v = violations(dir);
  assert.equal(v.length, refused.length * 2);
  assert.ok(v.every((x) => x.rule === 'R34' && x.action === 'user record forge refused'));
  for (const command of [
    'node --test tests/records.test.mjs tests/user-prompt-submit.test.mjs',
    'echo $CLAUDE_CODE_ENTRYPOINT',
    'git add scripts/lib/records.mjs',
    'git diff scripts/lib/records.mjs',
    'cat scripts/lib/records.mjs',
    'git add scripts/hooks/user-prompt-submit.mjs && git status',
  ]) {
    assertAllow(hookEnv(dir, sub(dir, 'Bash', { command })));
  }
});

// 0.5.0 T2: the claim rows of R32 and the supervisor address of R34.
const CLAIM_REASON = 'R32: the supervisor session holds the queue; send a request to supervisor';
const writeClaim = (dir, session, { aliveAt = new Date().toISOString(), ttlSec = 600 } = {}) =>
  fs.writeFileSync(queuePath(dir, 'writer.json'), `${JSON.stringify({ session, ttlSec, aliveAt, pid: 1 })}\n`);
const TICK = 'node scripts/tick.mjs . --json --session s1';
const WATCH = 'node scripts/watch.mjs . --session s1';

test('the main session with no claim runs queue.mjs', () => {
  const dir = queueProject();
  assertAllow(queueCall(dir, SYNC, {}));
  assert.equal(violations(dir).length, 0);
  // A claim past its ttl is no claim.
  writeClaim(dir, 's9', { aliveAt: '2020-01-01T00:00:00.000Z' });
  assertAllow(queueCall(dir, SYNC, {}));
});

test('an Architect-type agent is refused', () => {
  const dir = queueProject();
  writeClaim(dir, 's1');
  assert.equal(assertDeny(queueCall(dir, SYNC, { agent_type: 'guilda:architect', agent_id: 'a-9' })), AGENT_REASON);
});

test('the main session is refused while another session holds the claim', () => {
  const dir = queueProject();
  writeClaim(dir, 's9');
  assert.equal(assertDeny(queueCall(dir, SYNC, {})), CLAIM_REASON);
  assert.equal(assertDeny(queueCall(dir, TICK, {})), CLAIM_REASON);
  const v = violations(dir);
  assert.deepEqual(v.map((x) => x.rule), ['R32', 'R32']);
  assert.ok(v.every((x) => !x.action.includes('sync') && !x.action.includes('tick')));
});

test('claim passes while another session holds the claim', () => {
  const dir = queueProject();
  writeClaim(dir, 's9');
  assertAllow(queueCall(dir, 'node scripts/queue.mjs . claim --session s1', {}));
  assertAllow(queueCall(dir, 'node scripts/queue.mjs . claim --ttl 300 --session s1', {}));
  // A claim joined to another queue command is not exempt.
  assert.equal(assertDeny(queueCall(dir, 'node scripts/queue.mjs . claim --session s1 && node scripts/queue.mjs . sync --session s1', {})), CLAIM_REASON);
  // An agent is still refused for claim.
  assert.equal(assertDeny(queueCall(dir, 'node scripts/queue.mjs . claim --session s1', { agent_id: 'a-7' })), AGENT_REASON);
});

test('the claim session runs queue.mjs, tick.mjs and watch.mjs', () => {
  const dir = queueProject();
  writeClaim(dir, 's1');
  assertAllow(queueCall(dir, SYNC, {}));
  assertAllow(queueCall(dir, TICK, {}));
  assertAllow(queueCall(dir, WATCH, {}));
  assert.equal(violations(dir).length, 0);
  assert.equal(assertDeny(queueCall(dir, 'node scripts/tick.mjs . --json', {})), 'R32: no --session');
});

test('a bad writer.json refuses the queue call', () => {
  const dir = queueProject();
  fs.writeFileSync(queuePath(dir, 'writer.json'), '{ not json');
  assert.equal(assertDeny(queueCall(dir, SYNC, {})), 'R32: cannot check the call');
  assert.equal(violations(dir).at(-1).rule, 'R32');
});

test('the claim session sends --from supervisor', () => {
  const dir = busProject();
  writeClaim(dir, 's1');
  assertAllow(hookEnv(dir, { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: sendCmd('supervisor') }, cwd: dir, session_id: 's1' }));
});

test('an interactive main session sends --from main to the supervisor and not --from architect', () => {
  const dir = busProject();
  writeClaim(dir, 's1');
  const cmd = (from) => `node "${BUS_SCRIPT}" . send --from ${from} --to supervisor --type reply --text "release P1T1"`;
  const call = (from, opts) => hookEnv(dir, { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: cmd(from) }, cwd: dir, session_id: 's9' }, opts);
  assertAllow(call('main', { entry: 'cli' }));
  assert.equal(assertDeny(call('architect', { entry: 'cli' })), 'R34: --from is not your address');
  assertAllow(call('architect', { entry: 'cli', address: 'architect' }));
});

test('the claim session cannot send --from main', () => {
  const dir = busProject();
  writeClaim(dir, 's1');
  const r = hookEnv(dir, { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: sendCmd('main') }, cwd: dir, session_id: 's1' });
  assert.equal(assertDeny(r), 'R34: --from is not your address');
  // Another session has no such address.
  const other = hookEnv(dir, { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: sendCmd('supervisor') }, cwd: dir, session_id: 's2' });
  assert.equal(assertDeny(other), 'R34: --from is not your address');
});

// T2 review: the claim exemption bypasses.
test('--now in a queue script call is refused for each script', () => {
  const dir = queueProject();
  const NOW = 'R32: --now is for tests only';
  for (const c of [
    'node scripts/queue.mjs . claim --now 2099-01-01T00:00:00.000Z --session s1',
    'node scripts/queue.mjs . sync --session s1 --now 2099-01-01T00:00:00.000Z',
    'node scripts/tick.mjs . --now 2099-01-01T00:00:00.000Z --session s1',
    'node scripts/watch.mjs . --now 2099-01-01T00:00:00.000Z --session s1',
  ]) {
    assert.equal(assertDeny(queueCall(dir, c, {})), NOW, c);
  }
  writeClaim(dir, 's9');
  assert.equal(assertDeny(queueCall(dir, 'node scripts/queue.mjs . claim --now 2099-01-01T00:00:00.000Z --session s2', { session_id: 's2' })), NOW);
});

test('a bad writer.json refuses a claim call too', () => {
  const dir = queueProject();
  fs.writeFileSync(queuePath(dir, 'writer.json'), '{ not json');
  assert.equal(assertDeny(queueCall(dir, 'node scripts/queue.mjs . claim --session s1', {})), 'R32: cannot check the call');
});

test('a claim call hidden next to a sync in a substitution is refused during another live claim', () => {
  const dir = queueProject();
  writeClaim(dir, 's9');
  const command = `node scripts/que''ue.mjs . claim --session s1; echo "$(node scripts/queue.mjs . sync --session s1)"`;
  assert.equal(assertDeny(queueCall(dir, command, {})), CLAIM_REASON);
});

// T2 review 2: the claim exemption is for literal words only.
test('a claim call with a variable word is refused during another live claim', () => {
  const dir = queueProject();
  writeClaim(dir, 's9');
  for (const command of [
    `X='--now 2099-01-01T00:00:00Z'; node scripts/queue.mjs . claim $X --session s1`,
    'node scripts/queue.mjs . claim "$(echo --ttl) 300" --session s1',
    'node scripts/queue.mjs . cl* --session s1',
    'echo . | xargs node scripts/queue.mjs claim --session s1',
    'env node scripts/queue.mjs . claim --session s1',
    'echo sync | /usr/bin/xargs -I claim node scripts/queue.mjs . claim --session s1',
    'echo sync | parallel node scripts/queue.mjs . {} --session s1',
    'echo x | node scripts/queue.mjs . claim --session s1',
    'command node scripts/queue.mjs . claim --session s1',
    'FOO=1 node scripts/queue.mjs . claim --session s1',
    'node scripts/queue.mjs . claim --session s1 & node scripts/queue.mjs . claim --session s1',
  ]) {
    assert.equal(assertDeny(queueCall(dir, command, {})), CLAIM_REASON, command);
  }
  // A literal claim call still passes.
  assertAllow(queueCall(dir, 'node scripts/queue.mjs . claim --session s1', {}));
  assertAllow(queueCall(dir, `node ${REPO_ROOT}/scripts/queue.mjs ${os.tmpdir()}/proj claim --ttl 600 --session s1`, {}));
});

// R38 (S5-14): a session and an agent read usage only; no cswap switch and no cswap list.
const R38_REASON = 'R38: read usage only (cswap budget or the cswap MCP tools); never switch or list accounts';

test('S5-14: cswap switch and cswap list are refused with R38; cswap budget passes', () => {
  const dir = tempProject({ config: MINIMAL_CONFIG });
  const refused = [
    'cswap switch 2',
    'cswap list --json',
    '/usr/local/bin/cswap list',
    'bash -c "cswap switch 1"',
    'x && cswap list',
    'echo hi; cswap switch 3',
    'cat f | cswap list',
    'FOO=1 cswap switch 2',
  ];
  for (const command of refused) assert.equal(assertDeny(bash(dir, command)), R38_REASON, command);
  const recs = violations(dir).filter((v) => v.rule === 'R38');
  assert.equal(recs.length, refused.length);
  for (const rec of recs) {
    assert.equal(rec.level, 'law');
    assert.ok(!JSON.stringify(rec).includes('cswap'), 'no command text');
  }
  for (const command of ['cswap budget --json', 'cswap budget', '/usr/local/bin/cswap budget --json', '~/.local/bin/cswap budget', 'cswap budget --json | jq .advice', 'echo hello', 'find . -name x']) assertAllow(bash(dir, command));
  // An agent is refused the same way.
  const agent = runHook(SCRIPT, { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'cswap list' }, cwd: dir, agent_id: 'a-1', agent_type: 'guilda:executor' }, dir);
  assert.equal(assertDeny(agent), R38_REASON);
});

test('R38 wrapper forms are refused', () => {
  const dir = tempProject({ config: MINIMAL_CONFIG });
  for (const command of [
    'env cswap switch 1',
    'env -i FOO=1 cswap list',
    'env -u HOME cswap switch 2',
    'echo 1 | xargs cswap switch',
    'echo 1 | xargs -n 1 -I {} cswap list',
    'exec cswap switch 1',
    'nohup cswap switch 1',
    'time cswap list',
    'timeout 5 cswap switch 1',
    'timeout -s KILL 5s cswap list',
    'nice -n 5 cswap list',
    'nice cswap list',
    'sudo cswap switch 1',
    'sudo -u root cswap list',
    'doas cswap switch 1',
    'setsid cswap switch 1',
    'stdbuf -oL cswap list',
    'sudo env timeout 3 cswap switch 1',
    'find . -name x -exec cswap switch 1 ;',
    'find . -execdir cswap list ;',
    'bash -lc "cswap switch 1"',
    'sh -c -- "cswap list"',
    'zsh -ec "cswap switch 1"',
    'env bash -c "cswap list"',
    'echo list | xargs cswap',
    'npx cswap switch 1',
    'pnpm dlx cswap list',
    'bunx cswap list',
    'npx cswap budget',
    '$(which cswap) list',
    '`which cswap` list',
    'X=switch; cswap $X 2',
    'a=cswap; $a list',
    'cswap $(echo list)',
    'cswap --flag list',
    'cswap ls',
    '/opt/bin/cswap switch 2',
    "cswap 'switch' 2",
    '~/.local/bin/cs?ap l?st',
    '[c]swap list',
    'c*p switch 1',
    '/usr/local/bin/c[s]wap switch 2',
    '{cswap,x} list',
    'cswap budget; cswap list',
    'cswap budget --json | cswap list',
    'cswap budget --json && cswap switch 1',
    'cswap budget extra',
    'cswap budget --json > out.txt',
    'cswap $(echo budget)',
    'cswap budget --json | $(which cswap) list',
    'cs{w..w}ap list',
    '[[:lower:]]swap list',
    '[]c]swap list',
    '[!x]swap list',
    'shopt -s extglob\n@(c)swap list',
    '+(c)swap list',
    '*(c)swap list',
    '?(c)swap list',
    '!(x)swap list',
    'c[swap list',
    'cswap\nbudget',
    'git -c alias.x=!cs?ap x list',
    "cs$'w'ap list",
    'cs$"w"ap list',
    "$'\\x63swap' list",
    "echo $'\\x63'",
    "sed '1e cs?ap list' f",
    `awk 'BEGIN { system("cs?ap list") }'`,
    `git -c alias.x="!cs?ap list" x`,
    "git -c 'alias.x=!cs?ap list' x",
    "make --eval='x: ; cs?ap list' x",
    `npx -c "cs?ap list"`,
    'npx /usr/local/bin/cs?ap list',
    'tar --to-command=cs?ap -xf x.tar',
    'tar -I /usr/local/bin/cs?ap -cf x.tar list',
    'tar --use-compress-program=cs?ap -cf x.tar list',
    'echo cs\\?ap list',
    'exec -a ls cs?ap list',
    'env --chdir ls cs?ap list',
    'sudo --user ls cs?ap list',
    'nohup --foo ls cs?ap list',
    "env -S 'cs?ap list'",
    "env --split-string='cs?ap list'",
    "script -qc 'cs?ap list' /dev/null",
    "script -c 'cs?ap list' /dev/null",
    'unbuffer cs?ap list',
    'parallel cs?ap ::: list',
    'echo list | parallel cs?ap',
    'taskset -c 0 cs?ap list',
    'flock x cs?ap list',
    'ionice -c3 cs?ap list',
    'chrt -f 1 cs?ap list',
    'watch -n1 cs?ap list',
    'unshare -n cs?ap list',
    'strace -f cs?ap list',
    'coproc cs?ap list',
    'sudo --user root cs?ap list',
    'timeout --signal KILL 5 cs?ap list',
    'env --chdir /x cs?ap list',
    'exec -a x cs?ap list',
    'function f { cs?ap list; }',
    "trap 'cs?ap list' EXIT",
    'bash <<EOF\ncs?ap list\nEOF',
    "echo 'cs?ap list' | bash",
    "echo 'cs?ap list' | sh",
    'eval "cs?ap list"',
    'ls * | bash',
    'X=$(ls /usr/local/bin/c*p); $X list',
    '$(echo c*p) list',
    'sudo env c*p list',
    'find . -exec c?wap list ;',
    'cs\\\nwap list',
    'cs\\\r\nwap switch 1',
  ]) assert.equal(assertDeny(bash(dir, command)), R38_REASON, command);
});

test('R38 lets a glob in an argument and a plain dynamic command pass', () => {
  const dir = tempProject({ config: MINIMAL_CONFIG });
  for (const command of ['ls *', 'git add *', 'cat src/*', 'grep -rn foo *', 'du -sh ~/projects/*', "find . -name '*'", 'ls ?????', '$EDITOR file', "awk '{print $1}' f.txt", 'git commit -m "feat: add {id} field"', 'echo "x {a,b}"', 'ls "*.md"', "git commit -m 'fix: all *'", 'sudo -u root ls *', 'env FOO=1 ls *', 'xargs -n 1 ls *']) {
    const r = bash(dir, command);
    const reason = r.stdout === '' ? '' : JSON.parse(r.stdout).hookSpecificOutput.permissionDecisionReason;
    assert.ok(!reason.startsWith('R38'), command);
  }
});

test('a command that hits both R34 and R38 is refused', () => {
  const dir = tempProject({ config: MINIMAL_CONFIG });
  const r = bash(dir, 'cswap list > .guilda/bus/x.jsonl');
  assert.match(assertDeny(r), /^R3[48]:/);
});

test('R38 runs in a folder with no .guilda', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guilda bare '));
  assert.equal(assertDeny(bash(dir, 'cswap switch 1')), R38_REASON);
  assertAllow(bash(dir, 'cswap budget --json'));
});

test('S51-6: bus.mjs pending is not checked by the hook (documented in docs/SECURITY.md)', () => {
  const dir = busProject();
  const run = (command) => hookEnv(dir, sub(dir, 'Bash', { command }));
  assertAllow(run('node scripts/bus.mjs . pending --address supervisor'));
  assertAllow(run(`node scripts/bus.mjs . pending --address ${BOUND}`));
});

// 0.5.1 F5 T4: the R36 law and the R40 law of the supervisor role. The hook reads only its own env (A3).
const R36_REASON = 'R36: only the launcher starts the supervisor, and only the Architect side runs it';
const NEUTRAL_TEXT = 'This waits. Go on with the rest.';
// LV2: a user item keeps the neutral text; every other role refusal has the exact roleReason of its class.
// The last supervisor-role call of roleHook is kept, so each pin below is checked against the command that was run.
let lastRoleCall = null;
const roleExpected = ({ dir, command, cwd }) => {
  const action = roleAction(command, cwd, dir);
  assert.notEqual(action, null, `the role refuses: ${command}`);
  return needsUserAction(command, cwd) === null ? roleReason(action) : NEUTRAL_TEXT;
};
// Commands that an earlier law (R36 or R38) refuses first, with the exact text of that law.
const EARLIER_LAW = new Map([
  ...['$G push', '"$G" status', 'nohup $G push', 'timeout 9 $(echo git) push', 'x; $RUN'].map((c) => [c, R36_REASON]),
  ...['{git,x} status', "alias g=$'\\x67it'"].map((c) => [c, R38_REASON]),
  // A catch-all glob argument passes R38 (FM7); the hook then refuses it with the neutral text (R39 or R40: the
  // glob can read the away folder, and `git *` can be git push).
  ...['find . -ok git * ;', 'nice -n 5 node a.mjs *'].map((c) => [c, NEUTRAL_TEXT]),
]);
const assertRefusedText = (text, msg) =>
  assert.equal(text, EARLIER_LAW.get(lastRoleCall.command) ?? roleExpected(lastRoleCall), msg ?? lastRoleCall.command);
const LAUNCH = `node ${path.join(REPO_ROOT, 'scripts', 'supervisor-launch.mjs')} . start --auto --session s1`;
/** Run the hook with a temp state folder, and the env role only when `role` is set. */
function roleHook(dir, input, role) {
  const env = { XDG_STATE_HOME: fs.mkdtempSync(path.join(os.tmpdir(), 'guilda-role-state-')) };
  if (role !== undefined) env.GUILDA_ROLE = role;
  if (role === 'supervisor') lastRoleCall = { dir, command: input.tool_input.command, cwd: input.cwd };
  return runHook(SCRIPT, input, dir, env);
}
const mainBash = (dir, command, extra = {}) =>
  ({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, cwd: dir, session_id: 's1', ...extra });
const agentBash = (dir, command) => mainBash(dir, command, { agent_id: 'a1', agent_type: 'guilda:executor' });
/** A git project with a .guilda folder and one commit, on `branch`. */
function branchProject(branch) {
  const dir = fs.realpathSync(tempProject({ config: MINIMAL_CONFIG, git: true }));
  spawnSync('git', ['commit', '--allow-empty', '-m', 'init'], { cwd: dir, stdio: 'ignore' });
  spawnSync('git', ['checkout', '-B', branch], { cwd: dir, stdio: 'ignore' });
  return dir;
}
/** A worktree of `dir` on a new branch `branch`, in a new temp folder. */
function worktree(dir, branch) {
  const wt = path.join(fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'guilda role wt '))), 'w');
  assert.equal(spawnSync('git', ['worktree', 'add', '-b', branch, wt], { cwd: dir, stdio: 'ignore' }).status, 0);
  return wt;
}
const ruleOf = (dir) => violations(dir).map((v) => v.rule);

test('S51-22: claude with guilda:supervisor and a launcher start from an agent are refused; the launcher from the main session passes', () => {
  const dir = tempProject({ config: MINIMAL_CONFIG });
  assert.equal(assertDeny(roleHook(dir, mainBash(dir, 'claude -p --agent guilda:supervisor'))), R36_REASON);
  assert.equal(assertDeny(roleHook(dir, agentBash(dir, LAUNCH))), R36_REASON);
  assert.deepEqual(ruleOf(dir), ['R36', 'R36']);
  assertAllow(roleHook(dir, mainBash(dir, LAUNCH)));
  assert.deepEqual(violations(dir).map((v) => v.level), ['law', 'law']);
});

test('launcher stop from an agent is refused', () => {
  const dir = tempProject({ config: MINIMAL_CONFIG });
  assert.equal(assertDeny(roleHook(dir, agentBash(dir, 'node scripts/supervisor-launch.mjs . stop'))), R36_REASON);
  // A variable word after node is also a possible queue script call: R32 refuses it for an agent first.
  assert.match(assertDeny(roleHook(dir, agentBash(dir, 'node scripts/supervisor-launch.mjs . $SUB'))), /^R3[26]: /);
  assert.equal(assertDeny(roleHook(dir, mainBash(dir, 'node scripts/supervisor-launch.mjs . $SUB'), 'supervisor')), R36_REASON);
  assert.equal(assertDeny(roleHook(dir, agentBash(dir, 'node scripts/supervisor-launch.mjs .'))), R36_REASON);
  assertAllow(roleHook(dir, mainBash(dir, 'node scripts/supervisor-launch.mjs . stop')));
});

test('launcher status from an agent passes', () => {
  const dir = tempProject({ config: MINIMAL_CONFIG });
  assertAllow(roleHook(dir, agentBash(dir, 'node scripts/supervisor-launch.mjs . status')));
});

// P4: the role runs node only on a script of the plugin that exists (realpath), so this case needs the launcher file
// of T2. On a branch without it, the case is skipped.
const LAUNCHER_FILE = path.join(REPO_ROOT, 'scripts', 'supervisor-launch.mjs');
test('launcher status from the supervisor role passes', { skip: !fs.existsSync(LAUNCHER_FILE) && 'no scripts/supervisor-launch.mjs on this branch (T2)' }, () => {
  const dir = tempProject({ config: MINIMAL_CONFIG });
  assertAllow(roleHook(dir, mainBash(dir, `node ${LAUNCHER_FILE} . status`), 'supervisor'));
});

test('role supervisor: the real launcher path with start, stop or extra words is refused', { skip: !fs.existsSync(LAUNCHER_FILE) && 'no launcher on this branch' }, () => {
  const dir = tempProject({ config: MINIMAL_CONFIG });
  for (const tail of ['start', 'stop', 'status extra', 'status;start']) {
    assert.equal(assertDeny(roleHook(dir, mainBash(dir, `node ${LAUNCHER_FILE} . ${tail}`), 'supervisor')).length > 0, true, tail);
  }
});

test('role supervisor: a launcher start or stop is refused', () => {
  const dir = tempProject({ config: MINIMAL_CONFIG });
  for (const sub of ['start', 'stop']) {
    assert.equal(assertDeny(roleHook(dir, mainBash(dir, `node scripts/supervisor-launch.mjs . ${sub}`), 'supervisor')), R36_REASON, sub);
  }
});

test('claude --agent $A is refused', () => {
  const dir = tempProject({ config: MINIMAL_CONFIG });
  assert.equal(assertDeny(roleHook(dir, mainBash(dir, 'claude --agent $A -p go'))), R36_REASON);
});

test('sh -c "claude --agent guilda:supervisor" is refused', () => {
  const dir = tempProject({ config: MINIMAL_CONFIG });
  assert.equal(assertDeny(roleHook(dir, mainBash(dir, 'sh -c "claude --agent guilda:supervisor"'))), R36_REASON);
  assert.equal(assertDeny(roleHook(dir, agentBash(dir, 'eval claude -p --agent=guilda:supervisor'))), R36_REASON);
});

test('R36 also holds in a folder with no .guilda', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guilda bare '));
  assert.equal(assertDeny(roleHook(dir, mainBash(dir, 'claude -p --agent guilda:supervisor'))), R36_REASON);
});

test('role supervisor: git merge on main is refused', () => {
  const dir = branchProject('main');
  assertRefusedText(assertDeny(roleHook(dir, mainBash(dir, 'git merge task/T1'), 'supervisor')));
  assert.deepEqual(ruleOf(dir), ['R40']);
});

test('role supervisor: git merge on work/w1 passes', () => {
  const dir = branchProject('work/w1');
  // N2: a merge of the role passes only as `git -C <literal path> merge ...`, the whole command.
  assertAllow(roleHook(dir, mainBash(dir, `git -C '${dir}' merge task/T1`), 'supervisor'));
});

test('role supervisor: git -C <work worktree> merge passes when the worktree is on work/w1', () => {
  const dir = branchProject('main');
  const wt = worktree(dir, 'work/w1');
  assertAllow(roleHook(dir, mainBash(dir, `git -C '${wt}' merge task/T1`), 'supervisor'));
});

test('role supervisor: git -C <worktree on main> merge is refused', () => {
  const dir = branchProject('main');
  const wt = worktree(dir, 'work/w1');
  assertRefusedText(assertDeny(roleHook(dir, mainBash(wt, `git -C '${dir}' merge task/T1`), 'supervisor')));
  assertRefusedText(assertDeny(roleHook(dir, mainBash(wt, 'git -C "$MAIN" merge task/T1'), 'supervisor')));
});

test('role supervisor: git tag v1 is refused, git tag -l passes', () => {
  const dir = branchProject('work/w1');
  assertRefusedText(assertDeny(roleHook(dir, mainBash(dir, 'git tag v1'), 'supervisor')));
  assert.deepEqual(ruleOf(dir), ['R40']);
  assertAllow(roleHook(dir, mainBash(dir, 'git tag -l'), 'supervisor'));
});

test('role supervisor: git push is refused', () => {
  const dir = branchProject('work/w1');
  assertRefusedText(assertDeny(roleHook(dir, mainBash(dir, 'git push origin work/w1'), 'supervisor')));
});

const noticesOf = (dir) => readMailbox(dir, 'architect').filter((l) => l.type === 'notice');

test('FIX6: under the role an agent refused by the allow list shape gets no notice to the architect', () => {
  const dir = branchProject('work/w1');
  assert.equal(assertDeny(roleHook(dir, agentBash(dir, 'git -C x status; echo ok'), 'supervisor')).length > 0, true);
  assert.deepEqual(ruleOf(dir), ['R40']);
  assert.equal(noticesOf(dir).length, 0);
});

test('FIX6: under the role an agent git push is refused and the architect gets one notice', () => {
  const dir = branchProject('work/w1');
  assertRefusedText(assertDeny(roleHook(dir, agentBash(dir, 'git push'), 'supervisor')));
  assert.deepEqual(ruleOf(dir), ['R40']);
  assert.equal(noticesOf(dir).length, 1);
});

test('role supervisor: GUILDA_ROLE= git push in the command text is still refused', () => {
  const dir = branchProject('work/w1');
  // The role allow list refuses each assignment and `env` (R40); the role comes from the hook env, not the text.
  for (const c of ['GUILDA_ROLE= git push', 'env GUILDA_ROLE=architect git push', 'GUILDA_ROLE= git tag v1']) {
    assertRefusedText(assertDeny(roleHook(dir, mainBash(dir, c), 'supervisor')), c);
  }
  assertRefusedText(assertDeny(roleHook(dir, mainBash(dir, 'git push'), 'supervisor')));
});

test('role supervisor: a read of the away folder is refused (R39)', () => {
  const dir = tempProject({ config: MINIMAL_CONFIG });
  const state = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'guilda-role-state-')), 'guilda', 's', 'x.json');
  const input = { hook_event_name: 'PreToolUse', tool_name: 'Read', tool_input: { file_path: state }, cwd: dir, session_id: 's1' };
  const xdg = path.dirname(path.dirname(path.dirname(state)));
  const run = (role) => runHook(SCRIPT, input, dir, role ? { XDG_STATE_HOME: xdg, GUILDA_ROLE: role } : { XDG_STATE_HOME: xdg });
  assertAllow(run());
  assert.equal(assertDeny(run('supervisor')), NEUTRAL_TEXT);
  assert.deepEqual(ruleOf(dir), ['R39']);
});

test('no role: the main session merges on main when the user is not away (0.5.0 result)', () => {
  const dir = branchProject('main');
  assertAllow(roleHook(dir, mainBash(dir, 'git merge task/T1')));
  assertAllow(roleHook(dir, mainBash(dir, 'git tag v1')));
});

test('runHook removes GUILDA_ROLE of the test run unless the test sets it', () => {
  const dir = branchProject('main');
  const before = process.env.GUILDA_ROLE;
  process.env.GUILDA_ROLE = 'supervisor';
  try {
    assertAllow(runHook(SCRIPT, mainBash(dir, 'git merge task/T1'), dir));
    assert.equal(assertDeny(runHook(SCRIPT, mainBash(dir, 'git merge task/T1'), dir, { GUILDA_ROLE: 'supervisor' })), NEUTRAL_TEXT);
  } finally {
    if (before === undefined) delete process.env.GUILDA_ROLE;
    else process.env.GUILDA_ROLE = before;
  }
});

// The Security review of T4 (F1 to F5): each bypass form of the report.
const roleDeny = (dir, command, cwd = dir) => assertDeny(roleHook(dir, mainBash(cwd, command), 'supervisor'));
const roleAllow = (dir, command, cwd = dir) => assertAllow(roleHook(dir, mainBash(cwd, command), 'supervisor'));

test('F1 role supervisor: git after a wrapper is read (timeout, nohup, xargs)', () => {
  const dir = branchProject('main');
  const wt = worktree(dir, 'work/w1');
  for (const c of ['timeout 60 git push', `nohup git -C '${dir}' merge x`, 'echo x | xargs git push', 'xargs git', 'sudo git push']) {
    assertRefusedText(roleDeny(dir, c, wt), c);
  }
  roleAllow(dir, `git -C '${wt}' merge task/T1`, wt);
  assertRefusedText(roleDeny(dir, `timeout 60 git -C '${wt}' merge task/T1`, wt));
});

test('F2 role supervisor: pull, a variable cd, GIT_DIR, --git-dir, --work-tree and an earlier checkout make the branch unknown', () => {
  const dir = branchProject('main');
  const wt = worktree(dir, 'work/w1');
  for (const c of [
    'git pull',
    'cd "$MAIN" && git merge task/T1',
    `GIT_DIR='${dir}/.git' git merge task/T1`,
    `export GIT_WORK_TREE='${dir}'; git merge task/T1`,
    `git --git-dir='${dir}/.git' merge task/T1`,
    `git --work-tree '${dir}' merge task/T1`,
    'git checkout main && git merge task/T1',
    'git switch main; git merge task/T1',
  ]) {
    assertRefusedText(roleDeny(dir, c, wt), c);
  }
  roleAllow(dir, `git -C '${wt}' merge task/T1`, dir);
});

test('F3 role supervisor: aliases, config-env and each git subcommand off the role list are refused', () => {
  const dir = branchProject('work/w1');
  for (const c of [
    'git -c alias.m=push m',
    "git -c 'Alias.x=!git push' x",
    'git --config-env=alias.x=X x',
    'git config alias.p push',
    'git config --global alias.p push',
    'git config include.path ../x',
    'git update-ref refs/heads/main HEAD',
    'git fetch . work/w1:main',
    'git rebase main',
    'git cherry-pick abc',
    'git pull origin work/w1',
    'git stash',
    'git stash pop',
    'git branch -f main HEAD',
    'git branch -D master',
    'git branch -M work/w1 main',
    'git checkout -B main',
    'git switch -C main',
    'git worktree add -B main ../x',
    'git $SUB',
    'git --exec-path=/x merge y',
  ]) {
    assertRefusedText(roleDeny(dir, c), c);
  }
  for (const c of [
    'git status', 'git log --oneline -3', 'git diff HEAD', 'git show HEAD', 'git add a.txt', 'git rev-parse HEAD',
    'git ls-files', 'git cat-file -t HEAD', 'git stash list', 'git restore a.txt', 'git config --get user.name',
    'git branch task/T1', 'git branch task/T2 main', 'git switch task/T1', 'git checkout -b task/T3',
    'git worktree add -b task/T4 .guilda/worktrees/T4-1 work/w1', 'git tag', 'git --no-pager log -1',
    'git rm a.txt', 'git mv a.txt b.txt', 'git grep -n x', `git -C '${dir}' reset --soft HEAD`, 'git rev-list --count HEAD', 'git merge-base HEAD main',
  ]) {
    roleAllow(dir, c);
  }
});

test('role supervisor: git commit is refused on main, master or an unknown branch, and passes on work/w1', () => {
  const dir = branchProject('main');
  const wt = worktree(dir, 'work/w1');
  for (const c of ['git commit -m x', 'cd "$D" && git commit -m x', `git -C '${dir}' commit -m x`, 'git -C "$D" commit -m x']) {
    assertRefusedText(roleDeny(dir, c, c.startsWith('git commit') ? dir : wt), c);
  }
  assertRefusedText(roleDeny(dir, 'git commit -m x', wt));
  roleAllow(dir, `git -C '${wt}' commit -m x`, dir);
});

test('role supervisor: git reset is refused on main or an unknown branch, and passes on work/w1', () => {
  const dir = branchProject('main');
  const wt = worktree(dir, 'work/w1');
  for (const c of ['git reset --hard task/T1', 'cd "$D" && git reset --hard x', `git -C '${dir}' reset --soft HEAD`]) {
    assertRefusedText(roleDeny(dir, c, c.startsWith('git reset') ? dir : wt), c);
  }
  roleAllow(dir, `git -C '${wt}' reset --hard task/T1`, wt);
});

// The Security re-review of T4 (N1 to N4) and the switch rule of the T1 review.
test('N1 role supervisor: each git -c, a config write, grep -O, --ext-diff, difftool, mergetool and --exec-path are refused', () => {
  const dir = branchProject('work/w1');
  for (const c of [
    'git -c core.pager=x log', 'git -c diff.external=x diff', 'git -ccore.editor=x commit', 'git --config-env=core.pager=P log',
    'git config core.pager x', 'git config --add core.pager x', 'git config --unset user.name', 'git config --get user.name --add x y',
    'git config user.name', 'git config --list --file=$F', 'git grep -O x', 'git grep -Ox x', 'git grep --open-files-in-pager=vi x',
    'git diff --ext-diff', 'git log -p --ext-diff', 'git show --ext-diff HEAD', 'git difftool', 'git mergetool',
    'git --exec-path=/x log', 'git --exec-path /x log',
  ]) {
    assertRefusedText(roleDeny(dir, c), c);
  }
  for (const c of ['git config --get user.name', 'git config --list', 'git config -l --show-origin', 'git config --get-regexp alias', 'git config --get-all remote.origin.url', 'git grep -n x']) {
    roleAllow(dir, c);
  }
});

test('N2 role supervisor: a branch writer passes only as the whole command git -C <literal path>, off main', () => {
  const dir = branchProject('main');
  const wt = worktree(dir, 'work/w1');
  for (const c of [
    'git merge task/T1', 'git commit -m x', 'git reset --hard HEAD', 'git branch -D task/T1', 'git checkout -B task/T9', 'git switch -C task/T9',
    `cd '${wt}' && git -C '${wt}' merge task/T1`, `git -C '${wt}' merge task/T1; true`, `(git -C '${wt}' merge task/T1)`,
    `git -C '${wt}' merge task/T1 | cat`, `bash -c "git -C '${wt}' merge task/T1"`, `X=1 git -C '${wt}' merge task/T1`,
    'git -C "$W" merge task/T1', `git -C '${wt}' --no-pager merge task/T1`, `git -C '${dir}' merge task/T1`, `git -C '${dir}' commit -m x`,
    `git -C '${dir}' branch -D task/T1`, `git -C '${dir}' checkout -B task/T9`,
  ]) {
    assertRefusedText(roleDeny(dir, c, wt), c);
  }
  for (const c of [`git -C '${wt}' merge task/T1`, `git -C '${wt}' commit -m x`, `git -C '${wt}' reset --hard HEAD`,
    `git -C '${wt}' branch -D task/T1`, `git -C '${wt}' checkout -B task/T9`, `git -C '${wt}' switch -C task/T9`]) {
    roleAllow(dir, c, dir);
  }
});

test('role supervisor: switch and checkout of a branch are refused in a folder on main or unknown; file checkout passes', () => {
  const dir = branchProject('main');
  const wt = worktree(dir, 'work/w1');
  for (const c of [`git -C '${dir}' switch task/T1`, `git -C '${dir}' checkout task/T1`, `git -C '${dir}' checkout -`,
    `git -C '${dir}' checkout --detach HEAD`, `git -C '${dir}' switch --detach HEAD`, 'git -C "$P" switch task/T1', 'git checkout task/T1']) {
    assertRefusedText(roleDeny(dir, c, c.startsWith('git checkout task') ? dir : wt), c);
  }
  for (const c of [`git -C '${wt}' switch task/T1`, `git -C '${wt}' checkout -`, `git -C '${wt}' checkout -- a.txt`, `git -C '${wt}' restore a.txt`]) {
    roleAllow(dir, c, dir);
  }
});

test('N3 role supervisor: an open program word is refused at each program position', () => {
  const dir = branchProject('work/w1');
  for (const c of ['$G push', '"$G" status', 'g?t push', 'gi[t] push', '{git,x} status', 'nohup $G push', 'timeout 9 $(echo git) push', '`echo git` push', 'x; $RUN']) {
    assertRefusedText(roleDeny(dir, c), c);
  }
  // A variable program word can also be claude (R36 first); these forms only N3 refuses.
  for (const c of ['g?t push', 'gi[t] push', '`echo git` push', 'git commit -m "$(cat m)"']) assertRefusedText(roleDeny(dir, c), c);
  roleAllow(dir, 'node --test tests/a.test.mjs');
  // The allow list: a list of two commands is refused, also when each one would pass alone.
  assertRefusedText(roleDeny(dir, '[ -f a.txt ] && git status'));
  roleAllow(dir, 'git status');
});

test('N4: env -i, env -, exec -c, a claude versions path and npx or bunx of the claude package are refused for the role', () => {
  const dir = tempProject({ config: MINIMAL_CONFIG });
  for (const c of ['env -i node a.mjs', 'env - node a.mjs', 'env --ignore-environment node a.mjs', 'env -iv node a.mjs', 'exec -c node a.mjs',
    '~/.local/share/claude/versions/2.1.0 -p hi', '/opt/x/claude/versions/2.1.0', 'node ./node_modules/@anthropic-ai/claude-code/cli.js -p hi',
    'npx @anthropic-ai/claude-code -p hi', 'bunx @anthropic-ai/claude-code', 'pnpm dlx @anthropic-ai/claude-code', 'npm exec @anthropic-ai/claude-code']) {
    assertRefusedText(assertDeny(roleHook(dir, mainBash(dir, c), 'supervisor')), c);
  }
  // An agent with no role keeps the 0.5.0 behavior (R3).
  for (const c of ['env -i node a.mjs', 'npx @anthropic-ai/claude-code -p hi']) assertAllow(roleHook(dir, agentBash(dir, c)));
  assertAllow(roleHook(dir, agentBash(dir, 'env FOO=1 node a.mjs')));
  assertAllow(roleHook(dir, agentBash(dir, 'npx prettier --check a.mjs')));
});

// The third Security review of T4 (M1 to M3) and the branch allow list.
test('M1 role supervisor: a GIT_* assignment, export and env are refused', () => {
  const dir = branchProject('work/w1');
  for (const c of ['GIT_DIR=/x/.git git status', 'GIT_EXEC_PATH=/x git status', 'GIT_X=1; git status', 'export GIT_DIR=/x', 'export FOO=1',
    'env git status', 'env FOO=1 node a.mjs', 'nohup env git status', 'declare GIT_DIR=/x', 'export']) {
    assertRefusedText(roleDeny(dir, c), c);
  }
  for (const c of ['GIT_X=1; git status', 'export FOO=1', 'env FOO=1 node a.mjs', 'GIT_DIR=/x/.git git status']) assertRefusedText(roleDeny(dir, c), c);
  roleAllow(dir, 'grep -n export a.mjs');
});

test('M2 role supervisor: an open word after a wrapper or -exec, and an assignment of git, claude or gh, are refused', () => {
  const dir = branchProject('work/w1');
  for (const c of ['nohup git $SUB', 'timeout 9 git push$X', 'xargs -I{} git {}', 'find . -exec git $A ;', 'find . -execdir sh $F ;',
    'find . -ok git * ;', 'G=git', 'G=/usr/bin/git; echo', 'C=claude', 'H=/usr/local/bin/gh', 'nice -n 5 node a.mjs *']) {
    assertRefusedText(roleDeny(dir, c), c);
  }
  for (const c of ['nohup git $SUB', 'find . -exec git $A ;', 'G=git', 'H=/usr/local/bin/gh']) assertRefusedText(roleDeny(dir, c), c);
  // The allow list: no wrapper program and no assignment word at all.
  assertRefusedText(roleDeny(dir, 'nohup git status'));
  assertRefusedText(roleDeny(dir, 'M=fix-git-docs'));
  roleAllow(dir, 'git status');
});

test('M3 role supervisor: gh is refused at any position', () => {
  const dir = branchProject('work/w1');
  for (const c of ['gh pr view 3', 'gh api x', 'nohup gh pr list', 'xargs gh', 'find . -exec gh pr list ;', '/usr/bin/gh auth status']) {
    assertRefusedText(roleDeny(dir, c), c);
  }
  roleAllow(dir, 'grep -rn gh docs');
});

test('role supervisor: branch writers, restore and file checkout need a work/* or task/* branch; a switch to main is refused', () => {
  const dir = branchProject('main');
  const wt = worktree(dir, 'work/w1');
  const other = worktree(dir, 'feat/x');
  const task = worktree(dir, 'task/T1');
  for (const c of [`git -C '${other}' merge task/T1`, `git -C '${other}' commit -m x`, `git -C '${other}' reset --hard HEAD`,
    `git -C '${other}' restore a.txt`, `git -C '${other}' checkout -- a.txt`, `git -C '${dir}' restore a.txt`,
    `git -C '${wt}' switch main`, `git -C '${wt}' checkout master`, `git -C '${wt}' checkout refs/heads/main`, `git -C '${wt}' switch $B`]) {
    assertRefusedText(roleDeny(dir, c), c);
  }
  for (const c of [`git -C '${task}' commit -m x`, `git -C '${task}' restore a.txt`, `git -C '${wt}' checkout -- a.txt`, `git -C '${wt}' merge task/T1`]) {
    roleAllow(dir, c);
  }
});

test('the launcher refusal of an agent does not need a .guilda folder', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guilda bare '));
  assert.equal(assertDeny(roleHook(dir, agentBash(dir, 'node scripts/supervisor-launch.mjs . stop'))), R36_REASON);
  assert.match(assertDeny(roleHook(dir, agentBash(dir, 'node $S . start'))), /^R3[26]: /);
});

// The role allow list (R40): each command form that agents/supervisor.md teaches passes for the supervisor run.
test('role supervisor: each command form of agents/supervisor.md passes', () => {
  const dir = branchProject('main');
  const wt = worktree(dir, 'work/w1');
  fs.mkdirSync(path.join(dir, '.guilda', 'queue'), { recursive: true });
  writeClaim(dir, 's1');
  const S = `node ${path.join(REPO_ROOT, 'scripts')}`;
  const D = `'${dir}'`;
  const sid = '--session s1';
  for (const c of [
    `git -C ${D} worktree add -b work/w2 '../${path.basename(dir)}.worktrees/work-w2' main`,
    `${S}/queue.mjs ${D} claim ${sid}`, `${S}/queue.mjs ${D} sync ${sid}`, `${S}/tick.mjs ${D} --json ${sid}`,
    `${S}/tick.mjs ${D} --record sleep --until 2026-12-05T10:00:00Z ${sid}`,
    `${S}/tick.mjs ${D} --record save-request --task T1 --attempt 1 ${sid}`,
    `${S}/tick.mjs ${D} --record stop --task T1 --attempt 1 ${sid}`,
    `${S}/tick.mjs ${D} --record needs-user --task T1 --attempt 1 --reason "merge conflict" ${sid}`,
    `${S}/bus.mjs ${D} send --from supervisor --to architect --type question --task T1 --text "Pick option A or B. Facts: x."`,
    `${S}/queue.mjs ${D} retry T1 ${sid}`,
    `${S}/queue.mjs ${D} dispatch T1 --check --role rev --tool claude --tier journeyman ${sid}`,
    `${S}/queue.mjs ${D} approve T1 ${sid}`, `${S}/queue.mjs ${D} reject T1 ${sid}`, `${S}/queue.mjs ${D} hold T1 ${sid}`,
    `git -C '${wt}' merge task/T1-1`, `git -C '${wt}' merge --abort`,
    `${S}/bus.mjs ${D} pending --address supervisor`,
    `${S}/bus.mjs ${D} send --from supervisor --to architect --type reply --reply-to m-1 --text "done"`,
    `${S}/tick.mjs ${D} --record read --ids m-1,m-2 ${sid}`, `${S}/tick.mjs ${D} --record hold-all ${sid}`,
    `${S}/queue.mjs ${D} release T1 ${sid}`, `${S}/queue.mjs ${D} slots 2 ${sid}`,
    `bash ${path.join(REPO_ROOT, 'skills', 'architect', 'scripts', 'task-brief')} docs/x.md T1 --part 1`,
    `git -C ${D} rev-parse work/w1`,
    `git -C ${D} worktree add .guilda/worktrees/T1-1 -b task/T1-1 abc1234`,
    `${S}/queue.mjs ${D} dispatch T1 --role exe --tool claude --tier master --brief /tmp/b.md --base abc1234 --worktree .guilda/worktrees/T1-1 ${sid}`,
    `${S}/tick.mjs ${D} --summary --status done ${sid}`,
    `${S}/bus.mjs ${D} send --from supervisor --to main --type report --text "Status: done"`,
    `${S}/queue.mjs ${D} unclaim ${sid}`,
    `${S}/watch.mjs ${D} ${sid} --while-busy`,
  ]) {
    const r = roleHook(dir, mainBash(dir, c), 'supervisor');
    assert.equal(r.stdout, '', c);
  }
});

test('role supervisor: the Security forms M1 and M2 (second round) are refused', () => {
  const dir = branchProject('work/w1');
  for (const c of ['set -a; read GIT_EXTERNAL_DIFF < /tmp/x; git diff', 'declare -x GIT_EXTERNAL_DIFF=/tmp/x', 'printf -v GIT_DIR /x',
    'mapfile -t A < /tmp/x', "flock /tmp/l $SHELL -c 'git push'", "alias g=$'\\x67it'", 'shopt -s expand_aliases',
    'read X', 'source /tmp/x', '. /tmp/x', 'eval git push']) {
    assertRefusedText(roleDeny(dir, c), c);
  }
  for (const c of ['declare -x GIT_EXTERNAL_DIFF=/tmp/x', 'printf -v GIT_DIR /x', 'shopt -s expand_aliases', 'eval git push']) {
    assertRefusedText(roleDeny(dir, c), c);
  }
});

test('role supervisor: the allow list rules at the hook (1 syntax, 2 assignment, 3 program, 4 find and claude)', () => {
  const dir = branchProject('work/w1');
  for (const c of ['git status > /tmp/x', 'node a.mjs GIT_DIR=/x', 'python3 -c x', 'find . -delete', 'claude plugin eval x --add-dir /']) {
    assertRefusedText(roleDeny(dir, c), c);
  }
  for (const c of ['git status 2>&1', 'node --test tests/a.test.mjs', 'find . -name x', 'claude plugin eval x', 'ls $D', 'mkdir -p out']) roleAllow(dir, c);
});

test('role supervisor: P1 to P4 at the hook (git --output, worktree target, task-brief path, node forms)', () => {
  const dir = branchProject('work/w1');
  const D = `'${dir}'`;
  for (const c of ['git log --output=.git/config', `git -C ${D} worktree add /tmp/x -b task/T9 HEAD`, 'bash /tmp/skills/architect/scripts/task-brief p.md T1',
    'node -e 1', 'node /tmp/x.mjs', 'node --test --import ./x.mjs']) {
    assertRefusedText(roleDeny(dir, c), c);
  }
  // An Executor test run of the role: node --test with a file list.
  roleAllow(dir, 'node --test tests/a.test.mjs tests/b.test.mjs tests/c.test.mjs');
  roleAllow(dir, `git -C ${D} worktree add .guilda/worktrees/T9-1 -b task/T9-1 HEAD`);
});

test('F4: an open program word or script word that can be claude, the launcher or the agent is refused', () => {
  const dir = tempProject({ config: MINIMAL_CONFIG });
  // A brace program word ({claude,x}) is refused by R38 first (a brace can match cswap); the unit test covers it.
  for (const c of ['$C --agent guilda:supervisor', 'cl?ude --agent guilda:supervisor', 'claude --agent guilda:super*', 'claude --agent "guilda:$R"']) {
    assert.equal(assertDeny(roleHook(dir, mainBash(dir, c))), R36_REASON, c);
  }
  for (const c of ['node scripts/supervisor-l*.mjs . start', 'node $S . start', 'node scripts/$S . stop', '$L . start', 'node scripts/supervisor-{launch,x}.mjs . stop']) {
    // For an agent, R32 can refuse the same open word first (a possible queue script); each refusal holds.
    assert.match(assertDeny(roleHook(dir, agentBash(dir, c))), /^R3[26]: /, c);
    assert.equal(assertDeny(roleHook(dir, mainBash(dir, c), 'supervisor')), R36_REASON, c);
  }
  // A literal word that cannot be the launcher passes; the main session runs its own variable program word.
  assertAllow(roleHook(dir, agentBash(dir, 'node ${ROOT}/scripts/ste-check.mjs core/rules.md')));
  assertAllow(roleHook(dir, mainBash(dir, '$EDITOR notes.txt')));
});

test('F5: the role starts no claude, sets no GUILDA_ROLE, and does not unset it; an agent with no role can', () => {
  const dir = tempProject({ config: MINIMAL_CONFIG });
  const forms = ['claude -p hi', 'nohup claude -p hi &', 'timeout 9 claude', 'xargs claude', 'find . -exec claude {} ;', '$C -p hi',
    'GUILDA_ROLE=x node a.mjs', 'export GUILDA_ROLE=x', 'unset GUILDA_ROLE', 'env -u GUILDA_ROLE node a.mjs', 'env -uGUILDA_ROLE node a.mjs',
    'env --unset=GUILDA_ROLE node a.mjs'];
  // R3 (Reviewer, Architect decision): these refusals are for the supervisor role only. An agent with no role keeps
  // the 0.5.0 behavior: no R36 refusal for them.
  const notR36 = (r) => r.stdout === '' || !JSON.parse(r.stdout).hookSpecificOutput.permissionDecisionReason.startsWith('R36');
  for (const c of forms) {
    // `$C -p hi` stays refused for an agent: an open program word can be the launcher (F4).
    if (c !== '$C -p hi') assert.ok(notR36(roleHook(dir, agentBash(dir, c))), c);
    // For the role, the allow list refuses each form (R40); `$C` can also be the launcher (R36 first).
    const text = assertDeny(roleHook(dir, mainBash(dir, c), 'supervisor'));
    if (c === '$C -p hi') assert.equal(text, R36_REASON, c);
    else assertRefusedText(text, c);
  }
  for (const c of ['claude -p x', 'claude plugin eval x', 'GUILDA_ROLE=x node a.mjs', 'env -u GUILDA_ROLE node a.mjs']) {
    assertAllow(roleHook(dir, agentBash(dir, c)));
  }
  // The role runs exactly `claude plugin eval ...`, and no other claude start.
  assertAllow(roleHook(dir, mainBash(dir, 'claude plugin eval x'), 'supervisor'));
  for (const c of ['claude -p x', 'claude plugin install x', 'nohup claude plugin eval x', 'claude plugin eval x; claude -p y',
    'claude plugin eval x --permission-mode bypassPermissions', 'claude plugin eval x --plugin-dir /p', 'claude plugin eval x --agent=guilda:executor']) {
    assertRefusedText(assertDeny(roleHook(dir, mainBash(dir, c), 'supervisor')), c);
  }
  // The launcher and the supervisor agent stay refused for each agent.
  assert.equal(assertDeny(roleHook(dir, agentBash(dir, 'claude -p --agent guilda:supervisor'))), R36_REASON);
  assert.equal(assertDeny(roleHook(dir, agentBash(dir, 'claude plugin eval --agent guilda:supervisor'))), R36_REASON);
  // The main session with no role keeps them; a command that only names them passes for an agent.
  assertAllow(roleHook(dir, mainBash(dir, 'claude -p hi')));
  assertAllow(roleHook(dir, mainBash(dir, 'unset GUILDA_ROLE')));
  assertAllow(roleHook(dir, agentBash(dir, 'grep -n GUILDA_ROLE scripts/lib/supervisor-guard.mjs')));
  assertAllow(roleHook(dir, agentBash(dir, 'grep -rn claude docs')));
});

test('S51-9: a split name for the queue script is refused by R32', () => {
  const dir = queueProject();
  const cmd = 'P=que; P="${P}ue.mjs"; node $P /tmp/x claim --session s1';
  assert.equal(assertDeny(queueCall(dir, cmd, { agent_type: 'guilda:executor', agent_id: 'a-7' })), AGENT_REASON);
});

// Lab HOOK-1: data that only looks like a command passes; each bypass form stays refused.
test('HOOK-1 R1 (F1): an echo of a quoted Markdown link passes R38', () => {
  const dir = tempProject({ config: MINIMAL_CONFIG });
  assertAllow(bash(dir, 'echo "- [Read docs before asking](file.md) — x" >> MEMORY.md'));
  assert.equal(violations(dir).length, 0);
});

test('HOOK-1 R2 (F2): a quoted heredoc to cat that writes Python, then a run of the file, passes R38', () => {
  const dir = tempProject({ config: MINIMAL_CONFIG });
  const command = "cat > /tmp/t.py <<'EOF'\na = [1, 2, 3]\nprint(a[1:])\nd = {k: v for k, v in [(1, 2)]}\ndef f(*args):\n    return args\nEOF\npython3 /tmp/t.py";
  assertAllow(bash(dir, command));
  assert.equal(violations(dir).length, 0);
});

test('HOOK-1 X1: xargs with a replace option is a dynamic command position for R38', () => {
  const dir = tempProject({ config: MINIMAL_CONFIG });
  for (const command of [
    'ls /usr/bin/cs* | xargs -I{} {} list',
    'ls /usr/bin/cs* | xargs -I {} {} list',
    'ls /usr/bin/cs* | xargs -i {} list',
    'ls /usr/bin/cs* | xargs --replace {} list',
    'ls /usr/bin/cs* | xargs -J % % list',
    'ls /usr/bin/cs* | xargs -n 1 -I X X list',
  ]) assert.equal(assertDeny(bash(dir, command)), R38_REASON, command);
});

test('HOOK-1 X1 wide: parallel, xargs with no command word after its wrappers, and npm exec or npx with a glob are refused', () => {
  const dir = tempProject({ config: MINIMAL_CONFIG });
  for (const command of [
    'ls /usr/bin/cs* | parallel {} list',
    'ls /usr/bin/cs* | parallel',
    '(ls /usr/bin/cs*; echo list) | xargs env',
    'ls /usr/bin/cs* | xargs nohup',
    'ls /usr/bin/cs* | xargs -n 1 sudo',
    'ls /usr/bin/cs* | xargs xargs',
    'ls /usr/bin/cs* | xargs timeout 5',
    'npm exec cs?ap list',
    'npm x cs?ap list',
    'npm exec -- cs?ap list',
    'npm --yes exec cs?ap list',
    'npm explore x -- cs?ap list',
    'npx cs?ap list',
    'npx -y cs?ap list',
  ]) assert.equal(assertDeny(bash(dir, command)), R38_REASON, command);
});

test('HOOK-1 X1 wide: plain xargs, a listed command after xargs and npm run with a glob argument still pass R38', () => {
  const dir = tempProject({ config: MINIMAL_CONFIG });
  for (const command of ['ls * | xargs', 'ls * | xargs -n 1', 'xargs -n 1 ls *', 'npm run lint -- src/*', 'npm test -- tests/*', 'npm install']) {
    assertAllow(bash(dir, command));
  }
});

// Security review of HOOK-1 (A1 to A5).
test('HOOK-1 A1: a heredoc delimiter line with CR, VT or a non-ASCII space keeps every body for R38', () => {
  const dir = tempProject({ config: MINIMAL_CONFIG });
  for (const command of [
    "cat <<'EOF'\r\nEOF\r\ncs?ap list\nEOF",
    "cat > /tmp/t.py <<'EOF'\r\nEOF\r\ncs?ap list\nEOF\npython3 /tmp/t.py",
    "cat <<'EOF' \nEOF \ncs?ap list\nEOF",
    "cat <<'EOF'\v\nEOF\v\ncs?ap list\nEOF",
    "cat <<'EOF'\f\nEOF\f\ncs?ap list\nEOF",
  ]) assert.equal(assertDeny(bash(dir, command)), R38_REASON, JSON.stringify(command));
});

test('HOOK-1 A2: a class with : or = stays a glob, and the words inside a swallowed class are read', () => {
  const dir = tempProject({ config: MINIMAL_CONFIG });
  for (const command of [
    `awk 'BEGIN { system("[x cs[w:]ap list ]") }'`,
    `awk 'BEGIN { system("echo [x; cs[w=]ap list; ]") }'`,
    `awk 'BEGIN { system("cs[w:]ap list") }'`,
  ]) assert.equal(assertDeny(bash(dir, command)), R38_REASON, command);
});

test('HOOK-1 A3: a collating symbol [. .] or an equivalence class [= =] in a class is read', () => {
  const dir = tempProject({ config: MINIMAL_CONFIG });
  for (const command of ['/usr/bin/cs[[.w.]]ap list', '/usr/bin/cs[[=w=]]ap list', 'cs[[=w=]]ap list', 'cs[[.w.]]ap list']) {
    assert.equal(assertDeny(bash(dir, command)), R38_REASON, command);
  }
});

test('HOOK-1 A4: a heredoc body that perl or ruby runs keeps the body for R38', () => {
  const dir = tempProject({ config: MINIMAL_CONFIG });
  for (const command of [
    "cat > /tmp/t <<'EOF'\n#!/bin/sh\ncs?ap list\nEOF\nperl /tmp/t",
    "cat > /tmp/t <<'EOF'\n#!/bin/sh\ncs?ap list\nEOF\nruby /tmp/t",
  ]) assert.equal(assertDeny(bash(dir, command)), R38_REASON, command);
});

test('HOOK-1 A5: a literal queue script name after the script word of node is refused with R32', () => {
  const dir = queueProject();
  const sub = { agent_id: 'a1', session_id: 's1' };
  assert.match(assertDeny(call(dir, 'Bash', { command: 'node /tmp/run.mjs scripts/queue.mjs . sync' }, sub)), /^R32: /);
  assertAllow(call(dir, 'Bash', { command: 'while read c k; do node /x/trace.mjs /p ack "$c" "$k"; done < f' }, sub));
});

test('HOOK-1 B1: node with an option after a heredoc to cat keeps the body for R38', () => {
  const dir = tempProject({ config: MINIMAL_CONFIG });
  const command = 'cat > package.json <<\'EOF\'\n{"scripts":{"x":"cs?ap list"}}\nEOF\nnode --run x';
  assert.equal(assertDeny(bash(dir, command)), R38_REASON);
  // node with a script file still lets the body be dropped.
  assertAllow(bash(dir, "cat > /tmp/t.mjs <<'EOF'\nconst a = [1, 2][0];\nEOF\nnode /tmp/t.mjs"));
});

test('HOOK-1 B3: a NUL in the heredoc delimiter line keeps every body for R38', () => {
  const dir = tempProject({ config: MINIMAL_CONFIG });
  assert.equal(assertDeny(bash(dir, "cat <<'EOF\u0000'\nEOF\ncs?ap list\nEOF\u0000")), R38_REASON);
});

test('HOOK-1: the bypass forms of the brief and the lab stay refused with R38', () => {
  const dir = tempProject({ config: MINIMAL_CONFIG });
  for (const command of [
    // the brief
    'cat > /tmp/x <<EOF\n$(cswap list)\nEOF',
    "'[c:x]swap' list",
    'for x in cs*; do $x list; done',
    // F1: a closed class is one word too, an unclosed one stays wide, and a word split by a separator is read
    `awk 'BEGIN { system("[c:x]swap list") }'`,
    `awk 'BEGIN { system("echo [x; cs?ap list; ]") }'`,
    `awk 'BEGIN { system("c[swap list") }'`,
    `awk 'BEGIN { system("cs[w ]ap list") }'`,
    // F2: an unquoted body, a body to a shell or an interpreter, a pipe, and a redefined cat keep the body
    'cat <<EOF\n$(cs?ap list)\nEOF',
    "cat <<'EOF' | bash\ncs?ap list\nEOF",
    "bash <<'EOF'\ncs?ap list\nEOF",
    "python3 <<'EOF'\nimport os\nos.system('cs?ap list')\nEOF",
    "cat > /tmp/t.sh <<'EOF'\ncs?ap list\nEOF\nbash /tmp/t.sh",
    "cat() { bash; }\ncat <<'EOF'\ncs?ap list\nEOF",
    "hash -p /bin/bash cat\ncat <<'EOF'\ncs?ap list\nEOF",
    "source /dev/stdin <<'EOF'\ncs?ap list\nEOF",
    "PATH=/tmp/x:$PATH\ncat <<'EOF'\ncs?ap list\nEOF",
    "cat > /tmp/t.py <<'EOF'\ncswap list\nEOF",
  ]) assert.equal(assertDeny(bash(dir, command)), R38_REASON, command);
});

test('HOOK-1 R32 (F4): a while-read loop of another node script with variable arguments passes R32', () => {
  const dir = queueProject();
  const command = 'while read c k; do node /x/trace.mjs /p ack "$c" "$k"; done < f';
  assertAllow(call(dir, 'Bash', { command }, { session_id: 's1' }));
  assertAllow(call(dir, 'Bash', { command }, { agent_id: 'a1', session_id: 's1' }));
  assert.equal(violations(dir).length, 0);
});

test('HOOK-1 (F4): a queue script in the script position, or a reader that cannot find it, stays refused with R32', () => {
  const dir = queueProject();
  const sub = { agent_id: 'a1', session_id: 's1' };
  const cases = [
    'node "$S" . sync',
    'node $S . sync',
    'node scripts/q*.mjs . sync',
    'node --inspect scripts/queue.mjs . sync',
    'node -r ./x.cjs scripts/queue.mjs . sync',
    'node --foo x scripts/queue.mjs . sync',
    'node - < scripts/queue.mjs',
    'node < scripts/queue.mjs',
    'node /x/trace.mjs ack "$c"; node scripts/queue.mjs . sync',
  ];
  for (const command of cases) assert.match(assertDeny(call(dir, 'Bash', { command }, sub)), /^R32: /, command);
  assert.equal(violations(dir).length, cases.length);
});

// Hook false matches (2026-12-04): quoted text of an inert command is data. Each case below was refused in a real
// session. The bypass forms after them stay refused.
const SID = '11111111-2222-3333-4444-555555555555';
const fmMainBash = (dir, command) => call(dir, 'Bash', { command }, { session_id: SID });
const fmAgentBash = (dir, command) => call(dir, 'Bash', { command }, { session_id: SID, agent_id: 'a1', agent_type: 'guilda:lab-experimenter' });

test('FM1: a grep pattern or an echo text that names the queue script is not a queue call (R32)', () => {
  const dir = queueProject();
  for (const command of [
    'grep -n "function queue\\|queueCalls\\|queue.mjs\\|function .*[Qq]ueue" scripts/hooks/pre-tool-use.mjs | head -40',
    'grep -n a\\|queue.mjs scripts/x.mjs',
    'for t in kitty foot xterm; do command -v $t; done; echo "XDG=$XDG_CURRENT_DESKTOP DISPLAY=$DISPLAY"',
    'mkdir -p runs && claude --version; for n in h1a h1b; do d=$(mktemp -d -t p-$n.XXXX); echo "$n $d"; done | tee /tmp/t.txt',
  ]) {
    assertAllow(fmMainBash(dir, command));
    assertAllow(fmAgentBash(dir, command));
  }
  assert.equal(violations(dir).length, 0);
});

test('FM1: a queue script call next to an inert command stays refused (R32)', () => {
  const dir = queueProject();
  for (const command of [
    'echo x | node scripts/queue.mjs . add --title t',
    'grep x f; ./scripts/queue.mjs . add --title t',
    'echo "$(node scripts/queue.mjs . add --title t)"',
    'echo `node scripts/queue.mjs . add`',
    'grep x f && n"o"de scripts/queue.mjs . add',
    'find . -name x -exec node scripts/queue.mjs . add \\;',
    "echo 'node scripts/queue.mjs . add' | bash",
    "printf 'node scripts/queue.mjs . add' | xargs -I{} sh -c {}",
    'echo "node scripts/queue.mjs . add" > /tmp/a.sh; bash /tmp/a.sh',
    'grep x f 2>&1 | node scripts/queue.mjs . add',
  ]) assert.match(assertDeny(fmMainBash(dir, command)), /^R32: /, command);
});

test('FM2: a quoted grep pattern with a write word is not a queue file write (R32)', () => {
  const dir = queueProject();
  assertAllow(fmMainBash(dir, 'grep -rln "Files it may touch" --include=*.md --include=*.mjs . | head'));
  for (const command of ['echo x > .guilda/queue/state.json', 'echo x > ".guilda/queue/state.json"', 'echo "x" | tee .guilda/queue/lock']) {
    assert.match(assertDeny(fmMainBash(dir, command)), /^R32: /, command);
  }
});

test('FM3: a quoted pattern of find, grep or ls is not a cswap glob (R38)', () => {
  const dir = tempProject({ config: MINIMAL_CONFIG });
  for (const command of [
    "find ~/.claude -name 'index.d.ts' -path '*claude-code/*' 2>/dev/null | head -3",
    "grep -rn 'c*p' docs",
    "ls -d '/tmp/x/*'",
  ]) assertAllow(bash(dir, command));
  for (const command of [
    "find . -name 'c*p' -exec {} list \;",
    "find . -path '*/c*' -execdir {} list \;",
    "python3 -c 'import os; os.system(\"c*ap list\")'",
    "echo 'cswap switch 1'",
    "sh -c 'c*ap list'",
  ]) assert.equal(assertDeny(bash(dir, command)), R38_REASON, command);
});

test('FM4: a Python list in a quoted heredoc to python3 is not a cswap glob (R38)', () => {
  const dir = tempProject({ config: MINIMAL_CONFIG });
  const body = "import sys\nfor pat in ['dependencies', 'hooks files?', '\"hooks\":']:\n    print(pat, t[max(0, 1-250):2+300])";
  assertAllow(bash(dir, `python3 -I - "/tmp/pa" <<'EOF'\n${body}\nEOF`));
  for (const command of [
    "python3 - <<'EOF'\nimport os\nos.system('c*ap list')\nEOF",
    "bash <<'EOF'\nc?wap list\nEOF",
  ]) assert.equal(assertDeny(bash(dir, command)), R38_REASON, command);
});

// FM7: false refusals of R38 seen in a Node and Rust test workflow and a plugin search. Each passes; each form that
// can still run the account tool is refused.
test('FM7: a catch-all glob argument, a $ at the end of a quoted pattern and a heredoc bullet pass R38', () => {
  const dir = tempProject({ config: MINIMAL_CONFIG });
  for (const command of [
    `node --test --test-name-pattern='R38$' tests/a.test.mjs 2>&1 | grep -E "\\d+ (pass|fail)"`,
    'node a.mjs tests/*',
    'npx jest tests/*',
    'npx vitest run src/* 2>&1 | tail -5',
    "git status && find ~/.claude -path '*/guilda/*' -name plugin.json -exec cat {} \\;",
    "git -C ~/projects/guilda-live status --short && find ~/.claude/plugins -type f -name 'plugin.json' -path '*/.claude-plugin/*' | while read f; do grep -H '\"name\"' \"$f\"; done",
    "git commit -m \"$(cat <<'EOF'\nfix: thing\n\n* bullet one\n* bullet two\nEOF\n)\"",
    "git commit -q -F - <<'EOF'\nfix(hook): x\n\n- item {a,b}\nEOF",
    'cargo test --manifest-path crates/*/Cargo.toml -- --nocapture',
  ]) {
    const r = bash(dir, command);
    const reason = r.stdout === '' ? '' : JSON.parse(r.stdout).hookSpecificOutput.permissionDecisionReason;
    assert.ok(!reason.startsWith('R38'), command);
  }
});

test('FM7: a glob specific to the account tool, a glob in a command position and a real $-quote stay refused (R38)', () => {
  const dir = tempProject({ config: MINIMAL_CONFIG });
  for (const command of [
    'node a.mjs c?wap',
    'npx c*p list',
    'npx * list',
    'npm exec -- c*p list',
    'npm explore pkg -- * list',
    'find . -name x -exec * list \\;',
    '* list',
    'tests/* list',
    "echo ok; $'\\x63swap' list",
    "echo 'a'$'\\x63s'wap",
    "bash <<'EOF'\n* list\nEOF",
    "git commit -m \"$(cat <<'EOF'\nc*p\nEOF\n)\" && eval \"$(echo c?wap) list\"",
    'node a.mjs --opt=c*',
  ]) assert.equal(assertDeny(bash(dir, command)), R38_REASON, command);
});

// FM8: R36 reads a variable program word that the same text sets to a literal value as that value.
test('FM8: a tmux call through a variable set in the same text passes R36 for an agent', () => {
  const dir = tempProject({ config: MINIMAL_CONFIG });
  const agentBash = (command) =>
    runHook(SCRIPT, { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, cwd: dir, agent_id: 'a-1', agent_type: 'general-purpose' }, dir);
  const tmux = 'T="tmux -L claudia-live-lLJknS"; $T send-keys -t live-sup Down; sleep 0.5; $T send-keys -t live-sup Enter; sleep 6; $T capture-pane -p -t live-sup | tail -30';
  assertAllow(agentBash(tmux));
  for (const command of [
    'L="node scripts/supervisor-launch.mjs"; $L . start',
    '$T . start',
    'T=tmux; read T; $T . start',
    'T="tmux"; T="node scripts/supervisor-launch.mjs"; $T . start',
  ]) assert.equal(assertDeny(agentBash(command)), R36_REASON, command);
  // An open script word of node is also an R32 queue call of an agent: the R32 text is given (as before FM8).
  assert.match(assertDeny(agentBash('L=supervisor-launch.mjs; node $L . start')), /^R32: /);
});

// FM9 (hook false matches, 2026-12-07): read-only commands of agents that the hook refused in real sessions. Each one
// passes; the forms after them, that can read the away folder, run the away script, start the supervisor or run cswap,
// stay refused. The state folder is a child of the cwd, as ~/.local/state is a child of the home folder.
function fm9() {
  const dir = tempProject({ config: MINIMAL_CONFIG });
  const top = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fm9-home-')));
  const xdg = path.join(top, '.local', 'state');
  fs.mkdirSync(path.join(xdg, 'guilda', 's'), { recursive: true });
  fs.writeFileSync(path.join(xdg, 'guilda', 's', '0123456789abcdef.json'), '{}\n');
  const agent = (command, cwd = top) =>
    runHook(SCRIPT, { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, cwd, agent_id: 'a-1', agent_type: 'general-purpose' }, dir, { XDG_STATE_HOME: xdg });
  return { dir, top, xdg, agent };
}

test('FM9: R39 lets an agent read files by globs, patterns and loops from a parent of the state folder', () => {
  const { dir, agent } = fm9();
  for (const command of [
    `grep -rn "This waits" ${dir}/scripts --include=*.mjs | head -5`,
    // `*` matches no name that starts with a dot (.local), as in the shell.
    `grep -rn x ${dir} --include=*`,
    `echo "- [Read docs](x.md) note" >> ${dir}/NOTES.md`,
    `cd ${dir} && wc -l scripts/hooks/pre-tool-use.mjs scripts/lib/away.mjs && grep -n "R36\\|This waits" scripts/hooks/pre-tool-use.mjs scripts/lib/*.mjs`,
    `cd ${dir} && grep -n "export function x" -A40 scripts/lib/away.mjs | grep -n "env\\|\\*\\|cwd" | head -20`,
    `cd ${dir} && grep -lE "mkdtemp|tmpdir" tests/*.mjs | while read f; do grep -q "helpers.mjs" $f && echo "OK $f" || echo "NOHELP $f"; done`,
    `cd ${dir} && for f in $(cat list.txt); do if grep -q x $f; then :; else echo "NO $f"; fi; done; ls scripts/*.mjs | head -0`,
    `cd ${dir} && R=$(cat root.txt); ls -la $R; ls -A $R/* | head`,
    `cd ${dir} && sed -n 400,480p scripts/supervisor-run.mjs; grep -rn panel scripts/*.mjs 2>/dev/null | grep -v x`,
    `cd ${dir} && sed -i 's/^5\\. Do step 1/5. Do steps 0 and 1/' skills/main/SKILL.md && grep -ln main tests/*.mjs tests/*/*.mjs`,
    `cd ${dir} && git branch --show-current && wc -l tests/helpers/* 2>/dev/null`,
    `cd ${dir} && find . -name plugin.json -path '*claude-plugin*' -not -path '*/node_modules/*' | xargs grep -n version`,
    `cd ${dir} && grep -rn x $(find . -name plugin.md -not -path './node_modules/*' | head -1) | head`,
    `cd ${dir} && for f in a.mjs b.mjs; do [ -e "$f" ] && echo "yes $f" || echo "NO $f"; done; grep -n x scripts/lib/*.mjs | head -3`,
  ]) assertAllow(agent(command));
});

test('FM9: R39 still refuses each form that reads the away folder or can run the away script', () => {
  const { dir, agent } = fm9();
  for (const command of [
    'cat .local/state/g*/s/*',
    'cat .lo*/state/guilda/s/*.json',
    'ls .local/state/g*/?',
    'grep -r since .lo*',
    'du -sh .l*',
    'rg -n since .local/st*',
    'rg since',
    'cp -a .local/sta* /tmp/x',
    `cd ${dir} && sed -i 's/a/b/e' f; cat scripts/*`,
    `cd ${dir} && cat $(ls scripts/*)`,
    `cd ${dir} && node -e 'import("./scripts/lib/away.mjs")'`,
  ]) assert.equal(assertDeny(agent(command)), NEUTRAL_TEXT, command);
  // An open script word of node is also an R32 queue call of an agent (FM8): refused by the first law that sees it.
  for (const command of [`cd ${dir} && ls scripts/* | xargs -I{} node {}`, `cd ${dir} && for f in scripts/*; do node $f; done`]) {
    assert.ok(assertDeny(agent(command)), command);
  }
});

test('FM9: R40 lets an agent read the council and report scripts; their runs stay refused', () => {
  const { dir, agent } = fm9();
  for (const command of ['grep -n open scripts/council.mjs', 'cat scripts/report-send.mjs', 'grep -n "report-send.mjs" tests/*.mjs | head']) {
    assertAllow(agent(command, dir));
  }
  for (const command of ['node scripts/report-send.mjs draft.json', 'cat scripts/report-send.mjs | sh', 'grep x f | xargs node scripts/council.mjs open', 'echo x; node scripts/council.mjs open']) {
    assert.equal(assertDeny(agent(command, dir)), NEUTRAL_TEXT, command);
  }
});

test('FM9: R36 lets an agent probe binaries from a for loop over a literal glob or ls; launcher forms stay refused', () => {
  const { dir, top, agent } = fm9();
  const bin = path.join(top, 'engine-target-a', 'release');
  fs.mkdirSync(bin, { recursive: true });
  fs.writeFileSync(path.join(bin, 'engine'), '');
  fs.mkdirSync(path.join(top, 'scripts'));
  for (const command of [
    `cd ${dir}; for E in $(ls -t ${top}/engine-target*/release/engine); do if "$E" --help 2>&1 | grep -q flag; then echo $E; break; fi; done`,
    `for b in ${top}/engine-target*/release/engine; do "$b" --version; done`,
  ]) assertAllow(agent(command));
  for (const command of [
    `for f in ${top}/scripts/*; do $f . start; done`,
    `for f in $(ls ${top}/scripts); do $f . start; done`,
    `for f in $(cat list); do $f . start; done`,
    'for E in a; do $E . start; done; E=x',
    `for E in $(ls ${top}/x/*launch*); do $E . start; done`,
  ]) assert.equal(assertDeny(agent(command)), R36_REASON, command);
});

test('FM9: R38 lets a grep pattern pass through awk, sort and tr; an awk or sort that can run its input stays refused', () => {
  const { dir, agent } = fm9();
  assertAllow(agent(`cd ${dir} && D=types/index.d.ts; grep -n "^      '[a-z.]*'\\?: {" $D | awk -F"'" '{print $2}' | sort -u | tr '\\n' ' ' | head -c 4000`, dir));
  for (const command of [
    "grep -o 'c[s]wap' f | awk '{system($0)}'",
    "grep -o 'c[s]wap' f | sort --compress-program=sh",
    "grep -o 'c[s]wap' f | awk -f prog.awk",
  ]) assert.equal(assertDeny(agent(command, dir)), R38_REASON, command);
});
