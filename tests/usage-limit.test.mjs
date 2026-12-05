import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readLimit } from '../scripts/lib/usage-limit.mjs';

const NOW = Date.parse('2026-12-05T10:00:00.000Z');
const MIN = 60000;
const json = (o) => JSON.stringify(o);
const rateEvent = (info) => json({ type: 'rate_limit_event', rate_limit_info: info });
const result429 = json({ type: 'result', is_error: true, api_error_status: 429 });

test('resetsAt in seconds', () => {
  const reset = NOW / 1000 + 3600;
  const r = readLimit([rateEvent({ status: 'rejected', resetsAt: reset }), result429], { now: NOW });
  assert.deepEqual(r, { limit: true, until: '2026-12-05T11:00:00.000Z' });
});

test('resetsAt ISO', () => {
  const r = readLimit([rateEvent({ status: 'rejected', resetsAt: '2026-12-05T12:30:00Z' })], { now: NOW });
  assert.deepEqual(r, { limit: true, until: '2026-12-05T12:30:00.000Z' });
});

test('429 with no reset uses the budget', () => {
  const budget = { state: 'ok', budget: { advice: 'blocked', fleet: { nextUsableAt: '2026-12-05T13:00:00Z' } } };
  const r = readLimit([result429], { now: NOW, budget });
  assert.deepEqual(r, { limit: true, until: '2026-12-05T13:00:00.000Z' });
});

test('429 with no reset takes the budget from a function', () => {
  let calls = 0;
  const budget = () => {
    calls++;
    return { state: 'ok', budget: { advice: 'blocked', fleet: { nextUsableAt: '2026-12-05T13:00:00Z' } } };
  };
  assert.deepEqual(readLimit([result429], { now: NOW, budget }), { limit: true, until: '2026-12-05T13:00:00.000Z' });
  assert.equal(calls, 1);
  assert.deepEqual(readLimit(['{"type":"assistant"}'], { now: NOW, budget }), { limit: false });
  assert.equal(calls, 1);
});

test('no budget gives now + 30 min', () => {
  assert.deepEqual(readLimit([result429], { now: NOW }), { limit: true, until: new Date(NOW + 30 * MIN).toISOString() });
  const off = { state: 'off' };
  assert.deepEqual(readLimit([result429], { now: NOW, budget: off }), { limit: true, until: new Date(NOW + 30 * MIN).toISOString() });
  const thrower = () => {
    throw new Error('no cswap');
  };
  assert.deepEqual(readLimit([result429], { now: NOW, budget: thrower }), { limit: true, until: new Date(NOW + 30 * MIN).toISOString() });
});

test('a reset time that is not after now uses the fallback', () => {
  const r = readLimit([rateEvent({ status: 'rejected', resetsAt: NOW / 1000 - 10 })], { now: NOW });
  assert.deepEqual(r, { limit: true, until: new Date(NOW + 30 * MIN).toISOString() });
});

test('a reset time after now + 8 days uses the budget, else now + 30 min', () => {
  // A resetsAt in ms read as seconds is far in the future.
  const far = [rateEvent({ status: 'rejected', resetsAt: NOW + 3600000 })];
  const budget = { state: 'ok', budget: { advice: 'blocked', fleet: { nextUsableAt: '2026-12-05T13:00:00Z' } } };
  assert.deepEqual(readLimit(far, { now: NOW, budget }), { limit: true, until: '2026-12-05T13:00:00.000Z' });
  assert.deepEqual(readLimit(far, { now: NOW }), { limit: true, until: new Date(NOW + 30 * MIN).toISOString() });
  const farBudget = { state: 'ok', budget: { advice: 'blocked', fleet: { nextUsableAt: '2027-12-05T13:00:00Z' } } };
  assert.deepEqual(readLimit(far, { now: NOW, budget: farBudget }), { limit: true, until: new Date(NOW + 30 * MIN).toISOString() });
  // Exactly 8 days is still used.
  const edge = [rateEvent({ status: 'rejected', resetsAt: (NOW + 8 * 24 * 60 * MIN) / 1000 })];
  assert.deepEqual(readLimit(edge, { now: NOW }), { limit: true, until: new Date(NOW + 8 * 24 * 60 * MIN).toISOString() });
});

test('bad JSON lines give limit false', () => {
  assert.deepEqual(readLimit(['{not json', '', 'null', '[1,2]', '{"type":"result","api_error_status":"429"'], { now: NOW }), { limit: false });
  assert.deepEqual(readLimit(null, { now: NOW }), { limit: false });
  assert.deepEqual(readLimit(42, { now: NOW }), { limit: false });
});

test('status allowed is not a limit', () => {
  const r = readLimit([rateEvent({ status: 'allowed', resetsAt: NOW / 1000 + 60 }), json({ type: 'result', is_error: false })], { now: NOW });
  assert.deepEqual(r, { limit: false });
});

test('status allowed_warning is not a limit', () => {
  const r = readLimit([rateEvent({ status: 'allowed_warning', resetsAt: NOW / 1000 + 60 })], { now: NOW });
  assert.deepEqual(r, { limit: false });
});

test('a text of lines is read as the lines', () => {
  const text = `${rateEvent({ status: 'rejected', resetsAt: NOW / 1000 + 60 })}\n${result429}\n`;
  assert.deepEqual(readLimit(text, { now: NOW }), { limit: true, until: '2026-12-05T10:01:00.000Z' });
});
