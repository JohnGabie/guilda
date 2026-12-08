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

// ---- mayRunWrittenText (0.5.3 round 2) ----
// A command that writes a text and runs it in the same command (`echo 'x' > r.sh; sh r.sh`) holds no data: the text
// becomes a program. The data passes of FM10 (R38, R34) apply only when no part of the command can run a written file
// or a text. mayRunWrittenText reads the command with its quotes, its substitutions and its heredocs, and answers
// true when any simple command can run a file or a text, or when this reader is unsure (fail closed).
const SUB_MARK = '\u0001';
const RUN_LIMIT = 200000;
// Programs that can write or move a file but have no option that runs a program, a shell text or a hook (checked against
// each man page, 0.5.3 round 4). Any other program that is not a known runner counts as a runner when the command writes
// a file (it can be a wrapper: `prlimit sh f`). Left out on purpose: tar (-I, --to-command, --checkpoint-action), zip
// (-TT), wget (--use-askpass), install (--strip-program), sort (--compress-program), curl (--ntlm-wb runs a helper).
// Reasons: the shell builtins and file tools (: cd pushd popd mkdir rmdir rm cp mv ln touch truncate mktemp tee sleep
// chown chgrp) only move or write files; export set readonly shift umask exit return break continue only set shell state
// (each checked in bash with an array subscript that holds a substitution: none evaluates it). declare, typeset, local,
// read and unset are NOT here: bash evaluates an array subscript in their operands, so `unset 'a[$(sh r.sh)]'` runs a
// written script (0.5.3 round 5). Any program of that kind counts as a runner when the command writes a file. unzip,
// gzip and gunzip have no run option; the sums, dumps and text filters (sha1sum sha512sum xxd od hexdump rev tac paste
// comm join fold column seq yes) only print; whoami id uname hostname which whereis type du df ps tty only report.
const NO_RUN = new Set([
  ':', 'cd', 'pushd', 'popd', 'mkdir', 'rmdir', 'rm', 'cp', 'mv', 'ln', 'touch', 'truncate', 'mktemp', 'tee', 'sleep',
  'export', 'set', 'readonly', 'shift', 'umask', 'exit', 'return', 'break',
  'continue', 'unzip', 'gzip', 'gunzip', 'chown', 'chgrp', 'sha1sum', 'sha512sum', 'xxd',
  'od', 'hexdump', 'rev', 'tac', 'paste', 'comm', 'join', 'fold', 'column', 'seq', 'yes', 'whoami', 'id', 'uname', 'hostname',
  'which', 'whereis', 'type', 'du', 'df', 'ps', 'tty',
]);
const PLAIN_DELIMITER = /^(-?)[ \t]*(?:'([^'\n]+)'|"([^"\n$`\\]+)"|\\(\w+)|(\w+))(?=[\s;&|()<>]|$)/;
// Programs that run a file, a text or another program that they get.
const RUNNERS = new Set([
  'sh', 'bash', 'zsh', 'dash', 'ksh', 'csh', 'tcsh', 'fish', 'ash', 'rbash', 'source', 'eval', 'exec', 'xargs', 'parallel',
  'make', 'gmake', 'env', 'sudo', 'doas', 'su', 'sg', 'runuser', 'nohup', 'time', 'timeout', 'nice', 'ionice', 'setsid',
  'stdbuf', 'flock', 'watch', 'strace', 'ltrace', 'taskset', 'chrt', 'unshare', 'nsenter', 'chroot', 'script', 'unbuffer',
  'command', 'builtin', 'npx', 'npm', 'yarn', 'pnpm', 'at', 'batch', 'crontab', 'ssh', 'trap', 'alias', 'function', 'coproc',
  'busybox', 'screen', 'docker', 'podman', 'systemd-run', 'bwrap', 'firejail', 'awk', 'gawk', 'mawk', 'nawk',
  'git', 'sed', 'rg', 'find', 'hash', 'enable', 'wait', 'bind', 'compgen', 'complete', 'fc', 'history', 'ex', 'vi', 'vim', 'ed',
]);
const INTERPRETER_NAME = /^(?:python[\d.]*|node(?:js)?|perl[\d.]*|ruby[\d.]*|php[\d.]*|deno|bun|lua[\d.]*|Rscript|tclsh|pwsh|powershell|osascript|jshell|groovy|julia|swift|dotnet-script|ts-node|tsx)$/;
const STATEMENT_WORDS = new Set(['!', '{', '(', 'if', 'then', 'do', 'else', 'elif', 'while', 'until']);
// A process-run API in the body of an interpreter (and the forms that load a file as code).
const PROCESS_API = /\b(?:os\.(?:system|popen|exec\w*|spawn\w*|startfile)|subprocess|pty|commands|child_process|exec\w*|spawn\w*|system|qx|popen\w*|Process|Deno\.run|Bun\.spawn|eval|fork|Kernel|open3|Open3|runpy|importlib|__import__|execfile|Function|IO)\b|\brequire\s*\(\s*['"][./]|\bimport\s*\(|\bimport\s+['"][./]|\bdo\s+['"]/;

const baseName = (w) => w.replace(/['"\\]/g, '').split('/').pop();

/** True when the text of an interpreter body (the program is `name`) can run a process or load a file as code. */
function bodyRuns(text, name) {
  if (PROCESS_API.test(text)) return true;
  // A backtick runs a command in perl, ruby and php; it is a template quote in python and node.
  return !/^(?:python|node|deno|bun|ts-node|tsx)/.test(name) && text.includes('`');
}

/** The first word of the current command, from the flat text that a walk made. */
function receiverOf(flat, segStart) {
  const words = flat.slice(segStart).trim().split(/\s+/).filter((w) => w !== '' && !/^[A-Za-z_]\w*=/.test(w) && !STATEMENT_WORDS.has(w));
  return baseName(words[0] ?? '');
}

/**
 * One walk over a text from `from`: { flat, end, bodies, subs, odd }. `flat` is the text with each heredoc mark and body
 * taken out and each substitution replaced by a mark. `subs` are the walks of the substitutions. `stop` ends the walk
 * at the `)` that closes a `$(`. `plain` reads a text where quotes are not special (an unquoted heredoc body).
 * `odd` is true when this reader cannot follow the text (an open quote, a heredoc word of a form that it does not know).
 */
function walk(text, from, stop = false, plain = false) {
  const r = { flat: '', end: text.length, bodies: [], subs: [], odd: false, closed: false };
  let quote = null;
  let depth = 0;
  let segStart = 0;
  let pending = [];
  const sub = (w) => {
    r.subs.push(w);
    if (w.odd) r.odd = true;
  };
  for (let i = from; i < text.length; i += 1) {
    const ch = text[i];
    if (quote === "'") {
      r.flat += ch;
      if (ch === "'") quote = null;
      continue;
    }
    if (ch === '\\' && i + 1 < text.length) {
      r.flat += ch + text[i + 1];
      i += 1;
      continue;
    }
    if (ch === '`') {
      let j = i + 1;
      while (j < text.length && text[j] !== '`') j += text[j] === '\\' ? 2 : 1;
      if (j >= text.length) {
        r.odd = true;
        break;
      }
      sub(walk(text.slice(i + 1, j), 0));
      r.flat += SUB_MARK;
      i = j;
      continue;
    }
    if (ch === '$' && text[i + 1] === '(') {
      const w = walk(text, i + 2, true);
      if (!w.closed) r.odd = true;
      sub(w);
      r.flat += SUB_MARK;
      i = w.end;
      continue;
    }
    if (quote === '"') {
      r.flat += ch;
      if (ch === '"') quote = null;
      continue;
    }
    if (!plain && (ch === "'" || ch === '"')) {
      quote = ch;
      r.flat += ch;
      continue;
    }
    if (ch === '#' && !plain && (r.flat === '' || /[\s;&|(]$/.test(r.flat))) {
      while (i + 1 < text.length && text[i + 1] !== '\n') i += 1;
      continue;
    }
    if (ch === '<' && text[i + 1] === '<' && text[i + 2] === '<') {
      r.flat += '<<<';
      i += 2;
      continue;
    }
    if (ch === '<' && text[i + 1] === '<' && !plain) {
      const m = PLAIN_DELIMITER.exec(text.slice(i + 2, i + 302));
      const delimiter = m === null ? '' : (m[2] ?? m[3] ?? m[4] ?? m[5]);
      if (m === null || delimiter === '') {
        r.odd = true;
        r.flat += '<<';
        i += 1;
        continue;
      }
      pending.push({ strip: m[1] === '-', delimiter, quoted: m[5] === undefined, receiver: receiverOf(r.flat, segStart) });
      i += 1 + m[0].length;
      r.flat += ' ';
      continue;
    }
    if (ch === '\n' && !plain) {
      r.flat += ch;
      segStart = r.flat.length;
      let at = i + 1;
      for (const doc of pending) {
        let end = text.length;
        let next = text.length;
        let pos = at;
        while (pos < text.length) {
          let eol = text.indexOf('\n', pos);
          if (eol < 0) eol = text.length;
          const line = text.slice(pos, eol);
          if ((doc.strip ? line.replace(/^\t+/, '') : line) === doc.delimiter) {
            end = pos;
            next = Math.min(eol + 1, text.length);
            break;
          }
          pos = eol + 1;
        }
        const body = text.slice(at, end);
        r.bodies.push({ receiver: doc.receiver, text: body });
        // An unquoted body expands $(...) and backticks.
        if (!doc.quoted && /\$\(|`/.test(body)) sub(walk(body, 0, false, true));
        at = next;
      }
      pending = [];
      i = at - 1;
      continue;
    }
    if (ch === ')' && stop) {
      if (depth === 0) {
        r.end = i;
        r.closed = true;
        return r;
      }
      depth -= 1;
    } else if (ch === '(') {
      depth += 1;
    }
    r.flat += ch;
    if (!plain && (ch === ';' || ch === '|' || ch === '(' || ch === ')' || (ch === '&' && text[i - 1] !== '>' && text[i + 1] !== '>'))) segStart = r.flat.length;
  }
  if (quote !== null || stop) r.odd = true;
  return r;
}

const RUN_OPTS = { find: true, sed: true, git: true, ansi: true, redirect: true, extra: ['which', 'whereis', 'type'], rg: true };

/** The words of a simple command, split at the spaces outside quotes; the quotes stay in the words. */
function shellWords(text) {
  const words = [];
  let word = '';
  let quote = null;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quote !== null) {
      word += ch;
      if (ch === quote) quote = null;
      else if (quote === '"' && ch === '\\' && i + 1 < text.length) word += text[++i];
    } else if (ch === '\\' && i + 1 < text.length) {
      word += ch + text[++i];
    } else if (ch === "'" || ch === '"') {
      quote = ch;
      word += ch;
    } else if (/\s/.test(ch)) {
      if (word !== '') words.push(word);
      word = '';
    } else word += ch;
  }
  if (word !== '') words.push(word);
  return words;
}

// The tmux subcommands that run no text. send-keys runs a text only with a word that is no key name.
const TMUX_PLAIN = /^(?:capture-pane|capturep|list-sessions|ls|list-windows|lsw|list-panes|lsp|has-session|has|kill-session|kill-server|kill-pane|kill-window|select-pane|selectp|select-window|selectw|resize-pane|resizep)$/;
/** True when a tmux command (the words after tmux) can type or run a text. */
function tmuxRuns(args) {
  let i = 0;
  while (i < args.length && args[i].startsWith('-')) i += /^-[LSfcT]$/.test(args[i]) ? 2 : 1;
  if (args.slice(0, i).some((a) => /^-f/.test(a))) return true;
  const sub = args[i] ?? '';
  if (TMUX_PLAIN.test(sub)) return false;
  if (sub !== 'send-keys' && sub !== 'send') return true;
  const rest = args.slice(i + 1);
  for (let j = 0; j < rest.length; j += 1) {
    if (rest[j] === '-t' || rest[j] === '-N') j += 1;
    else if (!rest[j].startsWith('-') && !/^[A-Za-z0-9_-]+$/.test(rest[j])) return true;
  }
  return false;
}

/** The plain assignments of a text: NAME=value, NAME="value" or NAME='value' with no substitution in the value. */
function plainAssignments(flat) {
  const out = new Map();
  const seen = new Map();
  for (const m of flat.matchAll(/(?:^|[\s;&|(])([A-Za-z_]\w*)\+?=/g)) {
    seen.set(m[1], (seen.get(m[1]) ?? 0) + 1);
    out.set(m[1], null);
  }
  for (const m of flat.matchAll(/(?:^|[\s;&|(])([A-Za-z_]\w*)=("[^"$`\\\u0001]*"|'[^']*'|[^\s;&|()$`"'\\\u0001]*)(?=[\s;&|()]|$)/g)) {
    // A name that is set twice, or that read, for, declare and the like can set, is not a plain value.
    const other = new RegExp(`\\b(?:read|for|mapfile|readarray|declare|typeset|local|getopts|select|printf\\s+-v|export)\\b[^;&|\\n]*\\b${m[1]}\\b`);
    if (seen.get(m[1]) === 1 && !other.test(flat)) out.set(m[1], m[2].replace(/^(['"])([\s\S]*)\1$/, '$2'));
  }
  return out;
}

/** True when one simple command (a segment of a flat text) can run a file or a text. */
function segmentRuns(seg, vars, writes) {
  const words = shellWords(seg.text);
  let at = 0;
  while (at < words.length) {
    const w = words[at].replace(/^[({]+/, '');
    if (w === '' || /^[A-Za-z_]\w*=/.test(w) || STATEMENT_WORDS.has(w)) at += 1;
    else break;
  }
  if (at >= words.length) return false;
  const program = words[at].replace(/^[({]+/, '');
  const norm = program.replace(/['"\\]/g, '');
  // A variable, a substitution, a glob or a path as the program, and `.`: the word names a file to run.
  // A variable that this command sets to a plain value is read as that value: `S="tmux -L x"; $S capture-pane`.
  const variable = /^\$\{?(\w+)\}?$/.exec(norm);
  // A variable that this command sets in another way (a substitution, a second value, read) can hold any program.
  if (variable !== null && vars.get(variable[1]) === null) return true;
  if (variable !== null && vars.has(variable[1])) return walkRuns(walk([vars.get(variable[1]), ...words.slice(at + 1)].join(' '), 0), writes);
  if (norm.includes(SUB_MARK) || norm === '.') return true;
  // A path, a variable or a glob as the program names a file. When the command writes nothing, the file was there before.
  if (norm.includes('/') || /[$`*?{~]/.test(norm) || /^\[+[^\]]/.test(norm)) return writes;
  if (/^\$?'/.test(program)) return true;
  const args = words.slice(at + 1);
  if (seg.inert) return false;
  // A shell or an interpreter that gets a file runs a file that the command wrote only when the command writes.
  if (!writes && FILE_RUNNERS.test(norm) && args.length > 0 && args.every((a) => /^[\w./+-]+$/.test(a)) && !args.some((a) => /^-[a-zA-Z]*c$/.test(a) || a === '-')) return false;
  if (RUNNERS.has(norm)) return true;
  if (norm === 'tmux') return tmuxRuns(args);
  if (INTERPRETER_NAME.test(norm)) {
    if (args.some((a) => /^-[a-zA-Z]*[ceErp]$/.test(a) || /^--(?:eval|command|print|exec)\b/.test(a))) return bodyRuns(seg.text, norm);
    if (args.some((a) => /^-m\w*$/.test(a))) return true;
    if (args.some((a) => !a.startsWith('-') && !/^(?:<<<|<<|[<>])/.test(a) && a !== '-')) return writes || !args.every((a) => /^[\w./+-]+$/.test(a));
    if (/(?:^|[^<])<(?![<(])/.test(seg.text.replace(/\d*>&?\d*/g, ''))) return true;
    return /<<</.test(seg.text) ? bodyRuns(seg.text, norm) : false;
  }
  if (norm === 'chmod') return args.some((a) => !a.startsWith('-') && /^[ugoa]*[+=][rwst]*x|^[0-7]*[1357][0-7]?$/.test(a.replace(/['"]/g, '')));
  if (norm === 'sort') return /--comp/.test(seg.text);
  // A program that this reader does not know can run a file that the command wrote (prlimit sh f, xvfb-run sh f).
  return writes && !NO_RUN.has(norm);
}

// Shells that run a file operand.
const FILE_RUNNERS = /^(?:sh|bash|zsh|dash|ksh|ash)$/;
// Programs that can write a file (a script that the command then runs).
const WRITERS = new Set([
  'tee', 'cp', 'mv', 'install', 'ln', 'dd', 'curl', 'wget', 'touch', 'truncate', 'patch', 'rsync', 'tar', 'unzip', 'git', 'sed', 'awk', 'gawk',
  'perl', 'ruby', 'php', 'node', 'nodejs', 'deno', 'bun', 'sponge', 'ed', 'ex', 'vi', 'vim', 'xargs', 'eval', 'exec', 'source',
]);

/** True when a walk (or a substitution in it) can write a file: a redirection to a file, a heredoc, or a writer program. */
function walkWrites(w) {
  if (w.bodies.length > 0) return true;
  const bare = w.flat.replace(/'[^']*'|"(?:[^"\\]|\\.)*"/g, '_');
  for (const m of bare.matchAll(/(?:\d*>>?|&>>?|>\|)\s*(&\d+|[^\s;&|()]*)/g)) if (m[1] !== '/dev/null' && !/^&\d+$/.test(m[1])) return true;
  const segs = readSegments(w.flat, RUN_OPTS);
  if (segs === null) return true;
  for (const sg of segs) {
    const words = shellWords(sg.text).filter((x) => !/^[A-Za-z_]\w*=/.test(x));
    const first = baseName(words[0] ?? '');
    if (/^python[\d.]*$/.test(first) || WRITERS.has(first)) if (!sg.inert) return true;
  }
  return w.subs.some(walkWrites);
}

/** True when a walk (and each substitution inside it) can run a file or a text. */
function walkRuns(w, writes) {
  if (w.odd) return true;
  if (/(?:^|[\s;&|(])(?:export\s+)?PATH=/.test(w.flat)) return true;
  for (const b of w.bodies) if (INTERPRETER_NAME.test(b.receiver) && bodyRuns(b.text, b.receiver)) return true;
  const segs = readSegments(w.flat, RUN_OPTS);
  if (segs === null) return true;
  const vars = plainAssignments(w.flat);
  if (segs.some((sg) => segmentRuns(sg, vars, writes))) return true;
  return w.subs.some((s) => walkRuns(s, writes));
}

/**
 * True when any simple command of the command can run a file, a text or a substitution: a shell, source, `.`, eval,
 * exec, a path or variable program, a substitution as a program, an interpreter with a file or a process-run API,
 * xargs, find -exec, a pipe into any of these, or chmod +x. True when this reader is unsure.
 */
export function mayRunWrittenText(command) {
  if (typeof command !== 'string' || command.length > RUN_LIMIT) return true;
  try {
    const root = walk(command, 0);
    return walkRuns(root, walkWrites(root));
  } catch {
    return true;
  }
}

const FIND_RUNS_OR_WRITES = /^-(?:exec|execdir|ok|okdir|delete|fprint|fprint0|fprintf|fls|files0-from)$/;
const FIND_HARD_WORDS = /^(?:!|-not|,|\(|\)|\\\(|\\\))$/;
const FIND_ACTION = /^-(?:print0?|ls|printf)$/;

/** The expression of a find call: the words after its options and its start points. */
function findExpression(args) {
  let i = 0;
  while (i < args.length && (/^-[HLP]$/.test(args[i]) || /^-O\d$/.test(args[i]))) i += 1;
  if (args[i] === '-D') i += 2;
  while (i < args.length && !/^[-(!)]/.test(args[i])) i += 1;
  return args.slice(i);
}

/**
 * True when a find call can print only names that `mayName(pattern)` says they cannot match, and runs and writes
 * nothing: no run or write action, no `!`, `-not`, `(` or `,`, and a `-name` or `-iname` that cannot match such a name.
 * Find reads its tests from left to right: each print action (-print, -print0, -ls, -printf) must come after that
 * name test, or it prints each file before the test. One `-o` is read only in the form
 * `TESTS -prune -o TESTS -print`, where the left side prints nothing. Fails closed.
 */
export function findNamesOnly(args, mayName) {
  const expr = findExpression(args);
  if (expr.some((w) => FIND_RUNS_OR_WRITES.test(w) || FIND_HARD_WORDS.test(w))) return false;
  const ors = expr.map((w, i) => (w === '-o' || w === '-or' ? i : -1)).filter((i) => i >= 0);
  if (ors.length > 1) return false;
  let tail = expr;
  if (ors.length === 1) {
    const left = expr.slice(0, ors[0]);
    tail = expr.slice(ors[0] + 1);
    if (left[left.length - 1] !== '-prune' || left.some((w) => FIND_ACTION.test(w))) return false;
    if (!tail.some((w) => w === '-print' || w === '-print0')) return false;
  }
  let safe = false;
  for (let i = 0; i < tail.length; i += 1) {
    const w = tail[i];
    if (w === '-name' || w === '-iname') {
      if (typeof tail[i + 1] === 'string' && !mayName(tail[i + 1])) safe = true;
      i += 1;
    } else if (w === '-printf') {
      if (!safe) return false;
      i += 1;
    } else if (FIND_ACTION.test(w) && !safe) return false;
  }
  return safe;
}
