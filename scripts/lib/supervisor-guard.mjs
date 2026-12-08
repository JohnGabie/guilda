// The R36 law and the role part of the R40 law (0.5.1 F5, A3).
// R36: no Bash command starts `claude` with the agent guilda:supervisor; only the launcher starts the supervisor. An
// agent and the supervisor run call no launcher `start` or `stop`.
// The launcher sets the env role `supervisor` for its run. The hook reads the role from its own env, never from the
// command text, so a command that sets GUILDA_ROLE changes nothing (the model cannot change the env of the hook).
// R40 for the role: an allow list of command shapes (roleShape), then the git rules of ROLE_GIT (deny by default).
// Stated limit (docs/SECURITY.md, "Supervisor role limits"): `node --test` runs a test file that the Write tool made,
// and that file can run any program, so this text check does not see what a script does.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { splitCommands, stripPrefix, isVariable } from './git-command.mjs';
import { needsUserAction, currentBranch } from './away.mjs';
import { runCommands } from './project.mjs';

// The plugin root, from the location of this file (scripts/lib/), never from the hook input or the env (P3, P4).
const PLUGIN_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const TASK_BRIEF_PATH = path.join(PLUGIN_ROOT, 'skills', 'architect', 'scripts', 'task-brief');
const PLUGIN_SCRIPTS = path.join(PLUGIN_ROOT, 'scripts');
/** The scripts of this plugin that the supervisor role may run with node, by name without `.mjs`. */
export const ROLE_SCRIPTS = Object.freeze(['queue', 'tick', 'watch', 'bus', 'trace', 'status', 'ste-check', 'check-turn-budget']);

export const ROLE_ENV = 'GUILDA_ROLE';
export const SUPERVISOR_ROLE = 'supervisor';
const SUPERVISOR_AGENT = 'guilda:supervisor';
const AGENT_FLAG = '--agent';
const CLAUDE = 'claude';
const LAUNCHER = 'supervisor-launch.mjs';
const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash']);
// Commands that only name a script (read, list, compare, search). Any other command with the launcher word is a call.
const NAMING_ONLY = new Set([
  'git', 'cat', 'head', 'tail', 'less', 'more', 'grep', 'egrep', 'fgrep', 'rg', 'ls', 'wc', 'diff', 'cmp', 'stat', 'file', 'nl', 'bat',
  'echo', 'printf', 'test', '[', 'sed', 'awk', 'sort', 'cut', 'tr', 'md5sum', 'sha256sum', 'readlink', 'realpath', 'basename', 'dirname',
]);
// Programs that run the next program word.
const WRAPPERS = new Set(['nohup', 'timeout', 'env', 'xargs', 'exec', 'command', 'builtin', 'nice', 'setsid', 'stdbuf', 'sudo', 'doas', 'time', 'ionice', 'chrt', 'taskset', 'unbuffer', 'script']);
const INTERPRETERS = /^(?:node|nodejs|bun|deno)(?:\.exe)?$/;
// A glob or an expansion: the word cannot be read, so it counts as unknown (fail closed).
const OPEN_CHARS = /[*?[{$`]/;
const GLOB_CHARS = /[*?[{]/;
// The `git tag` forms that only read: a list, a verify, or no argument.
const TAG_READS = new Set(['-l', '--list', '-v', '--verify']);
// R40 for the role (F3): the git subcommands that the supervisor run and its agents can run. Each other one is refused.
const ROLE_GIT = new Set(['branch', 'switch', 'checkout', 'rev-parse', 'worktree', 'merge', 'status', 'log', 'diff', 'show', 'add', 'commit', 'config', 'restore', 'stash', 'ls-files', 'cat-file', 'tag',
  'rm', 'mv', 'grep', 'reset', 'rev-list', 'merge-base']);
// The subcommands that write to the branch of the folder (N2): they pass only in the one form
// `git -C <literal path> <subcommand> ...`, and only when that folder is not on main, master or an unknown branch.
const BRANCH_WRITERS = new Set(['merge', 'commit', 'reset']);
// The `git config` flags that only read (N1); a config call needs one of READ and only flags of READ_MODS besides.
const CONFIG_READ = new Set(['--get', '--get-all', '--list', '-l', '--get-regexp']);
const CONFIG_READ_MODS = /^(?:--show-origin|--show-scope|--global|--local|--system|--worktree|--file(?:=.*)?|-f|--null|-z|--name-only|--includes|--no-includes|--type(?:=.*)?|--bool|--int|--default(?:=.*)?)$/;
// `git branch` flags that only read; each other flag writes (N2).
const BRANCH_WRITE = /^(?:--force|--move|--delete|--copy|--set-upstream-to(?:=.*)?|--unset-upstream|--edit-description|--track(?:=.*)?|--no-track|-[A-Za-z]*[fMDmdCcut][A-Za-z]*)$/;
// The role allow list (R40): the programs of the supervisor run and its agents, each as the literal first word.
const ROLE_PROGRAMS = new Set(['node', 'git', 'ls', 'cat', 'pwd', 'echo', 'grep', 'head', 'tail', 'wc', 'diff', 'mkdir', 'find', 'claude', 'mktemp']);
// P4: the node flags that load or run other code than the script.
const NODE_CODE_FLAGS = /^(?:-[A-Za-z]*[epr][A-Za-z]*|--eval|--print|--import|--require|--loader|--experimental-loader|--input-type)(?:=.*)?$/;
// The flags that may follow `node --test` for the role; true when the flag takes a value.
const TEST_FLAGS = {
  '--test-name-pattern': true, '--test-skip-pattern': true, '--test-concurrency': true, '--test-timeout': true,
  '--test-reporter': true, '--test-only': false, '--test-force-exit': false,
};
// P2: the `git worktree add` flags that take a value.
const WORKTREE_VALUE_FLAGS = new Set(['-b', '-B', '--reason']);
// Rule 1 of the shapes: expansions that make a program or a text at run time, and the shell syntax outside quotes.
const SHAPE_EXPANSIONS = /\$\(|`|\$'|<\(|>\(/;
const SHAPE_SYNTAX = /[;&|()<>\n\r]/;
// Rule 2 of the shapes: an assignment word, and the shell words that change the shell itself.
const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*\+?=/;
const SHELL_WORDS = new Set(['alias', 'shopt', 'set', 'declare', 'export', 'read', 'eval', 'source', '.']);
// Rule 4: a `find` that runs a program or writes a file, and the `claude plugin eval` flags that change the run.
const FIND_WRITES = /^-(?:exec|execdir|ok|okdir|delete|fprint.*|fls)$/;
const CLAUDE_EVAL_FLAGS = /^--(?:permission-mode|dangerously-skip-permissions|allowedTools|allowed-tools|disallowedTools|disallowed-tools|settings|setting-sources|plugin-dir|mcp-config|strict-mcp-config|add-dir|agent)(?:=|$)/;
// The branches of the role (N2 notes): a branch writer, a restore and a file checkout need one of them.
const ROLE_BRANCH = /^(?:work|task)\//;
// A claude binary under its versions folder, or the claude package (N4).
const CLAUDE_PATH = /(?:^|\/)claude\/versions\/|@anthropic-ai\/claude-code/;
const PACKAGE_RUNNERS = new Set(['npx', 'bunx', 'pnpx']);
const PACKAGE_RUNNER_SUBS = { pnpm: ['dlx', 'exec'], yarn: ['dlx', 'exec'], npm: ['exec', 'x'], bun: ['x'] };
const STASH_READS = new Set(['list', 'show']);
// Git global options that change nothing of the repository or the config.
const GIT_PLAIN_OPTIONS = new Set(['--no-pager', '-P', '-p', '--paginate', '--no-optional-locks', '--literal-pathspecs', '--glob-pathspecs', '--noglob-pathspecs', '--icase-pathspecs', '--no-replace-objects']);
// Git options and env names that move the repository or the work tree: the branch is then unknown (F2).
const GIT_PLACE_OPTIONS = new Set(['--git-dir', '--work-tree']);
const MAIN_NAME = /^(?:refs\/heads\/)?(?:main|master)$/;
// `git branch` flags that force, move or delete a branch; and the flags of checkout, switch and worktree that reset one.
const BRANCH_FORCE = /^(?:--force|--move|--delete|--copy|-[A-Za-z]*[fMDmdCc][A-Za-z]*)$/;
const FORCE_CREATE = new Set(['-B', '-C', '--force-create']);
const MAX_DEPTH = 8;

const base = (word) => path.basename(word.replace(/\\/g, '/'));
const isMainName = (w) => MAIN_NAME.test(w) || OPEN_CHARS.test(w);

/** True only when the env role is the supervisor role of the launcher run. */
export function supervisorRole(env = process.env) {
  return Boolean(env) && env[ROLE_ENV] === SUPERVISOR_ROLE;
}

/** The text that an `eval`, an `env -S` or a `sh -c` simple command runs, or null. */
function innerText(rest) {
  const names = rest.map(base);
  if (names[0] === 'eval') return rest.slice(1).join(' ');
  const envAt = names.indexOf('env');
  if (envAt >= 0) {
    for (let i = envAt + 1; i < rest.length; i += 1) {
      if (rest[i] === '-S' || rest[i] === '--split-string') return rest[i + 1] ?? null;
      if (rest[i].startsWith('--split-string=')) return rest[i].slice('--split-string='.length);
      if (/^-S./.test(rest[i])) return rest[i].slice(2);
    }
  }
  const shellAt = names.findIndex((n) => SHELLS.has(n));
  if (shellAt < 0) return null;
  const flag = rest.findIndex((w, i) => i > shellAt && /^-[a-z]*c[a-z]*$/.test(w));
  if (flag < 0) return null;
  const at = rest[flag + 1] === '--' ? flag + 2 : flag + 1;
  return rest[at] ?? null;
}

/** The words of each simple command of a shell text, and of each `eval` or `sh -c` text inside it (depth 8). */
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

/** A regular expression for a glob (*, ?, [..], {a,b}). */
function globSource(glob) {
  let out = '';
  for (let i = 0; i < glob.length; i += 1) {
    const ch = glob[i];
    if (ch === '*') out += '.*';
    else if (ch === '?') out += '.';
    else if (ch === '[') {
      const end = glob.indexOf(']', i + 1);
      if (end < 0) out += '\\[';
      else {
        out += `[${glob.slice(i + 1, end).replace(/^!/, '^').replace(/\\/g, '\\\\')}]`;
        i = end;
      }
    } else if (ch === '{') {
      const end = glob.indexOf('}', i + 1);
      if (end < 0) out += '\\{';
      else {
        out += `(?:${glob.slice(i + 1, end).split(',').map(globSource).join('|')})`;
        i = end;
      }
    } else out += ch.replace(/[.+^$()|\\\]}]/g, '\\$&');
  }
  return out;
}

/**
 * True when a word is `name` or can expand to it (F4): a literal word whose base name is `name`, a word whose base
 * name has a variable, or a glob or a brace whose base name can match `name`. `whole` compares the whole word.
 */
function canBe(word, name, whole = false) {
  const tail = whole ? word : word.slice(word.replace(/\\/g, '/').lastIndexOf('/') + 1);
  if (tail === name) return true;
  if (isVariable(tail)) return true;
  if (!GLOB_CHARS.test(tail)) return false;
  try {
    return new RegExp(`^(?:${globSource(tail)})$`).test(name);
  } catch {
    return true;
  }
}

/** The positions of the program words of a simple command: the first word, and the word after each wrapper. */
function programPositions(rest) {
  const out = [0];
  for (let i = 0; i < rest.length; i += 1) {
    if (!WRAPPERS.has(base(rest[i]))) continue;
    let j = i + 1;
    while (j < rest.length && (rest[j].startsWith('-') || /^[A-Za-z_]\w*=/.test(rest[j]) || /^\d+(?:\.\d+)?[smhd]?$/.test(rest[j]))) j += 1;
    if (j < rest.length) out.push(j);
  }
  return out;
}

/**
 * The position of the `claude` word of a simple command, or -1: a literal `claude` at any position (after any
 * wrapper), or an open program word that can expand to `claude` (F4). A command that only names a file is no run.
 */
function claudeAt(rest) {
  if (NAMING_ONLY.has(base(rest[0]))) return -1;
  const literal = rest.findIndex((w) => base(w) === CLAUDE || CLAUDE_PATH.test(w));
  if (literal >= 0) return literal;
  const progs = programPositions(rest).filter((i) => rest[i] !== undefined);
  // npx, bunx, pnpm dlx, npm exec (and the like) of a package with `claude` in its name (N4).
  for (const i of progs) {
    const name = base(rest[i]);
    const runs = PACKAGE_RUNNERS.has(name) || (PACKAGE_RUNNER_SUBS[name] ?? []).includes(rest[i + 1]);
    const pkg = runs ? rest.findIndex((w, k) => k > i && /claude/i.test(w)) : -1;
    if (pkg >= 0) return pkg;
  }
  return progs.find((i) => canBe(rest[i], CLAUDE)) ?? -1;
}

/** True when the words after `claude` select the supervisor agent, or an agent that an open word gives (F4). */
function selectsSupervisor(args) {
  for (let i = 0; i < args.length; i += 1) {
    const w = args[i];
    if (w === SUPERVISOR_AGENT) return true;
    if (w === AGENT_FLAG && (args[i + 1] === undefined || canBe(args[i + 1], SUPERVISOR_AGENT, true))) return true;
    if (w.startsWith(`${AGENT_FLAG}=`) && canBe(w.slice(AGENT_FLAG.length + 1), SUPERVISOR_AGENT, true)) return true;
  }
  return false;
}

/**
 * True when a shell command runs `claude` with the agent guilda:supervisor: a simple command (also inside `eval`,
 * `env -S` and `sh -c`) with a `claude` word, and after it a word `guilda:supervisor`, or an `--agent` value that is
 * or can expand to guilda:supervisor. Refused for each caller.
 */
export function startsSupervisor(command) {
  return simpleCommands(command).some((rest) => {
    const at = claudeAt(rest);
    return at >= 0 && selectsSupervisor(rest.slice(at + 1));
  });
}

/**
 * The literal base name of a one-word value that has an open folder part (FM10): `$R/x/claudia-engine` gives
 * `claudia-engine`. The program that runs is named by the end of the path, so a folder from a variable does not change
 * what it is. The folder part must be fully literal: text with no expansion, or a reference to a literal variable
 * (`closed`). A folder from a substitution or a read can split into words (R36). Null when the value has a space, a
 * quote, a substitution or an open end (fail closed).
 */
function literalBaseName(value, closed = new Set()) {
  if (/[\s'"`()\\;&|<>]/.test(value) || !/\//.test(value)) return null;
  const cut = value.lastIndexOf('/');
  const tail = value.slice(cut + 1);
  const prefix = value.slice(0, cut).replace(/\$(?:(\w+)|\{(\w+)\})/g, (m, a, b) => (closed.has(a ?? b) ? '_' : m));
  return tail !== '' && !OPEN_CHARS.test(tail) && !OPEN_CHARS.test(prefix) ? tail : null;
}

/**
 * The variables that the text sets to one literal value (FM8): NAME=value words only (no other word in their simple
 * command), the same value each time, no $ ` or glob in the value, and the name in no other word (read, for, export,
 * an option). Each other variable stays open (fail closed).
 */
function literalVariables(command, closed = null) {
  // First pass: the variables with a fully literal value. Second pass: a folder part may name only those (R36).
  if (closed === null) {
    // A command that sets or reads IFS (IFS=, export IFS, declare IFS, local IFS, unset IFS, read -d) can split any value:
    // no variable is literal then (R36, fail closed).
    // The test reads the text without its quote characters and backslashes, so `IF''S` and `IF\S` are IFS too. A command
    // that sets a variable by name (declare -n, local -n, typeset -n, printf -v, read, mapfile, readarray) can set IFS
    // from a name that this reader cannot see (R36, fail closed).
    const bare = command.replace(/['"\\]/g, '');
    if (/\bIFS\b|\b(?:declare|local|typeset)\s+(?:-\w+\s+)*-\w*n|\bprintf\s+-v|\b(?:read|mapfile|readarray)\b/.test(bare)) return new Map();
    // A folder part may name only a variable whose value is one simple word of [A-Za-z0-9_./-] (a leading `~/` is
    // also simple): any other character
    // (a blank, a quote, `:` or `,` with IFS, `#`, `;`) can make the text after the variable a different word (R36).
    const plain = (words) => words.length === 1 && /^(?:~\/)?[A-Za-z0-9_./-]+$/.test(words[0]);
    closed = new Set([...literalVariables(command, new Set())].filter(([, words]) => plain(words)).map(([name]) => name));
  }
  const values = new Map();
  const counts = new Map();
  for (const words of splitCommands(command)) {
    if (words.length === 0 || !words.every((w) => ASSIGNMENT.test(w))) continue;
    for (const w of words) {
      const name = w.slice(0, w.indexOf('=')).replace(/\+$/, '');
      const value = w.slice(w.indexOf('=') + 1);
      const literalEnd = literalBaseName(value, closed);
      const ok = !w.slice(name.length).startsWith('+') && (!OPEN_CHARS.test(value) || literalEnd !== null) && (!values.has(name) || values.get(name) === value);
      values.set(name, ok ? value : null);
      counts.set(name, (counts.get(name) ?? 0) + 1);
    }
  }
  const out = new Map();
  for (const [name, value] of values) {
    if (value === null) continue;
    // A `%` before the name is a format mark (`date +%T`), not a use of the variable (FM10).
    const bare = command.match(new RegExp(`(?<![\\w\${%])${name}(?![\\w}])`, 'g'))?.length ?? 0;
    if (bare === counts.get(name)) out.set(name, OPEN_CHARS.test(value) ? [literalBaseName(value, closed)] : value.split(/\s+/).filter(Boolean));
  }
  return out;
}

/** The words of a simple command with a `$NAME` or `${NAME}` program word replaced by its literal value (FM8). */
function withLiteralProgram(rest, literals) {
  const m = /^\$(?:(\w+)|\{(\w+)\})$/.exec(rest[0] ?? '');
  const value = m ? literals.get(m[1] ?? m[2]) : undefined;
  return value && value.length > 0 ? [...value, ...rest.slice(1)] : rest;
}

/**
 * True when a literal path word names a supervisor-launch.mjs file of another plugin (FM8): the file exists, and the
 * plugin.json of its plugin folder (`scripts/..`, after links are resolved) has a name that is not guilda. A word
 * that cannot be read, a missing file or a missing manifest counts as the guilda launcher (fail closed).
 */
function otherPluginLauncher(word, cwd) {
  if (OPEN_CHARS.test(word) || base(word) !== LAUNCHER) return false;
  const expanded = word.startsWith('~/') ? path.join(os.homedir(), word.slice(2)) : word;
  if (!path.isAbsolute(expanded) && !cwd) return false;
  try {
    const real = fs.realpathSync(path.resolve(cwd ?? '/', expanded));
    if (!fs.statSync(real).isFile()) return false;
    const manifest = JSON.parse(fs.readFileSync(path.join(path.dirname(real), '..', '.claude-plugin', 'plugin.json'), 'utf8'));
    return typeof manifest?.name === 'string' && manifest.name !== 'guilda';
  } catch {
    return false;
  }
}

/** True when a path (glob-aware) names a directory on disk, or when it cannot be read (fail closed). */
function mayBeDirectory(word, cwd) {
  const expanded = word === '~' || word.startsWith('~/') ? path.join(os.homedir(), word.slice(1)) : word;
  if (isVariable(expanded)) return true;
  const abs = path.resolve(cwd ?? '/', expanded);
  if (!GLOB_CHARS.test(abs)) {
    try {
      return fs.statSync(abs).isDirectory();
    } catch {
      return false;
    }
  }
  if (typeof fs.globSync !== 'function') return true;
  try {
    return fs.globSync(abs).some((p) => fs.statSync(p).isDirectory());
  } catch {
    return true;
  }
}

/**
 * True when a `for NAME in LIST` loop is the only source of NAME and no word of LIST can be the launcher (FM9): each
 * word is a literal or a glob whose base name cannot match supervisor-launch.mjs, or the list is one `$(ls ...)`
 * whose operands name no folder (ls then prints its operands) and cannot match the launcher. NAME must appear as a
 * bare name only in the loop header (no assignment, read, export). Each other form stays open (fail closed).
 */
function forLoopVariableSafe(word, command, cwd) {
  const m = /^\$(?:(\w+)|\{(\w+)\})$/.exec(word);
  if (!m) return false;
  const name = m[1] ?? m[2];
  const bare = command.match(new RegExp(`(?<![\\w\${])${name}(?![\\w}])`, 'g'))?.length ?? 0;
  const loops = [...command.matchAll(new RegExp(`(?:^|[;&|\\n(]|\\s)for\\s+${name}\\s+in\\s+(.*?)\\s*(?:;|\\n)\\s*do(?![\\w-])`, 'gs'))];
  if (loops.length !== 1 || bare !== 1) return false;
  const list = loops[0][1].trim();
  const sub = /^"?\$\((.*)\)"?$/s.exec(list);
  if (sub) {
    const words = splitCommands(sub[1]);
    if (words.length !== 1 || words[0][0] !== 'ls') return false;
    const ops = words[0].slice(1).filter((w) => !w.startsWith('-'));
    return ops.length > 0 && ops.every((w) => !canBe(w, LAUNCHER) && !mayBeDirectory(w, cwd));
  }
  if (/[$`()]/.test(list)) return false;
  const words = splitCommands(list);
  return words.length === 1 && words[0].every((w) => !canBe(w, LAUNCHER));
}

/**
 * The launcher calls of a shell command: one `{ sub }` for each simple command with a word that is or can expand to
 * `supervisor-launch.mjs` (a command that only names the file is not a call), and for each interpreter call whose
 * script word is a variable (F4). `sub` is the subcommand word after the project folder, or null when it is missing,
 * when the script word is open, or when it or the folder word is a variable or a glob (fail closed).
 */
export function launcherCall(command, cwd = null) {
  const out = [];
  const literals = literalVariables(command);
  for (const words of simpleCommands(command)) {
    const rest = withLiteralProgram(words, literals);
    if (NAMING_ONLY.has(base(rest[0]))) continue;
    // FM10: a lone `$` (the rest of `$((...))` after the split) is the character itself, not a program from a variable.
    if (rest[0] === '$') continue;
    let at = rest.findIndex((w) => base(w) === LAUNCHER && !otherPluginLauncher(w, cwd));
    let open = false;
    if (at < 0) {
      // An open program word, or the open script word of an interpreter, can be the launcher. The base name decides:
      // `${ROOT}/scripts/tick.mjs` is not the launcher; `$S`, `$D/$S` and `scripts/supervisor-*` can be.
      const progs = programPositions(rest).filter((i) => rest[i] !== undefined);
      const launcherWord = (w) => canBe(w, LAUNCHER) && !otherPluginLauncher(w, cwd) && !forLoopVariableSafe(w, command, cwd);
      const prog = progs.find((i) => launcherWord(rest[i]) || INTERPRETERS.test(base(rest[i])));
      if (prog === undefined) continue;
      if (launcherWord(rest[prog])) at = prog;
      else {
        if (rest.includes('--test')) continue; // node --test takes test files, not a script
        const script = rest.findIndex((w, i) => i > prog && !w.startsWith('-'));
        if (script < 0 || !launcherWord(rest[script])) continue;
        at = script;
      }
      open = true;
    }
    const [dir, sub] = rest.slice(at + 1);
    open = open || dir === undefined || sub === undefined || OPEN_CHARS.test(dir) || OPEN_CHARS.test(sub);
    out.push({ sub: open ? null : sub });
  }
  return out;
}

/** True when `git branch` args force, move or delete main or master. */
const branchMovesMain = (args) => args.some((a) => BRANCH_FORCE.test(a)) && args.some((a) => !a.startsWith('-') && isMainName(a));

/** True when checkout, switch or worktree args reset main or master (-B main, -C main, --force-create=main). */
function resetsMain(args) {
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    if (FORCE_CREATE.has(a) && (args[i + 1] === undefined || isMainName(args[i + 1]))) return true;
    if (/^-[BC]./.test(a) && isMainName(a.slice(2))) return true;
    if (a.startsWith('--force-create=') && isMainName(a.slice('--force-create='.length))) return true;
  }
  return false;
}

/** True when the args of a subcommand make it a branch writer (N2). */
function writesBranch(sub, args) {
  if (BRANCH_WRITERS.has(sub)) return true;
  if (sub === 'branch') return args.some((a) => a.startsWith('-') && BRANCH_WRITE.test(a));
  if (sub === 'checkout' || sub === 'switch') return args.some((a) => FORCE_CREATE.has(a) || /^-[BC]./.test(a) || a.startsWith('--force-create='));
  return false;
}

/** True when a `git config` call only reads (N1): one read flag, and no flag or open word besides the read modifiers. */
function configReads(args) {
  if (!args.some((a) => CONFIG_READ.has(a))) return false;
  return args.every((a) => !OPEN_CHARS.test(a) && (!a.startsWith('-') || CONFIG_READ.has(a) || CONFIG_READ_MODS.test(a)));
}

/** The refused action of one git call for the role, or null. `state` holds the folder and the moves before it. */
function gitCall(rest, at, state) {
  let gitCwd = state.cwd;
  let placed = state.placed;
  let i = at + 1;
  while (i < rest.length && rest[i].startsWith('-')) {
    const [opt, inline] = rest[i].startsWith('--') && rest[i].includes('=') ? rest[i].split(/=(.*)/s) : [rest[i]];
    if (opt === '-C') {
      const dir = rest[i + 1];
      if (dir === undefined) return 'git';
      gitCwd = isVariable(dir) || (gitCwd === null && !path.isAbsolute(dir)) ? null : path.resolve(gitCwd ?? path.sep, dir);
      i += 2;
    } else if (opt === '-c' || opt.startsWith('-c') || opt === '--config-env') {
      // N1: each config value on the command line is refused, also one that is not an alias.
      return 'git config';
    } else if (GIT_PLACE_OPTIONS.has(opt)) {
      placed = true;
      i += inline === undefined ? 2 : 1;
    } else if (GIT_PLAIN_OPTIONS.has(opt)) {
      i += 1;
    } else {
      return 'git';
    }
  }
  const sub = rest[i];
  // `xargs git` takes its words from the input: with no subcommand after a wrapper, the call cannot be read.
  if (sub === undefined) return at > 0 ? 'git' : null;
  if (OPEN_CHARS.test(sub)) return 'git';
  const args = rest.slice(i + 1);
  if (!ROLE_GIT.has(sub)) return `git ${sub}`;
  // N1: an external diff program, and a grep that opens the files in a pager program. P1: an output file.
  if (args.includes('--ext-diff')) return `git ${sub}`;
  if (args.some((a) => a === '--output' || a.startsWith('--output='))) return `git ${sub}`;
  if (sub === 'worktree') {
    const hit = worktreeAdd(args, gitCwd, state.projectDir ?? state.cwd);
    if (hit) return hit;
  }
  if (sub === 'grep' && args.some((a) => /^-[A-Za-z]*O/.test(a) || a.startsWith('--open-files-in-pager'))) return 'git grep';
  if (sub === 'tag') return args.length === 0 || TAG_READS.has(args[0]) ? null : 'git tag';
  if (sub === 'stash') return STASH_READS.has(args[0]) ? null : 'git stash';
  if (sub === 'config') return configReads(args) ? null : 'git config';
  if (sub === 'branch' && branchMovesMain(args)) return 'git branch';
  if ((sub === 'checkout' || sub === 'switch' || sub === 'worktree') && resetsMain(args)) return `git ${sub}`;
  if (writesBranch(sub, args)) {
    // N2: only `git -C <literal path> <subcommand> ...`, on a folder on a work/* or task/* branch.
    if (placed || rest[at + 1] !== '-C' || i !== at + 3 || gitCwd === null || OPEN_CHARS.test(rest[at + 2])) return `git ${sub}`;
    return onRoleBranch(gitCwd) ? null : `git ${sub}`;
  }
  const filesOnly = sub === 'restore' || (sub === 'checkout' && args.includes('--'));
  if (filesOnly) {
    // A restore and a `checkout -- <path>` change files: only in a folder on a work/* or task/* branch.
    return !placed && gitCwd !== null && onRoleBranch(gitCwd) ? null : `git ${sub}`;
  }
  if (sub === 'checkout' || sub === 'switch') {
    // A switch, or a checkout with no `--` (a branch, `-` or a detach), moves the checkout of its folder: refused when
    // that folder is on main, master or an unknown branch (the checkout of the user), and when the target is main or
    // master (or an open word) in any folder.
    if (args.some((a) => !a.startsWith('-') && isMainName(a))) return `git ${sub}`;
    if (placed || gitCwd === null) return `git ${sub}`;
    const branch = currentBranch(gitCwd);
    // A detached HEAD (`HEAD`) has no known branch: it counts as unknown.
    if (branch === null || branch === 'HEAD' || MAIN_NAME.test(branch)) return `git ${sub}`;
  }
  return null;
}

/** True when the folder is on a branch of the role: `work/<id>` or `task/<id>` (an allow list). */
function onRoleBranch(dir) {
  const branch = currentBranch(dir);
  return branch !== null && ROLE_BRANCH.test(branch);
}

/** The absolute path of a literal word, from the folder of the call, or null for an open word. */
const literalPath = (word, cwd) => (word === undefined || OPEN_CHARS.test(word) ? null : path.resolve(cwd, word));

/** The real path (symlinks resolved) of a path, or null when it does not exist or cannot be read. */
function realOrNull(p) {
  if (p === null) return null;
  try {
    return fs.realpathSync(p);
  } catch {
    return null;
  }
}

/** The real path of a literal word of the command; null for an open word or a path that does not exist. */
const realWord = (word, cwd) => realOrNull(literalPath(word, cwd));

/** True when `abs` is inside the folder `dir` (not the folder itself). */
const strictlyInside = (abs, dir) => {
  const rel = path.relative(dir, abs);
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
};

/**
 * True when the words are the one `bash` form that the supervisor text teaches (P3): the task-brief script of this
 * plugin, its path resolved from the folder of the call to the plugin root of this file.
 */
const taskBrief = (words, cwd) => {
  if (words[0] !== 'bash') return false;
  const real = realWord(words[1], cwd);
  return real !== null && real === realOrNull(TASK_BRIEF_PATH);
};

/**
 * The refused action of a `node` call of the role (P4), or null: only `node --test <args>`, or
 * `node <plugin root>/scripts/<name>.mjs <args>` with `<name>` on ROLE_SCRIPTS, and no flag that loads or runs other code.
 */
function nodeCall(words, cwd) {
  if (words.some((w) => NODE_CODE_FLAGS.test(w))) return 'node';
  if (words[1] === '--test') {
    // After --test: file words, and only the test flags of TEST_FLAGS (`--run`, `--test-reporter-destination` refused).
    for (let i = 2; i < words.length; i += 1) {
      if (!words[i].startsWith('-')) continue;
      const [name, inline] = words[i].split(/=(.*)/s);
      if (!Object.hasOwn(TEST_FLAGS, name)) return 'node';
      if (TEST_FLAGS[name] && inline === undefined) i += 1;
    }
    return null;
  }
  // Both sides after realpath: a plugin root under a symlink passes; a path that does not exist stays refused.
  const script = realWord(words[1], cwd);
  if (script === null || path.dirname(script) !== realOrNull(PLUGIN_SCRIPTS) || !script.endsWith('.mjs')) return 'node';
  const name = path.basename(script, '.mjs');
  // The launcher is not on ROLE_SCRIPTS: the role may run only `supervisor-launch.mjs <project> status` (start and stop stay refused, R36).
  if (name === 'supervisor-launch') return words.length === 4 && words[3] === 'status' ? null : 'node';
  if (!ROLE_SCRIPTS.includes(name)) return 'node';
  return null;
}

/**
 * The refused action of a `git worktree add` or `remove` of the role (P2), or null (a `move` is refused): the target must be inside
 * `<project>/.guilda/worktrees/` or `<project parent>/<repo>.worktrees/`.
 */
function worktreeAdd(args, gitCwd, projectDir) {
  // A move is refused; a remove follows the rule of an add for its target folder.
  if (args[0] === 'move') return 'git worktree';
  if (args[0] !== 'add' && args[0] !== 'remove') return null;
  let target;
  for (let i = 1; i < args.length; i += 1) {
    if (WORKTREE_VALUE_FLAGS.has(args[i])) i += 1;
    else if (!args[i].startsWith('-')) {
      target = args[i];
      break;
    }
  }
  if (gitCwd === null) return 'git worktree';
  const abs = literalPath(target, gitCwd);
  const project = path.resolve(projectDir);
  const homes = [path.join(project, '.guilda', 'worktrees'), path.join(path.dirname(project), `${path.basename(project)}.worktrees`)];
  return abs !== null && homes.some((h) => strictlyInside(abs, h)) ? null : 'git worktree';
}

/** The programs that a runCommands entry never opens, by base name: their own role rules always apply. */
const RUN_COMMAND_RULED = new Set(['git', 'node', 'find', 'claude']);

/**
 * True when the first word of a simple command is a script path of supervisor.runCommands: the entry (a leading `./`
 * allowed) or its absolute path under the project root. The other words are plain arguments.
 */
function runCommandMatch(words, projectDir) {
  const first = words[0].startsWith('./') ? words[0].slice(2) : words[0];
  return runCommands(projectDir).some(
    (entry) => !RUN_COMMAND_RULED.has(path.basename(entry)) && (first === entry || words[0] === path.join(path.resolve(projectDir), entry)),
  );
}

const MKTEMP_FLAGS = /^-[duqt]+$/;
/** True when the words are `mktemp` with only the flags d, u, q, t and at most one template with no `/`. */
const mktempOk = (words) => {
  const rest = words.slice(1);
  const templates = rest.filter((w) => !w.startsWith('-'));
  return templates.length <= 1 && templates.every((w) => !w.includes('/')) && rest.filter((w) => w.startsWith('-')).every((w) => MKTEMP_FLAGS.test(w));
};

/**
 * The shape refusal of a command of the supervisor role (the allow list, R40), or the words of its one simple command.
 * 1. One simple command: no list, pipe, background, newline, subshell, group, substitution, `$'...'`, process
 *    substitution, here-string, heredoc, and no redirection except `2>&1`.
 * 2. No assignment word, and no shell word (alias, set, export, read, eval, source, ...) as the program.
 * 5. The program word is literal: no variable, glob or brace.
 * 3. The program word is on ROLE_PROGRAMS (or the task-brief form of `bash`).
 * An open word stays possible as an argument.
 */
function roleShape(command, cwd, projectDir = cwd) {
  if (SHAPE_EXPANSIONS.test(command)) return { refused: 'shell syntax' };
  const bare = command.replace(/'[^']*'/g, ' ').replace(/"(?:[^"\\]|\\.)*"/g, ' ').replace(/(^|\s)2>&1(?=\s|$)/g, '$1');
  if (SHAPE_SYNTAX.test(bare)) return { refused: 'shell syntax' };
  const all = splitCommands(command);
  if (all.length !== 1) return { refused: 'shell syntax' };
  const words = all[0].filter((w) => w !== '2>&1');
  if (words.length === 0 || words.some((w) => w === '{' || w === '}')) return { refused: 'shell syntax' };
  if (SHELL_WORDS.has(words[0])) return { refused: 'shell word' };
  if (words.some((w) => ASSIGNMENT.test(w))) return { refused: 'assignment' };
  if (OPEN_CHARS.test(words[0])) return { refused: 'open program word' };
  if (runCommandMatch(words, projectDir)) return { words, runCommand: true };
  if (!ROLE_PROGRAMS.has(words[0]) && !taskBrief(words, cwd)) return { refused: 'program' };
  return { words };
}

/** True when the words are `claude plugin eval ...` with no flag that changes the permissions, tools or plugins. */
const pluginEvalOnly = (words) => words[1] === 'plugin' && words[2] === 'eval' && !words.some((w) => CLAUDE_EVAL_FLAGS.test(w));

/**
 * The action of a command that the supervisor role must not run (R40, A3), or null. The command must have one of the
 * shapes of roleShape. Then (4): `git` follows the role git rules, `find` runs no program and writes no file, and
 * `claude` runs only `claude plugin eval ...`. Else the action of needsUserAction (a council open, a report send).
 */
export function roleAction(command, cwd, projectDir = cwd) {
  const shape = roleShape(command, cwd, projectDir);
  if (shape.refused) return shape.refused;
  const { words } = shape;
  // A command of supervisor.runCommands has its own allow rule; the user items below still apply.
  if (shape.runCommand) return needsUserAction(command, cwd);
  if (words[0] === 'mktemp' && !mktempOk(words)) return 'mktemp';
  if (words[0] === 'git') return gitCall(words, 0, { cwd, placed: false, projectDir });
  if (words[0] === 'find' && words.some((w) => FIND_WRITES.test(w))) return 'find';
  if (words[0] === 'claude' && !pluginEvalOnly(words)) return 'claude';
  if (words[0] === 'node') {
    const hit = nodeCall(words, cwd);
    if (hit) return hit;
  }
  return needsUserAction(command, cwd);
}

const ROLE_ONE = 'R40: under the supervisor run, run one simple command per Bash call';
const ROLE_PROGRAMS_TEXT = 'a program from the allow list (node, git, ls, cat, pwd, echo, grep, head, tail, wc, diff, mkdir, find, mktemp)';
const ROLE_REASONS = {
  'shell syntax': `${ROLE_ONE} with ${ROLE_PROGRAMS_TEXT}; no ; && | $( or redirection except 2>&1; use git -C <worktree>.`,
  'shell word': `${ROLE_ONE} with ${ROLE_PROGRAMS_TEXT}; shell words (set, export, eval, source) are not allowed.`,
  assignment: `${ROLE_ONE} with ${ROLE_PROGRAMS_TEXT}; no VAR=value word; pass the value as an argument.`,
  'open program word': `${ROLE_ONE} with ${ROLE_PROGRAMS_TEXT}; the program word must be literal, with no variable, glob or brace.`,
  program: `${ROLE_ONE} with ${ROLE_PROGRAMS_TEXT}; this program is not on the list of the run; the Architect can add the path of a project script to supervisor.runCommands in .guilda/config.json.`,
  mktemp: 'R40: under the supervisor run, mktemp takes only the flags -d, -u, -q, -t and one template with no /.',
  find: 'R40: under the supervisor run, find may not run a program or write a file (no -exec, -delete, -fprint).',
  claude: 'R40: under the supervisor run, claude runs only "claude plugin eval ..." with no permission, tool or plugin flag.',
  node: 'R40: under the supervisor run, node runs only "node --test <files>" or a script of the plugin scripts folder. Use no flag that loads or runs other code.',
};
const ROLE_GIT_REASON =
  'R40: under the supervisor run, this git call is not allowed. The role runs one read git call or one git call of the role rules per Bash call, with git -C <worktree>.';

/** The deny reason for a refusal class of roleAction (R40): short, names the rule and what to do. */
export function roleReason(action) {
  if (action === 'git diff') return `${ROLE_GIT_REASON} git diff --output writes a file: print the diff to stdout, or use the review-package script.`;
  return ROLE_REASONS[action] ?? ROLE_GIT_REASON;
}
