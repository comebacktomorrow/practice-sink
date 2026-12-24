// The mini timeline: one item's history on its review cycle (David, 2026-10-05, pass 4; the mockups in
// viz/pass4-mockups, 3c). Above, a column per review day, in the SRS stage the day left it at (the
// day's lowest: a mistake drops it), darker to lighter as it climbs, hatched before it passed, with
// its right answers as ticks and wrong ones as dots (meaning above, reading below). Below, the same
// stages along true time on a date bar with its months, each column joined to its day. At rest every
// column is the same width; with the pointer over it, a window of columns opens at a target width and
// slides with the pointer, the rest narrowing with their distance from it, and its dates show in a
// chip beneath it.
//
// The stage at each review is the phone's capture's (from 21 September 2026). Before that the sink
// has only WaniKani's lesson, passed and burned dates, so the history before the capture is one
// coarse column for each of those.
//
// Layout is pure (`timeLayout`, `windowWidths`; testable under node); `timeSvg` draws a layout at a
// window state; `miniTimeline` renders it and animates the window. No style attributes (CSP
// style-src 'self'); the tip is positioned through the CSSOM.

export const STAGE_NAMES = ['lesson', 'Apprentice 1', 'Apprentice 2', 'Apprentice 3', 'Apprentice 4', 'Guru 1', 'Guru 2', 'Master', 'Enlightened', 'Burned'];
const GROUP = [null, 'Apprentice', 'Apprentice', 'Apprentice', 'Apprentice', 'Guru', 'Guru', 'Master', 'Enlightened', 'Burned'];
/** Each stage's colour: WaniKani's hue for its group, lighter as it climbs within the group. */
export const STAGE_FILL = [null, 'hsl(322,100%,30%)', 'hsl(322,100%,36%)', 'hsl(322,100%,42%)', 'hsl(322,100%,48%)',
  'hsl(286,56%,34%)', 'hsl(286,56%,44%)', 'hsl(228,70%,48%)', 'hsl(200,100%,43%)', 'hsl(0,0%,42%)'];

export const TIME_GEOMETRY = {
  // Each column's halves (meaning above, reading below) hold what that axis was taken for at the
  // outer edge, then a waffle of its answers towards the middle: `cell` a square's size, `pitch` its step.
  compact: { W: 300, left: 14, right: 4, target: 18, top: 14, colH: 58, glyphRow: 0, glyphFont: 10.5, cell: 3.3, pitch: 4.3, rulerY: 92, rulerH: 6, height: 112, font: 9, chipFont: 9 },
  large: { W: 600, left: 22, right: 8, target: 26, top: 18, colH: 76, glyphRow: 0, glyphFont: 13.5, cell: 4, pitch: 5.2, rulerY: 120, rulerH: 8, height: 142, font: 10, chipFont: 10 },
};
const WINDOW_SHARE = 0.7;

const DAY = 86400e3;
const f = (v) => Math.round(v * 10) / 10;
const clean = (ctx) => ctx === 'normal' || String(ctx).startsWith('lesson_quiz');

/** Every calendar day from `a` to `b` inclusive ('YYYY-MM-DD'). */
export function calendarDays(a, b) {
  if (!a || !b || a > b) return a ? [a] : [];
  const out = [];
  for (let t = Date.parse(`${a}T00:00:00Z`), end = Date.parse(`${b}T00:00:00Z`); t <= end && out.length < 1000; t += DAY) {
    out.push(new Date(t).toISOString().slice(0, 10));
  }
  return out;
}

/** The local day of a timestamp in the learner's time zone. */
export function localDay(ts, tz) {
  if (!ts) return null;
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: tz || 'UTC', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ts));
  } catch {
    return String(ts).slice(0, 10);
  }
}

const dayMs = (d) => Date.parse(`${d}T00:00:00Z`);
const fmtDay = (day, opt = { day: 'numeric', month: 'short', year: '2-digit' }) => new Date(`${day}T12:00:00Z`).toLocaleDateString('en-AU', { ...opt, timeZone: 'UTC' });

/**
 * The columns for `id`: the coarse ones before the capture (lesson, passed, burned), then a column
 * for each captured day it was answered or its stage recorded. Each: its day, the stage it left the
 * item at, whether it is coarse, and its answers and confusions.
 */
export function timeLayout(M, list, id, opts = {}) {
  const g = opts.large ? TIME_GEOMETRY.large : TIME_GEOMETRY.compact;
  const it = M.item(id) ?? {};
  const tz = M.meta?.tz;
  const capture = M.days?.[0] ?? null;
  const blank = () => ({ ok: 0, wrong: 0, wrongClean: 0, skip: 0 });
  const cols = new Map();
  const col = (day) => cols.get(day) ?? cols.set(day, { day, stage: null, coarse: false, ms: [], meaning: blank(), reading: blank(), conf: [], taken: 0 }).get(day);
  for (const [key, ts, stage] of [['lesson', it.s, 1], ['passed', it.pa, 5], ['burned', it.bu, 9]]) {
    const day = localDay(ts, tz);
    if (!day) continue;
    const c = col(day);
    c.ms.push(key);
    if (!capture || day < capture) { c.coarse = true; c.stage = Math.max(c.stage ?? 0, stage); }
  }
  for (const [day, stage] of M.stages?.[id] ?? []) col(day).stage = stage;
  for (const a of M.answersBy?.get(id) ?? []) {
    const b = col(a.day)[a.ax];
    if (!b) continue;
    const n = a.n ?? 1;
    if (a.o === 'ok') b.ok += n;
    else if (a.o === 'wrong') { b.wrong += n; if (clean(a.ctx)) b.wrongClean += n; } else if (a.o === 'skip') b.skip += n;
  }
  for (const c of list) {
    if (c.s === id && cols.has(c.day)) cols.get(c.day).conf.push({ ax: c.ax, tgt: c.tgt ?? null, tx: c.tx ?? '', acc: Boolean(c.acc), prov: c.prov });
    else if (c.tgt === id && cols.has(c.day)) cols.get(c.day).taken += 1;
  }
  const list_ = [...cols.values()].sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
  // A day whose stage was not recorded keeps the one before it (or, first of all, the item's now).
  let last = null;
  for (const c of list_) { if (c.stage === null) c.stage = last ?? it.st ?? 1; last = c.stage; }
  const passedAt = list_.findIndex((c) => c.stage >= 5);
  const t0 = list_.length ? dayMs(list_[0].day) : 0;
  const lastDay = [M.days?.at(-1), list_.at(-1)?.day].filter(Boolean).sort().at(-1);
  const t1 = lastDay ? dayMs(lastDay) + DAY : t0 + DAY;
  return {
    g, large: Boolean(opts.large), item: it, tz, capture, learnt: M.learnt?.has(id) ?? false, stage: Number.isInteger(it.st) ? it.st : null,
    cols: list_, passedAt: passedAt < 0 ? list_.length : passedAt, t0, t1,
    span: g.W - g.left - g.right, windowed: list_.length * g.target > g.W - g.left - g.right,
  };
}

/**
 * Column widths for `n` columns in `span`, the window centred at `focus` (a fractional column). When
 * every column fits at `target`, all are span / n. Otherwise the k that fit in 70% of the span keep
 * `target`; outside, a column's weight falls with its distance d from the window as 1 / (1 + d / 3),
 * scaled to fill the span; a column half in the window blends the two.
 */
export function windowWidths(n, span, target, focus) {
  if (!n) return [];
  if (n * target <= span) return Array(n).fill(span / n);
  const k = Math.max(1, Math.floor((span * WINDOW_SHARE) / target));
  const start = Math.max(0, Math.min(n - k, focus - k / 2));
  const end = start + k;
  const parts = Array.from({ length: n }, (_, i) => {
    const out = Math.max(0, Math.min(1, Math.max(start - i, i + 1 - end)));
    const d = Math.max(0, start - (i + 1), i - end) + out;
    return { a: 1 - out, b: out / (1 + d / 3) };
  });
  const A = parts.reduce((s, p) => s + p.a, 0);
  const B = parts.reduce((s, p) => s + p.b, 0);
  const c = Math.max(0, Math.min(1, (span / target - A) / (B || 1)));
  const w = parts.map((p) => (p.a + c * p.b) * target);
  const sum = w.reduce((x, y) => x + y, 0);
  return w.map((x) => (x * span) / sum);
}

/** The window's first column (fractional) and its size, for `focus`. */
export function windowSpan(T, focus) {
  const n = T.cols.length;
  const k = Math.max(1, Math.floor((T.span * WINDOW_SHARE) / T.g.target));
  return { start: Math.max(0, Math.min(n - k, focus - k / 2)), k: Math.min(k, n) };
}

const escHtml = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
let seq = 0;

/** The SVG for layout `T` with the window at `focus`, `m` of the way in (0 = even widths). */
export function timeSvg(T, { focus = 0, m = 0, uid = 0, esc = escHtml, hl = null, glyph = (o) => String(o) } = {}) {
  const { g, cols } = T;
  const n = cols.length;
  const even = Array(n).fill(T.span / Math.max(1, n));
  const win = T.windowed ? windowWidths(n, T.span, g.target, focus) : even;
  const w = even.map((e, i) => e + (win[i] - e) * m);
  const xs = [];
  let x = g.left;
  for (let i = 0; i < n; i += 1) { xs.push(x); x += w[i]; }
  const XT = (day) => g.left + ((dayMs(day) - T.t0) / Math.max(DAY, T.t1 - T.t0)) * T.span;
  const top = g.top;
  const H = g.colH;
  const s = [];
  s.push(`<svg class="mt${T.large ? ' mt-large' : ''}" viewBox="0 0 ${g.W} ${g.height}" role="img" aria-label="Its reviews by SRS stage, ${n} days">`);
  s.push(`<defs><pattern id="mth${uid}" width="4" height="4" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line class="mt-hatch" x1="0" y1="0" x2="0" y2="4"/></pattern></defs>`);
  // Stage names over runs wide enough to hold them.
  for (let i = 0; i < n;) {
    let j = i;
    while (j < n && GROUP[cols[j].stage] === GROUP[cols[i].stage]) j += 1;
    const label = GROUP[cols[i].stage] ?? '';
    if (xs[j - 1] + w[j - 1] - xs[i] > label.length * g.font * 0.6 + 4) s.push(`<text class="mt-stage" x="${f(xs[i] + 2)}" y="${top - g.glyphRow - 4}" font-size="${g.font}">${esc(label)}</text>`);
    i = j;
  }
  // The columns, their marks and their joins to the date bar.
  for (let i = 0; i < n; i += 1) {
    const c = cols[i];
    const cw = Math.max(0.6, w[i] - (w[i] > 6 ? 1 : 0));
    const cx = xs[i] + w[i] / 2;
    s.push(`<g class="mt-c${c.coarse ? ' mt-coarse' : ''}" data-i="${i}"><rect x="${f(xs[i])}" y="${top}" width="${f(cw)}" height="${H}" rx="${w[i] > 8 ? 2 : 0}" fill="${STAGE_FILL[c.stage] ?? STAGE_FILL[1]}"/>`);
    if (i < T.passedAt) s.push(`<rect x="${f(xs[i])}" y="${top}" width="${f(cw)}" height="${H}" fill="url(#mth${uid})"/>`);
    // Each half: the character it was taken for at the outer edge (solid when accounted, faded when
    // only an exact match, "+" when more than one), then a waffle of its answers from the middle out,
    // three across where it fits: wrong in the axis colour (outlined for a retry), then right, faint
    // (David, 2026-10-05). Where the column is too narrow for squares, one dot if anything was wrong.
    const mid = top + H / 2;
    const per = Math.min(3, Math.floor((w[i] - 2) / g.pitch));
    for (const [ax, sgn] of [['meaning', -1], ['reading', 1]]) {
      const b = c[ax];
      const edge = sgn < 0 ? top + g.glyphFont / 2 + 2 : top + H - g.glyphFont / 2 - 2;
      const byTgt = new Map();
      for (const x of c.conf) if (x.ax === ax && x.tgt) { const t = byTgt.get(x.tgt) ?? { n: 0, acc: false }; t.n += 1; t.acc ||= x.acc; byTgt.set(x.tgt, t); }
      if (byTgt.size) {
        const [tgt, t] = [...byTgt].sort((p, q) => q[1].n - p[1].n || q[1].acc - p[1].acc)[0];
        const text = [...glyph(tgt)];
        const size = text.length > 1 ? g.glyphFont * 0.78 : g.glyphFont;
        if (w[i] >= Math.min(2, text.length) * size * 0.95) s.push(`<text class="ml-g mt-conf${t.acc ? '' : ' mt-unacc'}" x="${f(cx)}" y="${f(edge)}" font-size="${f(size)}" text-anchor="middle" dominant-baseline="central">${esc(text.slice(0, 2).join(''))}${byTgt.size > 1 ? '<tspan class="mt-plus">+</tspan>' : ''}</text>`);
        else s.push(`<path class="mt-diamond ml-ax-${ax}${t.acc ? '' : ' mt-unacc'}" d="M${f(cx)},${f(edge - 2.6)} l2.6,2.6 l-2.6,2.6 l-2.6,-2.6 z"/>`);
      }
      if (per >= 1) {
        const room = H / 2 - g.glyphFont - 5;
        const rows = Math.max(1, Math.floor(room / g.pitch));
        const cells = [...Array(b.wrongClean).fill('w'), ...Array(b.wrong - b.wrongClean).fill('r'), ...Array(b.ok).fill('o')].slice(0, rows * per);
        cells.forEach((kind, k) => {
          const cxk = cx + ((k % per) - (per - 1) / 2) * g.pitch - g.cell / 2;
          const row = Math.floor(k / per);
          const y = sgn < 0 ? mid - 2 - (row + 1) * g.pitch + (g.pitch - g.cell) : mid + 2 + row * g.pitch;
          s.push(kind === 'r'
            ? `<rect class="mt-sq mt-sq-r ml-ax-${ax}" x="${f(cxk + 0.45)}" y="${f(y + 0.45)}" width="${f(g.cell - 0.9)}" height="${f(g.cell - 0.9)}" rx=".6"/>`
            : `<rect class="mt-sq mt-sq-${kind}${kind === 'w' ? ` ml-ax-${ax}` : ''}" x="${f(cxk)}" y="${f(y)}" width="${g.cell}" height="${g.cell}" rx=".7"/>`);
        });
      } else if (b.wrong) {
        s.push(`<circle class="mt-dot ml-ax-${ax}" cx="${f(cx)}" cy="${f(mid + sgn * 6)}" r="${w[i] > 4 ? 1.8 : 1.2}"/>`);
      }
    }
    const j0 = top + H + g.glyphRow + 1;
    s.push(`<path class="mt-join" d="M${f(cx)},${j0} C${f(cx)},${j0 + 10} ${f(XT(c.day))},${g.rulerY - 12} ${f(XT(c.day))},${g.rulerY - 2}"/>`);
  }
  // The date bar: the same stages along true time, with its months.
  for (let i = 0; i < n; i += 1) {
    const a = XT(cols[i].day);
    const b = i + 1 < n ? XT(cols[i + 1].day) : g.left + T.span;
    s.push(`<rect x="${f(a)}" y="${g.rulerY}" width="${f(Math.max(0.6, b - a))}" height="${g.rulerH}" fill="${STAGE_FILL[cols[i].stage] ?? STAGE_FILL[1]}"/>`);
    if (i < T.passedAt) s.push(`<rect x="${f(a)}" y="${g.rulerY}" width="${f(Math.max(0.6, b - a))}" height="${g.rulerH}" fill="url(#mth${uid})"/>`);
  }
  if (T.capture && dayMs(T.capture) > T.t0) {
    const xc = XT(T.capture);
    s.push(`<line class="mt-capline" x1="${f(xc)}" y1="${g.rulerY - 3}" x2="${f(xc)}" y2="${g.rulerY + g.rulerH + 3}"/>`);
  }
  const months = (T.t1 - T.t0) / (30.4 * DAY);
  const every = months > 30 ? 6 : months > 14 ? 3 : months > 6 ? 2 : 1;
  const minGap = g.font * 3.4;
  let lastX = -Infinity;
  const d0 = new Date(T.t0);
  for (let mo = new Date(Date.UTC(d0.getUTCFullYear(), d0.getUTCMonth() + 1, 1)); mo.getTime() < T.t1; mo = new Date(Date.UTC(mo.getUTCFullYear(), mo.getUTCMonth() + 1, 1))) {
    if (mo.getUTCMonth() % every) continue;
    const day = mo.toISOString().slice(0, 10);
    const tx = XT(day);
    if (tx - lastX < minGap || tx > g.left + T.span - 8) continue;
    lastX = tx;
    s.push(`<line class="mt-mtick" x1="${f(tx)}" y1="${g.rulerY + g.rulerH}" x2="${f(tx)}" y2="${g.rulerY + g.rulerH + 3}"/><text class="mt-month" x="${f(tx)}" y="${g.rulerY + g.rulerH + 3 + g.font}" font-size="${g.font}" text-anchor="middle">${esc(mo.toLocaleDateString('en-AU', { month: 'short', year: '2-digit', timeZone: 'UTC' }))}</text>`);
  }
  // The window and its dates, fading in and out with it. Its edges follow its fractional position,
  // and the chip has a fixed width, so neither jumps from column to column as it slides.
  if (T.windowed && m > 0.02) {
    const { start, k } = windowSpan(T, focus);
    const at = (u) => { const i = Math.min(n - 1, Math.floor(u)); return xs[i] + (u - i) * w[i]; };
    const xa = at(start);
    const xb = start + k >= n ? g.left + T.span : at(start + k);
    const i0 = Math.min(n - 1, Math.round(start));
    const i1 = Math.min(n - 1, Math.round(start + k) - 1);
    const label = `${fmtDay(cols[i0].day)} – ${fmtDay(cols[i1].day)}`;
    const chipW = 'DD Mmm YY – DD Mmm YY'.length * g.chipFont * 0.56 + 14;
    const cxm = Math.max(g.left + chipW / 2, Math.min(g.left + T.span - chipW / 2, (xa + xb) / 2));
    const cy = top + H + g.glyphRow + 2;
    s.push(`<g class="mt-win" opacity="${f(m)}"><rect class="mt-winbox" x="${f(xa)}" y="${top - 3}" width="${f(xb - xa)}" height="${H + 6}" rx="4"/>`
      + `<rect class="mt-chip" x="${f(cxm - chipW / 2)}" y="${cy}" width="${f(chipW)}" height="${g.chipFont + 6}" rx="${(g.chipFont + 6) / 2}"/>`
      + `<text class="mt-chiptext" x="${f(cxm)}" y="${f(cy + (g.chipFont + 6) / 2)}" font-size="${g.chipFont}" text-anchor="middle" dominant-baseline="central">${esc(label)}</text></g>`);
  }
  if (hl !== null && hl >= 0 && hl < n) {
    const xd = XT(cols[hl].day);
    s.push(`<rect class="mt-hl" x="${f(xs[hl] - 1)}" y="${top - 1.5}" width="${f(Math.max(2, w[hl]) + 1)}" height="${H + 3}" rx="3"/>`
      + `<path class="mt-hlday" d="M${f(xd)},${g.rulerY - 1} l-3.5,-5 h7 z"/>`);
  }
  s.push(`<text class="mt-axl ml-ax-meaning" x="1" y="${top + 9}" font-size="${g.font - 1}">M</text><text class="mt-axl ml-ax-reading" x="1" y="${top + H - 3}" font-size="${g.font - 1}">R</text>`);
  s.push('</svg>');
  return { svg: s.join(''), xs, w };
}

/** A column's card: its day and stage, the answers on each axis, and what it was taken for. */
function colCard(T, c, glyph, esc) {
  const axis = (ax) => {
    const b = c[ax];
    const retry = b.wrong && b.wrongClean < b.wrong ? ` <span class="mtc-muted">(${b.wrong - b.wrongClean} on a retry)</span>` : '';
    if (!b.ok && !b.wrong && !b.skip) return '';
    const skip = b.skip ? ` · ${b.skip} skipped` : '';
    return `<div class="mtc-ax"><span class="ml-ax-${ax}">${ax}</span><span><b>${b.ok}</b> right · <b class="${b.wrong ? `ml-ax-${ax}` : ''}">${b.wrong}</b> wrong${retry}${skip}</span></div>`;
  };
  // Each item it was taken for, once, with how: accounted (it was chosen as the account), a reading
  // label, or only an exact match of the answer.
  const how = (x) => (x.acc ? 'accounted' : x.prov === 'lab' ? 'reading label' : 'exact match');
  const takenBy = new Map();
  for (const x of c.conf) if (x.tgt && (!takenBy.has(x.tgt) || x.acc)) takenBy.set(x.tgt, x);
  const taken = [...takenBy.values()];
  return `<div class="mtc-head"><span class="tc-stage s${c.stage}">${esc(STAGE_NAMES[c.stage] ?? '')}</span><span>${esc(fmtDay(c.day, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }))}</span></div>`
    + (c.coarse ? `<div class="mtc-muted">${esc(c.ms.join(', '))}, from WaniKani's dates; reviews before the capture are not recorded.</div>` : c.ms.length ? `<div class="mtc-muted">${esc(c.ms.join(', '))}</div>` : '')
    + axis('meaning') + axis('reading')
    + taken.map((x) => `<div class="mtc-taken"><span class="mtc-muted">taken for</span> <span class="mtc-g${x.acc ? '' : ' mtc-unacc'}">${esc(glyph(x.tgt))}</span> <span class="mtc-muted">${how(x)}, ${x.ax}</span></div>`).join('')
    + (c.taken ? `<div class="mtc-muted">taken for it ${c.taken}×</div>` : '');
}

/**
 * Render the timeline for `id` into `el`. ctx: { M, list, esc }. opts: large; head (false to leave out
 * the line above). Returns { layout, destroy() }.
 */
export function miniTimeline(el, ctx, id, opts = {}) {
  const { M } = ctx;
  const esc = ctx.esc ?? escHtml;
  const T = timeLayout(M, ctx.list ?? [], id, opts);
  const it = T.item;
  const uid = ++seq;
  el.classList.add('mt-wrap');
  el.classList.toggle('mt-wrap-large', T.large);
  let head = '';
  if (opts.head !== false) {
    const bits = [];
    if (!T.learnt) bits.push('not learnt yet');
    else {
      if (it.s) bits.push(`lesson ${fmtDay(localDay(it.s, T.tz))}`);
      if (it.bu) bits.push(`burned ${fmtDay(localDay(it.bu, T.tz))}`);
      else if (it.pa) bits.push(`passed ${fmtDay(localDay(it.pa, T.tz))}`);
    }
    if (T.large) {
      for (const ax of ['meaning', 'reading']) {
        const r = it.life?.[ax];
        if (r?.[1]) bits.push(`lifetime ${ax} ${r[0]} wrong of ${r[1]}`);
      }
    }
    head = `<div class="mt-head">${T.stage !== null && T.learnt ? `<span class="tc-stage s${T.stage}">${esc(STAGE_NAMES[T.stage] ?? '')}</span> ` : ''}<span class="mt-sub">${esc(bits.join(' · '))}</span></div>`;
  }
  if (!T.cols.length) {
    el.innerHTML = `${head}<p class="mt-sub">No reviews yet.</p>`;
    return { layout: T, destroy: () => el.replaceChildren() };
  }
  el.innerHTML = `${head}<div class="mt-svg"></div><div class="mt-tip" hidden></div>`;
  const box = el.querySelector('.mt-svg');
  const tip = el.querySelector('.mt-tip');
  const n = T.cols.length;
  let focus = n;
  let target = n;
  let m = 0;
  let mTarget = 0;
  let raf = null;
  let geom = null;
  let hl = null;              // the column whose card is shown
  let dwell = null;           // the pause before it is
  let last = null;            // the last pointer event, for the column under it once things settle
  const draw = () => { const out = timeSvg(T, { focus, m, uid, esc, hl, glyph: (o) => M.glyph(o) }); box.innerHTML = out.svg; geom = out; };
  // Every frame, ease the window's place towards the pointer and its strength towards in or out.
  const step = () => {
    focus += (target - focus) * 0.22;
    m += (mTarget - m) * 0.16;
    const moving = Math.abs(target - focus) > 0.01 || Math.abs(mTarget - m) > 0.005;
    if (!moving) { focus = target; m = mTarget; }
    draw();
    raf = moving && box.isConnected ? requestAnimationFrame(step) : null;
    if (!raf && last && mTarget === 1) wait(140);
  };
  const kick = () => { if (!raf) raf = requestAnimationFrame(step); };
  const toUnits = (e) => {
    const r = box.querySelector('svg').getBoundingClientRect();
    return ((e.clientX - r.left) / r.width) * T.g.W;
  };
  // A column's card comes after a pause, once the window has stopped sliding (David, 2026-10-05:
  // "slight delay, not scrolling"), so sweeping along never flickers cards; the column is outlined
  // and its day marked on the date bar while it shows.
  const unshow = () => { clearTimeout(dwell); tip.hidden = true; if (hl !== null) { hl = null; if (!raf) draw(); } };
  const show = () => {
    if (!last || raf) return;
    const x = toUnits(last);
    const i = geom ? geom.xs.findIndex((x0, j) => x >= x0 && x < x0 + geom.w[j]) : -1;
    if (i < 0) { unshow(); return; }
    hl = i;
    draw();
    tip.innerHTML = colCard(T, T.cols[i], (o) => M.glyph(o), esc);
    tip.hidden = false;
    // Above the strip, clear of the date bar and its day mark (below it when there is no room).
    const r = el.getBoundingClientRect();
    const sv = box.getBoundingClientRect();
    const px = last.clientX - r.left;
    tip.style.left = `${Math.max(2, Math.min(r.width - tip.offsetWidth - 2, px - tip.offsetWidth / 2))}px`;
    const roomAbove = sv.top - tip.offsetHeight - 6 > (el.closest('.ov-body')?.getBoundingClientRect().top ?? 0);
    tip.style.top = `${roomAbove ? sv.top - r.top - tip.offsetHeight - 4 : sv.bottom - r.top + 4}px`;
  };
  const wait = (ms) => { clearTimeout(dwell); dwell = setTimeout(show, ms); };
  box.addEventListener('pointermove', (e) => {
    last = e;
    const x = toUnits(e);
    if (T.windowed) {
      const was = target;
      target = Math.max(0, Math.min(1, (x - T.g.left) / T.span)) * n;
      if (mTarget === 0) focus = target; // the window opens where the pointer came in
      mTarget = 1;
      if (Math.abs(target - was) > 0.05) unshow();
      kick();
      wait(260);
    } else {
      const i = geom ? geom.xs.findIndex((x0, j) => x >= x0 && x < x0 + geom.w[j]) : -1;
      if (i !== hl) { unshow(); wait(120); } else if (!tip.hidden) show();
    }
  });
  box.addEventListener('pointerleave', () => { last = null; unshow(); mTarget = 0; kick(); });
  draw();
  return { layout: T, destroy: () => { el.replaceChildren(); el.classList.remove('mt-wrap', 'mt-wrap-large'); } };
}
