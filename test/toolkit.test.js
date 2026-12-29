import test from 'node:test';
import assert from 'node:assert/strict';
import { retry, backoffDelay, delayRange, withTimeout, TimeoutError, limit, trimMessages, estimateTokens, sleep } from '../toolkit.js';
import { buildSchedule, readSettings, formatMs, ticks, codeFor } from '../schedule.js';

const failing = (times) => { let n = 0; return async () => { if (n++ < times) throw new Error('no ' + n); return n; }; };

test('waits grow, stop at max, and respect jitter', () => {
  const o = { base: 100, factor: 3, max: 500, jitter: 'none' };
  assert.deepEqual([0, 1, 2].map((n) => backoffDelay(n, o)), [100, 300, 500]);
  assert.deepEqual(delayRange(1, { ...o, jitter: 'equal' }), [150, 300]);
  assert.equal(backoffDelay(1, { ...o, jitter: 'full', random: () => 0.5 }), 150);
  assert.throws(() => delayRange(0, { jitter: 'x' }), RangeError);
});
test('retry succeeds after failures and reports waits', async () => {
  const waits = [], seen = [];
  const r = await retry(failing(3), { base: 10, jitter: 'none', wait: async (ms) => waits.push(ms), onRetry: (e) => seen.push(e.retry) });
  assert.equal(r, 4); assert.deepEqual(waits, [10, 20, 40]); assert.deepEqual(seen, [1, 2, 3]);
});
test('retry throws the last error when it runs out', async () => {
  let calls = 0;
  await assert.rejects(retry(async () => { calls++; throw new Error('e' + calls); }, { retries: 2, wait: async () => {} }), /e3/);
  assert.equal(calls, 3);
});
test('shouldRetry false stops at once, and bad settings never call fn', async () => {
  let calls = 0; const f = async () => { calls++; throw new Error('x'); };
  await assert.rejects(retry(f, { shouldRetry: () => false })); assert.equal(calls, 1);
  await assert.rejects(retry(f, { retries: -1 }), RangeError);
  await assert.rejects(retry(f, { jitter: 'bad' }), RangeError); assert.equal(calls, 1);
});
test('abort during a wait ends the retry', async () => {
  const c = new AbortController(); setTimeout(() => c.abort(new Error('stop')), 10);
  await assert.rejects(retry(failing(9), { base: 5000, jitter: 'none', signal: c.signal }), /stop/);
  await assert.rejects(sleep(5, AbortSignal.abort(new Error('already'))), /already/);
});
test('withTimeout returns, rejects on time, and aborts the work', async () => {
  assert.equal(await withTimeout(async () => 7, 50), 7);
  let signal;
  await assert.rejects(withTimeout((s) => { signal = s; return new Promise(() => {}); }, 10), TimeoutError);
  assert.ok(signal.aborted);
  await assert.rejects(withTimeout(() => { throw new Error('sync'); }, 50), /sync/);
  await assert.rejects(withTimeout((s) => sleep(1000, s), 10), TimeoutError);
});
test('limit never exceeds max, keeps order, and survives rejection', async () => {
  const run = limit(2); let now = 0, peak = 0;
  const job = (i) => run(async () => { peak = Math.max(peak, ++now); await sleep(5); now--; if (i === 1) throw new Error('one'); return i; });
  const all = [0, 1, 2, 3, 4].map(job);
  assert.equal(run.active, 2); assert.equal(run.waiting, 3);
  const r = await Promise.allSettled(all);
  assert.deepEqual(r.map((x) => x.value), [0, undefined, 2, 3, 4]); assert.equal(peak, 2);
  assert.throws(() => limit(0), RangeError);
});
const m = (role, content) => ({ role, content }), one = { countTokens: () => 1 };
test('trimming keeps system and newest messages', () => {
  const all = [m('system', 's'), m('user', '1'), m('assistant', '2'), m('user', '3')];
  const r = trimMessages(all, 2, one);
  assert.deepEqual(r.messages.map((x) => x.content), ['s', '3']);
  assert.deepEqual([r.tokens, r.dropped, r.fits], [2, 2, true]);
  assert.equal(trimMessages(all, 4, one).dropped, 0);
});
test('trimming never leaves a tool result without its call', () => {
  const all = [m('user', 'q'), m('assistant', 'call'), m('tool', 'r1'), m('tool', 'r2'), m('assistant', 'done')];
  assert.deepEqual(trimMessages(all, 3, one).messages.map((x) => x.content), ['done']);
  assert.equal(trimMessages(all, 4, one).messages[0].content, 'call');
  const blocks = [m('assistant', 'call'), m('user', [{ type: 'tool_result', content: 'x' }])];
  const r = trimMessages(blocks, 1, one);
  assert.equal(r.messages.length, 2); assert.equal(r.fits, false);
});
test('an oversized newest message is kept and flagged; empty input is fine', () => {
  const r = trimMessages([m('user', 'a'), m('user', 'x'.repeat(400))], 20);
  assert.equal(r.messages.length, 1); assert.equal(r.fits, false); assert.equal(r.tokens, 104);
  assert.deepEqual(trimMessages([], 5), { messages: [], tokens: 0, dropped: 0, fits: true });
  assert.throws(() => trimMessages('x', 5), TypeError);
  assert.equal(estimateTokens(m('user', '日本')), 6);
});
test('schedule totals', () => {
  const s = { retries: 2, base: 100, factor: 2, max: 1000, timeout: 50, jitter: 'equal' };
  const r = buildSchedule(s);
  assert.equal(r.longest, 450); assert.equal(r.shortest, 300);
  assert.deepEqual(r.rows.map((x) => x.start), [0, 150, 400]);
  assert.equal(buildSchedule({ ...s, retries: 0 }).longest, 50);
});
test('settings, formatting and ticks', () => {
  const ok = { retries: '3', base: '1', factor: '2', max: '9', timeout: '5', jitter: 'full' };
  assert.equal(readSettings(ok).settings.retries, 3);
  for (const bad of [{ retries: '1.5' }, { retries: '99' }, { base: '' }, { factor: '0' }, { timeout: 'x' }, { jitter: 'z' }]) assert.ok(readSettings({ ...ok, ...bad }).error);
  assert.deepEqual([450, 1500, 59990, 90000, 3600000].map(formatMs), ['450 ms', '1.5 s', '1 min', '1 min 30 s', '1 h']);
  for (const t of [1, 77, 50000, 5e6, 9e7]) assert.ok(ticks(t).length >= 2 && ticks(t).length <= 7, String(t));
  assert.match(codeFor(readSettings(ok).settings), /retries: 3,/);
});
