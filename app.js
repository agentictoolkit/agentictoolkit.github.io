import { trimMessages, estimateTokens } from './toolkit.js';
import { readSettings, buildSchedule, formatMs, ticks, codeFor } from './schedule.js';
const $ = (id) => document.getElementById(id);
const el = (t, text, cls) => { const e = document.createElement(t); if (text != null) e.textContent = text; if (cls) e.className = cls; return e; };
const svg = (t, a = {}, text) => { const e = document.createElementNS('http://www.w3.org/2000/svg', t); for (const k in a) e.setAttribute(k, a[k]); if (text != null) e.textContent = text; return e; };
const KEYS = ['retries', 'base', 'factor', 'max', 'timeout', 'jitter'];
let last = null;
const waitText = (r) => (r.waitMax === undefined ? 'None, this is the last try' : r.waitMin === r.waitMax ? formatMs(r.waitMax) : `${formatMs(r.waitMin)} to ${formatMs(r.waitMax)}`);

function draw({ rows, longest }) {
  const W = Math.max(300, $('chart').clientWidth), left = 48, right = W < 500 ? 22 : 30, H = 34, top = 4, h = rows.length * H, x = (t) => left + (t / longest) * (W - left - right);
  const s = svg('svg', { viewBox: `0 0 ${W} ${h + 30}`, role: 'group', 'aria-label': 'Timeline of tries and waits. The same numbers are in the table below.' });
  let end = -99;
  for (const t of ticks(longest)) { s.append(svg('line', { class: 'g', x1: x(t), x2: x(t), y1: top, y2: h + 6 })); if (x(t) - end > 58) { s.append(svg('text', { x: x(t), y: h + 23, 'text-anchor': 'middle' }, t ? formatMs(t) : '0')); end = x(t); } }
  for (const [i, r] of rows.entries()) {
    const y = top + i * H, g = svg('g', { class: 'row', tabindex: 0, role: 'img', 'aria-label': `Try ${r.attempt}. ${r.start === 0 ? 'Starts at once' : `Starts by ${formatMs(r.start)}`}. Wait after: ${waitText(r)}.` });
    g.append(svg('rect', { class: 'bg', x: 1, y: y + 1, width: W - 2, height: H - 2 }), svg('text', { class: 'n', x: 6, y: y + 22 }, `Try ${r.attempt}`));
    g.append(svg('rect', { class: 't', x: x(r.start), y: y + 9, width: Math.max(2, x(r.end) - x(r.start) - 2), height: 16 }));
    if (r.waitMax > 0) g.append(svg('rect', { class: 'w', x: x(r.end), y: y + 9, width: Math.max(1, x(r.end + r.waitMax) - x(r.end)), height: 16, rx: 2 }));
    const show = (cx, cy) => { const t = $('tip'); t.textContent = `Try ${r.attempt}\n${r.start === 0 ? 'Starts at once' : r.soonest === r.start ? `Starts at ${formatMs(r.start)}` : `Starts between ${formatMs(r.soonest)} and ${formatMs(r.start)}`}\nWait: ${waitText(r)}`; t.hidden = false; t.style.left = Math.min(cx + 12, innerWidth - t.offsetWidth - 8) + 'px'; t.style.top = Math.max(8, cy - t.offsetHeight - 12) + 'px'; };
    g.onpointermove = (e) => show(e.clientX, e.clientY); g.onpointerleave = g.onblur = () => { $('tip').hidden = true; };
    g.onfocus = () => { const b = g.getBoundingClientRect(); show(b.left + 40, b.top); };
    s.append(g);
  }
  $('chart').replaceChildren(s);
}
function plan() {
  const r = readSettings(Object.fromEntries(KEYS.map((k) => [k, $(k).value])));
  for (const k of KEYS) $(k).setAttribute('aria-invalid', r.key === k);
  $('error').textContent = r.error ?? ''; $('out').hidden = Boolean(r.error);
  if (r.error) return;
  const p = last = buildSchedule(r.settings), n = p.rows.length;
  $('sum').textContent = `If every try times out, giving up takes ${p.shortest === p.longest ? formatMs(p.longest) : `${formatMs(p.shortest)} to ${formatMs(p.longest)}`} over ${n} ${n === 1 ? 'try' : 'tries'}.`;
  $('rows').replaceChildren(...p.rows.map((row) => { const tr = el('tr'); tr.append(el('td', row.attempt), el('td', formatMs(row.soonest)), el('td', formatMs(row.start)), el('td', waitText(row))); return tr; }));
  $('code').textContent = codeFor(r.settings); draw(p);
}
function trim() {
  const bad = (m) => { $('tsum').textContent = m; $('tsum').classList.add('err'); $('kept').replaceChildren(); };
  $('tsum').classList.remove('err');
  const text = $('msgs').value, budget = Number($('budget').value);
  if (!text.trim()) return bad('Paste a list of messages to trim.');
  if (text.length > 1e6) return bad('This is too large for the page. Use the module in your code instead.');
  if ($('budget').value === '' || !(budget >= 0)) return bad('Enter a budget of 0 or more.');
  let list; try { list = JSON.parse(text); } catch { return bad("This isn't valid JSON."); }
  if (!Array.isArray(list) || list.some((m) => !m || typeof m !== 'object' || typeof m.role !== 'string')) return bad('This must be a list of objects that each have a role.');
  const r = trimMessages(list, budget), keep = new Set(r.messages);
  $('tsum').textContent = `${r.fits ? 'Fits' : "Doesn't fit"}: about ${r.tokens} of ${budget} tokens, ${r.dropped} dropped.${r.fits ? '' : ' The newest turn and system messages are too big on their own.'}`;
  $('kept').replaceChildren(...list.slice(0, 200).map((m) => { const li = el('li', null, keep.has(m) ? '' : 'no'), c = typeof m.content === 'string' ? m.content : JSON.stringify(m.content ?? m.tool_calls ?? ''); li.append(el('b', `${keep.has(m) ? 'Kept' : 'Dropped'}, ${m.role}`), el('span', c.length > 160 ? c.slice(0, 160) + '...' : c), ` (${estimateTokens(m)})`); return li; }));
}
$('settings').oninput = plan; $('settings').onsubmit = (e) => e.preventDefault();
$('copy').onclick = async () => { let t = 'Copied'; try { await navigator.clipboard.writeText($('code').textContent); } catch { t = 'Copy failed'; } $('copy').textContent = t; setTimeout(() => { $('copy').textContent = 'Copy code'; }, 1600); };
$('msgs').value = JSON.stringify([{ role: 'system', content: 'You help plan trips. Keep answers short.' }, { role: 'user', content: 'Suggest a weekend away by train.' }, { role: 'assistant', content: 'Do you prefer a city or somewhere by the sea?' }, { role: 'user', content: 'By the sea, and not too crowded.' }, { role: 'assistant', content: 'I can look for quiet coastal towns with a station.' }, { role: 'user', content: 'Yes, within three hours please.' }], null, 1);
$('msgs').oninput = $('budget').oninput = trim;
let width = innerWidth; addEventListener('resize', () => { if (innerWidth !== width && last && !$('out').hidden) { width = innerWidth; draw(last); } });
addEventListener('scroll', () => { $('tip').hidden = true; }, { passive: true });
plan(); trim();
