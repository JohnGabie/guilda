// The read of a usage limit from the stream-json events of a `claude -p` run (0.5.1 F5). Pure, and it never throws.
import { paceOf, DEFAULT_WAIT_MIN } from './pace.mjs';

/** The HTTP status of a usage limit in a `result` event. */
export const LIMIT_HTTP_STATUS = 429;
/** The `rate_limit_info.status` values that are not a limit. Any other status is a limit. */
export const ALLOWED_STATUSES = Object.freeze(['allowed', 'allowed_warning']);
/** The wait, in ms, when no reset time is known (L51-4 b fallback). */
export const FALLBACK_WAIT_MS = DEFAULT_WAIT_MIN * 60000;
/** The longest pause, in ms: a reset time later than now + 8 days is not used (for example a resetsAt in ms). */
export const MAX_PAUSE_MS = 8 * 24 * 60 * 60000;
const MS_PER_SECOND = 1000;
const DIGITS = /^[0-9]+$/;

/** True when `ms` is after now and not after now + MAX_PAUSE_MS. */
const inRange = (ms, nowMs) => Number.isFinite(ms) && ms > nowMs && ms <= nowMs + MAX_PAUSE_MS;

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** A reset time in ms: a number or a text of digits is in seconds; another text is an ISO time. Else null. */
function resetMs(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v * MS_PER_SECOND : null;
  if (typeof v !== 'string' || v === '') return null;
  if (DIGITS.test(v)) return Number(v) * MS_PER_SECOND;
  const ms = Date.parse(v);
  return Number.isNaN(ms) ? null : ms;
}

function nowMsOf(now) {
  if (typeof now === 'number' && Number.isFinite(now)) return now;
  const ms = now instanceof Date ? now.getTime() : Date.parse(now);
  return Number.isNaN(ms) ? Date.now() : ms;
}

/** The resume time of the budget (`paceOf`), in ms after now, or null. `budget` is a usage read or a function that gives one. */
function budgetMs(budget, nowMs) {
  try {
    const usage = typeof budget === 'function' ? budget() : budget;
    if (!usage) return null;
    const resumeAt = paceOf(usage, { planSlots: 1, now: new Date(nowMs) }).resumeAt;
    const ms = resumeAt ? Date.parse(resumeAt) : NaN;
    return inRange(ms, nowMs) ? ms : null;
  } catch {
    return null;
  }
}

/**
 * Read a usage limit from stream-json lines (text, or an array of lines or objects).
 * A limit is a `result` event with `api_error_status` 429, or a `rate_limit_event` whose `rate_limit_info.status` is
 * not `allowed`. `until` is the `resetsAt` (seconds or ISO) of the last limit event that has one, when it is after now
 * and not after now + 8 days;
 * else the `resumeAt` of `paceOf(budget)`; else now + 30 min. Result: { limit: false } or { limit: true, until }.
 */
export function readLimit(lines, { now, budget } = {}) {
  try {
    const nowMs = nowMsOf(now ?? Date.now());
    let list = [];
    if (typeof lines === 'string') list = lines.split('\n');
    else if (Array.isArray(lines)) list = lines;
    let limit = false;
    let reset = null;
    for (const line of list) {
      let e = line;
      if (typeof line === 'string') {
        try {
          e = JSON.parse(line);
        } catch {
          continue;
        }
      }
      if (!isObject(e)) continue;
      if (e.type === 'result' && e.api_error_status === LIMIT_HTTP_STATUS) limit = true;
      if (e.type === 'rate_limit_event' && isObject(e.rate_limit_info) && !ALLOWED_STATUSES.includes(e.rate_limit_info.status)) {
        limit = true;
        const ms = resetMs(e.rate_limit_info.resetsAt);
        if (ms !== null) reset = ms;
      }
    }
    if (!limit) return { limit: false };
    let until = reset !== null && inRange(reset, nowMs) ? reset : budgetMs(budget, nowMs);
    if (until === null) until = nowMs + FALLBACK_WAIT_MS;
    return { limit: true, until: new Date(until).toISOString() };
  } catch {
    return { limit: false };
  }
}
