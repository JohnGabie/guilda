#!/usr/bin/env node
// Runs the test suite with one parent temp folder for the whole run. Folders that tests leak land inside that parent.
// At the end, the parent is removed only when every check of checkRemovable passes (the user's decision of
// 2026-12-07, P2 exception). With --keep or GUILDA_TEST_KEEP=1 the parent stays and its path is printed.
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { KEEP_FLAG, keepLine, keepRequested, keptLine, makeParent, removeParent } from './lib/test-temp.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const keep = args.includes(KEEP_FLAG) || keepRequested(process.env);
const rest = args.filter((a) => a !== KEEP_FLAG);
const patterns = rest.length ? rest : ['tests/**/*.test.mjs'];

// The OS temp folder as it is now, before TMPDIR points at the parent.
const tmpRoot = os.tmpdir();
const { parent, token } = makeParent(tmpRoot);
// No test sees the role of a supervisor run (GUILDA_ROLE): a run inside the supervisor gives the plain results.
const env = { ...process.env, TMPDIR: parent, TMP: parent, TEMP: parent };
delete env.GUILDA_ROLE;
const res = spawnSync(process.execPath, ['--test', ...patterns], { stdio: 'inherit', cwd: root, env });
if (keep) {
  process.stderr.write(keepLine(parent));
} else {
  const reason = removeParent(parent, { tmpRoot, token });
  if (reason) process.stderr.write(keptLine(parent, reason));
}
process.exit(res.status === null ? 1 : res.status);
