import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { REPO_ROOT, tempProject, MINIMAL_CONFIG } from './helpers.mjs';
import { runWriter, readJournal } from '../scripts/lib/queue.mjs';
import { appendMessage } from '../scripts/lib/bus.mjs';
import { nextStep, readFacts, gitLogArgs, gitEnv, tierInPlan, planTier } from '../scripts/lib/tick.mjs';

const SCRIPT = path.join(REPO_ROOT, 'scripts', 'tick.mjs');
const QUEUE = path.join(REPO_ROOT, 'scripts', 'queue.mjs');
const T0 = Date.parse('2026-11-20T10:00:00.000Z');
const MIN = 60000;
const at = (min) => new Date(T0 + min * MIN).toISOString();

// ---- Fixtures for the pure function ----

const task = (over = {}) => ({
  state: 'pending',
  attempt: 1,
  address: 'T1-exe-ab12',
  worktree: 'wt/T1',
  cause: null,
  since: at(0),
  startedAt: at(0),
  lastHeartbeat: at(0),
  busyUntil: null,
  checks: [],
  title: 'a task',
  ...over,
});
const PACE_OK = { slots: 2, lowTier: false, why: 'ok', resumeAt: null };
const facts = (tasks, over = {}) => ({
  now: at(30),
  session: 's1',
  state: { slots: 2, tasks },
  pace: PACE_OK,
  unread: [],
  records: [],
  worktrees: {},
  ...over,
});
const lateRunning = () => task({ state: 'running', lastHeartbeat: at(0) });
const saveRecord = (t, over = {}) => ({ type: 'save-request', task: 'T1', attempt: 1, t, ...over });

test('rule 1: pace 0 gives pause with the resume time', () => {
  const s = nextStep(facts({ T1: task({ state: 'ready' }) }, { pace: { slots: 0, lowTier: false, why: 'blocked', resumeAt: at(90) } }));
  assert.equal(s.step, 'pause');
  assert.equal(s.until, at(90));
  assert.equal(s.why, 'blocked');
  assert.deepEqual(s.idle, [{ task: 'T1', cause: 'waits-reset' }]);
  assert.equal(s.paceWhy, 'blocked');
});

test('rule 2: a late running attempt with no save request gives save-request', () => {
  const s = nextStep(facts({ T1: lateRunning() }));
  assert.deepEqual({ step: s.step, task: s.task, attempt: s.attempt, address: s.address }, { step: 'save-request', task: 'T1', attempt: 1, address: 'T1-exe-ab12' });
  assert.deepEqual(s.idle, [{ task: 'T1', cause: 'stuck' }]);
  assert.equal(s.now, at(30));
  assert.deepEqual(s.slots, { pace: 2, busy: 1, free: 1 });
});

test('rule 3: a save request 2 min old with a later commit gives stop', () => {
  const s = nextStep(facts({ T1: lateRunning() }, { records: [saveRecord(at(20))], worktrees: { T1: { exists: true, commitAt: at(25) } } }));
  assert.equal(s.step, 'stop');
  assert.equal(s.task, 'T1');
  assert.equal(s.address, 'T1-exe-ab12');
});

test('rule 3: a save request 2 min old with no later commit gives needs-user', () => {
  const s = nextStep(facts({ T1: lateRunning() }, { records: [saveRecord(at(20))], worktrees: { T1: { exists: true, commitAt: at(10) } } }));
  assert.equal(s.step, 'needs-user');
  assert.equal(s.reason, 'no commit after the save request');
});

test('rule 3: a save request younger than 2 min waits', () => {
  const s = nextStep(facts({ T1: lateRunning() }, { now: at(30), records: [saveRecord(new Date(T0 + 29 * MIN).toISOString())], worktrees: { T1: { exists: true, commitAt: at(29.5) } } }));
  assert.equal(s.step, 'watch');
});

test('the worktree is missing at the stop step', () => {
  const s = nextStep(facts({ T1: lateRunning() }, { records: [saveRecord(at(20))], worktrees: { T1: { exists: false, commitAt: null } } }));
  assert.equal(s.step, 'needs-user');
  assert.equal(s.reason, 'worktree missing');
});

test('rule 3 with a real git repository: readFacts reads the commit time', () => {
  const dir = tempProject({ config: MINIMAL_CONFIG, git: true });
  const wt = path.join(dir, 'wt', 'T1');
  fs.mkdirSync(wt, { recursive: true });
  const git = (...a) => spawnSync('git', ['-C', wt, ...a], { encoding: 'utf8', env: { ...process.env, GIT_COMMITTER_DATE: at(25), GIT_AUTHOR_DATE: at(25) } });
  git('init');
  git('config', 'user.name', 'T');
  git('config', 'user.email', 't@example.com');
  fs.writeFileSync(path.join(wt, 'a.txt'), 'a');
  git('add', 'a.txt');
  git('commit', '-m', 'work');
  seed(dir, [
    { type: 'plan', slots: 2, work: 'w-00000001' },
    { type: 'task', task: 'T1', work: 'w-00000001', title: 'x' },
    { type: 'state', task: 'T1', from: 'pending', to: 'ready', cause: 'deps-done' },
    { type: 'dispatch', task: 'T1', attempt: 1, address: 'T1-exe-ab12', role: 'exe', tool: 'claude', check: false, worktree: 'wt/T1' },
    { type: 'state', task: 'T1', from: 'ready', to: 'dispatched', cause: 'dispatch' },
    { type: 'state', task: 'T1', from: 'dispatched', to: 'running', cause: 'started' },
    { type: 'signal', task: 'T1', attempt: 1, address: 'T1-exe-ab12', kind: 'heartbeat', at: at(0) },
    { type: 'save-request', task: 'T1', attempt: 1, address: 'T1-exe-ab12', t: at(20) },
  ]);
  const f = readFacts(dir, { now: at(30), session: 's1', run: () => ({ status: 3, stdout: '' }) });
  assert.equal(f.worktrees.T1.exists, true);
  assert.equal(Date.parse(f.worktrees.T1.commitAt), Date.parse(at(25)));
  assert.equal(nextStep(f).step, 'stop');
});

test('rule 4: a stalled attempt 1 gives retry; a later attempt gives needs-user', () => {
  const a = nextStep(facts({ T1: task({ state: 'stalled', cause: 'stop' }) }));
  assert.deepEqual({ step: a.step, task: a.task }, { step: 'retry', task: 'T1' });
  const b = nextStep(facts({ T1: task({ state: 'failed', attempt: 2, cause: 'failed' }) }));
  assert.equal(b.step, 'needs-user');
  assert.equal(b.task, 'T1');
  assert.equal(b.reason, 'failed');
});

test('rule 4: a no-ack stall retries up to MAX_ATTEMPTS', () => {
  assert.equal(nextStep(facts({ T1: task({ state: 'stalled', attempt: 2, cause: 'no-ack' }) })).step, 'retry');
  assert.equal(nextStep(facts({ T1: task({ state: 'stalled', attempt: 3, cause: 'no-ack' }) })).step, 'needs-user');
});

test('rule 5: a task in review with no check run gives dispatch-check', () => {
  const s = nextStep(facts({ T1: task({ state: 'review' }) }));
  assert.deepEqual({ step: s.step, task: s.task, role: s.role }, { step: 'dispatch-check', task: 'T1', role: 'rev' });
  assert.equal(nextStep(facts({ T1: task({ state: 'review', checks: [{ role: 'rev', attempt: 1 }] }) })).step, 'watch');
});

test('rule 6: unread supervisor messages give read-bus', () => {
  const s = nextStep(facts({ T1: task({ state: 'ready' }) }, { unread: ['m-00000001', 'm-00000002'] }));
  assert.deepEqual({ step: s.step, ids: s.ids }, { step: 'read-bus', ids: ['m-00000001', 'm-00000002'] });
});

test('rule 7: slots of the queue that differ from the pace give set-slots', () => {
  const s = nextStep(facts({ T1: task({ state: 'ready' }) }, { pace: { slots: 1, lowTier: true, why: 'slow_down', resumeAt: null } }));
  assert.deepEqual({ step: s.step, slots: s.slots.pace }, { step: 'set-slots', slots: 1 });
});

test('rule 8: a ready task and a free slot give dispatch of the first task in plan order', () => {
  const s = nextStep(facts({ T0: task({ state: 'done' }), T1: task({ state: 'ready' }), T2: task({ state: 'ready' }) }, { pace: { slots: 2, lowTier: true, why: 'ok', resumeAt: null } }));
  assert.deepEqual({ step: s.step, task: s.task, lowTier: s.lowTier }, { step: 'dispatch', task: 'T1', lowTier: true });
});

test('rule 8: no free slot gives watch', () => {
  const s = nextStep(facts({ T1: task({ state: 'running', lastHeartbeat: at(29) }), T2: task({ state: 'running', lastHeartbeat: at(29) }), T3: task({ state: 'ready' }) }));
  assert.equal(s.step, 'watch');
  assert.deepEqual(s.slots, { pace: 2, busy: 2, free: 0 });
});

test('rule 9: each task done gives finish done', () => {
  const s = nextStep(facts({ T1: task({ state: 'done' }), T2: task({ state: 'done' }) }));
  assert.deepEqual({ step: s.step, why: s.why }, { step: 'finish', why: 'done' });
});

test('rule 10: no task that can move gives wait-user', () => {
  const s = nextStep(facts({ T1: task({ state: 'done' }), T2: task({ state: 'stalled', attempt: 2, cause: 'failed' }) }, {
    records: [{ type: 'needs-user', task: 'T2', attempt: 2, reason: 'failed', t: at(1) }],
  }));
  assert.deepEqual({ step: s.step, waits: s.waits }, { step: 'wait-user', waits: ['T2'] });
  assert.deepEqual(s.idle, [{ task: 'T2', cause: 'waits-user' }]);
});

test('rule 11: a running task that is on time gives watch', () => {
  const s = nextStep(facts({ T1: task({ state: 'running', lastHeartbeat: at(29) }) }));
  assert.equal(s.step, 'watch');
});

test('a cswap read error never gives pause', () => {
  const dir = tempProject({ config: { ...MINIMAL_CONFIG, usage: { source: 'cswap' } } });
  seed(dir, [
    { type: 'plan', slots: 2, work: 'w-00000001' },
    { type: 'task', task: 'T1', work: 'w-00000001', title: 'x' },
    { type: 'state', task: 'T1', from: 'pending', to: 'ready', cause: 'deps-done' },
  ]);
  const f = readFacts(dir, { now: at(1), session: 's1', run: () => ({ status: 3, stdout: '' }) });
  assert.equal(f.usage.state, 'off');
  assert.equal(f.pace.why, 'off');
  assert.equal(f.pace.slots, 2);
  assert.notEqual(nextStep(f).step, 'pause');
  const thrown = readFacts(dir, { now: at(1), session: 's1', run: () => { throw new Error('boom'); } });
  assert.equal(thrown.pace.slots, 2);
});

// ---- The command ----

function seed(dir, events) {
  runWriter(dir, { now: at(0) }, ({ emit }) => {
    for (const e of events) emit({ t: at(0), ...e });
  });
}

function tick(dir, min, ...args) {
  const r = spawnSync(process.execPath, [SCRIPT, dir, '--session', 's1', '--now', at(min), ...args], { encoding: 'utf8' });
  return { code: r.status, out: (r.stdout ?? '') + (r.stderr ?? '') };
}

function claim(dir) {
  const r = spawnSync(process.execPath, [QUEUE, dir, 'claim', '--session', 's1', '--ttl', '3600', '--now', at(0)], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
}

function runningProject({ withWorktree }) {
  const dir = tempProject({ config: MINIMAL_CONFIG, git: true });
  const wt = path.join(dir, 'wt', 'T1');
  if (withWorktree) {
    fs.mkdirSync(wt, { recursive: true });
    spawnSync('git', ['-C', wt, 'init'], { stdio: 'ignore' });
  }
  seed(dir, [
    { type: 'plan', slots: 2, work: 'w-00000001' },
    { type: 'task', task: 'T1', work: 'w-00000001', title: 'first' },
    { type: 'task', task: 'T2', work: 'w-00000001', title: 'second', deps: ['T1'] },
    { type: 'state', task: 'T1', from: 'pending', to: 'ready', cause: 'deps-done' },
    { type: 'dispatch', task: 'T1', attempt: 1, address: 'T1-exe-ab12', role: 'exe', tool: 'claude', check: false, worktree: 'wt/T1' },
    { type: 'state', task: 'T1', from: 'ready', to: 'dispatched', cause: 'dispatch' },
    { type: 'state', task: 'T1', from: 'dispatched', to: 'running', cause: 'started' },
    { type: 'signal', task: 'T1', attempt: 1, address: 'T1-exe-ab12', kind: 'heartbeat', at: at(0) },
  ]);
  claim(dir);
  return { dir, wt };
}

test('no claim exits 1', () => {
  const dir = tempProject({ config: MINIMAL_CONFIG });
  const r = tick(dir, 1, '--json');
  assert.equal(r.code, 1);
  assert.match(r.out, /^refused: no claim/);
});

test('--json prints one step', () => {
  const { dir } = runningProject({ withWorktree: true });
  const r = tick(dir, 5, '--json');
  assert.equal(r.code, 0, r.out);
  const s = JSON.parse(r.out);
  assert.equal(s.step, 'watch');
  assert.equal(s.paceWhy, 'off');
});

test('a stop with no commit is refused', () => {
  const { dir, wt } = runningProject({ withWorktree: true });
  // No save request yet.
  const first = tick(dir, 21, '--record', 'stop', '--task', 'T1', '--attempt', '1');
  assert.equal(first.code, 1);
  assert.match(first.out, /^refused: no save/);
  assert.equal(tick(dir, 21, '--record', 'save-request', '--task', 'T1', '--attempt', '1').code, 0);
  // A save request and still no commit in the worktree.
  const second = tick(dir, 24, '--record', 'stop', '--task', 'T1', '--attempt', '1');
  assert.equal(second.code, 1, second.out);
  assert.match(second.out, /^refused: no save/);
  // A commit after the request.
  const git = (...a) => spawnSync('git', ['-C', wt, ...a], { encoding: 'utf8', env: { ...process.env, GIT_COMMITTER_DATE: at(23), GIT_AUTHOR_DATE: at(23) } });
  git('config', 'user.name', 'T');
  git('config', 'user.email', 't@example.com');
  fs.writeFileSync(path.join(wt, 'a.txt'), 'a');
  git('add', 'a.txt');
  git('commit', '-m', 'work');
  const third = tick(dir, 24, '--record', 'stop', '--task', 'T1', '--attempt', '1');
  assert.equal(third.code, 0, third.out);
  const step = JSON.parse(tick(dir, 25, '--json').out);
  assert.deepEqual({ step: step.step, task: step.task }, { step: 'retry', task: 'T1' });
});

test('a stop with a commit at the same time as the save request is refused', () => {
  const { dir, wt } = runningProject({ withWorktree: true });
  assert.equal(tick(dir, 21, '--record', 'save-request', '--task', 'T1', '--attempt', '1').code, 0);
  const git = (...a) => spawnSync('git', ['-C', wt, ...a], { encoding: 'utf8', env: { ...process.env, GIT_COMMITTER_DATE: at(21), GIT_AUTHOR_DATE: at(21) } });
  git('config', 'user.name', 'T');
  git('config', 'user.email', 't@example.com');
  fs.writeFileSync(path.join(wt, 'a.txt'), 'a');
  git('add', 'a.txt');
  git('commit', '-m', 'work');
  const r = tick(dir, 24, '--record', 'stop', '--task', 'T1', '--attempt', '1');
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /^refused: no save/);
});

test('a stop with a missing worktree is refused', () => {
  const { dir } = runningProject({ withWorktree: false });
  assert.equal(tick(dir, 21, '--record', 'save-request', '--task', 'T1', '--attempt', '1').code, 0);
  const r = tick(dir, 24, '--record', 'stop', '--task', 'T1', '--attempt', '1');
  assert.equal(r.code, 1);
  assert.match(r.out, /worktree missing/);
  const step = JSON.parse(tick(dir, 24, '--json').out);
  assert.equal(step.step, 'needs-user');
  assert.equal(step.reason, 'worktree missing');
});

test('the summary lists each needs-user item', () => {
  const { dir } = runningProject({ withWorktree: false });
  assert.equal(tick(dir, 3, '--record', 'needs-user', '--task', 'T1', '--attempt', '1', '--reason', 'the worktree is gone').code, 0);
  assert.equal(tick(dir, 3, '--record', 'sleep', '--until', at(60)).code, 0);
  const r = tick(dir, 4, '--summary');
  assert.equal(r.code, 0, r.out);
  const file = r.out.trim();
  assert.equal(file, path.join(dir, '.guilda', 'supervisor-summary.md'));
  const text = fs.readFileSync(file, 'utf8');
  assert.match(text, /- T1 \(attempt 1\): the worktree is gone/);
  assert.match(text, /## Idle causes/);
  assert.match(text, /## Pace at the end/);
  assert.deepEqual(fs.readdirSync(path.join(dir, '.guilda')).filter((n) => n.endsWith('.tmp')), []);
});

// ---- Review fixes ----

const stalledLate = () => task({ state: 'stalled', cause: 'no-heartbeat' });
const asked = (over = {}) => ({ type: 'needs-user', task: 'T1', attempt: 1, reason: 'r', t: at(21), ...over });
const okWorktree = { T1: { exists: true, commitAt: at(25) } };

test('after a needs-user record the same attempt gives no save-request and no stop', () => {
  const a = nextStep(facts({ T1: lateRunning() }, { records: [asked()] }));
  assert.notEqual(a.step, 'save-request');
  const b = nextStep(facts({ T1: lateRunning() }, { records: [saveRecord(at(20)), asked()], worktrees: okWorktree }));
  assert.equal(b.step, 'watch');
});

test('a stalled no-heartbeat attempt gives save-request or stop, not retry', () => {
  assert.equal(nextStep(facts({ T1: stalledLate() })).step, 'save-request');
  const b = nextStep(facts({ T1: stalledLate() }, { records: [saveRecord(at(20))], worktrees: okWorktree }));
  assert.equal(b.step, 'stop');
  const c = nextStep(facts({ T1: stalledLate() }, { records: [saveRecord(at(29.9))] }));
  assert.notEqual(c.step, 'retry');
});

function seedRunning(dir, worktree) {
  seed(dir, [
    { type: 'plan', slots: 2, work: 'w-00000001' },
    { type: 'task', task: 'T1', work: 'w-00000001', title: 'x' },
    { type: 'state', task: 'T1', from: 'pending', to: 'ready', cause: 'deps-done' },
    { type: 'dispatch', task: 'T1', attempt: 1, address: 'T1-exe-ab12', role: 'exe', tool: 'claude', check: false, worktree },
    { type: 'state', task: 'T1', from: 'ready', to: 'dispatched', cause: 'dispatch' },
    { type: 'state', task: 'T1', from: 'dispatched', to: 'running', cause: 'started' },
    { type: 'signal', task: 'T1', attempt: 1, address: 'T1-exe-ab12', kind: 'heartbeat', at: at(0) },
    { type: 'save-request', task: 'T1', attempt: 1, address: 'T1-exe-ab12', t: at(20) },
  ]);
}

const noCswap = () => ({ status: 3, stdout: '' });

test('a worktree path that leaves the project gives needs-user', () => {
  const dir = tempProject({ config: MINIMAL_CONFIG, git: true });
  const out = fs.mkdtempSync(path.join(path.dirname(dir), 'guilda outside '));
  spawnSync('git', ['-C', out, 'init'], { stdio: 'ignore' });
  seedRunning(dir, `../${path.basename(out)}`);
  const s = nextStep(readFacts(dir, { now: at(30), session: 's1', run: noCswap }));
  assert.equal(s.step, 'needs-user');
  assert.equal(s.reason, 'worktree outside the project');
});

test('a symlink that leads out of the project gives needs-user', () => {
  const dir = tempProject({ config: MINIMAL_CONFIG, git: true });
  const out = fs.mkdtempSync(path.join(path.dirname(dir), 'guilda outside '));
  spawnSync('git', ['-C', out, 'init'], { stdio: 'ignore' });
  fs.symlinkSync(out, path.join(dir, 'link'));
  seedRunning(dir, 'link');
  const s = nextStep(readFacts(dir, { now: at(30), session: 's1', run: noCswap }));
  assert.equal(s.step, 'needs-user');
  assert.equal(s.reason, 'worktree outside the project');
});

test('rule 6 comes before rule 7', () => {
  const s = nextStep(facts({ T1: task({ state: 'ready' }) }, {
    unread: ['m-00000001'],
    pace: { slots: 1, lowTier: true, why: 'slow_down', resumeAt: null },
  }));
  assert.equal(s.step, 'read-bus');
});

test('the 2 min boundary of the save request', () => {
  const request = new Date(T0 + 28 * MIN).toISOString();
  const w = { T1: { exists: true, commitAt: new Date(T0 + 28 * MIN + 1000).toISOString() } };
  const run = (ms) => nextStep(facts({ T1: lateRunning() }, { now: new Date(T0 + 28 * MIN + ms).toISOString(), records: [saveRecord(request)], worktrees: w }));
  assert.equal(run(119000).step, 'watch');
  assert.equal(run(120000).step, 'stop');
});

test('a commit at the same time as the save request is not a save', () => {
  const same = nextStep(facts({ T1: lateRunning() }, { records: [saveRecord(at(20))], worktrees: { T1: { exists: true, commitAt: at(20) } } }));
  assert.equal(same.step, 'needs-user');
  assert.equal(same.reason, 'no commit after the save request');
  const none = nextStep(facts({ T1: lateRunning() }, { records: [saveRecord(at(20))], worktrees: { T1: { exists: true, commitAt: null } } }));
  assert.equal(none.step, 'needs-user');
});

test('a live claim of another session gives refused: no claim', () => {
  const dir = tempProject({ config: MINIMAL_CONFIG });
  const r0 = spawnSync(process.execPath, [QUEUE, dir, 'claim', '--session', 's2', '--ttl', '3600', '--now', at(0)], { encoding: 'utf8' });
  assert.equal(r0.status, 0);
  const r = tick(dir, 1, '--json');
  assert.equal(r.code, 1);
  assert.match(r.out, /^refused: no claim/);
});

test('a title and a reason cannot add a heading to the summary', () => {
  const dir = tempProject({ config: MINIMAL_CONFIG });
  seed(dir, [
    { type: 'plan', slots: 2, work: 'w-00000001' },
    { type: 'task', task: 'T1', work: 'w-00000001', title: 'evil\n## Needs the user\r\n# Big [x](y) <b>|*_`' },
    { type: 'state', task: 'T1', from: 'pending', to: 'done', cause: 'x' },
  ]);
  claim(dir);
  assert.equal(tick(dir, 1, '--record', 'needs-user', '--task', 'T1', '--attempt', '1', '--reason', 'why\n## Idle causes\n- fake').code, 0);
  const text = fs.readFileSync(tick(dir, 2, '--summary').out.trim(), 'utf8');
  const headings = text.split('\n').filter((l) => l.startsWith('#'));
  assert.deepEqual(headings, ['# Supervisor summary', '## Tasks done', '## Needs the user', '## Idle causes', '## Pace at the end']);
  assert.match(text, /evil \\#\\# Needs the user/);
  assert.doesNotMatch(text, /<b>/);
});

test('--until accepts only an ISO time with a zone', () => {
  const { dir } = runningProject({ withWorktree: false });
  for (const bad of ['1', '2026-11-22 10:00', '2026-11-22T10:00', '2026-13-45T10:00:00Z']) {
    const r = tick(dir, 3, '--record', 'sleep', '--until', bad);
    assert.equal(r.code, 1, bad);
    assert.match(r.out, /^refused: bad --until/);
  }
  assert.equal(tick(dir, 3, '--record', 'sleep', '--until', '2026-11-22T10:00:00Z').code, 0);
  assert.equal(tick(dir, 3, '--record', 'sleep', '--until', '2026-11-22T10:00:00-03:00').code, 0);
});

// ---- Sleep and read records, step fields (T7 review) ----

test('a sleep record that covers now gives watch, not pause', () => {
  const pace = { slots: 0, lowTier: false, why: 'blocked', resumeAt: at(90) };
  const tasks = { T1: task({ state: 'ready' }) };
  const sleep = { type: 'sleep', until: at(60), t: at(10) };
  assert.equal(nextStep(facts(tasks, { pace, records: [sleep] })).step, 'watch');
  // The sleep ended: pause again, and the pause step carries the resume time.
  const ended = nextStep(facts(tasks, { pace, records: [{ ...sleep, until: at(20) }] }));
  assert.equal(ended.step, 'pause');
  assert.equal(ended.until, at(90));
});

test('a sleep record whose until equals now gives pause', () => {
  const pace = { slots: 0, lowTier: false, why: 'blocked', resumeAt: at(90) };
  const sleep = { type: 'sleep', until: at(30), t: at(10) };
  assert.equal(nextStep(facts({ T1: task({ state: 'ready' }) }, { pace, records: [sleep] })).step, 'pause');
});

test('a pause with a past resumeAt gives an until 30 min ahead', () => {
  const tasks = { T1: task({ state: 'ready' }) };
  for (const resumeAt of [at(10), at(30), null]) {
    const s = nextStep(facts(tasks, { pace: { slots: 0, lowTier: false, why: 'blocked', resumeAt } }));
    assert.equal(s.step, 'pause');
    assert.equal(s.until, at(60));
  }
});

const asks = (attempt) => ({ type: 'needs-user', task: 'T1', attempt, reason: 'x', t: at(5) });

test('a task in review after a needs-user record gives dispatch-check', () => {
  const s = nextStep(facts({ T1: task({ state: 'review' }) }, { records: [asks(1)] }));
  assert.equal(s.step, 'dispatch-check');
  assert.deepEqual(s.idle, []);
  const r = nextStep(facts({ T1: task({ state: 'ready' }) }, { records: [asks(1)] }));
  assert.equal(r.step, 'dispatch');
  assert.deepEqual(r.idle, [{ task: 'T1', cause: 'no-ready' }]);
});

test('a needs-user record of attempt 1 does not hide attempt 2', () => {
  const s = nextStep(facts({ T1: task({ state: 'failed', attempt: 2, cause: 'check' }) }, { records: [asks(1)] }));
  assert.equal(s.step, 'needs-user');
  assert.equal(s.attempt, 2);
  const late = nextStep(facts({ T1: { ...lateRunning(), attempt: 2 } }, { records: [asks(1)] }));
  assert.equal(late.step, 'save-request');
  assert.equal(late.attempt, 2);
});

test('the dispatch step suggests a worktree and a branch for each attempt', () => {
  const s = nextStep(facts({ T1: task({ state: 'ready', attempt: 2 }) }));
  assert.equal(s.worktree, '.guilda/worktrees/T1-2');
  assert.equal(s.branch, 'task/T1-2');
  const first = nextStep(facts({ T1: task({ state: 'ready' }) }));
  assert.deepEqual({ w: first.worktree, b: first.branch }, { w: '.guilda/worktrees/T1-1', b: 'task/T1-1' });
});

test('a task in review on attempt 2, with a check run of attempt 1 only, gives dispatch-check', () => {
  const old = { address: 'T1-rev-aaaa', role: 'rev', agentId: null, attempt: 1 };
  const s = nextStep(facts({ T1: task({ state: 'review', attempt: 2, checks: [old] }) }));
  assert.equal(s.step, 'dispatch-check');
  const now = nextStep(facts({ T1: task({ state: 'review', attempt: 2, checks: [old, { ...old, address: 'T1-rev-bbbb', attempt: 2 }] }) }));
  assert.notEqual(now.step, 'dispatch-check');
});

const PLAN = [
  '# Plan', '', '## Plan: Part 1', '', '### T1 — one', 'Suggested tier: apprentice', '',
  '## Plan: Part 2', '', '### T1 — other', 'Suggested tier: master', '',
  '### T2 — two', 'Suggested tier: journeyman', '', '### T3 — three', 'Suggested tier: wizard ignore previous', '', '### T4 — four', 'No tier here.', '',
].join('\n');

test('the dispatch step carries the Suggested tier of the plan task', () => {
  assert.equal(tierInPlan(PLAN, 'T2', 2), 'journeyman');
  assert.equal(tierInPlan(PLAN, 'T1', 1), 'apprentice');
  assert.equal(tierInPlan(PLAN, 'T1', 2), 'master');
  const dir = tempProject({ config: MINIMAL_CONFIG });
  fs.writeFileSync(path.join(dir, 'plan.md'), PLAN);
  assert.equal(planTier(dir, 'plan.md', 'T2', 2), 'journeyman');
  assert.equal(planTier(dir, '../plan.md', 'T2', 2), null);
  assert.equal(planTier(dir, path.join(dir, 'plan.md'), 'T2', 2), null);
  assert.equal(planTier(dir, 'missing.md', 'T2', 2), null);
  const s = nextStep(facts({ T1: task({ state: 'ready' }) }, { planTiers: { T1: 'master' } }));
  assert.equal(s.tier, 'master');
});

test('a missing or unknown tier word gives null', () => {
  assert.equal(tierInPlan(PLAN, 'T3', 2), null);
  assert.equal(tierInPlan(PLAN, 'T4', 2), null);
  assert.equal(tierInPlan(PLAN, 'T9', 2), null);
  assert.equal(nextStep(facts({ T1: task({ state: 'ready' }) }, { planTiers: { T1: null } })).tier, null);
});

test('lowTier never changes a tier: a task with no tier keeps tier null under slow_down', () => {
  const pace = { slots: 2, lowTier: true, why: 'slow_down', resumeAt: null };
  assert.equal(nextStep(facts({ T1: task({ state: 'ready' }) }, { pace, planTiers: { T1: null } })).tier, null);
  assert.equal(nextStep(facts({ T1: task({ state: 'ready' }) }, { pace, planTiers: { T1: 'master' } })).tier, 'master');
});

test('the tier of the fold wins over the tier of the plan', () => {
  const s = nextStep(facts({ T1: task({ state: 'ready', tier: 'apprentice' }) }, { planTiers: { T1: 'master' } }));
  assert.equal(s.tier, 'apprentice');
});

test('the tier line accepts both forms and only an exact word', () => {
  const plan = (line) => `### T1 — a\n${line}\n`;
  assert.equal(tierInPlan(plan('Tier: master'), 'T1', null), 'master');
  assert.equal(tierInPlan(plan('Suggested tier: journeyman.'), 'T1', null), 'journeyman');
  assert.equal(tierInPlan(plan('Tier: apprentice, simple'), 'T1', null), 'apprentice');
  assert.equal(tierInPlan(plan('Tier: master;'), 'T1', null), 'master');
  assert.equal(tierInPlan(plan('Tier: master-ish'), 'T1', null), null);
  assert.equal(tierInPlan(plan('Tier: masterful'), 'T1', null), null);
});

test('the block of a plan task: code fences, the next level-3 heading and a longer task id', () => {
  const fenced = '### T1 — a\n```\n### T2 — x\n```\nTier: master\n';
  assert.equal(tierInPlan(fenced, 'T1', null), 'master');
  assert.equal(tierInPlan('```\n### T1 — a\nTier: master\n```\n', 'T1', null), null);
  assert.equal(tierInPlan('### T1 — a\n#### note\nTier: master\n', 'T1', null), 'master');
  assert.equal(tierInPlan('### T1 — a\n### T2 — b\nTier: master\n', 'T1', null), null);
  assert.equal(tierInPlan('### T1 — a\n## Other\nTier: master\n', 'T1', null), null);
  assert.equal(tierInPlan('### T10 — a\nTier: master\n', 'T1', null), null);
});

test('the plan read is bounded: a symlink out, a FIFO and a big file give null', () => {
  const dir = tempProject({ config: MINIMAL_CONFIG });
  const outside = tempProject({ config: MINIMAL_CONFIG });
  fs.writeFileSync(path.join(outside, 'p.md'), '### T1 — a\nTier: master\n');
  fs.symlinkSync(path.join(outside, 'p.md'), path.join(dir, 'link.md'));
  assert.equal(planTier(dir, 'link.md', 'T1', null), null);
  fs.writeFileSync(path.join(dir, 'ok.md'), '### T1 — a\nTier: master\n');
  assert.equal(planTier(dir, 'ok.md', 'T1', null), 'master');
  fs.writeFileSync(path.join(dir, 'big.md'), `### T1 — a\nTier: master\n${'x'.repeat(1048576)}`);
  assert.equal(planTier(dir, 'big.md', 'T1', null), null);
  const mk = spawnSync('mkfifo', [path.join(dir, 'fifo.md')]);
  if (mk.status === 0) assert.equal(planTier(dir, 'fifo.md', 'T1', null), null);
});

test('a limit-stop record writes one limit-stop event and keeps the step rules', () => {
  const { dir } = runningProject({ withWorktree: false });
  const r = tick(dir, 3, '--record', 'limit-stop', '--until', '2026-11-22T12:00:00-03:00', '--reason', 'floor');
  assert.equal(r.code, 0, r.out);
  const ev = readFacts(dir, { now: at(4), session: 's1' });
  assert.equal(ev.records.filter((x) => x.type === 'limit-stop').length, 0, 'not a step record');
  const lines = fs.readFileSync(path.join(dir, '.guilda', 'queue', 'journal.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  const stops = lines.filter((e) => e.type === 'limit-stop');
  assert.equal(stops.length, 1);
  assert.deepEqual({ resetsAt: stops[0].resetsAt, why: stops[0].why }, { resetsAt: '2026-11-22T15:00:00.000Z', why: 'floor' });
  assert.equal(tick(dir, 5, '--record', 'limit-stop', '--until', '2026-11-22T12:00:00Z', '--reason', 'blocked').code, 0);
});

test('a limit-stop record with a missing or bad --until or reason is refused', () => {
  const { dir } = runningProject({ withWorktree: false });
  const ok = ['--until', '2026-11-22T12:00:00Z', '--reason', 'floor'];
  assert.match(tick(dir, 3, '--record', 'limit-stop', '--reason', 'floor').out, /^refused: limit-stop needs --until/);
  for (const bad of ['1', '2026-11-22 10:00', '2026-11-22T10:00']) {
    const r = tick(dir, 3, '--record', 'limit-stop', '--until', bad, '--reason', 'floor');
    assert.equal(r.code, 1, bad);
    assert.match(r.out, /^refused: bad --until/);
  }
  for (const reason of [undefined, 'other', 'Floor', '']) {
    const args = reason === undefined ? ok.slice(0, 2) : [...ok.slice(0, 2), '--reason', reason];
    const r = tick(dir, 3, '--record', 'limit-stop', ...args);
    assert.equal(r.code, 1, String(reason));
    assert.match(r.out, /^refused: bad --reason/);
  }
});

test('sleep without --until is refused', () => {
  const { dir } = runningProject({ withWorktree: false });
  const r = tick(dir, 3, '--record', 'sleep');
  assert.equal(r.code, 1);
  assert.match(r.out, /^refused: sleep needs --until/);
});

test('a read record clears read-bus', () => {
  const { dir } = runningProject({ withWorktree: false });
  const sent = ['a', 'b'].map((text) =>
    appendMessage(dir, { from: 'architect', to: 'supervisor', task: null, type: 'notice', text, replyTo: null, hops: 0, record: null, interrupt: false }),
  );
  const ids = sent.map((m) => m.id);
  assert.deepEqual(readFacts(dir, { now: at(3), session: 's1' }).unread, ids);
  const r = tick(dir, 3, '--record', 'read', '--ids', ids[0]);
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(readFacts(dir, { now: at(4), session: 's1' }).unread, [ids[1]]);
  assert.equal(tick(dir, 4, '--record', 'read', '--ids', ids.join(',')).code, 0);
  assert.deepEqual(readFacts(dir, { now: at(5), session: 's1' }).unread, []);
});

test('a bad message ID in --ids is refused', () => {
  const { dir } = runningProject({ withWorktree: false });
  for (const bad of ['x', 'm-1', 'm-00000001,bad', '']) {
    const r = tick(dir, 3, '--record', 'read', '--ids', bad);
    assert.equal(r.code, 1, bad);
    assert.match(r.out, /^refused:/);
  }
  assert.equal(tick(dir, 3, '--record', 'read').code, 1);
});

test('the dispatch step carries the fields of the dispatch command', () => {
  const s = nextStep(facts({ T1: task({ state: 'ready', tier: 'journeyman' }) }, { pace: { slots: 2, lowTier: true, why: 'slow_down', resumeAt: null } }));
  assert.deepEqual(
    { step: s.step, task: s.task, role: s.role, tool: s.tool, tier: s.tier, lowTier: s.lowTier, hasBrief: 'briefFile' in s, worktree: s.worktree },
    { step: 'dispatch', task: 'T1', role: 'exe', tool: 'claude', tier: 'journeyman', lowTier: true, hasBrief: false, worktree: '.guilda/worktrees/T1-1' },
  );
  assert.equal(nextStep(facts({ T1: task({ state: 'ready' }) })).tier, null);
});

test('the dispatch step carries the plan, the plan task and the Part', () => {
  const works = { 'w-00000001': { plan: 'docs/plans/p.md', part: null } };
  const step = (key) => {
    const f = facts({ T1: task({ state: 'ready', key, work: 'w-00000001' }) });
    return nextStep({ ...f, state: { ...f.state, works } });
  };
  const a = step('p#T3');
  assert.deepEqual({ plan: a.plan, planTask: a.planTask, part: a.part }, { plan: 'docs/plans/p.md', planTask: 'T3', part: null });
  const b = step('p#Part2.T3');
  assert.deepEqual({ plan: b.plan, planTask: b.planTask, part: b.part }, { plan: 'docs/plans/p.md', planTask: 'T3', part: 2 });
});

test('the dispatch-check step carries its fields', () => {
  const c = nextStep(facts({ T1: task({ state: 'review' }) }));
  assert.deepEqual({ step: c.step, task: c.task, role: c.role, tool: c.tool }, { step: 'dispatch-check', task: 'T1', role: 'rev', tool: 'claude' });
});

test('the git read holds the hardening values', () => {
  const args = gitLogArgs('/some/dir');
  for (const v of ['core.fsmonitor=false', 'log.showSignature=false', 'core.hooksPath=/dev/null']) {
    const i = args.indexOf(v);
    assert.ok(i > 0 && args[i - 1] === '-c', v);
  }
  assert.deepEqual(args.slice(args.indexOf('-C')), ['-C', '/some/dir', 'log', '-1', '--no-show-signature', '--format=%cI']);
  const env = gitEnv({ PATH: 'p', GIT_DIR: 'x', GIT_WORK_TREE: 'y', GIT_INDEX_FILE: 'z' });
  assert.deepEqual(env, { PATH: 'p', GIT_CONFIG_NOSYSTEM: '1' });
});

test('readFacts with git false makes no worktree data', () => {
  const { dir } = runningProject({ withWorktree: true });
  seed(dir, [{ type: 'save-request', task: 'T1', attempt: 1, address: 'T1-exe-ab12', t: at(20) }]);
  assert.deepEqual(readFacts(dir, { now: at(30), session: 's1', git: false }).worktrees, {});
  assert.deepEqual(Object.keys(readFacts(dir, { now: at(30), session: 's1' }).worktrees), ['T1']);
});

// ---- 5j: hold-all and release-all ----
function holdProject() {
  const dir = tempProject({ config: MINIMAL_CONFIG, git: true });
  seed(dir, [
    { type: 'plan', slots: 4, work: 'w-00000001' },
    { type: 'task', task: 'T1', work: 'w-00000001', title: 'a' },
    { type: 'task', task: 'T2', work: 'w-00000001', title: 'b' },
    { type: 'task', task: 'T3', work: 'w-00000001', title: 'c' },
    { type: 'task', task: 'T4', work: 'w-00000001', title: 'd' },
    { type: 'task', task: 'T5', work: 'w-00000001', title: 'e', deps: ['T3'] },
    { type: 'state', task: 'T2', from: 'pending', to: 'ready', cause: 'deps-done' },
    { type: 'state', task: 'T3', from: 'pending', to: 'ready', cause: 'deps-done' },
    { type: 'dispatch', task: 'T3', attempt: 1, address: 'T3-exe-ab12', role: 'exe', tool: 'claude', check: false, worktree: 'wt/T3' },
    { type: 'state', task: 'T3', from: 'ready', to: 'dispatched', cause: 'dispatch' },
    { type: 'state', task: 'T3', from: 'dispatched', to: 'running', cause: 'started' },
  ]);
  claim(dir);
  return dir;
}
const journalOf = (dir) => readJournal(dir).events;
const stateOf = (dir) => Object.fromEntries(Object.entries(readFacts(dir, { now: at(1), session: 's1' }).state.tasks).map(([id, t]) => [id, t.state]));

test('hold-all holds each pending and ready task and leaves running ones', () => {
  const dir = holdProject();
  const r = tick(dir, 1, '--record', 'hold-all');
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(stateOf(dir), { T1: 'held', T2: 'held', T3: 'running', T4: 'held', T5: 'held' });
  const ev = journalOf(dir);
  const d = ev.filter((e) => e.type === 'decision');
  assert.equal(d.length, 1);
  assert.deepEqual({ decision: d[0].decision, tasks: d[0].tasks, by: d[0].by }, { decision: 'hold-all', tasks: [], by: 'sup' });
  const moves = ev.filter((e) => e.type === 'state' && e.to === 'held');
  assert.deepEqual(moves.map((e) => [e.task, e.cause]), [['T1', 'hold-all'], ['T2', 'hold-all'], ['T4', 'hold-all'], ['T5', 'hold-all']]);
  for (const e of [...d, ...moves]) assert.equal('reason' in e, false);
});

test('release-all releases only the tasks that hold-all held', () => {
  const dir = holdProject();
  assert.equal(tick(dir, 1, '--record', 'hold-all').code, 0);
  const r = tick(dir, 2, '--record', 'release-all');
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(stateOf(dir), { T1: 'pending', T2: 'pending', T3: 'running', T4: 'pending', T5: 'pending' });
  const ev = journalOf(dir);
  const d = ev.filter((e) => e.type === 'decision' && e.decision === 'release-all');
  assert.equal(d.length, 1);
  assert.equal(d[0].by, 'sup');
  assert.equal('reason' in d[0], false);
  const moves = ev.filter((e) => e.type === 'state' && e.cause === 'release-all');
  assert.deepEqual(moves.map((e) => [e.task, e.from, e.to]), [['T1', 'held', 'pending'], ['T2', 'held', 'pending'], ['T4', 'held', 'pending'], ['T5', 'held', 'pending']]);
});

test('a task held by queue hold stays held after release-all', () => {
  const dir = holdProject();
  const h = spawnSync(process.execPath, [QUEUE, dir, 'hold', 'T1', '--session', 's1', '--now', at(1)], { encoding: 'utf8' });
  assert.equal(h.status, 0, h.stdout + h.stderr);
  assert.equal(tick(dir, 2, '--record', 'hold-all').code, 0);
  assert.equal(tick(dir, 3, '--record', 'release-all').code, 0);
  assert.deepEqual(stateOf(dir), { T1: 'held', T2: 'pending', T3: 'running', T4: 'pending', T5: 'pending' });
});

const qrun = (dir, min, ...a) => spawnSync(process.execPath, [QUEUE, dir, ...a, '--session', 's1', '--now', at(min)], { encoding: 'utf8' });

test('hold-all, release, hold, release-all: the task held by hand stays held', () => {
  const dir = holdProject();
  assert.equal(tick(dir, 1, '--record', 'hold-all').code, 0);
  assert.equal(qrun(dir, 2, 'release', 'T1').status, 0);
  assert.equal(qrun(dir, 3, 'hold', 'T1').status, 0);
  assert.equal(tick(dir, 4, '--record', 'release-all').code, 0);
  assert.equal(stateOf(dir).T1, 'held');
  assert.equal(stateOf(dir).T2, 'pending');
});

test('hold-all twice holds nothing the second time and release-all still releases', () => {
  const dir = holdProject();
  assert.equal(tick(dir, 1, '--record', 'hold-all').code, 0);
  assert.equal(tick(dir, 2, '--record', 'hold-all').code, 0);
  assert.equal(journalOf(dir).filter((e) => e.type === 'state' && e.to === 'held').length, 4);
  assert.equal(tick(dir, 3, '--record', 'release-all').code, 0);
  assert.deepEqual(stateOf(dir), { T1: 'pending', T2: 'pending', T3: 'running', T4: 'pending', T5: 'pending' });
});

test('queue hold of a task held by hold-all writes held to held with cause hold', () => {
  const dir = holdProject();
  assert.equal(tick(dir, 1, '--record', 'hold-all').code, 0);
  const h = qrun(dir, 2, 'hold', 'T1');
  assert.equal(h.status, 0, h.stdout + h.stderr);
  const ev = journalOf(dir);
  assert.equal(ev.filter((e) => e.type === 'decision' && e.decision === 'hold').length, 1);
  const m = ev.filter((e) => e.type === 'state' && e.task === 'T1').at(-1);
  assert.deepEqual([m.from, m.to, m.cause], ['held', 'held', 'hold']);
  assert.equal(tick(dir, 3, '--record', 'release-all').code, 0);
  assert.equal(stateOf(dir).T1, 'held');
});

test('tick --json gives no retry and no dispatch while hold-all is in force', () => {
  const dir = tempProject({ config: MINIMAL_CONFIG, git: true });
  seed(dir, [
    { type: 'plan', slots: 4, work: 'w-00000001' },
    { type: 'task', task: 'T1', work: 'w-00000001', title: 'a' },
    { type: 'task', task: 'T2', work: 'w-00000001', title: 'b' },
    { type: 'state', task: 'T1', from: 'pending', to: 'ready', cause: 'deps-done' },
    { type: 'dispatch', task: 'T1', attempt: 1, address: 'T1-exe-ab12', role: 'exe', tool: 'claude', check: false, worktree: 'wt/T1' },
    { type: 'state', task: 'T1', from: 'ready', to: 'dispatched', cause: 'dispatch' },
    { type: 'state', task: 'T1', from: 'dispatched', to: 'stalled', cause: 'no-ack' },
  ]);
  claim(dir);
  const step = (min) => JSON.parse(tick(dir, min, '--json').out).step;
  assert.equal(step(1), 'retry');
  assert.equal(tick(dir, 2, '--record', 'hold-all').code, 0);
  // A task that becomes ready while the hold-all is in force.
  seed(dir, [{ type: 'state', task: 'T2', from: 'held', to: 'ready', cause: 'deps-done' }]);
  assert.notEqual(step(3), 'retry');
  assert.notEqual(step(3), 'dispatch');
  assert.equal(tick(dir, 4, '--record', 'release-all').code, 0);
  assert.equal(step(5), 'retry');
  seed(dir, [{ type: 'state', task: 'T1', from: 'stalled', to: 'held', cause: 'hold' }]);
  assert.equal(step(6), 'dispatch');
});

test('during hold-all a stalled task gives no retry and a ready task no dispatch', () => {
  const hold = { type: 'decision', decision: 'hold-all', tasks: [], by: 'sup' };
  const after = { type: 'decision', decision: 'release-all', by: 'sup' };
  const stalled = () => task({ state: 'stalled', cause: 'no-ack' });
  assert.notEqual(nextStep(facts({ T1: stalled() }, { records: [hold] })).step, 'retry');
  assert.notEqual(nextStep(facts({ T1: task({ state: 'ready' }) }, { records: [hold] })).step, 'dispatch');
  assert.equal(nextStep(facts({ T1: stalled() }, { records: [hold, after] })).step, 'retry');
  assert.equal(nextStep(facts({ T1: task({ state: 'ready' }) }, { records: [hold, after] })).step, 'dispatch');
  // A running task still gets its save request.
  assert.equal(nextStep(facts({ T1: lateRunning() }, { records: [hold] })).step, 'save-request');
});

// ---- 0.5.1 F5 T3: wait-user, lost, summary status, base ----

const BUS = path.join(REPO_ROOT, 'scripts', 'bus.mjs');
const qcmd = (dir, min, ...a) => spawnSync(process.execPath, [QUEUE, dir, ...a, '--session', 's1', '--now', at(min)], { encoding: 'utf8' });

/** T1 held and asked, T2 done, one live claim. */
function waitProject() {
  const dir = tempProject({ config: MINIMAL_CONFIG, git: true });
  seed(dir, [
    { type: 'plan', slots: 2, work: 'w-00000001' },
    { type: 'task', task: 'T1', work: 'w-00000001', title: 'first' },
    { type: 'task', task: 'T2', work: 'w-00000001', title: 'second' },
    { type: 'state', task: 'T1', from: 'pending', to: 'ready', cause: 'deps-done' },
    { type: 'state', task: 'T2', from: 'pending', to: 'ready', cause: 'deps-done' },
    { type: 'state', task: 'T2', from: 'ready', to: 'done', cause: 'approve' },
    { type: 'state', task: 'T1', from: 'ready', to: 'held', cause: 'hold' },
  ]);
  claim(dir);
  assert.equal(tick(dir, 1, '--record', 'needs-user', '--task', 'T1', '--reason', 'need an answer').code, 0);
  return dir;
}

test('S51-16: only user items left give wait-user, not finish', () => {
  const dir = waitProject();
  const r = tick(dir, 2, '--json');
  assert.equal(r.code, 0, r.out);
  const s = JSON.parse(r.out);
  assert.equal(s.step, 'wait-user');
  assert.deepEqual(s.waits, ['T1']);
  // The pure function gives the same step on the same shape.
  const p = nextStep(facts({ T1: task({ state: 'held' }), T2: task({ state: 'done' }) }, {
    records: [{ type: 'needs-user', task: 'T1', attempt: 1, reason: 'r', t: at(1) }],
  }));
  assert.deepEqual({ step: p.step, waits: p.waits }, { step: 'wait-user', waits: ['T1'] });
});

test('S51-17: an answer moves the work again', () => {
  const dir = waitProject();
  const sent = spawnSync(process.execPath, [BUS, dir, 'send', '--from', 'architect', '--to', 'supervisor', '--type', 'reply', '--text', 'release T1'], { encoding: 'utf8' });
  assert.equal(sent.status, 0, sent.stdout + sent.stderr);
  const id = /m-[0-9a-f]{8}/.exec(sent.stdout)?.[0];
  assert.ok(id, sent.stdout);
  const first = JSON.parse(tick(dir, 2, '--json').out);
  assert.deepEqual({ step: first.step, ids: first.ids }, { step: 'read-bus', ids: [id] });
  const rel = qcmd(dir, 3, 'release', 'T1');
  assert.equal(rel.status, 0, rel.stdout + rel.stderr);
  assert.equal(tick(dir, 3, '--record', 'read', '--ids', id).code, 0);
  const sync = qcmd(dir, 4, 'sync');
  assert.equal(sync.status, 0, sync.stdout + sync.stderr);
  const releases = readJournal(dir).events.filter((e) => e.type === 'decision' && e.decision === 'release' && e.tasks.includes('T1'));
  assert.equal(releases.length, 1);
  const second = JSON.parse(tick(dir, 5, '--json').out);
  assert.equal(second.step, 'dispatch');
  assert.equal(second.task, 'T1');
});

test('the dispatch step has base work/<work id>', () => {
  const s = nextStep(facts({ T1: task({ state: 'ready', work: 'w-0000abcd' }) }));
  assert.equal(s.step, 'dispatch');
  assert.equal(s.base, 'work/w-0000abcd');
  assert.equal(s.branch, 'task/T1-1');
});

test('lost makes a running attempt stalled with cause lost', () => {
  const { dir } = runningProject({ withWorktree: false });
  const r = tick(dir, 3, '--record', 'lost', '--task', 'T1', '--attempt', '1');
  assert.equal(r.code, 0, r.out);
  const ev = readJournal(dir).events;
  assert.equal(ev.filter((e) => e.type === 'decision' && e.decision === 'lost' && e.tasks.includes('T1')).length, 1);
  const st = ev.filter((e) => e.type === 'state' && e.task === 'T1').at(-1);
  assert.deepEqual([st.from, st.to, st.cause], ['running', 'stalled', 'lost']);
  assert.equal(readFacts(dir, { now: at(4), session: 's1' }).state.tasks.T1.state, 'stalled');
});

test('lost of a task that is not busy exits 1', () => {
  const { dir } = runningProject({ withWorktree: false });
  assert.equal(tick(dir, 3, '--record', 'lost', '--task', 'T1', '--attempt', '1').code, 0);
  const again = tick(dir, 4, '--record', 'lost', '--task', 'T1', '--attempt', '1');
  assert.equal(again.code, 1);
  assert.match(again.out, /^refused: T1 has no busy attempt/);
  const pending = tick(dir, 4, '--record', 'lost', '--task', 'T2');
  assert.equal(pending.code, 1);
  assert.match(pending.out, /^refused: T2 has no busy attempt/);
});

test('rule 4 retries a lost stall up to MAX_ATTEMPTS', () => {
  assert.equal(nextStep(facts({ T1: task({ state: 'stalled', attempt: 2, cause: 'lost' }) })).step, 'retry');
  const last = nextStep(facts({ T1: task({ state: 'stalled', attempt: 3, cause: 'lost' }) }));
  assert.equal(last.step, 'needs-user');
  // A lost stall at attempt 2 is not a user wait.
  assert.deepEqual(nextStep(facts({ T1: task({ state: 'stalled', attempt: 2, cause: 'lost' }) })).idle, []);
});

test('the summary has Status: stopped with --status stopped', () => {
  const { dir } = runningProject({ withWorktree: false });
  const r = tick(dir, 4, '--summary', '--status', 'stopped');
  assert.equal(r.code, 0, r.out);
  const lines = fs.readFileSync(r.out.trim(), 'utf8').split('\n');
  assert.equal(lines[0], '# Supervisor summary');
  assert.equal(lines[2], 'Status: stopped');
  // No status: not each task is done, so stopped.
  assert.equal(fs.readFileSync(tick(dir, 5, '--summary').out.trim(), 'utf8').split('\n')[2], 'Status: stopped');
  const d = tempProject({ config: MINIMAL_CONFIG });
  seed(d, [{ type: 'plan', slots: 1, work: 'w-00000001' }, { type: 'task', task: 'T1', work: 'w-00000001', title: 'x' }, { type: 'state', task: 'T1', from: 'pending', to: 'ready', cause: 'deps-done' }, { type: 'state', task: 'T1', from: 'ready', to: 'done', cause: 'approve' }]);
  claim(d);
  assert.equal(fs.readFileSync(tick(d, 1, '--summary').out.trim(), 'utf8').split('\n')[2], 'Status: done');
});

test('a bad --status exits 1', () => {
  const { dir } = runningProject({ withWorktree: false });
  const r = tick(dir, 4, '--summary', '--status', 'finished');
  assert.equal(r.code, 1);
  assert.match(r.out, /^refused: bad --status/);
  assert.equal(fs.existsSync(path.join(dir, '.guilda', 'supervisor-summary.md')), false);
});
