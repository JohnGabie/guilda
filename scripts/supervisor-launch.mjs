#!/usr/bin/env node
// The launcher of the supervisor (0.5.1 F5, R36). It starts the supervisor wrapper detached, only when the plan has
// work, the config allows it and no supervisor of the project lives. It records each start and each stop. It runs no
// git command that changes the project folder, and it writes only under .guilda/ of the project (A6).
// Usage: node scripts/supervisor-launch.mjs <projectDir> start [--auto] [--session <id>]
//        node scripts/supervisor-launch.mjs <projectDir> stop [--session <id>]
//        node scripts/supervisor-launch.mjs <projectDir> status
// Exit codes: 0 done; 1 bad input; 2 I/O error or the wrapper cannot start; 3 a supervisor runs, a start runs, or the
// queue is claimed by another session; 4 not the main project root; 5 no work for the supervisor.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { readState, readJournal, readClaim, SESSION_ID, WORK_ID } from './lib/queue.mjs';
import { writeSummary } from './lib/tick.mjs';
import { projectState } from './lib/project.mjs';
import { mainRoot, SESSION_UUID } from './lib/resume.mjs';
import {
  openState,
  readRun,
  writeRun,
  appendRecord,
  readRecords,
  procStart,
  alive,
  liveRun,
  endGroup,
} from './lib/supervisor-state.mjs';

/** The root of the guilda copy that runs this script. The wrapper of the same copy passes it as --plugin-dir. */
const PLUGIN_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPTS = path.join(PLUGIN_ROOT, 'scripts');
const WRAPPER = path.join(SCRIPTS, 'supervisor-run.mjs');
const ROLE_ENV = 'GUILDA_ROLE';
const ROLE = 'supervisor';
const BY_ARCHITECT = 'architect';
const BY_USER = 'user';
/** The `by` of the stop record that the launcher writes before any signal. */
const BY_LAUNCHER = 'launcher';
/** The time, in ms, that the wrapper gets to stop by the marker before the launcher sends SIGTERM. */
const STOP_GRACE_MS = 5000;
/** The wait for the end of the wrapper after SIGTERM, in ms. */
const STOP_WAIT_MS = 15000;
const POLL_MS = 100;
/** An unreadable start.lock older than this, in ms, is of a start that died while it wrote the lock. */
const LOCK_STALE_MS = 10000;
/** The time limit of the unclaim child process, in ms. */
const CHILD_TIMEOUT_MS = 60000;
const RUN_HEX_BYTES = 3;
const TMP_BYTES = 6;

const EXIT = Object.freeze({ ok: 0, input: 1, io: 2, busy: 3, notRoot: 4, noWork: 5 });

const USAGE =
  'usage: node scripts/supervisor-launch.mjs <projectDir> start [--auto] [--session <id>] | stop [--session <id>] | status';

class Exit extends Error {
  constructor(code, text) {
    super(text);
    this.code = code;
  }
}

/** The parsed arguments: { dir, cmd, auto, session }. Throws Exit 1. */
function parseArgs(argv) {
  const [dir, cmd, ...rest] = argv;
  if (typeof dir !== 'string' || dir === '' || !['start', 'stop', 'status'].includes(cmd)) throw new Exit(EXIT.input, USAGE);
  let auto = false;
  let session = null;
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (a === '--auto' && cmd === 'start' && !auto) auto = true;
    else if (a === '--session' && cmd !== 'status' && session === null && i + 1 < rest.length) {
      session = rest[++i];
      if (!SESSION_ID.test(session)) throw new Exit(EXIT.input, 'refused: bad session id');
    } else throw new Exit(EXIT.input, USAGE);
  }
  return { dir, cmd, auto, session };
}

/** The real path of the project folder when it is the main project root (R41, X9). Throws Exit 1 or 4. */
function checkRoot(dir) {
  let real;
  try {
    real = fs.realpathSync(path.resolve(dir));
    if (!fs.statSync(real).isDirectory()) throw new Error('not a folder');
  } catch {
    throw new Exit(EXIT.input, 'refused: the project folder does not exist');
  }
  if (mainRoot(real) !== real) throw new Exit(EXIT.notRoot, 'refused: not the main project root');
  return real;
}

/** The work ID of the last plan event, or null when the journal has no plan event. Throws Exit 5 with no work. */
function checkWork(root) {
  const events = readJournal(root).events;
  const plans = events.filter((e) => e.type === 'plan');
  const tasks = Object.values(readState(root).tasks ?? {});
  if (plans.length === 0 || !tasks.some((t) => t.state !== 'done')) throw new Exit(EXIT.noWork, 'refused: no work for the supervisor');
  const work = plans.at(-1).work;
  return typeof work === 'string' && WORK_ID.test(work) ? work : null;
}

/** True when config.supervisor.autoStart is false. */
function autoStartOff(root) {
  const config = projectState(root).config;
  return config?.supervisor?.autoStart === false;
}

/** The lock text of this process. */
function lockText() {
  return JSON.stringify({ pid: process.pid, start: procStart(process.pid) });
}

/** True when the lock text names a process that is not alive, or an unreadable lock is older than LOCK_STALE_MS. */
function lockIsStale(text, mtimeMs) {
  let v = null;
  try {
    v = JSON.parse(text);
  } catch {
    v = null;
  }
  if (v === null || typeof v !== 'object' || !Number.isInteger(v.pid)) return Date.now() - mtimeMs > LOCK_STALE_MS;
  return !alive(v.pid, typeof v.start === 'string' ? v.start : null);
}

/** A temp file name in the supervisor folder. */
function tempName(P, base) {
  return path.join(P.dir, `${base}.${process.pid}.${crypto.randomBytes(TMP_BYTES).toString('hex')}.tmp`);
}

/** Remove a temp file that this call made in the supervisor folder. */
function removeTemp(P, file) {
  if (!path.isAbsolute(file) || path.dirname(file) !== P.dir || !path.basename(file).endsWith('.tmp')) return;
  try {
    if (fs.lstatSync(file).isFile()) fs.unlinkSync(file);
  } catch {
    // The file is gone.
  }
}

/**
 * Take over the start.lock of a start that is not alive: move the lock to a temp name, and check that the moved file
 * is the stale lock that was read. A moved file of a live start goes back. True when the lock is free now.
 */
function takeOverStale(P) {
  let text;
  let st;
  try {
    st = fs.lstatSync(P.lock);
    if (!st.isFile()) return false;
    text = fs.readFileSync(P.lock, 'utf8');
  } catch (err) {
    return err?.code === 'ENOENT';
  }
  if (!lockIsStale(text, st.mtimeMs)) return false;
  const moved = tempName(P, 'start.lock.stale');
  try {
    fs.renameSync(P.lock, moved);
  } catch {
    return false;
  }
  let movedText = null;
  try {
    movedText = fs.readFileSync(moved, 'utf8');
  } catch {
    movedText = null;
  }
  if (movedText !== text) {
    // Another start made a new lock after the read: put it back.
    try {
      fs.linkSync(moved, P.lock);
    } catch {
      // A lock exists again.
    }
    removeTemp(P, moved);
    return false;
  }
  removeTemp(P, moved);
  return true;
}

/** Make start.lock with O_EXCL. A lock of a start that is not alive is taken over one time. The lock text, or null. */
function takeStartLock(P) {
  const mine = lockText();
  for (let i = 0; i < 2; i++) {
    try {
      const fd = fs.openSync(P.lock, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_NOFOLLOW, 0o600);
      try {
        fs.writeSync(fd, mine);
      } finally {
        fs.closeSync(fd);
      }
      return mine;
    } catch (err) {
      if (err?.code !== 'EEXIST') throw err;
    }
    if (i > 0 || !takeOverStale(P)) return null;
  }
  return null;
}

/**
 * Remove start.lock of this start. It removes only a plain file with the lock text of this start, in the real
 * .guilda/supervisor folder of the project.
 */
function removeStartLock(P, mine) {
  try {
    const dirReal = fs.realpathSync(P.dir);
    if (dirReal !== path.join(fs.realpathSync(P.root), '.guilda', 'supervisor')) return;
    const file = path.join(dirReal, 'start.lock');
    if (!path.isAbsolute(file) || path.dirname(file) !== dirReal) return;
    const st = fs.lstatSync(file);
    if (st.isSymbolicLink() || !st.isFile()) return;
    if (fs.readFileSync(file, 'utf8') !== mine) return;
    fs.unlinkSync(file);
  } catch {
    // The lock is gone.
  }
}

/** Write a file of the supervisor folder by a temp file and a rename. Throws on an I/O error. */
function writeState(P, file, text) {
  const tmp = tempName(P, path.basename(file));
  try {
    fs.writeFileSync(tmp, text, { flag: 'wx', mode: 0o600 });
    fs.renameSync(tmp, file);
  } catch (err) {
    removeTemp(P, tmp);
    throw err;
  }
}

/**
 * The session of the new run: the session of run.json when the last record of that session is not `end`, else a new
 * UUID. The records of a session are the records with that session, and the records of each run of that session.
 */
function chooseSession(root, run) {
  const session = run?.session;
  if (typeof session !== 'string' || !SESSION_UUID.test(session)) return crypto.randomUUID();
  const records = readRecords(root);
  const runs = new Set(records.filter((r) => r.session === session && typeof r.run === 'string').map((r) => r.run));
  if (typeof run.run === 'string') runs.add(run.run);
  const last = records.filter((r) => r.session === session || runs.has(r.run)).at(-1);
  return last?.type === 'end' ? crypto.randomUUID() : session;
}

/** A new run ID: r-<YYYYMMDDTHHMMSSZ>-<6 hex>. */
function newRunId(now) {
  const stamp = now.toISOString().replace(/\.[0-9]+Z$/, 'Z').replace(/[-:]/g, '');
  return `r-${stamp}-${crypto.randomBytes(RUN_HEX_BYTES).toString('hex')}`;
}

/** Open wrapper.log for append. It refuses a link or a file that is not plain. */
function openLog(P) {
  const fd = fs.openSync(P.log, fs.constants.O_WRONLY | fs.constants.O_APPEND | fs.constants.O_CREAT | fs.constants.O_NOFOLLOW, 0o600);
  if (!fs.fstatSync(fd).isFile()) {
    fs.closeSync(fd);
    throw new Error(`${P.log} is not a plain file`);
  }
  return fd;
}

async function start(root, { auto }) {
  const work = checkWork(root);
  if (auto && autoStartOff(root)) return { code: EXIT.ok, text: 'auto start off' };
  const P = openState(root);
  const mine = takeStartLock(P);
  if (mine === null) return { code: EXIT.busy, text: 'refused: another start runs' };
  try {
    const live = liveRun(root);
    if (live) return { code: EXIT.busy, text: `refused: a supervisor runs (${live.run})` };
    const old = readRun(root);
    const session = chooseSession(root, old);
    const claim = readClaim(root);
    if (claim?.live && claim.session !== session) return { code: EXIT.busy, text: `refused: the queue is claimed by session ${claim.session}` };
    // The wrapper of run.json is not alive (liveRun): end the run group that it left, only with a known start time.
    if (old && Number.isInteger(old.claudePid) && typeof old.claudeStart === 'string') await endGroup(old.claudePid, old.claudeStart);
    const now = new Date();
    const runId = newRunId(now);
    writeRun(root, {
      run: runId,
      session,
      project: root,
      pluginRoot: PLUGIN_ROOT,
      work,
      wrapperPid: null,
      wrapperStart: null,
      claudePid: null,
      claudeStart: null,
      startedAt: now.toISOString(),
    });
    const log = openLog(P);
    let child;
    try {
      child = spawn(process.execPath, [WRAPPER, root, runId], {
        cwd: root,
        detached: true,
        stdio: ['ignore', log, log],
        env: { ...process.env, [ROLE_ENV]: ROLE },
      });
    } finally {
      fs.closeSync(log);
    }
    child.on('error', () => {});
    if (!Number.isInteger(child.pid)) return { code: EXIT.io, text: 'io-error: the wrapper cannot start' };
    child.unref();
    writeState(P, P.pid, `${child.pid}\n`);
    appendRecord(root, { run: runId, type: 'start', by: auto ? BY_ARCHITECT : BY_USER, work, session, pid: child.pid });
    return { code: EXIT.ok, text: `started ${runId} pid ${child.pid}` };
  } finally {
    removeStartLock(P, mine);
  }
}

/**
 * Stop the live run: the stop marker and the launcher `stop` record first. The wrapper reads the marker and stops
 * itself. Only when liveRun still gives the same run after the grace time does the launcher send SIGTERM to the
 * wrapper, so a wrapper with no SIGTERM handler yet still leaves a stop record. After 15 s more: the forced stop.
 */
async function stop(root, { session }) {
  const live = liveRun(root);
  if (!live) return { code: EXIT.ok, text: 'not running' };
  const by = session === null ? BY_USER : BY_ARCHITECT;
  const P = openState(root);
  writeState(P, P.stop, `${JSON.stringify({ t: new Date().toISOString(), by })}\n`);
  appendRecord(root, { run: live.run, type: 'stop', by: BY_LAUNCHER, why: 'stop', pid: live.wrapperPid });
  const sameRun = () => {
    const now = liveRun(root);
    return now !== null && now.run === live.run ? now : null;
  };
  let cur = sameRun();
  const graceEnd = Date.now() + STOP_GRACE_MS;
  while (cur !== null && Date.now() < graceEnd) {
    await sleep(POLL_MS);
    cur = sameRun();
  }
  if (cur === null) return { code: EXIT.ok, text: `stopped ${live.run}` };
  const pid = cur.wrapperPid;
  const wrapperStart = procStart(pid);
  try {
    process.kill(pid, 'SIGTERM');
  } catch (err) {
    if (err?.code !== 'ESRCH') return { code: EXIT.io, text: `io-error: cannot signal the wrapper: ${err?.code ?? err}` };
  }
  const deadline = Date.now() + STOP_WAIT_MS;
  while (Date.now() < deadline && alive(pid, wrapperStart)) await sleep(POLL_MS);
  if (alive(pid, wrapperStart)) {
    await endGroup(pid, wrapperStart);
    const run = readRun(root);
    if (run?.run === live.run && Number.isInteger(run.claudePid) && typeof run.claudeStart === 'string') await endGroup(run.claudePid, run.claudeStart);
    appendRecord(root, { run: live.run, type: 'stop', by, why: 'forced', pid });
    if (typeof live.session === 'string' && SESSION_UUID.test(live.session)) {
      try {
        writeSummary(root, { now: new Date().toISOString(), session: live.session, status: 'stopped' });
      } catch (err) {
        process.stderr.write(`supervisor-launch: cannot write the summary: ${err?.message ?? err}\n`);
      }
      const r = spawnSync(process.execPath, [path.join(SCRIPTS, 'queue.mjs'), root, 'unclaim', '--session', live.session], {
        encoding: 'utf8',
        timeout: CHILD_TIMEOUT_MS,
      });
      if (r.status !== 0) process.stderr.write(`supervisor-launch: unclaim exited ${r.status}: ${String(r.stdout ?? '').trim()}\n`);
    }
  }
  return { code: EXIT.ok, text: `stopped ${live.run}` };
}

function status(root) {
  const live = liveRun(root);
  if (!live) return { code: EXIT.ok, text: 'not running' };
  return { code: EXIT.ok, text: `running ${live.run} pid ${live.wrapperPid} session ${live.session}` };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const root = checkRoot(args.dir);
  if (args.cmd === 'start') return start(root, args);
  if (args.cmd === 'stop') return stop(root, args);
  return status(root);
}

let result;
try {
  result = await main();
} catch (err) {
  result = err instanceof Exit ? { code: err.code, text: err.message } : { code: EXIT.io, text: `io-error: ${err?.message ?? err}` };
}
process.stdout.write(`${result.text}\n`);
process.exit(result.code);
