// Read a shell command for R32: the queue files that it writes or removes, and its calls of the queue script.
// This is a small reader, not a full shell parser. It fails closed: it reads each command twice, once with the shell
// quotes and once with the quotes, the comments and the heredoc marks taken out. A write that either reading finds
// counts. A path from a variable or a command substitution passes (the stated limit of R32).
// For a write, the body of a quoted heredoc is taken out first only when each line outside the bodies holds only
// simple commands with a safe first word and plain words (an allowlist, see isSafeLine). Any other text keeps every body.
// A queue script call is a word whose base name is queue.mjs in the script position of a program `node` (any later
// word after a program from a variable, or when the reader cannot find the script position), or a command word with
// that base name, in any folder; so no cd needs to be followed for a call.
// Stated limits, which this reader does not see: a write through sed -i, dd, truncate, ln, find -delete, xargs, or
// an interpreter (python, node -e); a queue script run by `node -e` with an import, by bun, deno or tsx, or under
// another file name or a link; a path from a variable; a case-insensitive file system that spells a name otherwise.
import fs from 'node:fs';
import path from 'node:path';
import { splitCommands, stripPrefix, isVariable, resolveDir } from './git-command.mjs';
import { findCreatedFiles } from './shell-writes.mjs';
import { readClaim, queuePaths } from './queue.mjs';
import { blankInertCommands, blankInertQuotes, isAllInert, mayRunWrittenText } from './inert.mjs';

// The lines outside the heredoc bodies of R38 that run nothing: grep, head, find with no action, a sed that prints (FM10).
const OUTSIDE_INERT = { find: true, sed: true };

export const QUEUE_DIR = ['.guilda', 'queue'];
export const QUEUE_FILES = ['journal.jsonl', 'state.json', 'lock', 'writer.json'];
const QUEUE_SCRIPT = 'queue.mjs';
// The base names that count as a queue script call (R32): the queue script and the two supervisor scripts.
const QUEUE_SCRIPTS = [QUEUE_SCRIPT, 'tick.mjs', 'watch.mjs'];
const NODE_WORD = /^node(?:js)?(?:\.exe)?$/;
const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash']);
const WRITERS = new Set(['tee', 'touch', 'cp', 'mv', 'rm']);
// The flags of the queue script that take no value. Each other `--` flag takes the next word, as in the script. A new
// flag with no value that is missing here makes a later --session unread, so the call is refused (fail closed).
const QUEUE_BOOL_FLAGS = new Set(['--external', '--check', '--json', '--summary']);
const END_MARK = 'guilda-queue-guard-end';
const MAX_DEPTH = 8;
const GLOB = /[*?[{]/;

/** The text with each quote, comment mark and heredoc mark taken out, so that each word in it is read as shell. */
function flatten(command) {
  return command.replace(/\\\n/g, ' ').replace(/<</g, '< <').replace(/[`'"#\\]/g, ' ');
}

// The programs whose quoted heredoc body is text: they copy it and run nothing. Only as the first word, with no path
// other than these, after only the wrappers in BODY_WRAPPERS.
const BODY_COPIERS = new Set(['cat', 'tee', '/bin/cat', '/usr/bin/cat', '/bin/tee', '/usr/bin/tee']);
// A heredoc operator with a quoted delimiter word: <<'MARK', <<"MARK" or <<\MARK.
const QUOTED_MARK = /<<-?[ \t]*(?:'[^']*'|"[^"]*"|\\[A-Za-z0-9_]+)/g;
// The first words that a part of a text may have when its quoted heredoc bodies are taken out: they copy or run
// nothing from the body. `command` is allowed only before `cat` or `tee`.
const SAFE_FIRST = new Set([...BODY_COPIERS, 'mkdir', 'touch', 'echo', 'cd', 'ls', 'true']);
// A plain word, or a plain word in one pair of quotes, or a redirection.
const PLAIN = '[A-Za-z0-9._/:,@+%-]+';
const PLAIN_WORD = new RegExp(`^(?:${PLAIN}|"${PLAIN}"|'${PLAIN}'|>>?)$`);
// Each white space character of JavaScript other than the space, the tab and the new line (A1).
const ODD_SPACE = /[^\S \t\n]|[\0-\x08\x0e-\x1f]/; // B3: also NUL and the other control characters

/**
 * The quoted heredoc marks of a line that starts outside quotes, in order, each with the simple command that gets it.
 * `clean` is false when the line can go on to the next line or has a form that this reader does not follow: a quote
 * left open, `(`, `)`, `{`, `}`, a backtick, a pipe, arithmetic, `[[`, an end `\`, or a delimiter word that it does
 * not read. Then no body of the line is dropped (fail closed).
 */
function scanHeredocLine(line) {
  const marks = [];
  const segments = [];
  let segStart = 0;
  let quote = null;
  let clean = !/\$\[|\[\[/.test(line) && !/\\\s*$/.test(line);
  let end = line.length;
  for (let i = 0; i < line.length && clean; i += 1) {
    const ch = line[i];
    if (quote === "'") {
      if (ch === "'") quote = null;
    } else if (quote === '"') {
      if (ch === '\\') i += 1;
      else if (ch === '"') quote = null;
      else if (ch === '`' || ch === '$') clean = false;
    } else if (ch === '\\') {
      i += 1;
    } else if (ch === "'" || ch === '"') {
      quote = ch;
    } else if (ch === '#' && (i === 0 || /[\s;&]/.test(line[i - 1]))) {
      end = i;
      break;
    } else if ('(){}|`'.includes(ch)) {
      clean = false;
    } else if ((ch === ';' || ch === '&') && line[i - 1] !== '>' && line[i - 1] !== '<' && line[i + 1] !== '>') {
      segments.push(line.slice(segStart, i));
      segStart = i + 1;
    } else if (ch === '<' && line[i + 1] === '<' && line[i + 2] !== '<') {
      const mark = readMark(line, i + 2);
      if (mark === null) clean = false;
      else if (mark.quoted !== null) {
        marks.push({ ...mark, segment: segments.length });
        i = mark.next - 1;
      } else i += 1;
    }
  }
  if (quote !== null) clean = false;
  segments.push(line.slice(segStart, end));
  return { clean, marks: marks.map((m) => ({ ...m, receiver: segments[m.segment] })) };
}

/**
 * The heredoc delimiter word after `<<` at `start`: { strip, delimiter, quoted, next }, `quoted` true when any part of
 * the word is quoted. { quoted: null } when there is no word. Null when this reader is not sure of the word: an open
 * quote, a `$` or a backtick in it, or a backslash in double quotes.
 */
function readMark(line, start) {
  let i = start;
  const strip = line[i] === '-';
  if (strip) i += 1;
  while (line[i] === ' ' || line[i] === '\t') i += 1;
  let delimiter = '';
  let quoted = false;
  // Only a space, a tab, a new line or a shell operator ends the word, as in bash: a CR or a non-ASCII space is part
  // of the delimiter (A1).
  while (i < line.length && !/[ \t\n;&|()<>]/.test(line[i])) {
    const ch = line[i];
    if (ch === '$' || ch === '`') return null;
    if (ch === "'" || ch === '"') {
      const close = line.indexOf(ch, i + 1);
      if (close < 0) return null;
      const inner = line.slice(i + 1, close);
      if (ch === '"' && /[\\$`]/.test(inner)) return null;
      delimiter += inner;
      quoted = true;
      i = close + 1;
    } else if (ch === '\\') {
      if (i + 1 >= line.length) return null;
      delimiter += line[i + 1];
      quoted = true;
      i += 2;
    } else {
      delimiter += ch;
      i += 1;
    }
  }
  if (delimiter === '' && !quoted) return { quoted: null };
  return { strip, delimiter, quoted, next: i };
}

/**
 * True when the line holds only simple commands joined by `&&`, `;` or the line end, each with a safe first word
 * (SAFE_FIRST) and only plain words, quoted plain words and the redirections `>`, `>>`, `2>&1` and quoted heredoc
 * marks. An allowlist, so each other form is refused and the bodies stay (fail closed).
 */
function isSafeLine(line, markCount, safeFirst = SAFE_FIRST) {
  let count = 0;
  const rest = line.replace(QUOTED_MARK, () => { count += 1; return ' '; }).replace(/\b2>&1(?![\w])/g, ' ');
  if (count !== markCount || /[$`(){}=|!\\#<\n]/.test(rest)) return false;
  return rest.split(/&&|;/).every((part) => {
    if (part.includes('&')) return false;
    const words = part.split(/\s+/).filter(Boolean);
    if (words.length === 0) return true;
    const first = words[0] === 'command' ? words[1] : words[0];
    const copier = words[0] === 'command' ? BODY_COPIERS.has(first) : safeFirst.has(first);
    // B1: node only with a script file first; an option (--run, -e, -p) can run text that is not the file.
    return copier && words.every((w) => PLAIN_WORD.test(w)) && !(first === 'node' && (words[1] ?? '').startsWith('-'));
  });
}

// R38 (F2, lab HOOK-1): the first words that the rest of a text may have when the bodies of its quoted heredocs to cat
// or tee are taken out. SAFE_FIRST, and python and node, which read a script file as their own language: a file that
// a body writes is a script file made by a tool (the stated limit of R38). A #! line of a shell in that file does
// not run for python or node. perl and ruby are not here: perl runs the program of a #! line that does not name
// perl (A4), and ruby is not checked here. No shell, eval, source, alias, hash, export or PATH change is here, so cat
// and tee stay the programs that copy the body.
const COPY_TEXT_FIRST = new Set([...SAFE_FIRST, 'chmod', 'python', 'python3', 'node']);

/** The first word of the simple command that gets a heredoc. */
const receiverWord = (mark) => (mark.receiver ?? '').trim().split(/\s+/)[0];

/**
 * The text with the body lines of each quoted heredoc taken out, only when each line outside the bodies passes
 * isSafeLine and each heredoc is quoted. Bash reads such a body as text, and the safe commands only copy it. The
 * heredoc lines and the end lines stay. Any other text keeps every body (fail closed). A quoted heredoc with no end
 * line takes the rest of the text, as in bash. With `copiersOnly`, each heredoc must also go to cat or tee as the
 * first word of its simple command, because a word of `safeFirst` (python3) can run its standard input.
 */
function dropQuotedBodies(command, safeFirst = SAFE_FIRST, copiersOnly = false, outsideOk = null) {
  // A CR, VT, FF or non-ASCII space is a word character for bash and a space for this reader: keep every body (A1).
  if (ODD_SPACE.test(command)) return command;
  const lines = command.split('\n');
  const out = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const scan = scanHeredocLine(line);
    // A line with no heredoc that the caller reads as inert (grep, head, ...) runs nothing from a body (R38).
    if (scan.marks.length === 0 && outsideOk !== null && outsideOk(line)) {
      out.push(line);
      i += 1;
      continue;
    }
    if (!scan.clean || !scan.marks.every((m) => m.quoted) || !isSafeLine(line, scan.marks.length, safeFirst)) return command;
    if (copiersOnly && !scan.marks.every((m) => BODY_COPIERS.has(receiverWord(m)))) return command;
    out.push(line);
    i += 1;
    for (const mark of scan.marks) {
      while (i < lines.length) {
        const body = lines[i];
        i += 1;
        if ((mark.strip ? body.replace(/^\t+/, '') : body) === mark.delimiter) {
          out.push(body);
          break;
        }
      }
    }
  }
  return out.join('\n');
}

/**
 * For R38 (F2, lab HOOK-1): the text with the body lines of each quoted heredoc to cat or tee taken out. Each line
 * outside the bodies must have only simple commands with a first word of COPY_TEXT_FIRST and plain words, and each
 * heredoc must be quoted and go to cat or tee. Any other text is returned whole (fail closed). Never throws.
 */
export function dropCopiedBodies(command) {
  try {
    if (typeof command !== 'string' || mayRunWrittenText(command)) return command;
    return dropQuotedBodies(command, COPY_TEXT_FIRST, true, (line) => line.trim() !== '' && isAllInert(line, OUTSIDE_INERT));
  } catch {
    return command;
  }
}

/** The simple commands of the text, or null when the text ends inside an open quote. */
function readCommands(command) {
  const commands = splitCommands(`${command}\n${END_MARK}`);
  const last = commands.pop();
  if (!last || last.length !== 1 || last[0] !== END_MARK) return null;
  return commands;
}

/** The text that an `eval` or a `sh -c` simple command runs, or null. */
function innerText(rest) {
  const names = rest.map((w) => path.basename(w));
  if (names[0] === 'eval') return rest.slice(1).join(' ');
  const shellAt = names.findIndex((n) => SHELLS.has(n));
  if (shellAt < 0) return null;
  const flag = rest.findIndex((w, i) => i > shellAt && /^-[a-z]*c$/.test(w));
  return flag > 0 && rest[flag + 1] !== undefined ? rest[flag + 1] : null;
}

/** The simple commands of the text with its quotes, and of each `eval` and `sh -c` text inside it. */
function quotedCommands(command) {
  const out = [];
  const visit = (text, depth) => {
    const commands = depth > MAX_DEPTH ? null : readCommands(text);
    if (!commands) return;
    for (const words of commands) {
      out.push(words);
      const inner = innerText(stripPrefix(words).rest);
      if (inner !== null) visit(inner, depth + 1);
    }
  };
  visit(command, 0);
  return out;
}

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

const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * The regex text of a glob word, wider than the shell: `**` and a brace list match any text. As in the shell, `*`, `?`
 * and `[...]` do not match a leading dot of a name, so `rm *` does not reach `.guilda`.
 */
function globToRegex(word) {
  let re = '';
  for (let i = 0; i < word.length; i += 1) {
    const ch = word[i];
    const nameStart = i === 0 || word[i - 1] === '/';
    const noDot = nameStart ? '(?!\\.)' : '';
    if (ch === '*' && word[i + 1] === '*') {
      re += '.*';
      i += 1;
    } else if (ch === '*') re += `${noDot}[^/]*`;
    else if (ch === '?') re += `${noDot}[^/]`;
    else if (ch === '[') {
      const end = word.indexOf(']', i + 2);
      re += `${noDot}[^/]`;
      if (end > 0) i = end;
    } else if (ch === '{') {
      const end = word.indexOf('}', i + 1);
      re += '.*';
      if (end > 0) i = end;
    } else re += escapeRegex(ch);
  }
  return re;
}

/**
 * The text with each lone `{` word taken out of the body lines of a quoted heredoc (FM10). The body is text for the
 * shell, and a `{` with no `}` in a word, as in `(d) => { go(d); }`, names no file. The words of the body stay, so
 * each write form in it is still read. An unquoted heredoc and any line that this reader does not follow stay whole.
 */
function blankBodyBraces(command) {
  const lines = command.split('\n');
  let i = 0;
  while (i < lines.length) {
    const scan = scanHeredocLine(lines[i]);
    i += 1;
    if (!scan.clean || !scan.marks.every((m) => m.quoted)) continue;
    for (const mark of scan.marks) {
      while (i < lines.length) {
        const body = lines[i];
        if ((mark.strip ? body.replace(/^\t+/, '') : body) === mark.delimiter) {
          i += 1;
          break;
        }
        lines[i] = body.replace(/(^|\s)\{(?=\s|$)/g, '$1_');
        i += 1;
      }
    }
  }
  return lines.join('\n');
}

/** Each queue file, and each folder that holds one, in both the literal and the real form. */
function queueTargets(projectDir) {
  const dir = path.resolve(projectDir, ...QUEUE_DIR);
  return QUEUE_FILES.map((name) => {
    const forms = new Set();
    for (const file of [path.join(dir, name), realish(path.join(dir, name))]) {
      for (let p = file; ; p = path.dirname(p)) {
        forms.add(p);
        if (path.dirname(p) === p) break;
      }
    }
    return { name, files: [path.join(dir, name), realish(path.join(dir, name))], forms: [...forms] };
  });
}

/** A pattern for a word with a glob: the folder that it starts in, as literal text, then the glob of the word. */
function globPattern(base, word) {
  const expanded = word === '~' || word.startsWith('~/') ? resolveDir(base, word) : word;
  const parts = path.normalize(expanded).split(path.sep).filter((p, i, all) => p !== '' || i < all.length - 1);
  let start = path.isAbsolute(expanded) ? path.parse(expanded).root : base;
  if (path.isAbsolute(expanded)) parts.shift();
  while (parts.length > 0 && (parts[0] === '..' || parts[0] === '.')) start = path.resolve(start, parts.shift());
  const lead = start.endsWith(path.sep) ? start : start + path.sep;
  return new RegExp(`^${escapeRegex(lead)}${globToRegex(parts.join(path.sep))}$`, 's');
}

/** True when the word names a queue file or a folder that holds one. A glob counts when it can match one of those. */
function hits(target, base, word) {
  if (GLOB.test(word)) {
    const re = globPattern(base, word);
    return target.forms.some((p) => re.test(p));
  }
  const abs = resolveDir(base, word);
  return [abs, realish(abs)].some((c) => target.forms.includes(c));
}

function operands(args) {
  const out = [];
  let options = true;
  for (const arg of args) {
    if (options && arg === '--') options = false;
    else if (!options || !arg.startsWith('-') || arg === '-') out.push(arg);
  }
  return out;
}

/** The words of a simple command that a common write form writes, moves or removes, with the folder of that command. */
function programPaths(command, startCwd) {
  const found = [];
  let cwd = startCwd;
  for (const words of [...quotedCommands(command), ...splitCommands(flatten(command))]) {
    const { rest } = stripPrefix(words);
    const names = rest.map((w) => path.basename(w));
    if ((names[0] === 'cd' || names[0] === 'pushd') && rest.length > 1) {
      const target = rest.slice(1).find((w) => !w.startsWith('-'));
      if (target !== undefined && !isVariable(target)) cwd = resolveDir(cwd, target);
      continue;
    }
    // A wrapper can come first (sudo, env, xargs, timeout), so each word can start a write form.
    names.forEach((name, i) => {
      if (!WRITERS.has(name)) return;
      for (const word of operands(rest.slice(i + 1))) found.push({ path: word, cwd });
    });
  }
  return found;
}

/**
 * The queue files that a Bash command writes or removes: a redirection, tee, cp, mv, touch or rm. A write to a folder
 * that holds a queue file counts for that file. Returns the file names (`journal.jsonl`, `state.json`, `lock`,
 * `writer.json`). Never throws: on an error it returns each queue file, so the caller refuses.
 */
export function queueFileWrites(command, cwd, projectDir) {
  try {
    if (typeof command !== 'string' || command === '') return [];
    const targets = queueTargets(projectDir);
    // The quoted words of an inert command (grep, echo, ...) are data, not write forms (FM2).
    command = blankInertQuotes(blankBodyBraces(dropQuotedBodies(command)));
    const entries = [
      ...findCreatedFiles(command, cwd),
      ...findCreatedFiles(flatten(command), cwd),
      ...programPaths(command, cwd),
    ];
    const names = new Set();
    for (const entry of entries) {
      if (entry.path === '' || isVariable(entry.path)) continue;
      for (const base of new Set([entry.cwd, cwd, projectDir])) {
        for (const target of targets) if (hits(target, base, entry.path)) names.add(target.name);
      }
    }
    return QUEUE_FILES.filter((n) => names.has(n));
  } catch {
    return [...QUEUE_FILES];
  }
}

/** True when the word can be a path whose base name is queue.mjs, tick.mjs or watch.mjs. A variable or a glob counts as any text. */
function canBeQueueScript(word, { direct = false } = {}) {
  const w = word.replace(/\\/g, '/');
  // FM10: a brace group with a double quote is literal text, such as a JSON argument `{"session":"s"}` (the shell expands
  // a brace list only when its quotes are gone); it is not an open part of a path.
  const parts = w.split(/\$\{[^}]*\}|\$\([^)]*\)|\$\w+|\$|`[^`]*`|`|[*?]|\[[^\]]*\]|\{[^}"]*\}/);
  const last = parts[parts.length - 1];
  const tail = last === '' ? '' : path.posix.normalize(last).replace(/^\.\//, '');
  if (QUEUE_SCRIPTS.some((n) => tail === n || tail.endsWith(`/${n}`))) return true;
  if (parts.length === 1) return false;
  // A command word that is only a variable is not taken as the queue script; one with a literal end can be.
  if (direct && tail === '') return false;
  return QUEUE_SCRIPTS.some((n) => n.endsWith(tail) || tail.endsWith(n));
}

/** The --session value of the queue script arguments, as the script reads them: null when there is none. */
function readSession(args) {
  let session = null;
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '--session') {
      session = args[i + 1] ?? null;
      i += 1;
    } else if (arg.startsWith('--') && !QUEUE_BOOL_FLAGS.has(arg)) {
      i += 1;
    }
  }
  return session;
}

/** True when the script word is queue.mjs and the command after the project word is `claim`. */
function isClaimCommand(script, args) {
  if (path.basename(script.replace(/\\/g, '/')) !== QUEUE_SCRIPT) return false;
  const positional = [];
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (!arg.startsWith('--')) positional.push(arg);
    else if (!QUEUE_BOOL_FLAGS.has(arg)) i += 1;
  }
  return positional[1] === 'claim';
}

/** True when an argument is the test-only flag --now (R32: a hook input never sets the clock of a script). */
function hasNow(args) {
  return args.some((a) => a === '--now' || a.startsWith('--now='));
}

// The node options that take no separate value (node --help, v24): the next word after one of them is not its value.
// `--test` is not here: the test runner runs each file word, so a call with it keeps the wide reading.
const NODE_PLAIN_OPTIONS = new Set([
  '--abort-on-uncaught-exception', '--enable-source-maps', '--experimental-vm-modules', '--expose-gc', '--inspect',
  '--inspect-brk', '--no-deprecation', '--no-warnings', '--preserve-symlinks', '--preserve-symlinks-main',
  '--throw-deprecation', '--trace-deprecation', '--trace-uncaught', '--trace-warnings', '--watch',
]);

/**
 * The index of the script word of the node word at `nodeAt`: the first word after node that is not an option. -1 when
 * the reader cannot find it: an option that is not in NODE_PLAIN_OPTIONS (it can take the next word, or run code, as
 * -e), `-` (the script from standard input), a redirect word, or no script word.
 */
function nodeScriptAt(rest, nodeAt) {
  for (let i = nodeAt + 1; i < rest.length; i += 1) {
    const w = rest[i];
    if (/[<>]/.test(w)) return -1;
    if (w === '--') return i + 1 < rest.length && !/[<>]/.test(rest[i + 1]) ? i + 1 : -1;
    if (!w.startsWith('-')) return i;
    if (!NODE_PLAIN_OPTIONS.has(w)) return -1;
  }
  return -1;
}

/**
 * One flag for each character of the text: true when it is inside single quotes, double quotes or a $'...' word. A
 * heredoc body is skipped, not flagged. Fail closed: a quote that this reader cannot close marks the rest of the text as quoted, and a
 * quoted `case` then is no clause (R32).
 */
function quotedMask(command) {
  const mask = new Array(command.length).fill(false);
  const heredocs = [];
  let i = 0;
  const mark = (from, to) => { for (let k = from; k < to && k < command.length; k += 1) mask[k] = true; };
  while (i < command.length) {
    const ch = command[i];
    if (ch === '\\') { i += 2; continue; }
    if (ch === "'" || ch === '"' || (ch === '$' && command[i + 1] === "'")) {
      const ansi = ch === '$';
      const q = ansi ? "'" : ch;
      let j = i + (ansi ? 2 : 1);
      while (j < command.length && command[j] !== q) j += command[j] === '\\' && (q === '"' || ansi) ? 2 : 1;
      mark(i, j + 1);
      i = j + 1;
      continue;
    }
    if (ch === '<' && command[i + 1] === '<' && command[i + 2] !== '<') {
      const m = /^<<(-?)[ \t]*(?:'([^'\n]+)'|"([^"\n]+)"|\\?([\w.-]+))/.exec(command.slice(i));
      if (m) heredocs.push({ dash: m[1] === '-', word: m[2] ?? m[3] ?? m[4] });
      i += m ? m[0].length : 2;
      continue;
    }
    if (ch === '\n' && heredocs.length > 0) {
      let at = i + 1;
      for (const h of heredocs.splice(0)) {
        for (;;) {
          if (at >= command.length) break;
          const nl = command.indexOf('\n', at);
          const end = nl < 0 ? command.length : nl;
          const line = command.slice(at, end);
          at = nl < 0 ? command.length : nl + 1;
          if ((h.dash ? line.replace(/^\t+/, '') : line) === h.word) break;
        }
        // The body is skipped (its quotes are no quotes of the command) and stays unmarked: a body that goes to an
        // interpreter is read with its `case` clauses (fm10-r2-c pins it).
      }
      i = at;
      continue;
    }
    i += 1;
  }
  return mask;
}

/**
 * The text with the pattern list of each `case` clause blanked (FM10): `case $a in "$r"|"$r"/*) ...` names words to
 * match, and runs none of them. A pattern with a substitution or a backtick runs, so it stays. An unclosed clause stays.
 */
function blankCasePatterns(command) {
  // `case` is a reserved word only at the start of a simple command: after the start, `;`, `&`, `|`, a newline, `(`, `{`,
  // `then`, `do` or `else`. After a program or an assignment it is a word, and its `in` is no clause.
  const head = /(?:^|[;&|\n({]|\b(?:then|do|else)\b)\s*(case)\s+(?:"[^"]*"|'[^']*'|[^\s;|&]+)\s+in\b/g;
  const quoted = quotedMask(command);
  // The quote reader (quotedMask) is wrong in some texts: a `#` comment, a here string, a substitution inside a quoted
  // text, a heredoc word that is not simple ('W', "W" or [A-Za-z0-9_]+). In these texts no pattern is blanked (R32).
  const heredocWords = [...command.matchAll(/<<(?!<)-?[ \t]*([^\s;&|()<>]*)/g)];
  const simpleWord = (w) => /^(?:'[^'\n]+'|"[^"\n]+"|\w+)$/.test(w) && !/[$`\\]/.test(w);
  if (command.includes('#') || command.includes('<<<') || !heredocWords.every((m) => simpleWord(m[1]))) return command;
  for (let k = 0; k < command.length; k += 1) {
    if (quoted[k] && (command[k] === '`' || (command[k] === '$' && command[k + 1] === '('))) return command;
  }
  let out = '';
  let at = 0;
  for (let m = head.exec(command); m !== null; m = head.exec(command)) {
    if (m.index < at) continue;
    // A `case` inside quotes is text, not a reserved word (R32).
    if (quoted[m.index + m[0].indexOf('case')]) continue;
    out += command.slice(at, m.index + m[0].length);
    at = m.index + m[0].length;
    for (;;) {
      const open = /^\s*/.exec(command.slice(at))[0].length;
      const rest = command.slice(at + open);
      if (/^esac\b/.test(rest)) break;
      const close = rest.indexOf(')');
      const pattern = close < 0 ? null : rest.slice(0, close);
      if (pattern === null || /[`;\n]|\$\(|<\(/.test(pattern)) break;
      const end = rest.indexOf(';;');
      out += command.slice(at, at + open) + '_)';
      at += open + close + 1;
      if (end < 0) break;
      out += command.slice(at, at + (end - close - 1)) + ';;';
      at += end - close - 1 + 2;
    }
    head.lastIndex = at;
  }
  return out + command.slice(at);
}

/** One { session, claim, now } for each queue script call in the simple commands. */
function callsIn(commands) {
  const calls = [];
  for (const words of commands) {
    const { rest } = stripPrefix(words);
    if (rest.length > 0 && canBeQueueScript(rest[0], { direct: true })) {
      calls.push({ session: readSession(rest.slice(1)), claim: isClaimCommand(rest[0], rest.slice(1)), now: hasNow(rest.slice(1)) });
      continue;
    }
    // FM10: a variable word is a program only in the command position, or after a wrapper (env, sudo, xargs, ...). A
    // variable that is an argument of another program (`[ $S -ge $E ]`, `ls $A $B`) is data, not a program.
    const variableProgram = rest.length > 0 && (isVariable(rest[0]) || WRAPPER_WORDS.has(path.basename(rest[0])));
    const nodeAt = rest.findIndex((w) => NODE_WORD.test(path.basename(w)) || (variableProgram && isVariable(w)));
    if (nodeAt < 0) continue;
    const at = NODE_WORD.test(path.basename(rest[nodeAt])) ? nodeScriptAt(rest, nodeAt) : -1;
    // F4 (lab HOOK-1): after a literal node and its known options, the first other word is the script word; a variable
    // or a glob word after it is an argument. A program from a variable, or a script word that the reader cannot
    // find, keeps the wide reading: any later word that can be the queue script.
    // A5: after the script word, only a variable or a glob word is skipped; a literal queue script name (as the
    // argument of a launcher script) still counts.
    const scriptAt = at >= 0
      ? rest.findIndex((w, i) => i > nodeAt && canBeQueueScript(w) && (i <= at || !(isVariable(w) || GLOB.test(w))))
      : rest.findIndex((w, i) => i > nodeAt && canBeQueueScript(w));
    if (scriptAt < 0) continue;
    const args = rest.slice(scriptAt + 1);
    calls.push({ session: readSession(args), claim: isClaimCommand(rest[scriptAt], args), now: hasNow(args) });
  }
  return calls;
}

// The words that run another command (a wrapper): a call through one is not read as a literal claim call.
const WRAPPER_WORDS = new Set(['xargs', 'env', 'command', 'exec', 'eval', 'sudo', 'nice', 'nohup', 'time', 'timeout', 'sh', 'bash', 'zsh', 'dash', 'source']);
// A character that expands, runs or hides a word: a variable, a substitution, a glob, a redirect, an escape, a new line.
const NON_LITERAL = /[$`*?[\]{}()<>\\\n\r]/;

/** True when the command has only literal words: no expansion, no substitution, no glob and no wrapper program. */
function isLiteralText(command) {
  if (NON_LITERAL.test(command)) return false;
  return !command.split(/[\s;&|'"]+/).some((w) => WRAPPER_WORDS.has(w));
}

/**
 * The allow list of the claim exemption: the whole command is ONE simple command, with no pipe, list, background or
 * subshell, and its words are `node <path>/queue.mjs <project> claim ...`. No prefix is skipped: `env`, `command`,
 * `xargs`, a variable assignment or any other first word gives no exemption.
 */
function isOneClaimCommand(command) {
  if (/[|;&\n\r]/.test(command)) return false;
  const all = quotedCommands(command);
  if (all.length !== 1) return false;
  const words = all[0];
  return (
    words.length >= 4 &&
    NODE_WORD.test(path.basename(words[0])) &&
    path.basename(words[1].replace(/\\/g, '/')) === QUEUE_SCRIPT &&
    words[3] === 'claim'
  );
}

/**
 * True when each queue script call of the command is a `queue.mjs ... claim` call (R32: the script decides a claim,
 * exit 3). Both readings must find the same calls, and each call must be a claim call.
 */
export function queueClaimOnly(command) {
  if (typeof command !== 'string' || command === '' || !isLiteralText(command) || !isOneClaimCommand(command)) return false;
  const quoted = callsIn(quotedCommands(command));
  const flat = callsIn(splitCommands(flatten(command)));
  return quoted.length > 0 && flat.length === quoted.length && quoted.every((c) => c.claim) && flat.every((c) => c.claim);
}

/** True when any queue script call of the command, in either reading, has the flag --now. */
export function queueCallHasNow(command) {
  if (typeof command !== 'string' || command === '') return false;
  command = blankInertCommands(command, { find: true });
  return [...callsIn(quotedCommands(command)), ...callsIn(splitCommands(flatten(command)))].some((c) => c.now);
}

/**
 * The queue script call of a Bash command: a program `node` whose script has the base name queue.mjs, tick.mjs or watch.mjs, or that script
 * run directly. Returns null
 * when the command has none, else { session, sessions }: `sessions` is the --session value of each call (null for a
 * call with none), and `session` is the first. A call that only the reading without quotes finds has the value null.
 */
export function queueScriptCall(command) {
  if (typeof command !== 'string' || command === '') return null;
  // An inert command (grep, echo, find with no -exec, ...) calls no script, whatever its quoted text names (FM1).
  command = blankCasePatterns(blankInertCommands(command, { find: true }));
  const quoted = callsIn(quotedCommands(command)).map((c) => c.session);
  const flat = callsIn(splitCommands(flatten(command)));
  const sessions = [...quoted];
  for (let i = quoted.length; i < flat.length; i += 1) sessions.push(null);
  if (sessions.length === 0) return null;
  return { session: sessions[0], sessions };
}

/** True when the absolute path is a queue file of the project, in its literal or its real form. */
export function isQueueFile(projectDir, absPath) {
  return queueTargets(projectDir).some((t) => {
    const c = [path.resolve(absPath), realish(path.resolve(absPath))];
    return c.some((p) => t.files.includes(p));
  });
}

/**
 * The claim of the project for the hooks (R32, R34): { claim } with the live claim or null, or { error: true } when
 * writer.json exists and cannot be read. A missing file is no claim. A claim with live false is no live claim.
 */
export function liveClaim(projectDir) {
  try {
    const file = queuePaths(projectDir).writer;
    if (!fs.existsSync(file)) return { claim: null };
    const claim = readClaim(projectDir);
    if (claim === null) return { error: true };
    return { claim: claim.live ? claim : null };
  } catch {
    return { error: true };
  }
}
