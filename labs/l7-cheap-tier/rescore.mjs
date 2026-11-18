#!/usr/bin/env node
// Offline re-score of saved runs, no pipeline rerun. Usage: node rescore.mjs <arm>
// For a run that needs it (a failed check, a skill case, a review case): rebuild the final tree (base + diff.patch),
// run the checks again with the baseline rule, judge again with the current judge prompt, write rescore.json in the run dir.
import { readdirSync } from 'node:fs';
import {
  LAB_DIR, makeClone, runChecks, adjudicate, baseChecks, judge, readJson, writeJson, readFileSync, existsSync, join, sh, UsageLimit, EXIT_USAGE_LIMIT,
} from './lib.mjs';

const arm = process.argv[2] || 'B1';
const runsDir = join(LAB_DIR, 'runs', arm);
const base = baseChecks();
const jobs = [];
for (const d of readdirSync(runsDir).sort()) {
  const rp = join(runsDir, d, 'result.json');
  if (!existsSync(rp)) continue;
  const r = readJson(rp);
  const need = r.kind === 'review' || r.kind === 'skill with evals' || (r.checks_final || []).some((c) => c.exit !== 0)
    || (r.judge.verdict === 'ERROR' && (r.diff_files_outside_brief || []).length === 0); // a judge reply with no verdict is a judge failure, not a model result
  if (need && !existsSync(join(runsDir, d, 'rescore.json'))) jobs.push([d, r]);
}
let next = 0;
async function worker() {
  while (next < jobs.length) {
    const [d, r] = jobs[next++];
    const cdir = join(LAB_DIR, 'cases', r.case);
    const caseJson = readJson(join(cdir, 'case.json'));
    const briefRaw = readFileSync(join(cdir, 'brief.md'), 'utf8');
    let checks = [], runText;
    if (r.kind === 'review') {
      runText = r.roles[r.roles.length - 1].final_text;
    } else {
      const patch = readFileSync(join(runsDir, d, 'diff.patch'), 'utf8');
      const clone = makeClone(caseJson.base, briefRaw);
      if (patch.trim()) {
        const a = sh('git', ['apply', '--whitespace=nowarn', '-'], { cwd: clone.dir, input: patch });
        if (a.code !== 0) throw new Error(`${d}: git apply failed: ${a.err}`);
      }
      checks = adjudicate(runChecks(clone.dir, caseJson.checks), base[r.case]);
      runText = patch;
    }
    const { judge: v, record } = await judge({ brief: briefRaw, caseJson, runText, checks });
    const checksOk = checks.every((c) => c.pass);
    const pass = r.kind === 'review' ? v.verdict === 'PASS' : checksOk && v.verdict === 'PASS';
    writeJson(join(runsDir, d, 'rescore.json'), {
      before: { pass: r.pass, judge: r.judge.verdict },
      after: { pass, judge: v.verdict, why: v.why },
      checks: checks.map(({ cmd, exit, base_exit, pass: p, new_findings }) => ({ cmd, exit, base_exit, pass: p, new_findings })),
      judge_weighted_tokens: record.weighted_tokens, judge_usd: record.usd,
    });
    console.log(`${d}: ${r.pass} -> ${pass} (judge ${r.judge.verdict} -> ${v.verdict})`);
  }
}
await Promise.all([worker(), worker(), worker()]).catch((e) => {
  if (e instanceof UsageLimit) { console.error('usage limit'); process.exit(EXIT_USAGE_LIMIT); }
  console.error(e.stack || e); process.exit(1);
});
