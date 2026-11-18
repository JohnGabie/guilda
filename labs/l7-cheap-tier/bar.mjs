#!/usr/bin/env node
// Usage: node bar.mjs <arm>   Prints the tables of BAR.md (pass^2 per case and kind, cost per case) for one arm.
import { readdirSync } from 'node:fs';
import { LAB_DIR, readJson, join, existsSync } from './lib.mjs';

const arm = process.argv[2] || 'B1';
const ORIGINAL = process.argv.includes('--original');
// A rescore.json (offline re-judge with the fixed rules) replaces the pass flag unless --original.
const K = 2;
const cases = readdirSync(join(LAB_DIR, 'cases')).sort();
const rows = [];
for (const c of cases) {
  const runs = [];
  for (let k = 1; k <= K; k++) {
    const p = join(LAB_DIR, 'runs', arm, `${c}-${k}`, 'result.json');
    if (!existsSync(p)) continue;
    const r = readJson(p);
    const rp = join(LAB_DIR, 'runs', arm, `${c}-${k}`, 'rescore.json');
    if (!ORIGINAL && existsSync(rp)) r.pass = readJson(rp).after.pass;
    if (r.kind === 'review') r.rejections = 0; // a review case has no Reviewer of the arm: its verdict words are not rejections
    runs.push(r);
  }
  rows.push({ c, kind: readJson(join(LAB_DIR, 'cases', c, 'case.json')).kind, runs });
}
const med = (a) => { const s = [...a].sort((x, y) => x - y); const n = s.length; return n ? (n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2) : 0; };
const sum = (a) => a.reduce((x, y) => x + y, 0);
const f = (n, d = 0) => n.toFixed(d);

console.log(`| Case | Kind | Runs pass | pass^${K} | Rejections | Weighted tokens (pipeline, mean) | USD (pipeline, mean) | Judge WT (mean) | Judge USD (mean) | Wall s (mean) |`);
console.log('|---|---|---|---|---|---|---|---|---|---|');
const kinds = {};
const wtAll = [], usdAll = [];
for (const r of rows) {
  const n = r.runs.length;
  const passes = r.runs.filter((x) => x.pass).length;
  const p2 = n === K && passes === K ? 1 : 0;
  const mean = (g) => (n ? sum(r.runs.map(g)) / n : 0);
  const wt = mean((x) => x.totals.pipeline.weighted_tokens), usd = mean((x) => x.totals.pipeline.usd);
  wtAll.push(wt); usdAll.push(usd);
  (kinds[r.kind] ||= []).push({ p2, wt, usd });
  console.log(`| ${r.c} | ${r.kind} | ${passes}/${n} | ${p2} | ${sum(r.runs.map((x) => x.rejections))} | ${f(wt)} | ${f(usd, 3)} | ${f(mean((x) => x.totals.judge.weighted_tokens))} | ${f(mean((x) => x.totals.judge.usd), 3)} | ${f(mean((x) => x.totals.pipeline.wall_s))} |`);
}
console.log('\n| Kind | Cases | pass^2 (share of cases with 2 of 2) | Mean WT | Mean USD |');
console.log('|---|---|---|---|---|');
for (const [k, a] of Object.entries(kinds)) {
  console.log(`| ${k} | ${a.length} | ${f(sum(a.map((x) => x.p2)) / a.length, 2)} | ${f(sum(a.map((x) => x.wt)) / a.length)} | ${f(sum(a.map((x) => x.usd)) / a.length, 3)} |`);
}
console.log(`\nMedian per case: weighted tokens ${f(med(wtAll))}, USD ${f(med(usdAll), 3)}. Total USD of pipelines ${f(sum(usdAll) * K, 2)}.`);
const classes = {};
for (const r of rows) for (const x of r.runs) for (const c of x.classes) classes[c] = (classes[c] || 0) + 1;
console.log('Failure classes (runner-marked):', JSON.stringify(classes));
