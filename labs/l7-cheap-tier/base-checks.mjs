#!/usr/bin/env node
// Writes base-checks.json: each check of each case, run at the case base (a review case has none).
// Usage: node base-checks.mjs [--key]   With --key it checks the key head of each code case against the baseline rule.
import { readdirSync } from 'node:fs';
import { LAB_DIR, makeClone, runChecks, adjudicate, readJson, writeJson, readFileSync, join, keyShas } from './lib.mjs';

const keyMode = process.argv.includes('--key');
const result = {};
const file = join(LAB_DIR, 'base-checks.json');
let base = null;
if (keyMode) base = readJson(file);
for (const c of readdirSync(join(LAB_DIR, 'cases')).sort()) {
  const cj = readJson(join(LAB_DIR, 'cases', c, 'case.json'));
  if (!cj.checks.length) continue;
  const brief = readFileSync(join(LAB_DIR, 'cases', c, 'brief.md'), 'utf8');
  if (!keyMode) {
    const clone = makeClone(cj.base, brief);
    result[c] = runChecks(clone.dir, cj.checks).map(({ cmd, exit, findings }) => ({ cmd, exit, findings }));
    console.log(c, result[c].map((r) => r.exit).join(' '));
  } else {
    const shas = keyShas(cj.key);
    const clone = makeClone(shas[shas.length - 1], brief);
    const adj = adjudicate(runChecks(clone.dir, cj.checks), base[c]);
    console.log(c, 'key head', adj.map((r) => `${r.exit}${r.pass ? ' pass' : ' FAIL'}`).join(' | '), adj.flatMap((r) => r.new_findings).join(';'));
  }
}
if (!keyMode) writeJson(file, result);
