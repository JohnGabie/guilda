import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { REPO_ROOT, tempProject, MINIMAL_CONFIG } from './helpers.mjs';
import { runWriter, readClaim } from '../scripts/lib/queue.mjs';
import { readRecords, appendRecord, procStart, liveRun, readRun } from '../scripts/lib/supervisor-state.mjs';

const LAUNCHER = path.join(REPO_ROOT, 'scripts', 'supervisor-launch.mjs');
const STUB = path.join(REPO_ROOT, 'tests', 'fixtures', 'supervisor-run', 'claude-stub.mjs');
const FAKE = path.join(REPO_ROOT, 'tests', 'fixtures', 'supervisor-launch', 'fake-wrapper.mjs');
const TIMEOUT = 60000;
const TICK_MS = '500';
const WORK = 'w-0000000b';
const OLD_RUN = 'r-20261205T090000Z-0a0b0c';
const ARCHITECT_SESSION = 'architect-s1';
const STARTED = /^started (r-[0-9]{8}T[0-9]{6}Z-[0-9a-f]{6}) pid ([0-9]+)\n$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const nowIso = () => new Date().toISOString();
const claimCmd = ['queue', 'claim', '--session', '{session}'];

/** The queue events that put each task of `tasks` ({ T1: 'done', ... }) in its state, attempt 1. Null: no event. */
function taskEvents(tasks) {
  if (tasks === null) return [];
  const ev = [{ type: 'plan', slots: 2, work: WORK }];
  Object.keys(tasks).forEach((id) => ev.push({ type: 'task', task: id, work: WORK, title: id }));
  Object.entries(tasks).forEach(([id, to], i) => {
    const address = `${id}-exe-00a${i}`;
    const go = (from, next, cause) => ev.push({ type: 'state', task: id, from, to: next, cause });
    go('pending', 'ready', 'deps-done');
    if (to === 'ready') return;
    ev.push({ type: 'dispatch', task: id, attempt: 1, address, role: 'exe', tool: 'claude', check: false, worktree: `wt/${id}` });
    go('ready', 'dispatched', 'dispatch');
    go('dispatched', 'running', 'started');
    go('running', 'review', 'done');
    go('review', 'done', 'approve');
  });
  return ev;
}

/** PATH with the stub folder first, and with no folder that has a real `claude`. */
function stubPath(bin) {
  const rest = String(process.env.PATH ?? '')
    .split(path.delimiter)
    .filter((d) => d !== '' && !fs.existsSync(path.join(d, 'claude')));
  return [bin, ...rest].join(path.delimiter);
}

/** A test project with a queue and a stub `claude` on PATH. The env has no GUILDA_ROLE. */
function fixture({ tasks = { T1: 'ready', T2: 'ready' }, plan = [{ end: 'term' }], config = MINIMAL_CONFIG, git = false } = {}) {
  const dir = tempProject({ config, git });
  const stubDir = fs.mkdtempSync(path.join(os.tmpdir(), 'guilda stub '));
  const bin = path.join(stubDir, 'bin');
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'claude'), `#!/bin/sh\nexec '${process.execPath}' '${STUB}' "$@"\n`, { mode: 0o755 });
  fs.writeFileSync(path.join(stubDir, 'plan.json'), JSON.stringify(plan));
  const t = nowIso();
  runWriter(dir, { now: t }, ({ emit }) => {
    for (const e of taskEvents(tasks)) emit({ t, ...e });
  });
  const env = { PATH: stubPath(bin), HOME: stubDir, STUB_DIR: stubDir, GUILDA_SUPERVISOR_TEST_TICK_MS: TICK_MS };
  return { dir, stubDir, env };
}

/** Run the launcher as a child of the test. */
function launch(fx, args, { cwd = fx.stubDir, dir = fx.dir } = {}) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [LAUNCHER, dir, ...args], { cwd, env: fx.env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (err += d));
    child.on('close', (code) => resolve({ code, out, err }));
  });
}

const supDir = (fx) => path.join(fx.dir, '.guilda', 'supervisor');

/** True while the process `pid` exists. Signal 0 only checks; it sends nothing. */
function exists(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/**
 * End each wrapper of the project after the test: the stop marker, which each wrapper reads. No signal. A wrapper
 * that stops removes the marker, so the marker is written again until each wrapper pid of a start record has ended.
 */
function cleanup(t, fx) {
  t.after(async () => {
    if (!fs.existsSync(supDir(fx))) return;
    const pids = () => readRecords(fx.dir).filter((r) => r.type === 'start' && r.by !== 'wrapper' && Number.isInteger(r.pid)).map((r) => r.pid);
    const end = Date.now() + 20000;
    while (Date.now() < end && (liveRun(fx.dir) !== null || pids().some(exists))) {
      fs.writeFileSync(path.join(supDir(fx), 'stop'), JSON.stringify({ t: nowIso(), by: 'user' }));
      await sleep(1500);
    }
  });
}

/** Run the launcher with cleanup of each wrapper that it starts. */
function start(t, fx, args, opts) {
  cleanup(t, fx);
  return launch(fx, args, opts);
}

const readJsonl = (file) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
const calls = (fx) => readJsonl(path.join(fx.stubDir, 'calls.jsonl'));
const ofType = (fx, type) => readRecords(fx.dir).filter((r) => r.type === type);
const launcherStarts = (fx) => ofType(fx, 'start').filter((r) => r.by !== 'wrapper');
const ready = (fx, n) => fs.existsSync(path.join(fx.stubDir, `ready-${n}`));
const summaryFile = (fx) => path.join(fx.dir, '.guilda', 'supervisor-summary.md');
const after = (argv, flag) => (argv.includes(flag) ? argv[argv.indexOf(flag) + 1] : null);

async function waitFor(cond, what, ms = 20000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (cond()) return;
    await sleep(50);
  }
  throw new Error(`timed out: ${what}`);
}

/** The pid of a process that ended. */
function deadPid() {
  return spawnSync(process.execPath, ['-e', '0']).pid;
}

function writeRunJson(fx, run) {
  fs.mkdirSync(supDir(fx), { recursive: true });
  fs.writeFileSync(path.join(supDir(fx), 'run.json'), JSON.stringify(run));
}

/** run.json of an old run whose wrapper is dead, and its start record with no end record. */
function oldRun(fx, fields = {}) {
  const session = crypto.randomUUID();
  const pid = deadPid();
  writeRunJson(fx, {
    run: OLD_RUN, session, project: fs.realpathSync(fx.dir), pluginRoot: REPO_ROOT, work: WORK,
    wrapperPid: pid, wrapperStart: '1', claudePid: null, claudeStart: null,
    startedAt: new Date(Date.now() - 3600000).toISOString(), ...fields,
  });
  fs.writeFileSync(path.join(supDir(fx), 'run.pid'), `${pid}\n`);
  appendRecord(fx.dir, { run: OLD_RUN, type: 'start', by: 'architect', work: WORK, session, pid });
  return { session, pid };
}

/** A process that the test starts in its own process group. The test ends it on cleanup. */
async function ownProcess(t, args) {
  const child = spawn(args[0], args.slice(1), { detached: true, stdio: 'ignore' });
  const at = {};
  const gone = new Promise((r) => child.on('exit', (code, signal) => {
    at.t = Date.now();
    r({ code, signal, t: at.t });
  }));
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill('SIGKILL');
      await gone;
    }
  });
  await waitFor(() => {
    try {
      return fs.readFileSync(`/proc/${child.pid}/cmdline`, 'utf8').includes(args.at(-1));
    } catch {
      return false;
    }
  }, 'the command line of the child', 5000);
  return { child, gone };
}

/** The files of the repository that start a program at boot or login, and the hook commands that name the launcher. */
function bootEntries() {
  const r = spawnSync('git', ['-C', REPO_ROOT, 'ls-files', '-z'], { encoding: 'utf8' });
  assert.equal(r.status, 0);
  const files = r.stdout.split('\0').filter(Boolean);
  assert.ok(files.length > 0);
  const boot = files.filter(
    (f) =>
      /\.(service|timer|socket|plist|desktop)$/.test(f) ||
      /(^|\/)(systemd|cron|cron\.d|crontab|autostart|LaunchAgents|LaunchDaemons)(\/|$)/i.test(f),
  );
  const commands = [];
  const walk = (v) => {
    if (Array.isArray(v)) v.forEach(walk);
    else if (v !== null && typeof v === 'object') {
      for (const [k, x] of Object.entries(v)) {
        if (k === 'command' && typeof x === 'string') commands.push(x);
        else walk(x);
      }
    }
  };
  walk(JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'hooks', 'hooks.json'), 'utf8')));
  assert.ok(commands.length > 0);
  return { boot, launcherHooks: commands.filter((c) => c.includes('supervisor-launch')) };
}

// ---- Acceptance scenarios ----

test('S51-11', { timeout: TIMEOUT }, async (t) => {
  const fx = fixture();
  const r = await start(t, fx, ['start', '--auto', '--session', ARCHITECT_SESSION]);
  assert.equal(r.code, 0, r.out + r.err);
  const m = r.out.match(STARTED);
  assert.ok(m, r.out);
  await waitFor(() => ready(fx, 0), 'the stub runs');
  const [call] = calls(fx);
  assert.equal(call.argv[0], '-p');
  assert.equal(after(call.argv, '--agent'), 'guilda:supervisor');
  assert.equal(call.argv.some((a) => a.includes('dangerously')), false);
  assert.equal(call.env.GUILDA_ROLE, 'supervisor');
  const starts = launcherStarts(fx);
  assert.equal(starts.length, 1);
  assert.equal(starts[0].type, 'start');
  assert.equal(starts[0].by, 'architect');
  assert.equal(starts[0].work, WORK);
  assert.equal(starts[0].run, m[1]);
  assert.equal(starts[0].pid, Number(m[2]));
  assert.equal(starts[0].session, readRun(fx.dir).session);
  assert.match(starts[0].session, UUID);
  assert.equal(fs.existsSync(path.join(supDir(fx), 'start.lock')), false);
});

test('S51-12', { timeout: TIMEOUT }, async (t) => {
  const fx = fixture();
  const args = ['start', '--auto', '--session', ARCHITECT_SESSION];
  const first = await start(t, fx, args);
  const m = first.out.match(STARTED);
  assert.ok(m, first.out + first.err);
  await waitFor(() => ready(fx, 0), 'the stub runs');
  const second = await launch(fx, args);
  assert.equal(second.code, 3, second.out + second.err);
  assert.equal(second.out, `refused: a supervisor runs (${m[1]})\n`);
  await sleep(1000);
  assert.equal(calls(fx).length, 1);
  assert.equal(launcherStarts(fx).length, 1);
  assert.equal(ofType(fx, 'start').filter((x) => x.by === 'wrapper').length, 1);
});

test('S51-13', { timeout: TIMEOUT }, async (t) => {
  const fx = fixture({ config: { ...MINIMAL_CONFIG, supervisor: { autoStart: false } } });
  const off = await start(t, fx, ['start', '--auto', '--session', ARCHITECT_SESSION]);
  assert.equal(off.code, 0, off.out + off.err);
  assert.equal(off.out, 'auto start off\n');
  await sleep(500);
  assert.equal(calls(fx).length, 0);
  assert.equal(readRecords(fx.dir).length, 0);
  assert.equal(readRun(fx.dir), null);
  const on = await launch(fx, ['start']);
  assert.equal(on.code, 0, on.out + on.err);
  assert.match(on.out, STARTED);
  const starts = launcherStarts(fx);
  assert.equal(starts.length, 1);
  assert.equal(starts[0].by, 'user');
  await waitFor(() => ready(fx, 0), 'the stub runs');
});

test('S51-14', { timeout: TIMEOUT }, async (t) => {
  const p1 = fixture({ tasks: null });
  const p2 = fixture({ tasks: { T1: 'done', T2: 'done' } });
  for (const fx of [p1, p2]) {
    const r = await start(t, fx, ['start', '--auto', '--session', ARCHITECT_SESSION]);
    assert.equal(r.code, 5, r.out + r.err);
    assert.equal(r.out, 'refused: no work for the supervisor\n');
  }
  await sleep(500);
  for (const fx of [p1, p2]) {
    assert.equal(calls(fx).length, 0);
    assert.equal(readRecords(fx.dir).length, 0);
    assert.equal(readRun(fx.dir), null);
  }
});

test('S51-21', { timeout: TIMEOUT }, async (t) => {
  const fx = fixture({ plan: [{ cmds: [claimCmd], end: 'term' }] });
  const r = await start(t, fx, ['start', '--auto', '--session', ARCHITECT_SESSION]);
  const m = r.out.match(STARTED);
  assert.ok(m, r.out + r.err);
  await waitFor(() => ready(fx, 0), 'the stub runs');
  assert.equal(readClaim(fx.dir)?.live, true);
  const t0 = Date.now();
  const s = await launch(fx, ['stop', '--session', ARCHITECT_SESSION]);
  assert.equal(s.code, 0, s.out + s.err);
  assert.equal(s.out, `stopped ${m[1]}\n`);
  // The wrapper stops on the marker within the grace time: the launcher sends no SIGTERM.
  assert.ok(Date.now() - t0 < 5000, `the stop took ${Date.now() - t0} ms`);
  const term = path.join(fx.stubDir, 'term-0');
  assert.ok(fs.existsSync(term), 'the stub got SIGTERM');
  assert.ok(Number(fs.readFileSync(term, 'utf8')) - t0 < 10000);
  // The wrapper writes the stop record of the caller; the launcher writes its own record before any signal.
  const stops = ofType(fx, 'stop');
  assert.equal(stops.filter((x) => x.by === 'architect').length, 1);
  assert.equal(stops.filter((x) => x.by === 'launcher').length, 1);
  assert.equal(stops.length, 2);
  assert.match(fs.readFileSync(summaryFile(fx), 'utf8'), /^Status: stopped$/m);
  assert.equal(readClaim(fx.dir).live, false);
  assert.equal(liveRun(fx.dir), null);
});

test('S51-24', { timeout: TIMEOUT }, async (t) => {
  const fx = fixture();
  const old = oldRun(fx);
  assert.equal(readRecords(fx.dir).at(-1).type, 'start');
  const r = await start(t, fx, ['start', '--auto', '--session', ARCHITECT_SESSION]);
  assert.equal(r.code, 0, r.out + r.err);
  const m = r.out.match(STARTED);
  assert.ok(m, r.out);
  assert.notEqual(m[1], OLD_RUN);
  assert.equal(fs.readFileSync(path.join(supDir(fx), 'run.pid'), 'utf8').trim(), m[2]);
  assert.notEqual(Number(m[2]), old.pid);
  const fresh = launcherStarts(fx).filter((x) => x.run === m[1]);
  assert.equal(fresh.length, 1);
  assert.equal(fresh[0].by, 'architect');
  await waitFor(() => ready(fx, 0), 'the stub runs');
  const p2 = fixture({ tasks: { T1: 'done', T2: 'done' } });
  const r2 = await start(t, p2, ['start', '--auto', '--session', ARCHITECT_SESSION]);
  assert.equal(r2.code, 5, r2.out + r2.err);
  assert.equal(r2.out, 'refused: no work for the supervisor\n');
  await sleep(500);
  assert.equal(calls(p2).length, 0);
  const { boot, launcherHooks } = bootEntries();
  assert.deepEqual(boot, []);
  assert.deepEqual(launcherHooks, []);
});

// ---- Other launcher cases ----

test('the stub argv has --plugin-dir with the plugin root of the launcher script', { timeout: TIMEOUT }, async (t) => {
  const fx = fixture();
  const elsewhere = fs.mkdtempSync(path.join(os.tmpdir(), 'guilda cwd '));
  const r = await start(t, fx, ['start'], { cwd: elsewhere });
  assert.equal(r.code, 0, r.out + r.err);
  await waitFor(() => ready(fx, 0), 'the stub runs');
  assert.equal(after(calls(fx)[0].argv, '--plugin-dir'), REPO_ROOT);
  assert.equal(readRun(fx.dir).pluginRoot, REPO_ROOT);
});

test('start leaves the branch and the HEAD of the project folder as they were', { timeout: TIMEOUT }, async (t) => {
  const fx = fixture({ git: true });
  const git = (...a) => spawnSync('git', ['-c', 'commit.gpgsign=false', ...a], { cwd: fx.dir, encoding: 'utf8' });
  fs.writeFileSync(path.join(fx.dir, 'README.md'), 'x\n');
  assert.equal(git('add', 'README.md').status, 0);
  assert.equal(git('commit', '-q', '-m', 'first').status, 0);
  assert.equal(git('checkout', '-q', '-b', 'feature-x').status, 0);
  const head = () => [git('rev-parse', '--abbrev-ref', 'HEAD').stdout, git('rev-parse', 'HEAD').stdout];
  const before = head();
  const r = await start(t, fx, ['start', '--auto', '--session', ARCHITECT_SESSION]);
  assert.equal(r.code, 0, r.out + r.err);
  assert.deepEqual(head(), before);
  await waitFor(() => ready(fx, 0), 'the stub runs');
  assert.deepEqual(head(), before);
  assert.equal(git('branch', '--list').stdout.split('\n').filter(Boolean).length, 2);
});

test('two starts at the same time: one started, one exit 3', { timeout: TIMEOUT }, async (t) => {
  const fx = fixture();
  const args = ['start', '--auto', '--session', ARCHITECT_SESSION];
  // The test holds start.lock: each start exits 3 and starts nothing.
  fs.mkdirSync(supDir(fx), { recursive: true });
  const lock = path.join(supDir(fx), 'start.lock');
  fs.writeFileSync(lock, JSON.stringify({ pid: process.pid, start: procStart(process.pid) }));
  cleanup(t, fx);
  const held = await Promise.all([launch(fx, args), launch(fx, args)]);
  for (const r of held) {
    assert.equal(r.code, 3, r.out + r.err);
    assert.equal(r.out, 'refused: another start runs\n');
  }
  assert.equal(fs.existsSync(lock), true, 'the lock of a live process stays');
  await sleep(500);
  assert.equal(calls(fx).length, 0);
  assert.equal(readRecords(fx.dir).length, 0);
  // The lock is a file of this test project (a mkdtemp folder).
  fs.unlinkSync(lock);
  const both = await Promise.all([launch(fx, args), launch(fx, args)]);
  assert.deepEqual(both.map((r) => r.code).sort(), [0, 3], both.map((r) => r.out + r.err).join(' | '));
  const id = both.find((r) => r.code === 0).out.match(STARTED)[1];
  assert.ok(
    ['refused: another start runs\n', `refused: a supervisor runs (${id})\n`].includes(both.find((r) => r.code === 3).out),
    both.find((r) => r.code === 3).out,
  );
  await waitFor(() => ready(fx, 0), 'the stub runs');
  await sleep(1000);
  assert.equal(calls(fx).length, 1);
  assert.equal(launcherStarts(fx).length, 1);
});

test('a start.lock of a dead process is taken over', { timeout: TIMEOUT }, async (t) => {
  const fx = fixture();
  fs.mkdirSync(supDir(fx), { recursive: true });
  fs.writeFileSync(path.join(supDir(fx), 'start.lock'), JSON.stringify({ pid: deadPid(), start: '1' }));
  const r = await start(t, fx, ['start']);
  assert.equal(r.code, 0, r.out + r.err);
  assert.match(r.out, STARTED);
  assert.equal(fs.existsSync(path.join(supDir(fx), 'start.lock')), false);
  await waitFor(() => ready(fx, 0), 'the stub runs');
});

test('a pid file with another start time is not a live run', { timeout: TIMEOUT }, async (t) => {
  const { child } = await ownProcess(t, ['sleep', '30']);
  // A: run.json names the live process with another start time. B: run.pid names a process that is not the wrapper.
  const a = fixture();
  writeRunJson(a, { run: OLD_RUN, session: crypto.randomUUID(), project: fs.realpathSync(a.dir), wrapperPid: child.pid, wrapperStart: 'another', claudePid: child.pid, claudeStart: 'another', startedAt: nowIso() });
  fs.writeFileSync(path.join(supDir(a), 'run.pid'), `${child.pid}\n`);
  const b = fixture();
  writeRunJson(b, { run: OLD_RUN, session: crypto.randomUUID(), project: fs.realpathSync(b.dir), wrapperPid: null, wrapperStart: null, claudePid: null, claudeStart: null, startedAt: nowIso() });
  fs.writeFileSync(path.join(supDir(b), 'run.pid'), `${child.pid}\n`);
  for (const fx of [a, b]) {
    const r = await start(t, fx, ['start']);
    assert.equal(r.code, 0, r.out + r.err);
    assert.match(r.out, STARTED);
    await waitFor(() => ready(fx, 0), 'the stub runs');
  }
  await sleep(300);
  assert.equal(child.exitCode, null, 'the process got no signal');
  assert.equal(child.signalCode, null, 'the process got no signal');
});

test('start keeps the session of a run with no end record', { timeout: TIMEOUT }, async (t) => {
  const keep = fixture();
  const k = oldRun(keep);
  const ended = fixture();
  const e = oldRun(ended);
  appendRecord(ended.dir, { run: OLD_RUN, type: 'end', by: 'wrapper', why: 'done', pid: e.pid });
  for (const fx of [keep, ended]) {
    const r = await start(t, fx, ['start']);
    assert.equal(r.code, 0, r.out + r.err);
    assert.match(r.out, STARTED);
  }
  assert.equal(readRun(keep.dir).session, k.session);
  assert.notEqual(readRun(keep.dir).run, OLD_RUN);
  assert.notEqual(readRun(ended.dir).session, e.session);
  assert.match(readRun(ended.dir).session, UUID);
  await waitFor(() => ready(keep, 0) && ready(ended, 0), 'the stubs run');
  assert.equal(after(calls(keep)[0].argv, '--session-id'), k.session);
});

test('start ends the orphan run group of a dead wrapper before the new wrapper', { timeout: TIMEOUT }, async (t) => {
  const fx = fixture();
  const { child, gone } = await ownProcess(t, ['sleep', '30']);
  oldRun(fx, { claudePid: child.pid, claudeStart: procStart(child.pid) });
  const r = await start(t, fx, ['start']);
  assert.equal(r.code, 0, r.out + r.err);
  const end = await Promise.race([gone, sleep(6000).then(() => null)]);
  assert.ok(end, 'the orphan run group ends');
  assert.equal(end.signal, 'SIGTERM');
  await waitFor(() => ready(fx, 0), 'the stub runs');
  assert.ok(end.t <= calls(fx)[0].t, 'the orphan ends before the new run');
});

test('start in a linked worktree exits 4', { timeout: TIMEOUT }, async (t) => {
  const fx = fixture({ git: true });
  const git = (...a) => spawnSync('git', ['-c', 'commit.gpgsign=false', ...a], { cwd: fx.dir, encoding: 'utf8' });
  fs.writeFileSync(path.join(fx.dir, 'README.md'), 'x\n');
  assert.equal(git('add', 'README.md').status, 0);
  assert.equal(git('commit', '-q', '-m', 'first').status, 0);
  const wt = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'guilda wt ')), 'wt');
  assert.equal(git('worktree', 'add', '-q', '-b', 'side', wt).status, 0);
  fs.cpSync(path.join(fx.dir, '.guilda'), path.join(wt, '.guilda'), { recursive: true });
  const wfx = { ...fx, dir: wt };
  cleanup(t, wfx);
  const r = await start(t, fx, ['start', '--auto', '--session', ARCHITECT_SESSION], { dir: wt });
  assert.equal(r.code, 4, r.out + r.err);
  assert.equal(r.out, 'refused: not the main project root\n');
  await sleep(500);
  assert.equal(calls(fx).length, 0);
  assert.equal(readRun(wt), null);
});

test('status prints not running and running', { timeout: TIMEOUT }, async (t) => {
  const fx = fixture();
  const off = await launch(fx, ['status']);
  assert.equal(off.code, 0, off.out + off.err);
  assert.equal(off.out, 'not running\n');
  const r = await start(t, fx, ['start']);
  const m = r.out.match(STARTED);
  assert.ok(m, r.out + r.err);
  await waitFor(() => ready(fx, 0), 'the stub runs');
  const on = await launch(fx, ['status']);
  assert.equal(on.code, 0, on.out + on.err);
  assert.equal(on.out, `running ${m[1]} pid ${m[2]} session ${readRun(fx.dir).session}\n`);
});

test('stop with no live run prints not running', { timeout: TIMEOUT }, async () => {
  const fx = fixture();
  const r = await launch(fx, ['stop', '--session', ARCHITECT_SESSION]);
  assert.equal(r.code, 0, r.out + r.err);
  assert.equal(r.out, 'not running\n');
  assert.equal(fs.existsSync(path.join(supDir(fx), 'stop')), false);
  assert.equal(readRecords(fx.dir).length, 0);
});

test('the repository has no systemd unit, cron entry or login item, and no hook command names supervisor-launch.mjs', () => {
  const { boot, launcherHooks } = bootEntries();
  assert.deepEqual(boot, []);
  assert.deepEqual(launcherHooks, []);
});

/** A stand-in wrapper of run OLD_RUN that the test starts in its own group, named by run.json. */
async function fakeRun(t, fx, mode) {
  const out = path.join(fx.stubDir, 'fake-term.log');
  const { child, gone } = await ownProcess(t, [process.execPath, FAKE, mode, out, 'supervisor-run.mjs', OLD_RUN]);
  const session = crypto.randomUUID();
  writeRunJson(fx, { run: OLD_RUN, session, project: fs.realpathSync(fx.dir), pluginRoot: REPO_ROOT, work: WORK, wrapperPid: child.pid, wrapperStart: procStart(child.pid), claudePid: null, claudeStart: null, startedAt: nowIso() });
  return { child, gone, out, session };
}

test('stop sends SIGTERM to the wrapper', { timeout: TIMEOUT }, async (t) => {
  const fx = fixture();
  const { gone, out } = await fakeRun(t, fx, 'term');
  const t0 = Date.now();
  const r = await launch(fx, ['stop', '--session', ARCHITECT_SESSION]);
  assert.equal(r.code, 0, r.out + r.err);
  assert.equal(r.out, `stopped ${OLD_RUN}\n`);
  assert.equal((await gone).code, 143);
  assert.ok(Number(fs.readFileSync(out, 'utf8').split('\n')[0]) - t0 < 10000, 'SIGTERM within 10 s');
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(supDir(fx), 'stop'), 'utf8')).by, 'architect');
});

test('stop of a wrapper that lives on: the forced stop record, the summary and the unclaim', { timeout: TIMEOUT }, async (t) => {
  const fx = fixture();
  const { gone, session } = await fakeRun(t, fx, 'ignore');
  const c = spawnSync(process.execPath, [path.join(REPO_ROOT, 'scripts', 'queue.mjs'), fx.dir, 'claim', '--session', session], { encoding: 'utf8' });
  assert.equal(c.status, 0, c.stdout);
  assert.equal(readClaim(fx.dir).live, true);
  const t0 = Date.now();
  const r = await launch(fx, ['stop']);
  assert.equal(r.code, 0, r.out + r.err);
  assert.equal(r.out, `stopped ${OLD_RUN}\n`);
  assert.ok(Date.now() - t0 >= 15000, 'the launcher waits 15 s');
  assert.equal((await gone).signal, 'SIGKILL');
  const forced = ofType(fx, 'stop').filter((x) => x.by !== 'launcher');
  assert.equal(forced.length, 1);
  assert.equal(forced[0].why, 'forced');
  assert.equal(forced[0].by, 'user');
  assert.equal(forced[0].run, OLD_RUN);
  assert.equal(ofType(fx, 'stop').filter((x) => x.by === 'launcher').length, 1);
  assert.match(fs.readFileSync(summaryFile(fx), 'utf8'), /^Status: stopped$/m);
  assert.equal(readClaim(fx.dir).live, false);
});

test('a run.json of another project is no run of this project: no signal, no session, no group end', { timeout: TIMEOUT }, async (t) => {
  const other = fixture();
  const fx = fixture();
  const out = path.join(fx.stubDir, 'fake-term.log');
  const wrapper = await ownProcess(t, [process.execPath, FAKE, 'term', out, 'supervisor-run.mjs', OLD_RUN]);
  const group = await ownProcess(t, ['sleep', '30']);
  const session = crypto.randomUUID();
  // A copy of the run.json of the other project: its wrapper and its run group live.
  writeRunJson(fx, {
    run: OLD_RUN, session, project: fs.realpathSync(other.dir), pluginRoot: REPO_ROOT, work: WORK,
    wrapperPid: wrapper.child.pid, wrapperStart: procStart(wrapper.child.pid),
    claudePid: group.child.pid, claudeStart: procStart(group.child.pid), startedAt: nowIso(),
  });
  appendRecord(fx.dir, { run: OLD_RUN, type: 'start', by: 'architect', work: WORK, session, pid: wrapper.child.pid });
  const s = await launch(fx, ['stop', '--session', ARCHITECT_SESSION]);
  assert.equal(s.code, 0, s.out + s.err);
  assert.equal(s.out, 'not running\n');
  const st = await launch(fx, ['status']);
  assert.equal(st.out, 'not running\n');
  const r = await start(t, fx, ['start']);
  assert.equal(r.code, 0, r.out + r.err);
  assert.match(r.out, STARTED);
  assert.notEqual(readRun(fx.dir).session, session);
  await waitFor(() => ready(fx, 0), 'the stub runs');
  await sleep(300);
  for (const p of [wrapper.child, group.child]) {
    assert.equal(p.exitCode, null, 'no signal');
    assert.equal(p.signalCode, null, 'no signal');
  }
  assert.equal(fs.existsSync(out), false, 'the other wrapper got no SIGTERM');
});

test('a run.json that names a process that is not the wrapper is no live run, and the process gets no signal', { timeout: TIMEOUT }, async (t) => {
  const fx = fixture();
  const { child } = await ownProcess(t, ['sleep', '30']);
  writeRunJson(fx, {
    run: OLD_RUN, session: crypto.randomUUID(), project: fs.realpathSync(fx.dir), pluginRoot: REPO_ROOT, work: WORK,
    wrapperPid: child.pid, wrapperStart: procStart(child.pid), claudePid: null, claudeStart: null, startedAt: nowIso(),
  });
  const st = await launch(fx, ['status']);
  assert.equal(st.code, 0, st.out + st.err);
  assert.equal(st.out, 'not running\n');
  const s = await launch(fx, ['stop']);
  assert.equal(s.code, 0, s.out + s.err);
  assert.equal(s.out, 'not running\n');
  await sleep(300);
  assert.equal(child.exitCode, null, 'no signal');
  assert.equal(child.signalCode, null, 'no signal');
});

test('start goes on only while start.lock holds the text of this start', { timeout: TIMEOUT }, async (t) => {
  const fx = fixture();
  const out = path.join(fx.stubDir, 'orphan-term.log');
  // An orphan run group that ignores SIGTERM: the start waits for it, and another start takes the lock meanwhile.
  const orphan = await ownProcess(t, [process.execPath, FAKE, 'ignore', out, 'orphan', 'group']);
  oldRun(fx, { claudePid: orphan.child.pid, claudeStart: procStart(orphan.child.pid) });
  const running = start(t, fx, ['start']);
  await waitFor(() => fs.existsSync(out), 'the orphan gets SIGTERM', 10000);
  const other = JSON.stringify({ pid: process.pid, start: procStart(process.pid) });
  fs.writeFileSync(path.join(supDir(fx), 'start.lock'), other);
  const r = await running;
  assert.equal(r.code, 3, r.out + r.err);
  assert.equal(r.out, 'refused: another start runs\n');
  assert.equal((await orphan.gone).signal, 'SIGKILL');
  assert.equal(readRun(fx.dir).run, OLD_RUN, 'no new run.json');
  assert.equal(launcherStarts(fx).length, 1, 'only the start record of the old run');
  assert.equal(fs.readFileSync(path.join(supDir(fx), 'start.lock'), 'utf8'), other, 'the lock of the other start stays');
  await sleep(500);
  assert.equal(calls(fx).length, 0);
});

test('a stop during a held start.lock waits for the lock and then stops the run', { timeout: TIMEOUT }, async (t) => {
  const fx = fixture();
  const r = await start(t, fx, ['start']);
  const m = r.out.match(STARTED);
  assert.ok(m, r.out + r.err);
  await waitFor(() => ready(fx, 0), 'the stub runs');
  // The test holds start.lock, as a start that has not written its run yet.
  const lock = path.join(supDir(fx), 'start.lock');
  fs.writeFileSync(lock, JSON.stringify({ pid: process.pid, start: procStart(process.pid) }));
  const stopping = launch(fx, ['stop', '--session', ARCHITECT_SESSION]);
  // Longer than the end of an orphan run group in a start (up to 5 s is covered by the 10 s wait; 4 s is over 3 s).
  await sleep(4000);
  assert.equal(ofType(fx, 'stop').length, 0, 'no stop record while the lock is held');
  // The lock is a file of this test project (a mkdtemp folder).
  fs.unlinkSync(lock);
  const released = Date.now();
  const s = await stopping;
  assert.equal(s.code, 0, s.out + s.err);
  assert.equal(s.out, `stopped ${m[1]}\n`);
  const own = ofType(fx, 'stop').filter((x) => x.by === 'launcher');
  assert.equal(own.length, 1);
  assert.ok(Date.parse(own[0].t) >= released - 200, 'the stop goes on after the lock ends');
  assert.equal(liveRun(fx.dir), null);
});

test('a stop marker older than a new start does not stop the new run', { timeout: TIMEOUT }, async (t) => {
  const fx = fixture();
  fs.mkdirSync(supDir(fx), { recursive: true });
  fs.writeFileSync(path.join(supDir(fx), 'stop'), JSON.stringify({ t: new Date(Date.now() - 60000).toISOString(), by: 'architect' }));
  const r = await start(t, fx, ['start']);
  const m = r.out.match(STARTED);
  assert.ok(m, r.out + r.err);
  await waitFor(() => ready(fx, 0), 'the stub runs');
  await sleep(2500);
  assert.equal(liveRun(fx.dir)?.run, m[1], 'the new run lives');
  assert.equal(ofType(fx, 'stop').length, 0);
  assert.equal(ofType(fx, 'end').length, 0);
  assert.equal(fs.existsSync(path.join(fx.stubDir, 'term-0')), false);
});

test('a stop right after start leaves a stop record when the wrapper has no SIGTERM handler yet', { timeout: TIMEOUT }, async (t) => {
  const fx = fixture();
  const { gone } = await fakeRun(t, fx, 'none');
  const t0 = Date.now();
  const r = await launch(fx, ['stop', '--session', ARCHITECT_SESSION]);
  assert.equal(r.code, 0, r.out + r.err);
  assert.equal(r.out, `stopped ${OLD_RUN}\n`);
  assert.equal((await gone).signal, 'SIGTERM');
  assert.ok(Date.now() - t0 >= 5000, 'the SIGTERM comes after the grace time');
  const stops = ofType(fx, 'stop');
  assert.equal(stops.length, 1);
  assert.equal(stops[0].by, 'launcher');
  assert.equal(stops[0].run, OLD_RUN);
});
