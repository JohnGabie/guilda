import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { REPO_ROOT, tempProject, MINIMAL_CONFIG } from './helpers.mjs';
import { awayGuard } from '../scripts/lib/away.mjs';
import { roleAction } from '../scripts/lib/supervisor-guard.mjs';

// 0.5.3-RUN: a project declares the commands that the agents of a supervisor run may use (supervisor.runCommands).
delete process.env.GUILDA_ROLE;
process.env.XDG_STATE_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'guilda-rc-state-'));
const ROLE = { GUILDA_ROLE: 'supervisor' };
const CHECK = path.join(REPO_ROOT, 'scripts', 'config-check.mjs');
const ENTRIES = ['scripts/dev/node-test.sh', 'claude plugin validate'];

const project = (runCommands) =>
  fs.realpathSync(tempProject({ config: runCommands === undefined ? MINIMAL_CONFIG : { ...MINIMAL_CONFIG, supervisor: { runCommands } }, git: true }));
const bash = (dir, command) => ({ hook_event_name: 'PreToolUse', session_id: 's-main', cwd: dir, tool_name: 'Bash', tool_input: { command }, agent_id: 'a-1', agent_type: 'guilda:executor' });
const refusal = (dir, command) => awayGuard(dir, bash(dir, command), ROLE)?.refusal ?? null;

test('a prefix of runCommands lets the simple command pass for the role', () => {
  const dir = project(ENTRIES);
  for (const c of ['scripts/dev/node-test.sh', './scripts/dev/node-test.sh --x', `'${dir}/scripts/dev/node-test.sh' a b`, 'claude plugin validate .', 'mktemp -d']) {
    assert.equal(refusal(dir, c), null, c);
  }
});

test('a command that is not one simple command with the prefix is refused', () => {
  const dir = project(ENTRIES);
  for (const c of [
    'scripts/dev/node-test.sh; rm x',
    'scripts/dev/node-test.sh | sh',
    'scripts/dev/node-test.sh && ls',
    'scripts/dev/node-test.sh $(id)',
    'scripts/dev/node-test.sh > out',
    'claude plugin install x',
    'claude plugin',
    'scripts/dev/other.sh',
    'git diff --output=f',
  ]) {
    assert.notEqual(refusal(dir, c), null, c);
  }
});

test('with no runCommands key the old behavior holds', () => {
  const dir = project(undefined);
  for (const c of ['scripts/dev/node-test.sh', 'claude plugin validate .']) assert.notEqual(refusal(dir, c), null, c);
  assert.equal(refusal(dir, 'mktemp -d'), null);
});

test('a bad entry is ignored and the good entry still works', () => {
  const dir = project(['a; b', 7, '../x', 'scripts/dev/node-test.sh']);
  assert.equal(refusal(dir, 'scripts/dev/node-test.sh'), null);
  assert.notEqual(refusal(dir, 'a'), null);
  assert.notEqual(refusal(dir, '../x'), null);
});

test('a prefix of git, node or find opens nothing: the role git rules stay', () => {
  const dir = project(['git', 'git push', 'node']);
  assert.notEqual(roleAction('git push origin main', dir), null);
  assert.notEqual(roleAction('node -e 1', dir), null);
});

test('the refusal reasons name runCommands, and git diff --output names the stdout form', () => {
  const dir = project(ENTRIES);
  assert.match(refusal(dir, 'python3 x'), /the Architect can add its command prefix to supervisor\.runCommands in \.guilda\/config\.json/);
  assert.match(refusal(dir, 'git diff --output=f'), /print the diff to stdout, or use the review-package script/);
});

test('config-check reports a bad runCommands entry, a non-string and more than 20', () => {
  const check = (value) => {
    const dir = tempProject({ config: { ...MINIMAL_CONFIG, supervisor: { runCommands: value } } });
    const r = spawnSync(process.execPath, [CHECK, dir], { encoding: 'utf8' });
    return { code: r.status, out: r.stdout };
  };
  assert.deepEqual(check(ENTRIES), { code: 0, out: 'ok\n' });
  for (const bad of [['a; b'], [7], Array.from({ length: 21 }, (_, i) => `cmd${i}`), 'x', ['a | b'], ['$X']]) {
    const r = check(bad);
    assert.equal(r.code, 1, JSON.stringify(bad));
    assert.match(r.out, /supervisor\.runCommands/);
  }
  assert.equal(check(Array.from({ length: 20 }, (_, i) => `cmd${i}`)).code, 0);
});
