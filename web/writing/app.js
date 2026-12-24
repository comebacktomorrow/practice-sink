// The writing page (japanese-apps docs/SUMI-KANJI-LIFE.md, SUMI-WRITING-PAGE-LAYOUT.md): every kanji Sumi has written,
// and for the one chosen, its sets of writings (milestones, all, each batch) as tiles; for the set chosen, one diagram
// of its writings on the model, which narrows by click to a part, a sub-part and a stroke, and shows one writing alone
// to judge its strokes; its drawings, oldest first; what to work on, for whatever is in focus; and how each part sits
// against its parent. The model is KanjiVG's (kanji-terrain T6.1), drawn where the terrain has it, with its attribution.

import { formNotes, formWords, isDotOrSweep } from './form.js';
import { CONSISTENT, findingsOf, gradeOf } from './findings.js';

const SVG = 'http://www.w3.org/2000/svg';
const $ = (sel) => document.querySelector(sel);
const el = (tag, attrs = {}, ...kids) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) (k === 'class' ? (n.className = v) : k === 'text' ? (n.textContent = v) : n.setAttribute(k, v));
  for (const k of kids) if (k != null) n.append(k);
  return n;
};
const svg = (tag, attrs = {}) => {
  const n = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  return n;
};
// KanjiVG's 109 box in the cell's units, as Sumi lays a kanji out (a 12% margin): the ink and the model line up.
const toCell = ([x, y]) => [0.12 + (x * 0.76) / 109, 0.12 + (y * 0.76) / 109];
function drawModel(s, size, model, { alpha = 0.45 } = {}) {
  if (!model) return;
  for (const pts of Object.values(model)) {
    s.append(svg('polyline', { points: pts.map(toCell).map(([x, y]) => `${(x * size).toFixed(1)},${(y * size).toFixed(1)}`).join(' '),
      fill: 'none', stroke: css('--model'), 'stroke-opacity': alpha, 'stroke-width': Math.max(0.8, size / 220), 'stroke-dasharray': `${size / 40} ${size / 60}` }));
  }
}
// Distinct colours for the parts, in the order KanjiVG lists them.
const PART_COLOURS = ['#2f6fdd', '#d9480f', '#2b8a3e', '#ae3ec9', '#e8590c', '#0b7285', '#c2255c', '#5f3dc4'];

const getJSON = async (url) => {
  const r = await fetch(url, { credentials: 'same-origin' });
  if (r.status === 401) { location.href = '/admin'; throw new Error('signed out'); }
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  return r.json();
};
const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
const day = (ts) => new Date(ts).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
const time = (ts) => new Date(ts).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });

// ── the list ─────────────────────────────────────────────────────────────────
let kanji = [];
let sortBy = 'recent';
let chosen = decodeURIComponent((location.hash.match(/char=([^&]+)/) || [])[1] || '');

function drawList() {
  const box = $('#list');
  box.replaceChildren();
  const sort = el('div', { class: 'sort' });
  for (const [k, label] of [['recent', 'Recent'], ['rejected', 'Most rejected'], ['warned', 'Most warned'], ['missed', 'Most missed']]) {
    const b = el('button', { type: 'button', class: sortBy === k ? 'on' : null, text: label });
    b.addEventListener('click', () => { sortBy = k; drawList(); });
    sort.append(b);
  }
  box.append(sort);
  // every kept recall read against its look-alikes, in one table (the sink's reading; nothing in Sumi shows it)
  const alikes = button('Look-alike readings ›', alikeView, () => drawAlikes());
  alikes.classList.add('to-alikes');
  box.append(alikes);
  // D30: the lesson strokes the trace judge washed, one at a time, to say whether the judge was right
  const washed = button('Washed lesson strokes ›', !!washQ, () => openWashQueue());
  washed.classList.add('to-alikes');
  washed.title = 'Label the lesson strokes the trace judge washed, one after another (D30)';
  box.append(washed);
  if (!kanji.length) { box.append(el('p', { class: 'muted', text: 'Nothing written in Sumi yet.' })); return; }
  // by rate, not count (David, 2026-10-25): a rate per stroke, drawn towards every kanji's while there is little of it
  const rows = [...kanji].sort((a, b) => (sortBy === 'rejected' ? (b.rejectRate ?? -1) - (a.rejectRate ?? -1) : sortBy === 'warned' ? (b.warnRate ?? -1) - (a.warnRate ?? -1)
    : sortBy === 'missed' ? b.missed - a.missed : 0) || (a.last < b.last ? 1 : -1));
  const pct = (r) => (r == null ? '–' : `${Math.round(r * 100)}%`);
  const table = el('table', {}, el('thead', {}, el('tr', {}, ...['', 'writings', 'ink', 'checks', 'rejected', 'warned', 'last'].map((h) => el('th', { text: h })))));
  const body = el('tbody');
  for (const k of rows) {
    const tr = el('tr', { class: 'row' + (k.char === chosen ? ' sel' : '') },
      el('td', { class: 'glyph', text: k.char }), el('td', { text: k.writings }), el('td', { text: k.inked }),
      el('td', { text: k.checks ? `${k.checks - k.missed}/${k.checks}` : '–' }),
      el('td', { text: pct(k.rejectRate), title: `${k.rejected} of ${k.judged} strokes judged were rejected` }),
      el('td', { text: pct(k.warnRate), title: `${k.warned} weak-form notes over ${k.practised} strokes practised` }), el('td', { text: day(k.last) }));
    tr.addEventListener('click', () => choose(k.char));
    body.append(tr);
  }
  table.append(body);
  box.append(table);
}

async function choose(c) {
  alikeView = false;
  if (c !== chosen) { level = 'milestones'; focusPart = null; details.clear(); pick = null; focusStroke = null; guideSel = null; attemptSel = null; opened.clear(); open.clear(); }
  chosen = c;
  history.replaceState(null, '', `#char=${encodeURIComponent(c)}`);
  drawList();
  $('#life').replaceChildren(el('p', { class: 'muted', text: 'Loading…' }));
  try { drawLife(await getJSON(`/admin/writing/data/life?char=${encodeURIComponent(c)}`)); }
  catch (e) { $('#life').replaceChildren(el('p', { class: 'muted', text: `Could not load ${c}: ${e.message}` })); }
}

// ── one kanji ────────────────────────────────────────────────────────────────
// THREE LEVELS, ONE DIAGRAM (David, 2026-10-19; japanese-apps docs/SUMI-WRITING-PAGE-LAYOUT.md): the kanji's sets of
// writings as tiles (the milestones, every writing, and each lesson, drill or review, each a small stack with how well
// it fits); a set chosen, one diagram of it with its drawings beneath, oldest first. The diagram is the only drawing of
// the model: a click on a stroke narrows to its part, then its sub-part, then the stroke; a click on empty paper climbs
// back. A drawing tapped (or paged to) is shown alone in it, and its strokes are judged beside it. What to work on
// follows whatever is in focus.
let level = 'milestones';   // the set chosen: 'milestones', 'all', or a batch's id
let size = 'any';           // in All: 'any', or a size band's key
const opened = new Set();   // in All, the batches opened
let colourBy = 'time';      // the stacked writings: 'time', 'part' or 'subpart'
let heat = true;            // the model's strokes, and their numbers, coloured by how often they were rejected
let frame = 'fit';          // 'fit': each writing's own size and place taken out, as the findings measure; 'cell': as written
let show = 'both';          // strokes drawn: 'both', 'ok' (accepted only) or 'rejected' (only)
let band = false;           // each lit stroke's spread across the writings (a mock, for David to judge)
let corridor = true;        // what the judge accepts, drawn around the stroke in focus
let middle = false;         // the middle of the writings shown, over the model, and how their stacked parts share the height
let focusPart = null;       // the part in focus (its position), or null
let focusStroke = null;     // the reference stroke in focus (1-based), or null
let pick = null;            // the writing shown alone (its trial id), or null for the set stacked
let attemptSel = null;      // the attempt picked out for judging: `${trial id}:${attempt}`
const open = new Set();     // the parts opened in the table, by position
let guides = false;         // the model's alignments drawn on the diagram
let guideSel = null;        // the alignment a finding pointed at (its index), drawn heavier
let allFindings = false;    // every finding, not only the first three
const details = new Map();  // a writing's attempts and labels as the sink sent them, by trial id
let hoverAttempt = () => {}; // draws an attempt over the diagram while its row is hovered (set by the diagram)
// The notes (legends, captions' detail, how to read a panel) can be hidden (David), remembered in this browser.
let notes = (() => { try { return localStorage.getItem('writing-notes') !== 'off'; } catch { return true; } })();
const setNotes = (on) => { notes = on; try { localStorage.setItem('writing-notes', on ? 'on' : 'off'); } catch {} document.body.classList.toggle('no-notes', !on); };
const fetching = new Set();

/** Fetch the details of these writings that are not here yet, then draw again. */
function need(ids) {
  const missing = ids.filter((id) => !details.has(id) && !fetching.has(id));
  if (!missing.length) return;
  for (const id of missing) fetching.add(id);
  Promise.all(missing.map((id) => getJSON(`/admin/writing/data/writing?id=${encodeURIComponent(id)}`).then((d) => details.set(id, d)).catch(() => {})))
    .finally(() => { for (const id of missing) fetching.delete(id); if (currentLife) drawLife(currentLife); });
}

const kindOf = (w) => (w.function === 'check' ? (w.rewrite ? 'teaching after a miss' : 'check')
  : w.function === 'introduce' ? 'lesson' : w.function === 'practise' ? 'practice' : w.function || 'writing');
const helpOf = (w) => (w.judge === 'trace' ? 'over the ghost' : w.judge === 'context' ? 'from memory, stroke by stroke' : w.judge === 'recall' ? 'from memory' : '');
const sizeOf = (f) => (f?.fit ? 1 / Math.sqrt(f.fit.ax * f.fit.ay) : null);
const mm = (w, cells) => (w.cellPx ? (cells * w.cellPx) / 6.4 : null);
const batchName = (b) => (b.sheetless ? 'Writing (no sheet)' : b.function === 'introduce' ? 'Lesson' : b.function === 'check' ? 'Review'
  : b.function === 'practise' ? (b.recipe === 'drill' ? 'Drill' : b.recipe === 'worksheet' ? 'Worksheet' : 'Practice') : 'Writing');
const batchLabel = (b) => `${batchName(b)}, ${day(b.startedAt)} ${time(b.startedAt)} (${b.writings})`;
// The cell sizes a writing can have, in bands: a lesson's or review's one big cell, a drill's grid, a worksheet's.
const SIZES = [['large', 'large cells (40 mm and up)', (v) => v >= 40], ['medium', 'medium (20–40 mm)', (v) => v >= 20 && v < 40],
  ['small', 'small (under 20 mm)', (v) => v < 20]];
// Set aside: by the sink, as probably not this kanji (or abandoned), or by you; the sink sends it with what you chose.
const aside = (w) => !!w.setAside;
const asideWords = (w) => ({ other: `it is ${w.wrote}`, marked: 'you set it aside', shape: 'its shape is far from this kanji',
  strokes: 'it has more strokes than this kanji' }[w.setAside] ?? (w.putBack ? 'you put it back' : ''));
/** Set a writing aside (`to` '1'), put it back ('0'), or leave it to the sink ('') — saved on the sink. */
async function setAsideOf(w, to) {
  const r = await fetch('/admin/writing/aside', { method: 'POST', body: new URLSearchParams({ trial: w.id, aside: to }), credentials: 'same-origin' });
  const out = await r.json().catch(() => ({}));
  if (!r.ok) { alert(`Not saved: ${out.error || r.status}`); return; }
  // what the sink says now, with its own reasons, comes with the kanji again (where you were on the page kept)
  if (chosen) drawLife(await getJSON(`/admin/writing/data/life?char=${encodeURIComponent(chosen)}`));
}
// The writings a set's stack, diagram and findings are about: with ink, not a rewrite, not set aside.
const stacked = (ws) => ws.filter((w) => w.ink && !w.rewrite && !aside(w));
/** A writing's ink with its own size and place taken out (its `form`'s fit), so strokes from different writings line up. */
const fitted = (w, pts) => (w.form?.fit ? pts.map(([x, y]) => [w.form.fit.ax * x + w.form.fit.bx, w.form.fit.ay * y + w.form.fit.by]) : pts);
const framed = (w, pts) => (frame === 'fit' ? fitted(w, pts) : pts);
/** Whether a stroke of ink was judged wrong where it stands: a writing from memory keeps its wrong strokes in its ink. */
const inkWrong = (w, k) => {
  const n = w.refOf?.[k];
  return w.judge === 'recall' && n != null && (w.tries || []).some((t) => t.i + 1 === n && !t.ok);
};
/** While the judge is tuned: the colour of a stroke whose verdict the knobs would turn (orange: would now fail; green:
 *  would now pass), or null. `ok` is the verdict it had. */
const flipColour = (w, n, ok) => {
  if (!tuneOn || n == null) return null;
  const f = flips.get(`${w.id}:${n - 1}:${ok}`);
  return f === 'fail' ? css('--loose') : f === 'pass' ? css('--close') : null;
};
// Time runs teal (the first) to violet (the last): not red, which is the judge's rejections.
const timeColour = (t) => `rgb(${[24, 150, 160].map((v, i) => Math.round(v + ([150, 70, 215][i] - v) * t))})`;
const heatColour = (r) => `rgb(${Math.round(150 + 80 * r)},${Math.round(150 - 100 * r)},${Math.round(150 - 110 * r)})`;

/** How well a set fits (findings.js `gradeOf`), the writings set aside left out. */
function fitOf(ws) {
  return gradeOf(ws.filter((w) => !aside(w)));
}
const fitWords = (f) => [f.grade ? `fit ${f.grade}` : null, f.first != null ? `${Math.round(f.first * 100)}% first time` : null].filter(Boolean).join(' · ') || 'no ink';
/**
 * What a set with nothing to fit says instead of "no ink" (David, 2026-10-31: a review of 検 written as 識 read "no
 * ink"): "confused" where its writing was another kanji (set aside as such), "forgot" where Forgot came before any
 * stroke, and "no ink" only for writings from before ink was kept.
 */
const emptyWords = (ws) => (ws.some((w) => w.setAside === 'other') ? 'confused' : ws.some((w) => w.forgot && !w.ink) ? 'forgot' : 'no ink');
const fitLabel = (ws) => { const f = fitOf(ws); return f.grade || f.first != null ? fitWords(f) : emptyWords(ws); };
/** A writing with no ink, said as what it was. */
const noInkWords = (w) => (w.forgot ? 'forgot, nothing written' : 'no ink (written before ink was kept)');
/** Those words as they show: confused and forgot are misses, in the misses' red (David, 2026-11-01); no ink is not. */
const emptyEl = (text) => el('span', { class: text === 'no ink' || text.startsWith('no ink (') ? 'empty' : 'missed', text });

/** One writing, small: its strokes in the frame chosen, wrong and rejected ones red, what is out of focus dimmed. */
function thumb(L, w, size0, { focus = null, weight = 60 } = {}) {
  const s = svg('svg', { viewBox: `0 0 ${size0} ${size0}`, role: 'img' });
  s.append(svg('path', { d: `M${size0 / 2} 0V${size0}M0 ${size0 / 2}H${size0}`, stroke: css('--muted'), 'stroke-opacity': 0.25, 'stroke-dasharray': '3 4', fill: 'none' }));
  drawModel(s, size0, L.model, { alpha: 0.22 });
  const lit = (n) => !focus || focus.has(n);
  const line = (pts, colour, width, alpha) => s.append(svg('polyline', { points: pts.map(([x, y]) => `${(x * size0).toFixed(1)},${(y * size0).toFixed(1)}`).join(' '),
    fill: 'none', stroke: colour, 'stroke-width': width, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'stroke-opacity': alpha }));
  if (show !== 'ok') for (const m of w.missInk || []) line(framed(w, m.ink), flipColour(w, m.i + 1, false) || css('--miss'), size0 / 110, lit(m.i + 1) ? 0.8 : 0.1);
  (w.ink || []).forEach((st, k) => {
    const wrong = inkWrong(w, k);
    if ((show === 'ok' && wrong) || (show === 'rejected' && !wrong)) return;
    const flip = flipColour(w, w.refOf?.[k], !wrong) || (!wrong && formColour(currentLife, w, w.refOf?.[k]));
    line(framed(w, st), flip || (wrong ? css('--miss') : css('--ink')), flip ? size0 / (weight * 0.6) : size0 / weight, lit(w.refOf?.[k]) ? 1 : 0.12);
  });
  return s;
}

/** A drawing in the set's strip: tap it to show it alone in the diagram and judge it. */
function cell(L, w, focus, { batchLink = false } = {}) {
  const c = el('button', { type: 'button', class: 'cell pickable' + (w.ink ? '' : ' none') + (pick === w.id ? ' picked' : '') + (aside(w) ? ' aside' : ''),
    'data-id': w.id, 'aria-pressed': pick === w.id ? 'true' : 'false', 'aria-label': `${day(w.ts)} ${time(w.ts)}: show this writing alone` });
  c.append(w.ink ? thumb(L, w, 96, { focus }) : thumb(L, { ink: [] }, 96));
  const verdict = w.function === 'check' && !w.rewrite ? (w.correct ? ' ✓' : ' ✗') : '';
  const labels = w.marks.map((m) => ({ first: 'first', taught: 'taught', check: 'check', latest: 'latest' })[m]).join(', ');
  const cap = el('span', { class: 'cap' }, el('b', { text: (labels || kindOf(w)) + verdict }), el('br'), `${day(w.ts)} ${time(w.ts)}`,
    w.rejected ? el('span', { class: 'rej', text: ` · ✗${w.rejected}` }) : null,
    el('span', { class: 'note-text' }, el('br'), `${helpOf(w)}`, el('br'),
      w.ink ? `${w.rejected ? `${w.rejected} rejected` : 'none rejected'}${w.cellMm ? ` · ${Math.round(w.cellMm)} mm cell` : ''}` : emptyEl(noInkWords(w))));
  if (w.labelled) cap.append(el('br'), el('span', { class: 'marked', text: `${w.labelled} judged` }));
  if (w.setAside) cap.append(el('br'), el('span', { class: 'aside-tag', text: aside(w) ? 'set aside' : 'put back' }));
  // read against a look-alike of the same stroke count (the sink's reading, nothing in Sumi): a tag when not clearly this kanji
  if (w.tells?.verdict === 'other') cap.append(el('br'), el('span', { class: 'alike-tag other', text: `reads as ${w.tells.c}` }));
  else if (w.tells?.verdict === 'unclear') cap.append(el('br'), el('span', { class: 'alike-tag', text: `unclear against ${w.tells.c}` }));
  c.append(cap);
  c.addEventListener('click', () => pickWriting(pick === w.id ? null : w.id));
  if (!batchLink || !w.batch) return c;
  const go = button('its batch ›', false, () => { level = w.batch; pick = null; drawLife(currentLife); });
  go.classList.add('to-batch');
  return el('div', { class: 'cell-wrap' }, c, go);
}
function pickWriting(id) { pick = id; attemptSel = null; drawLife(currentLife); }

function button(label, on, act) {
  const b = el('button', { type: 'button', class: on ? 'on' : null, text: label });
  b.addEventListener('click', act);
  return b;
}

/** A set as a tile: its writings stacked small, its name, and how well it fits. */
function tile(L, name, sub, ws, on, act) {
  const f = fitOf(ws);
  // a set that missed (confused, forgot) is marked as one, in a red clear of loose's orange (David, 2026-11-01)
  const missed = !f.grade && f.first == null && emptyWords(ws) !== 'no ink';
  const t = el('button', { type: 'button', class: 'tile' + (on ? ' on' : '') + (f.grade ? ` grade-${f.grade}` : missed ? ' grade-missed' : '') });
  const size0 = 84, s = svg('svg', { viewBox: `0 0 ${size0} ${size0}`, role: 'img', 'aria-hidden': 'true' });
  s.append(svg('path', { d: `M${size0 / 2} 0V${size0}M0 ${size0 / 2}H${size0}`, stroke: css('--muted'), 'stroke-opacity': 0.25, 'stroke-dasharray': '2 3', fill: 'none' }));
  const st = stacked(ws);
  st.forEach((w, k) => {
    const c = timeColour(st.length < 2 ? 1 : k / (st.length - 1));
    for (const pts of w.ink) s.append(svg('polyline', { points: pts.map(([x, y]) => `${(x * size0).toFixed(1)},${(y * size0).toFixed(1)}`).join(' '),
      fill: 'none', stroke: c, 'stroke-width': size0 / 70, 'stroke-linecap': 'round', 'stroke-opacity': Math.min(0.9, 0.35 + 1.5 / st.length) }));
  });
  t.append(s, el('span', { class: 'tile-name', text: name }), el('span', { class: 'tile-sub', text: sub }), el('span', { class: 'tile-fit' }, f.grade ? el('span', { class: 'grade', text: f.grade }) : null,
    f.first != null ? ` ${Math.round(f.first * 100)}% first time` : f.grade ? '' : emptyEl(emptyWords(ws))));
  t.addEventListener('click', act);
  return t;
}

let currentLife = null;

function drawLife(L) {
  currentLife = L;
  formShipped ??= L.formTuning ?? null;
  const box = $('#life');
  const scrollY = window.scrollY;
  box.replaceChildren();
  const ws = L.writings;
  const checks = ws.filter((w) => w.marks.includes('check'));
  const notesB = button(notes ? 'Hide notes' : 'Show notes', false, () => { setNotes(!notes); drawLife(L); });
  notesB.classList.add('notes-toggle');
  const tuneB = button('Tune the judge', tuneOn, () => { tuneOn = !tuneOn; drawLife(L); });
  tuneB.classList.add('tune-toggle');
  box.append(el('h2', {}, el('span', { class: 'big', text: L.char }),
    el('span', { class: 'muted', text: `${ws.length} writings · ${ws.filter((w) => w.ink).length} with ink · ${L.batches.length} batches · ${checks.length} checks, ${checks.filter((w) => w.correct === false).length} missed` }), tuneB, notesB));

  const byBatch = (id) => ws.filter((w) => w.batch === id);
  const batchOf = (id) => L.batches.find((b) => b.id === id);
  const ms = ws.filter((w) => w.marks.length);
  if (level !== 'milestones' && level !== 'all' && !batchOf(level)) level = 'milestones';
  const toSet = (to) => () => { level = to; pick = null; attemptSel = null; drawLife(L); };

  // ── the sets, as tiles ──
  const tiles = el('div', { class: 'tiles' },
    tile(L, 'Milestones', `${ms.length} writings`, ms, level === 'milestones', toSet('milestones')),
    tile(L, 'All', `${ws.length} writings`, ws, level === 'all', toSet('all')));
  for (const b of [...L.batches].reverse()) tiles.append(tile(L, batchName(b), `${day(b.startedAt)} ${time(b.startedAt)} · ${b.writings}`, byBatch(b.id), level === b.id, toSet(b.id)));
  box.append(tiles);

  const setName = level === 'milestones' ? 'Milestones' : level === 'all' ? 'All' : (() => { const b = batchOf(level); return `${batchName(b)}, ${day(b.startedAt)} ${time(b.startedAt)}`; })();
  const inSet = level === 'milestones' ? ms : level === 'all' ? ws : byBatch(level);

  // the size filter, in All
  let shown = inSet;
  let sizeRow = null;
  if (level === 'all') {
    const bands = SIZES.filter(([, , fits]) => ws.some((w) => Number.isFinite(w.cellMm) && fits(w.cellMm)));
    const fitsSize = (w) => size === 'any' || (Number.isFinite(w.cellMm) && SIZES.find(([k]) => k === size)?.[2](w.cellMm));
    if (bands.length > 1) sizeRow = el('div', { class: 'modes' }, el('span', { class: 'muted', text: 'Cell size: ' }),
      button('any', size === 'any', () => { size = 'any'; drawLife(L); }), ...bands.map(([k, label]) => button(label, size === k, () => { size = k; drawLife(L); })));
    shown = ws.filter(fitsSize);
  }
  // what can be paged through, oldest first, and the stack drawn
  const pages = shown.filter((w) => !aside(w) && !w.rewrite);
  const stack = stacked(shown);
  if (pick && !shown.some((w) => w.id === pick)) pick = null;
  const picked = pick ? ws.find((w) => w.id === pick) : null;

  // ── the breadcrumb: the kanji › the set › the writing ──
  const crumbs = el('nav', { class: 'crumbs', 'aria-label': 'where you are' });
  const crumb = (text, act) => { const b = el('button', { type: 'button', class: 'crumb', text }); b.addEventListener('click', act); return b; };
  crumbs.append(crumb(L.char, () => { level = 'milestones'; pick = null; focusPart = null; focusStroke = null; drawLife(L); }), el('span', { text: ' › ' }));
  if (picked) {
    crumbs.append(crumb(setName, () => pickWriting(null)), el('span', { text: ' › ' }));
    const k = pages.findIndex((w) => w.id === pick);
    crumbs.append(el('b', { text: k >= 0 ? `writing ${k + 1} of ${pages.length}` : 'one writing' }));
  } else crumbs.append(el('b', { text: setName }));
  box.append(crumbs);

  // ── what the set holds ──
  const fit = fitOf(inSet), whole = fitOf(ws);
  const usual = fit.med != null && whole.med != null && level !== 'all'
    ? (fit.med < whole.med * 0.9 ? ', tighter than your usual' : fit.med > whole.med * 1.1 ? ', looser than your usual' : ', about your usual') : '';
  const nAside = inSet.filter(aside).length;
  const rejectedN = inSet.filter((w) => !aside(w)).reduce((a, w) => a + (w.rejected || 0), 0);
  box.append(el('p', { class: 'set-sum' }, el('b', { text: `${inSet.length} writing${inSet.length === 1 ? '' : 's'}` }),
    ' · ', fit.grade ? el('span', { class: `grade grade-${fit.grade}`, text: `fit ${fit.grade}` }) : el('span', {}, 'no fit (', emptyEl(emptyWords(inSet)), ')'),
    `${fit.grade ? usual : ''}${fit.first != null ? ` · ${Math.round(fit.first * 100)}% of strokes passed first time` : ''} · ${rejectedN} rejected${nAside ? ` · ${nAside} set aside` : ''}`));
  if (sizeRow) box.append(sizeRow);

  // what is in focus in the diagram, which the drawings follow
  if (focusPart != null && !partByPos(L, focusPart)) focusPart = null;
  if (focusStroke != null && !L.model?.[focusStroke]) focusStroke = null;
  const focus = focusSet(L);

  // ── its drawings, oldest first, under the tiles (David): the stroke in focus across time ──
  box.append(el('h3', { text: focus ? `Drawings: ${focusName(L)} across time` : 'Drawings, oldest first' }));
  if (level === 'all') {
    const groups = el('div', { class: 'groups' });
    for (const b of [...L.batches].reverse()) {
      const mine = shown.filter((w) => w.batch === b.id && !aside(w));
      if (!mine.length) continue;
      const fitted = fitOf(mine).grade || fitOf(mine).first != null;
      const head = button(`${opened.has(b.id) ? '▾' : '▸'} ${batchLabel(b)}${mine.length !== b.writings ? `, ${mine.length} shown` : ''} · ${fitted ? fitLabel(mine) : ''}`, false,
        () => { opened.has(b.id) ? opened.delete(b.id) : opened.add(b.id); drawLife(L); });
      head.classList.add('group-head');
      if (!fitted) head.append(emptyEl(emptyWords(mine)));
      groups.append(head);
      if (opened.has(b.id) || mine.some((w) => w.id === pick)) { const strip = el('div', { class: 'strip' }); for (const w of mine) strip.append(cell(L, w, focus)); groups.append(strip); }
    }
    box.append(groups);
  } else {
    const strip = el('div', { class: 'strip' });
    for (const w of inSet.filter((x) => !aside(x))) strip.append(cell(L, w, focus, { batchLink: level === 'milestones' }));
    if (!strip.children.length) strip.append(el('p', { class: 'muted', text: 'No writings here yet.' }));
    box.append(strip);
  }
  box.append(el('p', { class: 'legend', text: 'Tap a drawing to show it alone in the diagram and judge its strokes; tap it again for the set. Red: strokes the judge rejected or marked wrong.' }));

  // The writing shown alone can be set aside from here, whatever the sink made of it.
  const alone = pick ? inSet.find((w) => w.id === pick && !aside(w)) : null;
  if (alone) {
    const b = button('set this writing aside', false, () => setAsideOf(alone, '1'));
    b.classList.add('to-batch');
    box.append(el('p', { class: 'aside-one' }, b, el('span', { class: 'legend', text: ' Not this kanji, or not a real attempt: out of the stacks and findings.' })));
  }
  // Set aside: out of the stacks and findings, one tap to look or put back.
  const asideHere = inSet.filter((w) => w.setAside || w.putBack);
  if (asideHere.length) {
    const d = el('details', { class: 'aside-list' }, el('summary', { text: `Set aside (${asideHere.filter(aside).length}): another kanji, or not finished` }));
    const strip = el('div', { class: 'strip' });
    for (const w of asideHere) {
      // a writing you set aside goes back to the sink's call; one the sink set aside is put back; one put back, aside again
      const b = button(w.setAside === 'marked' ? 'put back' : aside(w) ? 'put back' : 'set aside again', false,
        () => setAsideOf(w, w.setAside === 'marked' ? '' : aside(w) ? '0' : ''));
      b.classList.add('to-batch');
      strip.append(el('div', { class: 'cell-wrap' }, cell(L, w, null), el('div', { class: 'cap', text: asideWords(w) }), b));
    }
    d.append(strip, el('p', { class: 'legend', text: 'The sink sets a writing aside when it is another kanji (Sumi said so, or a miss from memory reads as one of the other kanji written here), when its shape, with size and place taken out, is far beyond this kanji\'s usual (three times it), or when it has more strokes than the kanji. What you set aside or put back is saved.' }));
    box.append(d);
  }

  if (tuneOn) box.append(tunePanel(L, stacked(shown)));
  // ── the diagram, and beside it the judging and what to work on, for what is in focus ──
  if (picked) need([picked.id]);
  else if (focusStroke != null) need(stack.map((w) => w.id));
  const fs = L.model && stack.filter((w) => w.strokeForms).length >= CONSISTENT.least ? findingsOf(L, stack) : null;
  const row = el('div', { class: 'row2' });
  row.append(diagram(L, stack, pages, picked, fs));
  const side = el('div', { class: 'side' });
  if (picked) side.append(judgeWriting(L, picked, focus));
  else if (focusStroke != null) side.append(judgeStroke(L, stack, focusStroke));
  side.append(findingsPanel(L, stack, fs, focus));
  row.append(side);
  box.append(row);

  // ── the parts, each against its parent, averaged over the stacked writings ──
  const measured = stack.filter((w) => w.parts && Object.keys(w.parts).length);
  if (L.parts.length && measured.length) box.append(partsTable(L, measured));

  // ── size and shape against the model, per writing, over its whole life ──
  const formed = ws.filter((w) => w.form && !aside(w));
  if (formed.length >= 2) {
    const charts = el('div', { class: 'row2' });
    charts.append(chart('Size against the model', formed, (w) => sizeOf(w.form) * 100, (v) => `${Math.round(v)}%`, 100),
      chart('Shape left over, mm', formed, (w) => mm(w, w.form.resid), (v) => v.toFixed(1), null));
    // FIT OVER TIME (Dave, 2026-10-25): each batch's middle against the model, lined up: how far, on average, its
    // strokes are from the model's, in mm. Drills filled, reviews hollow.
    const fits = fitByBatch(L, ws);
    if (fits.length >= 2) charts.append(chart('Each batch\'s middle from the model, mm', fits, (b) => b.mm, (v) => v.toFixed(1), null, (b) => b.check));
    box.append(el('h3', { text: 'Against the model, every writing' }), charts,
      el('p', { class: 'legend', text: 'Each dot is a writing, oldest first; filled dots were written from memory, hollow ones over the ghost. "Shape left over" is how far the strokes are from the model once size and place are taken out. The judges fit size and place away before they judge, so this is the only place they show. Writings set aside are left out. "Each batch\'s middle" is how far, on average, the middle of a set of writings (the Middle switch) sits from the model, lined up: a batch of practice with three writings from memory or more (filled), or three reviews in a row (hollow). Only writings from memory count: the others are written with the kanji shown.' }));
  }
  if (L.model || L.parts.length) {
    const a = el('a', { href: 'https://kanjivg.tagaini.net', text: 'KanjiVG' });
    box.append(el('p', { class: 'attrib' }, 'The model\'s strokes and parts are from ', a, ', copyright © 2009–2013 Ulrich Apel, CC BY-SA 3.0.'));
  }
  window.scrollTo(0, scrollY);
  // a knob being typed in keeps its focus across the redraw
  if (knobFocus) { const k = box.querySelector(`input[data-knob="${knobFocus}"]`); if (k && document.activeElement !== k) k.focus({ preventScroll: true }); }
}

// ── the model's alignments ──
const KIND_WORDS = { start: 'start', end: 'end', top: 'top', bottom: 'foot', left: 'left edge', right: 'right edge', level: 'line', line: 'line', middle: 'its middle' };
const memberName = (m) => `${m.part ?? 'the kanji'}'s stroke ${m.n}${m.kind === 'level' || m.kind === 'line' ? '' : ` (${KIND_WORDS[m.kind]})`}`;
const alignName = (a) => `${a.axis === 'y' ? 'level' : 'upright'}: ${a.members.map(memberName).join(', ')}`;
function drawGuides(s, size, aligns) {
  aligns.forEach((a, i) => {
    const c = toCell([a.at, a.at])[a.axis === 'y' ? 1 : 0] * size;
    const d = a.axis === 'y' ? `M0 ${c}H${size}` : `M${c} 0V${size}`;
    s.append(svg('path', { d, stroke: css('--accent'), 'stroke-width': guideSel === i ? 2.4 : 1.2, 'stroke-opacity': guideSel === null || guideSel === i ? 0.9 : 0.35,
      'stroke-dasharray': '6 4', fill: 'none' }));
    const t = svg('text', a.axis === 'y' ? { x: size - 12, y: c - 3, class: 'guide-num' } : { x: c + 3, y: 11, class: 'guide-num' });
    t.textContent = String(i + 1);
    s.append(t);
  });
}

function findingsPanel(L, ws, all, focus) {
  const wrap = el('div', { class: 'findings' }, el('h3', { text: focus ? `What to work on: ${focusName(L)}` : 'What to work on' }));
  if (!L.model) { wrap.append(el('p', { class: 'muted', text: 'The terrain has no strokes for this kanji.' })); return wrap; }
  const with3 = ws.filter((w) => w.strokeForms).length;
  if (with3 < CONSISTENT.least) {
    wrap.append(el('p', { class: 'muted', text: `Needs at least ${CONSISTENT.least} writings with ink in what is chosen above (there ${with3 === 1 ? 'is' : 'are'} ${with3}): one writing is not a habit.` }));
    return wrap;
  }
  // What follows the focus (David, 2026-10-19): for a part, what holds for it, the parts inside it and its strokes;
  // for a stroke, what holds for it and for the parts it is in.
  const inFocus = (f) => {
    if (!focus) return true;
    const strokes = f.kind === 'part' ? strokesOfPart(partByPos(L, f.part)) : f.kind === 'align' ? L.alignments[f.guide].members.map((m) => m.n) : [f.n];
    if (focusStroke != null) return strokes.includes(focusStroke) || (f.covers || []).some((c) => c.n === focusStroke);
    return f.kind === 'align' ? strokes.some((n) => focus.has(n)) : strokes.every((n) => focus.has(n));
  };
  const fs = (all || []).filter(inFocus);
  if (!fs.length) { wrap.append(el('p', { class: 'muted', text: focus ? `Nothing about ${focusName(L)} holds across these ${with3} writings.` : `Nothing holds across these ${with3} writings: no stroke, part or alignment is off the model the same way in two thirds of them.` })); return wrap; }
  // The first three are about three different things: one stroke, part or alignment each. What else holds for the
  // same stroke or part goes under it, so a stroke whose body turns early and whose hook is long is one item with both.
  const keyOf = (f) => (f.kind === 'part' ? `p${f.part}` : f.kind === 'align' ? `a${f.guide}` : `s${f.n}`);
  const firsts = [];
  for (const f of fs) {
    const lead = firsts.find((g) => keyOf(g) === keyOf(f));
    if (lead) { (lead.also ||= []).push(f); continue; }
    if (firsts.length < 3) firsts.push({ ...f });
  }
  const list = el('ol', { class: 'finding-list' });
  for (const f of allFindings ? fs : firsts) {
    const b = el('button', { type: 'button', class: 'finding', text: f.text });
    b.addEventListener('click', () => {
      if (f.kind === 'stroke') toStroke(L, f.n);
      if (f.kind === 'part') {
        focusStroke = null; focusPart = f.part;
        // open the parts above it, so its row shows: each one's parent is the nearest part before it one level up
        const ordered = [...L.parts].sort((a, b) => a.position - b.position);
        let p = ordered.find((q) => q.position === f.part);
        for (let k = ordered.indexOf(p) - 1; k >= 0 && p.depth > 1; k--) if (ordered[k].depth === p.depth - 1) { p = ordered[k]; open.add(p.position); }
      }
      if (f.kind === 'align') { guides = true; guideSel = f.guide; toStroke(L, f.n); }
      drawLife(currentLife);
    });
    const li = el('li', {}, b);
    if (!allFindings && f.also?.length) {
      const d = el('details', { class: 'covers' }, el('summary', { text: `and ${f.also.length} more about it` }));
      for (const c of f.also) d.append(el('div', { class: 'covered', text: c.text }));
      li.append(d);
    }
    if (f.covers?.length) {
      const d = el('details', { class: 'covers' }, el('summary', { text: `it accounts for ${f.covers.length} stroke finding${f.covers.length === 1 ? '' : 's'}` }));
      for (const c of f.covers) d.append(el('div', { class: 'covered', text: c.text }));
      li.append(d);
    }
    list.append(li);
  }
  wrap.append(list);
  if (fs.length > 3) wrap.append(button(allFindings ? 'Fewer' : `All ${fs.length}`, false, () => { allFindings = !allFindings; drawLife(currentLife); }));
  wrap.append(el('p', { class: 'legend', text: `Over the ${with3} writings with ink in the set, with the kanji's own size and place taken out: only what is off the model the same way in two thirds of them. "A little" is past the threshold, "clearly" past twice it. [warn]: the judge rejects it. [hint]: the judge lets it pass, but it is consistently off the model (the judge may be loose there, or it may not matter). A dot is judged by where it sits, a hooked stroke on its body and its hook apart. Tap one to see it.` }));
  return wrap;
}

async function mark(d, attempt, label, note) {
  const body = new URLSearchParams({ trial: d.id, attempt: String(attempt), label: label ?? '', ...(note != null ? { note } : {}) });
  const r = await fetch('/admin/writing/label', { method: 'POST', body, credentials: 'same-origin' });
  const out = await r.json().catch(() => ({}));
  if (!r.ok) { alert(`Not saved: ${out.error || r.status}`); return; }
  if (out.label) d.labels[attempt] = out.label; else delete d.labels[attempt];
  const w = currentLife.writings.find((x) => x.id === d.id);
  if (w) w.labelled = Object.keys(d.labels).length;
  drawLife(currentLife);
  washLabelled(d.id, attempt, out.label?.label ?? null);
}

// ── washed lesson strokes, one after another (D30) ───────────────────────────
// David, 2026-11-15 (D30): trace strictness in lessons is re-checked on live writing. He labels washed lesson strokes,
// "judge right" where the stroke deserved washing and "judge wrong" where it was a fair stroke; the tolerances move only
// where he calls them right. The queue (the sink's washedLessons) is in a pinned random order, so labelling from the
// top is a random sample. Each one opens its writing with the attempt picked out; Next › moves on, and with auto on a
// label moves on by itself (David: an auto advance or a "Next >" through the items wanting feedback).
let washQ = null;   // { items, i, auto, attempts, washed }
async function openWashQueue() {
  if (washQ) { closeWashQueue(); return; }
  let q;
  try { q = await getJSON('/admin/writing/data/washed'); } catch (e) { alert(`Could not load the washed strokes: ${e.message}`); return; }
  if (!q.items.length) { alert('No washed lesson stroke with its ink yet.'); return; }
  const first = q.items.findIndex((x) => !x.label);
  washQ = { ...q, i: first < 0 ? 0 : first, auto: (() => { try { return localStorage.getItem('wash-auto') !== 'off'; } catch { return true; } })() };
  drawList();
  await showWash();
}
function closeWashQueue() { washQ = null; document.querySelector('.wash-bar')?.remove(); drawList(); if (currentLife) drawLife(currentLife); }
async function showWash() {
  const x = washQ.items[washQ.i];
  await goTo(x.char, x.trial, x.stroke);
  attemptSel = `${x.trial}:${x.attempt}`;
  drawLife(currentLife);
  drawWashBar();
  // the attempt's row comes once the writing's details are fetched: bring it into view, with its judging panel
  for (let k = 0; k < 40 && washQ?.items[washQ.i] === x; k++) {
    const row = document.querySelector('#life li.sel');
    if (row) { row.scrollIntoView({ block: 'center', behavior: 'smooth' }); break; }
    await new Promise((r) => setTimeout(r, 100));
  }
}
function stepWash(by) {
  if (!washQ) return;
  washQ.i = Math.max(0, Math.min(washQ.items.length - 1, washQ.i + by));
  showWash();
}
function washLabelled(trial, attempt, label) {
  if (!washQ) return;
  const x = washQ.items.find((y) => y.trial === trial && y.attempt === Number(attempt));
  if (!x) return;
  x.label = label;
  drawWashBar();
  if (label && washQ.auto && x === washQ.items[washQ.i] && washQ.i < washQ.items.length - 1) setTimeout(() => { if (washQ?.items[washQ.i] === x) stepWash(1); }, 450);
}
// In the queue, only the washed stroke picked out is to be labelled: the other attempts of its writing (above all the
// retry that passed just after it) show no buttons. David labelled the passing retries on his first pass (2026-11-17),
// because every row offered them.
const washOther = (d, a) => {
  const x = washQ?.items[washQ.i];
  return Boolean(x && x.trial === d.id && x.attempt !== a.k);
};
const washNote = (a) => el('span', { class: 'muted wash-skip', text: a.ok ? 'not in the queue: this one passed' : 'not in the queue' });
function drawWashBar() {
  document.querySelector('.wash-bar')?.remove();
  if (!washQ) return;
  const x = washQ.items[washQ.i];
  const done = washQ.items.filter((y) => y.label).length;
  const right = washQ.items.filter((y) => y.label === 'right').length, wrong = washQ.items.filter((y) => y.label === 'wrong').length;
  const auto = el('label', { class: 'auto' }, el('input', { type: 'checkbox', ...(washQ.auto ? { checked: '' } : {}) }), ' auto-advance');
  auto.querySelector('input').addEventListener('change', (e) => { washQ.auto = e.target.checked; try { localStorage.setItem('wash-auto', washQ.auto ? 'on' : 'off'); } catch {} });
  const bar = el('div', { class: 'wash-bar', role: 'region', 'aria-label': 'Washed lesson strokes' },
    el('b', { text: `Washed lesson stroke ${washQ.i + 1} of ${washQ.items.length}` }),
    el('span', { text: `${x.char} stroke ${x.stroke} · ${day(x.ts)} · washed for ${x.reasons.join(', ') || 'a reason not logged'}${x.label ? ` · you said ${x.label === 'right' ? 'it deserved washing' : 'it was a fair stroke'}` : ''}` }),
    el('span', { class: 'muted', text: `${done} labelled: deserved washing ${right}, fair stroke ${wrong}` }),
    button('‹ Prev', false, () => stepWash(-1)), button('Next ›', false, () => stepWash(1)), auto,
    button('Close', false, () => closeWashQueue()));
  bar.append(el('span', { class: 'wash-ask', text: 'In the highlighted red row: "deserved washing" if the judge was right to wash it, "fair stroke" if it should have passed.' }));
  bar.title = 'Mark the picked-out washed attempt "deserved washing" or "fair stroke (should pass)" in the judging panel.';
  document.body.append(bar);
}

// Which tolerance each measure was held to, by judge (assess.js TOLERANCE; the trial's `tuning` is what was in force,
// with the cell's millimetre floors). A length is a ratio, held between `short` and `long`.
const TOL_FOR = { trace: { offset: 'offset', reach: 'reach', angle: 'angle' }, context: { shape: 'shape', place: 'place', angle: 'angle' },
  recall: { shape: 'shape', place: 'place', angle: 'angle' } };
const MEASURE_WORDS = { offset: 'off the line', reach: 'reach', shape: 'shape', place: 'place', angle: 'turn', len: 'length' };
/** A small bar to twice the tolerance, the tolerance marked at its middle (as Sumi's judge panel draws it): green
 *  inside, orange over. `lowIsBad` for a length too short, where the bar runs on the inverse. `form`: the form layer's
 *  limit, marked in amber, the fill amber past it (weak, not wrong). With no tolerance, the bar runs to twice the form's. */
function measureBar(v, t, lowIsBad = false, form = null) {
  const b = el('span', { class: 'mbar' });
  const fill = el('span', { class: 'mfill' });
  const scale = Number.isFinite(t) ? t : form;
  const at = (x) => (lowIsBad ? Math.min(1, (1 / Math.max(x, 1e-6)) / (2 / scale)) : Math.min(1, x / (2 * scale)));
  fill.style.width = `${Math.round(at(v) * 100)}%`;
  const past = (lim) => Number.isFinite(lim) && (lowIsBad ? v < lim : v > lim);
  if (past(t)) b.classList.add('over');
  else if (past(form)) b.classList.add('weak');
  b.append(fill);
  if (Number.isFinite(t)) b.append(el('span', { class: 'mtick' }));
  if (Number.isFinite(form)) { const k = el('span', { class: 'mtick form' }); k.style.left = `${Math.round(at(form) * 100)}%`; b.append(k); }
  return b;
}
/** An attempt's measures, each a row: what, its value, a bar against the tolerance it was held to (and the form
 *  layer's limit, for a writing from memory), the tolerance. Then, for a writing from memory, what only the form
 *  layer reads of this stroke: its hook, its part's width and height in its place, the lines it shares. */
function measureCells(d, a, w = null) {
  const tol = d.tuning || {}, map = TOL_FOR[d.judge] || {};
  const F = isPractice(d) && formShipped ? formLimits() : null;
  const n = a.i + 1;
  const dot = isDotOrSweep(currentLife?.types?.[n]);
  // a context writing's first stroke is held to the first-stroke place, and its length loosened by 1.4
  const first = d.judge === 'context' && !d.attempts.slice(0, d.attempts.indexOf(a)).some((x) => x.ok);
  const out = [];
  const row = (k, text, bar, t) => out.push(el('span', { class: 'mrow' }, el('span', { class: 'mk', text: MEASURE_WORDS[k] ?? k }), el('span', { class: 'mv', text }), bar ?? el('span'), el('span', { class: 'mt', text: t ?? '' })));
  const formOfKey = { shape: 'shape', place: 'place', angle: dot ? 'turnDot' : 'turn' };
  for (const [k, v] of Object.entries(a.measures)) {
    if (k === 'score' || (k === 'angle' && !v)) continue;
    if (k === 'len') {
      const long = first ? tol.long * 1.4 : tol.long, short = first ? tol.short / 1.4 : tol.short;
      if (v >= 1 && Number.isFinite(long)) row(k, `×${v.toFixed(2)}`, measureBar(v - 1, long - 1, false, F ? F.long - 1 : null), `×${+long.toFixed(2)}`);
      else if (Number.isFinite(short)) row(k, `×${v.toFixed(2)}`, measureBar(v, short, true, F?.short ?? null), `×${+short.toFixed(2)}`);
      else row(k, `×${v.toFixed(2)}`);
      continue;
    }
    const t = k === 'place' && first ? tol.firstPlace : tol[map[k]];
    const fmtv = (x) => (k === 'angle' ? `${x.toFixed(0)}°` : x.toFixed(3));
    row(k, fmtv(v), Number.isFinite(t) ? measureBar(v, t, false, F && formOfKey[k] ? F[formOfKey[k]] : null) : null, Number.isFinite(t) ? fmtv(t) : '');
  }
  if (F && w && currentLife) {
    const hook = w.strokeForms?.[n]?.hook;
    if (hook) row('hook', `×${hook.ratio.toFixed(1)}`, hook.ratio >= 1 ? measureBar(hook.ratio - 1, null, false, F.hookLong - 1) : measureBar(hook.ratio, null, true, F.hookShort), 'form');
    const part = (currentLife.parts || []).filter((p) => p.element && strokesOfPart(p).length >= 2 && strokesOfPart(p).includes(n)).sort((x, y) => y.depth - x.depth)[0];
    const pf = part ? w.parts?.[part.position] : null;
    if (pf && Number.isFinite(pf.w)) row(`${part.element} width`, `×${pf.w.toFixed(2)}`, measureBar(Math.abs(pf.w - 1), null, false, F.wide), 'form');
    if (pf && Number.isFinite(pf.h)) row(`${part.element} height`, `×${pf.h.toFixed(2)}`, measureBar(Math.abs(pf.h - 1), null, false, F.tall), 'form');
    (currentLife.alignments || []).forEach((al, i) => {
      const j = al.members.findIndex((m) => m.n === n);
      const r = w.aligns?.[i]?.[j];
      if (j < 0 || !Number.isFinite(r)) return;
      // named by the strokes it lines up with, not a number
      const with_ = al.members.filter((_, k) => k !== j).map((m) => `${m.part ?? ''}${m.n}`).join(', ');
      row(`${al.axis === 'y' ? 'level' : 'upright'} w/ ${with_}`, `${Math.abs(r).toFixed(1)} mm`, measureBar(Math.abs(r), null, false, F.align), 'form');
    });
  }
  return out;
}

// What each label says about the stroke itself, in place of "judge right" / "judge wrong", which David read the wrong way
// round (2026-11-17: he agreed with every wash in the queue and pressed "judge wrong" on each). The labels stored are
// unchanged: right = the judge's verdict stands, wrong = it should have gone the other way.
const LABEL_WORDS = {
  washed: { right: 'deserved washing', wrong: 'fair stroke (should pass)' },
  passed: { right: 'rightly passed', wrong: 'should have washed' },
  whole: { right: 'judge right', wrong: 'judge wrong' },
};
function verdictButtons(d, attempt, ok = null) {
  const cur = d.labels[attempt]?.label ?? null;
  const wrap = el('span', { class: 'verdict' });
  const words = LABEL_WORDS[ok === null ? 'whole' : ok ? 'passed' : 'washed'];
  for (const label of ['right', 'wrong']) {
    const text = words[label];
    const b = el('button', { type: 'button', class: 'mark ' + label + (cur === label ? ' on' : ''), text, title: `stored as "judge ${label}"` });
    b.addEventListener('click', (e) => { e.stopPropagation(); mark(d, attempt, cur === label ? '' : label, d.labels[attempt]?.note ?? null); });
    wrap.append(b);
  }
  if (cur) {
    const note = el('input', { type: 'text', class: 'note', placeholder: 'note (optional)', value: d.labels[attempt]?.note ?? '' });
    note.addEventListener('click', (e) => e.stopPropagation());
    note.addEventListener('change', () => mark(d, attempt, cur, note.value));
    wrap.append(note);
  }
  return wrap;
}

/** Reference stroke number → { colour, name, word }: by part (top level), or by sub-part (the second level where there
 *  is one, else the part). Empty for 'time'. */
function partColours(L, by) {
  const out = new Map();
  if (by === 'time') return out;
  const WORDS = ['blue', 'orange', 'green', 'purple', 'amber', 'teal', 'pink', 'violet'];
  const paint = (rows) => rows.forEach((p, k) => {
    for (const [a, b] of p.strokes) for (let n = a; n <= b; n++) out.set(n, { colour: PART_COLOURS[k % PART_COLOURS.length], name: p.element, word: WORDS[k % WORDS.length] });
  });
  const top = L.parts.filter((p) => p.depth === 1 && p.element);
  if (by === 'part') { paint(top); return out; }
  // by sub-part: each top part's own parts, each its own colour; the strokes of a top part in none of its parts (言's
  // first four, outside its 口) keep a colour of their own, named for the part
  const ordered = [...L.parts].sort((a, b) => a.position - b.position);
  let k = 0;
  for (const p of top) {
    const kids = [];
    for (const q of ordered.slice(ordered.indexOf(p) + 1)) { if (q.depth <= 1) break; if (q.depth === 2 && q.element) kids.push(q); }
    const rows = kids.length ? [{ ...p, element: `${p.element} (the rest)` }, ...kids] : [p];
    for (const r of rows) {
      for (const [a, b] of r.strokes) for (let n = a; n <= b; n++) out.set(n, { colour: PART_COLOURS[k % PART_COLOURS.length], name: r.element, word: WORDS[k % WORDS.length] });
      k++;
    }
  }
  return out;
}

// ── the form layer (japanese-apps docs/SUMI-JUDGE-AUDIT.md §7) ───────────────
// A second, tighter reading of a writing from memory: a stroke or a part past these limits is weak in form (amber),
// which is feedback, never a fail. The judge's own measures at David's working draft, and what the sink measures that
// the judge does not: hooks, parts in their place on each axis, alignments across parts.
let formOn = true;          // the form layer drawn (amber) in the diagram and the drawings
/** Whether a dot in the tuning table is of what the page is looking at (David: they light up): the writing shown
 *  alone, at the stroke in focus if there is one; or, with none shown alone, the stroke in focus in every writing. */
function isHere(wid, strokes) {
  if (pick) return wid === pick && (focusStroke == null || strokes.includes(focusStroke));
  return tuneScope !== 'stroke' && focusStroke != null && strokes.includes(focusStroke);
}
/** Light the dots of one attempt while its row is hovered. */
function lightDots(wid, n, on) {
  for (const d of document.querySelectorAll(`.slider circle[data-w="${CSS.escape(wid)}"]`)) if (d.dataset.n.split(' ').includes(String(n))) d.classList.toggle('blink', on);
}
const FORM_KNOBS = [
  { key: 'shape', name: 'Shape', what: 'A stroke\'s form against the model\'s, once centred and sized (cells).', range: [0, 0.08] },
  { key: 'turn', name: 'Turn of a line', what: 'How far a straight stroke turns from the model\'s direction (degrees).', range: [0, 45] },
  { key: 'turnDot', name: 'Turn of a dot or sweep', what: 'Off (D28): no note is made of a dot\'s or sweep\'s direction, whatever this says.', range: [0, 45] },
  { key: 'long', name: 'Too long', what: 'Times the model\'s length.', range: [1, 2.5] },
  { key: 'short', name: 'Too short', what: 'The share of the model\'s length a stroke should reach (stricter to the left).', range: [1, 0.3], low: true },
  { key: 'place', name: 'Place', what: 'How far a stroke\'s middle sits from the model\'s, once the writing is fitted (cells).', range: [0, 0.15] },
  { key: 'hookLong', name: 'Hook too long', what: 'Off (D28): no note is made of a long hook, whatever this says. "Hook missing" stays.', range: [1, 4] },
  { key: 'hookShort', name: 'Hook too short', what: 'The share of the model\'s hook it should reach (stricter to the left).', range: [1, 0], low: true },
  { key: 'wide', name: 'Part width', what: 'How far a part\'s width may be from the model\'s, in its place (a share either way: too wide, too narrow).', range: [0, 0.5] },
  { key: 'tall', name: 'Part height', what: 'The same for its height (too tall, too short).', range: [0, 0.5] },
  { key: 'partSlack', name: 'Thin parts', what: 'Eases a thin part\'s width or height: both taken with this added (cells), so a millimetre on a part a few across is not "half as wide again".', range: [0, 0.3], reading: true },
  { key: 'partShift', name: 'Part place', what: 'How far a part\'s middle may sit from where its parent puts it (mm).', range: [0, 8] },
  { key: 'align', name: 'Alignment', what: 'How far a stroke may sit off a line it shares with strokes of other parts in the model (mm).', range: [0, 8] },
  { key: 'ends', name: 'Stroke ends', what: 'How far a stroke may start before or after the model\'s start, or run past or stop short of its end, along its own line (mm). A sweep\'s end is given half as much again.', range: [0, 10] },
  { key: 'stack', name: 'Stack', what: 'How much more or less of the kanji\'s height a part laid above or below others may take than the model\'s part does (a share of the height).', range: [0, 0.15] },
  { key: 'stretch', name: 'Stretch', what: 'How much taller or squatter than the model the whole kanji may be written, as a share (lining up per axis otherwise takes it out).', range: [0, 0.5] },
  { key: 'touch', name: 'Touching', what: 'How near two strokes come, as a share of the kanji\'s size, before they count as touching. Noted where yours touch and the model\'s are clearly apart (more than twice this), or the reverse.', range: [0, 0.08], reading: true },
  { key: 'balance', name: 'Balance', what: 'How far the ink\'s centre of gravity may sit from the model\'s, each in its own box (a share of it). Off as shipped.', range: [0, 0.15] },
];
// Weak form is for practice (drills, worksheets), not lessons or reviews (David, 2026-10-19): it is reinforcement, kept
// apart from grading. Any judge.
const isPractice = (w) => w?.function === 'practise';
let formShipped = null;     // the form layer's limits as the sink ships them
const formLimits = () => {
  const out = { ...(formShipped || {}), ...(proposal.form || {}) };
  if (dragging?.judge === 'form') out[dragging.key] = dragging.v;
  return out;
};
const formCache = new Map();

/**
 * A writing's form notes under the limits: each { key, n (the stroke) | part | guide, v (its measure), text }, and
 * `byStroke` (stroke → its notes). `meta`: the kanji's stroke types, parts and alignments. Only a writing from memory.
 */
function formOf(meta, w, F = formLimits()) {
  const stamp = `${w.id}|${FORM_KNOBS.map((K) => F[K.key]).join(',')}`;
  if (formCache.has(stamp)) return formCache.get(stamp);
  // the reading is Sumi's own (form.js); the words are the page's
  const notes = isPractice(w) ? formNotes(w, meta, F).map((x) => ({ ...x, text: formWords(x, meta.alignments) })) : [];
  const byStroke = new Map();
  for (const x of notes) for (const n of x.strokes ?? (x.n != null ? [x.n] : [])) (byStroke.get(n) ?? byStroke.set(n, []).get(n)).push(x);
  const out = { notes, byStroke };
  if (formCache.size > 3000) formCache.clear();
  formCache.set(stamp, out);
  return out;
}
const formMetaOf = (L) => ({ types: L.types, parts: L.parts, alignments: L.alignments });
/** Amber, where the form layer marks this stroke of this writing, while it is drawn. */
const formColour = (L, w, n) => (formOn && formShipped && n != null && formOf(formMetaOf(L), w).byStroke.has(n) ? css('--fair') : null);

/** The form section of the tuning view: a slider each, its dots the writings' measures, past the handle weak. */
/** What the form column of the tuning table needs: a slider per limit, its dots the measures of these writings
 *  (of one stroke, where one is chosen), and how many notes they make under the limits. */
function formParts(L, ws, metaOf, stroke = null) {
  const all = ws.filter(isPractice);
  // every measure the form layer could read, with the limits off, so a slider can show where each would be caught
  const measures = (key) => {
    const out = [];
    for (const w of all) {
      // this limit as strict as can be, every other comparison off; a knob that changes the reading keeps its value
      const loose = formOf(metaOf(w), w, { ...formLimits(), ...Object.fromEntries(FORM_KNOBS.filter((K) => !K.reading).map((K) => [K.key, K.key === key ? (K.low ? Infinity : -Infinity) : (K.low ? -Infinity : Infinity)])) });
      // a turn of 0 is a stroke whose turn the judge does not read (a curve, a short dot): no dot for it
      for (const x of loose.notes) if ((x.key === key || (key === 'ends' && (x.key === 'startOff' || x.key === 'endOff')) || (key === 'touch' && x.key.startsWith('touch'))) && (stroke == null || x.n === stroke || (x.strokes || []).includes(stroke)) && !(key.startsWith('turn') && !(x.v > 0))) out.push({ w, x });
    }
    return out;
  };
  const F = formLimits();
  let total = 0;
  for (const w of all) total += formOf(metaOf(w), w, F).notes.filter((x) => stroke == null || x.n === stroke || (x.strokes || []).includes(stroke)).length;
  return { total, writings: all.length, slider: (key) => formSlider(L, FORM_KNOBS.find((K) => K.key === key), measures(key)) };
}

function formSlider(L, K, items) {
  const key = K.key, base = formShipped[key];
  const value = () => proposal.form?.[key] ?? base;
  const [lo, hi] = K.range;
  const toV = (u) => lo + (hi - lo) * u * u;
  const toU = (v) => Math.sqrt(Math.min(1, Math.max(0, (v - lo) / (hi - lo))));
  const W = 200, H = 30, PAD = 8;
  const x = (v) => PAD + toU(v) * (W - 2 * PAD);
  const box = el('div', { class: 'slider' });
  const s = svg('svg', { viewBox: `0 0 ${W} ${H}`, class: 'dots', 'aria-hidden': 'true' });
  const when = [...new Set(items.map((i) => i.w))].sort((a, b) => (a.ts < b.ts ? -1 : 1));
  const order = new Map(when.map((w, i) => [w.id, when.length < 2 ? 0.5 : i / (when.length - 1)]));
  const dots = items.map(({ w, x: note }) => {
    const ns = note.strokes ?? (note.n != null ? [note.n] : []);
    const dot = svg('circle', { cx: x(note.v), cy: 5 + (order.get(w.id) ?? 0) * (H - 10), r: 2.6, 'data-w': w.id, 'data-n': ns.join(' ') });
    if (isHere(w.id, ns)) dot.classList.add('here');
    s.append(dot);
    return { dot, v: note.v };
  });
  // a limit of exactly 0 is off (form.js formNotes), except those read from below, which are off at 0 anyway
  const caught = (v, lim) => (K.low ? v < lim : lim !== 0 && v > lim);
  const count = el('span', { class: 'count weak' }), out = el('span', { class: 'val' });
  const step = key === 'turn' || key === 'turnDot' ? 1 : key === 'partShift' || key === 'align' || key === 'ends' ? 0.1 : 0.005;
  const snap = (v) => Math.round(v / step) * step;
  const show = (lim) => {
    let n = 0;
    for (const d of dots) { const c = caught(d.v, lim); if (c) n++; d.dot.classList.toggle('weak', c); d.dot.classList.add('dot'); }
    out.textContent = !K.low && !K.reading && lim === 0 ? 'off' : `${+lim.toFixed(3)}${key.startsWith('turn') ? '°' : ['long', 'short', 'hookLong', 'hookShort'].includes(key) ? '×' : ''}`;
    out.classList.toggle('changed', Math.abs(lim - base) > 1e-9);
    count.textContent = K.reading ? 'read again on release' : `${n} weak`;
  };
  const id = `form.${key}`;
  const input = el('input', { type: 'range', min: '0', max: '1', step: '0.002', value: String(toU(value())), 'data-knob': id, 'aria-label': `form: ${K.name}` });
  input.addEventListener('input', () => {
    const v = snap(toV(Number(input.value)));
    show(v);
    dragging = { judge: 'form', key, v };
    cancelAnimationFrame(sheetFrame);
    sheetFrame = requestAnimationFrame(() => redrawSheet());
  });
  input.addEventListener('change', () => {
    dragging = null;
    const v = snap(toV(Number(input.value)));
    proposal.form = { ...(proposal.form || {}), [key]: v };
    if (Math.abs(v - base) < 1e-9) { delete proposal.form[key]; if (!Object.keys(proposal.form).length) delete proposal.form; }
    knobFocus = id;
    clearTimeout(tuneTimer);
    tuneTimer = setTimeout(() => drawLife(L), 120);
  });
  s.append(svg('line', { x1: x(base), x2: x(base), y1: 1, y2: H - 1, class: 'shipped-mark' }));
  box.append(s, input, el('div', { class: 'slider-foot' }, out, count, el('span', { class: 'muted', text: ` shipped ${+base.toFixed(3)}` })));
  show(value());
  return box;
}

// ── tuning the judge (japanese-apps docs/SUMI-JUDGE-ON-THE-SINK.md §2.4) ─────
// Sumi's judge, pinned on the sink, run here in the browser. Each attempt is judged once under the knobs; what each
// knob does to it is then worked out without judging again (a measure is caught when it is over its tolerance, and
// the tolerance is the knob, floored in millimetres and eased on a grid), so a slider shows at once which attempts
// it would catch: each is a dot at the knob's value where its verdict would flip (David, 2026-10-19). Letting go
// judges again what is shown; every kanji only then.
let tuneOn = false;
let tuneScope = 'set';      // 'stroke' (the stroke in focus, over the writings chosen), 'set' (the writings chosen), 'kanji', or 'all'
let proposal = {};          // the knobs changed from the shipped tuning, as TUNING has them: { recall: { place: 0.1 }, floor: 1 }
let proposalSeeded = false; // whether the knobs have been started from the current tuning yet (once a page load)
let judgeMod = null;        // the pinned judge, once loaded
const benches = new Map();  // the bench payload by kanji ('*' for every kanji)
const refs = new Map();     // a kanji's reference, laid from its paths
let knobFocus = null;       // the slider in hand, kept focused across a redraw
let tuneTimer = 0;
let sheetFrame = 0;
let tuneRows = null;        // the attempts of what is shown, judged again under the knobs: { rows, key }
let flips = new Map();      // `${trial}:${stroke i}:${ok}` → 'fail' | 'pass': a verdict the knobs would turn
let dragging = null;        // a slider being dragged: { judge, key, v }, before it is let go and everything judged again

async function loadTuning(key) {
  try {
    judgeMod ??= await import('/admin/writing/app/judge.js');
    if (!benches.has(key)) benches.set(key, await getJSON(`/admin/writing/data/bench${key === '*' ? '' : `?char=${encodeURIComponent(key)}`}`));
  } catch (e) { benches.set(key, { error: e.message }); }
  if (currentLife) drawLife(currentLife);
}
const proposed = () => judgeMod.tuningFrom(proposal);
/** The tolerances a writing would be judged by under the knobs as they are now. */
const tolNow = (w) => judgeMod.tolerancesFor(w.judge, proposed(), w.cellPx, { grid: !!w.grid });

/** Every attempt of these writings judged again under the knobs: then, now, its measures, and David's label. */
function rejudgeAll(bench, ws) {
  const out = [];
  const pts = (ink) => ink.map(([x, y]) => ({ x, y }));
  for (const w of ws) {
    const start = out.length;
    if (!refs.has(w.char)) refs.set(w.char, judgeMod.referenceFromPaths(bench.refs[w.char]));
    const ref = refs.get(w.char);
    const t = tolNow(w);
    if (w.judge === 'recall') {
      const r = judgeMod.judgeAgain({ judge: 'recall', strokes: (w.inkAll || []).map(pts), complete: w.complete }, ref, t).recall;
      const byRef = new Map((r?.strokes || []).map((s) => [s.ref, s]));
      for (const a of w.attempts) {
        const s = byRef.get(a.i);
        if (s) out.push({ w, a, then: a.ok, now: s.status === 'ok', reasons: s.reasons ?? [], label: w.labels?.[a.k]?.label ?? null,
          m: s.status === 'missing' ? null : s, other: s.status === 'missing' || (s.reasons ?? []).some((x) => ['order', 'split', 'backwards'].includes(x)) });
      }
      if (w.labels?.[-1] && r) out.push({ w, a: { k: -1, i: null }, then: w.correct === true, now: r.strokes.every((s) => s.status === 'ok') && !r.extra?.length, reasons: [], label: w.labels[-1].label, whole: true });
      alignedNow(out.slice(start), w, bench, t);
    } else {
      const again = judgeMod.judgeAgain({ judge: w.judge, attempts: w.attempts.map((a) => ({ i: a.i, ink: pts(a.ink), stood: a.ok })) }, ref, t).attempts;
      let stood = 0;
      w.attempts.forEach((a, j) => {
        const r = again[j];
        out.push({ w, a, then: a.ok, now: r.pass, reasons: r.reasons ?? [], label: w.labels?.[a.k]?.label ?? null, m: r, first: w.judge === 'context' && stood === 0,
          other: !!r.backwards || r.wrote != null });
        if (a.ok) stood++;
      });
      alignedNow(out.slice(start), w, bench, t);
    }
  }
  return out;
}

/**
 * ALIGNMENT IN THE JUDGE (assess.js TOLERANCE `align`, mm; 0 off; David, 2026-10-24): each attempt's measure (`alignM`)
 * is how far its stroke sits off a line of the model's it is judged on (the writing's readings, writingform.js): stroke
 * by stroke, the line whose last stroke it is, as Sumi judges it when that stroke lands; from memory, the line it is the
 * stroke furthest off. Past the tolerance, a verdict that passed turns, as Sumi's would (form.js alignmentFault).
 */
function alignedNow(rows, w, bench, t) {
  const lines = bench.models?.[w.char]?.alignments || [];
  if (!lines.length || !Array.isArray(w.aligns)) return;
  const byStroke = new Map();
  lines.forEach((l, g) => {
    const r = w.aligns[g];
    if (!Array.isArray(r)) return;
    const pick = w.judge === 'recall'
      ? r.reduce((best, v, j) => (Number.isFinite(v) && (best < 0 || Math.abs(v) > Math.abs(r[best])) ? j : best), -1)
      : l.members.reduce((best, m, j) => (best < 0 || m.n > l.members[best].n ? j : best), -1);
    if (pick < 0 || !Number.isFinite(r[pick])) return;
    const n = l.members[pick].n;
    byStroke.set(n, Math.max(byStroke.get(n) ?? 0, Math.abs(r[pick])));
  });
  for (const row of rows) {
    if (row.whole || !row.m) continue;
    const v = byStroke.get(row.a.i + 1);
    if (v == null) continue;
    row.alignM = v;
    if (t.align > 0 && v > t.align && row.now) { row.now = false; row.reasons = [...row.reasons, 'align']; }
  }
}

// The knobs, as rows, each with the judges it applies to, what it adjusts, its slider's range, and whether a dot can
// say where an attempt would flip (a knob that changes what is measured, rather than the bar it is held to, cannot).
const KNOBS = [
  { key: 'offset', name: 'Off the line', what: 'How far a stroke over the ghost may stray from the ghost\'s line, on average (cells).', judges: ['trace'], range: [0, 0.1] },
  { key: 'reach', name: 'Reach', what: 'How much of the ghost\'s stroke your stroke may leave uncovered (cells).', judges: ['trace'], range: [0, 0.1] },
  { key: 'shape', name: 'Shape', what: 'How far a stroke\'s form may differ from the model\'s once centred and sized (cells).', judges: ['context', 'recall'], range: [0, 0.15], form: 'shape' },
  { key: 'place', name: 'Place', what: 'How far a stroke\'s middle may sit from where the model puts it, once the writing is fitted (cells).', judges: ['context', 'recall'], range: [0, 0.25], form: 'place' },
  { key: 'firstPlace', name: 'First place', what: 'The same for the first stroke from memory, which has nothing to fit to yet (cells).', judges: ['context'], range: [0, 0.4] },
  { key: 'angle', name: 'Turn', what: 'How far a straight stroke may turn from the model\'s direction (degrees; capped at 45 on a grid). The form layer reads a line\'s here, a dot\'s or sweep\'s on the next row.', judges: ['trace', 'context', 'recall'], range: [0, 60], form: 'turn' },
  { key: 'turnDot', name: 'Turn of a dot or sweep', what: 'Off (D28): a dot\'s or sweep\'s direction is style, so the form layer makes no note of it whatever this says, until it is shown to be fair. The judges read it as any turn.', judges: [], form: 'turnDot' },
  { key: 'long', name: 'Too long', what: 'How many times the model\'s length a stroke may run before it is too long.', judges: ['trace', 'context', 'recall'], range: [1, 3], form: 'long' },
  { key: 'short', name: 'Too short', what: 'The fraction of the model\'s length a stroke must reach (the slider runs from 1, so stricter is to the left).', judges: ['trace', 'context', 'recall'], range: [1, 0.2], form: 'short' },
  // what only the form layer reads: the sink measures it, Sumi's judge does not (yet)
  { key: 'hookLong', name: 'Hook too long', what: 'Off (D28): KanjiVG\'s hooks are small, so this mostly described the model; no note is made whatever this says, until it is shown to be fair. "Hook missing" stays, on the next row.', judges: [], form: 'hookLong' },
  { key: 'hookShort', name: 'Hook too short', what: 'The share of the model\'s hook it should reach (stricter to the left).', judges: [], form: 'hookShort' },
  { key: 'wide', name: 'Part width', what: 'How far a part\'s width may be from the model\'s in its place, a share either way (too wide, too narrow).', judges: [], form: 'wide' },
  { key: 'tall', name: 'Part height', what: 'The same for its height (too tall, too short).', judges: [], form: 'tall' },
  { key: 'partSlack', name: 'Thin parts', what: 'Eases a thin part\'s width or height: yours and the model\'s are both taken with this added (cells), as a stroke\'s length is, so a millimetre on a part a few across is not "half as wide again".', judges: [], form: 'partSlack' },
  { key: 'partShift', name: 'Part place', what: 'How far a part\'s middle may sit from where its parent puts it (mm).', judges: [], form: 'partShift' },
  { key: 'align', name: 'Alignment', what: 'How far a stroke may sit off a line it shares with strokes of other parts in the model (mm). A judge fails it past its own limit, 0 is off (as shipped); the form layer notes it past its own.', judges: ['trace', 'context', 'recall'], range: [0, 20], form: 'align' },
  { key: 'ends', name: 'Stroke ends', what: 'How far a stroke may start before or after the model\'s start, or run past or stop short of its end, along its own line (mm). A sweep\'s end is given half as much again.', judges: [], form: 'ends' },
  { key: 'stack', name: 'Stack', what: 'How much more or less of the kanji\'s height a part laid above or below others may take than the model\'s part does (a share of the height).', judges: [], form: 'stack' },
  { key: 'stretch', name: 'Stretch', what: 'How much taller or squatter than the model the whole kanji may be written, as a share (lining up per axis otherwise takes it out).', judges: [], form: 'stretch' },
  { key: 'touch', name: 'Touching', what: 'How near two strokes come, as a share of the kanji\'s size, before they count as touching.', judges: [], form: 'touch' },
  { key: 'balance', name: 'Balance', what: 'How far the ink\'s centre of gravity may sit from the model\'s, each in its own box. Off as shipped.', judges: [], form: 'balance' },
  { key: 'minLen', name: 'Min length', what: 'A dot is judged long only against at least this length (cells): eases short strokes written long.', judges: ['trace', 'context', 'recall'], range: [0, 1], measureKnob: true },
  { key: 'overshoot', name: 'Overshoot', what: 'How far past each end the ghost\'s line runs before "off the line" is measured (cells).', judges: ['trace'], range: [0, 0.15], measureKnob: true },
  { key: 'unmatched', name: 'Unmatched', what: 'How far a stroke may be from every model stroke before it is matched to none (cells).', judges: ['recall'], range: [0, 0.5], measureKnob: true },
];
const KNOB_STEP = (k) => (k === 'angle' ? 1 : k === 'align' ? 0.1 : k === 'long' || k === 'short' ? 0.01 : 0.001);
const JUDGE_NAMES = { trace: 'Over the ghost', context: 'Stroke by stroke', recall: 'From memory' };

/** Where an attempt's verdict flips on one knob of its judge: { k } (caught below it, or above it for `short`),
 *  { always } or { never }; null where the knob does not touch it. */
function flipOf(r, key) {
  const w = r.w, m = r.m;
  if (!m || r.whole) return null;
  const T = proposed();
  const f = w.grid ? Math.max(1, Math.min(1.8, Math.sqrt(judgeMod.REF_MM / Math.max(1, w.cellPx / judgeMod.PX_PER_MM)))) : 1;
  const floor = (k) => (judgeMod.FLOOR_MM[k] ? (T.floor * judgeMod.FLOOR_MM[k] * judgeMod.PX_PER_MM) / Math.max(1, w.cellPx) : 0);
  const first = !!r.first;
  if (key === 'place' && first) return null;
  if (key === 'firstPlace' && !first) return null;
  const linear = (v, k) => (!Number.isFinite(v) ? null : v / f <= floor(k) ? { never: true } : { k: v / f });
  switch (key) {
    case 'offset': case 'reach': case 'shape': return linear(m[key], key);
    case 'place': case 'firstPlace': return linear(m.place, key);
    case 'angle': return !Number.isFinite(m.angle) || m.angle <= 0 ? { never: true } : m.angle >= 45 && w.grid ? { always: true } : { k: m.angle / f };
    case 'align': return Number.isFinite(r.alignM) ? { k: r.alignM } : null;
    case 'long': { const L = first ? m.len / 1.4 : m.len; return !Number.isFinite(L) || L <= 1 ? { never: true } : { k: 1 + (L - 1) / f }; }
    case 'short': { const S = first ? m.len * 1.4 : m.len; return !Number.isFinite(S) || S >= 1 ? { never: true } : { k: S ** (1 / f) }; }
    default: return null;
  }
}
// alignment at 0 is off: nothing is caught
const caughtAt = (fl, key, v) => !!fl && !fl.never && !(key === 'align' && !(v > 0)) && (fl.always || (key === 'short' ? v > fl.k : v < fl.k));
// What a label says the verdict should have been: right keeps the verdict then, wrong turns it.
const shouldPass = (r) => (r.label === 'right' ? r.then : !r.then);

/** The knobs as they are while a slider is dragged: the proposal, with the slider in hand at its value. */
function liveTuning() {
  const t = JSON.parse(JSON.stringify(proposal));
  if (dragging) { if (dragging.judge) t[dragging.judge] = { ...(t[dragging.judge] || {}), [dragging.key]: dragging.v }; else t[dragging.key] = dragging.v; }
  return judgeMod.tuningFrom(t);
}
/** An attempt's verdict while a slider is dragged, worked out from its measures (judged again when it is let go): the
 *  verdict it has under the knobs, turned only where the slider in hand turns the measures' reading. */
function verdictNow(r) {
  if (!dragging || r.whole || !r.m || r.w.judge !== dragging.judge) return r.now;
  const read = (drag) => !r.other && !KNOBS.some((K) => {
    if (K.measureKnob || !K.judges.includes(r.w.judge)) return false;
    const v = drag && K.key === dragging.key ? dragging.v : (proposal[r.w.judge]?.[K.key] ?? judgeMod.TUNING[r.w.judge][K.key]);
    return caughtAt(flipOf(r, K.key), K.key, v);
  });
  return read(true) === read(false) ? r.now : read(true);
}

function redrawSheet() {
  const old = document.getElementById('kanji-sheet');
  if (old && tuneRows && benches.get('*')) { const sh = kanjiSheet(benches.get('*'), tuneRows.rows); sh.id = 'kanji-sheet'; old.replaceWith(sh); }
}

/**
 * Every kanji at once (David, 2026-10-19: dots lack context across kanji): each kanji drawn from its writings, lined
 * up, with what the judge would accept around every stroke, and the attempts the knobs turn coloured (orange: would
 * now fail; green: would now pass). Redrawn as a slider moves.
 */
function kanjiSheet(bench, rows) {
  const box = el('div', { class: 'sheet' });
  const T = liveTuning();
  const byChar = new Map();
  for (const r of rows) if (!r.whole) (byChar.get(r.w.char) ?? byChar.set(r.w.char, []).get(r.w.char)).push(r);
  for (const [c, rs] of byChar) {
    const size0 = 132, s = svg('svg', { viewBox: `0 0 ${size0} ${size0}`, role: 'img', 'aria-label': c });
    const P = (pts) => pts.map(([x, y]) => `${(x * size0).toFixed(1)},${(y * size0).toFixed(1)}`).join(' ');
    const ref = refs.get(c) ?? (refs.set(c, judgeMod.referenceFromPaths(bench.refs[c])), refs.get(c));
    // the judge's band round every stroke: the tolerance most of these writings would be held to
    const ws = [...new Set(rs.map((r) => r.w))];
    const judge = ['recall', 'context', 'trace'].sort((a, b) => ws.filter((w) => w.judge === b).length - ws.filter((w) => w.judge === a).length)[0];
    // the area the knob in hand governs: a band for the line or the shape, a circle round each stroke's middle for place
    const inHand = (dragging?.key ?? knobFocus?.split('.')[1]) || null;
    const area = inHand === 'place' || inHand === 'firstPlace' ? 'place' : judge === 'trace' ? 'offset' : 'shape';
    const tols = ws.filter((w) => w.judge === judge).map((w) => judgeMod.tolerancesFor(judge, T, w.cellPx, { grid: !!w.grid })[area]).filter(Number.isFinite).sort((a, b) => a - b);
    const tol = tols[Math.floor(tols.length / 2)];
    for (const st of ref) {
      if (area === 'place') {
        const c = [st.reduce((a, p) => a + p.x, 0) / st.length, st.reduce((a, p) => a + p.y, 0) / st.length];
        s.append(svg('circle', { cx: c[0] * size0, cy: c[1] * size0, r: Math.max(1.5, tol * size0), fill: css('--close'), 'fill-opacity': 0.13, stroke: css('--close'), 'stroke-opacity': 0.4 }));
      } else s.append(svg('polyline', { points: P(st.map((p) => [p.x, p.y])), fill: 'none', stroke: css('--close'), 'stroke-opacity': 0.22,
        'stroke-width': Math.max(1.5, 2 * tol * size0), 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
    }
    let fail = 0, pass = 0, weak = 0;
    const meta = bench.models?.[c] ?? {};
    const lined = (w, pts) => (w.fit ? pts.map(([x, y]) => [w.fit.ax * x + w.fit.bx, w.fit.ay * y + w.fit.by]) : pts);
    const late = [];
    for (const r of rs) {
      if (!r.a.ink) continue;
      const now = verdictNow(r);
      const flip = now !== r.then;
      if (flip) { if (now) pass++; else fail++; }
      const isWeak = !flip && now && formOn && formShipped && formOf(meta, r.w).byStroke.has(r.a.i + 1);
      if (isWeak) weak++;
      const attrs = { points: P(lined(r.w, r.a.ink)), fill: 'none', 'stroke-linecap': 'round', 'stroke-linejoin': 'round',
        stroke: flip ? (now ? css('--close') : css('--loose')) : isWeak ? css('--fair') : r.then ? css('--ink') : css('--miss'),
        'stroke-width': flip ? 2 : isWeak ? 1.4 : 0.9, 'stroke-opacity': flip ? 1 : isWeak ? 0.85 : r.then ? 0.3 : 0.35 };
      if (flip || isWeak) late.push(attrs); else s.append(svg('polyline', attrs));
    }
    for (const a of late) s.append(svg('polyline', a));
    const b = el('button', { type: 'button', class: 'sheet-kanji', title: `go to ${c}` }, s,
      el('span', { class: 'cap' }, el('b', { text: c }), ` ${ws.length} writing${ws.length === 1 ? '' : 's'}`,
        fail ? el('span', { class: 'to-fail', text: ` · ${fail} would fail` }) : null, pass ? el('span', { class: 'to-pass', text: ` · ${pass} would pass` }) : null,
        weak ? el('span', { class: 'to-weak', text: ` · ${weak} weak` }) : null));
    b.addEventListener('click', () => { tuneScope = 'kanji'; choose(c); });
    box.append(b);
  }
  return box;
}

function tunePanel(L, stack) {
  const wrap = el('section', { class: 'tune' });
  const key = tuneScope === 'all' ? '*' : L.char;
  const bench = benches.get(key);
  wrap.append(el('div', { class: 'one-head' }, el('h3', { text: 'Tune the judge' }),
    el('div', { class: 'modes' }, (() => {
      const b = button(focusStroke != null ? `stroke ${focusStroke}` : 'a stroke', tuneScope === 'stroke' && focusStroke != null, () => { tuneScope = 'stroke'; drawLife(L); });
      if (focusStroke == null) { b.disabled = true; b.title = 'pick a stroke in the diagram'; }
      return b;
    })(), button('these writings', tuneScope === 'set' || (tuneScope === 'stroke' && focusStroke == null), () => { tuneScope = 'set'; drawLife(L); }),
      button(`all of ${L.char}`, tuneScope === 'kanji', () => { tuneScope = 'kanji'; drawLife(L); }),
      button('every kanji', tuneScope === 'all', () => { tuneScope = 'all'; drawLife(L); }))));
  if (!bench || !judgeMod) { wrap.append(el('p', { class: 'muted', text: 'Loading the judge and the writings…' })); loadTuning(key); return wrap; }
  if (bench.error) { wrap.append(el('p', { class: 'muted', text: `Could not load: ${bench.error}` })); return wrap; }
  // THE KNOBS START WHERE SUMI IS (David, 2026-10-24: the page opened on the shipped knobs while 1.16.1 was current,
  // and tapping it moved them): the current tuning's, the first time the view opens, unless knobs were already moved.
  if (!proposalSeeded) {
    proposalSeeded = true;
    const cur = (bench.tunings || []).find((t) => t.current);
    if (cur && !Object.keys(proposal).length) proposal = JSON.parse(JSON.stringify(cur.knobs));
  }

  const ids = new Set(stack.map((w) => w.id));
  const oneStroke = tuneScope === 'stroke' && focusStroke != null;
  const ws = bench.writings.filter((w) => (tuneScope === 'set' || tuneScope === 'stroke' ? ids.has(w.id) : true));
  const stamp = `${key}|${tuneScope}|${[...ids].join()}|${JSON.stringify(proposal)}`;
  if (tuneRows?.stamp !== stamp) tuneRows = { stamp, rows: rejudgeAll(bench, ws) };
  flips = new Map();
  for (const r of tuneRows.rows) if (!r.whole && r.then !== r.now) flips.set(`${r.w.id}:${r.a.i}:${r.then}`, r.now ? 'pass' : 'fail');
  // the attempts the chosen scope is about: one stroke's, or every attempt of the writings
  const rows = oneStroke ? tuneRows.rows.filter((r) => !r.whole && r.a.i + 1 === focusStroke) : tuneRows.rows;

  // the summary: what moves, and how the judge stands with David's labels
  const moved = rows.filter((r) => r.then !== r.now);
  const labelled = rows.filter((r) => r.label);
  const agreeThen = labelled.filter((r) => r.label === 'right').length;
  const agreeNow = labelled.filter((r) => shouldPass(r) === r.now).length;
  const toFail = moved.filter((r) => r.then && !r.now).length, toPass = moved.length - toFail;
  wrap.append(el('p', { class: 'tune-sum' }, el('b', { text: moved.length ? `${moved.length} of ${rows.length} verdicts move` : `No verdict moves of ${rows.length}` }),
    moved.length ? `: ${toFail} that passed would fail (orange in the drawings), ${toPass} that failed would pass (green).` : '.',
    labelled.length ? ` Of your ${labelled.length} verdicts on the judge, it agreed with you on ${agreeThen} then, and would on ${agreeNow}.` : ' None is labelled yet: mark attempts in the judging panel ("deserved washing" or "fair stroke") and they show here as rings.',
    el('span', { class: 'note-text', text: ` Over ${oneStroke ? `stroke ${focusStroke} of ` : ''}${ws.length} writings with ink${tuneScope === 'set' || tuneScope === 'stroke' ? ' in this set' : tuneScope === 'kanji' ? ` of ${L.char}` : ''}, each with its own cell's floors${ws.some((w) => w.grid) ? ' and a grid\'s easing' : ''}. "Then" is the verdict each attempt had, under the tuning it ran with.` })));

  // the knobs: a row each, a column for each judge
  const shipped = bench.shipped;
  const judgesHere = ['trace', 'context', 'recall'];
  formShipped ??= bench.shipped.form;
  const form = formParts(L, ws, (w) => bench.models?.[w.char] ?? {}, oneStroke ? focusStroke : null);
  const table = el('table', { class: 'knob-table' }, el('thead', {}, el('tr', {}, el('th', { text: '' }),
    ...judgesHere.map((j) => el('th', { text: `${JUDGE_NAMES[j]} (${j}) · ${ws.filter((w) => w.judge === j).length}` })),
    el('th', { class: 'form-col', text: `Form, in practice: weak, never a fail · ${form.writings}` }))));
  const tb = el('tbody');
  for (const K of KNOBS) {
    const tr = el('tr', {}, el('td', { class: 'knob-name' }, el('b', { text: K.name }), el('span', { class: 'note-text knob-what', text: K.what })));
    for (const j of judgesHere) {
      if (!K.judges.includes(j)) { tr.append(el('td')); continue; }
      // dots for one stroke, these writings, or the kanji; not for every kanji, where a dot lacks what it is a dot of (David)
      const mine = tuneScope === 'all' ? [] : rows.filter((r) => r.w.judge === j && !r.whole);
      tr.append(el('td', {}, slider(L, j, K, shipped[j][K.key], mine)));
    }
    tr.append(el('td', { class: 'form-col' }, K.form ? form.slider(K.form) : null));
    tb.append(tr);
  }
  const floorRow = el('tr', {}, el('td', { class: 'knob-name' }, el('b', { text: 'Millimetre floors' }),
    el('span', { class: 'note-text knob-what', text: 'Times the floors under every tolerance: in a small cell, a hand is no more exact than a millimetre or two.' })),
    el('td', { colspan: String(judgesHere.length) }, slider(L, null, { key: 'floor', range: [0, 3], measureKnob: true }, shipped.floor, [])), el('td', { class: 'form-col' }));
  tb.append(floorRow);
  table.append(tb);
  wrap.append(table);
  wrap.append(el('p', { class: 'tune-sum' }, el('b', { class: 'to-weak', text: `${form.total} form note${form.total === 1 ? '' : 's'}` }),
    form.writings ? ` over ${form.writings} practice writings, ${(form.total / form.writings).toFixed(1)} a writing: amber in the diagram and the drawings, feedback on form, never a fail.` : ' (no writings from memory here).'));
  if (tuneScope === 'all') { const sh = kanjiSheet(bench, rows); sh.id = 'kanji-sheet'; wrap.append(el('h3', { text: 'Every kanji' }), sh); }
  wrap.append(el('p', { class: 'legend', text: 'Each dot is an attempt (of one stroke, these writings or the kanji; every kanji is drawn instead, below), at the value where its verdict would flip, the oldest at the top and the newest at the bottom: dots right of the handle are caught by that knob (red), left of it pass it (grey); hollow ones fail for another reason. Rings are your labels: green should pass, red should fail. A green ring on the red side is the judge wrong under these knobs. Knobs without dots change what is measured: let go and everything is judged again.' }));

  // keep it, or load one kept
  const name = el('input', { type: 'text', placeholder: 'name', class: 'note', 'aria-label': 'a name for this tuning' });
  const note = el('input', { type: 'text', placeholder: 'note (optional)', class: 'note', 'aria-label': 'a note on this tuning' });
  const keep = button('Keep this tuning', false, async () => {
    if (!name.value.trim()) { name.focus(); return; }
    const r = await fetch('/admin/writing/tuning', { method: 'POST', credentials: 'same-origin', body: new URLSearchParams({ name: name.value, note: note.value, knobs: JSON.stringify(proposal) }) });
    const out = await r.json().catch(() => ({}));
    if (!r.ok) { alert(`Not kept: ${out.error || r.status}`); return; }
    for (const b of benches.values()) b.tunings?.unshift(out.tuning);
    drawLife(L);
  });
  const reset = button('Back to as shipped', false, () => { proposal = {}; drawLife(L); });
  wrap.append(el('div', { class: 'modes keep' }, reset, name, note, keep));
  if (bench.tunings?.length) {
    // the kept tunings: load one into the knobs; make one current, which Sumi picks up at its next fetch
    const cur = bench.tunings.find((t) => t.current) ?? null;
    const setCurrent = async (t) => {
      const words = t ? `Make "${t.name}" the tuning Sumi judges practice with? It reaches the iPad at Sumi's next fetch; checks keep theirs until you apply it to them.` : 'Judge practice with the tuning Sumi ships with? Checks keep theirs.';
      if (!confirm(words)) return;
      const r = await fetch('/admin/writing/tuning/current', { method: 'POST', credentials: 'same-origin', body: new URLSearchParams({ id: t ? String(t.id) : '' }) });
      const out = await r.json().catch(() => ({}));
      if (!r.ok) { alert(`Not changed: ${out.error || r.status}`); return; }
      for (const b of benches.values()) for (const x of b.tunings || []) x.current = !!t && x.id === t.id;
      drawLife(L);
    };
    // D29 (David, 2026-11-15): checks keep the tuning they had until he applies a new one to them, because a change
    // of what a check's pass means is a break in the evidence the memory model reads. Practice follows "current".
    const chk = bench.tunings.find((t) => t.checks) ?? null;
    const setChecks = async (t) => {
      const words = t
        ? `Judge Sumi's checks under "${t.name}" from its next fetch? Checks before and after are then judged differently: a break in check evidence.`
        : 'Judge Sumi\'s checks with the tuning Sumi ships with? This is a break in check evidence.';
      if (!confirm(words)) return;
      const r = await fetch('/admin/writing/tuning/checks', { method: 'POST', credentials: 'same-origin', body: new URLSearchParams({ id: t ? String(t.id) : '' }) });
      const out = await r.json().catch(() => ({}));
      if (!r.ok) { alert(`Not changed: ${out.error || r.status}`); return; }
      for (const b of benches.values()) for (const x of b.tunings || []) x.checks = !!t && x.id === t.id;
      drawLife(L);
    };
    const list = el('div', { class: 'kept' },
      el('p', { class: 'muted' }, 'Sumi judges practice with ', el('b', { text: cur ? `"${cur.name}"` : 'its shipped tuning' }),
        ', and checks with ', el('b', { text: chk ? `"${chk.name}"` : 'its shipped tuning' }),
        (cur?.id ?? null) === (chk?.id ?? null) ? '.' : '. A new current tuning reaches checks only when you apply it to them.'));
    for (const t of bench.tunings.slice(0, 10)) {
      const load = button(t.name, JSON.stringify(t.knobs) === JSON.stringify(proposal), () => { proposal = JSON.parse(JSON.stringify(t.knobs)); drawLife(L); });
      load.title = `${day(t.at)} ${time(t.at)}${t.note ? `: ${t.note}` : ''} (load into the knobs)`;
      const make = button(t.current ? 'current' : 'make current', t.current, () => setCurrent(t.current ? null : t));
      make.classList.add('make-current');
      if (t.current) make.title = 'Sumi judges practice with this; tap to go back to the shipped tuning';
      const apply = button(t.checks ? 'checks' : 'apply to checks', t.checks, () => setChecks(t.checks ? null : t));
      apply.classList.add('make-current');
      apply.title = t.checks ? 'Sumi judges checks with this; tap to judge them with the shipped tuning' : 'Judge Sumi\'s checks with this from its next fetch';
      list.append(el('div', { class: 'kept-row' }, load, make, apply, el('span', { class: 'muted', text: `${day(t.at)}${t.note ? ` · ${t.note}` : ''}` })));
    }
    wrap.append(list);
  }
  if (moved.length) {
    const d = el('details', { class: 'moved' }, el('summary', { text: `Which verdicts move (${moved.length})` }));
    const list = el('ol', { class: 'moved-list' });
    for (const r of moved.slice(0, 80)) {
      const what = r.whole ? 'the whole writing' : `stroke ${r.a.i + 1}`;
      const lab = r.label ? ` · you said the judge was ${r.label} then` : '';
      const b = el('button', { type: 'button', class: 'finding', text: `${r.w.char} · ${day(r.w.ts)} ${time(r.w.ts)} · ${what} (${r.w.judge}): ${r.then ? 'passed' : 'failed'}, would ${r.now ? 'pass' : `fail${r.reasons.length ? ` (${r.reasons.join(', ')})` : ''}`}${lab}` });
      b.addEventListener('click', () => goTo(r.w.char, r.w.id, r.whole ? null : r.a.i + 1));
      list.append(el('li', { class: r.label ? (shouldPass(r) === r.now ? 'better' : 'worse') : null }, b));
    }
    d.append(list);
    wrap.append(d);
  }
  return wrap;
}

/** One knob of one judge: a slider, with each attempt a dot where its verdict flips. Dragging recolours the dots;
 *  letting go judges again (what is shown at once, every kanji after a moment). */
function slider(L, judge, K, base, rows) {
  const key = K.key;
  const value = () => (judge ? proposal[judge]?.[key] : proposal[key]) ?? base;
  const [lo, hi] = K.range;
  // A square-root scale from the slack end, so the many small measures near it spread out: the slider moves in u, 0–1.
  const toV = (u) => lo + (hi - lo) * u * u;
  const toU = (v) => Math.sqrt(Math.min(1, Math.max(0, (v - lo) / (hi - lo))));
  const W = 200, H = 30, PAD = 8;
  const x = (v) => PAD + toU(v) * (W - 2 * PAD);
  const box = el('div', { class: 'slider' });
  const s = svg('svg', { viewBox: `0 0 ${W} ${H}`, class: 'dots', 'aria-hidden': 'true' });
  const dots = [];
  const when = [...new Set(rows.map((r) => r.w))].sort((a, b) => (a.ts < b.ts ? -1 : 1));
  const order = new Map(when.map((w, i) => [w.id, when.length < 2 ? 0.5 : i / (when.length - 1)]));
  if (!K.measureKnob) rows.forEach((r, n) => {
    const fl = flipOf(r, key);
    if (!fl) return;
    const pos = fl.never ? null : fl.always ? (key === 'short' ? lo : hi) : fl.k;
    if (pos == null) return;          // never caught by this knob: no dot
    // down the slider: time, the oldest writing at the top and the newest at the bottom
    const cy = 5 + (order.get(r.w.id) ?? 0) * (H - 10);
    const dot = svg('circle', { cx: x(pos), cy, r: r.label ? 4 : 2.6, 'data-w': r.w.id, 'data-n': String(r.a.i + 1) });
    dots.push({ dot, fl, r });
    s.append(dot);
  });
  const paint = (v) => {
    let n = 0;
    for (const { dot, fl, r } of dots) {
      const caught = caughtAt(fl, key, v);
      if (caught) n++;
      const elsewhere = !r.now && !caught;
      dot.setAttribute('class', `dot${caught ? ' caught' : ''}${elsewhere || r.other ? ' hollow' : ''}${r.label ? (shouldPass(r) ? ' should-pass' : ' should-fail') : ''}${isHere(r.w.id, [r.a.i + 1]) ? ' here' : ''}`);
    }
    return n;
  };
  const shown = (v) => (key === 'align' ? (v > 0 ? `${+v.toFixed(1)} mm` : 'off') : `${+v.toFixed(key === 'angle' ? 0 : 3)}${key === 'angle' ? '°' : key === 'long' || key === 'short' ? '×' : ''}`);
  const out = el('span', { class: 'val' + (Math.abs(value() - base) > 1e-12 ? ' changed' : '') });
  const count = el('span', { class: 'count' });
  const show = (v) => {
    out.textContent = shown(v);
    const n = paint(v);
    count.textContent = dots.length ? `${n} caught` : K.measureKnob ? 'judged again on release' : '';
  };
  const id = `${judge ?? ''}.${key}`;
  const snap = (v) => Math.round(v / KNOB_STEP(key)) * KNOB_STEP(key);
  const input = el('input', { type: 'range', min: '0', max: '1', step: '0.002', value: String(toU(value())),
    'data-knob': id, 'aria-label': `${judge ? JUDGE_NAMES[judge] : 'every judge'}: ${K.name ?? key}` });
  input.addEventListener('input', () => {
    const v = snap(toV(Number(input.value)));
    show(v);
    if (tuneScope !== 'all' || !tuneRows) return;
    dragging = { judge, key, v };
    // every kanji redrawn as the slider moves, a frame at a time
    cancelAnimationFrame(sheetFrame);
    sheetFrame = requestAnimationFrame(() => redrawSheet());
  });
  input.addEventListener('change', () => {
    dragging = null;
    const v = snap(toV(Number(input.value)));
    if (judge) { proposal[judge] = { ...(proposal[judge] || {}), [key]: v }; if (Math.abs(v - base) < 1e-12) { delete proposal[judge][key]; if (!Object.keys(proposal[judge]).length) delete proposal[judge]; } }
    else { proposal[key] = v; if (Math.abs(v - base) < 1e-12) delete proposal[key]; }
    knobFocus = id;
    clearTimeout(tuneTimer);
    // what is shown is judged again at once; every kanji after a moment, so the page can say so first
    if (tuneScope === 'all') { count.textContent = 'judging every kanji again…'; tuneTimer = setTimeout(() => drawLife(L), 60); }
    else tuneTimer = setTimeout(() => drawLife(L), 150);
  });
  s.append(svg('line', { x1: x(base), x2: x(base), y1: 1, y2: H - 1, class: 'shipped-mark' }));
  box.append(s, input, el('div', { class: 'slider-foot' }, out, count, el('span', { class: 'muted', text: ` shipped ${shown(base)}` })));
  show(value());
  return box;
}

/** Go to a writing of any kanji, shown alone, with a stroke in focus. */
async function goTo(char, id, n) {
  if (char !== chosen || alikeView || !currentLife) await choose(char);
  level = 'all';
  pick = id; attemptSel = null;
  if (n != null) toStroke(currentLife, n); else { focusStroke = null; focusPart = null; }
  drawLife(currentLife);
}

// ── the diagram ──────────────────────────────────────────────────────────────
/** Over some writings, per reference stroke (1-based): how often it was attempted, rejected, and why. */
function tallies(ws) {
  const tried = new Map(), failed = new Map(), why = new Map();
  for (const w of ws) for (const t of w.tries || []) {
    const n = t.i + 1;
    tried.set(n, (tried.get(n) ?? 0) + 1);
    if (!t.ok) {
      failed.set(n, (failed.get(n) ?? 0) + 1);
      const m = why.get(n) ?? new Map();
      for (const r of t.why || ['wrong']) m.set(r, (m.get(r) ?? 0) + 1);
      why.set(n, m);
    }
  }
  return { tried, failed, why };
}
const strokesOfPart = (p) => (p ? p.strokes.flatMap(([a, b]) => Array.from({ length: b - a + 1 }, (_, k) => a + k)) : []);
const partByPos = (L, pos) => L.parts.find((p) => p.position === pos) ?? null;
const pname = (p) => `${p.element ?? 'group'} (stroke${strokesOfPart(p).length > 1 ? 's' : ''} ${p.strokes.map(([a, b]) => (a === b ? `${a}` : `${a}–${b}`)).join(', ')})`;
/** The named parts of two strokes or more holding a stroke, the outermost first: the steps a click goes down. */
const chainOf = (L, n) => L.parts.filter((p) => p.element && strokesOfPart(p).length >= 2 && strokesOfPart(p).includes(n)).sort((a, b) => a.depth - b.depth);
const deepest = (L, n) => chainOf(L, n).pop() ?? null;
const focusSet = (L) => (focusStroke != null ? new Set([focusStroke]) : focusPart != null ? new Set(strokesOfPart(partByPos(L, focusPart))) : null);
const focusName = (L) => (focusStroke != null ? `stroke ${focusStroke}` : focusPart != null ? partByPos(L, focusPart)?.element ?? 'the part' : L.char);
/** Go to a stroke (and the deepest part holding it, which is where a climb back lands). */
const toStroke = (L, n) => { focusStroke = n; focusPart = deepest(L, n)?.position ?? null; attemptSel = null; };
/** A click on a stroke: down one step, from the kanji to its part, the part to its sub-part, then the stroke. */
function drill(L, n) {
  const chain = chainOf(L, n);
  const k = chain.findIndex((p) => p.position === focusPart);
  if (focusStroke != null) toStroke(L, n);
  else if (k >= 0 && chain[k + 1]) focusPart = chain[k + 1].position;
  else if (k >= 0 || !chain.length) toStroke(L, n);
  else focusPart = chain[0].position;
  drawLife(currentLife);
}
/** A click on empty paper: up one step (the stroke to its part, a part to the one holding it, then the writing shown
 *  alone back to the set). */
function climb(L) {
  if (focusStroke != null) focusStroke = null;
  else if (focusPart != null) {
    const p = partByPos(L, focusPart);
    const chain = chainOf(L, strokesOfPart(p)[0]);
    const k = chain.findIndex((q) => q.position === focusPart);
    focusPart = k > 0 ? chain[k - 1].position : null;
  } else if (pick) pick = null;
  else return;
  attemptSel = null;
  drawLife(currentLife);
}

/** Points along a stroke, evenly by length: `n` of them, or null for a stroke too short to have a direction. */
function along(pts, n = 16) {
  if (!pts || pts.length < 2) return null;
  const d = [0];
  for (let i = 1; i < pts.length; i++) d.push(d[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  const len = d[d.length - 1];
  if (!len) return null;
  const out = [];
  let j = 0;
  for (let k = 0; k < n; k++) {
    const t = (len * k) / (n - 1);
    while (j < pts.length - 2 && d[j + 1] < t) j++;
    const f = (t - d[j]) / (d[j + 1] - d[j] || 1);
    out.push([pts[j][0] + f * (pts[j + 1][0] - pts[j][0]), pts[j][1] + f * (pts[j + 1][1] - pts[j][1])]);
  }
  return out;
}
/**
 * The spread of a stroke across writings (a mock of SUMI-WRITING-PAGE-LAYOUT §6's consistency band, for David to
 * judge): its accepted attempts, each taken at 16 points along its length; at each point, how far they sit from one
 * another (the root mean square distance from where they sit on average). The band is drawn, not the average.
 */
function spreadOf(attempts) {
  const rs = attempts.map((a) => along(a)).filter(Boolean);
  if (rs.length < CONSISTENT.least) return null;
  const at = [];
  for (let k = 0; k < rs[0].length; k++) {
    const cx = rs.reduce((a, r) => a + r[k][0], 0) / rs.length, cy = rs.reduce((a, r) => a + r[k][1], 0) / rs.length;
    at.push({ c: [cx, cy], r: Math.sqrt(rs.reduce((a, r) => a + (r[k][0] - cx) ** 2 + (r[k][1] - cy) ** 2, 0) / rs.length) });
  }
  const mean = at.reduce((a, p) => a + p.r, 0) / at.length;
  return { at, mean, n: rs.length, word: mean < 0.012 ? 'is steady' : mean < 0.024 ? 'varies a little' : 'varies a lot' };
}

/**
 * Stroke numbers out on a ring around the kanji, each on a line back to its stroke's start (Sumi's stroke lab, the
 * 'leaderDot' numbers of public/js/strokes.js): seated in the angular order their strokes fall in, at least a mark's
 * width apart, so the lines do not cross. Returns, per stroke, where its mark sits.
 */
function seatRing(starts, anchor, reach, markW) {
  const list = starts.map(({ n, p }) => ({ n, p, ang: Math.atan2(p[1] - anchor[1], p[0] - anchor[0]) || 0 })).sort((a, b) => a.ang - b.ang);
  const TWO_PI = Math.PI * 2, count = list.length;
  const r = Math.max(reach, (count * markW) / TWO_PI), minGap = markW / r;
  if (count * minGap >= TWO_PI) list.forEach((m, k) => { m.ang = list[0].ang + (k * TWO_PI) / count; });
  else {
    for (let k = 1; k < count; k++) if (list[k].ang < list[k - 1].ang + minGap) list[k].ang = list[k - 1].ang + minGap;
    const overflow = list[count - 1].ang + minGap - (list[0].ang + TWO_PI);
    if (overflow > 0) for (let k = count - 1; k >= 0; k--) {
      const cap = k === count - 1 ? list[0].ang + TWO_PI - minGap : list[k + 1].ang - minGap;
      if (list[k].ang > cap) list[k].ang = cap; else break;
    }
  }
  return new Map(list.map((m) => [m.n, [anchor[0] + Math.cos(m.ang) * r, anchor[1] + Math.sin(m.ang) * r]]));
}

/**
 * What the judge accepts for a stroke (SUMI-WRITING-PAGE-LAYOUT §3), from the tolerances the writings were judged
 * by: the judge most of them had, its tolerances' medians. Over the ghost (trace) a stroke is judged in place, so
 * the band is how far off the line it may run; from memory (context, recall) it is judged once fitted, so the band
 * is the bend its shape may have, and the circle where its middle may sit.
 */
function judgeZone(writings) {
  // under the knobs, while the judge is being tuned; else as each writing was judged
  const tolOf = (w) => (tuneOn && judgeMod && w.cellPx ? tolNow(w) : w.tuning);
  const ws = writings.filter((w) => tolOf(w) && ['trace', 'context', 'recall'].includes(w.judge));
  if (!ws.length) return null;
  const count = new Map();
  for (const w of ws) count.set(w.judge, (count.get(w.judge) ?? 0) + 1);
  const judge = [...count.entries()].sort((a, b) => b[1] - a[1])[0][0];
  const mine = ws.filter((w) => w.judge === judge);
  const med = (k) => { const v = mine.map((w) => tolOf(w)[k]).filter(Number.isFinite).sort((a, b) => a - b); return v.length ? v[Math.floor(v.length / 2)] : null; };
  return { judge, n: mine.length, of: writings.length, tuned: tuneOn && !!judgeMod, offset: med('offset'), shape: med('shape'), place: med('place'), angle: med('angle') };
}

/**
 * The one diagram (SUMI-WRITING-PAGE-LAYOUT §2, as David reshaped it on 19 Oct): under, the model's strokes, wide,
 * each coloured by the share of its attempts the judge rejected (grey never, red often); over them, the set's writings
 * stacked (or the one picked), lined up or as written; around them, the strokes' numbers on leader lines, in the same
 * colours. A click on a stroke goes down a step; on empty paper, up one.
 */
function diagram(L, stack, pages, picked, fs = null) {
  const wrap = el('div', { class: 'dia' });
  const writings = picked ? (picked.ink ? [picked] : []) : stack;
  const { tried, failed } = tallies(picked ? [picked] : stack);
  const focus = focusSet(L);
  const lit = (n) => !focus || focus.has(n);

  // the head: where the focus is (each step a way back up), and paging through the drawings
  const head = el('div', { class: 'dia-head' });
  const path = el('div', { class: 'focus-path' });
  const step = (text, act, on) => { const b = el('button', { type: 'button', class: 'crumb' + (on ? ' here' : ''), text }); b.addEventListener('click', act); return b; };
  path.append(step(L.char, () => { focusPart = null; focusStroke = null; drawLife(L); }, !focus));
  const chainParts = focusStroke != null ? chainOf(L, focusStroke) : focusPart != null ? chainOf(L, strokesOfPart(partByPos(L, focusPart))[0]).filter((p) => p.depth <= partByPos(L, focusPart).depth) : [];
  for (const p of chainParts) path.append(' › ', step(p.element, () => { focusPart = p.position; focusStroke = null; drawLife(L); }, focusStroke == null && focusPart === p.position));
  if (focusStroke != null) path.append(' › ', el('b', { text: `stroke ${focusStroke}` }));
  const k = picked ? pages.findIndex((w) => w.id === picked.id) : -1;
  const pager = el('div', { class: 'pager' });
  const go = (j) => () => pickWriting(pages[j]?.id ?? null);
  const prev = button('‹', false, go(k < 0 ? pages.length - 1 : k - 1)), next = button('›', false, go(k < 0 ? 0 : k + 1));
  prev.setAttribute('aria-label', 'the writing before'); next.setAttribute('aria-label', 'the next writing');
  if (k === 0) prev.disabled = true;
  if (k === pages.length - 1) next.disabled = true;
  pager.append(prev, el('span', { class: 'muted', text: picked ? `${k + 1} of ${pages.length}` : `all ${stack.length}` }), next);
  if (picked) pager.append(button('all', false, () => pickWriting(null)));
  if (pages.length) head.append(path, pager); else head.append(path);
  wrap.append(head);

  const size0 = 340, pad = 30, W = size0 + 2 * pad;
  const s = svg('svg', { viewBox: `${-pad} ${-pad} ${W} ${W}`, role: 'img', class: 'diagram big', 'aria-label': `${L.char}: ${focusName(L)}` });
  s.append(svg('rect', { x: 0, y: 0, width: size0, height: size0, rx: 6, fill: css('--paper'), class: 'paper' }));
  s.append(svg('path', { d: `M${size0 / 2} 0V${size0}M0 ${size0 / 2}H${size0}`, stroke: css('--muted'), 'stroke-opacity': 0.25, 'stroke-dasharray': '3 4', fill: 'none', 'pointer-events': 'none' }));
  s.addEventListener('click', (e) => { if (!e.target.closest('.hit, .mark-n')) climb(L); });
  const P = (pts) => pts.map(([x, y]) => `${(x * size0).toFixed(1)},${(y * size0).toFixed(1)}`).join(' ');
  const line = (pts, stroke, width, alpha, extra = {}) => s.append(svg('polyline', { points: P(pts), fill: 'none', stroke, 'stroke-width': width,
    'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'stroke-opacity': alpha, 'pointer-events': 'none', ...extra }));
  const model = Object.entries(L.model || {}).map(([n, pts]) => [Number(n), pts.map(toCell)]);
  const share = (n) => (tried.get(n) ? (failed.get(n) ?? 0) / tried.get(n) : 0);
  const colourOf = (n) => (heat && tried.get(n) ? heatColour(share(n)) : css('--line'));

  // 1. the model's strokes, wide, under the ink, by how often they were rejected
  for (const [n, pts] of model) line(pts, colourOf(n), 11, lit(n) ? (focus ? 0.6 : 0.45) : 0.1);
  // 1b. what the judge accepts for the stroke in focus
  const zone = corridor && focusStroke != null && L.model?.[focusStroke] ? judgeZone(picked ? [picked] : stack) : null;
  if (zone) {
    const pts = model.find(([n]) => n === focusStroke)[1];
    const half = zone.judge === 'trace' ? zone.offset : zone.shape;
    if (Number.isFinite(half)) line(pts, css('--close'), Math.max(2, 2 * half * size0), 0.22);
    if (zone.judge !== 'trace' && Number.isFinite(zone.place)) {
      const c = [pts.reduce((a, p) => a + p[0], 0) / pts.length, pts.reduce((a, p) => a + p[1], 0) / pts.length];
      s.append(svg('circle', { cx: c[0] * size0, cy: c[1] * size0, r: zone.place * size0, fill: 'none', stroke: css('--close'), 'stroke-width': 1.4, 'stroke-dasharray': '4 3', 'pointer-events': 'none' }));
      s.append(svg('circle', { cx: c[0] * size0, cy: c[1] * size0, r: 2.5, fill: css('--close'), 'pointer-events': 'none' }));
    }
  }
  // 2. the spread of each lit stroke (a mock)
  const spreads = [];
  if (band && !picked) for (const [n] of model) {
    if (!lit(n)) continue;
    const sp = spreadOf(stack.flatMap((w) => (w.ink || []).filter((_, i) => w.refOf?.[i] === n && !inkWrong(w, i)).map((st) => framed(w, st))));
    if (!sp) continue;
    spreads.push([n, sp]);
    for (const p of sp.at) s.append(svg('circle', { cx: p.c[0] * size0, cy: p.c[1] * size0, r: Math.max(2, 1.5 * p.r * size0), class: 'band', 'pointer-events': 'none' }));
  }
  // 3. the writings (faint while their middle is shown over them)
  const colourOfStroke = partColours(L, colourBy);
  const faint = middle && !picked ? 0.18 : 1;
  const byPart = colourBy !== 'time' && colourOfStroke.size;
  writings.forEach((w, j) => {
    const t = writings.length < 2 ? 1 : j / (writings.length - 1);
    const base = picked ? css('--ink') : byPart ? null : timeColour(t);
    const alpha = picked ? 0.95 : byPart ? 0.75 : 0.55 + 0.4 * t;
    if (show !== 'ok') for (const m of w.missInk || []) { const fc = flipColour(w, m.i + 1, false); line(framed(w, m.ink), fc || css('--miss'), fc ? size0 / 90 : size0 / 150, lit(m.i + 1) ? (fc ? 0.95 : 0.75) : 0.06); }
    (w.ink || []).forEach((st, i) => {
      const n = w.refOf?.[i];
      const wrong = inkWrong(w, i);
      if ((show === 'ok' && wrong) || (show === 'rejected' && !wrong)) return;
      const fc = flipColour(w, n, !wrong) || (!wrong && formColour(L, w, n));
      if (fc) { line(framed(w, st), fc, size0 / 90, (lit(n) ? 0.95 : 0.06) * faint); return; }
      const colour = wrong ? css('--miss') : n == null && picked ? css('--warn') || '#b8860b' : (byPart && colourOfStroke.get(n)?.colour) || base || css('--muted');
      line(framed(w, st), colour, picked ? size0 / 110 : size0 / 130, (n == null || lit(n) ? (focus ? 0.9 : alpha) : 0.06) * faint);
    });
  });
  // 3b. the middle of the writings (Dave, 2026-10-25: "anything you can visualise?"): each stroke where the writings
  // put it, point by point, the median of them lined up; and, beside the paper, how the stacked parts share the height
  const middles = middle && !picked ? middleOf(L, stack) : null;
  if (middles) for (const [n, pts] of middles) line(pts, css('--middle') || '#1e64aa', size0 / 75, lit(n) ? 0.9 : 0.12);
  const ruler = middle && !picked ? stackRuler(stack) : null;
  if (ruler) {
    const top = Math.min(...model.flatMap(([, pts]) => pts.map((q) => q[1]))) * size0, bottom = Math.max(...model.flatMap(([, pts]) => pts.map((q) => q[1]))) * size0;
    const H = bottom - top;
    for (const [col, key, colour] of [[size0 + 18, 'its', css('--muted')], [size0 + 9, 'yours', css('--middle') || '#1e64aa']]) {
      let y = top;
      ruler.parts.forEach((p, i) => {
        const h = p[key] * H;
        s.append(svg('line', { x1: col, x2: col, y1: y + 1.5, y2: y + h - 1.5, stroke: colour, 'stroke-width': 5, 'stroke-linecap': 'round', 'stroke-opacity': i % 2 ? 0.55 : 0.95, 'pointer-events': 'none' }));
        if (key === 'yours') {
          const t = svg('text', { x: size0 + 3, y: y + h / 2 + 3, class: 'guide-num', 'text-anchor': 'end' });
          t.textContent = Math.abs(p.yours - p.its) >= CONSISTENT.stack ? `${p.element}${p.yours > p.its ? '+' : '−'}` : p.element;
          s.append(t);
        }
        y += h;
      });
    }
  }
  // 3c. WHAT TO WORK ON, DRAWN ON THE MIDDLE (Dave, 2026-10-25: "annotate a Middle drawing with illustrative feedback"):
  // the first three findings, numbered as the list beside it is. A stroke off where it should start or end, or long or
  // short, is an arrow from the middle's to the model's; a part is the model's box (amber, dashed) round the middle's.
  if (middles && fs?.length) {
    const amber = css('--fair') || '#c48012', mid = new Map(middles);
    const keyOf = (f) => (f.kind === 'part' ? `p${f.part}` : f.kind === 'align' ? `a${f.guide}` : `s${f.n}`);
    const firsts = [];
    for (const f of fs) if (!firsts.some((g) => keyOf(g) === keyOf(f)) && firsts.length < 3) firsts.push(f);
    const X = ([x, y]) => [x * size0, y * size0];
    const badge = ([x, y], k) => {
      s.append(svg('circle', { cx: x, cy: y, r: 7, fill: amber, 'pointer-events': 'none' }));
      const t = svg('text', { x, y: y + 3.5, class: 'mark-text' }); t.textContent = String(k); s.append(t);
    };
    const arrow = (a, b) => {
      const [ax, ay] = X(a), [bx, by] = X(b), d = Math.hypot(bx - ax, by - ay);
      if (d < 3) return;
      const ux = (bx - ax) / d, uy = (by - ay) / d, h = Math.min(7, d * 0.5);
      s.append(svg('path', { d: `M${ax} ${ay}L${bx} ${by}M${bx - ux * h - uy * h * 0.6} ${by - uy * h + ux * h * 0.6}L${bx} ${by}L${bx - ux * h + uy * h * 0.6} ${by - uy * h - ux * h * 0.6}`,
        stroke: amber, 'stroke-width': 2, fill: 'none', 'stroke-linecap': 'round', 'pointer-events': 'none' }));
    };
    const boxOf = (pts) => (pts.length ? [Math.min(...pts.map((q) => q[0])), Math.min(...pts.map((q) => q[1])), Math.max(...pts.map((q) => q[0])), Math.max(...pts.map((q) => q[1]))] : null);
    const rect = (b, colour, dash) => { const [x0, y0] = X([b[0], b[1]]), [x1, y1] = X([b[2], b[3]]);
      s.append(svg('rect', { x: x0, y: y0, width: x1 - x0, height: y1 - y0, fill: 'none', stroke: colour, 'stroke-width': 1.6, 'stroke-dasharray': dash, 'pointer-events': 'none' })); };
    firsts.forEach((f, i) => {
      const k = i + 1;
      if (f.kind === 'stroke') {
        const m = (L.model[f.n] || []).map(toCell), y = mid.get(f.n);
        if (!m.length || !y) return;
        const at = (pts, where) => (where === 'start' ? pts[0] : where === 'end' ? pts[pts.length - 1] : pts[Math.floor(pts.length / 2)]);
        const where = f.sub === 'offset' ? f.at : f.sub === 'len' || f.sub === 'hook' ? 'end' : 'mid';
        if (f.sub === 'offset' || f.sub === 'len') arrow(at(y, where), at(m, where));
        else line(m, amber, size0 / 110, 0.9);
        badge(X(at(m, where)).map((v, j) => v + (j ? -10 : 10)), k);
      } else if (f.kind === 'part') {
        const ns = strokesOfPart(partByPos(L, f.part));
        const mb = boxOf(ns.flatMap((n) => (L.model[n] || []).map(toCell))), yb = boxOf(ns.flatMap((n) => mid.get(n) || []));
        if (!mb) return;
        if (yb) rect(yb, css('--middle') || '#1e64aa', '5 3');
        rect(mb, amber, '5 3');
        badge(X([mb[2], mb[1]]), k);
      } else if (f.kind === 'align' && L.alignments?.[f.guide]) {
        const a = L.alignments[f.guide], c = toCell([a.at, a.at])[a.axis === 'y' ? 1 : 0] * size0;
        s.append(svg('path', { d: a.axis === 'y' ? `M0 ${c}H${size0}` : `M${c} 0V${size0}`, stroke: amber, 'stroke-width': 1.4, 'stroke-dasharray': '6 4', fill: 'none', 'pointer-events': 'none' }));
        badge(a.axis === 'y' ? [size0 - 10, c - 10] : [c + 10, 12], k);
      }
    });
  }
  // the attempt picked out for judging, over everything
  if (picked && attemptSel?.startsWith(`${picked.id}:`)) {
    const a = details.get(picked.id)?.attempts.find((x) => `${picked.id}:${x.k}` === attemptSel);
    if (a?.ink) line(framed(picked, a.ink), css('--accent'), size0 / 85, 1);
  }
  // an attempt hovered in the judging list, drawn over everything without drawing the page again
  const hover = svg('g', { 'pointer-events': 'none' });
  s.append(hover);
  hoverAttempt = (w, a) => {
    hover.replaceChildren();
    if (w && a?.ink) hover.append(svg('polyline', { points: P(framed(w, a.ink)), fill: 'none', stroke: css('--accent'), 'stroke-width': size0 / 80,
      'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
  };
  // 4. the model's centre lines, to tap
  for (const [n, pts] of model) {
    line(pts, css('--model'), lit(n) && focus ? 1.4 : 0.9, lit(n) ? 0.8 : 0.15, { 'stroke-dasharray': `${size0 / 40} ${size0 / 60}` });
    // A wide, invisible stroke over it to tap: a finger is wider than the line.
    const hit = svg('polyline', { points: P(pts), fill: 'none', stroke: 'transparent', 'stroke-width': 18, 'stroke-linecap': 'round',
      'pointer-events': 'stroke', 'aria-label': `stroke ${n}`, role: 'button', tabindex: '0', class: 'hit' });
    hit.addEventListener('click', () => drill(L, n));
    hit.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); drill(L, n); } });
    s.append(hit);
  }
  // 5. the numbers, out on a ring, each on a line to its stroke's start, coloured as the stroke is
  if (model.length) {
    const starts = model.map(([n, pts]) => ({ n, p: [pts[0][0] * size0, pts[0][1] * size0] }));
    const every = model.flatMap(([, pts]) => pts.map(([x, y]) => [x * size0, y * size0]));
    const anchor = [every.reduce((a, p) => a + p[0], 0) / every.length, every.reduce((a, p) => a + p[1], 0) / every.length];
    const markR = 9;
    const reach = Math.max(...every.map((p) => Math.hypot(p[0] - anchor[0], p[1] - anchor[1]))) + markR * 1.6;
    const seats = seatRing(starts, anchor, reach, markR * 2.5);
    for (const { n, p } of starts) {
      const at = seats.get(n);
      const dx = at[0] - p[0], dy = at[1] - p[1], m = Math.max(1e-3, Math.hypot(dx, dy));
      const g = svg('g', { class: 'mark-n' + (lit(n) ? '' : ' dim') + (focusStroke === n ? ' on' : ''), role: 'button', tabindex: '0',
        'aria-label': `stroke ${n}: ${failed.get(n) ?? 0} of ${tried.get(n) ?? 0} attempts rejected` });
      g.append(svg('line', { x1: p[0] + (dx / m) * 3, y1: p[1] + (dy / m) * 3, x2: at[0] - (dx / m) * markR, y2: at[1] - (dy / m) * markR, stroke: colourOf(n) === css('--line') ? css('--muted') : colourOf(n), 'stroke-opacity': 0.55, 'stroke-width': 0.9 }));
      g.append(svg('circle', { cx: at[0], cy: at[1], r: markR, fill: tried.get(n) && heat ? colourOf(n) : css('--muted') }));
      const t = svg('text', { x: at[0], y: at[1] + 3.5, class: 'mark-text' });
      t.textContent = String(n);
      const tip = svg('title', {});
      tip.textContent = `Stroke ${n}: ${failed.get(n) ?? 0} of ${tried.get(n) ?? 0} attempts rejected`;
      g.append(t, tip);
      const goto = () => { toStroke(L, n); drawLife(L); };
      g.addEventListener('click', goto);
      g.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); goto(); } });
      s.append(g);
    }
  }
  if (guides && L.alignments?.length) drawGuides(s, size0, L.alignments);
  wrap.append(s);

  // the layers, always the same
  const top = L.parts.filter((p) => p.depth === 1 && p.element);
  const hasSub = L.parts.some((p) => p.depth === 2 && p.element);
  const rows = el('div', { class: 'layers' });
  rows.append(el('div', { class: 'modes' },
    button('Lined up', frame === 'fit', () => { frame = 'fit'; drawLife(L); }), button('As written', frame === 'cell', () => { frame = 'cell'; drawLife(L); })));
  const colours = el('div', { class: 'modes' }, button('By time', colourBy === 'time', () => { colourBy = 'time'; drawLife(L); }));
  if (top.length > 1 || hasSub) colours.append(button('By part', colourBy === 'part', () => { colourBy = 'part'; drawLife(L); }));
  if (hasSub) colours.append(button('By sub-part', colourBy === 'subpart', () => { colourBy = 'subpart'; drawLife(L); }));
  if (L.model) colours.append(button('Rejections', heat, () => { heat = !heat; drawLife(L); }));
  if (L.model) colours.append(button('Form', formOn, () => { formOn = !formOn; drawLife(L); }));
  if (L.alignments?.length) colours.append(button('Guides', guides, () => { guides = !guides; guideSel = null; drawLife(L); }));
  rows.append(colours, el('div', { class: 'modes' },
    button('both', show === 'both', () => { show = 'both'; drawLife(L); }),
    button('accepted only', show === 'ok', () => { show = 'ok'; drawLife(L); }),
    button('rejected only', show === 'rejected', () => { show = 'rejected'; drawLife(L); }),
    button('Spread', band, () => { band = !band; drawLife(L); }),
    button('Middle', middle, () => { middle = !middle; drawLife(L); }),
    button('Judge', corridor, () => { corridor = !corridor; drawLife(L); })));
  wrap.append(rows);

  const named = [...new Map([...colourOfStroke.values()].map((v) => [v.name, v])).values()];
  const inkWords = picked ? `${kindOf(picked)}, ${day(picked.ts)} ${time(picked.ts)}${picked.ink ? '' : picked.forgot ? ': Forgot, before any stroke was written' : ': written before ink was kept'}.`
    : byPart ? `Each ${colourBy === 'subpart' ? 'sub-part' : 'part'} its own colour: ${named.map((v) => `${v.name} ${v.word}`).join(', ')}.`
    : stack.length > 1 ? `The writings run teal (the first, ${day(stack[0].ts)} ${time(stack[0].ts)}) to violet (the last, ${day(stack[stack.length - 1].ts)} ${time(stack[stack.length - 1].ts)}).` : '';
  const frameWords = frame === 'fit' ? ' Lined up: each writing with its own size and place taken out, as What to work on measures them.' : ' As written, in the cell: the size and place are yours.';
  const heatWords = (L.model ? (heat ? ' The numbers and the wide strokes under the ink: grey never rejected, red rejected most. Red ink: rejected or wrong.' : ' Red ink: rejected or wrong.') : ' The terrain has no strokes for this kanji.')
    + (formOn && L.model ? ' Amber ink: weak in form, in practice (the form layer: a note, not a fail; lessons and reviews are graded only).' : '');
  const spreadWords = spreads.length ? ` The pale band (a mock) is how far your accepted strokes sit from one another, one and a half times the typical distance: ${spreads.map(([n, sp]) => `${n} ${sp.word}`).join(', ')}.` : band && !picked ? ' Spread needs three writings of a stroke.' : '';
  const middleWords = middles ? ` Blue: the middle of these writings, each stroke where they put it, lined up${fs?.length ? '; in amber, the first three of What to work on, numbered as the list is: an arrow from where the middle puts a stroke\'s start or end to where the model does, or the model\'s box round a part' : ''}${ruler ? `; beside the paper, how the stacked parts share the height, the model's (grey, outside) against the middle of yours (blue), at the right of the paper${ruler.parts.some((p) => Math.abs(p.yours - p.its) >= CONSISTENT.stack) ? ', + or − where yours takes more or less' : ''}` : ''}.` : middle && !picked ? ' The middle needs three writings with ink.' : '';
  const zoneWords = zone ? (zone.judge === 'trace'
    ? ` Green: what the judge ${zone.tuned ? 'would accept under the knobs' : 'accepts'} for stroke ${focusStroke} over the ghost, judged in place: within ${zone.offset.toFixed(3)} of the cell either side of the line${frame === 'fit' ? ' (as written is where it applies)' : ''}.`
    : ` Green: what the judge ${zone.tuned ? 'would accept under the knobs' : 'accepts'} for stroke ${focusStroke} from memory, once the writing is fitted to the model: the band is the bend its shape may have (${zone.shape.toFixed(3)} of the cell), the circle where its middle may sit (${zone.place.toFixed(3)}), and it may turn up to ${Math.round(zone.angle)}°.`)
    + (zone.n < zone.of ? ` (${zone.judge}: ${zone.n} of these ${zone.of} writings.)` : '') : '';
  const guideText = guides && L.alignments?.length ? ` The lines are where the model's strokes line up across its parts: ${L.alignments.map((a, i) => `${i + 1}. ${alignName(a)}`).join('; ')}.` : '';
  wrap.append(el('p', { class: 'legend', text: `${inkWords}${frameWords}${heatWords}${spreadWords}${middleWords}${zoneWords}${L.model ? ' Click a stroke to go to its part, then its sub-part, then the stroke, or a number to go straight to it; click the paper to come back up.' : ''}${guideText}` }));
  return wrap;
}

/**
 * The middle of a set of writings: for each model stroke, the median, point by point, of the writings' accepted strokes
 * matched to it, each resampled and in the frame the diagram draws (lined up, or as written). Null under three.
 */
function middleOf(L, ws, place = framed) {
  const N = 24, by = new Map();
  for (const w of ws) (w.ink || []).forEach((st, i) => {
    const n = w.refOf?.[i];
    if (n == null || inkWrong(w, i) || st.length < 2) return;
    (by.get(n) ?? by.set(n, []).get(n)).push(resampleN(place(w, st), N));
  });
  const med = (v) => { const s = [...v].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; };
  const out = [];
  for (const [n, list] of by) if (list.length >= 3) out.push([n, Array.from({ length: N }, (_, k) => [med(list.map((p) => p[k][0])), med(list.map((p) => p[k][1]))])]);
  return out.length ? out : null;
}
const resampleN = (pts, n) => {
  const d = [0];
  for (let i = 1; i < pts.length; i++) d.push(d[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  const Ltot = d[d.length - 1] || 1, out = [];
  for (let k = 0, j = 0; k < n; k++) {
    const t = (k / (n - 1)) * Ltot;
    while (j < d.length - 2 && d[j + 1] < t) j++;
    const f = d[j + 1] > d[j] ? (t - d[j]) / (d[j + 1] - d[j]) : 0;
    out.push([pts[j][0] + (pts[j + 1][0] - pts[j][0]) * f, pts[j][1] + (pts[j + 1][1] - pts[j][1]) * f]);
  }
  return out;
};
/**
 * Each batch's middle against the model, over time: { ts, mm, check, n }. A batch of practice is one dot where it has
 * three writings with ink or more from memory (the others are written with the kanji shown, its shape and not yours); a
 * review has one writing of a kanji, so reviews are taken three at a time, in order. `mm`: the mean distance between
 * the middle's strokes and the model's, point by point, lined up, on the glass.
 */
function fitByBatch(L, ws) {
  if (!L.model) return [];
  // from memory only: a stroke by stroke writing in a drill may have the kanji shown as it is written
  const own = ws.filter((w) => w.ink && !w.rewrite && !aside(w) && w.form?.fit && w.judge === 'recall');
  const groups = [];
  for (const b of L.batches) {
    // a lesson is written with the kanji shown (a ghost, the comet): not how you write it
    if (b.function === 'check' || b.function === 'introduce') continue;
    const set = own.filter((w) => w.batch === b.id);
    if (set.length >= 3) groups.push({ set, check: false });
  }
  const checks = own.filter((w) => w.function === 'check');
  for (let i = 0; i + 3 <= checks.length; i += 3) groups.push({ set: checks.slice(i, i + 3), check: true });
  const out = [];
  for (const { set, check } of groups) {
    const mids = middleOf(L, set, fitted);
    if (!mids) continue;
    let d = 0, k = 0;
    for (const [n, pts] of mids) {
      const m = resampleN((L.model[n] || []).map(toCell), pts.length);
      for (let i = 0; i < pts.length; i++) { d += Math.hypot(pts[i][0] - m[i][0], pts[i][1] - m[i][1]); k++; }
    }
    const mmOf = set.map((w) => w.cellMm).filter(Number.isFinite).sort((x, y) => x - y);
    if (k && mmOf.length) out.push({ ts: set[set.length - 1].ts, mm: (d / k) * mmOf[Math.floor(mmOf.length / 2)], check, n: set.length });
  }
  return out.sort((a, b) => (a.ts < b.ts ? -1 : 1));
}

/** How a set's stacked parts share the height: each part's share, the model's and the median of the writings'. */
function stackRuler(ws) {
  const st = ws.filter((w) => w.stack?.parts?.length);
  if (st.length < 3 || st[0].stack.axis !== 'y') return null;
  const med = (v) => { const s = v.filter(Number.isFinite).sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : NaN; };
  const parts = st[0].stack.parts.map((p) => ({ element: p.element, its: p.its, yours: med(st.map((w) => w.stack.parts.find((q) => q.position === p.position)?.yours)) }));
  if (parts.some((p) => !Number.isFinite(p.yours) || !Number.isFinite(p.its))) return null;
  const sum = parts.reduce((a, p) => a + p.yours, 0);
  for (const p of parts) p.yours /= sum || 1;
  return { parts };
}

/** How a writing fares judged again by the sink's copy of Sumi's judge, under the tolerances it logged. */
function againLine(d) {
  if (!d.again) return el('p', { class: 'muted note-text', text: d.hasInk ? 'Not judged again: the terrain has no strokes for it, or a stroke has no ink.' : 'Not judged again: written before ink was kept.' });
  const moved = d.again.of - d.again.agree;
  return el('p', { class: moved ? 'again moved' : 'again' }, `Judged again by the sink's copy of Sumi's judge (v${d.again.judgeVersion}${d.again.then != null && d.again.then !== d.again.judgeVersion ? `; judged then by v${d.again.then}` : ''}): `,
    el('b', { text: moved ? `${moved} of ${d.again.of} verdicts differ` : `all ${d.again.of} verdicts reproduce` }), '.');
}

// ── judging, in place (step 1 of japanese-apps docs/SUMI-JUDGE-ON-THE-SINK.md §4) ──
function attemptRow(d, a, { label = null, onPick, sel, w = null }) {
  const li = el('li', { class: (a.ok ? 'ok' : 'rejected') + (sel ? ' sel' : '') });
  // Hovering an attempt draws it over the diagram and lights its drawing (David).
  const cellOf = () => document.querySelector(`button.cell[data-id="${CSS.escape(d.id)}"]`);
  li.addEventListener('mouseenter', () => { hoverAttempt(w, a); cellOf()?.classList.add('hover'); lightDots(d.id, a.i + 1, true); });
  li.addEventListener('mouseleave', () => { hoverAttempt(null); cellOf()?.classList.remove('hover'); lightDots(d.id, a.i + 1, false); });
  const why = a.reasons.length ? ` (${a.reasons.join(', ')})` : '';
  const wrote = a.wrote !== null ? `, wrote stroke ${a.wrote + 1} instead` : '';
  li.append(el('div', { class: 'att-head' }, el('b', { text: label ?? `Stroke ${a.i + 1}` }),
    el('span', { text: ` ${d.judge === 'recall' ? (a.status ?? (a.ok ? 'ok' : 'wrong')) : a.ok ? 'accepted' : 'rejected'}${why}${a.backwards ? ', backwards' : ''}${wrote}` })),
    el('div', { class: 'att-measures' }, ...measureCells(d, a, w)), washOther(d, a) ? washNote(a) : verdictButtons(d, a.k, d.judge === 'recall' ? null : a.ok));
  // judged again by the sink's copy of Sumi's judge: shown where the verdict does not reproduce
  // the form layer's notes on this stroke: weak, not wrong
  const weakNotes = w && formOn && formShipped && a.ok ? formOf(formMetaOf(currentLife), w).byStroke.get(a.i + 1) : null;
  if (weakNotes?.length) li.querySelector('.att-head').append(el('span', { class: 'weak-tag', text: ` · weak form: ${weakNotes.map((x) => x.text.replace(/^stroke \d+('s)? ?/, '')).join('; ')}` }));
  const again = d.again?.attempts.find((x) => x.k === a.k)?.now;
  if (again && again.pass !== a.ok) li.querySelector('.att-head').append(el('span', { class: 'moved', text: ` · judged again it ${again.pass ? 'passes' : `fails${again.reasons.length ? ` (${again.reasons.join(', ')})` : ''}`}` }));
  li.addEventListener('click', onPick);
  return li;
}

/** The writing shown alone: its attempts in the order the judge saw them (those in focus), each to judge. */
function judgeWriting(L, w, focus) {
  const wrap = el('div', { class: 'focus' });
  const d = details.get(w.id);
  wrap.append(el('h3', { text: `Judge this writing` }));
  if (!d) { wrap.append(el('p', { class: 'muted', text: 'Loading its attempts…' })); return wrap; }
  const verdict = d.judge === 'recall' ? `${d.correct ? 'right shape' : 'wrong shape'}${d.orderOk === false ? ', order flagged' : ''}` : d.pass ? 'every stroke passed' : 'not finished';
  wrap.append(el('p', { class: 'muted note-text', text: `${kindOf(d)}, ${day(d.ts)} ${time(d.ts)} · ${helpOf(d)} · judged by ${d.judge} (judge v${d.judgeVersion ?? '?'})${d.cellMm ? ` · ${Math.round(d.cellMm)} mm cell` : ''} · ${verdict}` }));
  if (d.judge === 'recall') wrap.append(el('div', { class: 'whole' }, el('span', { text: 'The verdict on the whole writing: ' }), verdictButtons(d, -1)));
  if (d.tells) wrap.append(alikeBlock(d));
  wrap.append(againLine(d));
  if (formOn && formShipped && isPractice(w)) {
    const f = formOf(formMetaOf(L), w);
    const shown = f.notes.filter((x) => !focus || (x.n != null ? focus.has(x.n) : x.part != null ? strokesOfPart(partByPos(L, x.part)).some((n) => focus.has(n)) : true));
    wrap.append(shown.length ? el('div', { class: 'weak-list' }, el('b', { text: `Weak form (${shown.length}): ` }), shown.map((x) => x.text).join('; '), '.')
      : el('p', { class: 'muted', text: 'No weak form here, under the form layer\'s limits.' }));
  }
  const mine = d.attempts.filter((a) => !focus || focus.has(a.i + 1));
  const list = el('ol', { class: 'attempts' });
  for (const a of mine) {
    const key = `${d.id}:${a.k}`;
    list.append(attemptRow(d, a, { w, sel: attemptSel === key, onPick: () => { attemptSel = attemptSel === key ? null : key; drawLife(L); } }));
  }
  wrap.append(el('p', { class: 'muted' }, `${mine.length} of its ${d.attempts.length} attempts${focus ? `, at ${focusName(L)}` : ''}, in the order the judge saw them.`,
    el('span', { class: 'note-text', text: ' Each measure is against the tolerance it was held to (red: over). Tap one to pick it out; mark whether the judge was right.' })), list);
  if (d.extras.length) wrap.append(el('p', { class: 'legend', text: `${d.extras.length} stroke${d.extras.length === 1 ? '' : 's'} the judge matched to none (amber).` }));
  return wrap;
}

// ── telling look-alikes apart (japanese-apps docs/SUMI-TELLING-LOOK-ALIKES.md, stage 1) ──
// A kept recall right in shape, read by the sink's pinned copy of Sumi's tells.js against each look-alike of the same
// stroke count that the recall judge would pass: this kanji, unclear, or the look-alike. Nothing in Sumi shows it and
// no verdict moves; it is here for David to see and label before it ever could.
let alikeView = false;
const VERDICT_WORDS = { own: 'this kanji', unclear: 'unclear', other: 'the look-alike', none: 'no tell' };
const mmText = (v, d) => `${Math.abs(v * (d.cellMm || (d.cellPx ? d.cellPx / 6.4 : 98))).toFixed(1)} mm`;
/** One tell as words: what the writing does, and what each model does. */
function tellWords(b, d, mine, alike) {
  const s = (k) => `stroke ${k + 1}`;
  if (b.kind === 'longer') {
    const pct = (x) => `${Math.round((Math.exp(Math.abs(x)) - 1) * 100)}% ${x >= 0 ? 'longer' : 'shorter'}`;
    return `${s(b.i)} is ${pct(b.v)} than ${s(b.j)}; ${mine}'s model ${pct(b.a)}, ${alike}'s ${pct(b.b)}`;
  }
  const end = b.start ? 'start' : 'end';
  const did = (v) => (v > 0 ? `runs ${mmText(v, d)} past ${s(b.j)}` : v === 0 ? `stops on ${s(b.j)}` : `stops ${mmText(v, d)} short of ${s(b.j)}`);
  const model = (v) => (v > 0 ? `${mmText(v, d)} past` : `${mmText(v, d)} short`);
  return `${s(b.i)}'s ${end} ${did(b.v)}; ${mine}'s model ${model(b.a)}, ${alike}'s ${model(b.b)}`;
}
async function markTell(d, other, label, note) {
  const body = new URLSearchParams({ trial: d.id, other, label: label ?? '', ...(note != null ? { note } : {}) });
  const r = await fetch('/admin/writing/tell-label', { method: 'POST', body, credentials: 'same-origin' });
  const out = await r.json().catch(() => ({}));
  if (!r.ok) { alert(`Not saved: ${out.error || r.status}`); return; }
  if (out.label) d.tells.labels[other] = out.label; else delete d.tells.labels[other];
  drawLife(currentLife);
}
function tellButtons(d, other) {
  const cur = d.tells.labels?.[other]?.label ?? null;
  const wrap = el('span', { class: 'verdict' });
  for (const [label, text] of [['right', 'reading right'], ['wrong', 'reading wrong']]) {
    const b = el('button', { type: 'button', class: 'mark ' + label + (cur === label ? ' on' : ''), text });
    b.addEventListener('click', (e) => { e.stopPropagation(); markTell(d, other, cur === label ? '' : label, d.tells.labels?.[other]?.note ?? null); });
    wrap.append(b);
  }
  if (cur) {
    const note = el('input', { type: 'text', class: 'note', placeholder: 'note (optional)', value: d.tells.labels[other]?.note ?? '' });
    note.addEventListener('click', (e) => e.stopPropagation());
    note.addEventListener('change', () => markTell(d, other, cur, note.value));
    wrap.append(note);
  }
  return wrap;
}
/** Under the verdict on the whole writing: one line per look-alike, as the sink reads it now (and Sumi's own reading
 *  where it differs), each to label. */
function alikeBlock(d) {
  const wrap = el('div', { class: 'alikes' }, el('b', { text: 'Against its look-alikes ' }),
    el('span', { class: 'muted note-text', text: '(read by the sink; nothing in Sumi shows it and no verdict moves)' }));
  const now = d.tells.now, then = d.tells.logged?.against ?? null;
  if (!now) wrap.append(el('p', { class: 'muted', text: 'Not read now: judging it again does not reproduce it as right in shape, or the terrain has no strokes for it.' }));
  const list = el('ul', { class: 'alike-list' });
  for (const a of now ?? []) {
    const reads = a.verdict === 'own' ? `reads as ${d.char}` : a.verdict === 'other' ? `reads as ${a.c}` : a.verdict === 'unclear' ? 'unclear' : 'no tell between them, not read';
    const words = a.by.map((b) => tellWords(b, d, d.char, a.c)).join('; ');
    const logged = then?.find((x) => x.c === a.c);
    list.append(el('li', { class: 'alike ' + a.verdict }, el('b', { text: `against ${a.c}: ${reads}` }), words ? `, ${words} ` : ' ',
      logged && logged.verdict !== a.verdict ? el('span', { class: 'moved', text: `· Sumi logged ${VERDICT_WORDS[logged.verdict] ?? logged.verdict} ` }) : null,
      a.verdict === 'none' ? null : tellButtons(d, a.c)));
  }
  if (!now && then) for (const a of then) list.append(el('li', { class: 'alike ' + a.verdict, text: `against ${a.c}: Sumi logged ${VERDICT_WORDS[a.verdict] ?? a.verdict}` }));
  wrap.append(list);
  return wrap;
}
/** Every kept recall read against its look-alikes, per kanji and look-alike: the look-alike and unclear readings first. */
async function drawAlikes() {
  alikeView = true;
  drawList();
  const box = $('#life');
  box.replaceChildren(el('p', { class: 'muted', text: 'Reading every kept recall…' }));
  let T;
  try { T = await getJSON('/admin/writing/data/tells'); } catch (e) { box.replaceChildren(el('p', { class: 'muted', text: `Could not load the readings: ${e.message}` })); return; }
  if (!alikeView) return;
  const wrap = el('div', { class: 'alike-table' }, el('h2', { text: 'Look-alike readings' }),
    el('p', { class: 'muted note-text', text: `Each kept recall right in shape, judged again by the sink's copy of Sumi's judge and read against each look-alike of the same stroke count that the judge would pass (the table holds ${T.table.kanji} kanji, built ${T.table.built ?? '?'}): this kanji, unclear, or the look-alike. Nothing in Sumi shows it, and no verdict moves.` }),
    el('p', { class: 'muted' }, `${T.kept} kept recalls right in shape; ${T.withAlike} of a kanji with a look-alike in the table; ${T.read} read`,
      T.notReproduced ? `, ${T.notReproduced} not (judged again, not right in shape)` : '', T.noReference ? `, ${T.noReference} with no strokes in the terrain` : '', '.',
      T.logged.compared ? ` Sumi's own readings: ${T.logged.agree} of ${T.logged.compared} agree with the sink's${T.logged.differ.length ? ` (${T.logged.differ.length} differ)` : ''}.` : ''));
  const table = el('table', {}, el('thead', {}, el('tr', {}, ...['his writing', 'against', 'read', 'this kanji', 'unclear', 'the look-alike', 'no tell', 'not this kanji'].map((h) => el('th', { text: h })))));
  const body = el('tbody');
  for (const r of T.rows) {
    const links = el('td', { class: 'ids' });
    for (const x of r.notOwn.filter((y) => y.verdict !== 'none').slice(0, 40)) {
      const b = el('button', { type: 'button', class: 'id ' + x.verdict + (x.label ? ' labelled' : ''), text: `${day(x.ts)} ${time(x.ts)}`,
        title: `${VERDICT_WORDS[x.verdict]}${x.label ? `; labelled ${x.label.label}` : ''}` });
      b.addEventListener('click', () => goTo(r.char, x.id));
      links.append(b);
    }
    body.append(el('tr', { class: r.other ? 'other' : r.unclear ? 'unclear' : null },
      el('td', { class: 'glyph', text: r.char }), el('td', { class: 'glyph', text: r.alike }), el('td', { text: r.read }), el('td', { text: r.own }),
      el('td', { text: r.unclear || '' }), el('td', { text: r.other || '' }), el('td', { text: r.none || '' }), links));
  }
  table.append(body);
  wrap.append(T.rows.length ? table : el('p', { class: 'muted', text: 'Nothing read yet.' }));
  box.replaceChildren(wrap);
}

/** The stroke in focus over the set: every attempt at it, writing by writing, each to judge. */
function judgeStroke(L, stack, n) {
  const wrap = el('div', { class: 'focus' });
  const { tried, failed, why } = tallies(stack);
  const reasons = [...(why.get(n) ?? new Map()).entries()].sort((a, b) => b[1] - a[1]).map(([r, k]) => `${r} ${k}`).join(', ');
  wrap.append(el('h3', { text: `Judge stroke ${n}` }),
    el('p', { text: `${tried.get(n) ?? 0} attempts over these ${stack.length} writings, ${failed.get(n) ?? 0} rejected${reasons ? ` (${reasons})` : ''}.` }));
  const loading = stack.filter((w) => !details.has(w.id)).length;
  const list = el('ol', { class: 'attempts' });
  for (const w of stack) {
    const d = details.get(w.id);
    if (!d) continue;
    for (const a of d.attempts.filter((x) => x.i + 1 === n)) {
      const key = `${d.id}:${a.k}`;
      list.append(attemptRow(d, a, { w, label: `${day(d.ts)} ${time(d.ts)}`, sel: attemptSel === key, onPick: () => { pick = w.id; attemptSel = key; drawLife(L); } }));
    }
  }
  // judged again: how many of this stroke's attempts reproduce
  let againOf = 0, againMoved = 0;
  for (const w of stack) for (const x of details.get(w.id)?.again?.attempts ?? []) {
    const a = details.get(w.id).attempts.find((y) => y.k === x.k);
    if (a?.i + 1 !== n || !x.now) continue;
    againOf++;
    if (x.now.pass !== a.ok) againMoved++;
  }
  if (againOf) wrap.append(el('p', { class: againMoved ? 'again moved' : 'again' }, 'Judged again by the sink\'s copy of Sumi\'s judge: ',
    el('b', { text: againMoved ? `${againMoved} of ${againOf} verdicts differ` : `all ${againOf} reproduce` }), '.'));
  if (loading) wrap.append(el('p', { class: 'muted', text: `Loading ${loading} writing${loading === 1 ? '' : 's'}…` }));
  wrap.append(list, el('p', { class: 'legend', text: 'Tap an attempt to show its writing alone with the attempt picked out; ‹ › page through the writings.' }));
  return wrap;
}

/** The part tree as a table: the top-level parts first; a part with parts inside it opens to show them. Each part's
 *  other kanji are a tap away (the ones written in Sumi first). */
function partsTable(L, ws) {
  const mean = (pos, k) => {
    const v = ws.map((w) => w.parts[pos]?.[k]).filter(Number.isFinite);
    return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
  };
  const unit = ws[0].parts[Object.keys(ws[0].parts)[0]]?.unit === 'mm' ? 'mm' : 'cells';
  const dist = (v) => (unit === 'mm' ? `${Math.abs(v).toFixed(1)} mm` : `${Math.abs(v).toFixed(3)}`);
  const shift = (dx, dy) => {
    const near = unit === 'mm' ? 0.3 : 0.003;
    const bits = [];
    if (Math.abs(dx) >= near) bits.push(`${dist(dx)} ${dx > 0 ? 'right' : 'left'}`);
    if (Math.abs(dy) >= near) bits.push(`${dist(dy)} ${dy > 0 ? 'low' : 'high'}`);
    return bits.join(', ') || 'in place';
  };
  const pct = (v) => (v == null ? '–' : `${Math.round(v * 100)}%`);
  // A part's children: the parts after it, one level down, until the tree climbs back to its level. Not by path: two
  // siblings placed nowhere share one (戠's 音 and 戈 are both right/-).
  const ordered = [...L.parts].sort((a, b) => a.position - b.position);
  const childrenOf = (p) => {
    const out = [];
    for (const q of ordered.slice(ordered.indexOf(p) + 1)) {
      if (q.depth <= p.depth) break;
      if (q.depth === p.depth + 1) out.push(q);
    }
    return out;
  };
  const t = el('table', { class: 'parts' }, el('thead', {}, el('tr', {}, ...['part', 'strokes', 'width', 'height', 'where', 'shape left over', 'also in'].map((h) => el('th', { text: h })))));
  const tb = el('tbody');
  const row = (p) => {
    const kids = childrenOf(p);
    const name = el('td', { class: 'part' });
    name.style.paddingLeft = `${6 + (p.depth - 1) * 18}px`;
    if (kids.length) {
      const b = el('button', { type: 'button', class: 'toggle', text: open.has(p.position) ? '▾' : '▸', 'aria-label': `${open.has(p.position) ? 'close' : 'open'} ${p.element ?? 'group'}` });
      b.addEventListener('click', () => { open.has(p.position) ? open.delete(p.position) : open.add(p.position); drawLife(currentLife); });
      name.append(b);
    }
    // tap a part to look at it alone in the diagram
    const g = el('button', { type: 'button', class: 'glyph-sm' + (focusPart === p.position && focusStroke == null ? ' on' : ''), text: p.element ?? '·', 'aria-label': `look at ${p.element ?? 'this group'} alone` });
    g.addEventListener('click', () => { focusStroke = null; focusPart = focusPart === p.position ? null : p.position; drawLife(currentLife); });
    name.append(g);
    const also = el('td', { class: 'also' });
    const rel = p.element ? L.related?.[p.element] : null;
    if (rel?.kanji?.length) {
      for (const k of rel.kanji.slice(0, 10)) {
        const a = el('button', { type: 'button', class: 'kanji-link' + (k.written ? ' written' : ''), text: k.char, title: k.written ? 'written in Sumi' : 'not written in Sumi yet' });
        a.addEventListener('click', () => choose(k.char));
        also.append(a);
      }
      if (rel.total > 10) also.append(el('span', { class: 'muted', text: ` +${rel.total - 10}` }));
    }
    const dx = mean(p.position, 'dx'), dy = mean(p.position, 'dy'), sh = mean(p.position, 'shape');
    tb.append(el('tr', {}, name, el('td', { text: p.strokes.map(([a, b]) => (a === b ? `${a}` : `${a}–${b}`)).join(', ') }),
      el('td', { text: pct(mean(p.position, 'w')) }), el('td', { text: pct(mean(p.position, 'h')) }),
      el('td', { text: dx == null ? '–' : shift(dx, dy) }), el('td', { text: sh == null ? '–' : dist(sh) }), also));
    if (open.has(p.position)) for (const k of kids) row(k);
  };
  for (const p of L.parts.filter((q) => q.depth === 1)) row(p);
  t.append(tb);
  return el('div', {}, el('h3', { text: 'Each part against its parent' }), t,
    el('p', { class: 'legend', text: `Averaged over the ${ws.length} writings stacked above. Tap a part to look at it alone. Each part is measured inside the part that holds it (the top ones inside the whole kanji), so a part written too small shows once, where it is wrong, not again in every part inside it. Width and height are shares of the model's; "where" is how far its middle sits from the model's; "shape left over" is what remains once its own size and place are taken out. "Also in": other kanji with the part (bold: written in Sumi); tap one to go to it. Parts from KanjiVG, by the terrain.` }));
}

function chart(title, ws, value, fmt, ref, hollow = (w) => w.judge === 'trace') {
  const W = 360, H = 140, P = { l: 34, r: 8, t: 10, b: 18 };
  const vals = ws.map(value).filter(Number.isFinite);
  let lo = Math.min(...vals, ref ?? Infinity), hi = Math.max(...vals, ref ?? -Infinity);
  if (hi - lo < 1e-6) { lo -= 1; hi += 1; }
  const pad = (hi - lo) * 0.12; lo -= pad; hi += pad;
  const x = (i) => P.l + (ws.length === 1 ? 0 : (i / (ws.length - 1)) * (W - P.l - P.r));
  const y = (v) => P.t + (1 - (v - lo) / (hi - lo)) * (H - P.t - P.b);
  const s = svg('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img' });
  for (const v of [lo + pad, hi - pad]) {
    s.append(svg('line', { x1: P.l, x2: W - P.r, y1: y(v), y2: y(v), stroke: css('--line') }));
    const t = svg('text', { x: 2, y: y(v) + 3 }); t.textContent = fmt(v); s.append(t);
  }
  if (ref != null) s.append(svg('line', { x1: P.l, x2: W - P.r, y1: y(ref), y2: y(ref), stroke: css('--muted'), 'stroke-dasharray': '3 3' }));
  s.append(svg('polyline', { points: ws.map((w, i) => `${x(i)},${y(value(w))}`).join(' '), fill: 'none', stroke: css('--accent'), 'stroke-opacity': 0.5 }));
  ws.forEach((w, i) => {
    const traced = hollow(w);
    s.append(svg('circle', { cx: x(i), cy: y(value(w)), r: 3.2, fill: traced ? 'none' : css('--accent'), stroke: css('--accent') }));
  });
  return el('div', { class: 'chart' }, el('div', { class: 'muted', text: title }), s);
}

// ── start ────────────────────────────────────────────────────────────────────
(async () => {
  try {
    kanji = await getJSON('/admin/writing/data/kanji');
  } catch (e) {
    $('#list').replaceChildren(el('p', { class: 'muted', text: `Could not load the list: ${e.message}` }));
    return;
  }
  document.body.classList.toggle('no-notes', !notes);
  drawList();
  if (!chosen && kanji[0]) chosen = kanji[0].char;
  if (chosen) choose(chosen);
})();
