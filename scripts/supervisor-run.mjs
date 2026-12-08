#!/usr/bin/env node
// The supervisor wrapper (0.5.1 F5, design B). It runs the `claude -p` runs of the supervisor one after another, waits
// between them with no `claude` process, pauses at a usage limit, starts a dead run again up to the restart limit, and
// ends when no work is left. It never switches the checkout of the project folder.
// Usage: node scripts/supervisor-run.mjs <projectDir> <run id>. Only the launcher starts it (R36).
// Exit codes: 0 the end (done, stopped, restart-limit, claim-lost), 1 refused, 2 I/O error.
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { readState, readJournal, readClaim, touchClaim, BUSY_STATES, WORK_ID } from './lib/queue.mjs';
import { readFacts, nextStep, writeSummary, SUPERVISOR } from './lib/tick.mjs';
import { appendMessage, computeHops } from './lib/bus.mjs';
import { readUsage } from './lib/usage.mjs';
import { projectState, runCommands } from './lib/project.mjs';
import { mainRoot, SESSION_UUID } from './lib/resume.mjs';
import { readLimit } from './lib/usage-limit.mjs';
import { IGNORED } from './lib/violations.mjs';
import { ROLE_SCRIPTS } from './lib/supervisor-guard.mjs';
import {
  statePaths,
  readRun,
  writeRun,
  appendRecord,
  readRecords,
  readJsonFile,
  procStart,
  endGroup,
  removeStopMarker,
} from './lib/supervisor-state.mjs';

/** The root of the guilda copy that runs this script. The run loads the same copy with --plugin-dir. */
const PLUGIN_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPTS = path.join(PLUGIN_ROOT, 'scripts');
const ROLE_ENV = 'GUILDA_ROLE';
const ROLE = 'supervisor';
/** The test seam: the claim touch interval in ms, and from it the --interval of watch.mjs. No product path sets it. */
const TICK_ENV = 'GUILDA_SUPERVISOR_TEST_TICK_MS';
const AGENT = 'guilda:supervisor';
const ARCHITECT = 'architect';
const BY = 'wrapper';
const STOP_BY = Object.freeze(['architect', 'user']);

/** The claim touch interval while a run lives, in ms. */
const CLAIM_TOUCH_MS = 60000;
/** The stop marker is read at this interval, in ms. */
const STOP_POLL_MS = 1000;
/** The wait before the next run after a restart record, in ms (the next run starts within 5 s). */
const RESTART_DELAY_MS = 1000;
/** The most restarts in the restart window. The next one ends the wrapper. */
const RESTART_LIMIT = 5;
/** The restart window, in ms. */
const RESTART_WINDOW_MS = 60 * 60000;
/** The wait between SIGTERM and SIGKILL of a run group, in ms. */
const END_TERM_MS = 5000;
/** The time limit of one tick or queue child process, in ms. */
const CHILD_TIMEOUT_MS = 60000;
/** After the exit of a run, the wait for the end of its stdout, in ms. */
const CLOSE_WAIT_MS = 2000;
/** The stream-json event types that the wrapper keeps, and the most lines that it keeps. */
const KEPT_TYPES = Object.freeze(['system', 'result', 'rate_limit_event']);
const MAX_KEPT_LINES = 1000;
/** A stdout line longer than this is skipped. */
const MAX_LINE_CHARS = 16 * 1024 * 1024;
const MS_PER_SECOND = 1000;
/** The text of `claude --resume <id>` when the session has no conversation. */
const NO_CONVERSATION = 'No conversation found with session ID';
/** The end of stderr that the wrapper keeps to find that text across two chunks. */
const ERR_TAIL_CHARS = 512;
/** The git subcommands of the allowed tool list (L51-2), with no `switch` (A6) and no `config`. */
const GIT_SUBCOMMANDS = Object.freeze(['branch', 'rev-parse', 'worktree add', 'merge', 'status', 'log', 'add', 'commit', 'diff', 'show', '-C']);
/**
 * The paths of the project, relative to its root, where a run never writes with Write or Edit (gitignore patterns).
 * Each state path of IGNORED (.guilda/.gitignore) is in it, so a new state path is never missed. The task worktrees
 * folder `.guilda/worktrees` is not in the list: the Executors of the run write there.
 */
const PROTECTED_PATHS = Object.freeze([
  ...new Set([
    ...IGNORED.map((e) => (e.endsWith('/') ? `.guilda/${e}**` : `.guilda/${e}`)),
    '.guilda/config.json',
    '.guilda/.gitignore',
    '.guilda/work/**',
    '.guilda/.claude/**',
    '.guilda/*.jsonl',
    '.guilda/*.md',
    // Each top-level name of .guilda with a dot. Not `.guilda/*`: as a gitignore pattern it matches the worktrees
    // folder itself, and so each file under it.
    '.guilda/*.*',
    '.guilda/.*',
    '.claude/**',
    '.git/**',
  ]),
]);
/** The task worktrees folder in the project. */
const PROJECT_WORKTREES = '.guilda/worktrees';
/** The folders or files under each worktrees folder where a run never writes with Write or Edit. */
const WORKTREE_PROTECTED = Object.freeze(['.git', '.claude']);
const RESTART_LIMIT_TEXT = `needs-user: restart limit, ${RESTART_LIMIT} restarts in 60 min`;
const CLAIM_LOST_TEXT = 'needs-user: the supervisor lost the claim of the queue and ended';
const STARTED_AT_MS = Date.now();

const line = (text) => process.stdout.write(`${text}\n`);
const warn = (text) => process.stderr.write(`supervisor-run: ${text}\n`);

/** The interval of the claim touch, in ms: the test seam when it is a positive whole number, else 60 s. */
function touchMs() {
  const v = process.env[TICK_ENV];
  return typeof v === 'string' && /^[0-9]{1,7}$/.test(v) && Number(v) > 0 ? Number(v) : CLAIM_TOUCH_MS;
}

/** The worktrees folder next to the project: `<parent>/<repo>.worktrees`. */
const siblingWorktrees = (projectRoot) => path.join(path.dirname(projectRoot), `${path.basename(projectRoot)}.worktrees`);

/** The allowed tool list of a run (L51-2). Never a bare `Bash`. Node runs only the named scripts of this copy. */
function allowedTools(projectRoot) {
  const worktrees = siblingWorktrees(projectRoot);
  return [
    // The same names as the role law (ROLE_SCRIPTS): one allow rule for each.
    ...ROLE_SCRIPTS.map((n) => `Bash(node ${path.join(SCRIPTS, `${n}.mjs`)}:*)`),
    `Bash(bash ${path.join(PLUGIN_ROOT, 'skills', 'architect', 'scripts', 'task-brief')}:*)`,
    ...GIT_SUBCOMMANDS.map((s) => `Bash(git ${s}:*)`),
    'Bash(node --test:*)',
    // The command prefixes of the project (supervisor.runCommands): as written, and for a path entry also under the project root.
    'Bash(mktemp:*)',
    ...runCommands(projectRoot).flatMap((c) => {
      const prefixes = new Set([c]);
      if (c.split(' ')[0].includes('/')) [`./${c.replace(/^\.\//, '')}`, path.join(projectRoot, c)].forEach((x) => prefixes.add(x));
      return [...prefixes].map((x) => `Bash(${x}:*)`);
    }),
    // A leading `/` before an absolute path makes an absolute path rule. Only the worktree roots: never the project folder.
    ...[path.join(projectRoot, PROJECT_WORKTREES), worktrees].flatMap((d) => [`Write(/${d})`, `Edit(/${d})`, `Write(/${d}/**)`, `Edit(/${d}/**)`]),
    'Read',
    'Agent',
    'TaskStop',
    'SendMessage',
  ];
}

/**
 * The deny rules of a run: no Write or Edit in the protected paths of the project, and in the `.git` and `.claude`
 * folders or files under both worktrees folders. A deny rule wins over an allow rule.
 */
function deniedTools(projectRoot) {
  const roots = [path.join(projectRoot, PROJECT_WORKTREES), siblingWorktrees(projectRoot)];
  const targets = [
    ...PROTECTED_PATHS.map((p) => `/${projectRoot}/${p}`),
    ...roots.flatMap((w) => WORKTREE_PROTECTED.flatMap((d) => [`/${w}/**/${d}`, `/${w}/**/${d}/**`])),
  ];
  return ['Write', 'Edit'].flatMap((tool) => targets.map((p) => `${tool}(${p})`));
}

class Wrapper {
  constructor(root, run) {
    this.root = root;
    this.runId = run.run;
    this.session = run.session;
    this.work = typeof run.work === 'string' ? run.work : lastWork(root);
    this.stopSignal = false;
    this.child = null;
    this.watchChild = null;
  }

  record(fields) {
    try {
      return appendRecord(this.root, { run: this.runId, by: BY, pid: process.pid, ...fields });
    } catch (err) {
      warn(`cannot write a record: ${err?.message ?? err}`);
      return null;
    }
  }

  /** Merge fields into run.json, only while run.json is of this run. */
  updateRun(fields) {
    try {
      const cur = readRun(this.root);
      if (!cur || cur.run !== this.runId) return;
      writeRun(this.root, { ...cur, ...fields });
    } catch (err) {
      warn(`cannot write run.json: ${err?.message ?? err}`);
    }
  }

  /** The stop marker { by }, or null. A marker older than the start of this wrapper is of an older run. */
  marker() {
    const m = readJsonFile(statePaths(this.root).stop);
    if (m === null) return null;
    const t = Date.parse(m.t);
    if (Number.isFinite(t) && t < STARTED_AT_MS) return null;
    return { by: STOP_BY.includes(m.by) ? m.by : BY };
  }

  stopWanted() {
    return this.stopSignal || this.marker() !== null;
  }

  touch() {
    try {
      touchClaim(this.root, this.session, { pid: process.pid });
    } catch {
      // A touch that fails is tried again at the next interval.
    }
  }

  /** Wait until `untilMs`; touch the claim and read the stop marker on the way. 'stop' or 'time'. */
  async waitUntil(untilMs, { touch = false } = {}) {
    let nextTouch = Date.now() + touchMs();
    for (;;) {
      if (this.stopWanted()) return 'stop';
      const now = Date.now();
      if (now >= untilMs) return 'time';
      if (touch && now >= nextTouch) {
        this.touch();
        nextTouch = now + touchMs();
      }
      await sleep(Math.max(1, Math.min(STOP_POLL_MS, untilMs - now)));
    }
  }

  /**
   * True when no wrapper `start` record of this session exists: the run gets --session-id, else --resume. The wrapper
   * writes a `start` record before each spawn, so a run that dies before its `exit` record still resumes. The `start`
   * record of the launcher (by `architect` or `user`) comes before the first spawn, so it does not count.
   */
  firstOfSession() {
    return !readRecords(this.root).some((r) => r.type === 'start' && r.by === BY && r.session === this.session);
  }

  prompt(cause) {
    return [
      `Project root: ${this.root}`,
      `Plugin root: ${PLUGIN_ROOT}`,
      `Work ID: ${this.work ?? 'none'}`,
      `Wake cause: ${cause}`,
      'Run the tick of the queue and do its step.',
    ].join('\n');
  }

  /** True when the next run resumes the session: a wrapper start record exists, and no one-time new session is due. */
  resumeNext() {
    if (this.newSessionNext) {
      this.newSessionNext = false;
      this.newSessionUsed = true;
      return false;
    }
    return !this.firstOfSession();
  }

  argv(cause, resume) {
    return [
      '-p',
      this.prompt(cause),
      '--agent',
      AGENT,
      '--permission-mode',
      'default',
      '--allowedTools',
      ...allowedTools(this.root),
      '--disallowedTools',
      ...deniedTools(this.root),
      '--output-format',
      'stream-json',
      '--verbose',
      resume ? '--resume' : '--session-id',
      this.session,
      '--plugin-dir',
      PLUGIN_ROOT,
    ];
  }

  /** One `claude` run in its own process group. Result: { code, signal, pid, start, lines }. */
  async runOnce(cause) {
    const env = { ...process.env, [ROLE_ENV]: ROLE, CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS: '0' };
    const resumed = this.resumeNext();
    const argv = this.argv(cause, resumed);
    this.record({ type: 'start', session: this.session });
    // The project folder is the working folder of the run. The wrapper runs no git command that changes it (A6).
    const child = spawn('claude', argv, { cwd: this.root, detached: true, stdio: ['ignore', 'pipe', 'pipe'], env });
    // stderr goes on to the wrapper stderr; the wrapper only looks for the text of a missing conversation in it.
    let noConversation = false;
    let errTail = '';
    if (child.stderr) {
      child.stderr.setEncoding('utf8');
      child.stderr.on('data', (d) => {
        process.stderr.write(d);
        errTail = `${errTail}${d}`.slice(-ERR_TAIL_CHARS);
        if (errTail.includes(NO_CONVERSATION)) noConversation = true;
      });
    }
    const errClosed = new Promise((resolve) => (child.stderr ? child.stderr.on('close', resolve) : resolve()));
    this.child = child;
    const start = Number.isInteger(child.pid) ? procStart(child.pid) : null;
    if (Number.isInteger(child.pid)) this.updateRun({ claudePid: child.pid, claudeStart: start });
    const lines = [];
    let buf = '';
    let skipping = false;
    const keep = (text) => {
      if (text === '') return;
      let e;
      try {
        e = JSON.parse(text);
      } catch {
        return;
      }
      if (e === null || typeof e !== 'object' || !KEPT_TYPES.includes(e.type)) return;
      lines.push(e);
      if (lines.length > MAX_KEPT_LINES) lines.shift();
    };
    const closed = new Promise((resolve) => {
      if (!child.stdout) return resolve();
      child.stdout.setEncoding('utf8');
      child.stdout.on('data', (d) => {
        buf += d;
        let i;
        while ((i = buf.indexOf('\n')) >= 0) {
          if (!skipping && buf.slice(0, i).includes(NO_CONVERSATION)) noConversation = true;
          if (!skipping) keep(buf.slice(0, i));
          skipping = false;
          buf = buf.slice(i + 1);
        }
        if (buf.length > MAX_LINE_CHARS) {
          buf = '';
          skipping = true;
        }
      });
      child.stdout.on('close', () => {
        if (!skipping) keep(buf);
        resolve();
      });
    });
    const exited = new Promise((resolve) => {
      child.on('exit', (code, signal) => resolve({ code, signal }));
      child.on('error', (err) => resolve({ code: null, signal: null, error: err }));
    });
    let nextTouch = Date.now() + touchMs();
    let ended = false;
    let result = null;
    while (result === null) {
      result = await Promise.race([exited, sleep(STOP_POLL_MS).then(() => null)]);
      if (result !== null) break;
      if (Date.now() >= nextTouch) {
        this.touch();
        nextTouch = Date.now() + touchMs();
      }
      if (!ended && this.stopWanted() && Number.isInteger(child.pid)) {
        ended = true;
        await endGroup(child.pid, start, { termMs: END_TERM_MS });
      }
    }
    if (result.error) warn(`claude did not start: ${result.error.message}`);
    await Promise.race([Promise.all([closed, errClosed]), sleep(CLOSE_WAIT_MS)]);
    this.child = null;
    return { ...result, pid: child.pid ?? null, start, lines, resumed, noConversation };
  }

  /** The size of the transcript file whose path a stream-json `system` event gives, or null. */
  transcriptBytes(lines) {
    const p = lines.filter((e) => e.type === 'system' && typeof e.transcript_path === 'string').map((e) => e.transcript_path).at(-1);
    if (typeof p !== 'string' || !path.isAbsolute(p)) return null;
    try {
      const st = fs.statSync(p);
      return st.isFile() ? st.size : null;
    } catch {
      return null;
    }
  }

  /** Run a tick or queue script of this copy as a child process. */
  node(script, args) {
    try {
      const r = spawnSync(process.execPath, [path.join(SCRIPTS, script), this.root, ...args], { encoding: 'utf8', timeout: CHILD_TIMEOUT_MS });
      if (r.status !== 0) warn(`${script} ${args[0]} exited ${r.status}: ${String(r.stdout ?? '').trim()}`);
      return r.status;
    } catch (err) {
      warn(`${script} did not run: ${err?.message ?? err}`);
      return null;
    }
  }

  summary(status) {
    try {
      writeSummary(this.root, { now: new Date().toISOString(), session: this.session, status });
    } catch (err) {
      warn(`cannot write the summary: ${err?.message ?? err}`);
    }
  }

  notice(text) {
    try {
      appendMessage(this.root, { from: SUPERVISOR, to: ARCHITECT, task: null, type: 'notice', text, replyTo: null, hops: computeHops(this.root, SUPERVISOR, null) });
    } catch (err) {
      warn(`cannot send the notice: ${err?.message ?? err}`);
    }
  }

  /** Case 1: the stop marker or SIGTERM. */
  async stop(run) {
    const by = this.marker()?.by ?? BY;
    if (run && Number.isInteger(run.pid)) await endGroup(run.pid, run.start, { termMs: END_TERM_MS });
    this.summary('stopped');
    this.node('queue.mjs', ['unclaim', '--session', this.session]);
    this.record({ type: 'stop', by, why: 'stop' });
    this.record({ type: 'end', why: 'stopped' });
    removeStopMarker(this.root);
    return 0;
  }

  /** The restart record and its wait. At the limit: the notice, the summary and the end record. */
  async restart(why) {
    const since = Date.now() - RESTART_WINDOW_MS;
    const recent = readRecords(this.root).filter((r) => r.type === 'restart' && Date.parse(r.t) >= since).length;
    if (recent >= RESTART_LIMIT) {
      // The run group is ended already (each run end ends it). Release the claim, so a new start is not blocked.
      this.node('queue.mjs', ['unclaim', '--session', this.session]);
      this.notice(RESTART_LIMIT_TEXT);
      this.summary('restart-limit');
      this.record({ type: 'end', why: 'restart-limit' });
      return 'end';
    }
    this.record({ type: 'restart', why });
    if ((await this.waitUntil(Date.now() + RESTART_DELAY_MS, { touch: true })) === 'stop') return 'stop';
    return 'run';
  }

  /** The `watch.mjs` child between two runs. Result: { code, line } or { stop: true }. */
  async watch(until) {
    const intervalSec = Math.max(1, Math.ceil(touchMs() / MS_PER_SECOND));
    const args = [path.join(SCRIPTS, 'watch.mjs'), this.root, '--session', this.session, '--interval', String(Math.min(intervalSec, 3600))];
    if (until) args.push('--until', until);
    const child = spawn(process.execPath, args, { stdio: ['ignore', 'pipe', 'inherit'] });
    this.watchChild = child;
    let out = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (d) => (out += d));
    const exited = new Promise((resolve) => {
      child.on('close', (code, signal) => resolve({ code, signal }));
      child.on('error', () => resolve({ code: null, signal: null }));
    });
    let result = null;
    let stopped = false;
    while (result === null) {
      result = await Promise.race([exited, sleep(STOP_POLL_MS).then(() => null)]);
      if (result === null && !stopped && this.stopWanted()) {
        stopped = true;
        child.kill('SIGTERM');
      }
    }
    this.watchChild = null;
    if (stopped) return { stop: true };
    return { code: result.code, line: out.split('\n')[0].trim() };
  }

  /** Case 3: --record lost for each dispatched or running attempt. */
  recordLost() {
    let state;
    try {
      state = readState(this.root);
    } catch {
      return;
    }
    for (const [id, t] of Object.entries(state.tasks)) {
      if (!BUSY_STATES.includes(t.state)) continue;
      this.node('tick.mjs', ['--session', this.session, '--record', 'lost', '--task', id, '--attempt', String(t.attempt)]);
    }
  }

  async loop() {
    let cause = 'first';
    for (;;) {
      if (this.stopWanted()) return this.stop(null);
      const run = await this.runOnce(cause);
      const bytes = this.transcriptBytes(run.lines);
      this.record({ type: 'exit', pid: run.pid, code: run.code ?? null, signal: run.signal ?? null, ...(bytes === null ? {} : { transcriptBytes: bytes }) });
      // A member of the run group that lives on is part of the run: end the group before any other case, so no
      // process of the run lives through a pause, a wait or the next run.
      if (Number.isInteger(run.pid)) await endGroup(run.pid, run.start, { termMs: END_TERM_MS });
      // 1. The stop marker, or SIGTERM.
      if (this.stopWanted()) return this.stop(run);
      // 2. A usage limit.
      const limit = readLimit(run.lines, { now: Date.now(), budget: () => readUsage(projectState(this.root).config ?? {}) });
      if (limit.limit) {
        this.record({ type: 'pause', why: 'limit', until: limit.until });
        // The group was ended after the exit record. With no start time, the old pid may be another process now.
        if ((await this.waitUntil(Date.parse(limit.until), { touch: true })) === 'stop') return this.stop(run.start === null ? null : run);
        cause = 'limit-reset';
        continue;
      }
      // 3. A death: an exit by a signal, or an exit code that is not 0.
      if (run.signal || run.code !== 0) {
        // A --resume run that finds no conversation: the next run makes the session with --session-id, one time.
        if (run.resumed && run.noConversation && !this.newSessionUsed) this.newSessionNext = true;
        this.recordLost();
        const next = await this.restart('died');
        if (next === 'end') return 0;
        if (next === 'stop') return this.stop(null);
        cause = 'restart';
        continue;
      }
      const decided = await this.afterExit();
      if (typeof decided === 'number') return decided;
      cause = decided;
    }
  }

  /** Cases 4, 5 and 6 after a run that exits 0. A number ends the wrapper; a text is the wake cause of the next run. */
  async afterExit() {
    let facts;
    try {
      const now = new Date().toISOString();
      const state = readState(this.root, { now });
      const tasks = Object.values(state.tasks);
      // 4. The claim is not live and each task is done.
      if (!readClaim(this.root)?.live && tasks.every((t) => t.state === 'done')) {
        this.record({ type: 'end', why: 'done' });
        return 0;
      }
      facts = readFacts(this.root, { now, session: this.session });
    } catch (err) {
      warn(`cannot read the queue: ${err?.message ?? err}`);
      return this.restartCause('io-error');
    }
    // 5. No busy task, and the step is a wait, or a sleep record covers now.
    const nowMs = Date.parse(facts.now);
    const busy = Object.values(facts.state.tasks).some((t) => BUSY_STATES.includes(t.state));
    const step = nextStep(facts);
    const asleep = facts.records.filter((r) => r.type === 'sleep' && Date.parse(r.until) > nowMs).at(-1) ?? null;
    if (busy || !(step.step === 'watch' || step.step === 'wait-user' || asleep)) {
      // 6. Another step, or a busy task.
      return this.restartCause('early-exit');
    }
    if (asleep) this.record({ type: 'pause', why: 'sleep', until: asleep.until });
    else this.record({ type: 'wait', why: step.step });
    const w = await this.watch(asleep?.until ?? null);
    if (w.stop) return this.stop(null);
    if (w.code === 3) {
      this.record({ type: 'end', why: 'claim-lost' });
      this.notice(CLAIM_LOST_TEXT);
      return 0;
    }
    if (w.code === 0 && w.line !== '') return w.line;
    return this.restartCause('io-error');
  }

  async restartCause(why) {
    const next = await this.restart(why);
    if (next === 'end') return 0;
    if (next === 'stop') return this.stop(null);
    return 'restart';
  }
}

/** The work ID of the last `plan` event of the journal, or null. */
function lastWork(root) {
  try {
    const work = readJournal(root).events.filter((e) => e.type === 'plan' && typeof e.work === 'string').at(-1)?.work;
    // Only a checked work ID goes into the prompt text.
    return typeof work === 'string' && WORK_ID.test(work) ? work : null;
  } catch {
    return null;
  }
}

async function main() {
  const args = process.argv.slice(2);
  if (process.env[ROLE_ENV] !== ROLE) {
    line('refused: no supervisor role');
    return 1;
  }
  if (args.length !== 2) {
    line('usage: node scripts/supervisor-run.mjs <projectDir> <run id>');
    return 1;
  }
  const [projectDir, runId] = args;
  const run = readRun(projectDir);
  if (!run || run.run !== runId) {
    line('refused: not the run of run.json');
    return 1;
  }
  // R41: the run is only for the main project root of run.json.
  const root = mainRoot(path.resolve(projectDir));
  if (root === null || run.project !== root) {
    line('refused: not the main project root');
    return 1;
  }
  if (typeof run.session !== 'string' || !SESSION_UUID.test(run.session)) {
    line('refused: bad session in run.json');
    return 1;
  }
  // The work ID goes into the prompt text: only the WORK_ID form.
  if (run.work !== undefined && run.work !== null && !(typeof run.work === 'string' && WORK_ID.test(run.work))) {
    line('refused: bad work in run.json');
    return 1;
  }
  const w = new Wrapper(root, run);
  w.updateRun({ wrapperPid: process.pid, wrapperStart: procStart(process.pid) });
  const onSignal = () => {
    w.stopSignal = true;
  };
  process.on('SIGTERM', onSignal);
  process.on('SIGINT', onSignal);
  return w.loop();
}

try {
  process.exit(await main());
} catch (err) {
  line(`io-error: ${err?.message ?? err}`);
  process.exit(2);
}
