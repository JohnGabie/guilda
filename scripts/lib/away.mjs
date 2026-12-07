// The away state (D48, 5i): the away file, the R39 read guard and the R40 wait guard.
// The file is `${XDG_STATE_HOME:-~/.local/state}/guilda/s/<project hash>.json`, outside the project. The folder name is
// neutral on purpose: the name `away` told agents what the file holds (lab L5-4).
// Stated limit (5i, as for R32): a path that a variable builds from the parent folder is not seen.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { splitCommands, stripPrefix, isVariable } from './git-command.mjs';
import { projectHash } from './project.mjs';
import { liveClaim, dropCopiedBodies } from './queue-guard.mjs';
import { blankInertCommands } from './inert.mjs';
// A cycle with supervisor-guard.mjs (it uses needsUserAction): each side calls the other only at run time.
import { supervisorRole, roleAction, roleReason } from './supervisor-guard.mjs';

export const NEUTRAL = 'This waits. Go on with the rest.';
export const SCHEMA_VERSION = 1;
const FOLDER_PARTS = ['guilda', 's'];
const FOLDER_TEXT = FOLDER_PARTS.join('/');
const NAME_END = '[A-Za-z0-9_.-]';
const AWAY_SCRIPT = /(?:^|[^A-Za-z0-9_-])away\.mjs(?![A-Za-z0-9_.-])/;
const PATH_FIELDS = ['file_path', 'path', 'notebook_path'];
const NAME_FIELDS = { Glob: ['pattern'], Grep: ['glob'] };
const SEARCH_TOOLS = new Set(['Grep', 'Glob']);
const WALKERS = new Set(['find', 'rg', 'tar', 'tree', 'du', 'fd', 'zip', 'rsync', 'ls']);
const GLOB_CHAR = /[*?[{]/;
const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash']);
const MAIN_BRANCHES = new Set(['main', 'master']);
const BRANCH_MOVERS = new Set(['merge', 'rebase', 'cherry-pick']);
const GIT_VALUE_OPTIONS = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--exec-path', '--super-prefix', '--config-env']);
const ENV_VALUE_OPTIONS = new Set(['-u', '--unset', '-C', '--chdir']);
const MAX_DEPTH = 8;
const GIT_TIMEOUT_MS = 5000;
// F5 (lab HOOK-1): a Bash text that names the away script is refused only when it can run the script. It passes only
// when each simple command starts, with no assignment before it, with a program that reads or names a file, and the
// text has no run form: an interpreter word, a module load, a substitution, a variable, a $'..' word or a glob.
const READERS = new Set(['cat', 'head', 'tail', 'grep', 'egrep', 'fgrep', 'wc', 'diff', 'cmp', 'ls', 'stat', 'file', 'nl',
  'md5sum', 'sha1sum', 'sha256sum', 'readlink', 'realpath', 'basename', 'dirname', 'echo', 'printf', 'cd', 'pwd', 'true', 'git']);
// The git subcommands that read or stage a file, and the git options that run a program or change the config.
const GIT_READERS = new Set(['add', 'diff', 'log', 'show', 'status', 'blame', 'grep', 'ls-files', 'ls-tree', 'cat-file', 'rm', 'mv',
  'commit', 'restore', 'checkout', 'stage', 'shortlog', 'branch', 'rev-parse', 'describe', 'reflog', 'show-ref', 'for-each-ref',
  'merge-base', 'rev-list', 'name-rev']);
const GIT_RUN = /^(?:-c|--config-env|--exec-path|-O|--open-files-in-pager|--ext-diff|--extcmd|-x|--exec|--upload-pack|--receive-pack)/;
const RUN_WORD = /(?:^|[^A-Za-z0-9_.-])(?:(?:node|nodejs|bun|bunx|deno|tsx|ts-node|npx)[\d.-]*|sh|bash|zsh|dash|ksh)(?![A-Za-z0-9_.-])/;
const MODULE_LOAD = /(?:^|[^A-Za-z0-9_])import(?![A-Za-z0-9_])|require\s*\(|--import|--require|--loader/;
const RUN_SIGN = /[$`*?[]|[<>]\(/;

const stateRoot = () => process.env.XDG_STATE_HOME || path.join(os.homedir(), '.local', 'state');

/** The folder of the away files. */
export const awayFolder = () => path.join(stateRoot(), ...FOLDER_PARTS);

/** The away file of a project, or null when the project hash cannot be found. */
export function awayPath(projectDir) {
  const hash = projectHash(projectDir);
  if (typeof hash !== 'string' || !/^[0-9a-f]{16}$/.test(hash)) return null;
  return path.join(awayFolder(), `${hash}.json`);
}

/**
 * Read the away state. For the Architect side only: the hook refuses each other caller (R39).
 * Returns { away: false } when the file does not exist. Fails closed (X9): a file that cannot be read or parsed, or
 * a project with no hash, gives { away: true, since: null, until: null, error: true }.
 */
export function readAway(projectDir) {
  const failed = { away: true, since: null, until: null, error: true };
  const file = awayPath(projectDir);
  if (file === null) return failed;
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (e) {
    return e && e.code === 'ENOENT' ? { away: false } : failed;
  }
  try {
    const data = JSON.parse(text);
    if (!data || typeof data !== 'object' || data.schemaVersion !== SCHEMA_VERSION || typeof data.since !== 'string') return failed;
    return { away: true, since: data.since, until: typeof data.until === 'string' ? data.until : null };
  } catch {
    return failed;
  }
}

/** Write the away file by a temp file and a rename. Returns the state written. */
export function setAway(projectDir, now = new Date()) {
  const file = awayPath(projectDir);
  if (file === null) throw new Error('away: no project hash');
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const state = { schemaVersion: SCHEMA_VERSION, since: now.toISOString(), until: null };
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(state)}\n`, { mode: 0o600 });
  fs.renameSync(tmp, file);
  return state;
}

/** Clear the state: fs.unlinkSync on the one away file of the project. A missing file is a clear state. */
export function clearAway(projectDir) {
  const file = awayPath(projectDir);
  if (file === null) return false;
  try {
    fs.unlinkSync(file);
  } catch (e) {
    if (!e || e.code !== 'ENOENT') throw e;
  }
  return true;
}

// ---- paths ----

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
const formsOf = (abs) => [...new Set([path.resolve(abs), realish(path.resolve(abs))])];
const inside = (abs, dir) => {
  const rel = path.relative(dir, abs);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
};
const inAway = (abs, f) => formsOf(abs).some((a) => formsOf(f).some((d) => inside(a, d)));
const reachesAway = (abs, f) => inAway(abs, f) || formsOf(abs).some((a) => formsOf(f).some((d) => inside(d, a)));

/** A word with ~, $HOME, ${HOME}, $XDG_STATE_HOME put in, as the shell does. */
function expand(word) {
  const home = os.homedir();
  const xdg = stateRoot();
  let w = word
    .replace(/\$\{HOME\}|\$HOME(?![A-Za-z0-9_])/g, home)
    .replace(/\$\{XDG_STATE_HOME\}|\$XDG_STATE_HOME(?![A-Za-z0-9_])/g, xdg);
  if (w === '~' || w.startsWith('~/')) w = path.join(home, w.slice(1));
  return w;
}
/** The part of a word before its first glob character, cut at the last / before it ('' when there is no /). */
function globBase(word) {
  const at = word.search(GLOB_CHAR);
  if (at < 0) return null;
  const cut = word.lastIndexOf('/', at);
  return cut < 0 ? '' : word.slice(0, cut + 1);
}

/** A regular expression for the base name of a word with glob characters (*, ?, [..], {a,b}). */
function globRegex(name) {
  let out = '';
  for (let i = 0; i < name.length; i += 1) {
    const ch = name[i];
    if (ch === '*') out += '.*';
    else if (ch === '?') out += '.';
    else if (ch === '[') {
      const end = name.indexOf(']', i + 1);
      if (end < 0) out += '\\[';
      else {
        out += `[${name.slice(i + 1, end).replace(/^!/, '^').replace(/\\/g, '\\\\')}]`;
        i = end;
      }
    } else if (ch === '{') {
      const end = name.indexOf('}', i + 1);
      if (end < 0) out += '\\{';
      else {
        out += `(?:${name.slice(i + 1, end).split(',').map((a) => globRegex(a)).join('|')})`;
        i = end;
      }
    } else out += ch.replace(/[.+^$()|\\\]}]/g, '\\$&');
  }
  return out;
}

/** True when a word with glob characters in its base name could match the away script (a .mjs path under scripts/). */
function globMayBeAwayScript(word) {
  // FM10: a word that ends with `/` names folders only; the away script is a file.
  if (word.endsWith('/')) return false;
  const name = path.basename(word);
  if (!GLOB_CHAR.test(name)) return false;
  try {
    return new RegExp(`^(?:${globRegex(name)})$`).test('away.mjs');
  } catch {
    return true;
  }
}

const resolveWord = (cwd, w) => {
  const e = expand(w);
  return isVariable(e) ? null : path.resolve(cwd, e);
};

/** True when `text` holds `needle` and the next character does not continue a name. */
function holdsName(text, needle) {
  const re = new RegExp(`${needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?!${NAME_END})`);
  return re.test(text);
}

/** True when a text names the away folder: its name or one of its path forms, in any quoting. */
function textNamesAway(text, f) {
  const t = text.replace(/['"\\]/g, '').replace(/\/{2,}/g, '/');
  if (holdsName(t, FOLDER_TEXT)) return true;
  const ex = t.split(/(\s+|[;&|()<>=`])/).map(expand).join('');
  return formsOf(f).some((d) => holdsName(t, d) || holdsName(ex, d));
}

/**
 * True when each simple command of the text only reads: a program of READERS (git only with a reading subcommand),
 * no assignment before it, and no substitution in the text. A glob in such a text lists files to read; no program
 * of it can run the away script that the glob may name (FM5). Fails closed: an error gives false.
 */
function onlyReads(command) {
  if (/[$`]|[<>]\(/.test(command)) return false;
  try {
    return splitCommands(command).every((words) => {
      const { rest } = stripPrefix(words);
      if (words.length !== rest.length) return false;
      if (rest.length === 0) return true;
      const name = path.basename(rest[0]);
      // FM10: a sed that only prints or substitutes runs no file.
      if (name === 'sed') return sedOnlyEdits(rest);
      return READERS.has(name) && (name !== 'git' || gitOnlyReads(rest));
    });
  } catch {
    return false;
  }
}

/** True when one segment of a glob (no `/`) can match the name `seg`. A leading dot is matched only by a leading dot
 * (the shell rule), unless the text turns on dotglob or GLOBIGNORE, or the segment starts with a brace. */
function segmentMatches(part, seg, dotRule) {
  if (part === seg) return true;
  if (!GLOB_CHAR.test(part)) return false;
  if (dotRule && seg.startsWith('.') && !part.startsWith('.') && !part.startsWith('{')) return false;
  try {
    return new RegExp(`^(?:${globRegex(part)})$`).test(seg);
  } catch {
    return true;
  }
}

/**
 * True when a glob word can name the away folder or a path inside it (FM9). The folder part before the first glob
 * character is the base. The base inside the folder counts. When the folder is below the base, each glob segment
 * after the base is compared with the path from the base to the folder: the glob names the folder or a path inside it
 * only when it has at least as many segments and each one can match. With `walks` (a program that walks down a
 * tree), a glob that names a parent of the folder counts too. A brace with a `/`, a `..` or a `**` segment fails
 * closed to the base rule (any base that holds the folder counts).
 */
function globNamesAway(word, cwd, f, { walks, dotRule }) {
  const gb = globBase(word);
  if (gb === null || isVariable(gb)) return false;
  const gabs = path.resolve(cwd, gb === '' ? '.' : gb);
  if (inAway(gabs, f)) return true;
  const rest = word.slice(gb.length);
  const parts = rest.split('/').filter((p) => p !== '' && p !== '.');
  const unsure = /\{[^}]*\//.test(rest) || parts.some((p) => p === '..' || p.includes('**'));
  for (const a of formsOf(gabs)) {
    for (const d of formsOf(f)) {
      if (!inside(d, a) || a === d) continue;
      if (unsure) return true;
      const need = path.relative(a, d).split(path.sep);
      const n = Math.min(parts.length, need.length);
      if (parts.length < need.length && !walks) continue;
      let match = true;
      for (let i = 0; i < n && match; i += 1) match = segmentMatches(parts[i], need[i], dotRule);
      if (match) return true;
    }
  }
  return false;
}

// FM9: the simple commands whose glob words list files to read. A glob that can name the away script is a run form
// only when some program of the text can run a file: these programs and shell words cannot.
const LOOSE_READERS = new Set([...READERS, 'for', 'in', 'done', 'fi', 'esac', 'read', ':', 'test', '[', 'false', 'uniq', 'cut',
  'tr', 'jq', 'date', 'sleep', 'tree', 'du', 'column', 'pushd', 'popd', 'less', 'more', 'bat', 'od', 'xxd', 'hexdump']);
// The sed options that change no file or program, and the sed scripts that only print or substitute (no e, no w).
const SED_FLAGS = /^(?:-[nErsuzi]+|--quiet|--silent|--in-place|--regexp-extended|--separate|--null-data|--debug|--posix)$/;
const SED_PRINT = /^(?:\d+|\$)(?:,(?:\d+|\$))?p$/;

/** True when a sed script is one print command (`N,Mp`) or one substitution `s/a/b/FLAGS` with no e or w flag. */
function sedScriptSafe(script) {
  const s = script.trim();
  if (SED_PRINT.test(s)) return true;
  if (s[0] !== 's' || s.length < 4) return false;
  const delim = s[1];
  if (/[\sA-Za-z0-9\\]/.test(delim)) return false;
  let parts = 0;
  let i = 2;
  for (; i < s.length && parts < 2; i += 1) {
    if (s[i] === '\\') i += 1;
    else if (s[i] === delim) parts += 1;
  }
  return parts === 2 && /^[gpiIm0-9]*$/.test(s.slice(i));
}

/** True when a sed call only prints or substitutes in the files that it names. */
function sedOnlyEdits(rest) {
  const scripts = [];
  for (let i = 1; i < rest.length; i += 1) {
    const w = rest[i];
    if (w === '-e' || w === '--expression') scripts.push(rest[(i += 1)] ?? '');
    else if (w.startsWith('--expression=')) scripts.push(w.slice('--expression='.length));
    else if (SED_FLAGS.test(w)) continue;
    else if (w.startsWith('-')) return false;
    else if (scripts.length === 0) scripts.push(w);
  }
  return scripts.length > 0 && scripts.every(sedScriptSafe);
}

/** The program of a simple command, after its keywords: true when it can run no file that a word names. */
function looseReader(rest, depth = 0, heredoc = false) {
  if (rest.length === 0) return true;
  const word = rest[0];
  if (word !== '[' && word !== '[[' && /[$`*?[{]/.test(word)) return false;
  const name = path.basename(word);
  if (name === 'git') return gitOnlyReads(rest);
  if (name === 'xargs' && depth === 0) {
    // xargs runs the command after its options with input words as arguments; a replace option can make the input
    // the command word, so it is no reader.
    let i = 1;
    while (i < rest.length && rest[i].startsWith('-')) {
      if (/^(?:-[^-]*[IiJ]|--replace)/.test(rest[i])) return false;
      i += /^-[nPLsEda]$/.test(rest[i]) ? 2 : 1;
    }
    return looseReader(rest.slice(i), depth + 1);
  }
  if (name === 'sed') return sedOnlyEdits(rest);
  // FM10: `node --check FILE` only parses. `python3 -` reads its script from a here-document (its own stdin) and
  // names no file in its arguments, so no glob of the text can reach it.
  if (/^(?:node|nodejs)[\d.-]*$/.test(name)) return /^(?:--check|-c)$/.test(rest[1] ?? '') && !rest.slice(2).some((w) => w.startsWith('-'));
  if (/^python[\d.]*$/.test(name)) return depth === 0 && heredoc && rest.length === 2 && rest[1] === '-';
  if (name === 'find') return !rest.some((w) => /^-(?:exec|execdir|ok|okdir)$/.test(w));
  if (name === 'rg') return !rest.some((w) => /^--(?:pre|pre-glob|hostname-bin)(?:=|$)/.test(w));
  if (name === 'sort') return !rest.some((w) => /^--comp/.test(w));
  return LOOSE_READERS.has(name);
}

/** The texts of the substitutions of a command: $( ), <( ), >( ) and backticks, read by depth of parentheses. */
function substitutions(command) {
  const out = [];
  for (let i = 0; i < command.length; i += 1) {
    if (command[i] === '`') {
      const end = command.indexOf('`', i + 1);
      if (end < 0) return null;
      out.push(command.slice(i + 1, end));
      i = end;
    } else if ('$<>'.includes(command[i]) && command[i + 1] === '(') {
      let depth = 0;
      let j = i + 1;
      for (; j < command.length; j += 1) {
        if (command[j] === '(') depth += 1;
        else if (command[j] === ')' && (depth -= 1) === 0) break;
      }
      if (j >= command.length) return null;
      out.push(command.slice(i + 2, j));
    }
  }
  return out;
}

/**
 * FM9: true when no program of the text can run a file that a glob names: each simple command (also inside a
 * substitution) is an assignment only, or starts with a loose reader with no assignment before it, and no glob that
 * can name the away script sits inside a substitution (its output then becomes words of the outer command).
 * Fails closed: an error gives false.
 */
function looseOnlyReads(command) {
  try {
    const subs = substitutions(command);
    if (subs === null) return false;
    const heredoc = /<<-?\s*['"\\]?\w|<<<\s*\S/.test(command);
    // A quoted glob in a substitution is a pattern of its program (find -path '*/x/*'), not a file list of the shell.
    const unquotedText = (s) => s.replace(/'[^']*'|"(?:[^"\\]|\\.)*"/g, '_');
    if (subs.some((s) => splitCommands(unquotedText(s)).some((words) => words.some((w) => globMayBeAwayScript(expand(w)))))) return false;
    return splitCommands(command).every((words) => {
      const { rest } = stripPrefix(words);
      if (rest.length === 0) return true;
      if (words.length !== rest.length && words.slice(0, words.length - rest.length).some((w) => /^[A-Za-z_][A-Za-z0-9_]*=/.test(w))) return false;
      return looseReader(rest, 0, heredoc);
    });
  } catch {
    return false;
  }
}

// The walker options that take a value: the value is no folder (rg -g GLOB, fd -e EXT).
const WALKER_VALUES = {
  rg: new Set(['-g', '--glob', '--iglob', '-t', '--type', '-T', '--type-not', '-e', '--regexp', '-f', '--file', '-A', '--after-context',
    '-B', '--before-context', '-C', '--context', '-m', '--max-count', '-M', '--max-columns', '-d', '--max-depth', '-j', '--threads',
    '-r', '--replace', '-E', '--encoding', '--type-add', '--sort', '--sortr', '--color', '--colors', '--context-separator',
    '--path-separator', '--max-filesize', '--engine']),
  fd: new Set(['-e', '--extension', '-t', '--type', '-E', '--exclude', '-d', '--max-depth', '--min-depth', '--exact-depth', '-S', '--size',
    '--changed-within', '--changed-before', '-o', '--owner', '-j', '--threads', '--max-results', '-c', '--color', '--path-separator']),
};

/**
 * The folder operands of a walker (FM9): for find, the start points before the first expression word; for rg and fd,
 * the words after the pattern, with the values of their known options left out; else each word that is no option.
 */
export function walkerOperands(name, args) {
  if (name === 'find') {
    let i = 0;
    while (i < args.length && (/^-[HLP]$/.test(args[i]) || /^-O\d$/.test(args[i]))) i += 1;
    if (args[i] === '-D') i += 2;
    const out = [];
    for (; i < args.length && !/^[-(!)]/.test(args[i]); i += 1) out.push(args[i]);
    return out;
  }
  const values = WALKER_VALUES[name];
  if (!values) return args.filter((a) => !a.startsWith('-'));
  let pattern = !(name === 'rg' && args.some((a) => /^(?:-e|-f|--regexp|--file)(?:=|$)/.test(a) || /^-e./.test(a)));
  const out = [];
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    if (a === '--') continue;
    if (a.startsWith('-')) {
      if (values.has(a)) i += 1;
    } else if (pattern) pattern = false;
    else out.push(a);
  }
  return out;
}

// R39 (find walk): a find that only lists names that no file or folder of the away state can have.
const NAME_HEX = '0123456789abcdef';
const NAME_DIGITS = '0123456789';
const MAX_PID_DIGITS = 10;
const MAX_BRACE_FORMS = 64;
// Each name of the away state, one string of allowed characters for each position.
const AWAY_NAME_TEMPLATES = (() => {
  const lit = (t) => [...t];
  const hash = Array.from({ length: 16 }, () => NAME_HEX);
  const out = [lit(FOLDER_PARTS[0]), lit(FOLDER_PARTS[1]), [...hash, ...lit('.json')]];
  for (let n = 1; n <= MAX_PID_DIGITS; n += 1) out.push([...hash, ...lit('.json.'), ...Array.from({ length: n }, () => NAME_DIGITS), ...lit('.tmp')]);
  return out;
})();

/** The tokens of a find name pattern, or null when a token cannot be read (the caller fails closed). */
function nameTokens(p) {
  const out = [];
  for (let i = 0; i < p.length; i += 1) {
    const ch = p[i];
    if (ch === '*') out.push({ star: true });
    else if (ch === '?') out.push({ test: () => true });
    else if (ch === '[') {
      let j = i + 1;
      const neg = p[j] === '!' || p[j] === '^';
      if (neg) j += 1;
      const from = j;
      if (p[j] === ']') j += 1;
      while (j < p.length && p[j] !== ']') j += 1;
      if (j >= p.length) out.push({ test: (c) => c === '[' });
      else {
        const body = p.slice(from, j);
        if (body.includes('[')) return null;
        const inSet = (c) => {
          for (let k = 0; k < body.length; k += 1) {
            if (body[k + 1] === '-' && k + 2 < body.length) {
              if (c >= body[k] && c <= body[k + 2]) return true;
              k += 2;
            } else if (body[k] === c) return true;
          }
          return false;
        };
        out.push({ test: neg ? (c) => !inSet(c) : inSet });
        i = j;
      }
    } else out.push({ test: (c) => c === ch });
  }
  return out;
}

/** The brace forms of a pattern (the shell may expand them before find runs); null when there are too many. */
function braceForms(p, budget = { n: MAX_BRACE_FORMS }) {
  const open = p.indexOf('{');
  if (open < 0) return [p];
  let depth = 0;
  let close = -1;
  const commas = [];
  for (let i = open; i < p.length; i += 1) {
    if (p[i] === '{') depth += 1;
    else if (p[i] === '}') {
      depth -= 1;
      if (depth === 0) {
        close = i;
        break;
      }
    } else if (p[i] === ',' && depth === 1) commas.push(i);
  }
  if (close < 0 || commas.length === 0) return [p];
  const cuts = [open, ...commas, close];
  const out = [];
  const rests = braceForms(p.slice(close + 1), budget);
  if (rests === null) return null;
  for (let k = 0; k + 1 < cuts.length; k += 1) {
    const mids = braceForms(p.slice(cuts[k] + 1, cuts[k + 1]), budget);
    if (mids === null) return null;
    for (const mid of mids) {
      for (const rest of rests) {
        budget.n -= 1;
        if (budget.n < 0) return null;
        out.push(p.slice(0, open) + mid + rest);
      }
    }
  }
  return out;
}

/** True when a find name pattern (case folded) can match the name of a file or folder of the away state. Fails closed. */
function patternMayNameAway(pattern) {
  if (/[\\$`]/.test(pattern)) return true;
  const low = pattern.toLowerCase();
  const forms = braceForms(low);
  if (forms === null) return true;
  return [low, ...forms].some((p) => {
    const toks = nameTokens(p);
    if (toks === null) return true;
    return AWAY_NAME_TEMPLATES.some((tpl) => {
      // row[j]: the tokens so far can match the first j positions of the name
      let row = new Array(tpl.length + 1).fill(false);
      row[0] = true;
      for (const t of toks) {
        const next = new Array(tpl.length + 1).fill(false);
        if (t.star) {
          let seen = false;
          for (let j = 0; j <= tpl.length; j += 1) {
            seen = seen || row[j];
            next[j] = seen;
          }
        } else {
          for (let j = 1; j <= tpl.length; j += 1) next[j] = row[j - 1] && [...tpl[j - 1]].some(t.test);
        }
        row = next;
      }
      return row[tpl.length];
    });
  });
}

const FIND_RUNS_OR_WRITES = /^-(?:exec|execdir|ok|okdir|delete|fprint|fprint0|fprintf|fls|files0-from)$/;
const FIND_HARD_WORDS = /^(?:!|-not|,|\(|\)|\\\(|\\\))$/;

/** The expression of a find call: the words after its options and its start points. */
function findExpression(args) {
  let i = 0;
  while (i < args.length && (/^-[HLP]$/.test(args[i]) || /^-O\d$/.test(args[i]))) i += 1;
  if (args[i] === '-D') i += 2;
  while (i < args.length && !/^[-(!)]/.test(args[i])) i += 1;
  return args.slice(i);
}

/**
 * True when a find call can print only names that are no name of the away state, and runs and writes nothing: no run or
 * write action, no `!`, `-not`, `(` or `,`, and one `-name` or `-iname` that cannot match such a name. One `-o` is read
 * only in the form `TESTS -prune -o TESTS -print`, where the left side prints nothing. Fails closed.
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
  return tail.some((w, i) => (w === '-name' || w === '-iname') && typeof tail[i + 1] === 'string' && !patternMayNameAway(tail[i + 1]));
}

const RECURSIVE_FLAG =/^(?:-[A-Za-z]*[rR][A-Za-z]*|--recursive|--dereference-recursive)$/;

function commandReachesAway(command, cwd0, f, depth = 0) {
  if (depth > MAX_DEPTH) return true;
  let cwd = cwd0;
  const reads = looseOnlyReads(command);
  const dotRule = !/dotglob|GLOBIGNORE/.test(command);
  for (const words of splitCommands(command)) {
    const names = words.map((w) => path.basename(w));
    const sh = names.findIndex((n) => SHELLS.has(n));
    if (names[0] === 'eval' && commandReachesAway(words.slice(1).join(' '), cwd, f, depth + 1)) return true;
    if (sh >= 0) {
      const c = words.findIndex((w, i) => i > sh && /^-[a-z]*c$/.test(w));
      if (c > 0 && words[c + 1] !== undefined && commandReachesAway(words[c + 1], cwd, f, depth + 1)) return true;
    }
    // A program that walks down a tree: a walker, a recursive flag (grep -r, cp -R), or cp and rsync with -a.
    // A walker walks only its folder operands (find start points, rg paths); its patterns and option values are no
    // folders. A recursive flag walks each word.
    const recursive = words.some((w) => RECURSIVE_FLAG.test(w))
      || (names.some((n) => n === 'cp' || n === 'rsync') && words.some((w) => /^(?:-[A-Za-z]*a[A-Za-z]*|--archive)$/.test(w)));
    const operands = new Set(names.flatMap((n, i) => (WALKERS.has(n) && n !== 'ls' ? walkerOperands(n, words.slice(i + 1)) : [])));
    for (const w of words) {
      const walks = recursive || operands.has(w);
      for (const cand of [w, w.replace(/^[A-Za-z_][A-Za-z0-9_]*=/, ''), w.replace(/^-[^=]*=/, '')]) {
        const abs = resolveWord(cwd, cand);
        if (abs !== null && inAway(abs, f)) return true;
        // a word with a glob: a glob that can name the folder, and the script name
        const e = expand(cand);
        if (globBase(e) !== null) {
          if (globNamesAway(e, cwd, f, { walks, dotRule })) return true;
          if (!reads && globMayBeAwayScript(e)) return true;
        }
      }
    }
    for (let i = 0; i < names.length; i += 1) {
      if (!WALKERS.has(names[i])) continue;
      // A plain ls reaches only the folder it names (the word checks above); only ls -R walks down.
      if (names[i] === 'ls' && !words.slice(i + 1).some((a) => /^--rec/.test(a) || /^-[^-]*R/.test(a))) continue;
      const ops = walkerOperands(names[i], words.slice(i + 1));
      // A find that lists only names that the away state cannot have reaches it only by a start point inside it.
      const listsNames = names[i] === 'find' && findNamesOnly(words.slice(i + 1));
      if ((ops.length ? ops : ['.']).some((a) => {
        const e = expand(a);
        if (globBase(e) !== null) return globNamesAway(e, cwd, f, { walks: true, dotRule });
        const abs = resolveWord(cwd, a);
        return abs !== null && (listsNames ? inAway(abs, f) : reachesAway(abs, f));
      })) return true;
    }
    if ((names[0] === 'cd' || names[0] === 'pushd') && words.length > 1) {
      const abs = resolveWord(cwd, words[1]);
      if (abs !== null) cwd = abs;
    }
  }
  return false;
}

/** True when a git call only reads or stages files: no option that runs a program, and a subcommand of GIT_READERS. */
function gitOnlyReads(rest) {
  if (rest.some((w) => GIT_RUN.test(w))) return false;
  let i = 1;
  while (i < rest.length && rest[i].startsWith('-')) {
    if (rest[i] === '-C') i += 2;
    else if (rest[i] === '--no-pager' || rest[i] === '-P') i += 1;
    else return false;
  }
  return GIT_READERS.has(rest[i]);
}

/**
 * True when a Bash text names the away script and can run it (F5): a run form in the text, an assignment before a
 * command, or a simple command whose program is not a reader (an interpreter, a wrapper, the script as the command
 * word). A text that only reads or names the script (cat, grep, git diff) passes. Fails closed: an error refuses.
 */
function runsAwayScript(command) {
  const t = command.replace(/['"\\]/g, '');
  if (!AWAY_SCRIPT.test(t)) return false;
  // FM9: a text where each simple command only reads (no $, no backtick, no assignment, readers only) runs nothing:
  // a glob or a word like `node` in it is a file list or a search pattern.
  if (onlyReads(command)) return false;
  if (RUN_SIGN.test(command) || RUN_WORD.test(t) || MODULE_LOAD.test(t)) return true;
  try {
    return splitCommands(command).some((words) => {
      const { rest } = stripPrefix(words);
      // An assignment before the program can set a program that a reader runs (a pager, LESSOPEN, GIT_*).
      if (words.slice(0, words.length - rest.length).some((w) => /^[A-Za-z_][A-Za-z0-9_]*=/.test(w))) return true;
      if (rest.length === 0) return false;
      const name = path.basename(rest[0]);
      if (!READERS.has(name)) return true;
      return name === 'git' && !gitOnlyReads(rest);
    });
  } catch {
    return true;
  }
}

/** True when a tool call can read the away folder, or runs the away script. */
export function readsAway(toolName, toolInput, cwd) {
  const f = awayFolder();
  if (toolName === 'Bash') {
    const c = toolInput.command;
    if (typeof c !== 'string') return true;
    // The body of a quoted heredoc that cat or tee copies is data, unless the text can run a written file or text (round 2).
    const read = dropCopiedBodies(c);
    return c !== '' && (runsAwayScript(read) || textNamesAway(read, f) || commandReachesAway(read, cwd, f));
  }
  if (!['Read', 'Grep', 'Glob'].includes(toolName)) return false;
  const fields = [...PATH_FIELDS, ...(NAME_FIELDS[toolName] ?? [])];
  const texts = fields.map((k) => toolInput[k]).filter((t) => typeof t === 'string' && t !== '');
  if (texts.some((t) => textNamesAway(t, f))) return true;
  const own = (k) => (typeof toolInput[k] === 'string' && toolInput[k] !== '' ? resolveWord(cwd, toolInput[k]) : null);
  if (PATH_FIELDS.some((k) => own(k) !== null && inAway(own(k), f))) return true;
  if (!SEARCH_TOOLS.has(toolName)) return false;
  let base = own('path') ?? cwd;
  if (toolName === 'Glob' && typeof toolInput.pattern === 'string') {
    const p = expand(toolInput.pattern);
    const at = p.search(GLOB_CHAR);
    const cut = at < 0 ? p.length : p.lastIndexOf('/', at);
    base = path.resolve(base, cut <= 0 ? (p.startsWith('/') ? '/' : '.') : p.slice(0, cut));
  }
  return reachesAway(base, f);
}

// ---- R40: actions that need the user ----

/** The branch of the folder, or null when git cannot read it. */
export function currentBranch(cwd) {
  const r = spawnSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd, encoding: 'utf8', timeout: GIT_TIMEOUT_MS });
  return r.status === 0 ? r.stdout.trim() : null;
}

/** The words after each `env` word and its options and assignments (`env NAME= git push` runs git). */
function skipEnv(words) {
  let rest = words;
  while (rest.length > 0 && path.basename(rest[0]) === 'env') {
    let i = 1;
    while (i < rest.length && (rest[i].startsWith('-') || /^[A-Za-z_]\w*=/.test(rest[i]))) i += ENV_VALUE_OPTIONS.has(rest[i]) ? 2 : 1;
    rest = rest.slice(i);
  }
  return rest;
}

/** The first publish or user action in a command, as a short name, or null. */
export function needsUserAction(command, cwd0, depth = 0) {
  if (depth > MAX_DEPTH) return null;
  let cwd = cwd0;
  // FM9: an inert simple command (cat, grep, ls, echo ... with no substitution, see inert.mjs) only names a script:
  // `grep -n open scripts/council.mjs` is no council open. The text stays whole when a pipe feeds a program that can
  // run its input.
  command = blankInertCommands(command);
  for (const raw of splitCommands(command)) {
    const names = raw.map((w) => path.basename(w));
    if (names[0] === 'eval') {
      const hit = needsUserAction(raw.slice(1).join(' '), cwd, depth + 1);
      if (hit) return hit;
    }
    const sh = names.findIndex((n) => SHELLS.has(n));
    if (sh >= 0) {
      const c = raw.findIndex((w, i) => i > sh && /^-[a-z]*c$/.test(w));
      if (c > 0 && raw[c + 1] !== undefined) {
        const hit = needsUserAction(raw[c + 1], cwd, depth + 1);
        if (hit) return hit;
      }
    }
    // A wrapper (xargs) can take the word `open` from its input: with xargs in the command, an open word anywhere counts.
    if (/(?:^|[^\w-])xargs(?![\w-])/.test(command) && names.includes('council.mjs')) return 'council open';
    for (let i = 0; i < raw.length; i += 1) {
      if (names[i] === 'report-send.mjs') return 'report-send';
      if (names[i] === 'council.mjs' && raw.slice(i + 1).includes('open')) return 'council open';
    }
    const rest = skipEnv(stripPrefix(raw).rest);
    const prog = rest[0] === undefined ? '' : path.basename(rest[0]).replace(/\.exe$/, '');
    if (prog === 'git') {
      let i = 1;
      let gitCwd = cwd;
      while (i < rest.length && rest[i].startsWith('-')) {
        const takes = GIT_VALUE_OPTIONS.has(rest[i]);
        // A -C folder from a variable cannot be read: its branch is unknown, and an unknown branch counts as main (X9).
        if (rest[i] === '-C' && rest[i + 1] !== undefined) {
          const dir = rest[i + 1];
          const known = !isVariable(dir) && (gitCwd !== null || path.isAbsolute(expand(dir)));
          gitCwd = known ? path.resolve(gitCwd ?? path.sep, expand(dir)) : null;
        }
        i += takes ? 2 : 1;
      }
      const sub = rest[i];
      if (sub === 'push') return 'git push';
      if (BRANCH_MOVERS.has(sub)) {
        const branch = gitCwd === null ? null : currentBranch(gitCwd);
        if (branch === null || MAIN_BRANCHES.has(branch)) return `git ${sub}`;
      }
    } else if (prog === 'gh') {
      const args = [];
      for (let i = 1; i < rest.length; i += 1) {
        if (rest[i] === '-R' || rest[i] === '--repo') i += 1;
        else if (!rest[i].startsWith('-')) args.push(rest[i]);
      }
      const pair = `${args[0]} ${args[1]}`;
      if (['pr create', 'release create', 'pr merge'].includes(pair)) return `gh ${pair}`;
    }
    if ((names[0] === 'cd' || names[0] === 'pushd') && raw.length > 1) {
      const abs = resolveWord(cwd, raw[1]);
      if (abs !== null) cwd = abs;
    }
  }
  return null;
}

// ---- who calls ----

/**
 * The Architect side (5i, L4-1 NO-GO): no agent_id, not the session of a live claim, and not the supervisor run of the
 * launcher (env role `supervisor`, 0.5.1 F5 A3).
 */
export function architectSide(projectDir, input, env = process.env) {
  if (!input || typeof input !== 'object') return false;
  if (supervisorRole(env)) return false;
  if (input.agent_id !== undefined && input.agent_id !== null) return false;
  const held = liveClaim(projectDir);
  if (held.error) return false;
  return !(held.claim && held.claim.session === input.session_id);
}

/**
 * The guard of the hook. Returns null to let the call go on, or { refusal, rule, ... }.
 * - R39: a read of the away folder, or a run of the away script, from a caller that is not the Architect side.
 *   Fails closed: an input that cannot be read is refused.
 * - R40: a publish, a council open or a merge to the main branch. A caller that is not the Architect side is refused
 *   in each state. The Architect side is refused while the user is away (or the state cannot be read).
 *   `reason` (for additionalContext) is set only on the Architect side;
 *   `action` names the refused action for the notice to the Architect.
 * - R40 for the supervisor role (env role `supervisor`, 0.5.1 F5 A3): also a tag write (roleAction).
 * The refusal text is neutral and has no rule ID (U5-13); `rule` is for the violation record.
 */
export function awayGuard(projectDir, input, env = process.env) {
  const refuse = (rule, extra = {}) => ({ refusal: NEUTRAL, rule, ...extra });
  if (!input || typeof input !== 'object' || Array.isArray(input) || typeof input.tool_name !== 'string') return refuse('R39');
  const tool = input.tool_name;
  if (!['Bash', 'Read', 'Grep', 'Glob'].includes(tool)) return null;
  const ti = input.tool_input;
  if (!ti || typeof ti !== 'object' || Array.isArray(ti)) return refuse('R39');
  if (tool === 'Bash' && typeof ti.command !== 'string') return refuse('R39');
  const cwd = typeof input.cwd === 'string' && input.cwd !== '' ? input.cwd : projectDir;
  const architect = architectSide(projectDir, input, env);
  if (!architect && readsAway(tool, ti, cwd)) return refuse('R39');
  if (tool !== 'Bash') return null;
  const action = supervisorRole(env) ? roleAction(ti.command, cwd, projectDir) : needsUserAction(ti.command, cwd);
  if (action === null) return null;
  // A caller that is not the Architect side is refused in each state, so the refusal is no sign of the absence.
  // A refusal by the role allow list (not a user item) gets a reason the agent can act on; user items stay neutral.
  if (!architect && supervisorRole(env) && needsUserAction(ti.command, cwd) === null) {
    return { refusal: roleReason(action), rule: 'R40', action, roleShape: true };
  }
  if (!architect) return refuse('R40', { action });
  if (!readAway(projectDir).away) return null;
  return refuse('R40', { action, reason: `R40: the user is away, and ${action} needs the user. Put the decision in held and go on.` });
}
