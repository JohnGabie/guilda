#!/usr/bin/env node
// L7-V2: the judge scores 10 items with a known answer. Usage: node judge-gate.mjs <round number>
// 5 key items (expected PASS) and 5 round-1 commits that the real review rejected (expected FAIL).
import { basename } from 'node:path';
import {
  LAB_DIR, makeClone, prepareBrief, runChecks, adjudicate, baseChecks, git, judge, readJson, writeJson, readFileSync, join, keyShas, UsageLimit, EXIT_USAGE_LIMIT,
} from './lib.mjs';

const KEY_ITEMS = ['02-T5', '03-T9', '05-T6', '10-L58-APPLY', '14-SK8'];
const BAD_ITEMS = ['01-T2', '04-T33', '07-T34', '08-T13', '11-SK2'];

async function runItem(caseName, expected) {
  const dir = join(LAB_DIR, 'cases', caseName);
  const caseJson = readJson(join(dir, 'case.json'));
  const briefRaw = readFileSync(join(dir, 'brief.md'), 'utf8');
  const shas = keyShas(caseJson.key);
  if (expected === 'PASS' && shas.length !== 1) throw new Error(`${caseName}: key item needs one commit`);
  const commit = shas[0];
  const clone = makeClone(commit, briefRaw);
  const checks = adjudicate(runChecks(clone.dir, caseJson.checks), baseChecks()[caseName]);
  const diff = git(clone.dir, 'diff', `${commit}^..${commit}`);
  const { judge: v, record } = await judge({ brief: prepareBrief(briefRaw, clone), caseJson, runText: diff, checks });
  return {
    case: caseName, commit, expected, got: v.verdict, agree: v.verdict === expected, why: v.why,
    checks: checks.map((c) => `${c.exit}${c.pass && c.exit ? ' (base rule pass)' : ''}`), diff_bytes: diff.length,
    judge_weighted_tokens: record.weighted_tokens, judge_usd: record.usd, judge_wall_s: record.wall_s,
  };
}

async function main() {
  const round = process.argv[2] || '1';
  const items = [...KEY_ITEMS.map((c) => [c, 'PASS']), ...BAD_ITEMS.map((c) => [c, 'FAIL'])];
  const rows = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      rows[i] = await runItem(...items[i]);
      console.log(`${rows[i].case} expected ${rows[i].expected} got ${rows[i].got}`);
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  const agree = rows.filter((r) => r.agree).length;
  const out = { round: Number(round), agree, total: rows.length, bar: 9, gate: agree >= 9 ? 'PASS' : 'FAIL', rows };
  writeJson(join(LAB_DIR, 'runs', '_v2', `round-${round}.json`), out);
  console.log(`V2 round ${round}: ${agree}/${rows.length} agree -> ${out.gate}`);
}

main().catch((e) => {
  if (e instanceof UsageLimit) { console.error('usage limit'); process.exit(EXIT_USAGE_LIMIT); }
  console.error(e.stack || e);
  process.exit(1);
});
