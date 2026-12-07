import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import './helpers.mjs';
import { checkRemovable, MARKER_NAME, PARENT_PREFIX } from '../scripts/lib/test-temp.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const wrapper = path.join(root, 'scripts', 'test-run.mjs');
const helpersUrl = pathToFileURL(path.join(root, 'tests', 'helpers.mjs')).href;

// Each run gets its own tmp root, made here with mkdtemp: the wrapper never sees the real OS temp folder as its root.
function fixture(body, extra = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guilda-test-run-fixture-'));
  const tmpRoot = path.join(dir, 'root');
  fs.mkdirSync(tmpRoot);
  const out = path.join(dir, 'tmpdir.txt');
  const outside = path.join(dir, 'outside.txt');
  fs.writeFileSync(outside, 'keep me');
  const file = path.join(dir, 'fx.test.mjs');
  let text = body.replaceAll('__OUT__', JSON.stringify(out)).replaceAll('__OUTSIDE__', JSON.stringify(outside));
  text = text.replaceAll('__HELPERS__', JSON.stringify(helpersUrl));
  for (const [k, v] of Object.entries(extra)) text = text.replaceAll(k, JSON.stringify(v));
  fs.writeFileSync(file, text);
  // Inside node --test, NODE_TEST_CONTEXT makes a nested run act as a child; drop it.
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  delete env.GUILDA_TEST_KEEP;
  env.TMPDIR = env.TMP = env.TEMP = tmpRoot;
  return { dir, tmpRoot, out, outside, file, env };
}

function run(body, { extraEnv = {}, args = [] } = {}) {
  const fx = fixture(body);
  Object.assign(fx.env, extraEnv);
  const r = spawnSync(process.execPath, [wrapper, ...args, fx.file], { encoding: 'utf8', cwd: root, env: fx.env });
  const m = /guilda test temp folder: (.+)\n/.exec(r.stderr);
  return { ...fx, r, parent: m && m[1] };
}

const runParents = (tmpRoot) => fs.readdirSync(tmpRoot).filter((n) => n.startsWith(PARENT_PREFIX));

const passing = `import {test} from 'node:test'; import fs from 'node:fs'; import os from 'node:os';
test('x', () => { fs.writeFileSync(__OUT__, os.tmpdir()); fs.mkdtempSync(os.tmpdir() + '/leak-'); });`;
const failing = `import {test} from 'node:test'; import assert from 'node:assert'; import fs from 'node:fs'; import os from 'node:os';
test('x', () => { fs.writeFileSync(__OUT__, os.tmpdir()); assert.equal(1, 2); });`;

test('S51-1 child temp dir is inside the printed parent (--keep)', () => {
  const { r, out, parent, tmpRoot } = run(passing, { args: ['--keep'] });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(parent, 'parent line printed');
  assert.ok(path.basename(parent).startsWith(PARENT_PREFIX));
  assert.equal(path.dirname(parent), tmpRoot);
  assert.ok(fs.readFileSync(out, 'utf8').startsWith(parent));
  assert.ok(fs.existsSync(parent), '--keep keeps the parent');
});

test('GUILDA_TEST_KEEP=1 keeps the parent and prints it', () => {
  const { r, parent } = run(passing, { extraEnv: { GUILDA_TEST_KEEP: '1' } });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(parent, 'parent line printed');
  assert.ok(fs.existsSync(parent));
});

test('a run removes its own parent, and a symbolic link inside it is not followed', () => {
  const body = `import {test} from 'node:test'; import fs from 'node:fs'; import os from 'node:os';
test('x', () => { fs.writeFileSync(__OUT__, os.tmpdir()); fs.mkdtempSync(os.tmpdir() + '/leak-');
  fs.symlinkSync(__OUTSIDE__, os.tmpdir() + '/link'); });`;
  const { r, out, outside, tmpRoot } = run(body);
  assert.equal(r.status, 0, r.stderr);
  const parent = fs.readFileSync(out, 'utf8');
  assert.ok(path.basename(parent).startsWith(PARENT_PREFIX));
  assert.equal(path.dirname(parent), tmpRoot);
  assert.equal(fs.existsSync(parent), false, 'the parent is removed');
  assert.deepEqual(runParents(tmpRoot), []);
  assert.equal(fs.readFileSync(outside, 'utf8'), 'keep me', 'the link target outside survives');
  assert.doesNotMatch(r.stderr, /guilda test temp folder/);
});

test('a failed check prints the kept line and removes nothing', () => {
  const body = `import {test} from 'node:test'; import fs from 'node:fs'; import os from 'node:os';
test('x', () => { fs.writeFileSync(__OUT__, os.tmpdir());
  fs.writeFileSync(os.tmpdir() + '/' + __MARKER__, JSON.stringify({ pid: 1, token: 'not-the-token' })); });`;
  const fx = fixture(body, { __MARKER__: MARKER_NAME });
  const r = spawnSync(process.execPath, [wrapper, fx.file], { encoding: 'utf8', cwd: root, env: fx.env });
  assert.equal(r.status, 0, r.stderr);
  const parent = fs.readFileSync(fx.out, 'utf8');
  assert.ok(r.stderr.includes(`guilda test temp folder kept: ${parent} (`), r.stderr);
  assert.match(r.stderr, /token/);
  assert.ok(fs.existsSync(parent), 'the parent stays');
  assert.ok(fs.existsSync(path.join(parent, MARKER_NAME)));
});

test('S51-3 package.json test script', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  assert.equal(pkg.scripts.test, 'node scripts/test-run.mjs');
});

test('the child run has no GUILDA_ROLE, also when the wrapper gets the supervisor role', () => {
  const role = `import {test} from 'node:test'; import fs from 'node:fs';
test('x', () => { fs.writeFileSync(__OUT__, String(process.env.GUILDA_ROLE)); });`;
  const { r, out } = run(role, { extraEnv: { GUILDA_ROLE: 'supervisor' } });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(fs.readFileSync(out, 'utf8'), 'undefined');
});

test('S51-4 exit code follows the child, and the parent of a failed run is removed too', () => {
  assert.equal(run(passing).r.status, 0);
  const bad = run(failing);
  assert.equal(bad.r.status, 1);
  assert.equal(fs.existsSync(fs.readFileSync(bad.out, 'utf8')), false);
  assert.deepEqual(runParents(bad.tmpRoot), []);
});

test('inside a runner parent, the helpers make no second parent', () => {
  const body = `import __HELPERS__; import {test} from 'node:test'; import fs from 'node:fs'; import os from 'node:os';
test('x', () => { fs.writeFileSync(__OUT__, os.tmpdir()); });`;
  const { r, out, tmpRoot, parent } = run(body, { args: ['--keep'] });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(fs.readFileSync(out, 'utf8'), parent);
  assert.deepEqual(runParents(tmpRoot), [path.basename(parent)]);
});

test('a direct node --test run with the helpers leaves no parent in its tmp root', () => {
  const body = `import __HELPERS__; import {test} from 'node:test'; import fs from 'node:fs'; import os from 'node:os';
test('x', () => { const d = fs.mkdtempSync(os.tmpdir() + '/guilda test leak '); fs.writeFileSync(__OUT__, d); });`;
  const fx = fixture(body);
  const r = spawnSync(process.execPath, ['--test', fx.file], { encoding: 'utf8', cwd: root, env: fx.env });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const leak = fs.readFileSync(fx.out, 'utf8');
  const parent = path.dirname(leak);
  assert.ok(path.basename(parent).startsWith(PARENT_PREFIX), leak);
  assert.equal(path.dirname(parent), fx.tmpRoot);
  assert.equal(fs.existsSync(leak), false);
  assert.deepEqual(runParents(fx.tmpRoot), []);
});

test('a direct node --test run with GUILDA_TEST_KEEP=1 keeps its parent', () => {
  const body = `import __HELPERS__; import {test} from 'node:test'; import fs from 'node:fs'; import os from 'node:os';
test('x', () => { fs.writeFileSync(__OUT__, os.tmpdir()); });`;
  const fx = fixture(body);
  fx.env.GUILDA_TEST_KEEP = '1';
  const r = spawnSync(process.execPath, ['--test', fx.file], { encoding: 'utf8', cwd: root, env: fx.env });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const parent = fs.readFileSync(fx.out, 'utf8');
  assert.equal(path.dirname(parent), fx.tmpRoot);
  assert.ok(fs.existsSync(parent));
});

// checkRemovable is pure: it reads and returns a reason, and never deletes. Its fixtures live in a mkdtemp folder.
function checkFixture() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'guilda-test-temp-check-'));
  const tmpRoot = path.join(base, 'root');
  fs.mkdirSync(tmpRoot);
  const make = (dir, token) => {
    fs.mkdirSync(dir);
    if (token !== undefined) fs.writeFileSync(path.join(dir, MARKER_NAME), JSON.stringify({ pid: 1, token }));
    return dir;
  };
  return { base, tmpRoot, make };
}

test('checkRemovable accepts the parent that a run made', () => {
  const { tmpRoot, make } = checkFixture();
  const parent = make(path.join(tmpRoot, `${PARENT_PREFIX}ok`), 't1');
  assert.equal(checkRemovable(parent, { tmpRoot, token: 't1' }), null);
  assert.ok(fs.existsSync(parent), 'nothing deleted');
});

test('checkRemovable refuses a relative path', () => {
  assert.match(checkRemovable(`${PARENT_PREFIX}x`, { tmpRoot: '/made/up/tmp', token: 't1' }), /absolute/);
  assert.match(checkRemovable('', { tmpRoot: '/made/up/tmp', token: 't1' }), /absolute/);
  assert.match(checkRemovable(undefined, { tmpRoot: '/made/up/tmp', token: 't1' }), /absolute/);
});

test('checkRemovable refuses a path outside the tmp root', () => {
  assert.match(checkRemovable(`/made/up/else/${PARENT_PREFIX}x`, { tmpRoot: '/made/up/tmp', token: 't1' }), /outside/);
  assert.match(checkRemovable(`/made/up/tmp/a/${PARENT_PREFIX}x`, { tmpRoot: '/made/up/tmp', token: 't1' }), /outside/);
  assert.match(checkRemovable('/made/up/tmp', { tmpRoot: '/made/up/tmp', token: 't1' }), /outside|prefix/);
  const { base, tmpRoot, make } = checkFixture();
  fs.mkdirSync(path.join(base, 'other'));
  const elsewhere = make(path.join(base, 'other', `${PARENT_PREFIX}x`), 't1');
  assert.match(checkRemovable(elsewhere, { tmpRoot, token: 't1' }), /outside/);
  assert.match(checkRemovable(`/made/up/tmp/${PARENT_PREFIX}x`, { tmpRoot: 'made/up/tmp', token: 't1' }), /tmp root/);
  assert.ok(fs.existsSync(elsewhere), 'nothing deleted');
});

test('checkRemovable refuses a wrong prefix', () => {
  assert.match(checkRemovable('/made/up/tmp/other-run-x', { tmpRoot: '/made/up/tmp', token: 't1' }), /prefix/);
  const { tmpRoot, make } = checkFixture();
  const wrong = make(path.join(tmpRoot, 'other-run-x'), 't1');
  assert.match(checkRemovable(wrong, { tmpRoot, token: 't1' }), /prefix/);
  assert.ok(fs.existsSync(wrong), 'nothing deleted');
});

test('checkRemovable refuses a symbolic link and a non-folder', () => {
  const { base, tmpRoot, make } = checkFixture();
  const real = make(path.join(base, `${PARENT_PREFIX}real`), 't1');
  const link = path.join(tmpRoot, `${PARENT_PREFIX}link`);
  fs.symlinkSync(real, link);
  assert.match(checkRemovable(link, { tmpRoot, token: 't1' }), /symbolic link/);
  const file = path.join(tmpRoot, `${PARENT_PREFIX}file`);
  fs.writeFileSync(file, 'x');
  assert.match(checkRemovable(file, { tmpRoot, token: 't1' }), /not a folder/);
  assert.match(checkRemovable(path.join(tmpRoot, `${PARENT_PREFIX}none`), { tmpRoot, token: 't1' }), /missing/);
  assert.ok(fs.existsSync(real) && fs.existsSync(link) && fs.existsSync(file), 'nothing deleted');
});

test('checkRemovable refuses a missing marker and a marker that is not a regular file', () => {
  const { base, tmpRoot, make } = checkFixture();
  const bare = make(path.join(tmpRoot, `${PARENT_PREFIX}bare`));
  assert.match(checkRemovable(bare, { tmpRoot, token: 't1' }), /marker/);
  const linked = make(path.join(tmpRoot, `${PARENT_PREFIX}linked`));
  const markerElsewhere = path.join(base, 'marker.json');
  fs.writeFileSync(markerElsewhere, JSON.stringify({ pid: 1, token: 't1' }));
  fs.symlinkSync(markerElsewhere, path.join(linked, MARKER_NAME));
  assert.match(checkRemovable(linked, { tmpRoot, token: 't1' }), /marker/);
  const garbled = make(path.join(tmpRoot, `${PARENT_PREFIX}garbled`));
  fs.writeFileSync(path.join(garbled, MARKER_NAME), 'not json');
  assert.match(checkRemovable(garbled, { tmpRoot, token: 't1' }), /marker/);
  assert.ok(fs.existsSync(bare) && fs.existsSync(linked) && fs.existsSync(garbled), 'nothing deleted');
});

test('checkRemovable refuses a wrong token and an empty token', () => {
  const { tmpRoot, make } = checkFixture();
  const parent = make(path.join(tmpRoot, `${PARENT_PREFIX}tok`), 't1');
  assert.match(checkRemovable(parent, { tmpRoot, token: 't2' }), /token/);
  assert.match(checkRemovable(parent, { tmpRoot, token: '' }), /token/);
  assert.match(checkRemovable(parent, { tmpRoot }), /token/);
  const empty = make(path.join(tmpRoot, `${PARENT_PREFIX}empty`), '');
  assert.match(checkRemovable(empty, { tmpRoot, token: '' }), /token/);
  assert.ok(fs.existsSync(parent) && fs.existsSync(empty), 'nothing deleted');
});
