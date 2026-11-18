#!/usr/bin/env node
// Usage: node probe.mjs <arm> [B1]   Tables of the L7-PROBE for the 10 hook cases (05, 06, 07, 08, 21 to 26), k = 2.
// With a second arm name it also prints the ratios of <arm> to that arm. A rescore.json replaces the pass flag.
import { LAB_DIR, readJson, join, existsSync } from './lib.mjs';

export const HOOK_CASES = ['05-T6', '06-T14', '07-T34', '08-T13', '21-T7', '22-T15', '23-T24', '24-T31', '25-T30', '26-T27'];
const load = (arm, c, k) => {
  const d = join(LAB_DIR, 'runs', arm, `${c}-${k}`);
  if (!existsSync(join(d, 'result.json'))) return null;
  const r = readJson(join(d, 'result.json'));
  const rp = join(d, 'rescore.json');
  if (existsSync(rp)) r.pass = readJson(rp).after.pass;
  return r;
};
const sum = (a) => a.reduce((x, y) => x + y, 0);
const f = (n, d = 0) => n.toFixed(d);
export function stats(arm) {
  const rows = HOOK_CASES.map((c) => ({ c, runs: [1, 2].map((k) => load(arm, c, k)) }));
  const valid = rows.filter((r) => r.runs.every(Boolean));
  const p2 = (r) => (r.runs.every((x) => x.pass) ? 1 : 0);
  const per = (g) => sum(valid.flatMap((r) => r.runs.map(g))) / (valid.length * 2);
  const classes = {};
  for (const r of valid) for (const x of r.runs) for (const c of x.classes) classes[c] = (classes[c] || 0) + 1;
  return {
    rows, valid, n: valid.length, p2: sum(valid.map(p2)) / valid.length, p2of: p2,
    runsPass: sum(valid.flatMap((r) => r.runs.map((x) => (x.pass ? 1 : 0)))),
    rej: sum(valid.flatMap((r) => r.runs.map((x) => x.rejections))),
    wt: per((x) => x.totals.pipeline.weighted_tokens), usd: per((x) => x.totals.pipeline.usd),
    usdHigh: per((x) => x.totals.pipeline.usd_high_haiku_over_100k ?? x.totals.pipeline.usd),
    wall: per((x) => x.totals.pipeline.wall_s), classes,
  };
}
if (process.argv[1] && process.argv[1].endsWith('probe.mjs')) {
  const [arm, vs] = process.argv.slice(2);
  const a = stats(arm), b = vs ? stats(vs) : null;
  console.log(`| Case | ${arm} runs pass | pass^2 | rejections | WT per run | USD per run | rounds (k1 ; k2) |`);
  console.log('|---|---|---|---|---|---|---|');
  for (const r of a.rows) {
    if (!r.runs.every(Boolean)) { console.log(`| ${r.c} | missing | | | | | |`); continue; }
    const m = (g) => sum(r.runs.map(g)) / 2;
    console.log(`| ${r.c} | ${r.runs.filter((x) => x.pass).length}/2 | ${a.p2of(r)} | ${sum(r.runs.map((x) => x.rejections))} | ${f(m((x) => x.totals.pipeline.weighted_tokens))} | ${f(m((x) => x.totals.pipeline.usd), 3)} | ${r.runs.map((x) => x.rounds.map((y) => y.verdict.replace('REJECTED-', 'R-').replace('APPROVED', 'A')).join('>')).join(' ; ')} |`);
  }
  console.log(`\n${arm}: ${a.n} valid cases, pass^2 ${f(a.p2, 2)}, runs pass ${a.runsPass} of ${a.n * 2}, rejections ${a.rej}`);
  console.log(`per run (pipeline): WT ${f(a.wt)}, USD ${f(a.usd, 3)}, USD upper bound ${f(a.usdHigh, 3)}, wall ${f(a.wall)} s`);
  console.log('classes:', JSON.stringify(a.classes));
  if (b) {
    console.log(`\nvs ${vs}: pass^2 ${f(a.p2, 2)} vs ${f(b.p2, 2)} (diff ${f(a.p2 - b.p2, 2)}); USD ratio base ${f(a.usd / b.usd, 2)}, upper bound ${f(a.usdHigh / b.usd, 2)}, WT ratio ${f(a.wt / b.wt, 2)}, wall ratio ${f(a.wall / b.wall, 2)}`);
  }
}
