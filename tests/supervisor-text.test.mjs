import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { REPO_ROOT } from './helpers.mjs';

// Normalize CRLF: with core.autocrlf, a Windows checkout has CRLF line ends.
const read = (rel) => fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
const SUPERVISOR = read('agents/supervisor.md');
const SKILL = read('skills/architect/SKILL.md');

const FRONT = SUPERVISOR.match(/^---\n([\s\S]*?)\n---\n/)[1];
const DESCRIPTION = FRONT.match(/^description: (.*)$/m)[1];

/** The text of one step bullet of supervisor.md, from "- `<name>`:" up to the next bullet of the same level. */
function bullet(name) {
  const lines = SUPERVISOR.split('\n');
  const start = lines.findIndex((l) => l.startsWith(`   - \`${name}\`:`));
  assert.ok(start >= 0, `step ${name} found`);
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((l) => /^ {3}- `/.test(l) || /^\d+\. /.test(l));
  return [lines[start], ...(end < 0 ? rest : rest.slice(0, end))].join('\n');
}

/** The text of the "Queue and trace" section of the skill. */
function queueSection() {
  const lines = SKILL.split('\n');
  const start = lines.indexOf('## Queue and trace');
  assert.ok(start >= 0, 'section found');
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((l) => l.startsWith('## '));
  return (end < 0 ? rest : rest.slice(0, end)).join('\n');
}

const SLEEP = '`S/tick.mjs <dir> --record sleep --until <until of the step> --session <session id>`';
const WATCH = '`S/watch.mjs <dir> --session <session id> --while-busy`';

test('supervisor.md: only the launcher starts the supervisor (R36)', () => {
  assert.match(DESCRIPTION, /scripts\/supervisor-launch\.mjs/);
  assert.doesNotMatch(DESCRIPTION, /claude --agent guilda:supervisor/);
  assert.match(SUPERVISOR, /Only the launcher starts you \(R36\)\./);
});

test('supervisor.md: the pause step records only the sleep, with no limit-stop, no arm and no watch', () => {
  const b = bullet('pause');
  assert.ok(b.includes(`Run only ${SLEEP}`), b);
  assert.match(b, /Then end the turn\./);
  assert.match(b, /Run no `limit-stop` record, no `resume\.mjs arm` and no watch\./);
  assert.doesNotMatch(b, /--record limit-stop --until/);
  assert.doesNotMatch(b, /resume\.mjs <dir> arm/);
});

test('supervisor.md: the wait-user step ends the turn, and the run ends only when no agent is busy', () => {
  const b = bullet('wait-user');
  assert.match(b, /End the turn\./);
  assert.match(b, /The run ends only when no agent is busy\./);
  assert.match(bullet('pause'), /The run ends only when no agent is busy\./);
});

test('supervisor.md: the watch step runs in the background with the Bash timeout 7200000', () => {
  const b = bullet('watch');
  assert.match(b, /`slots\.busy` is over 0/);
  assert.ok(b.includes(`start ${WATCH}`), b);
  assert.match(b, /`run_in_background: true`/);
  assert.match(b, /Bash `timeout` parameter 7200000/);
  assert.match(b, /The run stays alive while an agent is busy, and it gets a new turn when the watch ends\./);
  assert.match(b, /If no agent is busy, end the turn\./);
  assert.doesNotMatch(SUPERVISOR, /timeout[^\n]*\b600000\b/);
});

test('supervisor.md has the Bash timeout 7200000 and run_in_background for the background watch', () => {
  assert.match(SUPERVISOR, /7200000/);
  assert.match(SUPERVISOR, /run_in_background: true/);
  assert.doesNotMatch(SUPERVISOR, /\b600000\b/);
  assert.doesNotMatch(SUPERVISOR, /\b1200000\b/);
});

test('supervisor.md: the read-bus step releases a task on the text release <task> from architect or main', () => {
  const b = bullet('read-bus');
  assert.match(b, /message from `architect` or `main` has the text `release <task>` alone/);
  assert.match(b, /message from `architect` or `main` has the text `hold-all` or `release-all` alone/);
  assert.match(b, /only the main session can send it/);
  assert.ok(b.includes('`S/queue.mjs <dir> release <task> --session <session id>`'), b);
  assert.match(b, /, then reply\. Then run `S\/queue\.mjs <dir> sync/);
  assert.match(b, /`S\/queue\.mjs <dir> sync --session <session id>` before the next `tick --json`/);
});

test('supervisor.md: the finish step writes the summary with Status done, reports to main, unclaims and ends', () => {
  const b = bullet('finish');
  assert.ok(b.includes('`S/tick.mjs <dir> --summary --status done --session <session id>`'), b);
  assert.match(b, /--to main --type report/);
  assert.match(b, /`Status: done`/);
  assert.match(b, /`S\/queue\.mjs <dir> unclaim --session <session id>`/);
  assert.match(b, /End the turn\./);
});

test('supervisor.md: each Agent prompt of an Executor and a Reviewer gets the three lines', () => {
  for (const line of [
    'Use `git -C <worktree>` for each git command.',
    'Run one command in each Bash call.',
    'Give each long command the Bash `timeout` parameter.',
  ]) {
    assert.ok(SUPERVISOR.split('\n').some((l) => l.trim() === line), line);
  }
  assert.match(SUPERVISOR, /prompt of each Executor and each Reviewer/);
});

test('supervisor.md: the output format names done, stopped and restart-limit', () => {
  assert.match(SUPERVISOR, /^Status: done \| stopped \| restart-limit$/m);
  assert.doesNotMatch(SUPERVISOR, /stopped-at-floor/);
});

test('supervisor.md has no /loop step', () => {
  assert.doesNotMatch(SUPERVISOR, /\/loop/);
});

test('supervisor.md has no git switch, and names the work worktree and git -C for the merge', () => {
  assert.doesNotMatch(SUPERVISOR, /git switch/);
  assert.ok(
    SUPERVISOR.includes('`git -C <dir> worktree add -b work/<work id> ../<repo>.worktrees/work-<work id> <base>`'),
    'worktree add line',
  );
  assert.ok(
    SUPERVISOR.includes('`git -C ../<repo>.worktrees/work-<work id> merge <task branch>`'),
    'merge line',
  );
  assert.match(SUPERVISOR, /Never switch the checkout of `<dir>`\./);
  assert.match(SUPERVISOR, /reuse its worktree/);
  assert.doesNotMatch(SUPERVISOR, /git merge --no-ff/);
});

test('supervisor.md says that the user merges work/<work id>', () => {
  assert.match(SUPERVISOR, /The user merges `work\/<work id>` by hand\./);
  assert.match(SUPERVISOR, /You never merge it into `main`\./);
});

test('supervisor.md teaches the role law forms of a git command', () => {
  assert.match(SUPERVISOR, /one simple command `git -C <literal path> \.\.\.`/);
  for (const word of ['`cd`', '`\\$\\(\\.\\.\\.\\)`', '`gh`', '`GIT_\\*` variable', '`git -c`']) {
    assert.match(SUPERVISOR, new RegExp(word), word);
  }
});

const CMD = 'node <plugin root>/scripts/supervisor-launch.mjs <project> start --auto --session <id>';

test('skill: the start after queue init and at the start of each session', () => {
  const s = queueSection();
  assert.ok(s.includes(`\`${CMD}\``), 'the start command');
  assert.match(s, /After `queue\.mjs init` of an approved plan, run `node <plugin root>\/scripts\/supervisor-launch\.mjs/);
  assert.match(s, /At the start of each session in a project whose queue has work, run the same command\./);
  assert.match(s, /Exit 3 and exit 5 are normal\./);
});

test('skill: the wait is a background Bash with the timeout 7200000 and a command line with no bus.mjs', () => {
  const s = queueSection();
  const cmd = s.match(/`(node <plugin root>\/scripts\/inbox-wait\.mjs <project> --delivered <id>)`/);
  assert.ok(cmd, 'the wait command is in backticks');
  assert.doesNotMatch(cmd[1], /bus\.mjs/);
  assert.match(s, /Pass one `--delivered <id>` for each message id of your last `bus\.mjs pending` read of `architect` and `main`\./);
  const para = s.split('\n').find((l) => l.includes('inbox-wait.mjs'));
  assert.match(para, /`run_in_background: true`/);
  assert.match(para, /Bash `timeout` parameter 7200000/);
  assert.match(s, /read `bus\.mjs pending` of `architect` and `main`/);
  assert.match(s, /Start the wait again while `status` prints `running`\./);
  assert.ok(s.includes('`node <plugin root>/scripts/supervisor-launch.mjs <project> status`'), 'status command');
});

test('skill: the answer of the user goes as a reply release <task>', () => {
  assert.match(queueSection(), /bus\.mjs <project> send --from main --to supervisor --type reply --text "release <task>"/);
  assert.doesNotMatch(queueSection(), /--from architect --to supervisor/);
});

test('skill: the stop and the no-hook line', () => {
  const s = queueSection();
  assert.ok(s.includes('`node <plugin root>/scripts/supervisor-launch.mjs <project> stop --session <id>`'), 'stop command');
  assert.match(s, /No hook starts the supervisor \(R36\)\./);
});
