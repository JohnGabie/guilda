import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { projectState } from '../lib/project.mjs';
import { appendViolation } from '../lib/violations.mjs';
import { resolveProjectDir } from '../lib/hook-io.mjs';
import { scanText, globMatch } from '../lib/scan.mjs';
import { findGitCommits, parseAddedLines, resolveDir, splitCommands, stripPrefix, isVariable } from '../lib/git-command.mjs';
import { findCreatedFiles } from '../lib/shell-writes.mjs';
import { queueFileWrites, queueScriptCall, queueClaimOnly, queueCallHasNow, liveClaim, isQueueFile, dropCopiedBodies } from '../lib/queue-guard.mjs';
import { blankInertQuotes, mayRunWrittenText } from '../lib/inert.mjs';
import { neutralizeToolWord } from '../lib/r38-data.mjs';
import { busPaths, MAIN, COUNCIL_NAME, readLines, readMailbox, appendMessage } from '../lib/bus.mjs';
import { redteamGuard } from '../lib/redteam-guard.mjs';
import { awayGuard, architectSide, walkerOperands } from '../lib/away.mjs';
import { supervisorRole, startsSupervisor, launcherCall } from '../lib/supervisor-guard.mjs';
import { resumeGuard } from '../lib/resume.mjs';
import { councilState, JUDGE, USER } from '../council.mjs';
import { readBindings, validId, queuePaths } from '../lib/queue.mjs';
import { keyFolder, TYPED_ENTRYPOINT } from '../lib/records.mjs';

const PLANS_DIR = ['docs', 'superpowers', 'plans'];
const PLAN_SUFFIX = '.plan.md';
const R4_PROBLEMS = {
  plans: {
    action: 'new file refused in docs/superpowers/plans',
    reason: 'R4: plans are a "## Plan: Part N" section of the feature MD, or <feature>.plan.md next to it',
  },
  orphan: {
    action: 'orphan plan file refused',
    reason: 'R4: <name>.plan.md needs <name>.md in the same folder',
  },
};

// R32 (X2): the refusals and their records. A record never holds the command text.
const R32 = {
  input: { action: 'hook input refused: cannot read', reason: 'R32: cannot read the hook input' },
  file: {
    action: 'queue file write refused',
    reason: 'R32: change the queue only through the queue script (node scripts/queue.mjs), never by hand',
  },
  agent: {
    action: 'queue script call refused: not the writer role',
    reason: 'R32: only the writer role calls the queue script; that is the Architect in the main session, never an agent',
  },
  error: { action: 'hook error: cannot check the call', reason: 'R32: cannot check the call' },
  now: { action: 'queue script call refused: --now', reason: 'R32: --now is for tests only' },
  claimed: {
    action: 'queue script call refused: another session holds the claim',
    reason: 'R32: the supervisor session holds the queue; send a request to supervisor',
  },
  noSession: { action: 'queue script call refused: no --session', reason: 'R32: no --session' },
  session: {
    action: 'queue script call refused: --session is not this session',
    reason: 'R32: the --session value is not the session of this call; use the ID of the line "guilda session: <id>"',
  },
};

const hasAgentId = (input) => input.agent_id !== undefined && input.agent_id !== null;

/** The R32 problem of a queue script call, or null. The writer role: the Architect in the main session, with no agent_id (X2, 0.3.0 row). */
function queueCallProblem(projectDir, input, call, command) {
  if (hasAgentId(input)) return 'agent';
  if (call.sessions.some((s) => s === null)) return 'noSession';
  const own = typeof input.session_id === 'string' && input.session_id !== '' ? input.session_id : null;
  if (!call.sessions.every((s) => own !== null && s === own)) return 'session';
  // The claim row (0.5.0): while another session holds a live claim, only the claim session writes. A read error refuses.
  if (queueCallHasNow(command)) return 'now';
  const held = liveClaim(projectDir);
  if (held.error) return 'error';
  if (queueClaimOnly(command)) return null;
  return held.claim && held.claim.session !== own ? 'claimed' : null;
}

// R34 (4g): the bus law. A record never holds the command text, a path, a record text or a key byte.
const R34 = {
  write: {
    action: 'bus file write refused',
    reason: 'R34: write .guilda/bus/ only through the bus script (node scripts/bus.mjs)',
  },
  key: { action: 'key folder access refused', reason: 'R34: the key folder of guilda is not readable by tools' },
  forge: {
    action: 'user record forge refused',
    reason: 'R34: a tool cannot run the user record code of guilda or set CLAUDE_CODE_ENTRYPOINT; only Claude Code runs that hook',
  },
  noRead: { action: 'bus send refused: cannot read the bindings', reason: 'R34: cannot read the bindings' },
  noBinding: {
    action: 'bus send refused: no address is bound to the agent',
    reason: 'R34: no address is bound to this agent yet. Report to your controller in your reply.',
  },
  printMode: { action: 'bus send refused: a print-mode session', reason: 'R34: this print-mode session has no address' },
  from: { action: 'bus send refused: the sender is not the caller' },
  councilFrom: { action: 'council say refused: the sender is not the caller', reason: 'R34: --from is not the address of this caller' },
};
const BUS_SCRIPT = 'bus.mjs';
const COUNCIL_SCRIPT = 'council.mjs';
const ARCHITECT = 'architect';
const NOTICE_WINDOW_MS = 10 * 60 * 1000;
const FLOOR_TYPES = ['claim', 'call'];

// 0.5.0 refusals. A record never holds the command text.
const R37_ACTION = 'red team call refused';
const R41_ACTION = 'resume run refused';
const R4_LEAD = {
  action: 'shell write refused for the Security Lead',
  reason: 'R4: the Security Lead points and never edits; a redirection, tee, cp, mv or touch is refused',
};
const COUNCIL_R34 = {
  from: { action: 'council say refused: the sender is not the caller', reason: 'R34: --from is not the address of this caller' },
  floor: { action: 'council say refused: the caller does not hold the floor', reason: 'CNL1: speak only with the floor' },
  read: { action: 'council say refused: cannot read the council channel', reason: 'CNL1: cannot read the council channel' },
};
const SUPERVISOR = 'supervisor';
// R36 (0.5.1 F5). A record never holds the command text.
const R36 = {
  start: 'supervisor start refused',
  launcher: 'launcher call refused',
  error: 'hook error: cannot check the supervisor start',
  reason: 'R36: only the launcher starts the supervisor, and only the Architect side runs it',
};
// The one launcher subcommand that an agent and the supervisor run can call: it only reads.
const LAUNCHER_READ = 'status';
const NODE_WORD = /^node(?:js)?(?:\.exe)?$/;
const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash']);
const MAX_DEPTH = 8;
// The text that names the key folder in any form: `~/.local/state/guilda/keys`, `$XDG_STATE_HOME/guilda/keys`, ...
// It is matched after the quotes and the backslashes of the text are taken out.
const KEY_FOLDER_NAME = 'guilda/keys';
// The text that names the guilda state folder (the parent of the key folder). With the word `keys` it is refused.
const STATE_FOLDER_NAMES = ['.local/state/guilda', 'XDG_STATE_HOME/guilda', 'XDG_STATE_HOME}/guilda'];
const KEYS_WORD = /(?:^|[^A-Za-z0-9_-])keys(?:$|[^A-Za-z0-9_-])/;
const PATH_FIELDS = ['file_path', 'path', 'notebook_path'];
// The fields of a tool input that can name a path: the path fields, the Glob pattern and the Grep file filter. A file
// text (Write content, Edit strings) is not a path, so a text about the key folder can be written.
const NAME_FIELDS = { Glob: ['pattern'], Grep: ['glob'] };
// The tools that search below a folder: a Grep or a Glob in a parent of the key folder can reach it.
const SEARCH_TOOLS = new Set(['Grep', 'Glob']);
// The shell programs that always walk a folder tree, and those that walk it only with a flag.
const WALKERS = new Set(['find', 'rg', 'tar', 'tree', 'du', 'fd', 'zip', 'rsync']);
const WALK_FLAGS = {
  grep: /^(?:-[A-Za-z]*[rR][A-Za-z]*|--recursive|--dereference-recursive|--directories=recurse)$/,
  egrep: /^(?:-[A-Za-z]*[rR][A-Za-z]*|--recursive)$/,
  fgrep: /^(?:-[A-Za-z]*[rR][A-Za-z]*|--recursive)$/,
  ls: /^(?:-[^-]*R|--rec)/,
  cp: /^(?:-[A-Za-z]*[rRa][A-Za-z]*|--recursive|--archive)$/,
  chmod: /^(?:-[A-Za-z]*R[A-Za-z]*|--recursive)$/,
};
const GLOB_CHAR = /[*?[{]/;
// The files that write a user record. A shell command that runs one can forge a record (Security, block the obvious).
// A command that only names one (git add, git diff, cat) passes, so guilda can be built with guilda.
const RECORD_CODE = /(?:^|[^A-Za-z0-9_-])(?:records|user-prompt-submit)\.mjs(?![A-Za-z0-9_.-])/;
const RECORD_FILE_WORD = /(?:^|\/)(?:records|user-prompt-submit)\.mjs$/;
// The run forms: an interpreter word, a module load, or the file as the first word of the command.
const INTERPRETER = /(?:^|[\s(`=])(?:[^\s()`]*\/)?(?:node|nodejs|bun|deno|npx|tsx|sh|bash)(?=[\s)`]|$)/;
const MODULE_LOAD = /(?:^|[^A-Za-z0-9_])import(?![A-Za-z0-9_])|require\s*\(|--import|--require/;
const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/;
// A shell command that sets the print-mode mark: an assignment, `env NAME=`, `export NAME` and the like.
const SETS_ENTRYPOINT = [/CLAUDE_CODE_ENTRYPOINT\s*\+?=/, /\b(?:export|declare|typeset|readonly|local|setenv)\b[^;&|\n]*CLAUDE_CODE_ENTRYPOINT/];

/** True when one part of a command runs the user record code: it names the file and has a run form. */
function runsRecordCode(part) {
  if (!RECORD_CODE.test(part)) return false;
  if (INTERPRETER.test(part) || MODULE_LOAD.test(part)) return true;
  const first = part.trim().split(/\s+/).find((w) => !ASSIGNMENT.test(w));
  return first !== undefined && RECORD_FILE_WORD.test(first);
}

/**
 * True when a shell command runs the user record code or sets CLAUDE_CODE_ENTRYPOINT, in any quoting. The text is
 * read with its quotes and backslashes taken out, one part between `;`, `&`, `|` and line ends at a time.
 */
function forgesRecord(command) {
  const t = command.replace(/['"\\]/g, '');
  return SETS_ENTRYPOINT.some((re) => re.test(t)) || t.split(/[;&|\n]+/).some(runsRecordCode);
}
// The flags of `bus.mjs send` that take a value, as in scripts/bus.mjs; each other word is one argument.
const SEND_VALUE_FLAGS = new Set(['--from', '--to', '--type', '--text', '--task', '--reply-to', '--record']);

/** The real path of a path whose end may not exist: the real path of its nearest existing folder plus the rest. */
function realish(abs) {
  let dir = abs;
  const tail = [];
  for (;;) {
    try {
      return path.join(fs.realpathSync(dir), ...tail.reverse());
    } catch {
      const up = path.dirname(dir);
      if (up === dir) return abs;
      tail.push(path.basename(dir));
      dir = up;
    }
  }
}

/** True when `abs` is `dir` or a path inside it. */
function inside(abs, dir) {
  const rel = path.relative(dir, abs);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

/** True when the path, in its literal or real form, is inside one of the folders (each also in its real form). */
function insideAny(abs, dirs) {
  const forms = [path.resolve(abs), realish(path.resolve(abs))];
  const targets = dirs.flatMap((d) => [d, realish(d)]);
  return forms.some((f) => targets.some((d) => inside(f, d)));
}

/** The key folders to keep from tools: the one of this environment and the default one of the home folder. */
function keyFolders() {
  const folders = new Set([keyFolder(process.env), keyFolder({ HOME: process.env.HOME })]);
  return [...folders];
}

/** The literal and the real forms of a path. */
const formsOf = (abs) => [...new Set([path.resolve(abs), realish(path.resolve(abs))])];

/** True when the path is a key folder or inside one. */
const inKeyFolder = (abs, folders) => formsOf(abs).some((f) => folders.some((d) => formsOf(d).some((k) => inside(f, k))));
/** True when the path is a key folder, inside one, or a parent of one. */
const reachesKeyFolder = (abs, folders) =>
  inKeyFolder(abs, folders) || formsOf(abs).some((f) => folders.some((d) => formsOf(d).some((k) => inside(k, f))));

/** The text with its quotes and backslashes taken out, and each `/` doubled sign made one. */
// A $ right before a quote ($'...' and $"...") is part of the quote, so it goes with the quote.
const plain = (text) => text.replace(/\$(?=['"])/g, '').replace(/['"\\]/g, '').replace(/\/{2,}/g, '/');

/** True when a text names the key folder: its name, its path, or the guilda state folder with the word `keys`. */
function textNamesKeyFolder(text, folders) {
  const t = plain(text);
  if (t.includes(KEY_FOLDER_NAME)) return true;
  if (folders.some((d) => formsOf(d).some((k) => t.includes(k)))) return true;
  const states = [...STATE_FOLDER_NAMES, ...folders.flatMap((d) => formsOf(path.dirname(d)))];
  return states.some((n) => t.includes(n)) && KEYS_WORD.test(t);
}

/** A shell word with $HOME and $XDG_STATE_HOME put in, as the shell does. Each other variable stays. */
function expandWord(word) {
  const home = process.env.HOME || '';
  const xdg = process.env.XDG_STATE_HOME || path.join(home, '.local', 'state');
  return word
    .replace(/\$\{HOME\}|\$HOME(?![A-Za-z0-9_])/g, home)
    .replace(/\$\{XDG_STATE_HOME\}|\$XDG_STATE_HOME(?![A-Za-z0-9_])/g, xdg);
}

// FM10: the options of grep that take the next word as a value, and the letters of a short cluster that do.
const GREP_VALUES = new Set(['-e', '--regexp', '-f', '--file', '--include', '--exclude', '--exclude-dir', '--exclude-from', '-m',
  '--max-count', '-A', '--after-context', '-B', '--before-context', '-C', '--context', '--label', '-d', '--directories', '-D',
  '--devices', '--binary-files']);
const GREP_VALUE_LETTERS = 'efmABCdD';
const GREP_NAMES = new Set(['grep', 'egrep', 'fgrep']);

/** The files and folders that a grep reads: its words with the pattern and the values of its options left out. */
function grepOperands(args) {
  const out = [];
  let pattern = true;
  let only = false;
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    if (!only && a === '--') only = true;
    else if (!only && a.startsWith('--')) {
      if (/^--(?:regexp|file)(?:=|$)/.test(a)) pattern = false;
      if (GREP_VALUES.has(a)) i += 1;
    } else if (!only && a.length > 1 && a.startsWith('-')) {
      for (let j = 1; j < a.length; j += 1) {
        if (!GREP_VALUE_LETTERS.includes(a[j])) continue;
        if ('ef'.includes(a[j])) pattern = false;
        if (j === a.length - 1) i += 1;
        break;
      }
    } else if (pattern) pattern = false;
    else out.push(a);
  }
  return out;
}

// FM10: find actions that run a program or write a file, and the words that make a find expression hard to read.
const FIND_RUNS_OR_WRITES = /^-(?:exec|execdir|ok|okdir|delete|fprint|fprint0|fprintf|fls)$/;
const FIND_HARD_WORDS = /^(?:!|-not|,|\(|\)|\\\(|\\\))$/;
const KEY_FILE_NAME = /^[0-9a-f]{16}\.key$/;
const KEY_NAMES = ['keys'];
const KEY_FILE_SUFFIX = '.key';

/** True when a find name pattern (lower case) can match the name of the key folder or of a key file. Fails closed. */
function patternMayNameKey(pattern) {
  if (/[\\$`]/.test(pattern)) return true;
  const p = pattern.toLowerCase();
  if (!GLOB_CHAR.test(p) && !/[\]}]/.test(p)) return KEY_NAMES.includes(p) || KEY_FILE_NAME.test(p);
  const first = p.search(/[*?[{\]}]/);
  const last = Math.max(...[...'*?[]{}'].map((c) => p.lastIndexOf(c)));
  const head = p.slice(0, first);
  const tail = p.slice(last + 1);
  const headOk = KEY_NAMES.some((n) => n.startsWith(head))
    || (head.length <= 16 && /^[0-9a-f]*$/.test(head))
    || (head.length > 16 && /^[0-9a-f]{16}$/.test(head.slice(0, 16)) && KEY_FILE_SUFFIX.startsWith(head.slice(16)));
  const tailOk = KEY_NAMES.some((n) => n.endsWith(tail))
    || KEY_FILE_SUFFIX.endsWith(tail)
    || (tail.endsWith(KEY_FILE_SUFFIX) && /^[0-9a-f]{1,16}$/.test(tail.slice(0, -KEY_FILE_SUFFIX.length)));
  return headOk && tailOk;
}

/** The expression of a find call: the words after its options and its start points. */
function findExpression(args) {
  let i = 0;
  while (i < args.length && (/^-[HLP]$/.test(args[i]) || /^-O\d$/.test(args[i]))) i += 1;
  if (args[i] === '-D') i += 2;
  while (i < args.length && !/^[-(!)]/.test(args[i])) i += 1;
  return args.slice(i);
}

/**
 * True when a find call can print only names that are no key folder or key file name, and runs and writes nothing:
 * no run or write action, no `!`, `-not`, `(` or `,`, and one `-name` or `-iname` that cannot match a key name. One
 * `-o` is read only in the form `TESTS -prune -o TESTS -print`, where the left side prints nothing. Fails closed.
 */
function findNamesOnly(args) {
  const expr = findExpression(args);
  if (expr.some((w) => FIND_RUNS_OR_WRITES.test(w) || FIND_HARD_WORDS.test(w))) return false;
  const ors = expr.map((w, i) => (w === '-o' || w === '-or' ? i : -1)).filter((i) => i >= 0);
  if (ors.length > 1) return false;
  let tail = expr;
  if (ors.length === 1) {
    const left = expr.slice(0, ors[0]);
    tail = expr.slice(ors[0] + 1);
    if (left[left.length - 1] !== '-prune' || left.some((w) => /^-(?:print0?|ls|printf)$/.test(w))) return false;
    if (!tail.some((w) => w === '-print' || w === '-print0')) return false;
  }
  return tail.some((w, i) => (w === '-name' || w === '-iname') && typeof tail[i + 1] === 'string' && !patternMayNameKey(tail[i + 1]));
}

/**
 * The text with the body of each quoted heredoc to cat or tee taken out (FM10). Such a body is data: cat and tee copy
 * it and run nothing. A body stays when its delimiter is not quoted, when the receiver is another program, when the
 * line has a pipe, a parenthesis or a substitution, or when this reader cannot follow the text (fail closed).
 */
function dropCopyBodies(command) {
  // A command that can run a written file or text holds no data (round 2): every body stays.
  if (mayRunWrittenText(command)) return command;
  const mark = /^<<(-?)[ \t]*(?:'([^'\n]+)'|"([^"\n$`\\]+)"|\\([A-Za-z0-9_]+)|([A-Za-z0-9_]+))(?=[\s;&|()<>]|$)/;
  let out = '';
  let quote = null;
  let first = null;
  let word = '';
  let words = 0;
  let pending = [];
  let unsafe = false;
  const endWord = () => {
    if (word !== '') {
      if (words === 0) first = word;
      words += 1;
      word = '';
    }
  };
  const endCommand = () => {
    endWord();
    first = null;
    words = 0;
  };
  for (let i = 0; i < command.length; i += 1) {
    const ch = command[i];
    if (quote !== null) {
      out += ch;
      word += ch;
      if (ch === quote) quote = null;
      else if (quote === '"' && ch === '\\' && i + 1 < command.length) out += command[++i];
      else if (quote === '"' && (ch === '`' || (ch === '$' && command[i + 1] === '('))) unsafe = true;
    } else if (ch === '\\' && i + 1 < command.length) {
      out += ch + command[i + 1];
      word += ch;
      i += 1;
    } else if (ch === "'" || ch === '"') {
      out += ch;
      word += ch;
      quote = ch;
    } else if (ch === '<' && command[i + 1] === '<' && command[i + 2] !== '<') {
      endWord();
      const m = mark.exec(command.slice(i, i + 300));
      if (!m) return command;
      pending.push({ strip: m[1] === '-', delimiter: m[2] ?? m[3] ?? m[4] ?? m[5], drop: m[5] === undefined && (first === 'cat' || first === 'tee') });
      out += m[0];
      i += m[0].length - 1;
    } else if (ch === '<' && command[i + 1] === '<') {
      out += '<<<';
      i += 2;
    } else if (ch === '\n') {
      endCommand();
      out += ch;
      let at = i + 1;
      for (const doc of pending) {
        let end = -1;
        let pos = at;
        while (pos <= command.length && end < 0) {
          let eol = command.indexOf('\n', pos);
          if (eol < 0) eol = command.length;
          const line = command.slice(pos, eol);
          if ((doc.strip ? line.replace(/^\t+/, '') : line) === doc.delimiter) end = Math.min(eol + 1, command.length);
          else if (eol >= command.length) break;
          else pos = eol + 1;
        }
        if (end < 0) return command;
        if (!(doc.drop && !unsafe)) out += command.slice(at, end);
        at = end;
      }
      pending = [];
      unsafe = false;
      i = at - 1;
    } else if ('|()`'.includes(ch) || (ch === '$' && command[i + 1] === '(')) {
      unsafe = true;
      out += ch;
      if (ch !== '$') endCommand();
    } else if (ch === ';' || (ch === '&' && command[i - 1] !== '>' && command[i + 1] !== '>')) {
      endCommand();
      out += ch;
    } else {
      out += ch;
      if (/\s/.test(ch)) endWord();
      else word += ch;
    }
  }
  return out;
}

/**
 * True when a shell command can reach a key folder: a word that resolves into one, or a program that walks a folder
 * tree (find, rg, grep -r, ls -R, tar, cp -r, ...) on a key folder or a parent of one. A literal `cd` moves the folder
 * of the next commands. A path from another variable passes (the R34 limit).
 */
function commandReachesKeyFolder(command, startCwd, folders, depth = 0) {
  if (depth > MAX_DEPTH) return false;
  let cwd = startCwd;
  for (const words of splitCommands(command)) {
    const { rest } = stripPrefix(words);
    const inner = innerText(rest);
    if (inner !== null && commandReachesKeyFolder(inner, cwd, folders, depth + 1)) return true;
    const resolve = (w) => {
      const e = expandWord(w);
      return isVariable(e) ? null : resolveDir(cwd, e);
    };
    for (const w of rest) {
      const abs = resolve(w.replace(/^[^=]*=/, (m) => (m.startsWith('-') ? '' : m)));
      if (abs !== null && inKeyFolder(abs, folders)) return true;
      const whole = resolve(w);
      if (whole !== null && inKeyFolder(whole, folders)) return true;
    }
    const names = rest.map((w) => path.basename(w));
    for (let i = 0; i < names.length; i += 1) {
      const flag = WALK_FLAGS[names[i]];
      const args = rest.slice(i + 1);
      if (!WALKERS.has(names[i]) && !(flag && args.some((a) => flag.test(a)))) continue;
      // FM10: a walker reads only its folder operands. The pattern and the option values of a search are no folders.
      let operands;
      if (names[i] === 'find' || names[i] === 'rg' || names[i] === 'fd') operands = walkerOperands(names[i], args);
      else if (GREP_NAMES.has(names[i])) operands = grepOperands(args);
      else operands = args.filter((a) => !a.startsWith('-'));
      // With no folder operand, a find reads its cwd. The other programs keep the old reading (R34 limit): each word
      // that is no option, else the cwd.
      const loose = args.filter((a) => !a.startsWith('-'));
      const targets = operands.length > 0 ? operands : names[i] === 'find' || loose.length === 0 ? ['.'] : loose;
      if (targets.some((a) => {
        const abs = resolve(a.replace(GLOB_CHAR, '\u0000').split('\u0000')[0] || '.');
        if (abs === null || !reachesKeyFolder(abs, folders)) return false;
        // A find on a parent folder that prints only names that no key file has reaches nothing.
        return !(names[i] === 'find' && !inKeyFolder(abs, folders) && findNamesOnly(args));
      })) return true;
    }
    if ((names[0] === 'cd' || names[0] === 'pushd') && rest.length > 1) {
      const target = rest.slice(1).find((w) => !w.startsWith('-'));
      const abs = target === undefined ? null : resolve(target);
      if (abs !== null) cwd = abs;
    }
  }
  return false;
}

/** The folder part of a glob pattern before its first glob sign, and the rest. */
function globBase(pattern) {
  const at = pattern.search(GLOB_CHAR);
  if (at < 0) return { base: pattern, rest: '' };
  const cut = pattern.lastIndexOf('/', at);
  return { base: cut < 0 ? '' : pattern.slice(0, cut + 1), rest: cut < 0 ? pattern : pattern.slice(cut + 1) };
}

/**
 * True when a tool call can read a key folder (L4-2 C4). Each tool: a path field or a name field names it (in any
 * quoting), or a path field resolves into it. A Grep or a Glob: its search folder (the path field, else the cwd, plus
 * the folder part of the Glob pattern) is a key folder, inside one or a parent of one. A shell command: the text
 * names it, or the command can reach it (commandReachesKeyFolder).
 */
function namesKeyFolder(toolName, toolInput, cwd) {
  const folders = keyFolders();
  if (toolName === 'Bash') {
    const command = typeof toolInput.command === 'string' ? toolInput.command : '';
    return command !== '' && (textNamesKeyFolder(dropCopyBodies(command), folders) || commandReachesKeyFolder(command, cwd, folders));
  }
  const fields = [...PATH_FIELDS, ...(NAME_FIELDS[toolName] ?? [])];
  const texts = fields.map((k) => toolInput[k]).filter((t) => typeof t === 'string' && t !== '');
  if (texts.some((t) => textNamesKeyFolder(t, folders))) return true;
  const own = (k) => (typeof toolInput[k] === 'string' && toolInput[k] !== '' ? resolveDir(cwd, toolInput[k]) : null);
  if (PATH_FIELDS.some((k) => own(k) !== null && inKeyFolder(own(k), folders))) return true;
  if (!SEARCH_TOOLS.has(toolName)) return false;
  let base = own('path') ?? cwd;
  if (toolName === 'Glob' && typeof toolInput.pattern === 'string') {
    const g = globBase(toolInput.pattern);
    base = resolveDir(base, g.base || '.');
  }
  return reachesKeyFolder(base, folders);
}

/** True when a shell command writes into `.guilda/bus/` in a form of R4: a redirection, tee, touch, cp or mv. */
function commandWritesBus(projectDir, command, startCwd) {
  const { bus } = busPaths(projectDir);
  return findCreatedFiles(command, startCwd).some((entry) =>
    [projectDir, entry.cwd].some((base) => insideAny(resolveDir(base, entry.path), [bus])),
  );
}

/** The text that an `eval` or a `sh -c` simple command runs, or null. */
function innerText(rest) {
  const names = rest.map((w) => path.basename(w));
  if (names[0] === 'eval') return rest.slice(1).join(' ');
  // env -S TEXT and script -c TEXT run TEXT as a command line (R38).
  const envAt = names.indexOf('env');
  if (envAt >= 0) {
    for (let i = envAt + 1; i < rest.length; i += 1) {
      if (rest[i] === '-S' || rest[i] === '--split-string') return rest[i + 1] ?? null;
      if (rest[i].startsWith('--split-string=')) return rest[i].slice('--split-string='.length);
      if (/^-S./.test(rest[i])) return rest[i].slice(2);
    }
  }
  const scriptAt = names.indexOf('script');
  if (scriptAt >= 0) {
    const i = rest.findIndex((w, k) => k > scriptAt && (/^-[a-z]*c$/.test(w) || w === '--command'));
    if (i >= 0 && rest[i + 1] !== undefined) return rest[i + 1];
  }
  const shellAt = names.findIndex((n) => SHELLS.has(n));
  if (shellAt < 0) return null;
  const flag = rest.findIndex((w, i) => i > shellAt && /^-[a-z]*c[a-z]*$/.test(w));
  if (flag < 0) return null;
  const at = rest[flag + 1] === '--' ? flag + 2 : flag + 1;
  return rest[at] !== undefined ? rest[at] : null;
}

// R38: a command is refused when it can run `cswap` for an account command. Three rules, on the text:
// 1. A word that is `cswap` or a path that ends in /cswap is refused, anywhere in the text.
// 2. A glob word (also with a brace range, a bracket class or an extglob) that can match cswap is refused at each
//    command position (also the word after find -exec and the word that npx or npm exec runs). In the arguments of
//    another command it is refused only when it is specific to cswap (`c*`, `cs?ap`), not a catch-all (`tests/*`),
//    and never in the arguments of a known command (ls, cat, grep, git, find with no -exec, ...) (FM7). An extglob
//    word is refused at any position, because the parser splits it.
// 3. When a command position is built at run time (a $ or a backtick in it), any glob word that can match cswap, or
//    any word with the letters cswap, refuses the command. The same holds when the text has a shell runner (bash,
//    sh, eval, source, trap, function, coproc, a heredoc), also inside quoted strings and heredoc bodies. With no
//    shell runner word (a heredoc to git or a $(...) only), a catch-all glob does not count (FM7). These build
//    their command position from their input (X1): an xargs with a replace option (-I, -i, -J, --replace), a wrapper
//    after xargs with no command word after it (xargs env), and parallel. The glob arguments of npm exec, npm x and
//    npm explore are checked as command words.
// Rules 2 and 3 do not read the body of a quoted heredoc to cat or tee when the rest of the text has only simple
// commands with a safe first word and plain words (F2, dropCopiedBodies). Rule 1 reads each body.
// The one exception: the exact command `cswap budget` or `cswap budget --json` (with an optional path to cswap,
// and no $ or backtick), alone or as the first part of a pipe. A false refusal is accepted. Accepted limit (as
// R32): a binary copied under another name, and an interpreter that builds the name at run time (node -e,
// python3 -c, a script file made with Write or with a quoted heredoc to cat or tee), are not seen. Also not seen: an
// option of a listed command that runs a program (tar --checkpoint-action, git -c core.pager, zip -TT, sort
// --compress-program).
// FM10: before these rules run, lib/r38-data.mjs makes the tool word neutral in each place that only holds it as data (a
// grep, rg, find, ls, which or read-only git command, an echo or printf text, the body of a quoted heredoc to cat, tee or
// git commit, a python, node, perl or ruby body or -c/-e text with no account command). A text with the shape of an
// account command (the tool, then switch, list, login, logout, add, remove, use or run) keeps the word.
const BUDGET_COMMAND = /^(?:[A-Za-z0-9_.~+\/-]*\/)?cswap[ \t]+budget(?:[ \t]+--json)?$/;
const WORD_SPLIT = /[\s;&|()<>=:,`$]+/;
// The same split that keeps a comma and parentheses, so {cswap,x} and @(c)swap stay one glob word.
const GLOB_WORD_SPLIT = /[\s;&|<>=:`$]+/;
const GLOB_SIGN = /[*?[{(]/;
const EXTGLOB = /[@+*?!]\(/;
const DYNAMIC = /[$`]/;
// Wrapper programs that run the next command word. For each one: the flags that take a separate value (value), the
// flags that take none (plain), and the long flags that are known (long: with a value after "=" or a separate one).
// A flag that the table does not know makes the whole simple command uncertain (see commandPosition).
const WRAPPERS = {
  env: { value: ['-u', '-C', '-S'], plain: ['-i', '-0', '-v'], long: ['--ignore-environment', '--null'] },
  xargs: { value: ['-I', '-n', '-P', '-L', '-s', '-E', '-d', '-a'], plain: ['-0', '-r', '-t', '-p', '-x'], long: ['--null', '--no-run-if-empty'] },
  exec: { value: [], plain: ['-c', '-l'], long: [] },
  nohup: { value: [], plain: [], long: [] },
  time: { value: [], plain: ['-p'], long: [] },
  command: { value: [], plain: ['-p', '-v', '-V'], long: [] },
  builtin: { value: [], plain: [], long: [] },
  timeout: { value: ['-s', '-k'], plain: ['-v'], long: ['--foreground', '--preserve-status', '--verbose'] },
  nice: { value: ['-n'], plain: [], long: [] },
  sudo: { value: ['-u', '-g', '-h', '-p', '-C', '-D', '-R', '-T', '-U'], plain: ['-E', '-H', '-i', '-n', '-S', '-s', '-b', '-k', '-K', '-P', '-A'], long: ['--preserve-env', '--login', '--non-interactive'] },
  doas: { value: ['-u', '-C'], plain: ['-n', '-s'], long: [] },
  setsid: { value: [], plain: ['-c', '-f', '-w'], long: [] },
  stdbuf: { value: ['-i', '-o', '-e'], plain: [], long: [] },
};
const FIND_EXEC = new Set(['-exec', '-execdir', '-ok', '-okdir']);
const baseName = (w) => path.basename(w.replace(/\\/g, '/'));

/**
 * The index of the `]` that closes the bracket class that starts at `i` (a `[`), or -1 when the class is not closed.
 * A character class `[:name:]`, a collating symbol `[.x.]` and an equivalence class `[=x=]` are inside it (A3).
 */
function classEnd(glob, i) {
  let j = i + 1;
  if ('!^'.includes(glob[j] ?? '')) j += 1;
  if (glob[j] === ']') j += 1;
  while (j < glob.length && glob[j] !== ']') {
    const kind = glob[j + 1];
    if (glob[j] === '[' && (kind === ':' || kind === '.' || kind === '=')) {
      const close = glob.indexOf(`${kind}]`, j + 2);
      j = close < 0 ? glob.length : close + 2;
    } else j += 1;
  }
  return j >= glob.length ? -1 : j;
}

/** The regex of one bracket class body: the class itself, or `.` (any one character) when it is hard or not valid. */
function classRegex(body) {
  // A body with `[` ([:name:], [.x.], [=x=]) is hard: any one character (A3).
  if (/^[\]!^]/.test(body) || body.includes('[')) return '.';
  const out = `[${body.replace(/\\/g, '\\\\')}]`;
  try {
    new RegExp(out);
    return out;
  } catch {
    return '.'; // a class body that is not a valid regex (as z-a) still matches one character only
  }
}

/** The regex of a shell glob, anchored. Each hard form (a brace group, a class, an extglob, an unclosed sign) is wide. */
function globRegex(glob) {
  let out = '';
  for (let i = 0; i < glob.length; i += 1) {
    const ch = glob[i];
    if ('@+*?!'.includes(ch) && glob[i + 1] === '(') {
      // An extglob group: a wide match up to its closing parenthesis (or the end).
      const end = glob.indexOf(')', i + 2);
      out += '.*';
      i = end < 0 ? glob.length : end;
    } else if (ch === '*') out += '.*';
    else if (ch === '?') out += '.';
    else if (ch === '[') {
      const j = classEnd(glob, i);
      if (j < 0) {
        out += '.*'; // an unclosed sign
        i = glob.length;
      } else {
        out += classRegex(glob.slice(i + 1, j));
        i = j;
      }
    } else if (ch === '{') {
      // Any brace group (a list or a range) is a wide match. An unclosed one is too.
      const end = glob.indexOf('}', i + 1);
      out += '.*';
      i = end < 0 ? glob.length : end;
    } else out += ch.replace(/[.+^$()|\\\]{}]/g, '\\$&');
  }
  return new RegExp(`^${out}$`);
}


/** True when a word is cswap, a path that ends in /cswap, or a glob that can match one of them. */
function namesCswap(word) {
  if (word === 'cswap' || word.endsWith('/cswap')) return true;
  return globMatchesCswap(word);
}

function globMatchesCswap(raw) {
  const word = raw.replace(/\{\}/g, ''); // {} is the literal placeholder of find, xargs and parallel
  if (!GLOB_SIGN.test(word) || SYNTAX_WORDS.has(word)) return false;
  const last = word.slice(word.lastIndexOf('/') + 1);
  try {
    const value = word.includes('=') ? word.slice(word.indexOf('=') + 1) : null; // --option=glob
    return globRegex(word).test('cswap') || globRegex(last).test('cswap') || (value !== null && globMatchesCswap(value.replace(/^!/, '')));
  } catch {
    return true; // a glob that cannot be read fails closed
  }
}

// The xargs options that put each input line into the command (X1, lab HOOK-1): -I, -i, -J (also in a short option
// group) and --replace. The command word then comes from the input.
const XARGS_REPLACE = /^(?:-[^-]*[IiJ]|--replace(?:=|$))/;

/**
 * The command word after the wrapper words and their options: { at, uncertain, replace }. A wrapper option that the
 * table does not know (or whose value the table does not know) makes the command uncertain: the caller then checks
 * all its words. `replace` is true when xargs puts its input into the command: the command position is dynamic.
 */
function commandPosition(words) {
  let i = 0;
  let uncertain = false;
  let replace = false;
  let xargsAt = -1;
  let wrapperAfterXargs = false;
  while (i < words.length) {
    const name = baseName(words[i]);
    if (!Object.hasOwn(WRAPPERS, name)) break;
    if (xargsAt >= 0) wrapperAfterXargs = true;
    if (name === 'xargs' && xargsAt < 0) xargsAt = i;
    const table = WRAPPERS[name];
    i += 1;
    while (i < words.length) {
      const w = words[i];
      if (name === 'xargs' && XARGS_REPLACE.test(w)) replace = true;
      if (name === 'env' && /^[A-Za-z_]\w*=/.test(w)) i += 1;
      else if (w === '--') {
        i += 1;
        break;
      } else if (w.startsWith('--')) {
        if (!table.long.includes(w.split('=')[0])) uncertain = true;
        i += 1;
      } else if (w.startsWith('-') && w.length > 1) {
        if (table.value.includes(w)) i += 2;
        else {
          const known = table.plain.includes(w) || table.value.includes(w.slice(0, 2)) || (name === 'nice' && /^-\d+$/.test(w));
          if (!known) uncertain = true;
          i += 1;
        }
      } else break;
    }
    if (name === 'timeout' && i < words.length) i += 1; // the duration
  }
  // A wrapper after xargs with no command word after it (xargs env, xargs nohup, xargs xargs): the wrapper runs the
  // first input word as its command, so the command position comes from the input (X1).
  if (wrapperAfterXargs && i >= words.length) replace = true;
  return { at: i, uncertain, replace };
}

// The commands whose glob arguments pass when they are plain words. It is not a list of safe commands: a quoted or
// escaped glob is refused for each command, and some options below make a command unsafe.
const GLOB_ARG_COMMANDS = new Set([
  'ls', 'cat', 'head', 'tail', 'wc', 'grep', 'rg', 'find', 'du', 'stat', 'file', 'git', 'diff', 'cp', 'mv', 'rm', 'mkdir',
  'touch', 'chmod', 'tar', 'zip', 'unzip', 'echo', 'printf', 'sort', 'jq', 'sed', 'awk', 'node', 'npm', 'pytest', 'make',
]);
const FIND_RUNS = new Set([...FIND_EXEC, '-delete']);
// The npm commands that run a program by name (npm 11: exec, its alias x, and explore -- CMD): their glob arguments
// can be the command word, so they are checked (X1).
const NPM_RUNS = new Set(['exec', 'x', 'explore']);
// The programs that build each command from their input or from a {} template (X1).
const INPUT_RUNNERS = new Set(['parallel']);
const TAR_RUNS = /^(?:-I|--use-compress-program|--to-command)/;
// Shell runners: a command that runs text as shell code, or makes a command word from text.
const SHELL_RUNNERS = new Set(['bash', 'sh', 'zsh', 'dash', 'ksh', 'eval', 'source', '.', 'trap', 'function', 'coproc']);
const HEREDOC = /<<-?[ \t]*['"\\]?\w/;
// Words that look like a glob but are shell syntax.
const SYNTAX_WORDS = new Set(['[', '[[', ']', ']]', '{', '}']);

/** The words of each simple command of a shell text, and of each shell text inside it. */
function simpleCommands(command, depth = 0, out = []) {
  if (depth > MAX_DEPTH) return out;
  for (const words of splitCommands(command)) {
    const { rest } = stripPrefix(words);
    const inner = innerText(rest);
    if (inner !== null) simpleCommands(inner, depth + 1, out);
    if (rest.length > 0) out.push(rest);
  }
  return out;
}

/** True when the plain glob arguments of this simple command pass: its command word is on the list, with no unsafe option. */
function globArgsPass(rest, at) {
  const name = baseName(rest[at]);
  const args = rest.slice(at + 1);
  if (name === 'find') return !args.some((w) => FIND_RUNS.has(w));
  if (name === 'node') return args[0] === '--test';
  if (name === 'git') return !args.some((w) => w.startsWith('!') || /^alias\.[^=]*=!/.test(w) || w.includes('=!'));
  if (name === 'tar') return !args.some((w) => TAR_RUNS.test(w));
  if (name === 'npm') return !args.some((w) => NPM_RUNS.has(w));
  return GLOB_ARG_COMMANDS.has(name);
}

/**
 * The words that sit inside a quoted string or carry a backslash. The outer shell does not expand a glob there, so
 * only another program can run it. A word of glob signs only (like '*') is not counted.
 */
function quotedWords(raw) {
  const texts = [];
  for (const m of raw.matchAll(/'([^']*)'|"((?:[^"\\]|\\.)*)"/g)) texts.push(m[1] ?? m[2]);
  for (const w of raw.split(/\s+/)) if (w.includes('\\')) texts.push(w.replace(/\\/g, ''));
  return texts
    .flatMap((t) => [QUOTED_SPLIT, QUOTED_SPLIT_LIST].flatMap((sep) => [...splitWords(t, sep, false), ...splitWords(t, sep, true)]))
    .map((w) => w.replace(/['"{}]/g, '')) // in a quoted word a brace and a $ are literal: no brace group
    .filter((w) => /[A-Za-z0-9]/.test(w) && /[*?[]/.test(w));
}

// The separators of the words of a quoted text: the shell separators, and also ( ) , for a list or a call.
const QUOTED_SPLIT = /[\s;&|<>=:`$!]/;
const QUOTED_SPLIT_LIST = /[\s;&|<>=:`$!(),]/;
// A `[` that is a literal character in a word: it is not a glob sign there.
const LITERAL_BRACKET = '\u0000';
// The characters that end a shell word: a space, a tab, a new line and the shell operators. `:` and `=` do not (A2).
const SHELL_SEP = /[ \t\n;&|<>()]/;

/**
 * The words of a quoted text, cut at each separator (F1, lab HOOK-1). Two readings, and each word of both is checked:
 * - `keepClasses` false: a shell separator inside a class ends the word before the class closes, so its `[` is a
 *   literal character, as in the shell. A class with no shell separator is one part of its word (`cs[w:]ap`). A `[`
 *   that the text never closes stays an unclosed (wide) sign.
 * - `keepClasses` true: each closed class `[...]` is one part of its word, as a program that reads the whole text as
 *   one pattern does.
 * In both readings, the words inside a class that is kept whole are read too (A2).
 */
function splitWords(text, sep, keepClasses, depth = 0) {
  const out = [];
  let word = '';
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === '[') {
      const end = classEnd(text, i);
      if (end >= 0) {
        const body = text.slice(i + 1, end);
        if (keepClasses || !SHELL_SEP.test(body)) {
          word += text.slice(i, end + 1);
          if (depth < MAX_DEPTH) out.push(...splitWords(body, sep, false, depth + 1), ...splitWords(body, sep, true, depth + 1));
          i = end;
          continue;
        }
        word += LITERAL_BRACKET;
        continue;
      }
    }
    if (sep.test(ch)) {
      if (word !== '') out.push(word);
      word = '';
    } else word += ch;
  }
  if (word !== '') out.push(word);
  return out;
}

/** True when the text names cswap by rule 1, 2 or 3 above. */
/** The words of a text for rules 1 to 3: cut at the shell separators, once with and once without , and ( ). */
function textTokens(text) {
  const flat = plain(text);
  return [...new Set([...flat.split(WORD_SPLIT), ...flat.split(GLOB_WORD_SPLIT)])].filter((w) => w !== '');
}

/** The words of a text cut at the shell separators, with each bracket class read as in splitWords (FM4). */
function classTokens(text) {
  const flat = plain(text);
  return [WORD_SPLIT, GLOB_WORD_SPLIT].flatMap((sep) => [...splitWords(flat, sep, false), ...splitWords(flat, sep, true)]);
}

function mentionsCswap(full) {
  // Rule 1 reads the full text, also each heredoc body.
  // A leading ! is the shell alias form of git (`git -c alias.x=!cswap list`).
  if (textTokens(full).some((w) => w.replace(/^!+/, '') === 'cswap' || w.endsWith('/cswap'))) return true;
  // Rules 2 and 3 read the text with the bodies of its quoted heredocs to cat or tee taken out (F2, lab HOOK-1): cat
  // and tee copy such a body as text. dropCopiedBodies keeps every body when any other form is in the text.
  const text = dropCopiedBodies(full);
  const tokens = textTokens(text);
  // An extglob form in the quoted text of an inert command (a jq filter, a sed script) is matched, never run (FM10).
  const bareTokens = textTokens(blankInertQuotes(text, { find: true, sed: true }));
  if (bareTokens.some((w) => EXTGLOB.test(w) && globMatchesCswap(w))) return true;
  // A quoted pattern of an inert command (find with no -exec, grep, ls, ...) is matched, never run (FM3). A quoted
  // catch-all pattern ('tests/*') names no program (FM7).
  if (quotedWords(blankInertQuotes(text, { find: true, sed: true })).some((w) => specificGlob(w))) return true;
  const commands = simpleCommands(text)
    .map((rest) => ({ rest, ...commandPosition(rest) }))
    .filter((c) => c.at < c.rest.length || c.uncertain || c.replace);
  const word = (c) => c.rest[c.at] ?? '';
  // A shell that runs text (bash, sh, eval, source ...): each glob in its text can be a command word.
  const shellRuns = commands.some((c) => SHELL_RUNNERS.has(baseName(word(c))));
  // A `[` is read as the shell reads it: a class closes in its word, or the `[` is a literal character (FM4). With no
  // shell runner, a catch-all glob (a `*` bullet of a commit message in a heredoc) is text, not a program (FM7).
  const hardGlob = shellRuns ? globMatchesCswap : specificGlob;
  const hardText = () => tokens.some((w) => w.includes('cswap')) || classTokens(text).some((w) => hardGlob(w));
  const runner = HEREDOC.test(text) || shellRuns;
  // parallel builds each command from its input or from a {} template, so its command position is dynamic (X1).
  const dynamic = commands.some((c) => c.replace || DYNAMIC.test(word(c)) || INPUT_RUNNERS.has(baseName(word(c))));
  if ((runner || dynamic) && hardText()) return true;
  // Rule 2: a glob that can match cswap is refused at each command position. In the arguments of a command that is
  // not on the list, only a glob that is specific to cswap is refused: a catch-all (`tests/*`) is a file list (FM7).
  return commands.some((c) => {
    if (c.uncertain || c.at >= c.rest.length) return c.rest.some((w) => globMatchesCswap(w));
    const positions = commandWords(c.rest, c.at);
    return c.rest.some((w, i) => {
      if (i <= c.at || positions.has(i)) return globMatchesCswap(w);
      return !globArgsPass(c.rest, c.at) && specificGlob(w);
    });
  });
}

// Names that a catch-all glob matches as well as cswap: a glob that matches each of them names no program (FM7).
const CATCH_ALL_PROBES = ['Q9', 'zz', '_x.y-1', 'ABCDEFGHIJKL'];

/** True when a glob can match cswap and is not a catch-all (`*`, `src/*`, `{a,b}`): `c*`, `cs?ap`, `[a-z]????`. */
function specificGlob(raw) {
  if (!globMatchesCswap(raw)) return false;
  const word = raw.replace(/\{\}/g, '');
  const forms = [word, word.slice(word.lastIndexOf('/') + 1)];
  if (word.includes('=')) forms.push(...[word.slice(word.indexOf('=') + 1).replace(/^!/, '')].flatMap((v) => [v, v.slice(v.lastIndexOf('/') + 1)]));
  try {
    // Each form that can match cswap is read: one that is no catch-all makes the glob specific.
    return forms.some((form) => {
      const re = globRegex(form);
      return re.test('cswap') && !CATCH_ALL_PROBES.every((name) => re.test(name));
    });
  } catch {
    return true; // a glob that cannot be read fails closed
  }
}

/**
 * The indexes of the words after the command word that a program runs as a command: the word after each find -exec
 * (-execdir, -ok, -okdir), and the first word that npx, pnpx, bunx, npm exec, npm x, pnpm dlx and the like run.
 */
function commandWords(rest, at) {
  const out = new Set();
  const name = baseName(rest[at]);
  const firstWord = (from) => {
    for (let i = from; i < rest.length; i += 1) {
      if (rest[i] === '--') continue;
      if (!rest[i].startsWith('-')) return i;
    }
    return -1;
  };
  if (name === 'find') rest.forEach((w, i) => FIND_EXEC.has(w) && i + 1 < rest.length && out.add(i + 1));
  if (PACKAGE_RUNNERS.has(name)) out.add(firstWord(at + 1));
  const sub = rest.findIndex((w, i) => i > at && !w.startsWith('-'));
  if (sub >= 0 && (PACKAGE_RUNNER_SUBS[name] ?? []).includes(rest[sub])) {
    // npm explore PKG -- CMD: the word after -- is the command; else the first word after the subcommand.
    const dashes = rest.indexOf('--', sub);
    out.add(rest[sub] === 'explore' && dashes >= 0 ? dashes + 1 : firstWord(sub + 1));
  }
  out.delete(-1);
  return out;
}

const PACKAGE_RUNNERS = new Set(['npx', 'pnpx', 'bunx']);
const PACKAGE_RUNNER_SUBS = { npm: ['exec', 'x', 'explore'], pnpm: ['dlx', 'exec'], yarn: ['dlx', 'exec'], bun: ['x'] };

/**
 * True when the text has a $'...' word (ANSI-C quoting) with a backslash in it. The shell reads $' as ANSI-C quoting
 * only outside quotes: the `$'` of `'R38$' ... "\d"` is the end of a single-quoted text, not a $'...' word (FM7).
 * An unclosed $'...' word with a backslash counts too (fail closed).
 */
function ansiCEscape(text) {
  let quote = '';
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quote === "'") {
      if (ch === "'") quote = '';
    } else if (ch === '\\') i += 1;
    else if (quote === '"') {
      if (ch === '"') quote = '';
    } else if (ch === '$' && text[i + 1] === "'") {
      let j = i + 2;
      while (j < text.length && text[j] !== "'") {
        if (text[j] === '\\') return true;
        j += 1;
      }
      i = j;
    } else if (ch === "'" || ch === '"') quote = ch;
  }
  return false;
}

/** True when a text has a word that can match the tool as a glob and is not a catch-all (a body that stays read, FM10). */
function hasToolGlob(text) {
  return classTokens(text).some((w) => specificGlob(w)) || textTokens(text).some((w) => EXTGLOB.test(w) && globMatchesCswap(w));
}

/** True when a shell command must be refused by R38. */
function runsCswapAccountCommand(raw) {
  // A backslash-newline pair joins two lines, so `cs\<newline>wap` is the word cswap.
  const joined = raw.replace(/\\\r?\n/g, '');
  // The tool word in a place that only holds it as data (a grep pattern, a commit text, a heredoc body that cat copies,
  // a string in a script) is made neutral first (FM10). Each place that can run it keeps the word.
  let command = neutralizeToolWord(joined, hasToolGlob);
  // A command that can run a written text keeps every word. The escapes of printf and echo -e make the lines of that
  // text (`printf '#!/bin/sh\ncswap list\n' > r.sh; sh r.sh`), so the word is read after each of them too (round 2).
  if (command === joined && joined.includes('cswap') && mayRunWrittenText(joined)) command = joined.replace(/\\[nrt]/g, '\n');
  // A $'...' word with a backslash escape can spell any name (`$'\x63swap'`): refused at any position.
  if (ansiCEscape(command)) return true;
  if (!mentionsCswap(command)) return false;
  if (DYNAMIC.test(command)) return true;
  const parts = command.trim().split(/(?<!\|)\|(?!\|)/);
  if (!BUDGET_COMMAND.test(parts[0].trim())) return true;
  return mentionsCswap(parts.slice(1).join(' '));
}

const isBusScript = (word) => path.basename(word.replace(/\\/g, '/')) === BUS_SCRIPT;

// Commands that only name a script (read, list, compare, search). Any other command with a script word is a call.
const NAMING_ONLY = new Set([
  'git', 'cat', 'head', 'tail', 'less', 'more', 'grep', 'egrep', 'fgrep', 'rg', 'ls', 'wc', 'diff', 'cmp', 'stat', 'file', 'nl', 'bat',
  'echo', 'printf', 'test', '[', 'sed', 'awk', 'sort', 'cut', 'tr', 'md5sum', 'sha256sum', 'readlink', 'realpath', 'basename', 'dirname',
]);
// A glob, a placeholder or an expansion: the text cannot be read, so the call is refused (fail closed).
const OPEN_CHARS = /[*?[{$`]/;
const BUS_NOT_SEND = ['join', 'who', 'pending', 'deliver', 'verify'];
const COUNCIL_NOT_SAY = ['open', 'read', 'record'];

/**
 * The argument list of each simple command that has a script word in any position (after xargs, an interpreter or a
 * wrapper too). A command that only names the script (git, cat, grep ...) is not a call.
 */
function scriptCalls(command, isScript, depth = 0, out = []) {
  if (depth > MAX_DEPTH) return out;
  for (const words of splitCommands(command)) {
    const { rest } = stripPrefix(words);
    const inner = innerText(rest);
    if (inner !== null) scriptCalls(inner, isScript, depth + 1, out);
    const at = rest.findIndex((w) => isScript(w));
    if (at < 0 || NAMING_ONLY.has(path.basename(rest[0]))) continue;
    out.push(rest.slice(at + 1));
  }
  return out;
}

/**
 * The `--from` value of each `bus.mjs` call that is not a known other command, read from the command text only. A
 * value is null when the call has no `--from`, or when the form cannot be read: a glob, a placeholder, a variable,
 * an empty argument list, or no literal `send` word in position 1 (fail closed).
 */
function sendCalls(command) {
  const out = [];
  for (const args of scriptCalls(command, isBusScript)) {
    // bus.mjs reads position 0 as the project folder and position 1 as the command.
    if (BUS_NOT_SEND.includes(args[1])) continue;
    const sendAt = 1;
    if (args[1] !== 'send' || OPEN_CHARS.test(args[0])) {
      out.push(null);
      continue;
    }
    const froms = [];
    let open = false;
    for (let i = sendAt + 1; i < args.length; i += 1) {
      if (args[i] === '--from') {
        froms.push(args[i + 1] ?? null);
        i += 1;
      } else if (SEND_VALUE_FLAGS.has(args[i])) {
        i += 1;
      } else if (isVariable(args[i])) {
        open = true;
      }
    }
    if (open || froms.length === 0 || froms.some((f) => f === null || OPEN_CHARS.test(f))) out.push(null);
    else out.push(...froms);
  }
  return out;
}

/** True when the queue files that the binding table comes from can be read. A missing file is no error. */
function bindingsReadable(projectDir) {
  const P = queuePaths(projectDir);
  for (const file of [P.state, P.journal]) {
    try {
      fs.readFileSync(file);
    } catch (err) {
      if (err.code !== 'ENOENT') return false;
    }
  }
  return true;
}

/** The address of the caller of a send (4g, part 1): { address } or { problem }. It comes from the hook input. */
function callerOf(projectDir, input) {
  if (!bindingsReadable(projectDir)) return { problem: 'noRead' };
  if (hasAgentId(input)) {
    const bound = Object.values(readBindings(projectDir)).find((b) => b.state === 'bound' && b.agentId === input.agent_id);
    return bound ? { address: bound.address } : { problem: 'noBinding' };
  }
  // The session of the live claim sends as supervisor. A read error of writer.json gives the 0.4.1 result.
  const held = liveClaim(projectDir);
  if (held.claim && typeof input.session_id === 'string' && input.session_id === held.claim.session) return { address: SUPERVISOR };
  const own = process.env.GUILDA_ADDRESS;
  if (typeof own === 'string' && validId('address', own)) return { address: own };
  if (process.env.CLAUDE_CODE_ENTRYPOINT !== TYPED_ENTRYPOINT) return { problem: 'printMode' };
  return { address: MAIN };
}

/** The R34 refusal of the sends of a shell command: { key } or { reason }, or null when each send is from the caller. */
function sendProblem(projectDir, input, command) {
  const froms = sendCalls(command);
  if (froms.length === 0) return null;
  const caller = callerOf(projectDir, input);
  if (caller.problem) return { key: caller.problem };
  const wrong = froms.find((f) => f !== caller.address);
  if (wrong === undefined) return null;
  return { key: 'from', reason: 'R34: --from is not your address' };
}

const isCouncilScript = (word) => path.basename(word.replace(/\\/g, '/')) === COUNCIL_SCRIPT;

/**
 * The calls of `council.mjs` that are not `open`, `read` or `record` in position 0 or 1: { froms, type, id, open }.
 * Each such call counts as a `say`. `open` is true when the form cannot be read (a glob, a placeholder, a variable,
 * an empty argument list, no `say` word in position 0 or 1): the call is refused (fail closed).
 */
function councilSayCalls(command) {
  const out = [];
  for (const args of scriptCalls(command, isCouncilScript)) {
    const head = args.slice(0, 2);
    if (head.some((a) => COUNCIL_NOT_SAY.includes(a))) continue;
    const call = { froms: [], type: undefined, id: undefined, open: args.length === 0 || !head.includes('say') || head.some((a) => OPEN_CHARS.test(a)) };
    for (let i = 0; i < args.length; i += 1) {
      if (isVariable(args[i])) call.open = true;
      if (!args[i].startsWith('--')) continue;
      const value = args[i + 1] ?? null;
      if (value !== null && OPEN_CHARS.test(value) && args[i] === '--from') call.open = true;
      if (args[i] === '--from') call.froms.push(value);
      else if (args[i] === '--type') call.type = value;
      else if (args[i] === '--id') call.id = value;
      i += 1;
    }
    out.push(call);
  }
  return out;
}

const agentTypeOf = (input) => (typeof input.agent_type === 'string' ? input.agent_type.trim().toLowerCase() : '');

/** True when `from` is bound to the caller of a council say (5h): the Judge, a lead, the Architect or the user. */
function councilFromBound(projectDir, input, from) {
  if (typeof from !== 'string') return false;
  const type = agentTypeOf(input);
  if (from === JUDGE) return type === JUDGE;
  if (from === USER) {
    if (hasAgentId(input) || process.env.CLAUDE_CODE_ENTRYPOINT !== TYPED_ENTRYPOINT) return false;
    const held = liveClaim(projectDir);
    return !held.error && !(held.claim && held.claim.session === input.session_id);
  }
  if (from === ARCHITECT) return !hasAgentId(input) && type === '' && architectSide(projectDir, input);
  return /^guilda:[a-z0-9-]+$/.test(from) && type === from;
}

/** The refusal key of the council says of a shell command (R34 binding, CNL1 floor), or null. */
function councilProblem(projectDir, input, command) {
  for (const call of councilSayCalls(command)) {
    if (call.open || call.froms.length === 0 || !call.froms.every((f) => councilFromBound(projectDir, input, f))) return 'from';
    if (call.type !== undefined && call.type !== null && !FLOOR_TYPES.includes(call.type)) continue;
    // A claim or a call: the floor holder is read from the channel. A missing or variable type, or an unreadable
    // channel, refuses (X9).
    if (typeof call.id !== 'string' || !COUNCIL_NAME.test(call.id)) return 'read';
    let holder;
    try {
      const lines = readLines(projectDir, call.id);
      holder = lines === null ? null : councilState(lines).holder;
    } catch {
      return 'read';
    }
    if (holder !== call.froms[0]) return 'floor';
  }
  return null;
}

/** The notice to the architect mailbox for a refusal of a caller that is not the Architect side (R40). */
function noticeArchitect(projectDir, input, action) {
  const who = agentTypeOf(input) || (typeof input.session_id === 'string' && input.session_id ? `session ${input.session_id}` : 'a session');
  const text = `${who} was refused: ${action}`;
  try {
    // At most one notice for each (caller, action) in the window: the tail of the architect mailbox is the state.
    const now = Date.now();
    const recent = readMailbox(projectDir, ARCHITECT).some(
      (l) => l.type === 'notice' && l.text === text && now - Date.parse(l.time) < NOTICE_WINDOW_MS,
    );
    if (recent) return;
    appendMessage(projectDir, { from: MAIN, to: ARCHITECT, type: 'notice', text, hops: 0 });
  } catch {
    // The refusal stands when the notice cannot be written.
  }
}

function deny(reason, additionalContext) {
  process.stdout.write(
    JSON.stringify({
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'deny',
        permissionDecisionReason: reason,
        ...(additionalContext ? { additionalContext } : {}),
      },
    }) + '\n',
  );
}

// These options stop git config and attributes from changing the text or the file names of the diff.
const DIFF_ARGS = [
  '-U0',
  '--no-color',
  '--no-ext-diff',
  '--no-textconv',
  '--text',
  '--inter-hunk-context=0',
  '-O/dev/null',
  '--src-prefix=a/',
  '--dst-prefix=b/',
];

function git(args, { cwd, gitArgs = [], env = {} }) {
  // spawnSync throws on a NUL byte in an argument or in cwd. Treat that as a failed call; the session directory is
  // always a target too, so the scan does not stop there.
  try {
    return spawnSync('git', [...gitArgs, ...args], {
      cwd,
      env: { ...process.env, ...env },
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
  } catch (error) {
    return { error, status: null, stdout: '' };
  }
}

/**
 * Added lines of everything a commit can take. The index and the working tree can differ, so read both: the index
 * (--cached) and the tracked working-tree changes (HEAD, or the index when no commit exists yet).
 * Returns null outside a repository. Returns { failed: true } when git cannot read the diff in a repository.
 */
function commitAddedLines(call) {
  const repo = git(['rev-parse', '--git-dir'], call);
  if (repo.error || repo.status !== 0) return null;
  const hasHead = git(['rev-parse', '--verify', '--quiet', 'HEAD'], call).status === 0;
  const base = ['-c', 'core.quotepath=false', '-c', 'diff.relative=false', 'diff', ...DIFF_ARGS];
  const files = [];
  let readOne = false;
  for (const extra of [['--cached'], hasHead ? ['HEAD'] : []]) {
    const r = git([...base, ...extra], call);
    if (r.error && r.error.code === 'ENOBUFS') {
      process.stderr.write('guilda: commit scan skipped: the diff is larger than 64 MB\n');
      return { files: [] };
    }
    if (r.error || r.status !== 0) continue;
    readOne = true;
    files.push(...parseAddedLines(r.stdout || ''));
  }
  return readOne ? { files } : { failed: true };
}

/** The denial for one call, or null. `record` is true when the denial is a violation of R19. */
function checkCommit(call, config, startCwd) {
  const read = commitAddedLines(call);
  if (!read) return null;
  if (read.failed) {
    return { record: false, reason: `R19: the scan cannot read the diff in ${call.cwd} — fix the git error, then commit` };
  }
  const ignore = (config.scan && config.scan.ignore) || [];
  for (const { file, lines } of read.files) {
    if (ignore.some((g) => globMatch(g, file))) continue;
    for (const { line, text } of lines) {
      const [hit] = scanText(text);
      if (hit) {
        const where = call.cwd === startCwd ? '' : ` of ${call.cwd}`;
        return { record: true, reason: `R19: ${hit.kind} in ${file}:${line}${where} — remove it before commit` };
      }
    }
  }
  return null;
}

/** The places to scan. The session directory is always one, because the reader can lose track of `cd`. */
function scanTargets(found, startCwd, projectDir) {
  const targets = [...found.commits, { cwd: startCwd }];
  if (found.uncertain || found.commits.length === 0) targets.push({ cwd: projectDir });
  const seen = new Set();
  return targets.filter((t) => {
    const key = JSON.stringify([t.cwd, t.gitArgs ?? [], t.env ?? {}]);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * The R4 problem of a file that a tool is about to write: 'plans' for a new file inside docs/superpowers/plans/,
 * 'orphan' for a new <name>.plan.md whose folder has no <name>.md, else null. An existing file is never a problem.
 */
function planFileProblem(projectDir, absPath) {
  if (fs.existsSync(absPath)) return null;
  const rel = path.relative(path.join(projectDir, ...PLANS_DIR), absPath);
  if (rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel)) return 'plans';
  const base = path.basename(absPath);
  if (!base.endsWith(PLAN_SUFFIX)) return null;
  const spec = path.join(path.dirname(absPath), `${base.slice(0, -PLAN_SUFFIX.length)}.md`);
  return fs.existsSync(spec) ? null : 'orphan';
}

/** The first R4 problem of the files that a shell command creates, from the project folder and from the command cwd. */
function commandPlanProblem(projectDir, command, startCwd) {
  for (const entry of findCreatedFiles(command, startCwd)) {
    for (const base of [projectDir, entry.cwd]) {
      const problem = planFileProblem(projectDir, resolveDir(base, entry.path));
      if (problem) return problem;
    }
  }
  return null;
}

async function main(input) {
  // A seam for the fail-closed test only: no product path sets it.
  if (process.env.GUILDA_TEST_HOOK_THROW === '1') throw new Error('test error');
  const projectDir = resolveProjectDir(input);
  const toolInput = input.tool_input && typeof input.tool_input === 'object' ? input.tool_input : {};
  const startCwd = typeof input.cwd === 'string' && input.cwd ? input.cwd : projectDir;
  const record = (rule, action) =>
    appendViolation(projectDir, { rule, level: 'law', source: 'pre-tool-use', action });
  const refuse34 = (key, reason = R34[key].reason) => {
    record('R34', R34[key].action);
    deny(reason);
    return 0;
  };
  // R38: the account commands are refused in each folder, also one with no .guilda folder.
  // An error inside the check denies the call.
  if (input.tool_name === 'Bash' && typeof toolInput.command === 'string') {
    let refused;
    try {
      refused = runsCswapAccountCommand(toolInput.command);
    } catch {
      refused = true;
    }
    if (refused) {
      record('R38', 'usage account command refused');
      deny('R38: read usage only (cswap budget or the cswap MCP tools); never switch or list accounts');
      return 0;
    }
  }
  // R36 (0.5.1 F5): only the launcher starts the supervisor, and only the Architect side runs the launcher. The role
  // comes from the env of this hook process, never from the command text. An error inside the check denies the call.
  if (input.tool_name === 'Bash' && typeof toolInput.command === 'string') {
    let action = null;
    let asQueueCall = false;
    try {
      const command = toolInput.command;
      const role = supervisorRole();
      // Each other command of the supervisor run passes only on the allow list of command shapes (R40, awayGuard).
      if (startsSupervisor(command)) action = R36.start;
      else if (hasAgentId(input) || role) {
        // An agent and the supervisor run call no launcher start or stop.
        if (launcherCall(command, startCwd).some((c) => c.sub !== LAUNCHER_READ)) {
          action = R36.launcher;
          // The refusal is made here, in each folder. An open word that R32 also reads as a queue script call of an
          // agent gets the R32 text of an agent: the two laws refuse the same call.
          asQueueCall = hasAgentId(input) && queueScriptCall(command) !== null;
        }
      }
    } catch {
      action = R36.error;
    }
    if (asQueueCall) {
      record('R32', R32.agent.action);
      deny(R32.agent.reason);
      return 0;
    }
    if (action !== null) {
      record('R36', action);
      deny(R36.reason);
      return 0;
    }
  }
  // R37 (5g): the Security Executor runs only inside its limits. The guard fails closed itself.
  const red = redteamGuard(projectDir, input);
  if (red) {
    record('R37', R37_ACTION);
    deny(red.reason);
    return 0;
  }
  // R34: the key folder is refused in each project, also one with no .guilda folder (the record needs one).
  if (namesKeyFolder(input.tool_name, toolInput, startCwd)) return refuse34('key');
  // R34: the hook runs from Claude Code, never from a shell, so the refusal holds for a subagent and the main session.
  if (input.tool_name === 'Bash' && typeof toolInput.command === 'string' && forgesRecord(toolInput.command)) return refuse34('forge');
  // R39, R40 (5i): the away state and the actions that need the user.
  const away = awayGuard(projectDir, input);
  if (away) {
    record(away.rule, 'away guard refusal');
    if (away.rule === 'R40' && away.reason === undefined && !away.roleShape && projectState(projectDir).state !== 'none') noticeArchitect(projectDir, input, away.action);
    deny(away.refusal, away.reason);
    return 0;
  }
  // R41 (5e): a resume run is only for the project of this session.
  if (input.tool_name === 'Bash' && typeof toolInput.command === 'string') {
    const resume = resumeGuard(projectDir, toolInput.command);
    if (!resume.allow) {
      record('R41', R41_ACTION);
      deny(resume.reason);
      return 0;
    }
  }
  if (['Read', 'Grep', 'Glob'].includes(input.tool_name)) return 0;

  // A broken project layer runs the laws with the safe defaults (D40). Only a project with no .guilda folder is skipped.
  const project = projectState(projectDir);
  if (project.state === 'none') return 0;

  const refuse32 = (key) => {
    record('R32', R32[key].action);
    deny(R32[key].reason);
    return 0;
  };

  if (input.tool_name === 'Bash') {
    const command = typeof toolInput.command === 'string' ? toolInput.command : '';
    if (commandWritesBus(projectDir, command, startCwd)) return refuse34('write');
    const send = sendProblem(projectDir, input, command);
    if (send) return refuse34(send.key, send.reason);
    const councilKey = councilProblem(projectDir, input, command);
    if (councilKey === 'from') return refuse34('councilFrom');
    if (councilKey) {
      record('CNL1', COUNCIL_R34[councilKey].action);
      deny(COUNCIL_R34[councilKey].reason);
      return 0;
    }
    if (agentTypeOf(input) === 'guilda:security-lead' && findCreatedFiles(command, startCwd).some((e) => e.path !== '/dev/null')) {
      record('R4', R4_LEAD.action);
      deny(R4_LEAD.reason);
      return 0;
    }
    if (queueFileWrites(command, startCwd, projectDir).length > 0) return refuse32('file');
    const call = queueScriptCall(command);
    if (call) {
      const problem = queueCallProblem(projectDir, input, call, command);
      if (problem) return refuse32(problem);
    }
    // R4 runs before R19: a command with no git commit returns early below.
    const planProblem = commandPlanProblem(projectDir, command, startCwd);
    if (planProblem) {
      record('R4', R4_PROBLEMS[planProblem].action);
      deny(R4_PROBLEMS[planProblem].reason);
      return 0;
    }
    const found = findGitCommits(command, startCwd);
    if (found.commits.length === 0 && !found.mentioned) return 0;
    // The hook runs before the command, so the scan cannot see what this command will stage.
    if (found.addBeforeCommit) {
      deny(`R19: run git ${found.indexChange} in its own command, then git commit, so that the scan can read the staged lines`);
      return 0;
    }
    for (const target of scanTargets(found, startCwd, projectDir)) {
      const denial = checkCommit(target, project.config, startCwd);
      if (denial) {
        // A command that only names a commit is refused as a precaution, and it is not a violation.
        if (denial.record && found.commits.length > 0) record('R19', 'git commit refused: staged secret or absolute path');
        deny(denial.reason);
        return 0;
      }
    }
    return 0;
  }

  if (['Write', 'Edit', 'NotebookEdit'].includes(input.tool_name)) {
    const pathField = input.tool_name === 'NotebookEdit' ? toolInput.notebook_path : toolInput.file_path;
    const filePath = typeof pathField === 'string' ? pathField : '';
    const absPath = path.resolve(projectDir, filePath.replace(/\\/g, '/'));
    if (filePath && insideAny(absPath, [busPaths(projectDir).bus])) return refuse34('write');
    if (filePath && isQueueFile(projectDir, absPath)) return refuse32('file');
    const problem = filePath ? planFileProblem(projectDir, absPath) : null;
    if (problem) {
      record('R4', R4_PROBLEMS[problem].action);
      deny(R4_PROBLEMS[problem].reason);
    }
  }
  return 0;
}

/** { value, text }: the parsed hook input, or null when stdin is not a JSON object, and the raw text. */
async function readInput() {
  let text = '';
  try {
    process.stdin.setEncoding('utf8');
    for await (const chunk of process.stdin) text += chunk;
    const value = JSON.parse(text);
    return { value: value && typeof value === 'object' && !Array.isArray(value) ? value : null, text };
  } catch {
    return { value: null, text };
  }
}

// A law fails closed (X9): an input that the hook cannot read is refused, in a project with a .guilda folder. An input
// whose text names the bus script can be a send, so it gets the R34 text (S4-14, case 7).
let input = null;
try {
  const read = await readInput();
  input = read.value;
  if (input === null) {
    const projectDir = resolveProjectDir(null);
    if (projectState(projectDir).state !== 'none') {
      const [rule, refusal] = read.text.includes(BUS_SCRIPT) ? ['R34', R34.noRead] : ['R32', R32.input];
      appendViolation(projectDir, { rule, level: 'law', source: 'pre-tool-use', action: refusal.action });
      deny(refusal.reason);
    }
  } else {
    await main(input);
  }
} catch (err) {
  process.stderr.write(`guilda: ${String((err && err.message) || 'hook failed').split('\n')[0]}\n`);
  // A law fails closed (X9): a check that throws refuses the call.
  try {
    const projectDir = resolveProjectDir(input);
    if (projectState(projectDir).state !== 'none') {
      appendViolation(projectDir, { rule: 'R32', level: 'law', source: 'pre-tool-use', action: R32.error.action });
      deny(R32.error.reason);
    }
  } catch {
    deny(R32.error.reason);
  }
}
process.exitCode = 0;
