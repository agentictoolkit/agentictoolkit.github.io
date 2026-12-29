// Works out what the page draws. No DOM access.
import { delayRange } from './toolkit.js';

const RULES = {
  retries: ['Retries', 0, 12, true], base: ['First wait', 0, 600000], factor: ['Multiplier', 1, 10],
  max: ['Longest wait', 0, 3600000], timeout: ['Timeout', 1, 3600000],
};
/** Returns { settings } or { error }. Input values may be strings from a form. */
export function readSettings(raw) {
  const s = {};
  for (const [key, [label, min, max, whole]] of Object.entries(RULES)) {
    const v = String(raw[key] ?? '').trim(), n = Number(v);
    if (v === '' || !Number.isFinite(n) || n < min || n > max || (whole && !Number.isInteger(n))) return { error: `${label} must be a ${whole ? 'whole ' : ''}number from ${min} to ${max.toLocaleString('en-US')}.`, key };
    s[key] = n;
  }
  if (!['full', 'equal', 'none'].includes(raw.jitter)) return { error: 'Choose a jitter option.', key: 'jitter' };
  s.jitter = raw.jitter;
  return { settings: s };
}

/** Worst case: every attempt runs until its timeout and fails. Waits are drawn at their longest. */
export function buildSchedule(s) {
  const rows = [];
  let at = 0, soonest = 0;
  for (let i = 0; i <= s.retries; i++) {
    const row = { attempt: i + 1, start: at, soonest, end: at + s.timeout };
    at += s.timeout; soonest += s.timeout;
    if (i < s.retries) { [row.waitMin, row.waitMax] = delayRange(i, s); at += row.waitMax; soonest += row.waitMin; }
    rows.push(row);
  }
  return { rows, longest: at, shortest: soonest };
}

export function formatMs(ms) {
  if (ms < 1000) return `${Math.round(ms)} ms`;
  if (Math.round(ms / 100) / 10 < 60) return `${Math.round(ms / 100) / 10} s`;
  const t = Math.round(ms / 1000), h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), sec = t % 60;
  return [h && `${h} h`, m && `${m} min`, sec && `${sec} s`].filter(Boolean).join(' ');
}

/** About five round axis marks from 0 up to total. */
export function ticks(total) {
  const steps = [];
  for (let p = 1; p < 1e5; p *= 10) steps.push(p, 2 * p, 5 * p);
  steps.splice(steps.indexOf(20000), 2); // past 10 s, use marks that read well as minutes
  steps.push(15000, 30000, 60000, 120000, 300000, 600000, 1800000, 3600000, 7200000, 18000000, 36000000);
  const step = steps.sort((a, b) => a - b).find((x) => total / x <= 5) ?? total;
  const out = [];
  for (let t = 0; t <= total; t += step) out.push(t);
  return out;
}

export function codeFor(s) {
  return `import { retry, withTimeout } from './toolkit.js';

async function callApi(signal) {
  const res = await fetch('https://api.example.com/v1/run', { signal });
  if (!res.ok) throw Object.assign(new Error(\`HTTP \${res.status}\`), { status: res.status });
  return res.json();
}

const result = await retry(() => withTimeout(callApi, ${s.timeout}), {
  retries: ${s.retries},
  base: ${s.base},
  factor: ${s.factor},
  max: ${s.max},
  jitter: '${s.jitter}',
  // No status means a timeout or network failure.
  shouldRetry: (e) => !e.status || e.status === 429 || e.status >= 500,
});
`;
}
