import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const wrapper = path.join(root, 'scripts', 'test-run.mjs');

function run(body, extraEnv = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guilda-test-run-fixture-'));
  const out = path.join(dir, 'tmpdir.txt');
  const file = path.join(dir, 'fx.test.mjs');
  fs.writeFileSync(file, body.replaceAll('__OUT__', JSON.stringify(out)));
  // Inside node --test, NODE_TEST_CONTEXT makes a nested run act as a child; drop it.
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  // Start with TMPDIR, TMP and TEMP set elsewhere, so the wrapper must override each.
  env.TMPDIR = env.TMP = env.TEMP = os.tmpdir();
  Object.assign(env, extraEnv);
  const r = spawnSync(process.execPath, [wrapper, file], { encoding: 'utf8', cwd: root, env });
  const m = /guilda test temp folder: (.+)\n/.exec(r.stderr);
  return { r, out, parent: m && m[1] };
}

const passing = `import {test} from 'node:test'; import fs from 'node:fs'; import os from 'node:os';
test('x', () => { fs.writeFileSync(__OUT__, os.tmpdir()); });`;
const failing = `import {test} from 'node:test'; import assert from 'node:assert';
test('x', () => { assert.equal(1, 2); });`;

test('S51-1 child temp dir is inside the printed parent', () => {
  const { out, parent } = run(passing);
  assert.ok(parent, 'parent line printed');
  assert.ok(path.basename(parent).startsWith('guilda-test-run-'));
  assert.ok(fs.readFileSync(out, 'utf8').startsWith(parent));
});

test('S51-2 parent survives and wrapper has no delete call', () => {
  const { parent } = run(passing);
  assert.ok(fs.existsSync(parent));
  const src = fs.readFileSync(wrapper, 'utf8');
  assert.doesNotMatch(src, /\b(rm|rmSync|unlink|unlinkSync|rmdir|rmdirSync)\s*\(/);
});

test('S51-3 package.json test script', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  assert.equal(pkg.scripts.test, 'node scripts/test-run.mjs');
});

test('the child run has no GUILDA_ROLE, also when the wrapper gets the supervisor role', () => {
  const role = `import {test} from 'node:test'; import fs from 'node:fs';
test('x', () => { fs.writeFileSync(__OUT__, String(process.env.GUILDA_ROLE)); });`;
  const { r, out } = run(role, { GUILDA_ROLE: 'supervisor' });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(fs.readFileSync(out, 'utf8'), 'undefined');
});

test('S51-4 exit code follows the child', () => {
  assert.equal(run(passing).r.status, 0);
  assert.notEqual(run(failing).r.status, 0);
});
