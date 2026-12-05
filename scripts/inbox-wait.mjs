#!/usr/bin/env node
// The wait of the main session for the supervisor run (0.5.1 F5, T5). It writes nothing.
// Usage: node scripts/inbox-wait.mjs <projectDir> [--interval <seconds>] [--delivered <id>]...
// At each read it checks the mailboxes of `architect` and `main` through the bus library (never through bus.mjs).
// A pending message whose id was not passed with --delivered: it prints `message <address> <id>` and exits 0. The
// main passes one --delivered for each message of its last `pending` read, so a message that came after that read
// ends the wait at once, even when it came before the start of the wait.
// A run that was live at the start and is gone now: it prints `supervisor ended` and exits 0.
// Exit codes: 0 a line was printed, 1 bad input, 2 read error.
import fs from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { readMailbox, pendingOf, MESSAGE_ID } from './lib/bus.mjs';
import { liveRun } from './lib/supervisor-state.mjs';

const USAGE = 'usage: node scripts/inbox-wait.mjs <projectDir> [--interval <seconds>] [--delivered <id>]...';
const DEFAULT_INTERVAL_SEC = 10;
const MIN_INTERVAL_SEC = 1;
const MAX_INTERVAL_SEC = 3600;
const MS_PER_SECOND = 1000;
/** The mailboxes that end the wait, in the order of the read. */
export const WATCHED = Object.freeze(['architect', 'main']);

const out = (text) => process.stdout.write(`${text}\n`);

function parseArgs(argv) {
  let interval = DEFAULT_INTERVAL_SEC;
  const delivered = new Set();
  const positional = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--interval') {
      const v = argv[++i];
      if (v === undefined || !/^[0-9]{1,5}$/.test(v)) return null;
      interval = Number(v);
      if (interval < MIN_INTERVAL_SEC || interval > MAX_INTERVAL_SEC) return null;
    } else if (a === '--delivered') {
      const v = argv[++i];
      if (v === undefined || !MESSAGE_ID.test(v)) return null;
      delivered.add(v);
    } else if (a.startsWith('--')) return null;
    else positional.push(a);
  }
  if (positional.length !== 1) return null;
  return { projectDir: positional[0], interval, delivered };
}

/**
 * The first pending message of the watched mailboxes as `message <address> <id>`, or null. A message whose ID is in
 * `delivered` (the main read it already) is skipped.
 */
export function firstPending(projectDir, delivered = new Set()) {
  for (const address of WATCHED) {
    const first = pendingOf(readMailbox(projectDir, address)).find((m) => !delivered.has(m.id));
    if (first) return `message ${address} ${first.id}`;
  }
  return null;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args === null || !fs.existsSync(args.projectDir) || !fs.statSync(args.projectDir).isDirectory()) {
    process.stderr.write(`${USAGE}\n`);
    return 1;
  }
  const { projectDir, interval, delivered } = args;
  const wasLive = liveRun(projectDir) !== null;
  for (;;) {
    const found = firstPending(projectDir, delivered);
    if (found !== null) {
      out(found);
      return 0;
    }
    if (wasLive && liveRun(projectDir) === null) {
      out('supervisor ended');
      return 0;
    }
    await sleep(interval * MS_PER_SECOND);
  }
}

try {
  process.exitCode = await main();
} catch (err) {
  process.stderr.write(`io-error: ${err.message}\n`);
  process.exitCode = 2;
}
