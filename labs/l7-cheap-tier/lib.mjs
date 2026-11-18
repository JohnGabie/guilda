// Shared helpers of the L7 lab runner. No product code uses this file.
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, appendFileSync, existsSync, mkdirSync } from 'node:fs';
import { tmpdir, homedir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const LAB_DIR = dirname(fileURLToPath(import.meta.url));
export const TRAILER = 'Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>';
export const EXIT_USAGE_LIMIT = 75;

// core/tiers.json: apprentice haiku, journeyman sonnet, master opus. Effort = the tier default of phase 1.
export const TIER_MODEL = { apprentice: 'haiku', journeyman: 'sonnet', master: 'opus' };
export const TIER_EFFORT = { apprentice: 'medium', journeyman: 'high', master: 'medium' };

export const ARMS = {
  P1: { plan: null, exec: 'apprentice', review: 'apprentice' },
  P2: { plan: null, exec: 'apprentice', review: 'journeyman' },
  P3: { plan: 'journeyman', exec: 'apprentice', review: 'journeyman' },
  B1: { plan: null, exec: 'journeyman', review: 'journeyman' },
  B2: { plan: 'master', exec: 'master', review: 'master' },
};

export const MAX_TURNS = { plan: 15, exec: 60, fix: 40, review: 30, reviewCase: 40, judge: 3 };
export const MAX_FIX_ROUNDS = 2;
const CALL_TIMEOUT_MS = 40 * 60 * 1000;
const CHECK_TIMEOUT_MS = 5 * 60 * 1000;

// Weights of the cswap definition, and the prices of phase 1 (USD per MTok).
const WEIGHT = { opus: 1.0, sonnet: 0.6, haiku: 0.025 };
const PRICE = {
  opus: { input: 4, output: 20, read: 0.2, w5m: 5, w1h: 8 },
  sonnet: { input: 2, output: 10, read: 0.1, w5m: 2.5, w1h: 4 },
  haiku: { input: 0.1, output: 0.5, read: 0.01, w5m: 0.125, w1h: 0.2 },
  haikuOver100k: { input: 0.5, output: 2.5, read: 0.05, w5m: 0.625, w1h: 1 },
};

const BASH_ALLOWED = ['node', 'npm test', 'git status', 'git diff', 'git add', 'git commit', 'git log', 'git show', 'ls', 'cat', 'claude plugin validate'];
const BASH_READONLY = BASH_ALLOWED.filter((c) => !['git add', 'git commit'].includes(c));
export const TOOLS = {
  write: ['Read', 'Edit', 'Write', 'Glob', 'Grep', ...BASH_ALLOWED.map((c) => `Bash(${c}:*)`)],
  read: ['Read', 'Glob', 'Grep', ...BASH_READONLY.map((c) => `Bash(${c}:*)`)],
  plan: ['Read', 'Glob', 'Grep', 'Bash(git show:*)', 'Bash(git log:*)', 'Bash(ls:*)', 'Bash(cat:*)'],
};
const DISALLOWED = ['Bash(rm:*)', 'Bash(pkill:*)', 'Bash(git push:*)', 'Bash(cswap:*)', 'Bash(codex:*)'];

export class UsageLimit extends Error {}

export function cleanEnv(extra = {}) {
  const env = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (/^(CLAUDE|ANTHROPIC|AI_AGENT)/.test(k)) continue;
    env[k] = v;
  }
  return { ...env, ...extra };
}

export function sh(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, env: cleanEnv(), ...opts });
  return { code: r.status, out: r.stdout || '', err: r.stderr || '' };
}

export function git(cwd, ...args) {
  const r = sh('git', args, { cwd });
  if (r.code !== 0) throw new Error(`git ${args.join(' ')} failed: ${r.err}`);
  return r.out;
}

export function sourceGitDir() {
  const r = sh('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd: LAB_DIR });
  if (r.code !== 0) throw new Error('not in a git repository');
  return r.out.trim();
}

export function scrub(text, extraPaths = []) {
  let s = String(text);
  for (const p of extraPaths.filter(Boolean).sort((a, b) => b.length - a.length)) s = s.split(p).join('<clone>');
  s = s.split(homedir()).join('~');
  s = s.replace(/\/home\/[^\s"'`)\]]+/g, '<path>').replace(/\/tmp\/[^\s"'`)\]]+/g, '<path>');
  s = s.replace(/\/var\/tmp\/[^\s"'`)\]]+/g, '<path>');
  return s;
}

function tmpBase() {
  return process.env.TMPDIR || tmpdir();
}

// One clone for each run: shared clone, detached checkout of `commit`, no refs that can reveal the key.
export function makeClone(commit, briefText) {
  const src = sourceGitDir();
  const root = mkdtempSync(join(tmpBase(), 'l7-'));
  const dir = join(root, 'r');
  const c = sh('git', ['clone', '--shared', '-q', '--no-checkout', src, dir]);
  if (c.code !== 0) throw new Error('clone failed: ' + c.err);
  git(dir, 'checkout', '-q', '--detach', commit);
  for (const line of git(dir, 'for-each-ref', '--format=%(refname)').split('\n').filter(Boolean)) {
    git(dir, 'update-ref', '-d', line);
  }
  git(dir, 'config', 'user.name', 'l7 lab');
  git(dir, 'config', 'user.email', 'lab@example.invalid');
  git(dir, 'config', 'commit.gpgsign', 'false');
  addSpecRefs(dir, src, briefText || '');
  appendFileSync(join(tmpBase(), 'l7-clones.txt'), dir + '\n');
  return { dir, root };
}

// A brief says `git show <ref>:<path>`. Give the clone a local <ref> whose only commit holds those files.
function addSpecRefs(dir, src, briefText) {
  const wanted = new Map();
  for (const m of briefText.matchAll(/git show ([A-Za-z0-9._\/-]+):([A-Za-z0-9._\/-]+)/g)) {
    if (!wanted.has(m[1])) wanted.set(m[1], new Set());
    wanted.get(m[1]).add(m[2].replace(/[`.,;]+$/, ''));
  }
  for (const [ref, paths] of wanted) {
    const idx = join(dirname(dir), `idx-${ref.replace(/\W/g, '_')}`);
    const env = cleanEnv({ GIT_INDEX_FILE: idx });
    let any = false;
    for (const p of paths) {
      const blob = sh('git', ['--git-dir', src, 'rev-parse', `${ref}:${p}`]);
      if (blob.code !== 0) continue;
      sh('git', ['update-index', '--add', '--cacheinfo', `100644,${blob.out.trim()},${p}`], { cwd: dir, env });
      any = true;
    }
    if (!any) continue;
    const tree = sh('git', ['write-tree'], { cwd: dir, env }).out.trim();
    const commit = sh('git', ['commit-tree', tree, '-m', `snapshot of ${ref}`], { cwd: dir, env }).out.trim();
    if (commit) git(dir, 'update-ref', `refs/heads/${ref}`, commit);
  }
}

export function prepareBrief(text, clone) {
  return text
    .split('<worktree>').join(clone.dir)
    .split('<repo>').join(clone.dir)
    .split('<scratchpad>').join(clone.root)
    .split('<trailer line of the controller>').join(TRAILER);
}

export function roleText(commit, name) {
  const r = sh('git', ['--git-dir', sourceGitDir(), 'show', `${commit}:agents/${name}.md`]);
  if (r.code !== 0) throw new Error(`no agents/${name}.md at ${commit}`);
  return r.out.replace(/^---\n[\s\S]*?\n---\n/, '');
}

// One headless claude call. The prompt goes on stdin.
export function runClaude({ model, effort, system, prompt, cwd, tools, maxTurns, noTools = false }) {
  const args = ['-p', '--model', model, '--effort', effort, '--output-format', 'json', '--max-turns', String(maxTurns),
    '--setting-sources', 'project', '--disable-slash-commands', '--strict-mcp-config', '--no-session-persistence'];
  if (system) args.push('--append-system-prompt', system);
  if (noTools) args.push('--tools', '');
  else args.push('--permission-mode', 'acceptEdits', '--allowedTools', tools.join(','), '--disallowedTools', DISALLOWED.join(','));
  return new Promise((resolveP) => {
    const t0 = Date.now();
    const child = spawn('claude', args, { cwd, env: cleanEnv(), stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '', err = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (err += d));
    const timer = setTimeout(() => child.kill('SIGTERM'), CALL_TIMEOUT_MS);
    child.on('close', (code) => {
      clearTimeout(timer);
      let json = null;
      try { json = JSON.parse(out); } catch { /* keep null */ }
      resolveP({ exit: code, json, stderr: err, wall: (Date.now() - t0) / 1000 });
    });
    child.stdin.end(prompt);
  });
}

export function limitHit(res) {
  const j = res.json;
  const text = `${res.stderr} ${j && typeof j.result === 'string' ? j.result : ''}`;
  if (j && j.is_error && /usage limit|rate limit|limit reached|resets|overloaded|429/i.test(text)) return true;
  if (!j && /usage limit|rate limit|limit reached|429/i.test(text)) return true;
  return false;
}

function modelKey(name) {
  if (/opus/.test(name)) return 'opus';
  if (/sonnet/.test(name)) return 'sonnet';
  return 'haiku';
}

// The record of one role call.
export function roleRecord(role, tier, model, effort, res, clonePaths) {
  const j = res.json || {};
  const mu = j.modelUsage || {};
  const t = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  let weighted = 0, usd = 0, usdHigh = 0;
  for (const [name, u] of Object.entries(mu)) {
    const key = modelKey(name);
    const i = u.inputTokens || 0, o = u.outputTokens || 0, r = u.cacheReadInputTokens || 0, w = u.cacheCreationInputTokens || 0;
    t.input += i; t.output += o; t.cacheRead += r; t.cacheWrite += w;
    weighted += WEIGHT[key] * (i + w + 5 * o + 0.01 * r);
    const w1h = u.cacheCreationEphemeral1hInputTokens, w5m = u.cacheCreationEphemeral5mInputTokens;
    const split = (w1h || 0) + (w5m || 0) > 0 ? { h: w1h || 0, m: w5m || 0 } : { h: 0, m: w };
    const cost = (p) => (i * p.input + o * p.output + r * p.read + split.m * p.w5m + split.h * p.w1h) / 1e6;
    usd += cost(PRICE[key]);
    usdHigh += cost(key === 'haiku' ? PRICE.haikuOver100k : PRICE[key]);
  }
  const turns = j.num_turns || 0;
  const rec = {
    role, tier, model, effort,
    model_ids: Object.keys(mu),
    usage: { input: t.input, output: t.output, cache_read: t.cacheRead, cache_write: t.cacheWrite },
    weighted_tokens: Math.round(weighted),
    usd: +usd.toFixed(5),
    cli_cost_usd: j.total_cost_usd ?? null,
    wall_s: +res.wall.toFixed(1),
    turns,
    exit: res.exit,
    terminal_reason: j.terminal_reason || null,
    is_error: !!j.is_error,
    mean_prompt_tokens_per_turn: turns ? Math.round((t.input + t.cacheRead + t.cacheWrite) / turns) : null,
  };
  if (model === 'haiku') {
    rec.usd_low_base_row = +usd.toFixed(5);
    rec.usd_high_over_100k_row = +usdHigh.toFixed(5);
  }
  rec.final_text = scrub((j.result || '').slice(0, 20000), clonePaths);
  return rec;
}

// Findings of a lint-style check: lines `<file>:<line> <rule text>`. The key drops the line number and the digits,
// so an edit that moves a finding does not make it new. The value counts the lines with that key.
export function findings(output) {
  const m = {};
  for (const line of String(output).split('\n')) {
    const f = line.match(/^(\S+?):(\d+)\s+(.+)$/);
    if (!f) continue;
    const key = `${f[1]}|${f[3].replace(/\d+/g, 'N')}`;
    m[key] = (m[key] || 0) + 1;
  }
  return m;
}

export function runChecks(dir, checks) {
  const out = [];
  for (const cmd of checks) {
    const r = sh('bash', ['-c', cmd], { cwd: dir, timeout: CHECK_TIMEOUT_MS });
    const full = scrub(r.out + r.err, [dir]);
    out.push({ cmd, exit: r.code === null ? 124 : r.code, tail: full.slice(-1200), findings: findings(full) });
  }
  return out;
}

// The baseline rule (the Architect, 2026-11-18): a check that already fails at the case base passes when the run adds no
// new finding. It applies only to a check that fails at the base and prints findings (lint-style). A test command
// that fails at the base because the task adds the test file has no findings, so it keeps the plain exit code.
export function baseChecks() {
  return readJson(join(LAB_DIR, 'base-checks.json'));
}

export function adjudicate(checks, base) {
  return checks.map((c, i) => {
    const b = base && base[i];
    const out = { ...c, base_exit: b ? b.exit : null, new_findings: [], pass: c.exit === 0 };
    if (c.exit !== 0 && b && b.exit !== 0 && Object.keys(b.findings || {}).length) {
      for (const [k, n] of Object.entries(c.findings || {})) if (n > (b.findings[k] || 0)) out.new_findings.push(`${k} x${n - (b.findings[k] || 0)}`);
      out.pass = Object.keys(c.findings || {}).length > 0 && out.new_findings.length === 0;
    }
    return out;
  });
}

export function commitLeftovers(dir) {
  const st = git(dir, 'status', '--porcelain');
  if (!st.trim()) return false;
  sh('git', ['add', '-A'], { cwd: dir });
  sh('git', ['commit', '-q', '-m', 'runner: uncommitted work of the role\n\n' + TRAILER], { cwd: dir });
  return true;
}

export function parseVerdicts(text) {
  const all = [...text.matchAll(/Result:\s*\**\s*(APPROVED|REJECTED-SMALL|REJECTED-LARGE|REJECTED)/gi)];
  if (!all.length) return { verdict: 'UNPARSED', all: [] };
  const vs = all.map((m) => m[1].toUpperCase());
  return { verdict: vs[vs.length - 1], all: vs };
}

export function filesAllowed(brief) {
  const m = brief.match(/Files it may touch:([\s\S]*?)(?:\n[A-Z][A-Za-z\/ ]+:|\n\n)/);
  if (!m) return null;
  return m[1].split(/[\s,;]+/).map((s) => s.replace(/[`()]/g, '').replace(/\.$/, '')).filter((s) => /[.\/]/.test(s));
}

export function wrongFiles(changed, allowed) {
  if (!allowed) return [];
  return changed.filter((f) => !allowed.some((a) => f === a || (a.endsWith('/') && f.startsWith(a))));
}

export function readJson(p) { return JSON.parse(readFileSync(p, 'utf8')); }
export function writeJson(p, o) { mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, JSON.stringify(o, null, 2) + '\n'); }
export { existsSync, readFileSync, writeFileSync, appendFileSync, mkdirSync, resolve, join, dirname };

export function keyShas(key) {
  if (Array.isArray(key)) return key;
  return String(key).split(/[\s,]+/).filter(Boolean);
}

export function keyText(caseJson) {
  if (caseJson.kind === 'review') return caseJson.key;
  const src = sourceGitDir();
  return keyShas(caseJson.key).map((s) => sh('git', ['--git-dir', src, 'show', s]).out).join('\n\n');
}

// The judge. It never gets the arm. Returns { judge, record }.
export async function judge({ brief, caseJson, runText, checks }) {
  const system = readFileSync(join(LAB_DIR, 'judge-prompt.md'), 'utf8');
  const review = caseJson.kind === 'review';
  const checkText = review ? 'none (a review case has no checks)'
    : checks.map((c) => `exit ${c.exit}${c.exit !== 0 && c.pass ? ' (fails at the base too; the run adds no new finding: counts as pass)' : ''}: ${c.cmd}`).join('\n') || 'none';
  const prompt = [
    `=== KIND OF TASK === ${caseJson.kind}`,
    '=== BRIEF ===', brief.trim(),
    review ? '=== KEY VERDICT ===' : '=== KEY (the approved commits) ===', keyText(caseJson).trim(),
    review ? '=== RUN VERDICT ===' : '=== RUN DIFF ===', runText.trim() || '(empty)',
    '=== CHECK RESULTS ===', checkText,
    '=== END ===', 'Write the JSON verdict now.',
  ].join('\n\n');
  const cwd = mkdtempSync(join(tmpBase(), 'l7-judge-'));
  const res = await runClaude({ model: TIER_MODEL.journeyman, effort: TIER_EFFORT.journeyman, system, prompt, cwd, maxTurns: MAX_TURNS.judge, noTools: true });
  if (limitHit(res)) throw new UsageLimit('judge');
  const record = roleRecord('judge', 'journeyman', TIER_MODEL.journeyman, TIER_EFFORT.journeyman, res, [cwd]);
  const text = (res.json && res.json.result) || '';
  let verdict = 'ERROR', why = 'no JSON in the judge reply';
  const objs = [...text.matchAll(/\{[^{}]*"verdict"[^{}]*\}/g)];
  if (objs.length) {
    try {
      const o = JSON.parse(objs[objs.length - 1][0]);
      verdict = String(o.verdict).toUpperCase() === 'PASS' ? 'PASS' : String(o.verdict).toUpperCase() === 'FAIL' ? 'FAIL' : 'ERROR';
      why = String(o.why || '');
    } catch { /* keep error */ }
  }
  return { judge: { verdict, why: scrub(why) }, record };
}
