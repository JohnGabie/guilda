// R38 data words (FM10, 0.5.3). The hook refuses a command that can run the usage tool for an account command. A
// command that only holds the WORD of the tool as data (a grep pattern, a commit text, an echo text, a heredoc body
// that cat copies into a file, a string in a script that python reads) runs nothing. This reader finds those places
// and puts a neutral word in the place of the tool word, so the text readers of the hook (which look for the word and
// for globs that can match it) never see it there. The word stays in each place that can run it: a command word, a
// word after a wrapper, a variable value, a run-text form, a pipe to a shell.
//
// Text that has the SHAPE of an account command stays refused, also in data (the call shape): the tool word, then
// switch, list, login, logout, add, remove, use or run; the tool word at a command position with anything but
// `budget` after it; a quoted argv list that starts with the tool and goes on with anything but `budget`. A script
// that is written to a file and run later is the stated limit of R38, as it was for each other form of the law.
import { readSegments, mayRunWrittenText } from './inert.mjs';

const TOOL = 'cswap';
const NEUTRAL = 'toolword';
const ANSI_NEUTRAL = 'ansidata';
const ACCOUNT = 'switch|list|ls|login|logout|add|remove|rm|use|run';
// The tool, then (after options) an account word.
const CALL_WORD = new RegExp(`(?<![\\w-])${TOOL}(?:\\s+-{1,2}[\\w-]+(?:=\\S+)?)*\\s+['"]?(?:${ACCOUNT})\\b`);
// A quoted argv list that starts with the tool: ["tool", "x"] or ["tool"]. ["tool", "budget"] passes.
const CALL_LIST = new RegExp(`['"]${TOOL}['"]\\s*(?:\\]|,(?!\\s*['"]budget['"]))`);
// The words that run the next command; the tool after one of them (and after its options) is at a command position.
const WRAPPERS =
  'sudo|doas|env|exec|command|nohup|time|timeout|nice|ionice|setsid|stdbuf|xargs|flock|watch|strace|taskset|chrt|unshare|su|sg|parallel|script|unbuffer|nsenter|chroot|runuser|eval|builtin|npx|npm|find';
// The tool at a command position (a line start, after ; & | ( ` $( do then else, after wrappers), not followed by budget.
const CALL_POSITION = new RegExp(
  `(?:^|[;&|(\`]|\\$\\(|\\b(?:do|then|else)\\s)\\s*(?:\\w+=\\S*\\s+)*(?:(?:${WRAPPERS})\\b[^\\n;&|]*?\\s+)?(?:[\\w.~/-]*/)?${TOOL}\\b(?!\\s+budget\\b)`,
  'm',
);
// A variable, an alias or an option value that is set to the tool: a later line can run it.
const CALL_ASSIGN = new RegExp(`=\\s*['"]?(?:[\\w.~/-]*/)?${TOOL}\\b(?!\\s+budget\\b)`);
// An account word within 40 characters of the tool word on the same line, after it or before it (an interpreter body).
const NEAR_AFTER = new RegExp(`${TOOL}[^\\n]{0,40}?\\b(?:${ACCOUNT})\\b`);
const NEAR_BEFORE = new RegExp(`\\b(?:${ACCOUNT})\\b[^\\n]{0,40}?${TOOL}`);
// A command line that a script builds from the tool and a value: "TOOL " + x, "TOOL %s" % x, f"TOOL {x}", 'TOOL $x'.
const BUILT = new RegExp(`${TOOL}\\s+(?:['"]\\s*[+,%)]|[{%$])`);

/** True when the text has the shape of an account command of the tool. */
export function callShape(text) {
  return CALL_WORD.test(text) || CALL_LIST.test(text) || CALL_POSITION.test(text) || CALL_ASSIGN.test(text);
}

/** True when the body of an interpreter (python, node, perl, ruby) names the tool together with an account word. */
export function interpreterCall(text) {
  return callShape(text) || NEAR_AFTER.test(text) || NEAR_BEFORE.test(text) || BUILT.test(text);
}

const INTERPRETER = /^(?:python[\d.]*|node(?:js)?|perl|ruby)$/;
const baseOf = (w) => w.replace(/^['"]|['"]$/g, '').split('/').pop();

// The parent command of a `$(cat <<'EOF'` that holds a commit text: the substitution is the text of the commit.
const COMMIT_PARENT = /^\s*(?:[A-Za-z_]\w*=\S*\s+)*(?:cd\s+\S+\s*&&\s*)?git\s+(?:-C\s+\S+\s+)?(?:commit|tag|notes)\b[^`$()|;&<>]*$/;
// The text after the heredoc marks of a line: only plain redirections.
const AFTER_MARK = /^(?:\s+|\s*(?:\d?>>?|&>>?)\s*[^\s;&|()<>`$]+|\s*2>&1)*\s*$/;
const MARK = /<<(-?)[ \t]*(?:'([^'\n]*)'|"([^"\n$`\\]*)"|\\(\w+)|(\w+))(?=[\s;&|()<>]|$)/g;

/**
 * The heredoc bodies of the text: { start, end, kind } with the character range of the body lines and a kind of
 * 'copier' (cat or tee), 'git' (a commit text), 'interpreter' or null (any other receiver, or a form that this reader
 * does not follow). Each body is skipped, so a `<<` inside a body is not read as a mark.
 */
function heredocBodies(command) {
  const lines = command.split('\n');
  const starts = [];
  let at = 0;
  for (const line of lines) {
    starts.push(at);
    at += line.length + 1;
  }
  const out = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    i += 1;
    if (!line.includes('<<')) continue;
    const marks = [...line.matchAll(MARK)].filter((m) => line[m.index - 1] !== '<');
    if (marks.length === 0) continue;
    const stripped = marks.reduceRight((text, m) => text.slice(0, m.index) + text.slice(m.index + m[0].length), line);
    const afterOk = AFTER_MARK.test(stripped.slice(marks[0].index));
    for (const m of marks) {
      const unquoted = m[5] !== undefined;
      const delimiter = m[2] ?? m[3] ?? m[4] ?? m[5];
      const first = i;
      let after = command.length;
      while (i < lines.length) {
        const body = m[1] === '-' ? lines[i].replace(/^\t+/, '') : lines[i];
        if (body === delimiter) {
          after = starts[i];
          i += 1;
          break;
        }
        i += 1;
      }
      const start = first < lines.length ? starts[first] : command.length;
      out.push({ start, end: Math.max(start, after), kind: unquoted || !afterOk ? null : receiverKind(line.slice(0, m.index)) });
    }
  }
  return out;
}

/** The kind of the receiver of a heredoc, from the text of its line before the mark. */
function receiverKind(prefix) {
  const cuts = ['&&', '||', ';', '|', '`', '(', '{'].map((s) => ({ s, at: prefix.lastIndexOf(s) })).filter((c) => c.at >= 0);
  const cut = cuts.sort((a, b) => b.at - a.at)[0];
  let receiver = prefix;
  let inCommit = false;
  if (cut) {
    if (cut.s === '(' && prefix[cut.at - 1] === '$') {
      if (!COMMIT_PARENT.test(prefix.slice(0, cut.at - 1))) return null;
      inCommit = true;
    } else if (cut.s === '(' || cut.s === '{' || cut.s === '`') return null;
    receiver = prefix.slice(cut.at + cut.s.length);
  }
  const words = receiver.trim().split(/\s+/).filter((w) => !/^[A-Za-z_]\w*=/.test(w));
  const first = baseOf(words[0] ?? '');
  if (inCommit) return first === 'cat' ? 'git' : null;
  if (first === 'cat' || first === 'tee') return 'copier';
  if (first === 'git' && words.some((w) => ['commit', 'tag', 'notes'].includes(w))) return 'git';
  if (INTERPRETER.test(first)) return 'interpreter';
  return null;
}

/** The text with the tool word of each data body of a heredoc made neutral, and each clean interpreter body blanked. */
function neutralBodies(command, hard) {
  const bodies = heredocBodies(command).filter((b) => b.kind !== null && b.end > b.start);
  let out = command;
  for (const b of bodies.sort((x, y) => y.start - x.start)) {
    const body = out.slice(b.start, b.end);
    let next = body;
    if (b.kind === 'git') next = body.replaceAll(TOOL, NEUTRAL);
    else if (b.kind === 'copier' && !callShape(body)) next = body.replaceAll(TOOL, NEUTRAL);
    else if (b.kind === 'interpreter' && !interpreterCall(body) && !hard(body)) next = 'x\n';
    out = out.slice(0, b.start) + next + out.slice(b.end);
  }
  return out;
}

/** The text that a $'...' word spells, with a character that no letter of the tool name makes for each escape. */
function ansiText(body) {
  return body.replace(/\\(x[0-9a-fA-F]{1,2}|[0-7]{1,3}|u[0-9a-fA-F]{1,4}|U[0-9a-fA-F]{1,8}|c.|[\s\S])/g, (m, e) => {
    if (/^x[0-9a-fA-F]+$/.test(e)) return String.fromCharCode(parseInt(e.slice(1), 16));
    if (/^[0-7]+$/.test(e)) return String.fromCharCode(parseInt(e, 8) % 256);
    if (/^u[0-9a-fA-F]+$/.test(e)) return String.fromCodePoint(parseInt(e.slice(1), 16));
    if (/^U[0-9a-fA-F]+$/.test(e)) return String.fromCodePoint(Math.min(parseInt(e.slice(1), 16), 0x10ffff));
    if (e[0] === 'c' && e.length === 2) return String.fromCharCode(e.charCodeAt(1) & 31);
    return { n: '\n', t: '\t', r: '\r', a: '\x07', b: '\b', e: '\x1b', E: '\x1b', f: '\f', v: '\v' }[e] ?? e;
  });
}

const ANSI_WORD = /\$'((?:[^'\\]|\\[\s\S])*)'/g;
const OPTIONS = { find: true, sed: true, git: true, ansi: true, redirect: true, extra: ['which', 'whereis', 'type'], rg: true };
// The text of an echo or printf that ends at the tool word, or has a redirect right after it: a script file built in pieces.
const PIECE = new RegExp(`${TOOL}\\s*['"]?\\s*(?:\\d?>|$)`, 'm');
const EMITTERS = new Set(['echo', 'printf']);
const INTERPRETER_OPTION = /\s-[a-zA-Z]*[ceE]\s/;

/** The text with the tool word made neutral in each simple command that only reads it as data. */
function neutralSegments(command, hard) {
  const segs = readSegments(command, OPTIONS);
  if (segs === null) return command;
  let out = '';
  let last = 0;
  for (const s of segs) {
    out += command.slice(last, s.start);
    last = s.end;
    const first = baseOf(s.text.trim().split(/\s+/)[0] ?? '');
    let text = s.text;
    if (s.inert) {
      if (!(EMITTERS.has(first) && (callShape(text) || (text.includes('>') && PIECE.test(text))))) text = text.replaceAll(TOOL, NEUTRAL);
      text = text.replace(ANSI_WORD, (m, body) => (/[^cswap]/.test(ansiText(body)) && body.includes('\\') ? ANSI_NEUTRAL : m));
    } else if (INTERPRETER.test(first) && INTERPRETER_OPTION.test(` ${text} `)) {
      // python -c 'TEXT', node -e 'TEXT': the text is a program; it passes when it names no account command.
      for (const [a, b] of [...s.quotes].reverse()) {
        const q = command.slice(a, b);
        if (q.includes(TOOL) && !interpreterCall(q) && !hard(q)) {
          const from = a - s.start;
          text = text.slice(0, from) + q.replaceAll(TOOL, NEUTRAL) + text.slice(b - s.start);
        }
      }
    }
    out += text;
  }
  return out + command.slice(last);
}

/**
 * The command with the tool word made neutral in each place that holds it as data. `hard(text)` tells whether a text
 * has a glob that can match the tool (the caller owns the glob readers); such a body is never made neutral.
 */
export function neutralizeToolWord(command, hard = () => false) {
  // A CR, VT, FF, NUL or a non-ASCII space is a word character for bash and a space for this reader: read nothing (A1).
  if (typeof command === 'string' && /[^\S \t\n]|[\0-\x08\x0e-\x1f]/.test(command)) return command;
  if (typeof command !== 'string' || !command.includes(TOOL) && !command.includes("$'") && !command.includes('<<')) return command;
  // A command that can run a written file or text holds no data: each word stays where it is (round 2).
  if (mayRunWrittenText(command)) return command;
  return neutralSegments(neutralBodies(command, hard), hard);
}
