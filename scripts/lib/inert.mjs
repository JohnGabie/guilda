// Inert simple commands (hook false matches, 2026-12-04). A simple command whose first word is a plain program that
// never runs or loads its arguments (grep, echo, head, ...), with no substitution, no heredoc and no write to a file,
// runs nothing that its quoted text names. The quote-free readings of the laws split such quoted text into false
// commands (`grep "a\|queue.mjs"` became the command `queue.mjs`) or false globs (`find -path '*x/*'`). These
// functions take such text out of a command before those readings. The text of a command is kept whole when a pipe
// in it feeds a program that can run its input (`echo 'x' | bash`), and when this reader cannot follow the text.
// Accepted limit, as for a script file made with Write: `| tee FILE` is a safe pipe end, so a script that tee writes
// and a later command runs is not seen.

// The programs that never run, load or source an argument and never write a file that an argument names.
const INERT = new Set([
  'echo', 'printf', 'grep', 'egrep', 'fgrep', 'cat', 'head', 'tail', 'wc', 'ls', 'cut', 'tr', 'uniq', 'nl',
  'basename', 'dirname', 'realpath', 'readlink', 'stat', 'file', 'test', '[', 'true', 'false', 'pwd', 'date',
  'diff', 'cmp', 'jq', 'md5sum', 'sha256sum',
]);
// The programs that can end a pipe of inert commands: they never run their input. sort and awk count only in the
// forms that PIPE_GUARDS allows (FM9): sort with no compress program, awk with a program that runs and writes nothing.
const PIPE_ENDS = new Set([...INERT, 'tee', 'sort', 'awk']);
const PIPE_GUARDS = {
  sort: (text) => !/(?:^|\s)['"]?--comp/.test(text),
  awk: (text) => !/(?:^|\s)['"]?(?:-f|--file|-E|--exec|-i|--include|-l|--load)\b/.test(text) && !/system|getline|ENVIRON|close|fflush|[|>]/.test(text),
};
// find runs a program only with these actions; -fprint and friends write a file.
const FIND_UNSAFE = /^-(?:exec|execdir|ok|okdir|delete|fprint|fprint0|fprintf|fls)$/;
// A text that runs or reads a command: a command or process substitution, a heredoc or here-string, an ANSI-C quote.
const RUNS_TEXT = /\$\(|`|<\(|>\(|<<|\$'/;
// The same without the ANSI-C quote, for the readers that decode it themselves (R38, option `ansi`).
const RUNS_TEXT_ANSI = /\$\(|`|<\(|>\(|<</;
// A sed script that only prints, deletes or substitutes text: no e, w, r or other command that runs or writes (R38).
const SED_ADDR = String.raw`(?:(?:\d+|\$|\/[^\/]*\/)(?:,(?:\d+|\$|\/[^\/]*\/))?)?\s*!?\s*`;
const SED_COMMAND = new RegExp(`^${SED_ADDR}(?:[pdqx]|s(.).*\\1[gIpim0-9]*|y(.).*\\2)$`);
function sedGuard(rest) {
  const words = rest.trim().match(/'[^']*'|"[^"]*"|\S+/g) ?? [];
  let script = null;
  for (const w of words) {
    if (/^-[nEruzs]+$/.test(w) || w === '--quiet' || w === '--silent' || w === '--regexp-extended') continue;
    if (w.startsWith('-')) return false; // -i, -f, -e, --expression, --file: a write, a file or a second script
    script = w;
    break;
  }
  if (script === null) return false;
  return script.replace(/^(['"])([\s\S]*)\1$/, '$2').split(/[;\n]/).every((c) => SED_COMMAND.test(c.trim()));
}
// The git subcommands that only read, stage or record: no word of theirs runs a program (R38, option `git`). A -c
// option, an alias and the options that name a program are refused.
const GIT_SUBS = new Set([
  'status', 'log', 'diff', 'show', 'grep', 'add', 'commit', 'tag', 'branch', 'checkout', 'stash', 'blame', 'ls-files',
  'ls-tree', 'shortlog', 'describe', 'rev-parse', 'rev-list', 'merge-base', 'notes', 'restore', 'reset', 'rm', 'mv',
]);
const GIT_RUNS = /^(?:-c|-O.*|-x|--exec.*|--upload-pack.*|--receive-pack.*|--extcmd.*|--open-files-in-pager.*|--config.*|--git-dir.*|--exec-path.*|!.*)$/;
function gitGuard(text) {
  const words = text.trim().split(/\s+/).slice(1);
  let i = 0;
  while (i < words.length && (words[i] === '--no-pager' || words[i] === '-C' || /^--no-/.test(words[i]))) i += words[i] === '-C' ? 2 : 1;
  if (!GIT_SUBS.has(words[i] ?? '')) return false;
  return !words.some((w) => GIT_RUNS.test(w.replace(/^['"]|['"]$/g, '')) || /^alias\./.test(w) || w.includes('=!'));
}
const PLAIN_FIRST = /^[A-Za-z0-9_.[-]+$/;
// An output redirection and its target. Only a target of /dev/null or a file descriptor (&1, &2) keeps a command inert.
const REDIRECT = /(?:\d*>>?|&>>?|>\|)\s*(&\d+|[^\s;&|]*)/g;

/**
 * The simple commands of a text, split at each separator outside quotes: { start, end, quotes, pipeIn } with the
 * [from, to) range of each quoted region, and pipeIn true when a single `|` (or `|&`) feeds
 * the command. Null when a quote is left open or a backslash ends the text.
 */
function segments(command) {
  const out = [];
  let seg = { start: 0, quotes: [], pipeIn: false };
  let quote = null;
  let from = -1;
  const close = (end, next, pipe) => {
    out.push({ ...seg, end });
    seg = { start: next, quotes: [], pipeIn: pipe };
  };
  for (let i = 0; i < command.length; i += 1) {
    const ch = command[i];
    if (quote === "'") {
      if (ch === "'") {
        seg.quotes.push([from, i + 1]);
        quote = null;
      }
    } else if (quote === '"') {
      if (ch === '\\') i += 1;
      else if (ch === '"') {
        seg.quotes.push([from, i + 1]);
        quote = null;
      }
    } else if (ch === '\\') {
      if (i + 1 >= command.length) return null;
      // A backslash pair is not a quoted region: an escaped glob stays a glob for R38 (`echo cs\?ap` is refused).
      i += 1;
    } else if (ch === "'" || ch === '"') {
      quote = ch;
      from = i;
    } else if (ch === '|') {
      if (command[i + 1] === '|') {
        close(i, i + 2, false);
        i += 1;
      } else if (command[i + 1] === '&') {
        close(i, i + 2, true);
        i += 1;
      } else if (command[i - 1] === '>') {
        // `>|` is a redirection, not a pipe.
      } else close(i, i + 1, true);
    } else if (ch === '&') {
      if (command[i - 1] === '>' || command[i + 1] === '>') continue; // >&2, &> file
      if (command[i + 1] === '&') {
        close(i, i + 2, false);
        i += 1;
      } else close(i, i + 1, false);
    } else if (ch === ';' || ch === '\n') close(i, i + 1, false);
  }
  if (quote !== null) return null;
  out.push({ ...seg, end: command.length });
  return out;
}

/** The segment text with each quoted region taken out, for the reading of its redirections. */
function unquoted(command, seg) {
  let text = '';
  let last = seg.start;
  for (const [a, b] of seg.quotes) {
    text += `${command.slice(last, a)}_`;
    last = b;
  }
  return text + command.slice(last, seg.end);
}

/** True when the segment is an inert simple command. With `find`, find with no run or write action counts. */
function isInert(command, seg, opts = {}, names = INERT) {
  const { find = false } = opts;
  const text = command.slice(seg.start, seg.end);
  if ((opts.ansi ? RUNS_TEXT_ANSI : RUNS_TEXT).test(text)) return false;
  const bare = unquoted(command, seg);
  // With `redirect` a plain file target is allowed: a file that a tool writes is a script file made by a tool (R38 limit).
  for (const m of bare.matchAll(REDIRECT)) if (m[1] !== '/dev/null' && !/^&\d+$/.test(m[1]) && !(opts.redirect === true && /^[\w.\/~+-]+$/.test(m[1]))) return false;
  const words = text.trim().split(/\s+/);
  const first = words[0] ?? '';
  if (!PLAIN_FIRST.test(first)) return false;
  if (first === 'git') return opts.git === true && gitGuard(text);
  // rg runs a program only with --pre or --hostname-bin (R38, option `rg`).
  if (first === 'rg') return opts.rg === true && !/(?:^|\s)['"]?--(?:pre|hostname-bin)\b/.test(text);
  if (first === 'sed') return opts.sed === true && sedGuard(text.trim().slice(first.length));
  if (names.has(first) || (opts.extra ?? []).includes(first)) return !Object.hasOwn(PIPE_GUARDS, first) || PIPE_GUARDS[first](text.trim().slice(first.length));
  return find && first === 'find' && !words.some((w) => FIND_UNSAFE.test(w.replace(/['"\\]/g, '')));
}

/**
 * The inert segments of the command, or null when the command must be read whole: a quote left open, or a pipe that
 * feeds a program that can run its input.
 */
function inertSegments(command, opts) {
  const segs = segments(command);
  if (segs === null) return null;
  for (const s of segs) {
    if (s.pipeIn && !isInert(command, s, opts, PIPE_ENDS)) return null;
  }
  return segs.filter((s) => isInert(command, s, opts));
}

/**
 * The command with each inert simple command replaced by `true` (for a reading that looks for program calls). The
 * separators stay, so the other simple commands keep their places. The command is returned whole when this reader
 * cannot follow it.
 */
export function blankInertCommands(command, opts = {}) {
  if (typeof command !== 'string') return command;
  const segs = inertSegments(command, opts);
  if (segs === null) return command;
  let out = '';
  let last = 0;
  for (const s of segs) {
    out += `${command.slice(last, s.start)} true `;
    last = s.end;
  }
  return out + command.slice(last);
}

/**
 * The command with each quoted region of an inert simple command replaced by `_` (for a
 * reading that looks for globs or write forms in words). The command is returned whole when this reader cannot
 * follow it.
 */
export function blankInertQuotes(command, opts = {}) {
  if (typeof command !== 'string') return command;
  const segs = inertSegments(command, opts);
  if (segs === null) return command;
  const cuts = segs.flatMap((s) => s.quotes).sort((x, y) => x[0] - y[0]);
  if (cuts.length === 0) return command;
  let out = '';
  let last = 0;
  for (const [a, b] of cuts) {
    if (a < last) continue;
    out += `${command.slice(last, a)}_`;
    last = b;
  }
  return out + command.slice(last);
}

/**
 * The segments of a command with their text and a flag `inert`, or null when the command must be read whole (a quote
 * left open, or a pipe that feeds a program that can run its input). The options of isInert apply: `find`, `sed`
 * (a sed script that only prints or substitutes), `git` (a read or record subcommand), `ansi` (a $'...' word is not a
 * run of text), `redirect` (a plain file target of > or >>) and `extra` (more plain programs that run nothing, as which). For R38.
 */
export function readSegments(command, opts = {}) {
  if (typeof command !== 'string') return null;
  const segs = segments(command);
  if (segs === null) return null;
  for (const s of segs) {
    if (s.pipeIn && !isInert(command, s, opts, PIPE_ENDS)) return null;
  }
  return segs.map((s) => ({ ...s, text: command.slice(s.start, s.end), inert: isInert(command, s, opts) }));
}

/** True when each simple command of the text is inert (a pipe through the programs that run no input counts). */
export function isAllInert(command, opts = {}) {
  const segs = readSegments(command, opts);
  return segs !== null && segs.every((s) => s.text.trim() === '' || s.inert);
}
