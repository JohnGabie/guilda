import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { REPO_ROOT, MINIMAL_CONFIG, tempProject } from './helpers.mjs';
import { appendMessage, busPaths } from '../scripts/lib/bus.mjs';
import { writeRun, procStart } from '../scripts/lib/supervisor-state.mjs';

const SCRIPT = path.join(REPO_ROOT, 'scripts', 'inbox-wait.mjs');
const FAST_MS = 3000;
const SLOW_MS = 2500;

const project = () => tempProject({ config: MINIMAL_CONFIG });

const send = (dir, to, text = 'hello') => appendMessage(dir, { from: 'supervisor', to, type: 'report', text, hops: 0 });

/** Start the wait as a child process and collect its output. `done` resolves with { code, out }. */
function startWait(dir, args = ['--interval', '1']) {
  const child = spawn(process.execPath, [SCRIPT, dir, ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  child.stdout.on('data', (d) => { out += d; });
  child.stderr.on('data', (d) => { out += d; });
  const done = new Promise((resolve) => child.on('close', (code) => resolve({ code, out })));
  return { child, done, output: () => out };
}

/** Wait for `done`, or give up after `ms` and stop the child that the test started. */
async function within(run, ms) {
  const timer = sleep(ms, 'timeout');
  const first = await Promise.race([run.done, timer]);
  if (first === 'timeout') {
    run.child.kill('SIGTERM');
    await run.done;
    return null;
  }
  return first;
}

/** The bytes of each file under the bus folder, by relative path. */
function busSnapshot(dir) {
  const { bus } = busPaths(dir);
  const snap = {};
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else snap[path.relative(bus, p)] = fs.readFileSync(p, 'utf8');
    }
  };
  if (fs.existsSync(bus)) walk(bus);
  return snap;
}

test('a message to main ends the wait within 3 s', async () => {
  const dir = project();
  const run = startWait(dir);
  await sleep(300);
  const msg = send(dir, 'main');
  const r = await within(run, FAST_MS);
  assert.ok(r, 'the wait ended');
  assert.equal(r.code, 0);
  assert.equal(r.out.trim(), `message main ${msg.id}`);
});

test('a message to architect ends it', async () => {
  const dir = project();
  const run = startWait(dir);
  await sleep(300);
  const msg = send(dir, 'architect');
  const r = await within(run, FAST_MS);
  assert.ok(r, 'the wait ended');
  assert.equal(r.code, 0);
  assert.equal(r.out.trim(), `message architect ${msg.id}`);
});

test('a message to supervisor does not end it', async () => {
  const dir = project();
  const run = startWait(dir);
  await sleep(300);
  send(dir, 'supervisor');
  const r = await within(run, SLOW_MS);
  assert.equal(r, null, 'the wait is still running');
  assert.equal(run.output(), '');
});

test('a pending message at the start, not passed with --delivered, ends it at once', async () => {
  const dir = project();
  const msg = send(dir, 'main');
  const run = startWait(dir, ['--interval', '3600']);
  const r = await within(run, FAST_MS);
  assert.ok(r, 'the wait ended');
  assert.equal(r.code, 0);
  assert.equal(r.out.trim(), `message main ${msg.id}`);
});

test('a delivered id does not end the wait', async () => {
  const dir = project();
  const a = send(dir, 'architect', 'old notice');
  const b = send(dir, 'main', 'old report');
  const run = startWait(dir, ['--interval', '1', '--delivered', a.id, '--delivered', b.id]);
  await sleep(SLOW_MS);
  assert.equal(run.output(), '', 'the delivered messages do not end the wait');
  const msg = send(dir, 'architect', 'new notice');
  const r = await within(run, FAST_MS);
  assert.ok(r, 'the wait ended');
  assert.equal(r.code, 0);
  assert.equal(r.out.trim(), `message architect ${msg.id}`);
});

test('a message sent after the pending read and before the wait start ends the wait', async () => {
  const dir = project();
  // The main reads `pending` and gets `read`; then `late` comes; then the main starts the wait with --delivered of `read`.
  const read = send(dir, 'architect', 'read by the main');
  const late = send(dir, 'architect', 'after the pending read');
  const run = startWait(dir, ['--interval', '3600', '--delivered', read.id]);
  const r = await within(run, FAST_MS);
  assert.ok(r, 'the wait ended');
  assert.equal(r.code, 0);
  assert.equal(r.out.trim(), `message architect ${late.id}`);
});

test('the mailbox bytes do not change', async () => {
  const dir = project();
  send(dir, 'main', 'one');
  send(dir, 'architect', 'two');
  const before = busSnapshot(dir);
  const run = startWait(dir);
  const r = await within(run, FAST_MS);
  assert.ok(r, 'the wait ended');
  assert.deepEqual(busSnapshot(dir), before);
});

test('supervisor ended when the run dies', async () => {
  const dir = project();
  const wrapper = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore' });
  try {
    writeRun(dir, {
      run: 'r-1', session: 's-1', wrapperPid: wrapper.pid, wrapperStart: procStart(wrapper.pid), startedAt: new Date().toISOString(),
    });
    const run = startWait(dir);
    await sleep(1500);
    assert.equal(run.output(), '', 'the wait runs while the run lives');
    wrapper.kill('SIGTERM');
    const r = await within(run, FAST_MS + 1000);
    assert.ok(r, 'the wait ended');
    assert.equal(r.code, 0);
    assert.equal(r.out.trim(), 'supervisor ended');
  } finally {
    wrapper.kill('SIGKILL');
  }
});

test('no live run at the start: the wait does not end by itself', async () => {
  const dir = project();
  const run = startWait(dir);
  const r = await within(run, SLOW_MS);
  assert.equal(r, null);
});

test('bad input gives exit 1', async () => {
  const dir = project();
  for (const args of [[], [dir, '--interval', '0'], [dir, '--interval', '3601'], [dir, '--interval', 'x'], [dir, '--bogus'],
    [dir, '--delivered'], [dir, '--delivered', 'x'], [dir, '--delivered', 'm-1234567'], [dir, '--include-pending']]) {
    const run = spawn(process.execPath, [SCRIPT, ...args], { stdio: 'ignore' });
    const code = await new Promise((resolve) => run.on('close', resolve));
    assert.equal(code, 1, JSON.stringify(args));
  }
  const missing = spawn(process.execPath, [SCRIPT, path.join(dir, 'no-such-folder')], { stdio: 'ignore' });
  assert.equal(await new Promise((resolve) => missing.on('close', resolve)), 1);
});
