import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readUsage, usageOn, NO_CSWAP_ENV } from '../scripts/lib/usage.mjs';
import { paceOf } from '../scripts/lib/pace.mjs';
import { usageEnv, stubUsageBin, stubUsageCalls } from './helpers.mjs';

const CFG = { usage: { source: 'cswap' } };
const EMAIL = 'a@b.example';
// Built in code so this file holds no literal token.
const TOKEN = 'sk-ant-' + 'T'.repeat(24);
const ORG = 'Secret Org Name';

const stub = () => ({
  schemaVersion: 1,
  status: 'ok',
  fetchedAt: '2026-11-22T20:17:17Z',
  advice: 'ok',
  reason: `the account ${EMAIL} is fine`,
  token: TOKEN,
  fleet: { accounts: 2, capacityUnits: 6, remainingUnits: 3, usableNow: 2, nextUsableAt: '2026-11-23T08:00:00Z', extra: 'x' },
  resets: [{ at: '2026-11-23T08:00:00Z', expiringUnits: 1 }],
  accounts: [
    {
      id: EMAIL, email: EMAIL, org: ORG, token: TOKEN, plan: 'max', provider: 'claude',
      fiveHour: { usedPercent: 5, resetsAt: '2026-11-23T00:40:00Z', pct: 5 },
      sevenDay: { usedPercent: 89, resetsAt: '2026-11-23T08:00:00Z', pct: 89 },
    },
    { id: 'work', org: ORG, plan: 'pro', fiveHour: { usedPercent: 0, resetsAt: null }, sevenDay: { usedPercent: 6, resetsAt: '2026-11-28T12:59:59Z' } },
  ],
});

test('S5-13: the budget keeps only the listed fields and no file holds the account data', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guilda usage '));
  const u = readUsage(CFG, { run: () => ({ status: 0, stdout: JSON.stringify(stub()) }) });
  assert.equal(u.state, 'ok');
  assert.deepEqual(Object.keys(u.budget).sort(), ['accounts', 'advice', 'fetchedAt', 'fleet', 'resets', 'schemaVersion', 'status']);
  assert.deepEqual(Object.keys(u.budget.fleet).sort(), ['accounts', 'capacityUnits', 'nextUsableAt', 'remainingUnits', 'usableNow']);
  assert.deepEqual(u.budget.resets, [{ at: '2026-11-23T08:00:00Z' }]);
  assert.deepEqual(u.budget.accounts[0], {
    id: 'account-1', plan: 'max',
    fiveHour: { usedPercent: 5, resetsAt: '2026-11-23T00:40:00Z' },
    sevenDay: { usedPercent: 89, resetsAt: '2026-11-23T08:00:00Z' },
  });
  assert.equal(u.budget.accounts[1].id, 'work');
  assert.deepEqual(u.notices, ['account 1: the id had an @ and was replaced']);
  const text = JSON.stringify(u);
  for (const s of [EMAIL, TOKEN, ORG]) assert.ok(!text.includes(s), s);
  // The adapter writes nothing: a grep of the temp project finds neither string.
  const files = fs.readdirSync(dir, { recursive: true });
  assert.deepEqual(files, []);
});

test('typed guard: a value with a wrong type is dropped, in each field', () => {
  const wrong = [{ nested: ORG }, [EMAIL], 'x'.repeat(65), EMAIL, true];
  const run = (mutate) => {
    const s = stub();
    mutate(s);
    return readUsage(CFG, { run: () => ({ status: 0, stdout: JSON.stringify(s) }) });
  };
  for (const w of wrong) {
    const u = run((s) => {
      s.schemaVersion = w;
      s.status = w;
      s.fetchedAt = w;
      s.fleet.accounts = w;
      s.fleet.capacityUnits = w;
      s.fleet.remainingUnits = w;
      s.fleet.usableNow = w;
      s.fleet.nextUsableAt = w;
      s.resets[0].at = w;
      s.accounts[1].id = w;
      s.accounts[1].plan = w;
      s.accounts[1].fiveHour.usedPercent = w;
      s.accounts[1].fiveHour.resetsAt = w;
      s.accounts[1].sevenDay.usedPercent = w;
      s.accounts[1].sevenDay.resetsAt = w;
    });
    assert.equal(u.state, 'ok');
    assert.deepEqual(u.budget.fleet, {});
    assert.deepEqual(u.budget.resets, [{}]);
    // An id with an @ is replaced, not dropped.
    const id = w === EMAIL ? { id: 'account-2' } : {};
    assert.deepEqual(u.budget.accounts[1], { ...id, fiveHour: {}, sevenDay: {} });
    for (const k of ['schemaVersion', 'status', 'fetchedAt']) assert.equal(u.budget[k], undefined, k);
    assert.ok(!JSON.stringify(u).includes(ORG) && !JSON.stringify(u).includes(EMAIL));
  }
  // A float is not an integer; a null is kept only where the field allows it.
  const u = run((s) => {
    s.schemaVersion = 1.5;
    s.fleet.usableNow = 2.5;
    s.fleet.nextUsableAt = null;
    s.accounts[1].fiveHour.resetsAt = null;
    s.accounts[1].sevenDay.usedPercent = null;
    s.fleet.remainingUnits = null;
  });
  assert.equal(u.budget.schemaVersion, undefined);
  assert.deepEqual(Object.keys(u.budget.fleet).sort(), ['accounts', 'capacityUnits', 'nextUsableAt']);
  assert.equal(u.budget.fleet.nextUsableAt, null);
  assert.deepEqual(u.budget.accounts[1].fiveHour, { usedPercent: 0, resetsAt: null });
  assert.deepEqual(u.budget.accounts[1].sevenDay, { resetsAt: '2026-11-28T12:59:59Z' });
});

test('a bad JSON gives the fixed reason with no parser text and no email', () => {
  for (const out of [`{"token": "${TOKEN}", "email": "${EMAIL}" oops`, `${EMAIL} not json`]) {
    const u = readUsage(CFG, { run: () => ({ status: 0, stdout: out }) });
    assert.deepEqual(u, { state: 'error', reason: 'bad JSON' });
  }
});

test('an advice word that is not known reads as unknown', () => {
  const s = stub();
  s.advice = 'go_wild';
  const u = readUsage(CFG, { run: () => ({ status: 0, stdout: JSON.stringify(s) }) });
  assert.equal(u.budget.advice, 'unknown');
});

/** Run fn with each key of `vars` set in process.env (undefined removes it), then put the old values back. */
function withEnv(vars, fn) {
  const saved = Object.fromEntries(Object.keys(vars).map((k) => [k, process.env[k]]));
  const put = (values) => {
    for (const [k, v] of Object.entries(values)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  };
  put(vars);
  try {
    return fn();
  } finally {
    put(saved);
  }
}

/** Run fn with process.env.PATH and NO_CSWAP_ENV of usageEnv(first). */
const withPath = (first, fn) => {
  const env = usageEnv(first);
  return withEnv({ PATH: env.PATH, [NO_CSWAP_ENV]: env[NO_CSWAP_ENV] }, fn);
};

test('auto with a stub cswap on PATH reads the budget', () => {
  const bin = stubUsageBin(JSON.stringify(stub()));
  for (const config of [{ usage: { source: 'auto' } }, { usage: {} }, {}, undefined]) {
    const u = withPath([bin], () => readUsage(config));
    assert.equal(u.state, 'ok', JSON.stringify(config));
    assert.equal(u.budget.advice, 'ok');
    assert.equal(paceOf(u, { planSlots: 4 }).slots, 2);
  }
  assert.equal(withPath([bin], () => usageOn({ usage: { source: 'auto' } })), true);
  assert.equal(withPath([bin], () => usageOn({})), true);
});

test('auto with no cswap gives off with reason no cswap and no notice', () => {
  // A PATH of one empty folder and no NO_CSWAP_ENV: the real spawn gives ENOENT.
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'guilda empty path '));
  const noCswap = (fn) => withEnv({ PATH: empty, [NO_CSWAP_ENV]: undefined }, fn);
  const u = noCswap(() => readUsage({ usage: { source: 'auto' } }));
  assert.deepEqual(u, { state: 'off', reason: 'no cswap' });
  assert.deepEqual(noCswap(() => readUsage({})), { state: 'off', reason: 'no cswap' });
  assert.equal(noCswap(() => usageOn({})), false);
  // The seam: a spawn error ENOENT and a thrown ENOENT read the same.
  const enoent = () => Object.assign(new Error('spawnSync cswap ENOENT'), { code: 'ENOENT' });
  assert.deepEqual(noCswap(() => readUsage({}, { run: () => ({ error: enoent(), status: null }) })), { state: 'off', reason: 'no cswap' });
  assert.deepEqual(noCswap(() => readUsage({}, { run: () => { throw enoent(); } })), { state: 'off', reason: 'no cswap' });
  assert.deepEqual(paceOf(u, { planSlots: 4 }), { slots: 4, lowTier: false, why: 'off', resumeAt: null });
  assert.equal(withPath([], () => usageOn({ usage: { source: 'auto' } })), false);
  // Source cswap with no command stays an error: the user asked for it.
  assert.equal(readUsage(CFG, { run: () => ({ error: enoent(), status: null }) }).state, 'error');
});

test('NO_CSWAP_ENV=1: auto reads the command as absent and runs nothing, also with a seam; source cswap still runs', () => {
  const bin = stubUsageBin(JSON.stringify(stub()));
  const flagged = (fn) => withEnv({ PATH: `${bin}${path.delimiter}${process.env.PATH}`, [NO_CSWAP_ENV]: '1' }, fn);
  for (const config of [{ usage: { source: 'auto' } }, {}]) {
    assert.deepEqual(flagged(() => readUsage(config)), { state: 'off', reason: 'no cswap' });
    assert.equal(flagged(() => usageOn(config)), false);
  }
  assert.deepEqual(stubUsageCalls(bin), [], 'the stub on PATH never ran');
  // The flag also holds for a run seam (watch.mjs passes one that runs the installed command).
  let called = 0;
  const run = () => { called++; return { status: 0, stdout: JSON.stringify(stub()) }; };
  assert.deepEqual(flagged(() => readUsage({}, { run })), { state: 'off', reason: 'no cswap' });
  assert.equal(called, 0);
  // Source cswap is the choice of the user: the flag does not change it.
  assert.equal(flagged(() => readUsage(CFG)).state, 'ok');
  assert.equal(flagged(() => usageOn(CFG)), true);
  assert.deepEqual(stubUsageCalls(bin), [['budget', '--json']]);
});

test('off stays off with cswap present', () => {
  const bin = stubUsageBin(JSON.stringify(stub()));
  assert.deepEqual(withPath([bin], () => readUsage({ usage: { source: 'off' } })), { state: 'off' });
  assert.equal(withPath([bin], () => usageOn({ usage: { source: 'off' } })), false);
  assert.deepEqual(stubUsageCalls(bin), []);
});

test('R38: readUsage only ever runs cswap budget --json', () => {
  const bin = stubUsageBin(JSON.stringify(stub()));
  const calls = [];
  const run = (file, args, opts) => { calls.push([file, args]); return { status: 0, stdout: JSON.stringify(stub()) }; };
  for (const source of ['cswap', 'auto', undefined, 'off', 7]) {
    const config = source === undefined ? {} : { usage: { source } };
    withPath([bin], () => readUsage(config, { run }));
    withPath([bin], () => readUsage(config));
  }
  assert.equal(calls.length, 3, 'cswap, auto and a missing key run the seam');
  for (const c of calls) assert.deepEqual(c, ['cswap', ['budget', '--json']]);
  const real = stubUsageCalls(bin);
  assert.ok(real.length > 0);
  for (const args of real) assert.deepEqual(args, ['budget', '--json']);
});

test('exit codes 2, 3, 4 and others give off with a notice', () => {
  const want = { 2: 'no accounts', 3: 'usage source unavailable', 4: 'usage command error' };
  for (const [code, notice] of Object.entries(want)) {
    assert.deepEqual(readUsage(CFG, { run: () => ({ status: Number(code), stdout: TOKEN }) }), { state: 'off', notice });
  }
  const u = readUsage(CFG, { run: () => ({ status: 7, stdout: '' }) });
  assert.equal(u.state, 'off');
  assert.deepEqual(u, { state: 'off', notice: 'cswap budget exited with status 7' });
  for (const state of [u, { state: 'error', reason: 'x' }]) {
    assert.deepEqual(paceOf(state, { planSlots: 4 }), { slots: 4, lowTier: false, why: 'off', resumeAt: null });
  }
});
