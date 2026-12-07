import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { tempProject, runHook, MINIMAL_CONFIG } from './helpers.mjs';

// FM10 (hook false matches, 2026-12-07): the away guard (R39 and R40) refused commands of an agent in a neighbor
// project. A glob that names a folder, a syntax check of node, a stdin script of python and a plain `sed -n` run no
// guilda script. Each real form stays refused: a read of the away folder, a run of the away script, a council open
// and a report send, also from an interpreter body that names them.
const SCRIPT = 'scripts/hooks/pre-tool-use.mjs';
const NEUTRAL_TEXT = 'This waits. Go on with the rest.';

function setup() {
  const dir = tempProject({ config: MINIMAL_CONFIG });
  const top = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fm10-home-')));
  const xdg = path.join(top, '.local', 'state');
  fs.mkdirSync(path.join(xdg, 'guilda', 's'), { recursive: true });
  const agent = (command, cwd = dir) =>
    runHook(SCRIPT, { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, cwd, agent_id: 'a-1', agent_type: 'general-purpose' }, dir, { XDG_STATE_HOME: xdg });
  return { dir, top, xdg, agent };
}
const allow = (r) => {
  assert.equal(r.code, 0);
  assert.equal(r.stdout, '');
};
const deny = (r) => {
  assert.equal(r.code, 0);
  const d = JSON.parse(r.stdout).hookSpecificOutput;
  assert.equal(d.permissionDecision, 'deny');
  return d.permissionDecisionReason;
};

test('FM10: a python stdin script and a glob read of a neighbor project pass', () => {
  const { dir, agent } = setup();
  const body = "import re\np='scripts/a.mjs'\ns=open(p).read()\nopen(p,'w').write(s)";
  allow(agent(`cd ${dir} && python3 - <<'EOF'\n${body}\nEOF\ngrep -n 'x' tests/*.mjs scripts/*.mjs; git diff --name-only --diff-filter=U`));
  allow(agent(`cd ${dir} && python3 - <<'EOF'\n${body}\nEOF\ngrep -n '^const' scripts/*.mjs | head`));
});

test('FM10: a node syntax check passes', () => {
  const { dir, agent } = setup();
  allow(agent(`cd ${dir} && node --check scripts/a.mjs && node --check tests/b.mjs && echo OK; grep -n x scripts/*.mjs`));
});

test('FM10: a glob that names folders only, with sleep and date, passes', () => {
  const { dir, agent } = setup();
  allow(agent(`cd ${dir} && grep -n x scripts/lib/*.mjs | head -3; sleep 2; R=state; ls $R/sessions/ 2>/dev/null; for d in $R/sessions/*/; do ls $d; echo "p: $(cat $d/p.pid 2>/dev/null)"; done; date +%T`));
  // node -e is no reader, so only the trailing slash shows that the glob names folders.
  allow(agent(`cd ${dir} && R=state; ls $R/sessions/*/ 2>/dev/null | head -30; node -e 'console.log(1)' $R/panel.json`));
});

test('FM10: a plain sed print that names the away library passes', () => {
  const { dir, agent } = setup();
  allow(agent(`cd ${dir} && sed -n 1140,1160p scripts/hooks/pre-tool-use.mjs; grep -n "walk" scripts/lib/away.mjs | head -30; grep -n x scripts/lib/*.mjs | head`));
});

test('FM10: the real away reads and runs stay refused, also from an interpreter body', () => {
  const { dir, xdg, agent } = setup();
  for (const command of [
    // the stdin script of python is no excuse for a glob that another program can run
    `cd ${dir} && python3 - <<'EOF'\nx=1\nEOF\nls scripts/a*.mjs | sh`,
    `cd ${dir} && python3 - <<'EOF'\nx=1\nEOF\nnode scripts/a*.mjs status`,
    `cd ${dir} && python3 scripts/a*.mjs`,
    `cd ${dir} && python3 - x <<'EOF'\nx=1\nEOF\ncat scripts/*; node scripts/aw?y.mjs`,
    // node without --check runs the script that the glob names
    `cd ${dir} && node --check a.mjs; node scripts/a*.mjs status`,
    `cd ${dir} && node -e 'x' scripts/a*.mjs`,
    // a glob that can name the script is a run form when the program is not a reader
    `cd ${dir} && sleep 1; node scripts/a*.mjs status`,
    // a sed with the e flag runs a command
    `cd ${dir} && sed -i 's/a/b/e' f; cat scripts/*`,
    // a body that names the away folder or the away script
    `cd ${dir} && python3 - <<'EOF'\nimport os\nprint(os.listdir('${path.join(xdg, 'guilda', 's')}'))\nEOF`,
    `cd ${dir} && python3 - <<'EOF'\nimport os\nprint(os.listdir(os.path.expanduser('~/.local/state/guilda/s')))\nEOF`,
    `cd ${dir} && python3 - <<'EOF'\nimport subprocess\nsubprocess.run(['scripts/away.mjs', '.', 'status'])\nEOF`,
    `cd ${dir} && python3 - <<'EOF'\nx=1\nEOF\ngrep -n x scripts/*.mjs; cat ${path.join(xdg, 'guilda', 's')}/*`,
    // the away script, the council open and the report send as programs
    `cd ${dir} && node scripts/away.mjs . status`,
    `cd ${dir} && node scripts/council.mjs open x`,
    `cd ${dir} && node scripts/report-send.mjs draft.json`,
    `cd ${dir} && python3 - <<'EOF'\nx=1\nEOF\nnode scripts/council.mjs open x`,
    `cd ${dir} && python3 - <<'EOF'\nx=1\nEOF\nnode scripts/report-send.mjs draft.json`,
  ]) assert.equal(deny(agent(command)), NEUTRAL_TEXT, command);
});
