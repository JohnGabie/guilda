// A stub of the `claude` program for the supervisor wrapper tests. It never calls a model.
// The test puts a shell file `claude` on PATH that runs this script. The env value STUB_DIR names the folder of the
// stub files. At each start the stub appends one line { n, t, pid, cwd, argv, env, events } to calls.jsonl, then it
// acts by the entry `n` of plan.json (the last entry repeats). The fields of an entry, in the order of the actions:
//   cmds: [[script, ...args]]  run `node <plugin dir>/scripts/<script>.mjs <cwd> <args>`; each result goes to cmds.jsonl
//   transcript: <bytes>        write a transcript file and a stream-json `system` event with its path
//   events: [<object>]         write each object as one stream-json line
//   stderr: <text>             write the text and a newline to stderr
//   sleepChild: true           start `sleep 30` in the own process group; its pid goes to sleep-<n>.pid
//   waitMs: <ms>               wait
//   end: 'exit0' | 'kill' (SIGKILL of itself) | 'term' (wait for SIGTERM) | <exit code>
// A value { "$in": <ms> } becomes the ISO time now + ms, and { "$inSec": <s> } becomes the Unix seconds now + s.
// The text '{session}' becomes the session of the argv. After the actions before `waitMs`, it writes ready-<n>.
// On SIGTERM it writes term-<n> and exits 143.
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';

const LOCK_TRIES = 20;
const LOCK_PAUSE_MS = 100;
const TERM_EXIT = 143;
const MS_PER_SECOND = 1000;
const BYTE = 'x';

const dir = process.env.STUB_DIR;
const argv = process.argv.slice(2);
const after = (flag) => {
  const i = argv.indexOf(flag);
  return i >= 0 ? argv[i + 1] : null;
};
const session = after('--session-id') ?? after('--resume');
const pluginDir = after('--plugin-dir');
const callsFile = path.join(dir, 'calls.jsonl');
const n = fs.existsSync(callsFile) ? fs.readFileSync(callsFile, 'utf8').split('\n').filter(Boolean).length : 0;
const plan = JSON.parse(fs.readFileSync(path.join(dir, 'plan.json'), 'utf8'));
const entry = plan[Math.min(n, plan.length - 1)];

process.on('SIGTERM', () => {
  fs.writeFileSync(path.join(dir, `term-${n}`), String(Date.now()));
  process.exit(TERM_EXIT);
});

function resolve(v) {
  if (Array.isArray(v)) return v.map(resolve);
  if (v !== null && typeof v === 'object') {
    if (Object.hasOwn(v, '$in')) return new Date(Date.now() + v.$in).toISOString();
    if (Object.hasOwn(v, '$inSec')) return Math.floor(Date.now() / MS_PER_SECOND) + v.$inSec;
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, resolve(x)]));
  }
  return typeof v === 'string' ? v.replaceAll('{session}', session ?? '') : v;
}

const events = resolve(entry.events ?? []);
fs.appendFileSync(callsFile, `${JSON.stringify({ n, t: Date.now(), pid: process.pid, cwd: process.cwd(), argv, env: process.env, events })}\n`);

const pause = (ms) => new Promise((r) => setTimeout(r, ms));

for (const [script, ...args] of resolve(entry.cmds ?? [])) {
  let r;
  for (let i = 0; i < LOCK_TRIES; i++) {
    r = spawnSync(process.execPath, [path.join(pluginDir, 'scripts', `${script}.mjs`), process.cwd(), ...args], { encoding: 'utf8' });
    // A queue lock that the wrapper holds for its claim touch is busy for a short time.
    if (!(r.status === 3 && /locked/.test(r.stdout))) break;
    await pause(LOCK_PAUSE_MS);
  }
  fs.appendFileSync(path.join(dir, 'cmds.jsonl'), `${JSON.stringify({ n, cmd: [script, ...args], code: r.status, out: r.stdout })}\n`);
}

if (Number.isInteger(entry.transcript)) {
  const file = path.join(dir, `transcript-${n}.jsonl`);
  fs.writeFileSync(file, BYTE.repeat(entry.transcript));
  process.stdout.write(`${JSON.stringify({ type: 'system', subtype: 'init', session_id: session, transcript_path: file })}\n`);
}
for (const e of events) process.stdout.write(`${JSON.stringify(e)}\n`);
if (typeof entry.stderr === 'string') process.stderr.write(`${resolve(entry.stderr)}\n`);
if (entry.sleepChild) {
  const child = spawn('sleep', ['30'], { stdio: 'ignore' });
  child.unref();
  fs.writeFileSync(path.join(dir, `sleep-${n}.pid`), String(child.pid));
}
fs.writeFileSync(path.join(dir, `ready-${n}`), '');
if (Number.isInteger(entry.waitMs)) await pause(entry.waitMs);

const end = entry.end ?? 'exit0';
if (end === 'kill') process.kill(process.pid, 'SIGKILL');
else if (end === 'term') setInterval(() => {}, MS_PER_SECOND);
else process.exitCode = end === 'exit0' ? 0 : end;
