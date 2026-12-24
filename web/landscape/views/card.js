// The item card: what the map shows on hover (or a long press) and at the head of the close-up.
// Built from text nodes, never markup, so nothing in the data can become HTML. Ported from the
// prototype's landscape view (viz/web/views/landscape.js, `itemCard`).

import { GRADES, MIN_ANSWERS, TOO_EARLY, healthOf } from '../lib/health.js';

export const STAGES = ['lesson', 'Apprentice 1', 'Apprentice 2', 'Apprentice 3', 'Apprentice 4', 'Guru 1', 'Guru 2', 'Master', 'Enlightened', 'Burned'];
const TYPE = { radical: 'radical', kanji: 'kanji', vocabulary: 'word', kana_vocabulary: 'word' };
const TYPE_CLASS = { radical: 'radical', kanji: 'kanji', vocabulary: 'word', kana_vocabulary: 'word' };
// A date as "24 Dec", with the year when it is not this one ("24 Dec 2024").
const fmtDate = (ts) => {
  const d = new Date(ts);
  return d.toLocaleDateString('en-AU', { day: 'numeric', month: 'short', ...(d.getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }) });
};

/**
 * The card for `id`. `ctx`: `M`, the map in view (`mapName`), and `regionsBeyond(map, level, id)`,
 * which says whether a region is hard or easy beyond chance (the statistics), or null.
 */
export function itemCard(el, id, { M, mapName, beyond = () => null }) {
  const it = M.item(id);
  const learnt = M.learnt.has(id);
  const add = (parent, tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    parent.append(e);
    return e;
  };
  el.replaceChildren();
  if (!it) return;
  // The head takes the item's type colour, as WaniKani's own pages do: the characters, the English
  // and the reading beneath them, and the type and level in the corner (David, 2026-10-05).
  const n = [...it.c].length;
  const head = add(el, 'div', `tc-head t-${TYPE_CLASS[it.t] ?? 'other'}`);
  const who = add(head, 'div', 'tc-who');
  add(who, 'div', `tc-glyph len${Math.min(n, 7)}`, it.c);
  add(who, 'div', 'tc-meaning', it.m ?? '');
  add(who, 'div', 'tc-reading', it.r ?? '');
  add(head, 'div', 'tc-corner', `${TYPE[it.t] ?? it.t} · level ${it.l}`);
  // Its way through the SRS as a bar, each step's date beneath it: learnt › passed › where it is now
  // (or burned). WaniKani's stage, as of the sink's last sync with it.
  const steps = add(el, 'div', 'tc-steps');
  const step = (label, date, cls = '') => {
    const s_ = add(steps, 'div', `tc-step ${cls}`);
    add(s_, 'span', 'tc-step-name', label);
    if (date) add(s_, 'span', 'tc-step-date', date);
  };
  if (!learnt) step('not learnt yet', '', 'now');
  else {
    step('learnt', fmtDate(it.s));
    if (it.pa && !it.bu) step('passed', fmtDate(it.pa));
    if (it.bu) step('burned', fmtDate(it.bu), 'now s9');
    else if (Number.isInteger(it.st)) step(STAGES[it.st] ?? `stage ${it.st}`, 'now', `now s${it.st}`);
  }
  const rows = add(el, 'div', 'tc-rows');
  for (const ax of ['meaning', 'reading']) {
    const rec = it.life?.[ax];
    if (!rec || !rec[1]) continue;
    const [wrong, total, expected] = rec;
    const row = add(rows, 'div', 'tc-row');
    add(row, 'span', 'tc-label', ax);
    const bar = add(row, 'span', 'tc-bar');
    const got = add(bar, 'span', `tc-got ${wrong > expected ? 'over' : 'under'}`);
    got.style.width = `${Math.min(100, ((100 * wrong) / total) * 3)}%`;
    const exp = add(bar, 'span', 'tc-exp');
    exp.style.left = `${Math.min(100, ((100 * expected) / total) * 3)}%`;
    add(row, 'span', 'tc-num', `${wrong} of ${total} wrong (${expected.toFixed(1)} average)`).title = 'Over its lifetime; the average is what its type and level predict';
  }
  // The item's health (lib/health.js; docs/proposals/LEECH-SCORE.md): its grade, then the scores
  // behind it, small.
  // As a segment bar (David, 2026-10-05): the four grades in order, its own lit; the scores small.
  const h = healthOf(M, id);
  if (h && (h.standard !== null || h.enhanced !== null || h.active > 0)) {
    // Too early lights none of the four, and says so (item_health_v2).
    const bar = add(el, 'div', 'tc-grades');
    for (const g of ['healthy', 'trouble', 'recovering', 'chronic']) add(bar, 'span', `tc-grade h-${g}${g === h.grade ? ' on' : ''}`, GRADES[g].short);
    if (h.grade === TOO_EARLY) add(el, 'div', 'tc-muted', `too early: under ${MIN_ANSWERS} answers on a side`);
    const fmt = (x) => (x === null ? '–' : x.toFixed(1));
    add(el, 'div', 'tc-muted', `leech ${fmt(h.enhanced)} · app's ${fmt(h.standard)}${h.standardListed ? ', on its list' : ''} · active ${h.active.toFixed(2)}`);
  }
  const week = (M.answersBy.get(id) ?? []).filter((a) => (a.o === 'ok' || a.o === 'wrong') && a.ctx === 'normal');
  if (week.length) {
    const tally = ['meaning', 'reading'].map((ax) => {
      const a = week.filter((x) => x.ax === ax);
      const n = a.reduce((s, x) => s + x.n, 0);
      return n ? `${ax} ${a.filter((x) => x.o === 'wrong').reduce((s, x) => s + x.n, 0)} wrong of ${n}` : null;
    }).filter(Boolean);
    add(el, 'div', 'tc-line', `Since ${M.days[0] ?? '?'}, clean recall: ${tally.join(', ')}`);
  }
  const taken = M.confusions.filter((c) => c.s === id && c.acc).map((c) => M.glyph(c.acc[0]));
  if (taken.length) add(el, 'div', 'tc-line', `Taken for: ${[...new Set(taken)].join(' ')}`);
  const map = M.maps[mapName];
  if (map) {
    const names = map.levels.map((lv) => {
      const r = map.regionAt.get(lv.level)?.get(id);
      if (r === undefined) return null;
      const b = beyond(mapName, lv.level, r);
      return `${map.regionById.get(r)?.name ?? r}${b ? ` (${b})` : ''}`;
    }).filter(Boolean);
    if (names.length) add(el, 'div', 'tc-line', `Region: ${names.join(' › ')}`);
  }
  if (Number.isInteger(it.cr)) add(el, 'div', 'tc-line tc-muted', `${it.cr} learnt item${it.cr === 1 ? '' : 's'} with nearly the same English`);
}

/**
 * The pair card: what the map shows over an arrow (one item taken for another) or over a line of
 * the starburst (a selected item and a neighbour). `e`: the edge from `edges()` when there were
 * confusions (texts typed, days, accounts), or null. `evidence`: the terrain's links between the
 * two with their evidence in words, [{kind, label, text}], or null while they load.
 */
export function pairCard(el, a, b, { M, e = null, evidence = null }) {
  const add = (parent, tag, cls, text) => {
    const x = document.createElement(tag);
    if (cls) x.className = cls;
    if (text !== undefined) x.textContent = text;
    parent.append(x);
    return x;
  };
  el.replaceChildren();
  const head = add(el, 'div', 'pc-head');
  for (const [id, i] of [[a, 0], [b, 1]]) {
    if (i) add(head, 'span', 'pc-arrow', e ? '→' : '·');
    const it = M.item(id);
    const box = add(head, 'span', `pc-item t-${TYPE_CLASS[it?.t] ?? 'other'}`);
    add(box, 'span', 'pc-glyph', M.glyph(id));
    add(box, 'span', 'pc-m', it?.m ?? '');
  }
  if (e) {
    const ax = [...e.axes].join(' and ');
    add(el, 'div', 'tc-line', `${M.glyph(e.a)} taken for ${M.glyph(e.b)}: ${e.n} time${e.n === 1 ? '' : 's'} on ${e.days.size} day${e.days.size === 1 ? '' : 's'}, ${ax}${e.provs.has('acc') ? '' : ' (exact match, no account)'}`);
    const typed = [...new Set(e.list.map((c) => `${c.ax === 'meaning' ? 'meaning' : 'reading'}: “${c.tx}”`))].slice(0, 4);
    if (typed.length) add(el, 'div', 'tc-line tc-muted', `Typed: ${typed.join(', ')}`);
  }
  const common = add(el, 'div', 'tc-line');
  add(common, 'div', 'pc-h', 'In common');
  if (evidence === null) add(common, 'div', 'tc-muted', 'loading…');
  else if (!evidence.length) add(common, 'div', 'tc-muted', 'No link in the terrain: nothing it knows of joins them.');
  else {
    for (const r of evidence.slice(0, 7)) {
      const row = add(common, 'div', 'pc-row');
      add(row, 'span', `chip k-${r.kind}`, r.label);
      if (r.text) add(row, 'span', 'pc-ev', ` ${r.text}`);
    }
    if (evidence.length > 7) add(common, 'div', 'tc-muted', `and ${evidence.length - 7} more`);
  }
}
