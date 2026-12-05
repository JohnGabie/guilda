#!/usr/bin/env node
// Runs the test suite with one parent temp folder for the whole run.
// Folders that tests leak land inside that parent. This script removes nothing.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const patterns = args.length ? args : ['tests/**/*.test.mjs'];

const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'guilda-test-run-'));
const res = spawnSync(process.execPath, ['--test', ...patterns], {
  stdio: 'inherit',
  cwd: root,
  env: { ...process.env, TMPDIR: parent, TMP: parent, TEMP: parent },
});
process.stderr.write(`guilda test temp folder: ${parent}\n`);
process.exit(res.status === null ? 1 : res.status);
