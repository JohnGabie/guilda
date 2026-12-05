// The state files of the supervisor of one project (0.5.1 F5): run.json, run.pid, runs.jsonl, the stop marker, and the
// process checks of the launcher and the supervisor wrapper. All files are under .guilda/supervisor/ (git-ignored).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { ensureIgnored } from './violations.mjs';

/** The wait, in ms, between SIGTERM and SIGKILL of a process group when the caller gives no value. */
export const DEFAULT_TERM_MS = 5000;
/** The lowest process group ID that endGroup signals: 0 is the own group and 1 is init. */
export const MIN_PGID = 2;
/** The field of /proc/<pid>/stat with the start time of the process. */
const START_FIELD = 22;
/** The field of /proc/<pid>/stat with the process group ID. */
const GROUP_FIELD = 5;
/** The fields of /proc/<pid>/stat that come before the text after the name: the pid and the name. */
const FIELDS_BEFORE_REST = 2;
/** The start gap, in ms: the time after `startedAt` while run.pid can name the wrapper before run.json does. */
export const START_GAP_MS = 60000;
/** The file name of the wrapper script, for the identity check of a pid from run.pid. */
const WRAPPER_SCRIPT = 'supervisor-run.mjs';
const POLL_MS = 100;
const TMP_BYTES = 6;
const PS_TIMEOUT_MS = 5000;

const defaultKill = (pid, signal) => process.kill(pid, signal);

/** The paths of the supervisor files of a project. */
export function statePaths(projectDir) {
  const root = path.resolve(projectDir);
  const guilda = path.join(root, '.guilda');
  const dir = path.join(guilda, 'supervisor');
  return {
    root,
    guilda,
    dir,
    pid: path.join(dir, 'run.pid'),
    run: path.join(dir, 'run.json'),
    records: path.join(dir, 'runs.jsonl'),
    stop: path.join(dir, 'stop'),
    lock: path.join(dir, 'start.lock'),
    log: path.join(dir, 'wrapper.log'),
  };
}

function isRealDir(p) {
  try {
    return fs.lstatSync(p).isDirectory();
  } catch {
    return false;
  }
}

/** Make .guilda/supervisor when it is missing, and add it to .guilda/.gitignore. .guilda must exist. Throws. */
export function openState(projectDir) {
  const P = statePaths(projectDir);
  if (!isRealDir(P.guilda)) throw new Error('refused: guilda is not set up');
  try {
    fs.mkdirSync(P.dir);
  } catch (err) {
    if (err.code !== 'EEXIST') throw err;
  }
  if (!isRealDir(P.dir)) throw new Error(`io-error: ${P.dir} is not a folder`);
  ensureIgnored(P.guilda);
  return P;
}

/** The JSON object of a plain file, or null when the file is missing, not a plain file, or not a JSON object. */
export function readJsonFile(file) {
  try {
    if (!fs.lstatSync(file).isFile()) return null;
    const v = JSON.parse(fs.readFileSync(file, 'utf8'));
    return v !== null && typeof v === 'object' && !Array.isArray(v) ? v : null;
  } catch {
    return null;
  }
}

/** The run.json object of a project, or null. */
export function readRun(projectDir) {
  return readJsonFile(statePaths(projectDir).run);
}

/** Write run.json by a temp file and a rename in .guilda/supervisor. Throws on an I/O error. */
export function writeRun(projectDir, run) {
  const P = openState(projectDir);
  const tmp = path.join(P.dir, `run.json.${process.pid}.${crypto.randomBytes(TMP_BYTES).toString('hex')}.tmp`);
  try {
    fs.writeFileSync(tmp, `${JSON.stringify(run, null, 2)}\n`, { flag: 'wx' });
    fs.renameSync(tmp, P.run);
  } catch (err) {
    try {
      fs.unlinkSync(tmp);
    } catch {
      // The temp file was not written.
    }
    throw err;
  }
}

/** Append one record line to runs.jsonl. `t` is always the real clock. Returns the record. Throws on an I/O error. */
export function appendRecord(projectDir, fields) {
  const P = openState(projectDir);
  const { t: _given, ...rest } = fields ?? {};
  const record = { t: new Date().toISOString(), ...rest };
  const fd = fs.openSync(P.records, fs.constants.O_WRONLY | fs.constants.O_APPEND | fs.constants.O_CREAT | fs.constants.O_NOFOLLOW, 0o644);
  try {
    if (!fs.fstatSync(fd).isFile()) throw new Error(`io-error: ${P.records}`);
    fs.writeSync(fd, `${JSON.stringify(record)}\n`);
  } finally {
    fs.closeSync(fd);
  }
  return record;
}

/** The records of runs.jsonl in file order. A bad line or a missing file is skipped. */
export function readRecords(projectDir) {
  let text;
  try {
    const file = statePaths(projectDir).records;
    if (!fs.lstatSync(file).isFile()) return [];
    text = fs.readFileSync(file, 'utf8');
  } catch {
    return [];
  }
  const out = [];
  for (const line of text.split('\n')) {
    if (line.trim() === '') continue;
    try {
      const r = JSON.parse(line);
      if (r !== null && typeof r === 'object' && !Array.isArray(r)) out.push(r);
    } catch {
      // A partial or bad line is skipped.
    }
  }
  return out;
}

/** The value of field `n` (1-based) of /proc/<pid>/stat, or null (not Linux, no such process, or a read error). */
function statField(pid, n) {
  if (process.platform !== 'linux' || !Number.isInteger(pid) || pid < 1) return null;
  try {
    const text = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
    // The name (field 2) is in parentheses and can have spaces, so the other fields start after the last ')'.
    const close = text.lastIndexOf(')');
    if (close < 0) return null;
    const rest = text.slice(close + 1).trim().split(/\s+/);
    const v = rest[n - FIELDS_BEFORE_REST - 1];
    return typeof v === 'string' && v !== '' ? v : null;
  } catch {
    return null;
  }
}

/** The start time of a process (Linux: field 22 of /proc/<pid>/stat), as text; null elsewhere or when it is not found. */
export function procStart(pid) {
  return statField(pid, START_FIELD);
}

/** The process group ID of a process, or null when it is not found. Linux reads /proc; other systems run `ps`. */
export function procGroup(pid) {
  if (!Number.isInteger(pid) || pid < 1) return null;
  const v = statField(pid, GROUP_FIELD);
  if (v !== null) return Number(v);
  if (process.platform === 'linux') return null;
  try {
    const r = spawnSync('ps', ['-o', 'pgid=', '-p', String(pid)], { encoding: 'utf8', timeout: PS_TIMEOUT_MS });
    const n = Number(String(r.stdout ?? '').trim());
    return r.status === 0 && Number.isInteger(n) && n > 0 ? n : null;
  } catch {
    return null;
  }
}

function exists(pid, kill) {
  try {
    kill(pid, 0);
    return true;
  } catch (err) {
    return err?.code === 'EPERM';
  }
}

function aliveWith(pid, start, kill) {
  if (!Number.isInteger(pid) || pid < 1) return false;
  if (!exists(pid, kill)) return false;
  if (start === null || start === undefined) return true;
  return procStart(pid) === start;
}

/** True only when the pid exists and, when `start` is not null, its start time is `start` (the pid was not used again). */
export function alive(pid, start) {
  return aliveWith(pid, start, defaultKill);
}

/**
 * True when the process `pid` is the supervisor wrapper of the run `runId`: on Linux its /proc/<pid>/cmdline has a
 * word whose base name is `supervisor-run.mjs` and a word equal to the run ID. Elsewhere the command line is not read,
 * and the result is true.
 */
export function isWrapperProcess(pid, runId) {
  if (process.platform !== 'linux') return true;
  if (!Number.isInteger(pid) || pid < 1 || typeof runId !== 'string' || runId === '') return false;
  try {
    const words = fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0');
    return words.some((w) => path.basename(w) === WRAPPER_SCRIPT) && words.includes(runId);
  } catch {
    return false;
  }
}

/**
 * The live run of a project: { run, session, wrapperPid } when the wrapper of run.json lives, else null. Before the
 * wrapper writes its pid to run.json, the pid file run.pid of the launcher names it. That pid counts only while the
 * start gap is open (startedAt under 60 s ago) and the process is the wrapper of this run (isWrapperProcess).
 * The launcher uses this check before any signal to the wrapper.
 */
export function liveRun(projectDir) {
  const r = readRun(projectDir);
  if (!r || typeof r.run !== 'string') return null;
  let pid = r.wrapperPid;
  let start = r.wrapperStart ?? null;
  if (!Number.isInteger(pid)) {
    const startedMs = Date.parse(r.startedAt);
    if (!Number.isFinite(startedMs) || Date.now() - startedMs >= START_GAP_MS) return null;
    pid = readPidFile(statePaths(projectDir).pid);
    start = null;
    if (pid === null || !isWrapperProcess(pid, r.run)) return null;
  }
  if (pid === null || !alive(pid, start)) return null;
  return { run: r.run, session: typeof r.session === 'string' ? r.session : null, wrapperPid: pid };
}

/** The whole number of a plain pid file, or null. */
function readPidFile(file) {
  try {
    if (!fs.lstatSync(file).isFile()) return null;
    const text = fs.readFileSync(file, 'utf8').trim();
    if (!/^[0-9]{1,10}$/.test(text)) return null;
    const pid = Number(text);
    return pid > 0 ? pid : null;
  } catch {
    return null;
  }
}

/** The reason why endGroup must not signal `pgid`, or null. It sends nothing. */
export function groupRefusal(pgid) {
  if (!Number.isInteger(pgid) || pgid < MIN_PGID) return `refused: process group ${pgid} is under ${MIN_PGID}`;
  if (pgid === process.pid) return 'refused: the own process';
  const own = procGroup(process.pid);
  if (own === null) return 'refused: the own process group is not known';
  if (pgid === own) return 'refused: the own process group';
  return null;
}

/**
 * End the process group `pgid`: SIGTERM to the group, a wait of `termMs`, then SIGKILL when a member still lives.
 * It refuses a pgid under 2, the own pid and the own group. It sends nothing when the leader is not alive (with the
 * start time `start`) and no member of the group lives, or when the pid is now a process with another start time
 * (then the old group has no member: the system does not give a used group ID to a new process). `kill` is a test
 * seam. Result: { sent: [<signal>], refused? }.
 */
export async function endGroup(pgid, start, { termMs = DEFAULT_TERM_MS, kill = defaultKill } = {}) {
  const refused = groupRefusal(pgid);
  if (refused !== null) return { sent: [], refused };
  const now = procStart(pgid);
  if (now !== null && start !== null && start !== undefined && now !== start) return { sent: [] };
  const groupLives = () => exists(-pgid, kill);
  if (!aliveWith(pgid, start ?? null, kill) && !groupLives()) return { sent: [] };
  const sent = [];
  const send = (signal) => {
    try {
      kill(-pgid, signal);
      sent.push(signal);
    } catch {
      // The group ended before the signal.
    }
  };
  send('SIGTERM');
  const deadline = Date.now() + Math.max(0, termMs);
  while (Date.now() < deadline && groupLives()) await sleep(POLL_MS);
  if (groupLives()) send('SIGKILL');
  return { sent };
}

/**
 * Remove the stop marker .guilda/supervisor/stop. It removes only a plain file whose real folder is the real
 * .guilda/supervisor folder of the project. True when it removed the file.
 */
export function removeStopMarker(projectDir) {
  const P = statePaths(projectDir);
  try {
    const rootReal = fs.realpathSync(P.root);
    const dirReal = fs.realpathSync(P.dir);
    if (dirReal !== path.join(rootReal, '.guilda', 'supervisor')) return false;
    const file = path.join(dirReal, 'stop');
    if (!path.isAbsolute(file) || path.dirname(file) !== dirReal) return false;
    const st = fs.lstatSync(file);
    if (st.isSymbolicLink() || !st.isFile()) return false;
    fs.unlinkSync(file);
    return true;
  } catch {
    return false;
  }
}
