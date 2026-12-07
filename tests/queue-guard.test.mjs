import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import './helpers.mjs';
import { queueFileWrites, queueScriptCall } from '../scripts/lib/queue-guard.mjs';

const project = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guilda queue-guard '));
  fs.mkdirSync(path.join(dir, '.guilda', 'queue'), { recursive: true });
  return dir;
};

test('queueFileWrites finds each of the six forms', () => {
  const dir = project();
  const forms = [
    ['echo x > .guilda/queue/journal.jsonl', ['journal.jsonl']],
    ['echo x | tee -a .guilda/queue/state.json', ['state.json']],
    ['cp other.json .guilda/queue/writer.json', ['writer.json']],
    ['mv other .guilda/queue/lock', ['lock']],
    ['touch .guilda/queue/lock', ['lock']],
    ['rm -f .guilda/queue/state.json', ['state.json']],
  ];
  for (const [command, expected] of forms) assert.deepEqual(queueFileWrites(command, dir, dir), expected, command);
  for (const command of ['cat .guilda/queue/journal.jsonl', 'echo x > .guilda/queue/signals/s.json', 'rm -rf build']) {
    assert.deepEqual(queueFileWrites(command, dir, dir), [], command);
  }
});

test('queueFileWrites fails closed on quotes, nested shells, globs and an open quote', () => {
  const dir = project();
  for (const command of [
    'rm ".guilda/queue/lock"',
    "sh -c 'rm .guilda/queue/lock'",
    'echo "$(rm .guilda/queue/lock)"',
    'rm .guilda/q*/lock',
    'echo "open > .guilda/queue/lock',
    'mv .guilda/queue/lock elsewhere',
    'rm -rf .guilda',
    'cd .guilda && rm queue/lock',
    'echo x # > .guilda/queue/lock',
  ]) {
    assert.ok(queueFileWrites(command, dir, dir).includes('lock'), command);
  }
});

test('queueScriptCall reads a quoted --session', () => {
  assert.deepEqual(queueScriptCall('node scripts/queue.mjs . sync --session "s1"'), { session: 's1', sessions: ['s1'] });
  assert.deepEqual(queueScriptCall("node ./scripts/queue.mjs . sync --session 's1'"), { session: 's1', sessions: ['s1'] });
  assert.deepEqual(queueScriptCall('node scripts/queue.mjs . sync'), { session: null, sessions: [null] });
  // The value of another flag is not a --session.
  assert.equal(queueScriptCall('node scripts/queue.mjs . add T1 --title --session s1').session, null);
});

test('a call of scripts/signal.mjs is not a queue call', () => {
  assert.equal(queueScriptCall('node scripts/signal.mjs . started T1 1'), null);
  assert.equal(queueScriptCall('node "${CLAUDE_PLUGIN_ROOT}/scripts/signal.mjs" . started T1 1'), null);
  assert.equal(queueScriptCall('cat scripts/queue.mjs'), null);
  // A script path from a variable can be the queue script, so it counts.
  assert.notEqual(queueScriptCall('node scripts/$Q.mjs . sync'), null);
  assert.notEqual(queueScriptCall('node "${CLAUDE_PLUGIN_ROOT}/scripts/queue.mjs" . sync'), null);
});

test('a script named queue.mjs counts in any folder, and when it runs with no node', () => {
  for (const command of ['cd scripts && node queue.mjs . sync', 'node ./queue.mjs . sync', './scripts/queue.mjs . sync', 'scripts/queue.mjs . sync --session s1', '"$NODE" scripts/queue.mjs . sync']) {
    assert.notEqual(queueScriptCall(command), null, command);
  }
  assert.equal(queueScriptCall('./scripts/queue.mjs . sync --session s1').session, 's1');
  assert.equal(queueScriptCall('node --test tests/queue.test.mjs'), null);
});

const ALL = ['journal.jsonl', 'state.json', 'lock', 'writer.json'];

test('a quoted heredoc body with x => { writes no queue file', () => {
  const dir = project();
  for (const open of ["<<'EOF'", '<<"EOF"', '<<\\EOF', "<< 'EOF'"]) {
    const command = `cat > tests/greeting.test.mjs ${open}\nconst greet = (x) => x;\n[1].map(x => {\n  return x;\n});\nEOF`;
    assert.deepEqual(queueFileWrites(command, dir, dir), [], command);
  }
});

test('a quoted heredoc body that names a queue file is text', () => {
  const dir = project();
  const command = "cat > notes.md <<'EOF'\necho x > .guilda/queue/state.json\nrm -rf .guilda\nEOF";
  assert.deepEqual(queueFileWrites(command, dir, dir), []);
  // A queue write after the end line is still read.
  assert.deepEqual(queueFileWrites(`${command}\necho x > .guilda/queue/lock`, dir, dir), ['lock']);
});

test('an unquoted heredoc body is still read', () => {
  const dir = project();
  const command = 'cat > notes.md <<EOF\n$(echo x > .guilda/queue/state.json)\nEOF';
  assert.ok(queueFileWrites(command, dir, dir).includes('state.json'));
  assert.ok(queueFileWrites('cat > notes.md <<EOF\nx => {\nEOF', dir, dir).length > 0);
});

test('bash <<quoted heredoc body is still read', () => {
  const dir = project();
  const body = "\necho x > .guilda/queue/state.json\nEOF";
  for (const head of ["bash <<'EOF'", "sh <<'EOF'", "/bin/zsh -s <<'EOF'", "cat <<'EOF' | bash", "eval \"$(cat)\" <<'EOF'",
    "source /dev/stdin <<'EOF'", ". /dev/stdin <<'EOF'", "cat <<'EOF' |\nbash", "bash \\\n<<'EOF'", '"$SH" <<\'EOF\'']) {
    const command = head.includes('\n') ? `${head.split('\n')[0]}${body}\n${head.split('\n')[1]}` : `${head}${body}`;
    assert.ok(queueFileWrites(command, dir, dir).includes('state.json'), command);
  }
});

test('<<- with tabs ends the body', () => {
  const dir = project();
  const command = "cat > a.txt <<-'EOF'\n\tx => {\n\tEOF\necho x > .guilda/queue/writer.json";
  assert.deepEqual(queueFileWrites(command, dir, dir), ['writer.json']);
  // Without the dash, a tab before the delimiter does not end the body: the rest is body.
  assert.deepEqual(queueFileWrites("cat > a.txt <<'EOF'\n\tEOF\necho x > .guilda/queue/writer.json", dir, dir), []);
});

test('a quoted heredoc with no end line', () => {
  const dir = project();
  assert.deepEqual(queueFileWrites("cat > a.txt <<'EOF'\nx => {\necho x > .guilda/queue/lock", dir, dir), []);
});

test('the redirect of the heredoc command line still counts', () => {
  const dir = project();
  assert.deepEqual(queueFileWrites("cat > .guilda/queue/state.json <<'EOF'\n{}\nEOF", dir, dir), ['state.json']);
  assert.deepEqual(queueFileWrites("cat <<'EOF' > .guilda/queue/lock\nx\nEOF", dir, dir), ['lock']);
});

test('two heredocs on one line are read in order', () => {
  const dir = project();
  const quotedThenOpen = "cat <<'A' - <<B > out.txt\nx => {\nA\n$(rm .guilda/queue/lock)\nB";
  assert.ok(queueFileWrites(quotedThenOpen, dir, dir).includes('lock'));
  const bothQuoted = "cat <<'A' - <<'B' > out.txt\nx => {\nA\ny => {\nB\ntouch .guilda/queue/journal.jsonl";
  assert.deepEqual(queueFileWrites(bothQuoted, dir, dir), ['journal.jsonl']);
});

test('a heredoc mark inside quotes, a comment or arithmetic is not a heredoc', () => {
  const dir = project();
  for (const command of [
    "echo \"<<'EOF'\"\nrm .guilda/queue/lock\nEOF",
    "echo x # <<'EOF'\nrm .guilda/queue/lock\nEOF",
    "x=$((1<<'EOF'))\nrm .guilda/queue/lock\nEOF",
    "echo \"a\nb\" <<'EOF'\nrm .guilda/queue/lock\nEOF",
  ]) {
    assert.ok(queueFileWrites(command, dir, dir).includes('lock'), command);
  }
  assert.deepEqual(queueFileWrites('echo x > .guilda/queue/lock', dir, dir), ['lock']);
  assert.ok(ALL.length === 4);
});

test('a delimiter word with $ or a backslash in double quotes is not followed', () => {
  const dir = project();
  for (const open of ["<<$'EOF'", '<<$"EOF"', '<<"A\\$B"', '<<"E\\OF"']) {
    const command = `cat > a.txt ${open}\nx\nEOF\nA$B\necho x > .guilda/queue/lock`;
    assert.ok(queueFileWrites(command, dir, dir).includes('lock'), command);
  }
});

test('a quoted body is text only for cat or tee', () => {
  const dir = project();
  const body = "\necho x > .guilda/queue/state.json\nEOF";
  for (const head of ["ksh <<'EOF'", "mksh <<'EOF'", "fish <<'EOF'", "python - <<'EOF'", "cat <<'EOF' | sh",
    "xargs -0 cat <<'EOF'", "sudo cat <<'EOF'", "./cat <<'EOF'", "PATH=bin cat <<'EOF'", "{ cat <<'EOF'; } | sh",
    "eval $(cat <<'EOF')", "tee >(sh) <<'EOF'"]) {
    assert.ok(queueFileWrites(`${head}${body}`, dir, dir).includes('state.json'), head);
  }
  assert.ok(queueFileWrites(`cat() { bash; }\ncat <<'EOF'${body}`, dir, dir).includes('state.json'));
  for (const head of ["tee f.txt <<'EOF'", "cat <<'EOF'", "command cat > a <<'EOF'", "/bin/cat > a <<'EOF'",
    "echo a; cat > b <<'EOF'"]) {
    assert.deepEqual(queueFileWrites(`${head}\nx => {${body}`, dir, dir), [], head);
  }
});

test('a PATH change by read, printf -v, +=, declare, export or a nameref keeps the body', () => {
  const dir = project();
  const body = "\necho x > .guilda/queue/state.json\nEOF";
  for (const change of ['read PATH', 'printf -v PATH %s bin', 'PATH+=:bin', 'declare PATH=bin', 'export PATH',
    'declare -n x=PATH']) {
    assert.ok(queueFileWrites(`${change}\ncat <<'EOF'${body}`, dir, dir).includes('state.json'), change);
  }
});

test('a split or indirect variable name keeps the body; a plain cat heredoc still drops it', () => {
  const dir = project();
  const body = "\necho x > .guilda/queue/state.json\nEOF";
  for (const change of ['read P"A"TH', "eval 'PA''TH=x'", 'p=PA; read ${p}TH']) {
    assert.ok(queueFileWrites(`${change}\ncat <<'EOF'${body}`, dir, dir).includes('state.json'), change);
  }
  assert.deepEqual(queueFileWrites(`cat <<'EOF'\nx => {${body}`, dir, dir), []);
});

test('a text with an unsafe word or first word keeps every body', () => {
  const dir = project();
  const body = "\necho x > .guilda/queue/state.json\nEOF";
  for (const head of ["let PA'TH'=1\ncat <<'EOF'", "(( ${p}TH=1 ))\ncat <<'EOF'", "wait -p ${p}TH\ncat <<'EOF'",
    "if true; then . ./f; cat <<'EOF'", "for x in a; do . ./f; cat <<'EOF'", "if false; then :; else . ./f; cat <<'EOF'",
    "! . ./f; cat <<'EOF'", "cat $f <<'EOF'"]) {
    assert.ok(queueFileWrites(`${head}${body}`, dir, dir).includes('state.json'), head);
  }
  for (const head of ["cat <<'EOF'", "tee -a f.txt <<'EOF'", "cat > a.txt >> b.txt <<\"EOF\""]) {
    assert.deepEqual(queueFileWrites(`${head}\nx => {${body}`, dir, dir), [], head);
  }
});

test('a node, git or npm command after a body keeps the body', () => {
  const dir = project();
  const body = "\necho x > .guilda/queue/state.json\nEOF";
  for (const run of ['node x.js', 'true && npm test', 'true && git commit']) {
    assert.ok(queueFileWrites(`cat > x.js <<'EOF'${body}\n${run}`, dir, dir).includes('state.json'), run);
  }
});

test('tick.mjs and watch.mjs are queue script calls', () => {
  assert.deepEqual(queueScriptCall('node scripts/tick.mjs . --session s1'), { session: 's1', sessions: ['s1'] });
  assert.deepEqual(queueScriptCall('node "${CLAUDE_PLUGIN_ROOT}/scripts/watch.mjs" . --session s1'), { session: 's1', sessions: ['s1'] });
  assert.deepEqual(queueScriptCall('node scripts/tick.mjs .'), { session: null, sessions: [null] });
  assert.equal(queueScriptCall('node scripts/ticks.mjs . --session s1'), null);
});

test('tick.mjs --json --session X reads the session', () => {
  assert.equal(queueScriptCall('node scripts/tick.mjs . --json --session s7').session, 's7');
  assert.equal(queueScriptCall('node scripts/watch.mjs . --summary --session s7').session, 's7');
  assert.equal(queueScriptCall('node scripts/queue.mjs . sync --json --session s7').session, 's7');
});

test('S51-8: a variable program word stays a queue call with no session (locks the R32 law)', () => {
  assert.deepEqual(queueScriptCall('for f in a b; do $RUNNER $f; done'), { session: null, sessions: [null] });
});

test('S51-9: a split name stays a queue call', () => {
  assert.notEqual(queueScriptCall('a=que; node ${a}ue.mjs . claim --session s1'), null);
  assert.notEqual(queueScriptCall('P=que; P="${P}ue.mjs"; node $P /tmp/x claim --session s1'), null);
});

test('HOOK-1 A1: a heredoc delimiter line with CR, VT, FF or a non-ASCII space keeps every body for R32', () => {
  const dir = project();
  for (const end of ['\r', '\v', '\f', ' ']) {
    const command = `cat > notes.md <<'EOF'${end}\nEOF${end}\necho x > .guilda/queue/state.json\nEOF`;
    assert.ok(queueFileWrites(command, dir, dir).includes('state.json'), JSON.stringify(command));
  }
  assert.ok(queueFileWrites("cat > notes.md <<'EOF'\r\nEOF\r\necho x > .guilda/queue/state.json\r\nEOF\r\n", dir, dir).includes('state.json'));
});

test('HOOK-1 B3: a NUL or another control character in the delimiter line keeps every body for R32', () => {
  const dir = project();
  for (const ch of ['\u0000', '\u0001', '\u001b']) {
    const command = `cat > notes.md <<'EOF${ch}'\nEOF\necho x > .guilda/queue/state.json\nEOF${ch}`;
    assert.ok(queueFileWrites(command, dir, dir).includes('state.json'), JSON.stringify(command));
  }
});

test('HOOK-1 A5: a literal queue script name after the script word still counts; a variable does not', () => {
  assert.notEqual(queueScriptCall('node /tmp/run.mjs scripts/queue.mjs . sync'), null);
  assert.notEqual(queueScriptCall('node /tmp/run.mjs ./tick.mjs'), null);
  assert.equal(queueScriptCall('while read c k; do node /x/trace.mjs /p ack "$c" "$k"; done < f'), null);
});

test('HOOK-1 F4: the script word is the first word after node and its known options', () => {
  // A literal script that is not a queue script: the words after it are its arguments, also a variable.
  assert.equal(queueScriptCall('while read c k; do node /x/trace.mjs /p ack "$c" "$k"; done < f'), null);
  assert.equal(queueScriptCall('node scripts/trace.mjs . ack $ID'), null);
  assert.equal(queueScriptCall('node --test tests/queue.test.mjs'), null);
  // A variable or a glob in the script position, an option that can take a value, or a redirect still counts.
  for (const command of ['node "$S" . sync', 'node $S . sync', 'node scripts/*.mjs . sync', 'node --inspect scripts/queue.mjs . sync',
    'node -r ./x.cjs scripts/queue.mjs . sync', 'node --foo x scripts/queue.mjs', 'node - < scripts/queue.mjs', 'node < scripts/queue.mjs',
    '"$N" /x/trace.mjs $c', 'node -- scripts/queue.mjs . sync']) {
    assert.notEqual(queueScriptCall(command), null, command);
  }
});
