// agentictoolkit: small helpers for code that calls models and tools.
// Zero dependencies. Runs in modern browsers and Node 20 or later. MIT license.

const abortError = (signal) => signal.reason ?? new DOMException('Aborted', 'AbortError');

/** Shortest and longest wait after a given retry number (0 for the first retry). */
export function delayRange(retry, { base = 500, factor = 2, max = 30000, jitter = 'full' } = {}) {
  const cap = Math.min(max, base * factor ** retry);
  if (jitter === 'full') return [0, cap];
  if (jitter === 'equal') return [cap / 2, cap];
  if (jitter === 'none') return [cap, cap];
  throw new RangeError('jitter must be "full", "equal" or "none"');
}

/** One wait in milliseconds, picked at random inside delayRange. */
export function backoffDelay(retry, options = {}) {
  const [low, high] = delayRange(retry, options);
  return Math.round(low + (options.random ?? Math.random)() * (high - low));
}

/** Wait, and stop early if the signal aborts. */
export function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(abortError(signal));
    const stop = () => { clearTimeout(timer); reject(abortError(signal)); };
    const timer = setTimeout(() => { signal?.removeEventListener('abort', stop); resolve(); }, ms);
    signal?.addEventListener('abort', stop, { once: true });
  });
}

/**
 * Call fn until it succeeds or retries run out, then throw the last error.
 * `retries` counts tries after the first, so retries: 4 means up to 5 calls.
 */
export async function retry(fn, options = {}) {
  const { retries = 4, shouldRetry = () => true, onRetry, signal, wait = sleep } = options;
  if (!Number.isInteger(retries) || retries < 0) throw new RangeError('retries must be a whole number, 0 or more');
  delayRange(0, options); // reject bad settings before the first call
  for (let n = 0; ; n++) {
    if (signal?.aborted) throw abortError(signal);
    try { return await fn(n); } catch (error) {
      if (signal?.aborted || n >= retries || !(await shouldRetry(error, n))) throw error;
      const delay = backoffDelay(n, options);
      onRetry?.({ error, retry: n + 1, delay });
      await wait(delay, signal);
    }
  }
}

export class TimeoutError extends Error {
  constructor(ms) { super(`Timed out after ${ms} ms`); this.name = 'TimeoutError'; }
}

/**
 * Give fn a time limit. fn receives an AbortSignal, so pass it on to fetch:
 * without that, the promise rejects on time but the work keeps running.
 */
export async function withTimeout(fn, ms, { signal } = {}) {
  if (signal?.aborted) throw abortError(signal);
  const control = new AbortController();
  let timer, stop;
  const cut = new Promise((_, reject) => {
    const end = (reason) => { reject(reason); control.abort(reason); };
    timer = setTimeout(() => end(new TimeoutError(ms)), ms);
    stop = () => end(abortError(signal));
    signal?.addEventListener('abort', stop, { once: true });
  });
  try { return await Promise.race([cut, (async () => fn(control.signal))()]); }
  finally { clearTimeout(timer); signal?.removeEventListener('abort', stop); }
}

/** Returns run(fn). At most `max` functions run at once, the rest wait in order. */
export function limit(max) {
  if (!Number.isInteger(max) || max < 1) throw new RangeError('max must be a whole number, 1 or more');
  const queue = [];
  let active = 0;
  const next = () => {
    if (active >= max || !queue.length) return;
    active++;
    const { fn, resolve, reject } = queue.shift();
    (async () => fn())().then(resolve, reject).finally(() => { active--; next(); });
  };
  const run = (fn) => new Promise((resolve, reject) => { queue.push({ fn, resolve, reject }); next(); });
  Object.defineProperties(run, { active: { get: () => active }, waiting: { get: () => queue.length } });
  return run;
}

/**
 * Rough token count: 4 ASCII characters or 1 other character per token, plus 4 per message.
 * Real counts depend on the model. Pass your model's own counter when the budget is tight.
 */
export function estimateTokens(message) {
  const c = message?.content;
  const text = typeof c === 'string' ? c : c == null ? '' : JSON.stringify(c);
  const extra = message?.tool_calls ? JSON.stringify(message.tool_calls) : '';
  let ascii = 0, other = 0;
  for (const ch of text + extra) ch.codePointAt(0) < 128 ? ascii++ : other++;
  return Math.ceil(ascii / 4) + other + 4;
}

const isToolResult = (m) => m.role === 'tool' || (Array.isArray(m.content) && m.content.some((b) => b?.type === 'tool_result'));

/**
 * Drop the oldest messages until the rest fit. System and developer messages are always kept,
 * and the result never starts with a tool result whose call was dropped.
 * If even the newest turn is too big, it is returned anyway with fits: false.
 */
export function trimMessages(messages, budget, { countTokens = estimateTokens } = {}) {
  if (!Array.isArray(messages)) throw new TypeError('messages must be an array');
  if (!(budget >= 0)) throw new RangeError('budget must be 0 or more');
  const pinned = (m) => m.role === 'system' || m.role === 'developer';
  const cost = messages.map((m) => countTokens(m));
  let total = messages.reduce((sum, m, i) => sum + (pinned(m) ? cost[i] : 0), 0);
  let start = messages.length, tokens = total;
  for (let i = messages.length - 1; i >= 0; i--) {
    if (pinned(messages[i])) continue;
    total += cost[i];
    if (total > budget && start < messages.length) break;
    if (!isToolResult(messages[i])) { start = i; tokens = total; }
  }
  const kept = messages.filter((m, i) => pinned(m) || i >= start);
  return { messages: kept, tokens, dropped: messages.length - kept.length, fits: tokens <= budget };
}
