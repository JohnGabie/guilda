import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readState, readJournal, readClaim, lateMark, BUSY_STATES, MAX_ATTEMPTS, QueueError } from './queue.mjs';
import { readMailbox, pendingOf } from './bus.mjs';
import { projectState } from './project.mjs';
import { readUsage } from './usage.mjs';
import { paceOf } from './pace.mjs';

/** The mailbox address of the supervisor. */
export const SUPERVISOR = 'supervisor';
/** The save request must be this old, in ms, before the supervisor checks for a commit (7a, item 2). */
export const SAVE_WAIT_MS = 120000;
/** The time limit of one git call, in ms. */
export const GIT_TIMEOUT_MS = 10000;
/** The pause lasts this long, in ms, when the resume time is missing or not after now. */
export const PAUSE_FALLBACK_MS = 30 * 60000;
/** The folder under the project where the supervisor suggests the worktree of a task. */
export const WORKTREE_ROOT = '.guilda/worktrees';
/** The record types of the supervisor in the journal. */
export const RECORD_TYPES = Object.freeze(['save-request', 'needs-user', 'sleep', 'read']);
/** The idle causes of a task that does not move. */
export const IDLE_CAUSES = Object.freeze(['waits-user', 'waits-reset', 'failed-check', 'no-ready', 'stuck']);

/** The stall causes that give a retry while the attempt is under MAX_ATTEMPTS. */
const RETRY_CAUSES = Object.freeze(['no-ack', 'lost']);
/** The status words of the summary. */
export const SUMMARY_STATUSES = Object.freeze(['done', 'stopped', 'restart-limit']);
const SUMMARY_FILE = 'supervisor-summary.md';
const TMP_BYTES = 6;

const toMs = (v) => {
  const ms = typeof v === 'number' ? v : Date.parse(v);
  return Number.isNaN(ms) ? null : ms;
};

/**
 * The worktree folder of a task: { dir } for a real folder under the real project path, { missing: true } when it
 * is not a folder, { outside: true } when the field or a link leads out of the project.
 */
export function worktreeDir(projectDir, worktree) {
  if (typeof worktree !== 'string' || worktree === '') return { missing: true };
  if (path.isAbsolute(worktree) || worktree.split(/[\\/]/).includes('..')) return { outside: true };
  try {
    const rootReal = fs.realpathSync(path.resolve(projectDir));
    const dir = fs.realpathSync(path.join(rootReal, worktree));
    const rel = path.relative(rootReal, dir);
    if (rel === '' || rel.startsWith('..') || path.isAbsolute(rel)) return { outside: true };
    return fs.statSync(dir).isDirectory() ? { dir } : { missing: true };
  } catch {
    return { missing: true };
  }
}

/** The git arguments of the commit time read: a worktree config cannot run code (fsmonitor, hooks, signature program). */
export function gitLogArgs(dir) {
  return [
    '-c', 'core.fsmonitor=false',
    '-c', 'log.showSignature=false',
    '-c', 'core.hooksPath=/dev/null',
    '-C', dir,
    'log', '-1', '--no-show-signature', '--format=%cI',
  ];
}

/** The environment of the git read: no system config, and no variable that points git at another repository. */
export function gitEnv(env = process.env) {
  const out = { ...env, GIT_CONFIG_NOSYSTEM: '1' };
  for (const k of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE']) delete out[k];
  return out;
}

/** { exists, outside, commitAt } of a task worktree. No shell; a git error gives commitAt null. */
export function worktreeInfo(projectDir, worktree) {
  const w = worktreeDir(projectDir, worktree);
  if (!w.dir) return { exists: false, outside: w.outside === true, commitAt: null };
  try {
    const out = execFileSync('git', gitLogArgs(w.dir), {
      encoding: 'utf8',
      env: gitEnv(),
      timeout: GIT_TIMEOUT_MS,
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    return { exists: true, outside: false, commitAt: out === '' ? null : out };
  } catch {
    return { exists: true, outside: false, commitAt: null };
  }
}

/** One line of plain text for the summary: no line break and no Markdown control character. */
export function mdText(v) {
  return String(v ?? '')
    .replace(/[\r\n\u2028\u2029]+/g, ' ')
    .replace(/[\\#*_`[\]<>|]/g, (c) => `\\${c}`);
}

export const isLateRunning = (t, now) =>
  (t.state === 'running' && lateMark(t, now) !== null) || (t.state === 'stalled' && t.cause === 'no-heartbeat');

/** The last record of `type` for the attempt of a task. */
function recordOf(records, type, id, attempt) {
  let found = null;
  for (const r of records) if (r.type === type && r.task === id && r.attempt === attempt) found = r;
  return found;
}

/**
 * Read the files that the decision needs: { now, session, claim, state, pace, usage, unread, records, worktrees }.
 * `git: false` skips every git call: `worktrees` stays empty. `run` is the seam of readUsage. It never runs cswap by itself in a test.
 */
export function readFacts(projectDir, { now, session, run, git = true } = {}) {
  const root = path.resolve(projectDir);
  const at = now ?? new Date().toISOString();
  const state = readState(root, { now: at });
  const claim = readClaim(root, { now: at });
  const config = projectState(root).config ?? {};
  const usage = run ? readUsage(config, { run }) : readUsage(config);
  const pace = paceOf(usage, { planSlots: state.slots, now: at });
  const { events } = readJournal(root);
  const records = events.filter((e) => RECORD_TYPES.includes(e.type) || (e.type === 'decision' && ['stop', 'hold-all', 'release-all'].includes(e.decision)));
  const readIds = new Set(records.filter((r) => r.type === 'read' && Array.isArray(r.ids)).flatMap((r) => r.ids));
  const unread = pendingOf(readMailbox(root, SUPERVISOR)).map((l) => l.id).filter((id) => !readIds.has(id));
  const worktrees = {};
  for (const [id, t] of Object.entries(state.tasks)) {
    if (git && recordOf(records, 'save-request', id, t.attempt)) worktrees[id] = worktreeInfo(root, t.worktree);
  }
  const planTiers = {};
  for (const [id, t] of Object.entries(state.tasks)) {
    if (t.state !== 'ready') continue;
    const p = planTaskOf(t, state.works);
    planTiers[id] = planTier(root, p.plan, p.planTask, p.part);
  }
  return { now: at, session: session ?? null, claim, state, pace, usage, unread, records, worktrees, planTiers };
}

const KEY_FORM = /#(?:Part([0-9]+)\.)?([A-Za-z0-9]+)$/;
/** The plan file, the id of the task in the plan and the Part of a task: from its work and its key `<stem>#[Part<n>.]<id>`. */
function planTaskOf(t, works) {
  const m = KEY_FORM.exec(typeof t.key === 'string' ? t.key : '');
  const plan = (t.work && works?.[t.work]?.plan) || null;
  return { plan, planTask: m ? m[2] : null, part: m && m[1] !== undefined ? Number(m[1]) : null };
}

/** The tier words of a brief. Only one of these words leaves the plan file. */
export const TIER_WORDS = Object.freeze(['apprentice', 'journeyman', 'master']);
const MAX_PLAN_BYTES = 1048576;
const HEADING = /^(#{1,6})\s+(.*)$/;
const TIER_LINE = /^(?:Suggested tier|Tier):\s*(.*)$/;
const TIER_VALUE = /^(apprentice|journeyman|master)(?:$|[ .,;])/;

/** The tier word of the block of a plan task, or null. Pure: it takes the plan text. */
export function tierInPlan(text, planTask, part) {
  const lines = String(text).split(/\r?\n/);
  let fence = false;
  let inPart = part === null || part === undefined;
  let inTask = false;
  for (const line of lines) {
    if (/^\s*(```|~~~)/.test(line)) fence = !fence;
    if (fence) continue;
    const h = HEADING.exec(line);
    if (h) {
      const level = h[1].length;
      if (inTask && level <= 3) return null;
      if (level <= 2 && part !== null && part !== undefined) {
        const m = /^Plan: Part ([0-9]+)\b/.exec(h[2]);
        inPart = m !== null && Number(m[1]) === part;
      }
      if (inPart && level === 3 && new RegExp(`^${planTask}(\\s|$)`).test(h[2])) inTask = true;
      continue;
    }
    if (inTask) {
      const m = TIER_LINE.exec(line);
      if (m) return TIER_VALUE.exec(m[1])?.[1] ?? null;
    }
  }
  return null;
}

/** The tier word of a task from the plan file of its work. A read error or a path outside the project gives null. */
export function planTier(projectDir, plan, planTask, part) {
  if (typeof plan !== 'string' || plan === '' || planTask === null) return null;
  if (path.isAbsolute(plan) || plan.split(/[\\/]/).includes('..')) return null;
  try {
    const rootReal = fs.realpathSync(path.resolve(projectDir));
    const file = fs.realpathSync(path.join(rootReal, plan));
    const rel = path.relative(rootReal, file);
    if (rel === '' || rel.startsWith('..') || path.isAbsolute(rel)) return null;
    const st = fs.statSync(file);
    if (!st.isFile() || st.size > MAX_PLAN_BYTES) return null;
    return tierInPlan(fs.readFileSync(file, 'utf8'), planTask, part);
  } catch {
    return null;
  }
}

/** The pure decision (spec 7a, T4): the first rule that applies wins. No I/O. */
export function nextStep(facts) {
  const { now, state, pace, unread = [], records = [], worktrees = {}, planTiers = {} } = facts;
  const nowMs = toMs(now);
  const entries = Object.entries(state.tasks);
  const busy = entries.filter(([, t]) => BUSY_STATES.includes(t.state)).length;
  const slots = { pace: pace.slots, busy, free: Math.max(0, pace.slots - busy) };
  const asked = (id, t) => recordOf(records, 'needs-user', id, t.attempt) !== null;

  const idle = [];
  for (const [id, t] of entries) {
    let cause = null;
    if (t.state === 'done') continue;
    const holds = !['review', 'ready'].includes(t.state);
    if ((holds && asked(id, t)) || ((t.state === 'stalled' || t.state === 'failed') && t.attempt > 1 && !RETRY_CAUSES.includes(t.cause))) cause = 'waits-user';
    else if (isLateRunning(t, now)) cause = 'stuck';
    else if (t.state === 'failed') cause = 'failed-check';
    else if (['ready', 'pending'].includes(t.state)) cause = pace.slots === 0 ? 'waits-reset' : 'no-ready';
    if (cause) idle.push({ task: id, cause });
  }
  const done = (step) => ({ ...step, now, slots, paceWhy: pace.why, idle });

  // 1. The pace is 0. A sleep record that covers now gives watch, so the supervisor is not called until it ends.
  if (pace.slots === 0) {
    const asleep = records.some((r) => r.type === 'sleep' && toMs(r.until) !== null && toMs(r.until) > nowMs);
    if (asleep) return done({ step: 'watch' });
    const resumeMs = toMs(pace.resumeAt);
    const until = resumeMs !== null && resumeMs > nowMs ? pace.resumeAt : new Date(nowMs + PAUSE_FALLBACK_MS).toISOString();
    return done({ step: 'pause', until, why: pace.why });
  }

  // 2. A late running attempt with no save request.
  for (const [id, t] of entries) {
    if (!isLateRunning(t, now) || asked(id, t)) continue;
    if (!recordOf(records, 'save-request', id, t.attempt)) {
      return done({ step: 'save-request', task: id, attempt: t.attempt, address: t.address });
    }
  }

  // 3. A save request that is 2 min old or more.
  for (const [id, t] of entries) {
    if (!isLateRunning(t, now) || asked(id, t)) continue;
    const sr = recordOf(records, 'save-request', id, t.attempt);
    if (!sr || nowMs - toMs(sr.t) < SAVE_WAIT_MS) continue;
    const w = worktrees[id];
    if (!w || !w.exists) {
      const reason = w?.outside ? 'worktree outside the project' : 'worktree missing';
      return done({ step: 'needs-user', task: id, attempt: t.attempt, reason });
    }
    const commitMs = w.commitAt === null ? null : toMs(w.commitAt);
    if (commitMs !== null && commitMs > toMs(sr.t)) {
      return done({ step: 'stop', task: id, attempt: t.attempt, address: t.address });
    }
    return done({ step: 'needs-user', task: id, attempt: t.attempt, reason: 'no commit after the save request' });
  }

  // A hold-all is in force when the last hold-all decision comes after the last release-all decision (5j).
  const lastOf = (name) => records.reduce((m, r, i) => (r.type === 'decision' && r.decision === name ? i : m), -1);
  const holdAll = lastOf('hold-all') > lastOf('release-all');

  // 4. A stalled or failed attempt. No retry while a hold-all is in force.
  for (const [id, t] of holdAll ? [] : entries) {
    if (!['stalled', 'failed'].includes(t.state) || asked(id, t)) continue;
    if (t.state === 'stalled' && t.cause === 'no-heartbeat') continue;
    const retry = RETRY_CAUSES.includes(t.cause) ? t.attempt < MAX_ATTEMPTS : t.attempt === 1;
    if (retry) return done({ step: 'retry', task: id });
    return done({ step: 'needs-user', task: id, attempt: t.attempt, reason: t.cause ?? t.state });
  }

  // 5. A task in review with no check run.
  for (const [id, t] of entries) {
    if (t.state === 'review' && !(t.checks ?? []).some((c) => c.attempt === t.attempt)) {
      return done({ step: 'dispatch-check', task: id, role: 'rev', tool: 'claude' });
    }
  }

  // 6. Unread messages for the supervisor.
  if (unread.length > 0) return done({ step: 'read-bus', ids: unread });

  // 7. The slots of the queue differ from the pace.
  if (state.slots !== pace.slots) return done({ step: 'set-slots', slots: pace.slots });

  // 8. A ready task and a free slot. No dispatch while a hold-all is in force.
  if (slots.free > 0 && !holdAll) {
    const ready = entries.find(([, t]) => t.state === 'ready');
    if (ready) {
      const [id, t] = ready;
      return done({
        step: 'dispatch',
        task: id,
        role: 'exe',
        tool: 'claude',
        tier: t.tier ?? planTiers[id] ?? (pace.lowTier === true ? 'apprentice' : null),
        lowTier: pace.lowTier === true,
        ...planTaskOf(t, state.works),
        worktree: `${WORKTREE_ROOT}/${id}-${t.attempt}`,
        branch: `task/${id}-${t.attempt}`,
        ...(t.work ? { base: `work/${t.work}` } : {}),
      });
    }
  }

  // 9. Each task is done.
  if (entries.every(([, t]) => t.state === 'done')) return done({ step: 'finish', why: 'done' });

  // 10. No task can move and not each task is done: only the user can move the work.
  if (!entries.some(([, t]) => ['dispatched', 'running', 'review', 'ready'].includes(t.state))) {
    return done({ step: 'wait-user', waits: entries.filter(([, t]) => t.state !== 'done').map(([id]) => id) });
  }

  // 11. Wait.
  return done({ step: 'watch' });
}

/** The text of the summary file (T4): tasks done, needs-user items, idle causes, the pace at the end. */
export function renderSummary(facts, { status } = {}) {
  const { state, records, pace, now } = facts;
  const step = nextStep(facts);
  const word = status ?? (Object.values(state.tasks).every((t) => t.state === 'done') ? 'done' : 'stopped');
  const lines = ['# Supervisor summary', '', `Status: ${word}`, '', `Written at ${now}.`, '', '## Tasks done', ''];
  const done = Object.entries(state.tasks).filter(([, t]) => t.state === 'done');
  if (done.length === 0) lines.push('- none');
  for (const [id, t] of done) lines.push(`- ${id}${t.title ? ` — ${mdText(t.title)}` : ''}`);
  lines.push('', '## Needs the user', '');
  const items = new Map();
  for (const r of records) if (r.type === 'needs-user') items.set(`${r.task}:${r.attempt}`, r);
  if (items.size === 0) lines.push('- none');
  for (const r of items.values()) lines.push(`- ${mdText(r.task)} (attempt ${r.attempt}): ${mdText(r.reason)}`);
  lines.push('', '## Idle causes', '');
  if (step.idle.length === 0) lines.push('- none');
  for (const i of step.idle) lines.push(`- ${mdText(i.task)}: ${i.cause}`);
  lines.push('', '## Pace at the end', '');
  lines.push(`- slots: ${pace.slots}`, `- why: ${pace.why}`, `- resume at: ${pace.resumeAt ?? 'none'}`, '');
  return lines.join('\n');
}

/** Write .guilda/supervisor-summary.md (temp file, rename) and return its path. Throws QueueError(2) on an I/O error. */
export function writeSummary(projectDir, { now, session, status } = {}) {
  const root = path.resolve(projectDir);
  const text = renderSummary(readFacts(root, { now, session }), { status });
  const dir = path.join(root, '.guilda');
  const file = path.join(dir, SUMMARY_FILE);
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(TMP_BYTES).toString('hex')}.tmp`;
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(tmp, text, { flag: 'wx' });
    fs.renameSync(tmp, file);
  } catch {
    try {
      fs.unlinkSync(tmp);
    } catch {
      // The temp file was not written.
    }
    throw new QueueError(2, `io-error: ${file}`);
  }
  return file;
}
