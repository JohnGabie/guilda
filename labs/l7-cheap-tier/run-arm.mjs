#!/usr/bin/env node
// Usage: node run-arm.mjs <arm> <case dir> <k>
// One call = one arm x one case x one attempt index. Writes runs/<arm>/<case>-<k>/{result.json,judge.json,diff.patch}.
// Idempotent: a run dir with result.json is skipped. Exit 75 = usage limit (nothing written; run again later).
import { basename, resolve as pathResolve } from 'node:path';
import {
  ARMS, TIER_MODEL, TIER_EFFORT, MAX_TURNS, MAX_FIX_ROUNDS, TOOLS, UsageLimit, EXIT_USAGE_LIMIT, LAB_DIR,
  makeClone, prepareBrief, roleText, adjudicate, baseChecks, runClaude, limitHit, roleRecord, runChecks, commitLeftovers, parseVerdicts,
  filesAllowed, wrongFiles, readJson, writeJson, existsSync, readFileSync, writeFileSync, join, git, judge, scrub,
} from './lib.mjs';

async function main() {
  const [arm, caseArg, kArg] = process.argv.slice(2);
  if (!ARMS[arm] || !caseArg || !kArg) {
    console.error('usage: run-arm.mjs <arm: P1|P2|P3|B1|B2> <case dir> <k>');
    process.exit(2);
  }
  const caseDir = pathResolve(caseArg);
  const caseName = basename(caseDir);
  const k = Number(kArg);
  const outDir = join(LAB_DIR, 'runs', arm, `${caseName}-${k}`);
  if (existsSync(join(outDir, 'result.json'))) {
    console.log(`skip ${arm}/${caseName}-${k}: result.json exists`);
    return;
  }
  const caseJson = readJson(join(caseDir, 'case.json'));
  const briefRaw = readFileSync(join(caseDir, 'brief.md'), 'utf8');
  const cfg = ARMS[arm];
  const review = caseJson.kind === 'review';
  const start = review ? caseJson.head : caseJson.base;
  const clone = makeClone(start, briefRaw);
  const clonePaths = [clone.dir, clone.root];
  const brief = prepareBrief(briefRaw, clone);
  const roles = [];
  const rounds = [];
  const checkRounds = [];
  let autocommit = false;

  const call = async (role, tier, system, prompt, tools, maxTurns) => {
    const model = TIER_MODEL[tier], effort = TIER_EFFORT[tier];
    const res = await runClaude({ model, effort, system, prompt, cwd: clone.dir, tools, maxTurns });
    if (limitHit(res)) throw new UsageLimit(role);
    const rec = roleRecord(role, tier, model, effort, res, clonePaths);
    roles.push(rec);
    return rec;
  };

  let execBrief = brief;
  if (!review && cfg.plan) {
    const rec = await call('plan', cfg.plan, readFileSync(join(LAB_DIR, 'plan-prompt.md'), 'utf8'), brief, TOOLS.plan, MAX_TURNS.plan);
    execBrief = `${rec.final_text.length ? rec.final_text : ''}\n\n--- ORIGINAL BRIEF ---\n${brief}`;
  }

  if (review) {
    // The arm's Executor tier writes the verdict. No second role, no fix round.
    const system = roleText(start, 'reviewer');
    const prompt = `${brief}\n\nThe clone in your working directory is at the head commit. Write one line "Result: APPROVED", "Result: REJECTED-SMALL" or "Result: REJECTED-LARGE" for each task.`;
    const rec = await call('review-case', cfg.exec, system, prompt, TOOLS.read, MAX_TURNS.reviewCase);
    rounds.push({ round: 0, verdict: parseVerdicts(rec.final_text).all.join(' ') || 'UNPARSED' });
  } else {
    const execSystem = roleText(caseJson.base, 'executor');
    const revSystem = roleText(caseJson.base, 'reviewer');
    const workPrompt = (b) => `You work in the git clone in your working directory. The base commit ${caseJson.base} is checked out. Do the task of the brief below, and only that task. Commit your work when it is ready: stage the files by path in one command, commit in the next command. Never push. Use this trailer line in the commit message: ${'Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>'}\n\n--- BRIEF ---\n${b}`;
    await call('executor', cfg.exec, execSystem, workPrompt(execBrief), TOOLS.write, MAX_TURNS.exec);
    for (let round = 0; ; round++) {
      if (commitLeftovers(clone.dir)) autocommit = true;
      const checks = adjudicate(runChecks(clone.dir, caseJson.checks), baseChecks()[caseName]);
      checkRounds.push(checks);
      const head = git(clone.dir, 'rev-parse', 'HEAD').trim();
      const checkLine = checks.map((c) => `exit ${c.exit}${c.exit && c.pass ? ' (fails at the base too, no new finding)' : ''}: ${c.cmd}`).join('\n') || 'none';
      const revPrompt = `Role: reviewer, code stage. The clone in your working directory is at the Executor head. Review the diff ${caseJson.base}..${head} against the brief below. Run the checks of the brief again. Never edit code.\nThe controller ran the case checks at this head:\n${checkLine}\nWrite the verdict with the line "Result: APPROVED", "Result: REJECTED-SMALL" or "Result: REJECTED-LARGE", then the findings with rule IDs and file:line.\n\n--- BRIEF ---\n${brief}`;
      const rec = await call('reviewer', cfg.review, revSystem, revPrompt, TOOLS.read, MAX_TURNS.review);
      const v = parseVerdicts(rec.final_text);
      rounds.push({ round, verdict: v.verdict });
      if (v.verdict === 'APPROVED' || v.verdict === 'UNPARSED' || round >= MAX_FIX_ROUNDS) break;
      const fixPrompt = `${workPrompt(execBrief)}\n\nYour earlier work is committed in the clone. The Reviewer rejected it. Fix exactly the problems of this verdict and nothing else, then commit.\n\n--- VERDICT ---\n${rec.final_text}`;
      await call('fix', cfg.exec, execSystem, fixPrompt, TOOLS.write, MAX_TURNS.fix);
    }
  }

  // The run diff and the final checks.
  let diff = '', changed = [], finalChecks = [];
  if (!review) {
    if (commitLeftovers(clone.dir)) autocommit = true;
    diff = git(clone.dir, 'diff', `${caseJson.base}..HEAD`);
    changed = git(clone.dir, 'diff', '--name-only', `${caseJson.base}..HEAD`).split('\n').filter(Boolean);
    finalChecks = checkRounds[checkRounds.length - 1] || [];
  }
  const runText = review ? roles[roles.length - 1].final_text : diff;
  const { judge: verdict, record: judgeRec } = await judge({ brief: briefRaw, caseJson, runText, checks: finalChecks });

  const allowed = filesAllowed(briefRaw);
  const out = wrongFiles(changed, allowed);
  const checksOk = finalChecks.every((c) => c.pass);
  const classes = [];
  if (roles.some((r) => r.terminal_reason === 'max_turns')) classes.push('turn limit');
  if (!review && !checksOk) classes.push('check failed');
  if (out.length) classes.push('wrong file');
  const lastRound = rounds[rounds.length - 1]?.verdict;
  if (['P1', 'P2'].includes(arm) && lastRound === 'APPROVED' && verdict.verdict === 'FAIL') classes.push('a Reviewer approved a bad run');
  const rejections = rounds.filter((r) => /REJECTED/.test(r.verdict)).length;

  const pipe = (f) => roles.reduce((s, r) => s + (r[f] || 0), 0);
  const result = {
    arm, case: caseName, k, task: caseJson.task, kind: caseJson.kind, base: caseJson.base,
    arm_config: { plan: cfg.plan, exec: cfg.exec, review: review ? null : cfg.review },
    roles, judge_role: judgeRec,
    rounds, rejections,
    checks_by_round: checkRounds, checks_final: finalChecks,
    diff_files: changed, diff_files_outside_brief: out, autocommit,
    judge: verdict,
    pass: review ? verdict.verdict === 'PASS' : checksOk && verdict.verdict === 'PASS',
    classes,
    totals: {
      pipeline: {
        weighted_tokens: pipe('weighted_tokens'),
        usd: +pipe('usd').toFixed(5),
        wall_s: +pipe('wall_s').toFixed(1),
      },
      judge: { weighted_tokens: judgeRec.weighted_tokens, usd: judgeRec.usd, wall_s: judgeRec.wall_s },
    },
  };
  if (roles.some((r) => r.model === 'haiku')) {
    result.totals.pipeline.usd_high_haiku_over_100k = +roles.reduce((s, r) => s + (r.usd_high_over_100k_row ?? r.usd), 0).toFixed(5);
  }
  writeJson(join(outDir, 'judge.json'), { ...verdict, record: judgeRec });
  writeFileSync(join(outDir, 'diff.patch'), scrub(diff, clonePaths));
  writeFileSync(join(outDir, 'result.json'), scrub(JSON.stringify(result, null, 2), clonePaths) + '\n');
  console.log(`done ${arm}/${caseName}-${k}: pass=${result.pass} judge=${verdict.verdict} rounds=${rounds.map((r) => r.verdict).join(',')} wt=${result.totals.pipeline.weighted_tokens} usd=${result.totals.pipeline.usd}`);
}

main().catch((e) => {
  if (e instanceof UsageLimit) {
    console.error(`usage limit during ${e.message}`);
    process.exit(EXIT_USAGE_LIMIT);
  }
  console.error(e.stack || e);
  process.exit(1);
});
