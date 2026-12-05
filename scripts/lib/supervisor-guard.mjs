// The R36 law and the role part of the R40 law (0.5.1 F5, A3).
// R36: no Bash command starts `claude` with the agent guilda:supervisor; only the launcher starts the supervisor. An
// agent and the supervisor run start no `claude` at all, set no GUILDA_ROLE, and call no launcher `start` or `stop`.
// The launcher sets the env role `supervisor` for its run. The hook reads the role from its own env, never from the
// command text, so a command that sets GUILDA_ROLE changes nothing (the model cannot change the env of the hook).
// R40 for the role: git runs only the subcommands of ROLE_GIT (deny by default), and a merge only off main and master.
// Each check reads the text and refuses when it is unsure (an open word: a glob, a brace or a variable).
// Stated limit (docs/SECURITY.md, "Supervisor role limits"): an interpreter (node -e, python3 -c) and a script file
// that the Write tool made can run any program, so this text check does not see them.
import os from 'node:os';
import path from 'node:path';
import { splitCommands, stripPrefix, isVariable } from './git-command.mjs';
import { needsUserAction, currentBranch } from './away.mjs';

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
// The subcommands that write to the branch of the folder: refused on main, master or an unknown branch.
const BRANCH_WRITERS = new Set(['merge', 'commit', 'reset']);
const STASH_READS = new Set(['list', 'show']);
// Git global options that change nothing of the repository or the config.
const GIT_PLAIN_OPTIONS = new Set(['--no-pager', '-P', '-p', '--paginate', '--no-optional-locks', '--literal-pathspecs', '--glob-pathspecs', '--noglob-pathspecs', '--icase-pathspecs', '--no-replace-objects']);
// Git options and env names that move the repository or the work tree: the branch is then unknown (F2).
const GIT_PLACE_OPTIONS = new Set(['--git-dir', '--work-tree']);
const GIT_PLACE_ENV = /GIT_(?:DIR|WORK_TREE|COMMON_DIR|NAMESPACE|INDEX_FILE)\b/;
// Config keys that define a command: an alias, or an include that can bring one (F3).
const COMMAND_KEYS = /^(?:alias|include|includeif)(?:\.|$)/i;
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
  const literal = rest.findIndex((w) => base(w) === CLAUDE);
  if (literal >= 0) return literal;
  return programPositions(rest).find((i) => rest[i] !== undefined && canBe(rest[i], CLAUDE)) ?? -1;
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

/** True when a shell command starts `claude` in any form (F5). Refused for an agent and for the supervisor role. */
export function startsClaude(command) {
  return simpleCommands(command).some((rest) => claudeAt(rest) >= 0);
}

/**
 * True when a shell command sets, exports or removes GUILDA_ROLE (F5): an assignment, `export`, `unset`, `env -u`,
 * `--unset`. Refused for an agent and for the supervisor role. A command that only names it (grep) passes.
 */
export function setsRole(command) {
  const t = command.replace(/['"\\]/g, '');
  return /GUILDA_ROLE\s*\+?=/.test(t)
    || /(?:^|[\s;&|(`])(?:export|unset|declare|typeset|readonly|local)\b[^;&|\n]*GUILDA_ROLE/.test(t)
    || /(?:^|\s)(?:-u|--unset)(?:\s*|=)GUILDA_ROLE/.test(t);
}

/**
 * The launcher calls of a shell command: one `{ sub }` for each simple command with a word that is or can expand to
 * `supervisor-launch.mjs` (a command that only names the file is not a call), and for each interpreter call whose
 * script word is a variable (F4). `sub` is the subcommand word after the project folder, or null when it is missing,
 * when the script word is open, or when it or the folder word is a variable or a glob (fail closed).
 */
export function launcherCall(command) {
  const out = [];
  for (const rest of simpleCommands(command)) {
    if (NAMING_ONLY.has(base(rest[0]))) continue;
    let at = rest.findIndex((w) => base(w) === LAUNCHER);
    let open = false;
    if (at < 0) {
      // An open program word, or the open script word of an interpreter, can be the launcher. The base name decides:
      // `${ROOT}/scripts/tick.mjs` is not the launcher; `$S`, `$D/$S` and `scripts/supervisor-*` can be.
      const progs = programPositions(rest).filter((i) => rest[i] !== undefined);
      const prog = progs.find((i) => canBe(rest[i], LAUNCHER) || INTERPRETERS.test(base(rest[i])));
      if (prog === undefined) continue;
      if (canBe(rest[prog], LAUNCHER)) at = prog;
      else {
        if (rest.includes('--test')) continue; // node --test takes test files, not a script
        const script = rest.findIndex((w, i) => i > prog && !w.startsWith('-'));
        if (script < 0 || !canBe(rest[script], LAUNCHER)) continue;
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

/**
 * The git action of a command that the supervisor role must not run (F1, F2, F3), or null. Git is found at any word
 * position. The branch of a merge is unknown, and counts as main, after a variable `cd`, with GIT_DIR or a
 * `--git-dir`/`--work-tree` option, or after a `git checkout` or `git switch` earlier in the same command.
 */
function roleGitAction(command, cwd0) {
  const state = { cwd: cwd0, moved: false, placed: GIT_PLACE_ENV.test(command) };
  const visit = (text, depth) => {
    if (depth > MAX_DEPTH) return 'git';
    for (const words of splitCommands(text)) {
      const { rest } = stripPrefix(words);
      const inner = innerText(rest);
      if (inner !== null) {
        const hit = visit(inner, depth + 1);
        if (hit) return hit;
      }
      if (rest.length === 0) continue;
      const name = base(rest[0]);
      if (name === 'cd' || name === 'pushd') {
        const target = rest.slice(1).find((w) => !w.startsWith('-'));
        if (target === undefined) state.cwd = os.homedir();
        else if (isVariable(target) || state.cwd === null) state.cwd = path.isAbsolute(target) && !isVariable(target) ? target : null;
        else state.cwd = path.resolve(state.cwd, target.replace(/^~(?=\/|$)/, os.homedir()));
        continue;
      }
      if (name === 'popd') {
        state.cwd = null;
        continue;
      }
      const at = rest.findIndex((w) => /^git(?:\.exe)?$/.test(base(w)));
      if (at < 0 || (at > 0 && NAMING_ONLY.has(name))) continue;
      const hit = gitCall(rest, at, state);
      if (hit) return hit;
    }
    return null;
  };
  return visit(command, 0);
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
    } else if (opt === '-c') {
      const pair = rest[i + 1];
      if (pair === undefined || isVariable(pair) || COMMAND_KEYS.test(pair)) return 'git config alias';
      i += 2;
    } else if (opt === '--config-env') {
      return 'git config alias';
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
  if (sub === 'tag') return args.length === 0 || TAG_READS.has(args[0]) ? null : 'git tag';
  if (sub === 'stash') return STASH_READS.has(args[0]) ? null : 'git stash';
  if (sub === 'config') return args.some((a) => isVariable(a) || COMMAND_KEYS.test(a)) ? 'git config alias' : null;
  if (sub === 'branch') return branchMovesMain(args) ? 'git branch' : null;
  if (sub === 'checkout' || sub === 'switch' || sub === 'worktree') {
    if (resetsMain(args)) return `git ${sub}`;
    if (sub !== 'worktree') state.moved = true;
    return null;
  }
  if (BRANCH_WRITERS.has(sub)) {
    if (placed || state.moved || gitCwd === null) return `git ${sub}`;
    const branch = currentBranch(gitCwd);
    return branch === null || MAIN_NAME.test(branch) ? `git ${sub}` : null;
  }
  return null;
}

/**
 * The action of a command that the supervisor role must not run (R40, A3): a git action of roleGitAction (a tag
 * write, a push, a merge on main or master, a subcommand off the role list, an alias), else the action of
 * needsUserAction (a publish, a council open), or null.
 */
export function roleAction(command, cwd) {
  return roleGitAction(command, cwd) ?? needsUserAction(command, cwd);
}
