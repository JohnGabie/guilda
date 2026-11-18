#!/usr/bin/env node
// Prints the markdown tables of RESULTS.md from runs/<arm>. Each arm is compared with B1 on the same cases.
import { readdirSync } from 'node:fs';
import { LAB_DIR, readJson, join, existsSync } from './lib.mjs';

const ARMS = ['P1', 'P2', 'P3', 'B2'];
const load = (arm, c, k) => {
  const d = join(LAB_DIR, 'runs', arm, `${c}-${k}`);
  if (!existsSync(join(d, 'result.json'))) return null;
  const r = readJson(join(d, 'result.json'));
  const rp = join(d, 'rescore.json');
  if (existsSync(rp)) r.pass = readJson(rp).after.pass;
  if (r.kind === 'review') r.rejections = 0;
  return r;
};
const cases = readdirSync(join(LAB_DIR, 'cases')).sort();
const sum = (a) => a.reduce((x, y) => x + y, 0);
const f = (n, d = 0) => n.toFixed(d);
const kindOf = (c) => readJson(join(LAB_DIR, 'cases', c, 'case.json')).kind;

function stats(arm, list) {
  const rows = list.map((c) => ({ c, kind: kindOf(c), runs: [1, 2].map((k) => load(arm, c, k)).filter(Boolean) })).filter((r) => r.runs.length === 2);
  const p2 = (r) => (r.runs.every((x) => x.pass) ? 1 : 0);
  const per = (g) => sum(rows.flatMap((r) => r.runs.map(g))) / (rows.length * 2);
  const kinds = {};
  for (const r of rows) (kinds[r.kind] ||= []).push(p2(r));
  const classes = {};
  for (const r of rows) for (const x of r.runs) for (const c of x.classes) classes[c] = (classes[c] || 0) + 1;
  return {
    rows, n: rows.length, p2: rows.length ? sum(rows.map(p2)) / rows.length : null,
    kinds, rej: sum(rows.flatMap((r) => r.runs.map((x) => x.rejections))),
    wt: per((x) => x.totals.pipeline.weighted_tokens), usd: per((x) => x.totals.pipeline.usd),
    usdHigh: per((x) => x.totals.pipeline.usd_high_haiku_over_100k ?? x.totals.pipeline.usd),
    jwt: per((x) => x.totals.judge.weighted_tokens), jusd: per((x) => x.totals.judge.usd),
    wall: per((x) => x.totals.pipeline.wall_s), classes,
    runsPass: sum(rows.flatMap((r) => r.runs.map((x) => (x.pass ? 1 : 0)))),
  };
}
const out = [];
for (const arm of ARMS) {
  const list = arm === 'B2' ? ['03-T9', '05-T6', '18-T33-review-r1'] : cases.slice(0, 10);
  const a = stats(arm, list), b = stats('B1', list);
  if (!a.n) continue;
  out.push(`### ${arm} on ${a.n} cases (${list[0]} to ${list[list.length - 1]}), compared with B1 on the same cases`, '');
  out.push('| Measure | ' + arm + ' | B1 | Ratio |', '|---|---|---|---|');
  out.push(`| pass^2 (share of cases) | ${f(a.p2, 2)} | ${f(b.p2, 2)} | |`);
  out.push(`| runs that pass | ${a.runsPass} of ${a.n * 2} | ${b.runsPass} of ${b.n * 2} | |`);
  out.push(`| H2 rejections (all runs) | ${a.rej} | ${b.rej} | |`);
  out.push(`| H3 weighted tokens per run (pipeline) | ${f(a.wt)} | ${f(b.wt)} | ${f(a.wt / b.wt, 2)} |`);
  out.push(`| H3 USD per run (pipeline, base price rows) | ${f(a.usd, 3)} | ${f(b.usd, 3)} | ${f(a.usd / b.usd, 2)} |`);
  if (a.usdHigh !== a.usd) out.push(`| H3 USD per run (Haiku all tokens at the over-100K row, upper bound) | ${f(a.usdHigh, 3)} | ${f(b.usd, 3)} | ${f(a.usdHigh / b.usd, 2)} |`);
  out.push(`| Judge weighted tokens per run (apart) | ${f(a.jwt)} | ${f(b.jwt)} | |`);
  out.push(`| Judge USD per run (apart) | ${f(a.jusd, 3)} | ${f(b.jusd, 3)} | |`);
  out.push(`| H4 wall time per run (s) | ${f(a.wall)} | ${f(b.wall)} | ${f(a.wall / b.wall, 2)} |`);
  out.push(`| H5 classes (runner-marked) | ${JSON.stringify(a.classes)} | ${JSON.stringify(b.classes)} | |`, '');
  out.push('| Kind | cases | ' + arm + ' pass^2 | B1 pass^2 | Fit (within 0.10)? |', '|---|---|---|---|---|');
  for (const k of Object.keys(a.kinds)) {
    const av = sum(a.kinds[k]) / a.kinds[k].length, bv = sum(b.kinds[k]) / b.kinds[k].length;
    out.push(`| ${k} | ${a.kinds[k].length} | ${f(av, 2)} | ${f(bv, 2)} | ${av >= bv - 0.10 - 1e-9 ? 'yes' : 'no'} |`);
  }
  out.push('', '| Case | ' + arm + ' runs pass | B1 runs pass | rounds (' + arm + ' k1, k2) |', '|---|---|---|---|');
  for (const r of a.rows) {
    const br = b.rows.find((x) => x.c === r.c);
    out.push(`| ${r.c} | ${r.runs.filter((x) => x.pass).length}/2 | ${br ? br.runs.filter((x) => x.pass).length : '-'}/2 | ${r.runs.map((x) => x.rounds.map((y) => y.verdict.replace('REJECTED-', 'R-').replace('APPROVED', 'A')).join('>')).join(' ; ')} |`);
  }
  if (arm === 'P1' || arm === 'P2') {
    const bad = sum(a.rows.flatMap((r) => r.runs.map((x) => (x.classes.includes('a Reviewer approved a bad run') ? 1 : 0))));
    out.push('', `Runs where the Reviewer approved and the judge failed ("a Reviewer approved a bad run"): ${bad} of ${a.n * 2}.`);
  }
  out.push('');
}
console.log(out.join('\n'));
