#!/usr/bin/env node
// Usage: node run-stage.mjs <progress file> <arm...>   (arms: P1 P2 P3, then B2 by name)
// Runs k = 1 and 2 of each case, at most 3 pipelines at the same time. Drop rule: when an arm has 10 cases done
// (cases 01 to 10), it is dropped if its pass^2 on those cases is below the B1 pass^2 on the same cases by more than 0.25.
// B2 runs only on its 3 cases and has no drop rule. A usage limit (exit 75) waits 10 minutes and retries.
import { readdirSync, appendFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { LAB_DIR, readJson, existsSync, join, writeJson } from './lib.mjs';

const [progress, ...arms] = process.argv.slice(2);
const B2_CASES = ['03-T9', '05-T6', '18-T33-review-r1'];
const cases = readdirSync(join(LAB_DIR, 'cases')).sort();
const log = (m) => appendFileSync(progress, `${new Date().toTimeString().slice(0, 8)} ${m}\n`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const run = (arm, c, k) => new Promise((res) => {
  const p = spawn('node', [join(LAB_DIR, 'run-arm.mjs'), arm, join(LAB_DIR, 'cases', c), String(k)], { stdio: ['ignore', 'pipe', 'pipe'], env: process.env });
  let out = '';
  p.stdout.on('data', (d) => (out += d)); p.stderr.on('data', (d) => (out += d));
  p.on('close', (code) => { appendFileSync(progress + '.log', out); res(code); });
});
async function pool(jobs, n = 3) {
  let i = 0;
  await Promise.all(Array.from({ length: n }, async () => {
    while (i < jobs.length) {
      const [arm, c, k] = jobs[i++];
      // exit 75 = usage limit: wait and retry. Any other non-zero exit with no result.json is an infra error
      // (clone, spawn, disk): it is not a model result. Retry 3 times, then mark it infra. It never counts in a drop.
      let infra = 0;
      for (let t = 0; t < 15; t++) {
        const code = await run(arm, c, k);
        if (code === 75) { log(`limit ${arm} ${c}-${k} wait 10 min`); await sleep(600000); continue; }
        if (code !== 0 && !existsSync(join(LAB_DIR, 'runs', arm, `${c}-${k}`, 'result.json'))) {
          infra++;
          log(`infra-error exit=${code} ${arm} ${c}-${k} try ${infra}`);
          if (infra >= 3) { log(`INFRA-FAILED ${arm} ${c}-${k}`); break; }
          await sleep(60000);
          continue;
        }
        log(`exit=${code} ${arm} ${c}-${k}`);
        break;
      }
    }
  }));
}
// null = a run of the case has no result.json (infra error): the case is left out of the drop rule.
const passOf = (arm, c) => {
  let ok = 0;
  for (const k of [1, 2]) {
    const d = join(LAB_DIR, 'runs', arm, `${c}-${k}`);
    if (!existsSync(join(d, 'result.json'))) return null;
    const r = readJson(join(d, 'result.json'));
    const rp = join(d, 'rescore.json');
    if ((existsSync(rp) ? readJson(rp).after.pass : r.pass)) ok++;
  }
  return ok === 2 ? 1 : 0;
};
const valid = (arm, list) => list.filter((c) => passOf(arm, c) !== null);
const share = (arm, list) => { const v = valid(arm, list); return v.length ? v.reduce((s, c) => s + passOf(arm, c), 0) / v.length : null; };

const jobsFor = (arm, list) => list.flatMap((c) => [1, 2].map((k) => [arm, c, k]));
const stage = arms.filter((a) => a !== 'B2');
const first = cases.slice(0, 10), second = cases.slice(10);
const drops = {};
if (stage.length) {
  await pool(stage.flatMap((a) => jobsFor(a, first)));
  for (const a of stage) {
    const v = valid(a, first);
    const s = share(a, first);
    const bar = share('B1', v); // the B1 bar on the same valid cases
    if (v.length < 5 || s === null) { log(`mid-set ${a}: only ${v.length} of 10 cases valid; no drop decision, arm continues`); continue; }
    log(`mid-set ${a}: pass^2 ${s.toFixed(2)} vs B1 ${bar.toFixed(2)} on ${v.length} valid cases of 01-10`);
    if (s < bar - 0.25) { drops[a] = { arm_pass2: s, b1_pass2: bar, valid_cases: v }; log(`DROP ${a}`); }
  }
  writeJson(join(LAB_DIR, 'runs', 'drops.json'), drops);
  await pool(stage.filter((a) => !drops[a]).flatMap((a) => jobsFor(a, second)));
}
if (arms.includes('B2')) await pool(jobsFor('B2', B2_CASES));
log('stage finished');
