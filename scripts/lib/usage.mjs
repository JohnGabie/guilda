import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

/** The time limit of one `cswap budget --json` call, in ms. */
export const USAGE_TIMEOUT_MS = 10000;

/** The notice of each exit code of `cswap budget --json` (spec 5d). */
const EXIT_NOTICES = { 2: 'no accounts', 3: 'usage source unavailable', 4: 'usage command error' };
/** The advice words that pass the data guard. Another value reads as 'unknown'. */
const ADVICE_WORDS = new Set(['can_speed_up', 'ok', 'slow_down', 'blocked']);

const defaultRun = (file, args, opts) => spawnSync(file, args, { ...opts, shell: false, encoding: 'utf8' });

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
/** The longest string the guard keeps. */
const MAX_STRING = 64;
const isText = (v) => typeof v === 'string' && v.length <= MAX_STRING && !v.includes('@');
/** The types of a kept value. A value of another type is dropped. */
const TYPES = {
  str: isText,
  strOrNull: (v) => v === null || isText(v),
  num: (v) => typeof v === 'number' && Number.isFinite(v),
  int: (v) => Number.isInteger(v),
};
/** Keep each field of the schema { key: type } whose value has that type. */
const pick = (obj, schema) => {
  const out = {};
  if (isObject(obj)) for (const [k, type] of Object.entries(schema)) if (TYPES[type](obj[k])) out[k] = obj[k];
  return out;
};
const WINDOW = { usedPercent: 'num', resetsAt: 'strOrNull' };
const windowOf = (w) => (isObject(w) ? pick(w, WINDOW) : undefined);

/**
 * The data guard (D22): keep only the listed fields. An account id with an `@` becomes `account-<n>` (1-based).
 * Returns { budget, notices }. The raw object is never kept, written or logged.
 */
function guard(raw) {
  const notices = [];
  const budget = pick(raw, { schemaVersion: 'int', status: 'str', fetchedAt: 'str' });
  budget.advice = ADVICE_WORDS.has(raw.advice) ? raw.advice : 'unknown';
  if (isObject(raw.fleet)) {
    budget.fleet = pick(raw.fleet, { accounts: 'int', capacityUnits: 'num', remainingUnits: 'num', usableNow: 'int', nextUsableAt: 'strOrNull' });
  }
  if (Array.isArray(raw.resets)) budget.resets = raw.resets.filter(isObject).map((r) => pick(r, { at: 'str' }));
  if (Array.isArray(raw.accounts)) {
    budget.accounts = raw.accounts.filter(isObject).map((a, i) => {
      const acct = pick(a, { id: 'str', plan: 'str' });
      if (typeof a.id === 'string' && a.id.includes('@')) {
        acct.id = `account-${i + 1}`;
        notices.push(`account ${i + 1}: the id had an @ and was replaced`);
      }
      const five = windowOf(a.fiveHour);
      const seven = windowOf(a.sevenDay);
      if (five) acct.fiveHour = five;
      if (seven) acct.sevenDay = seven;
      return acct;
    });
  }
  return { budget, notices };
}

/** The source of a config: `auto` when the key is missing (the default), else the value as written. */
const sourceOf = (config) => config?.usage?.source ?? 'auto';
/** The result of source `auto` when the cswap command is not installed. */
const NO_CSWAP = Object.freeze({ state: 'off', reason: 'no cswap' });
const notFound = (err) => err?.code === 'ENOENT';

/**
 * The env flag that hides the installed cswap command from source `auto`: with the value '1', `auto` reads cswap as
 * not installed and runs nothing. The tests set it (tests/helpers.mjs), so no test runs the real command and no result
 * depends on the machine. It is a read-only off switch, so it is safe to honor anywhere. It holds for each `run` of
 * readUsage, because a caller seam (watch.mjs) can run the installed command. It does not change source `cswap`, the
 * choice of the user.
 */
export const NO_CSWAP_ENV = 'GUILDA_TEST_NO_CSWAP';
const cswapHidden = (env = process.env) => env[NO_CSWAP_ENV] === '1';

/**
 * True when an executable regular file `name` is in a folder of PATH. Runs nothing. Never throws.
 */
export function onPath(name, env = process.env) {
  for (const dir of String(env.PATH ?? '').split(path.delimiter)) {
    if (!dir) continue;
    const file = path.join(dir, name);
    try {
      fs.accessSync(file, fs.constants.X_OK);
      if (fs.statSync(file).isFile()) return true;
    } catch {
      // next folder
    }
  }
  return false;
}

/**
 * True when guilda uses the cswap budget: source `cswap`, or source `auto` (or missing) with cswap on PATH and
 * NO_CSWAP_ENV not set. Runs nothing. Never throws.
 */
export function usageOn(config, env = process.env) {
  const source = sourceOf(config);
  return source === 'cswap' || (source === 'auto' && !cswapHidden(env) && onPath('cswap', env));
}

/**
 * Read the cswap budget.
 * { state: 'off', notice? | reason? } | { state: 'error', reason } | { state: 'ok', budget, notices? }. Never throws.
 * Source `cswap` always runs the command. Source `auto` (the default, also a missing key) runs it too, but a missing
 * command, or NO_CSWAP_ENV=1, gives { state: 'off', reason: 'no cswap' } with no notice.
 * Source `off` or another value runs nothing.
 * A non-zero exit code gives 'off' with a notice (spec 5d). The only command is `cswap budget --json` (R38).
 * `run(file, args, opts) -> { status, stdout }` is the test seam; it may throw.
 */
export function readUsage(config, { run = defaultRun } = {}) {
  const source = sourceOf(config);
  if (source !== 'cswap' && source !== 'auto') return { state: 'off' };
  const auto = source === 'auto';
  if (auto && cswapHidden()) return { ...NO_CSWAP };
  try {
    const res = run('cswap', ['budget', '--json'], { timeout: USAGE_TIMEOUT_MS });
    if (auto && notFound(res?.error)) return { ...NO_CSWAP };
    if (res?.error) return { state: 'error', reason: `cswap failed: ${res.error.message}` };
    if (res?.signal) return { state: 'error', reason: `cswap stopped by ${res.signal}` };
    if (res?.status !== 0) {
      return { state: 'off', notice: EXIT_NOTICES[res?.status] ?? `cswap budget exited with status ${res?.status}` };
    }
    let raw;
    try {
      raw = JSON.parse(String(res.stdout).trim());
    } catch {
      return { state: 'error', reason: 'bad JSON' };
    }
    if (!isObject(raw)) return { state: 'error', reason: 'cswap budget did not print a JSON object' };
    const { budget, notices } = guard(raw);
    return notices.length > 0 ? { state: 'ok', budget, notices } : { state: 'ok', budget };
  } catch (err) {
    if (auto && notFound(err)) return { ...NO_CSWAP };
    return { state: 'error', reason: `cswap budget unreadable: ${err?.message ?? err}` };
  }
}
