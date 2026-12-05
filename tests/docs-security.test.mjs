import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { REPO_ROOT } from './helpers.mjs';

const doc = fs.readFileSync(path.join(REPO_ROOT, 'docs', 'SECURITY.md'), 'utf8');
const section = (heading) => {
  const start = doc.indexOf(`\n## ${heading}\n`);
  assert.notEqual(start, -1, `missing heading: ${heading}`);
  const next = doc.indexOf('\n## ', start + 1);
  return doc.slice(start, next === -1 ? undefined : next);
};

test('S51-5: the Bus pending section says what pending shows', () => {
  const s = section('Bus pending');
  assert.match(s, /pending` prints the pending messages of any address/);
  assert.match(s, /hook does not check the caller of `pending`/);
  assert.match(s, /reads the same messages/);
  assert.match(s, /\.guilda\/bus\//);
  assert.match(s, /R34/);
});

test('T4: the supervisor role limits name the interpreter forms and a script file of the Write tool', () => {
  const s = section('Supervisor role limits');
  assert.match(s, /R36 and R40/);
  assert.match(s, /node -e/);
  assert.match(s, /Write tool/);
  assert.match(s, /`claude` binary that has another name/);
  assert.match(s, /`systemd-run`, `sudo` or `pkexec`/);
  assert.match(s, /`\.git\/config` or `\.git\/hooks`/);
  assert.match(s, /`git-push` under the git exec path/);
  assert.match(s, /`node --test` runs a test file that the Write tool made/);
});

test('T5: the supervisor role limits list the scripts, the programs, the write rules and two known limits', () => {
  const s = section('Supervisor role limits');
  assert.match(s, /These are queue, tick, watch, bus, trace, status, ste-check and check-turn-budget/);
  assert.match(s, /`supervisor-launch` only with `status`/);
  assert.match(s, /`claude plugin eval`/);
  assert.match(s, /Write and Edit only in the worktree roots/);
  assert.match(s, /never in the project folder/);
  assert.match(s, /SIGKILL/);
  assert.match(s, /mutant copies/);
});

test('S51-7: the R32 section lists the refused forms and the safe form', () => {
  const s = section('Commands that R32 refuses');
  assert.match(s, /variable as a program word/);
  assert.match(s, /for f in a b; do \$RUNNER/);
  assert.match(s, /heredoc/);
  assert.match(s, /cmp <\(/);
  assert.match(s, /--session \$SID/);
  assert.match(s, /Write tool/);
  assert.match(s, /node <script>/);
  assert.match(s, /literal/);
});
