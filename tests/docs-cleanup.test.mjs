import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { REPO_ROOT } from './helpers.mjs';

const doc = fs.readFileSync(path.join(REPO_ROOT, 'docs', 'CLEANUP.md'), 'utf8');

test('S51-10: each remove command comes after a list command', () => {
  const finds = [...doc.matchAll(/^find .*$/gm)].map((m) => m.index);
  const removes = [...doc.matchAll(/^rm -rf -- /gm)].map((m) => m.index);
  assert.equal(removes.length, 2);
  assert.equal(finds.length, 2);
  assert.ok(finds[0] < removes[0], 'list before the first remove');
  assert.ok(finds[1] < removes[1], 'list before the second remove');
  assert.ok(removes[0] < finds[1], 'the first remove is before the second list');
  assert.match(doc, /Reviewer temp copies are made with mkdtemp\. Read the list of the OS temp folder first, and remove only the folders\s+that you know are reviewer copies\./);
  assert.doesNotMatch(doc, /guilda-review/);
  assert.match(doc, /Always read the list first/);
});

test('S51-10: the test parent name, the cache list command and the agents line', () => {
  assert.match(doc, /guilda-test-run-\*/);
  assert.ok(doc.includes('find "${XDG_CACHE_HOME:-$HOME/.cache}" -maxdepth 2 -name \'t9q*\''));
  assert.match(doc, /Agents must not remove these folders\./);
  assert.match(doc, /Agents never run the remove\s+commands/);
});

test('the test parent section says the runner removes its own parent, and when a parent stays', () => {
  assert.match(doc, /The test runner and the helpers remove their own parent at the end of the run\./);
  assert.ok(doc.includes('`guilda test temp folder kept: <path> (<reason>)`'));
  assert.ok(doc.includes('`--keep`') && doc.includes('`GUILDA_TEST_KEEP=1`'));
  assert.match(doc, /a run of an older version, which removed nothing/);
});

test('S51-10: no absolute machine path and no email', () => {
  assert.doesNotMatch(doc, /\/home\/|\/Users\/|[A-Za-z]:\\/);
  assert.doesNotMatch(doc, /[\w.+-]+@[\w-]+\.[\w.]+/);
});
