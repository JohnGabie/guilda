#!/usr/bin/env node
// The wait of the main session for the supervisor run (0.5.1 F5, T5). It writes nothing.
// Usage: node scripts/inbox-wait.mjs <projectDir> [--interval <seconds>] [--include-pending]
// At each read it checks the mailboxes of `architect` and `main` through the bus library (never through bus.mjs).
// A pending message that arrived after the start: it prints `message <address> <id>` and exits 0. The messages that
// were in the mailboxes at the start never end the wait. With --include-pending, any pending message ends it.
// A run that was live at the start and is gone now: it prints `supervisor ended` and exits 0.
// Exit codes: 0 a line was printed, 1 bad input, 2 read error.
import fs from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { readMailbox, pendingOf } from './lib/bus.mjs';
import { liveRun } from './lib/supervisor-state.mjs';

const USAGE = 'usage: node scripts/inbox-wait.mjs <projectDir> [--interval <seconds>] [--include-pending]';
const DEFAULT_INTERVAL_SEC = 10;
const MIN_INTERVAL_SEC = 1;
const MAX_INTERVAL_SEC = 3600;
const MS_PER_SECOND = 1000;
/** The mailboxes that end the wait, in the order of the read. */
export const WATCHED = Object.freeze(['architect', 'main']);

const out = (text) => process.stdout.write(`${text}\n`);

function parseArgs(argv) {
  let interval = DEFAULT_INTERVAL_SEC;
  let includePending = false;
  const positional = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--interval') {
      const v = argv[++i];
      if (v === undefined || !/^[0-9]{1,5}$/.test(v)) return null;
      interval = Number(v);
      if (interval < MIN_INTERVAL_SEC || interval > MAX_INTERVAL_SEC) return null;
    } else if (a === '--include-pending') includePending = true;
    else if (a.startsWith('--')) return null;
    else positional.push(a);
  }
  if (positional.length !== 1) return null;
  return { projectDir: positional[0], interval, includePending };
}

/** The IDs of the messages in the watched mailboxes now, pending or not. A mailbox is append-only. */
export function knownIds(projectDir) {
  const ids = new Set();
  for (const address of WATCHED) for (const l of readMailbox(projectDir, address)) if (typeof l.id === 'string') ids.add(l.id);
  return ids;
}

/**
 * The first pending message of the watched mailboxes as `message <address> <id>`, or null. A message whose ID is in
 * `known` (the messages at the start of the wait) is skipped.
 */
export function firstPending(projectDir, known = new Set()) {
  for (const address of WATCHED) {
    const first = pendingOf(readMailbox(projectDir, address)).find((m) => !known.has(m.id));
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
  const { projectDir, interval, includePending } = args;
  const known = includePending ? new Set() : knownIds(projectDir);
  const wasLive = liveRun(projectDir) !== null;
  for (;;) {
    const found = firstPending(projectDir, known);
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
