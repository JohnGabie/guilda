// The parent temp folder of a test run: made with mkdtemp under the OS temp folder, marked with a token, and removed at
// the end of the run only when checkRemovable finds no problem. Used by scripts/test-run.mjs and tests/helpers.mjs.
// The user decided this removal on 2026-12-07 (P2 exception).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const PARENT_PREFIX = 'guilda-test-run-';
export const MARKER_NAME = '.guilda-test-run';
export const KEEP_FLAG = '--keep';
export const KEEP_ENV = 'GUILDA_TEST_KEEP';
const TOKEN_BYTES = 16;

/** True when the user asked to keep the parent: the env value 1. */
export function keepRequested(env = process.env) {
  return env[KEEP_ENV] === '1';
}

/** Make a parent under tmpRoot and its marker. Returns { parent, token }. Deletes nothing. */
export function makeParent(tmpRoot) {
  const parent = fs.mkdtempSync(path.join(tmpRoot, PARENT_PREFIX));
  const token = crypto.randomBytes(TOKEN_BYTES).toString('hex');
  fs.writeFileSync(path.join(parent, MARKER_NAME), `${JSON.stringify({ pid: process.pid, token })}\n`, { flag: 'wx' });
  return { parent, token };
}

/** True when dir is a parent that a runner made: the prefix, a real folder (not a link), and a regular marker file. */
export function isRunParent(dir) {
  if (typeof dir !== 'string' || !path.isAbsolute(dir) || !path.basename(dir).startsWith(PARENT_PREFIX)) return false;
  try {
    const st = fs.lstatSync(dir);
    return st.isDirectory() && !st.isSymbolicLink() && fs.lstatSync(path.join(dir, MARKER_NAME)).isFile();
  } catch {
    return false;
  }
}

/**
 * Pure check: returns null when `parent` may be removed, or the reason to keep it. It reads only and deletes nothing.
 * Each check must pass: an absolute path, directly inside tmpRoot (by text and by real path), the name prefix, a real
 * folder and not a symbolic link, and a regular marker file that holds the same token.
 */
export function checkRemovable(parent, { tmpRoot, token } = {}) {
  if (typeof parent !== 'string' || !path.isAbsolute(parent)) return 'not an absolute path';
  if (typeof tmpRoot !== 'string' || !path.isAbsolute(tmpRoot)) return 'no absolute tmp root';
  if (typeof token !== 'string' || token === '') return 'no run token';
  if (path.dirname(path.resolve(parent)) !== path.resolve(tmpRoot)) return 'outside the tmp root';
  if (!path.basename(parent).startsWith(PARENT_PREFIX)) return `wrong prefix, not ${PARENT_PREFIX}`;
  let st;
  try {
    st = fs.lstatSync(parent);
  } catch {
    return 'missing';
  }
  if (st.isSymbolicLink()) return 'a symbolic link';
  if (!st.isDirectory()) return 'not a folder';
  let realParent;
  let realRoot;
  try {
    realParent = fs.realpathSync(parent);
    realRoot = fs.realpathSync(tmpRoot);
  } catch {
    return 'real path not readable';
  }
  if (path.dirname(realParent) !== realRoot) return 'outside the tmp root (real path)';
  if (!path.basename(realParent).startsWith(PARENT_PREFIX)) return `wrong prefix of the real path, not ${PARENT_PREFIX}`;
  const marker = path.join(parent, MARKER_NAME);
  let mst;
  try {
    mst = fs.lstatSync(marker);
  } catch {
    return 'marker missing';
  }
  if (!mst.isFile()) return 'marker is not a regular file';
  let data;
  try {
    data = JSON.parse(fs.readFileSync(marker, 'utf8'));
  } catch {
    return 'marker not readable';
  }
  if (!data || data.token !== token) return 'marker token differs';
  return null;
}

/**
 * Remove the parent only when checkRemovable returns null. Returns null when removed, or the reason it was kept.
 * A failed removal is a reason too; it never throws.
 */
export function removeParent(parent, { tmpRoot, token }) {
  const reason = checkRemovable(parent, { tmpRoot, token });
  if (reason) return reason;
  try {
    fs.rmSync(parent, { recursive: true, force: true });
  } catch (e) {
    return `remove failed: ${e.message}`;
  }
  return null;
}

/** The line for a kept parent. */
export function keptLine(parent, reason) {
  return `guilda test temp folder kept: ${parent} (${reason})\n`;
}

/** The line for a parent kept on request. */
export function keepLine(parent) {
  return `guilda test temp folder: ${parent}\n`;
}
