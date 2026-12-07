import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { tempProject, runHook, MINIMAL_CONFIG } from './helpers.mjs';

// 0.5.3 round 2 (R39): a find over a parent of the away folder passes for a subagent when its filters cannot reach the
// away state, as the same find passes R34. Each find that can read, run or print an away file stays refused.
const SCRIPT = 'scripts/hooks/pre-tool-use.mjs';

function setup() {
  const dir = tempProject({ config: MINIMAL_CONFIG });
  const top = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fm10-r2b-home-')));
  const xdg = path.join(top, '.local', 'state');
  fs.mkdirSync(path.join(xdg, 'guilda', 's'), { recursive: true });
  fs.writeFileSync(path.join(xdg, 'guilda', 's', '0123456789abcdef.json'), '{}\n');
  const agent = (command, cwd = dir) =>
    runHook(SCRIPT, { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, cwd, agent_id: 'a-1', agent_type: 'general-purpose' }, dir, { HOME: top, XDG_STATE_HOME: xdg });
  return { top, xdg, agent };
}
const denied = (r) => {
  assert.equal(r.code, 0);
  return r.stdout !== '' && JSON.parse(r.stdout).hookSpecificOutput.permissionDecision === 'deny';
};

test('R39 find walk: a find on a parent folder with names that the away state cannot have passes', () => {
  const { xdg, agent } = setup();
  for (const command of [
    'find / -path /proc -prune -o -name "*.d.ts" -path "*claude-code*" -print 2>/dev/null | head',
    'find / -path /proc -prune -o -name "*.d.ts" -path "*claude-code*" -print 2>/dev/null | grep -v node_modules/@types | head',
    "find ~ -maxdepth 6 -type d -name playwright-core -path '*node_modules*' 2>/dev/null | head -5",
    "find ~ -iname '*.md' -print0",
    'find / -name x',
    `find ${xdg}/guilda -name x`,
    "find ~ -name '*.json5'",
    "find ~ -name 'package.json'",
    "find ~ -name '0123456789abcde.json'",
  ]) assert.equal(denied(agent(command)), false, `must pass: ${command}`);
});

test('R39 find walk: a find that can read, run or print an away file stays refused', () => {
  const { xdg, agent } = setup();
  for (const command of [
    'find ~',
    'find / -name x -exec cat {} +',
    'find ~ -name x -execdir cat {} ;',
    'find ~ -name x -delete',
    'find ~ -name x -fprint out.txt',
    'find ~ -name x -not -name y',
    'find ~ -name x ! -name y',
    'find ~ -name x -o -print',
    'find ~ -name x -o -name y -o -name z',
    'find ~ -name x , -name y',
    'find ~ -name "*.json"',
    'find ~ -name "*"',
    'find ~ -name s',
    'find ~ -iname "S"',
    'find ~ -name "????????????????.json"',
    'find ~ -name "0123456789abcdef.json"',
    'find ~ -name "[0-9a-f]*.json"',
    'find ~ -name "*.tmp"',
    'find ~ -name "*.{json,md}"',
    'find ~ -name "guil*"',
    `find ${xdg}/guilda/s -name x`,
    'find ~/.local/state/guilda/s -name x',
  ]) {
    assert.equal(denied(agent(command)), true, `must be refused: ${command}`);
  }
  assert.equal(denied(agent('find . -name x', path.join(xdg, 'guilda', 's'))), true, 'a start point inside the away folder');
});
