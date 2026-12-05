// A stand-in for the supervisor wrapper in the launcher stop tests. It never reads the stop marker.
// Usage: node fake-wrapper.mjs <term | ignore | none> <out file> supervisor-run.mjs <run id>
// The words `supervisor-run.mjs` and the run ID make its command line pass the identity check of liveRun.
// Mode `term`: on SIGTERM it writes the time to <out file> and exits 143. Mode `ignore`: it writes the time and lives on.
// Mode `none`: it has no SIGTERM handler, as a wrapper before its handler is set, so SIGTERM ends it at once.
// It ends by itself after 60 s.
import fs from 'node:fs';

const TERM_EXIT = 143;
const LIFE_MS = 60000;
const [mode, out] = process.argv.slice(2);

if (mode !== 'none') {
  process.on('SIGTERM', () => {
    fs.appendFileSync(out, `${Date.now()}\n`);
    if (mode === 'term') process.exit(TERM_EXIT);
  });
}
setTimeout(() => process.exit(0), LIFE_MS);
