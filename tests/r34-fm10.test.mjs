import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { tempProject, runHook } from './helpers.mjs';

// FM10 (hook false matches, 2026-12-07): R34 refuses a command only when a program can read the key folder. The
// values of the options of a search and the text of a heredoc body that goes to a file only name the path.
const SCRIPT = 'scripts/hooks/pre-tool-use.mjs';
const KEY_TEXT = 'R34: the key folder of guilda is not readable by tools';
const NAMED = '~/.local/state/guilda/keys';

/** A temp home with a key file in its key folder, and a project folder. */
function world() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'guilda fm10 home '));
  const state = path.join(home, '.local', 'state');
  const keys = path.join(state, 'guilda', 'keys');
  fs.mkdirSync(keys, { recursive: true, mode: 0o700 });
  fs.writeFileSync(path.join(keys, '0123456789abcdef.key'), Buffer.alloc(32, 3), { mode: 0o600 });
  fs.mkdirSync(path.join(home, 'src'));
  return { home, keys, dir: tempProject({ git: true }), env: { HOME: home, XDG_STATE_HOME: state } };
}

/** The refusal text of the hook for a tool call, or null when it passes. */
function verdict(w, toolName, toolInput, cwd = w.dir) {
  const r = runHook(SCRIPT, { hook_event_name: 'PreToolUse', tool_name: toolName, tool_input: toolInput, cwd }, w.dir, w.env);
  assert.equal(r.code, 0, r.stderr);
  if (r.stdout === '') return null;
  return JSON.parse(r.stdout).hookSpecificOutput.permissionDecisionReason;
}
const bashIn = (w, command, cwd) => verdict(w, 'Bash', { command }, cwd);

function check(w, passed, refused, cwd) {
  for (const command of passed) assert.equal(bashIn(w, command, cwd), null, `must pass: ${command}`);
  for (const command of refused) assert.equal(bashIn(w, command, cwd), KEY_TEXT, `must be refused: ${command}`);
}

test('FM10: find on a parent folder with a name that no key file has passes', () => {
  const w = world();
  check(
    w,
    [
      "find ~ -maxdepth 6 -type d -name playwright-core -path '*node_modules*'",
      "find ~ -name x",
      "find ~ -iname '*.md' -print0",
      'find / -path /proc -prune -o -name "*.d.ts" -path "*claude-code*" -print',
    ],
    [
      'find ~',
      "find ~ -name '*.key'",
      "find ~ -name 'keys'",
      "find ~ -name '[0-9a-f]*'",
      "find ~ -name '0123456789abcdef.key'",
      'find ~ -name x -exec cat {} +',
      'find ~ -name x -execdir cat {} +',
      'find ~ -name x -delete',
      'find ~ -name x -fprint out.txt',
      'find ~ -name x -o -print',
      'find ~ -name x -o -name y',
      'find ~ ! -name x',
      'find ~ -not -name x',
      'find ~ \\( -name x \\)',
      'find ~ -name x , -print',
      'find ~ -path /proc -prune -o -print',
      'find ~ -path /proc -prune -o -name x',
      'find ~ -maxdepth 2',
      'find ~ -type f',
      `find ${NAMED} -name x`,
      `find ${NAMED}`,
      'find ~/.local -name x -o -name y',
    ],
  );
});

test('FM10: rg, fd and grep -r read the folder operands, not the values of their options', () => {
  const w = world();
  // The cwd is the home folder, so a value read as a folder ("." for a glob) would reach the key folder.
  check(
    w,
    [
      "rg -g '*.ts' pat src",
      "rg --glob '*.ts' -t js pat src",
      "rg -e pat -g '*.ts' src",
      "fd -E '*.md' pat src",
      "grep -rn --include '*.ts' pat src",
      "grep -r --exclude '*.md' --exclude-dir '*cache*' pat src",
      "grep -r -e '*pat' src",
      "grep -rne '*pat' src",
    ],
    [
      "rg -g '*.ts' pat",
      "rg -g '*.ts' pat ~",
      "rg -g '*.ts' pat ~/.local",
      `rg -a pat ${NAMED}`,
      'fd pat ~',
      "fd -E '*.md' pat ~",
      'grep -r pat ~',
      "grep -rn --include '*.ts' pat ~",
      "grep -r -e pat --include '*.ts' ~/.local",
      'grep -r -e src ~',
      `grep -r pat ${NAMED}`,
      'cat ~/.local/state/guilda/keys/0123456789abcdef.key',
      'ls -R ~',
      'ls ~/.local/state/guilda/keys',
      'cp -r ~/.local ./copy',
      'tar -czf x.tgz ~/.local/state',
      'echo x > ~/.local/state/guilda/keys/x.key',
    ],
    w.home,
  );
});

test('FM10: the body of a quoted heredoc to cat or tee is data; a body that runs is not', () => {
  const w = world();
  const doc = (head, body = `the key folder is ${NAMED}\ncat ${NAMED}/x.key`, tail = '') =>
    `${head}\n${body}\nEOF${tail ? `\n${tail}` : ''}`;
  check(
    w,
    [
      doc("cd ~ && cat >> notes.md <<'EOF'"),
      doc("cat >> notes.md <<'EOF'"),
      doc("tee notes.md <<'EOF'"),
      doc('cat >> notes.md <<"EOF"'),
      doc("cat <<-'EOF' > notes.md"),
      `${doc("cat >> notes.md <<'EOF'")}\nls src`,
    ],
    [
      doc('cat >> notes.md <<EOF', `$(cat ${NAMED}/x.key)`),
      doc("bash <<'EOF'"),
      doc("sh <<'EOF'"),
      doc("node <<'EOF'"),
      doc("cat <<'EOF' | bash"),
      doc("cat <<'EOF' | sh"),
      doc(`cat >> ${NAMED}/x.key <<'EOF'`),
      doc("cat >> notes.md <<'EOF'", 'x', `cat ${NAMED}/x.key`),
      doc("cat >> notes.md <<'EOF'", 'x', `cat ${NAMED}/*`),
      `echo "a\ncat <<'EOF'\n$(cat ${NAMED}/x.key)\nEOF\n"`,
      `echo "a\ncat <<'EOF'\n\`cat ${NAMED}/x.key\`\nEOF\n"`,
      `cat >> notes.md <<'EOF'\ncat ${NAMED}/x.key\n`,
    ],
    w.dir,
  );
});

test('FM10: a Write or an Edit is refused by its path only; the text it writes never refuses', () => {
  const w = world();
  const text = `the key folder is ${NAMED}/0123456789abcdef.key`;
  const target = path.join(w.dir, 'notes.md');
  assert.equal(verdict(w, 'Write', { file_path: target, content: text }), null);
  assert.equal(verdict(w, 'Edit', { file_path: target, old_string: text, new_string: `${text} x` }), null);
  assert.equal(verdict(w, 'NotebookEdit', { notebook_path: path.join(w.dir, 'n.ipynb'), new_source: text }), null);
  const key = path.join(w.keys, '0123456789abcdef.key');
  assert.equal(verdict(w, 'Write', { file_path: key, content: 'x' }), KEY_TEXT);
  assert.equal(verdict(w, 'Edit', { file_path: key, old_string: 'a', new_string: 'b' }), KEY_TEXT);
  assert.equal(verdict(w, 'Read', { file_path: key }), KEY_TEXT);
});
