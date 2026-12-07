import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { NO_CSWAP_ENV } from '../scripts/lib/usage.mjs';
import { isRunParent, keepLine, keepRequested, keptLine, makeParent, removeParent } from '../scripts/lib/test-temp.mjs';

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// A direct `node --test` run (not through scripts/test-run.mjs) gets its own parent temp folder for this process:
// os.tmpdir() reads TMPDIR, TMP and TEMP at each call, so each temp folder of the process and of its children lands in
// the parent. At exit the parent is removed only when every check of checkRemovable passes (P2 exception). Inside a
// parent that a runner or a parent process made, nothing changes: that maker removes it. GUILDA_TEST_KEEP=1 keeps it.
if (!isRunParent(os.tmpdir())) {
  const tmpRoot = os.tmpdir();
  const keep = keepRequested(process.env);
  const { parent, token } = makeParent(tmpRoot);
  process.env.TMPDIR = process.env.TMP = process.env.TEMP = parent;
  process.on('exit', () => {
    if (keep) {
      process.stderr.write(keepLine(parent));
      return;
    }
    const reason = removeParent(parent, { tmpRoot, token });
    if (reason) process.stderr.write(keptLine(parent, reason));
  });
}

// The usage source is `auto` by default, so a run with a config that has no usage key reads the budget when the usage
// command is on PATH. No test may run the real command, and a result must not depend on the machine. So each test file
// that imports this module, and each child that inherits its env, runs with NO_CSWAP_ENV=1: source `auto` reads the
// usage command as not installed. PATH does not change. A test that wants the budget uses usageEnv([stub folder]).
process.env[NO_CSWAP_ENV] = '1';

export const MINIMAL_CONFIG = {
  guildaVersion: '0.1.0',
  languages: { replies: 'en', docs: 'en' },
  tiers: { master: 'opus', journeyman: 'sonnet', apprentice: 'haiku' },
  writing: { free: [], exceptions: [] },
  security: { enabled: false, riskAreas: [] },
  checks: [],
};

/** Make a temp project dir (name has a space). It lives in the parent temp folder of the run, removed at its end. */
export function tempProject({ config, rules, git } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guilda test '));
  if (config !== undefined || rules !== undefined) {
    fs.mkdirSync(path.join(dir, '.guilda'), { recursive: true });
  }
  if (config !== undefined) {
    const text = typeof config === 'string' ? config : JSON.stringify(config, null, 2);
    fs.writeFileSync(path.join(dir, '.guilda', 'config.json'), text);
  }
  if (rules !== undefined) fs.writeFileSync(path.join(dir, '.guilda', 'rules.md'), rules);
  if (git) {
    spawnSync('git', ['init'], { cwd: dir, stdio: 'ignore' });
    spawnSync('git', ['config', 'user.name', 'Guilda Test'], { cwd: dir, stdio: 'ignore' });
    spawnSync('git', ['config', 'user.email', 'test@example.com'], { cwd: dir, stdio: 'ignore' });
  }
  return dir;
}

/**
 * The env for a child process of a test: the env of the test run with no GUILDA_ROLE, then `extra`. A test that wants
 * the supervisor role sets it in `extra`. So a test run inside a supervisor run (env role `supervisor`) gives the same
 * results as a run in a plain shell.
 */
export function testEnv(extra = {}) {
  const env = { ...process.env, [NO_CSWAP_ENV]: '1' };
  delete env.GUILDA_ROLE;
  return { ...env, ...extra };
}

/**
 * The env for a child process that may read the usage budget: testEnv() with the `first` folders in front of PATH.
 * With no `first` folder, NO_CSWAP_ENV stays set: the usage command reads as not installed. With a stub folder
 * (stubUsageBin) in `first`, NO_CSWAP_ENV is removed, so source `auto` finds and runs the stub, never the real command.
 */
export function usageEnv(first = []) {
  const env = testEnv({ PATH: [...first, process.env.PATH ?? ''].join(path.delimiter) });
  if (first.length > 0) delete env[NO_CSWAP_ENV];
  return env;
}

/**
 * A temp folder with a stub `cswap` that prints `stdout` and exits 0. Each run appends its arguments as one JSON line
 * to calls.jsonl in the folder. Returns the folder. It lives in the parent temp folder of the run.
 */
export function stubUsageBin(stdout) {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'guilda stub usage '));
  const body = `#!${process.execPath}
const fs = require('node:fs');
fs.appendFileSync(__dirname + '/calls.jsonl', JSON.stringify(process.argv.slice(2)) + '\\n');
process.stdout.write(${JSON.stringify(stdout)});
`;
  fs.writeFileSync(path.join(bin, 'cswap'), body, { mode: 0o755 });
  return bin;
}

/** The argument lists of each run of a stubUsageBin folder, or [] when it never ran. */
export function stubUsageCalls(bin) {
  const file = path.join(bin, 'calls.jsonl');
  if (!fs.existsSync(file)) return [];
  return fs.readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
}

/** Run a hook script (path relative to the repository root) with JSON on stdin. `env` is added to testEnv(). */
export function runHook(script, input, projectDir, env = {}) {
  const r = spawnSync(process.execPath, [path.join(REPO_ROOT, script)], {
    input: JSON.stringify(input),
    encoding: 'utf8',
    cwd: projectDir,
    env: testEnv({ CLAUDE_PROJECT_DIR: projectDir, CLAUDE_PLUGIN_ROOT: REPO_ROOT, ...env }),
  });
  return { code: r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
}
