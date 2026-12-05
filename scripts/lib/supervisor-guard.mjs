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
// The subcommands that write to the branch of the folder (N2): they pass only in the one form
// `git -C <literal path> <subcommand> ...`, and only when that folder is not on main, master or an unknown branch.
const BRANCH_WRITERS = new Set(['merge', 'commit', 'reset']);
// The `git config` flags that only read (N1); a config call needs one of READ and only flags of READ_MODS besides.
const CONFIG_READ = new Set(['--get', '--get-all', '--list', '-l', '--get-regexp']);
const CONFIG_READ_MODS = /^(?:--show-origin|--show-scope|--global|--local|--system|--worktree|--file(?:=.*)?|-f|--null|-z|--name-only|--includes|--no-includes|--type(?:=.*)?|--bool|--int|--default(?:=.*)?)$/;
// `git branch` flags that only read; each other flag writes (N2).
const BRANCH_WRITE = /^(?:--force|--move|--delete|--copy|--set-upstream-to(?:=.*)?|--unset-upstream|--edit-description|--track(?:=.*)?|--no-track|-[A-Za-z]*[fMDmdCcut][A-Za-z]*)$/;
// M1, M2: a GIT_* assignment, and an assignment whose value is or ends in a program of the role checks.
const GIT_ASSIGN = /^GIT_\w*=/;
const PROGRAM_VALUE = /^[A-Za-z_]\w*=(?:.*\/)?(?:git|claude|gh)(?:\.exe)?$/;
const FIND_EXEC = new Set(['-exec', '-execdir', '-ok', '-okdir']);
// The branches of the role (N2 notes): a branch writer, a restore and a file checkout need one of them.
const ROLE_BRANCH = /^(?:work|task)\//;
// A command substitution (N3), and the shell syntax that makes more than one command or a subshell (N2).
const SUBSTITUTION = /\$\(|`/;
const SHELL_SYNTAX = /[;&|()`<>\n]/;
// Program words that are shell syntax, not a program (N3).
const SYNTAX_WORDS = new Set(['[', '[[', ']]', '{', '}', '!']);
// A claude binary under its versions folder, or the claude package (N4).
const CLAUDE_PATH = /(?:^|\/)claude\/versions\/|@anthropic-ai\/claude-code/;
const PACKAGE_RUNNERS = new Set(['npx', 'bunx', 'pnpx']);
const PACKAGE_RUNNER_SUBS = { pnpm: ['dlx', 'exec'], yarn: ['dlx', 'exec'], npm: ['exec', 'x'], bun: ['x'] };
const STASH_READS = new Set(['list', 'show']);
// Git global options that change nothing of the repository or the config.
const GIT_PLAIN_OPTIONS = new Set(['--no-pager', '-P', '-p', '--paginate', '--no-optional-locks', '--literal-pathspecs', '--glob-pathspecs', '--noglob-pathspecs', '--icase-pathspecs', '--no-replace-objects']);
// Git options and env names that move the repository or the work tree: the branch is then unknown (F2).
const GIT_PLACE_OPTIONS = new Set(['--git-dir', '--work-tree']);
const GIT_PLACE_ENV = /GIT_(?:DIR|WORK_TREE|COMMON_DIR|NAMESPACE|INDEX_FILE)\b/;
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

/**
 * True when a shell command resets the env of a program (N4): `env -i`, `env -`, `env --ignore-environment`, or
 * `exec -c`. A reset env drops GUILDA_ROLE for the child. Refused for an agent and for the supervisor role.
 */
export function resetsEnv(command) {
  return simpleCommands(command).some((rest) => rest.some((w, i) => {
    const name = base(w);
    if (name !== 'env' && name !== 'exec') return false;
    for (let j = i + 1; j < rest.length && rest[j].startsWith('-'); j += 1) {
      const f = rest[j];
      if (name === 'env' && (f === '-' || f === '--ignore-environment' || /^-[A-Za-z0-9]*i/.test(f))) return true;
      if (name === 'exec' && /^-[a-z]*c/.test(f)) return true;
    }
    return name === 'env' && rest[i + 1] === '-';
  }));
}

/** The text with the content of each quoted string taken out (a single-quoted text is literal for the shell). */
const unquoted = (text) => text.replace(/'[^']*'/g, "''").replace(/"(?:[^"\\]|\\.)*"/g, (m) => (/[`$]\(|`/.test(m) ? m : '""'));

/**
 * True when a simple command of a shell text has an open program word: a variable, a glob or a brace, or when the
 * text has a command substitution (`$(...)` or a backtick), which can make any program word (N3).
 */
function openProgram(command) {
  if (SUBSTITUTION.test(unquoted(command))) return true;
  return simpleCommands(command).some((rest) =>
    programPositions(rest).some((i) => rest[i] !== undefined && !SYNTAX_WORDS.has(rest[i]) && OPEN_CHARS.test(rest[i])));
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

/** True when a simple command is exactly `claude plugin eval ...`: the literal program word, then `plugin eval`. */
const pluginEval = (rest) => rest[0] === CLAUDE && rest[1] === 'plugin' && rest[2] === 'eval';

/**
 * True when a shell command starts `claude` in any form other than `claude plugin eval ...` (F5, R3). Refused for
 * the supervisor role only. A child `claude plugin eval` keeps GUILDA_ROLE, because the role cannot reset its env.
 */
export function startsClaude(command) {
  return simpleCommands(command).some((rest) => claudeAt(rest) >= 0 && !pluginEval(rest));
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
  const state = { cwd: cwd0, moved: false, placed: GIT_PLACE_ENV.test(command), only: onlyGitC(command, cwd0) };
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

/**
 * The folder of the one allowed form of a branch writer (N2), or null: the whole command is one simple command
 * `git -C <literal path> <subcommand> ...`, with no prefix, no cd, no list, no pipe, no subshell and no `bash -c`.
 */
function onlyGitC(command, cwd0) {
  if (GIT_PLACE_ENV.test(command) || SHELL_SYNTAX.test(unquoted(command))) return null;
  const all = splitCommands(command);
  if (all.length !== 1) return null;
  const w = all[0];
  if (w.length < 4 || !/^git(?:\.exe)?$/.test(base(w[0])) || w[1] !== '-C' || OPEN_CHARS.test(w[2]) || w[3].startsWith('-')) return null;
  return path.resolve(cwd0, w[2].replace(/^~(?=\/|$)/, os.homedir()));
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
  // N1: an external diff program, and a grep that opens the files in a pager program.
  if (args.includes('--ext-diff')) return `git ${sub}`;
  if (sub === 'grep' && args.some((a) => /^-[A-Za-z]*O/.test(a) || a.startsWith('--open-files-in-pager'))) return 'git grep';
  if (sub === 'tag') return args.length === 0 || TAG_READS.has(args[0]) ? null : 'git tag';
  if (sub === 'stash') return STASH_READS.has(args[0]) ? null : 'git stash';
  if (sub === 'config') return configReads(args) ? null : 'git config';
  if (sub === 'branch' && branchMovesMain(args)) return 'git branch';
  if ((sub === 'checkout' || sub === 'switch' || sub === 'worktree') && resetsMain(args)) return `git ${sub}`;
  if (writesBranch(sub, args)) {
    // N2: only `git -C <literal path> <subcommand> ...` as the whole command, on a folder on a work/* or task/* branch.
    if (placed || state.moved || state.only === null || at !== 0 || i !== 3) return `git ${sub}`;
    return onRoleBranch(state.only) ? null : `git ${sub}`;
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
    state.moved = true;
  }
  return null;
}

/** True when the folder is on a branch of the role: `work/<id>` or `task/<id>` (an allow list). */
function onRoleBranch(dir) {
  const branch = currentBranch(dir);
  return branch !== null && ROLE_BRANCH.test(branch);
}

/** The raw words of each simple command of a shell text (with its prefix), and of each inner text (depth 8). */
function rawCommands(command, depth = 0, out = []) {
  if (depth > MAX_DEPTH) return out;
  for (const words of splitCommands(command)) {
    out.push(words);
    const inner = innerText(stripPrefix(words).rest);
    if (inner !== null) rawCommands(inner, depth + 1, out);
  }
  return out;
}

/**
 * The shell action that the role must not run (M1, M2, M3), or null: a GIT_* assignment, an `export` or `env` word,
 * an open word after a wrapper or after `find -exec`, an assignment whose value is or ends in git, claude or gh, and
 * a `gh` word. A command that only names a word (echo, grep, git) is not read for `export`, `env` and `gh`.
 */
function roleShellAction(command) {
  for (const words of rawCommands(command)) {
    if (words.some((w) => GIT_ASSIGN.test(w))) return 'git env';
    if (words.some((w) => PROGRAM_VALUE.test(w))) return 'program assignment';
    const { rest } = stripPrefix(words);
    if (rest.length === 0) continue;
    const naming = NAMING_ONLY.has(base(rest[0]));
    if (!naming && rest.some((w) => base(w) === 'export' || base(w) === 'env')) return 'env';
    if (!naming && rest.some((w) => base(w) === 'gh')) return 'gh';
    const from = rest.findIndex((w) => WRAPPERS.has(base(w)) || FIND_EXEC.has(w));
    if (from >= 0 && rest.slice(from + 1).some((w) => OPEN_CHARS.test(w))) return 'open word after a wrapper';
  }
  return null;
}

/**
 * The action of a command that the supervisor role must not run (R40, A3): a git action of roleGitAction (a tag
 * write, a push, a merge on main or master, a subcommand off the role list, an alias), else the action of
 * needsUserAction (a publish, a council open), or null.
 */
export function roleAction(command, cwd) {
  // N3: an open program word (a variable, a glob, a brace or a command substitution) can run any program.
  if (openProgram(command)) return 'open program word';
  const shell = roleShellAction(command);
  if (shell) return shell;
  return roleGitAction(command, cwd) ?? needsUserAction(command, cwd);
}
