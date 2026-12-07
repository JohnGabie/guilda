import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { REPO_ROOT } from './helpers.mjs';

const read = (name) => fs.readFileSync(path.join(REPO_ROOT, name), 'utf8');

const readmeSupervisor = () => {
  const text = read('README.md');
  const start = text.indexOf('## The supervisor');
  assert.ok(start >= 0, 'README has the supervisor section');
  const next = text.indexOf('\n## ', start + 5);
  return text.slice(start, next === -1 ? undefined : next);
};

test('README: the Architect starts the supervisor with start --auto', () => {
  const s = readmeSupervisor();
  assert.match(s, /supervisor-launch\.mjs/);
  assert.match(s, /start --auto/);
  assert.match(s, /next session after a restart of the machine/);
});

test('README: supervisor.autoStart turns the automatic start off', () => {
  const s = readmeSupervisor();
  assert.match(s, /supervisor\.autoStart/);
  assert.match(s, /default `true`/);
});

test('README: the user can run start, stop and status', () => {
  const s = readmeSupervisor();
  for (const word of ['start', 'stop', 'status']) assert.match(s, new RegExp('`' + word + '`'));
});

test('README: the floor is a pause and the supervisor waits for the user items', () => {
  const s = readmeSupervisor();
  assert.match(s, /floor is a pause/);
  assert.match(s, /goes on after the reset/);
  assert.match(s, /only items for you are left, it waits/);
});

test('README: the supervisor ends only when no work is left', () => {
  const s = readmeSupervisor();
  assert.match(s, /ends only when no work is left/);
  assert.match(s, /\.guilda\/supervisor-summary\.md/);
  assert.match(s, /one message to the main session/);
  assert.match(s, /never merges into `main`, tags or pushes/);
  assert.match(s, /Nothing starts at boot/);
});

test('README: the old text is gone', () => {
  const s = readmeSupervisor();
  assert.doesNotMatch(s, /Only you start it/);
  assert.doesNotMatch(s, /stops at the 5% floor/);
});

test('README: the supervisor reads the budget by itself and sets the agent count; off turns it off', () => {
  const s = readmeSupervisor();
  assert.match(s, /reads the `cswap` budget by itself when `cswap` is installed/);
  assert.match(s, /`can_speed_up` gives 3 agents, `ok` 2, and `slow_down` 1\. No advice changes the tier of a task\./);
  assert.match(s, /`blocked` or the 5% floor/);
  assert.match(s, /pauses until a reset/);
  assert.match(s, /`"usage": \{ "source": "off" \}`/);
  assert.match(s, /With no `cswap`, the budget control is off/);
});

test('README: the usage source default is auto, by a decision of the user, with the terms note', () => {
  const text = read('README.md');
  assert.doesNotMatch(text, /The usage source is `off` by default/);
  assert.match(text, /The usage source is `auto` by default/);
  assert.match(text, /changes the decision U5-1/);
  assert.match(text, /"assume ordinary, individual usage of Claude Code"/);
});

test('CHANGELOG: the auto usage source and the U5-1 change', () => {
  const text = read('CHANGELOG.md');
  const start = text.indexOf('## [0.5.1]');
  const next = text.indexOf('\n## [', start + 5);
  const u = text.slice(start, next === -1 ? undefined : next);
  assert.match(u, /`usage\.source` `auto`/);
  assert.match(u, /U5-1/);
});

test('README: the work worktree and the manual merge', () => {
  const s = readmeSupervisor();
  assert.match(s, /does not switch your checkout/);
  assert.match(s, /`\.\.\/<repo>\.worktrees\/work-<work id>`/);
  assert.match(s, /branch `work\/<work id>`/);
  assert.match(s, /You merge `work\/<work id>` by hand/);
  assert.match(s, /`\.guilda\/` state stays in the project folder/);
});

test('CHANGELOG: R36 and the version exception', () => {
  const text = read('CHANGELOG.md');
  const start = text.indexOf('## [0.5.1]');
  const next = text.indexOf('\n## [', start + 5);
  const u = text.slice(start, next === -1 ? undefined : next);
  assert.match(u, /R36/);
  assert.match(u, /D15 G5, D38 and D18/);
  assert.match(u, /The version stays 0\.5\.1 by a decision of the user, as an exception to the version rule: R36 changes meaning\./);
  assert.match(u, /inbox-wait\.mjs/);
  assert.match(u, /R40/);
  assert.match(u, /supervisor-launch\.mjs/);
});
