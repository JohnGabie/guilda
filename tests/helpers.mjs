import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** The PATH folders that hold no `cswap` file. */
const withoutUsageBin = (value) =>
  String(value ?? '').split(path.delimiter).filter((d) => d && !fs.existsSync(path.join(d, 'cswap')));

// The usage source is `auto` by default, so a run with a config that has no usage key reads the budget when the usage
// command is on PATH. No test may run the real command, and a result must not depend on the machine: each test file
// that imports this module runs with no PATH folder that holds it, as on a machine where it is not installed. A test
// that wants the budget puts a stub folder (stubUsageBin) in front of PATH.
process.env.PATH = withoutUsageBin(process.env.PATH).join(path.delimiter);

export const MINIMAL_CONFIG = {
  guildaVersion: '0.1.0',
  languages: { replies: 'en', docs: 'en' },
  tiers: { master: 'opus', journeyman: 'sonnet', apprentice: 'haiku' },
  writing: { free: [], exceptions: [] },
  security: { enabled: false, riskAreas: [] },
  checks: [],
};

/** Make a temp project dir (name has a space). Never removed. */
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
  const env = { ...process.env };
  delete env.GUILDA_ROLE;
  return { ...env, ...extra };
}

/**
 * The env for a child process that may read the usage budget: testEnv() with no PATH folder that holds a `cswap` file,
 * and the `first` folders in front. So no test runs the real usage command, and the result does not depend on the
 * machine. A test that wants the budget puts a stub folder (stubUsageBin) in `first`.
 */
export function usageEnv(first = []) {
  return testEnv({ PATH: [...first, ...withoutUsageBin(process.env.PATH)].join(path.delimiter) });
}

/**
 * A temp folder with a stub `cswap` that prints `stdout` and exits 0. Each run appends its arguments as one JSON line
 * to calls.jsonl in the folder. Returns the folder. Never removed.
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
