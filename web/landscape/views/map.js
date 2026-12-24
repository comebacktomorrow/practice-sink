// The map (LANDSCAPE-BUILD-BRIEF.md §2.1 and §2.2): every subject the subscription grants, at its
// place on one of the atlas's maps. Learnt items are dots that become their characters as the map
// is zoomed, placed like a map's labels (the most important first, never overlapping); items not
// yet learnt are rings. Over it: this week's errors (a glow where they landed, and arrows from the
// item asked to the item it was taken for), a colour, contour lines of a field smoothed over nearby
// learnt items (the "height"), and the atlas's regions, whose level follows the zoom.
//
// The map fills the window (David, 2026-09-29) and the controls float over it (2026-10-05, the notes
// plan's pass 3): a bar of tools (map | R K W, LV, burned | range filter | colour | settings), across
// the top or down the side; Progress along the bottom (what the answers draw, the window, and one
// scrubber over the learning history and the captured days); and the panel, with search at its top
// and what is selected (an item, a region) or the overview and the lists.
// Hovering a region previews it; clicking one focuses it; clicking inside the focused region goes
// up a level. Hovering an arrow or a line says what joins the two items.
//
// Ported from the prototype (viz/web/views/landscape.js). What changed: positions and regions are
// the atlas's (kanji-terrain T7), never computed here; a region is drawn from its members, never
// from its label circle (on `shape` a region can be several islands); hard and easy regions come
// from the sink's statistics and are marked only beyond chance.

import { edges, medianPercentile, stability, KINDS, KIND_OF, TYPE_LABEL, pairKey } from '../lib/model.js';
import { GRADES, healthAll } from '../lib/health.js';
import { regionCounts, srsGauge, oeMeter, axisMeters, gaugeKey } from './charts.js';
import { evidenceText } from '../lib/evidence.js';
import { itemCard, pairCard } from './card.js';
import { closeUp } from './closeup.js';
import { searchBox } from './search.js';
import { LISTS, listPane } from './lists.js';
import { section, wireSections } from './sections.js';
import { territories, traceRings } from '../lib/territory.js';
import { march } from '../lib/march.js';
import { landFor, weatherFor, cloudsImage, windFor, windAt, windSeed, weigher, WINDOWS, FALLS, FADES } from '../lib/weather.js';

export const MAPS = {
  meaning: 'items near each other in English',
  shape: 'linked by look and parts',
  graph: 'linked by any relation',
  curriculum: "WaniKani's order: a column per level",
};
const COLOURS = { none: 'none', srs: 'SRS stage', lifetime: 'lifetime difficulty', learnt: 'when learnt', type: 'item type' };
// The types, three switches (David, 2026-10-05): a badge each in WaniKani's colour with its letter.
const TYPE_KEYS = [['r', 'radical', 'R', 'radicals'], ['k', 'kanji', 'K', 'kanji'], ['w', 'word', 'W', 'words']];
// The items not learnt, named by the level they reach: learnt only (to your level), the next level, all 60.
const GHOSTS = { none: 'learnt only', next: 'and the next level, filled with a ring', all: 'and every level, beyond the next as rings' };
const GHOSTS_TITLE = { none: 'learnt items only', next: 'learnt items, and the next level filled with a ring', all: 'learnt items, and every level (beyond the next as rings)' };
const BURNED = { show: 'burned items shown', dim: 'burned items dimmed', hide: 'burned items hidden' };
/**
 * The range filter (David, 2026-10-05): what it filters by, its bounds, and how a bound is named.
 * `of(it)` is the item's value, or null when it has none (outside any narrowed span). JLPT is the old
 * four-level test (KANJIDIC2's), 4 the easiest; Jōyō grade 1 to 6, then S (secondary school) and
 * J (jinmeiyō, for names); frequency is the newspaper rank, "2500+" beyond the ranked.
 */
export const RANGES = {
  level: { short: 'Lv', label: 'WaniKani level', min: 1, max: 60, of: (it) => it.l, name: (x) => x },
  jlpt: { short: 'JLPT', label: 'JLPT (old)', min: 1, max: 4, of: (it) => (it.j ? 5 - it.j : null), name: (x) => 5 - x },
  joyo: { short: 'Jōyō', label: 'Jōyō grade', min: 1, max: 8, of: (it) => (it.g === null || it.g === undefined ? null : it.g <= 6 ? it.g : it.g === 8 ? 7 : 8), name: (x) => (x <= 6 ? x : x === 7 ? 'S' : 'J') },
  // In hundreds of the rank: a lower bound names the first rank of its hundred, an upper the last.
  freq: { short: 'Freq', label: 'Frequency', min: 1, max: 26, of: (it) => (it.f === null || it.f === undefined ? null : it.f === 0 ? 26 : Math.ceil(it.f / 100)), name: (x, side) => (x === 26 ? '2500+' : side === 'lo' ? (x - 1) * 100 + 1 : x * 100) },
  leech: { short: 'Leech', label: 'Leech score', min: 0, max: 5, of: (it) => (Number.isFinite(it.lx) ? Math.min(5, Math.floor(it.lx)) : null), name: (x) => (x === 5 ? '5+' : x) },
};
// Small icons, drawn in the current colour (16 × 16).
const svg = (body, view = '0 0 16 16', cls = 'i') => `<svg class="${cls}" viewBox="${view}" aria-hidden="true">${body}</svg>`;
const FLAME = 'M8 1.2c.6 2.4 4.6 4.3 4.6 8.2A4.6 4.6 0 0 1 3.4 9.4c0-2.2 1.3-3.3 2.2-4.6.3 1.4.9 2.2 1.9 2.4C7.2 5.2 7.3 3 8 1.2z';
export const ICON = {
  map: svg('<path d="M1.5 3.6L5.5 2l5 1.6 4-1.6v10.4l-4 1.6-5-1.6-4 1.6z" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/><path d="M5.5 2v10.4M10.5 3.6V14" stroke="currentColor" stroke-width="1.3"/>'),
  colour: svg('<circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M8 2a6 6 0 0 1 0 12z" fill="currentColor"/>'),
  settings: svg('<circle cx="8" cy="8" r="2.2" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M8 1.5v2.2M8 12.3v2.2M1.5 8h2.2M12.3 8h2.2M3.4 3.4l1.6 1.6M11 11l1.6 1.6M3.4 12.6L5 11M11 5l1.6-1.6" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/>'),
  glow: svg('<circle cx="8" cy="8" r="7" fill="currentColor" opacity=".15"/><circle cx="8" cy="8" r="4.6" fill="currentColor" opacity=".3"/><circle cx="8" cy="8" r="2.2" fill="currentColor"/>'),
  flows: svg('<path d="M2.5 12.5C4 6 8 3.5 12.5 4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><path d="M9.6 1.8l3.4 2.1-2.4 3.1" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>'),
  blink: svg('<circle cx="8" cy="8" r="2.2" fill="currentColor"/><path d="M4.3 4.3a5.2 5.2 0 0 0 0 7.4M11.7 4.3a5.2 5.2 0 0 1 0 7.4M2.2 2.2a8.2 8.2 0 0 0 0 11.6M13.8 2.2a8.2 8.2 0 0 1 0 11.6" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/>'),
  contours: svg('<path d="M8 1.8c3.8 0 6.2 2.3 6.2 5.6 0 3.6-2.9 6.8-6.6 6.8S1.8 11.8 1.8 8.4C1.8 4.6 4.4 1.8 8 1.8z" fill="none" stroke="currentColor" stroke-width="1.2"/><path d="M8.2 4.4c2.2 0 3.5 1.4 3.5 3.2 0 2-1.6 3.8-3.8 3.8S4.4 10 4.4 8.1C4.4 6 5.9 4.4 8.2 4.4z" fill="none" stroke="currentColor" stroke-width="1.2"/><circle cx="8" cy="7.9" r="1.2" fill="currentColor"/>'),
  clouds: svg('<path d="M4.4 12.6h7.4a2.9 2.9 0 0 0 .3-5.8 4 4 0 0 0-7.6-.8 3.3 3.3 0 0 0-.1 6.6z" fill="currentColor" opacity=".85"/>'),
  wind: svg('<path d="M1.5 6h8.3a2 2 0 1 0-2-2M1.5 10h11a2 2 0 1 1-2 2" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/>'),
  show: svg(`<path d="${FLAME}" fill="#e8590c"/>`),
  dim: svg(`<path d="${FLAME}" fill="#e8590c" opacity=".35"/>`),
  hide: svg(`<path d="${FLAME}" fill="none" stroke="currentColor" stroke-width="1.2"/><path d="M2.5 14L13.5 2" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/>`),
  play: svg('<path d="M4.5 2.5v11l9-5.5z" fill="currentColor"/>'),
  plus: svg('<path d="M8 3v10M3 8h10" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>'),
  minus: svg('<path d="M3 8h10" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>'),
  whole: svg('<path d="M2 5.5V2h3.5M10.5 2H14v3.5M14 10.5V14h-3.5M5.5 14H2v-3.5" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/><circle cx="8" cy="8" r="1.6" fill="currentColor"/>'),
};
// WaniKani's colours: for the item types and the SRS stages (apprentice, guru, master, enlightened, burned).
const TYPE_COLOUR = { radical: '#00a1f1', kanji: '#f100a1', vocabulary: '#a100f1', kana_vocabulary: '#a100f1' };
const SRS_COLOUR = [null, '#dd0093', '#dd0093', '#dd0093', '#dd0093', '#882d9e', '#882d9e', '#294ddb', '#0093dd', '#6b6b6b'];
// The starburst's kinds of link, when none are chosen: all but a shared part, which joins common
// parts (土, 口, 一) to a hundred others and drowns the rest.
const DEFAULT_KINDS = KINDS.map((k) => k.key).filter((k) => k !== 'parts');
// The zoom at which each level's names give way to the next one's (the UI pass may move these).
const LEVEL_ZOOM = [2.2, 5];
const views = new Map();      // zoom and pan per map, kept across redraws
const fields = new Map();     // contour lines per map, field and axis
const outlines = new Map();   // a region's outline, per map, level and region
const evidenceCache = new Map(); // the terrain's links between two items, by pair
const territoryCache = new Map(); // a map's territories and their paths, per terrain and map

/**
 * The map as territories (lib/territory.js): every piece of land given to its nearest subject's
 * regions, so a region's territory is exactly its children's, borders shared between levels. The
 * paths are built once, in map units, and only transformed as the map moves.
 */
function territoryFor(M, name) {
  const key = `${M.atlasMeta.terrain}|${name}`;
  if (territoryCache.has(key)) return territoryCache.get(key);
  const T = territories(M.maps[name]);
  const byRank = new Map();
  for (const ch of T.chains) {
    const p = byRank.get(ch.rank) ?? byRank.set(ch.rank, new Path2D()).get(ch.rank);
    traceRings(p, [ch.pts], null, ch.closed);
  }
  const fills = new Map();
  const out = {
    T, byRank,
    fill: (level, id) => {
      const k = `${level}|${id}`;
      if (!fills.has(k)) { const p = new Path2D(); traceRings(p, T.levels[level]?.fills.get(id) ?? []); fills.set(k, p); }
      return fills.get(k);
    },
  };
  territoryCache.set(key, out);
  return out;
}
let lastRegion = null;        // fly to a region only when it has just been chosen
let dayTimer = null;          // the day-by-day play

/**
 * The one scrubber (David, 2026-10-05: "learnt by" folded into the playhead): the whole learning
 * history from the first lesson, squeezed into its first 30% (bars: items learnt each month), then
 * the captured days, wide (bars: answers each day), with the window shaded before the playhead.
 * Dragging through the history moves only what had been learnt, on the canvas as it goes
 * (`preview`); letting go keeps it (`commit`). Inside the capture the answers follow the day.
 */
const SPLIT = 0.3;
function scrubber(el, label, { M, days, t0, dayIndex, asof, win, history, preview, commit }) {
  // Without the history (the default, David 2026-10-05), the captured days take the whole width.
  const split = history ? SPLIT : 0;
  const DAY = 864e5;
  // The capture's days are local days: their midnights, and dates named, in local time.
  const dms = (d) => Date.parse(`${d}T00:00:00`);
  const iso = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  const cap0 = days.length ? dms(days[0]) : Date.now();
  const hist = Math.max(DAY, cap0 - t0);
  const learntAt = [...M.learnt].map((id) => Date.parse(String(M.item(id).s))).filter(Number.isFinite).sort((a, b) => a - b);
  const learntBy = (ms) => { let lo = 0; let hi = learntAt.length; while (lo < hi) { const m = (lo + hi) >> 1; if (learntAt[m] <= ms) lo = m + 1; else hi = m; } return lo; };
  // Bars: learnt per month before the capture; answers per captured day.
  const months = [];
  for (let m = new Date(t0); m.getTime() < cap0; m = new Date(Date.UTC(m.getUTCFullYear(), m.getUTCMonth() + 1, 1))) {
    const a = Math.max(t0, Date.UTC(m.getUTCFullYear(), m.getUTCMonth(), 1)); const b = Math.min(cap0, Date.UTC(m.getUTCFullYear(), m.getUTCMonth() + 1, 1));
    months.push({ a, b, n: learntBy(b) - learntBy(a) });
  }
  const perDay = new Map();
  for (const a of M.answers) if (a.ctx === 'normal') perDay.set(a.day, (perDay.get(a.day) ?? 0) + a.n);
  el.innerHTML = `${history ? '<div class="part hist"></div>' : ''}<div class="part cap"></div><div class="base"></div>${history ? '<div class="brk"></div>' : ''}<div class="win"></div><div class="head"></div>`
    + (history ? `<span class="tick first">${new Date(t0).toLocaleDateString('en-AU', { month: 'short', year: 'numeric' })}</span>` : '')
    + `<span class="tick cap">${days.length ? `${new Date(cap0).toLocaleDateString('en-AU', { day: 'numeric', month: 'short' })} · the capture` : ''}</span>`;
  const bars = (box, list, of) => {
    const top = Math.max(1, ...list.map(of));
    for (const x of list) { const i = document.createElement('i'); i.style.height = `${Math.round((of(x) / top) * 100)}%`; box.append(i); }
  };
  if (history) bars(el.querySelector('.hist'), months, (m) => m.n);
  bars(el.querySelector('.cap'), days, (d) => perDay.get(d) ?? 0);
  if (history) {
    el.querySelector('.hist').style.width = `${split * 100 - 0.6}%`;
    el.querySelector('.brk').style.left = `${split * 100}%`;
  }
  el.querySelector('.cap').style.left = `${history ? split * 100 + 0.6 : 0}%`;
  el.querySelector('.tick.cap').style.left = `${history ? split * 100 + 0.6 : 0}%`;
  const dayW = (1 - split) / Math.max(1, days.length);
  const at = (u) => (u < split ? { date: iso(t0 + (u / split) * (hist - DAY)) } : { day: Math.min(days.length - 1, Math.max(0, Math.floor((u - split) / dayW))) });
  const uOf = (p) => (p.date !== undefined ? split * Math.min(1, (dms(p.date) - t0) / Math.max(DAY, hist - DAY)) : split + (p.day + 1) * dayW);
  const winLabel = win === 'srs' ? 'SRS pace' : `${win} day${win === '1' ? '' : 's'}`;
  const show = (p) => {
    const u = uOf(p);
    el.querySelector('.head').style.left = `${u * 100}%`;
    const w = el.querySelector('.win');
    w.hidden = p.date !== undefined;
    if (p.day !== undefined) {
      const n = win === 'srs' ? days.length : Number(win);
      const from = Math.max(0, p.day - n + 1);
      w.style.left = `${(split + from * dayW) * 100}%`;
      w.style.width = `${(p.day + 1 - from) * dayW * 100}%`;
      w.classList.toggle('srs', win === 'srs');
    }
    const cut = p.date !== undefined ? dms(p.date) + DAY - 1 : dms(days[p.day]) + DAY - 1;
    const date = p.date ?? days[p.day];
    label.innerHTML = p.date !== undefined
      ? `<b>${new Date(cut).toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric' })}</b><br><span class="muted">${learntBy(cut).toLocaleString()} learnt · before the capture</span>`
      : `<b>to ${new Date(cut).toLocaleDateString('en-AU', { day: 'numeric', month: 'short' })}</b><br><span class="muted">${learntBy(cut).toLocaleString()} learnt · ${winLabel}</span>`;
    return { cut, date };
  };
  const now = asof ? { date: asof } : { day: dayIndex };
  show(now);
  // A slider for the keyboard (critique, 2026-10-05): a day at a time, a week (in the capture) or a
  // month (before it) with Shift, Home and End to the first lesson (or the capture's first day) and
  // the latest day.
  el.dataset.scrub = '';
  el.tabIndex = 0;
  el.setAttribute('role', 'slider');
  el.setAttribute('aria-label', 'Time: drag, or use the arrow keys');
  el.setAttribute('aria-valuemin', '0');
  el.setAttribute('aria-valuemax', '100');
  el.setAttribute('aria-valuenow', String(Math.round(uOf(now) * 100)));
  el.setAttribute('aria-valuetext', label.innerText.replace(/\s*\n\s*/g, ', '));
  const last = days.length - 1;
  // Inside the capture a step is one of its days (the days with answers); before it, a calendar day.
  const stepDays = (p, n) => {
    if (p.day !== undefined) {
      const d = p.day + n;
      return d >= 0 || !history ? { day: Math.max(0, Math.min(last, d)) } : { date: iso(Math.max(t0, cap0 + d * DAY)) };
    }
    const ms = dms(p.date) + n * DAY;
    return ms >= cap0 ? { day: 0 } : { date: iso(Math.max(t0, ms)) };
  };
  el.onkeydown = (e) => {
    if (!days.length) return;
    const back = e.key === 'ArrowLeft' || e.key === 'ArrowDown';
    const big = (p) => (p.day !== undefined ? 7 : 30);
    let p = null;
    if (back || e.key === 'ArrowRight' || e.key === 'ArrowUp') p = stepDays(now, (back ? -1 : 1) * (e.shiftKey ? big(now) : 1));
    else if (e.key === 'PageDown' || e.key === 'PageUp') p = stepDays(now, (e.key === 'PageDown' ? -1 : 1) * 30);
    else if (e.key === 'Home') p = history ? { date: iso(t0) } : { day: 0 };
    else if (e.key === 'End') p = { day: last };
    if (!p) return;
    e.preventDefault();
    commit(p.date !== undefined ? { asof: p.date, day: '' } : { asof: '', day: p.day === last ? '' : p.day });
  };
  const cutIso = (p, cut) => (p.day !== undefined && p.day === days.length - 1 ? null : new Date(cut).toISOString());
  el.onpointerdown = (e) => {
    e.preventDefault();
    el.setPointerCapture(e.pointerId);
    let p = now;
    const move = (ev) => {
      const r = el.getBoundingClientRect();
      p = at(Math.max(0, Math.min(1, (ev.clientX - r.left) / r.width)));
      const { cut } = show(p);
      preview(cutIso(p, cut), p.date !== undefined);
    };
    move(e);
    el.onpointermove = move;
    el.onpointerup = () => {
      el.onpointermove = null;
      commit(p.date !== undefined ? { asof: p.date, day: '' } : { asof: '', day: p.day === days.length - 1 ? '' : p.day });
    };
  };
  return {
    /** Through the history on the canvas (about four seconds), then `then()`. */
    play(then) {
      const start = performance.now();
      const step = (t) => {
        if (!el.isConnected) return;
        const u = Math.min(split - 1e-6, ((t - start) / 4000) * split);
        const p = at(u);
        const { cut } = show(p);
        preview(new Date(cut).toISOString(), true);
        if (u < split - 1e-5) requestAnimationFrame(step); else then();
      };
      requestAnimationFrame(step);
    },
  };
}

/**
 * The range filter's two handles on one track, across or down (down: the upper bound on top). They
 * move with the pointer or the arrow keys and say their bound as they go; `done(lo, hi)` once let go.
 */
function rangeControl(el, R, [lo0, hi0], down, done) {
  const track = el.querySelector('[data-track]');
  const fill = el.querySelector('.fill');
  const knob = { lo: el.querySelector('[data-k="lo"]'), hi: el.querySelector('[data-k="hi"]') };
  let span = [lo0, hi0];
  const f = (x) => ((x - R.min) / (R.max - R.min)) * 100;
  const show = () => {
    const [a, b] = span;
    if (down) {
      knob.lo.style.top = `${100 - f(a)}%`; knob.hi.style.top = `${100 - f(b)}%`;
      fill.style.top = `${100 - f(b)}%`; fill.style.height = `${f(b) - f(a)}%`;
    } else {
      knob.lo.style.left = `${f(a)}%`; knob.hi.style.left = `${f(b)}%`;
      fill.style.left = `${f(a)}%`; fill.style.width = `${f(b) - f(a)}%`;
    }
    el.querySelector('[data-lo]').textContent = R.name(a, 'lo');
    el.querySelector('[data-hi]').textContent = R.name(b, 'hi');
    knob.lo.setAttribute('aria-valuenow', a); knob.hi.setAttribute('aria-valuenow', b);
    for (const [k, v, end] of [[knob.lo, a, 'lo'], [knob.hi, b, 'hi']]) {
      k.setAttribute('aria-valuemin', R.min); k.setAttribute('aria-valuemax', R.max); k.setAttribute('aria-valuetext', `${R.label} ${R.name(v, end)}`);
    }
  };
  show();
  const put = (which, v) => {
    v = Math.max(R.min, Math.min(R.max, v));
    span = which === 'lo' ? [Math.min(v, span[1]), span[1]] : [span[0], Math.max(v, span[0])];
    show();
  };
  for (const [which, k] of Object.entries(knob)) {
    k.onpointerdown = (e) => {
      e.preventDefault();
      k.setPointerCapture(e.pointerId);
      k.onpointermove = (ev) => {
        const r = track.getBoundingClientRect();
        const u = down ? 1 - (ev.clientY - r.top) / r.height : (ev.clientX - r.left) / r.width;
        put(which, Math.round(R.min + Math.max(0, Math.min(1, u)) * (R.max - R.min)));
      };
      k.onpointerup = () => { k.onpointermove = null; done(...span); };
    };
    k.onkeydown = (e) => {
      const step = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[e.key];
      if (!step) return;
      e.preventDefault();
      put(which, span[which === 'lo' ? 0 : 1] + step);
      done(...span);
    };
  }
}

/** The level whose names show at zoom `k`: the coarsest published first, then finer. */
export function levelForZoom(levels, k) {
  const i = k < LEVEL_ZOOM[0] ? 0 : k < LEVEL_ZOOM[1] ? 1 : 2;
  const list = levels.map((l) => l.level);
  // `shape` has no broad level: its whole-map names are the middle level's.
  const want = [1, 2, 3][i];
  return list.includes(want) ? want : list.find((l) => l >= want) ?? list.at(-1);
}

/** The kinds of link the starburst draws, from the state (`kinds`: a comma list, empty for the default). */
export function kindsOn(state) {
  if (!state.kinds) return new Set(DEFAULT_KINDS);
  if (state.kinds === '-') return new Set();
  return new Set(state.kinds.split(',').filter((k) => KINDS.some((x) => x.key === k)));
}

export function render(root, ctx) {
  const { M, state, esc, stats } = ctx;
  const name = MAPS[state.map] && M.maps[state.map] ? state.map : 'meaning';
  const map = M.maps[name];
  const colour = COLOURS[state.colour] ? state.colour : 'none';
  // Contour lines are a switch in Progress; what they are of, a setting.
  // Contour lines are of lifetime difficulty only (David, 2026-10-05: crowding and the window's
  // errors dropped), a switch in Progress.
  const height = state.contours === '0' ? 'none' : 'difficulty';
  const types = new Set([...(state.types ?? 'rkw')].filter((c) => 'rkw'.includes(c)));
  const ghosts = GHOSTS[state.ghosts] ? state.ghosts : 'next';
  const burned = BURNED[state.burned] ? state.burned : 'show';
  const axis = state.axis === 'reading' ? 'reading' : 'meaning';
  const week = state.glow !== '0';
  const blink = state.blink === '1';
  const flows = state.flows !== '0';
  const land = state.land === 'relief' ? 'relief' : '';
  // Clouds only (David, 2026-10-05: the isobars and the hex grid are gone).
  const wxKind = state.wx === 'clouds' ? 'clouds' : '';
  const windOn = state.wind === '1';
  const kinds = kindsOn(state);
  const pinned = map.levels.some((l) => String(l.level) === state.level) ? Number(state.level) : null;
  const focusRegion = state.region !== '' && map.regionById.has(Number(state.region)) ? Number(state.region) : null;
  const lifetime = stats?.lifetime?.axes?.[axis]?.maps?.[name] ?? null;
  const beyondAt = (mapName, level, r) => stats?.lifetime?.axes?.[axis]?.maps?.[mapName]?.levels?.find((l) => l.level === level)?.regions?.[r]?.beyond ?? null;

  // ---- Items and where they are ----------------------------------------------------------------
  const level = M.meta.level;
  const typeOk = (t) => types.has(t === 'radical' ? 'r' : t === 'kanji' ? 'k' : 'w');
  // The range filter: items outside the span (or with no value once it is narrowed) fade.
  const R = RANGES[state.rk] ? RANGES[state.rk] : RANGES.level;
  const rk = RANGES[state.rk] ? state.rk : 'level';
  const bound = (v, d) => { const n = Number(v); return v === '' || !Number.isFinite(n) ? d : Math.max(R.min, Math.min(R.max, Math.round(n))); };
  const lo = Math.min(bound(state.rlo, R.min), bound(state.rhi, R.max));
  const hi = Math.max(bound(state.rlo, R.min), bound(state.rhi, R.max));
  const narrowed = lo > R.min || hi < R.max;
  const outside = (it) => { if (!narrowed) return false; const v = R.of(it); return v === null || v < lo || v > hi; };
  const isBurned = (it) => it.st === 9;
  const ghostOk = (it) => ghosts === 'all' || (ghosts === 'next' && it.l >= level && it.l <= level + 1);
  /** Whether an item is drawn under the Items menu, and if not, why not. */
  const hiddenWhy = (id) => {
    const it = M.item(id);
    if (!typeOk(it.t)) return 'type';
    if (M.learnt.has(id)) return burned === 'hide' && isBurned(it) ? 'burned' : null;
    return ghostOk(it) ? null : 'ghost';
  };
  const all = [];
  for (const [id, i] of M.index) {
    const it = M.item(id);
    if (!it || map.x[i] === null || hiddenWhy(id)) continue;
    const learnt = M.learnt.has(id);
    all.push({ id, x: map.x[i], y: map.y[i], it, learnt, faint: burned === 'dim' && learnt && isBurned(it), out: outside(it) });
  }
  const posLearnt = new Map(all.filter((p) => p.learnt).map((p) => [p.id, [p.x, p.y]]));
  const byId = new Map(all.map((p) => [p.id, p]));
  const within = (r, target) => { for (let x = r; x; x = x.parent === null ? null : map.regionById.get(x.parent)) if (x.id === target) return true; return false; };
  const inFocus = focusRegion === null ? null : (() => {
    const r = map.regionById.get(focusRegion);
    const at = map.regionAt.get(r.level);
    return (id) => at.get(id) === focusRegion;
  })();

  // ---- This week, or a window of it --------------------------------------------------------------
  const days = M.days;
  const win = WINDOWS[state.win] ? state.win : '7';
  const dayIndex = state.day === '' || state.day === undefined ? days.length - 1 : Math.max(0, Math.min(days.length - 1, Number(state.day)));
  // One window for the glow, the arrows, the weather and the region counts: the last days to the
  // playhead, or each item at its SRS pace. An answer's weight is 1 inside a window of days, and on
  // the SRS pace halves with each interval of its item's stage.
  const playhead = days[dayIndex] ?? '';
  // The one scrubber (David, 2026-10-05): before the capture's first day it moves only what had
  // been learnt by then (`asof`), and there are no answers to draw.
  const asof = /^\d{4}-\d{2}-\d{2}$/.test(state.asof) && days.length && state.asof < days[0] ? state.asof : '';
  const quiet = Boolean(asof);
  const fall = FALLS[state.fall] ? state.fall : 'leech';
  const fade = FADES[state.fade] ? state.fade : '1';
  const weigh = weigher(M, { win, playhead, fall, fade });
  const weightAt = (day, id, ax, enc) => weigh.wrong(day, id, ax, enc);
  const list = quiet ? [] : ctx.list.filter((c) => weightAt(c.day, c.s, c.ax, c.enc) > 0.05);
  const answersInWindow = quiet ? [] : M.answers.filter((a) => weigh.seen(a.day, a.s, a.ax) > 0.05);
  const allEdges = edges(list).filter((e) => byId.has(e.a) && byId.has(e.b));
  // Each arrow's weight: its encounters, each at its weight in the window.
  for (const e of allEdges) {
    const byEnc = new Map();
    for (const c of e.list) { const k = c.enc ?? c.at; byEnc.set(k, Math.max(byEnc.get(k) ?? 0, weightAt(c.day, c.s, c.ax, c.enc))); }
    e.w = [...byEnc.values()].reduce((x, y) => x + y, 0);
  }
  const pts = [...posLearnt.values()];
  for (const e of allEdges) {
    const a = posLearnt.get(e.a);
    const b = posLearnt.get(e.b);
    if (!a || !b) { e.pct = null; continue; }
    const d = (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2;
    let closer = 0;
    for (const p of pts) if ((a[0] - p[0]) ** 2 + (a[1] - p[1]) ** 2 < d) closer += 1;
    e.pct = closer / (pts.length - 1);
  }
  const es = state.len === 'short' ? allEdges.filter((e) => e.pct !== null && e.pct <= 0.1)
    : state.len === 'long' ? allEdges.filter((e) => e.pct !== null && e.pct > 0.1) : allEdges;
  const wrongBy = new Map();
  for (const c of list) {
    const w = wrongBy.get(c.s) ?? { meaning: 0, reading: 0 };
    w[c.ax] += weightAt(c.day, c.s, c.ax, c.enc);
    wrongBy.set(c.s, w);
  }
  const incoming = new Map();
  for (const e of es) (incoming.get(e.b) ?? incoming.set(e.b, new Set()).get(e.b)).add(e.a);
  const involved = new Set(es.flatMap((e) => [e.a, e.b]));
  // Today's mistakes (the playhead's day), to blink (David, 2026-10-05: "to make it easy to
  // identify mistakes that have happened today").
  const today = blink && !quiet ? new Set(ctx.list.filter((c) => c.day === playhead && byId.has(c.s)).map((c) => c.s)) : null;
  const focus = Number(state.item) || null;

  // ---- Colour and label priority -----------------------------------------------------------------
  const starts = [...M.learnt].map((id) => String(M.item(id).s)).sort();
  const t0 = Date.parse(starts[0]);
  const t1 = Date.parse(starts.at(-1));
  const residual = (id) => M.item(id)?.life?.[axis]?.[3];
  // The same over the land as without it (David, 2026-10-05: the relief dimmed the items).
  const grey = 'rgba(150,150,150,.55)';
  const dotColour = (p) => {
    if (!p.learnt) return null;
    if (colour === 'lifetime') {
      const r = residual(p.id);
      if (r === undefined) return 'rgba(140,140,140,.5)';
      const t = Math.max(-1, Math.min(1, r / 1.2));
      return difficultyHsla(t, (0.45 + 0.55 * Math.abs(t)).toFixed(2));
    }
    if (colour === 'learnt') {
      const t = (Date.parse(p.it.s) - t0) / Math.max(1, t1 - t0);
      return `hsl(${Math.round(265 - 215 * t)},62%,${Math.round(50 + 12 * t)}%)`;
    }
    if (colour === 'type') return TYPE_COLOUR[p.it.t] ?? grey;
    if (colour === 'srs') return SRS_COLOUR[p.it.st] ?? grey;
    // None: grey, with the items in this week's errors dark when their glow is on.
    return week && involved.has(p.id) ? null : grey;
  };
  // The starburst: the selected item's learnt neighbours, drawn in the kinds chosen, each line as
  // strong as the number of relation types that join the two.
  const links = focus && byId.has(focus)
    ? M.neighbours(focus).filter((n) => byId.has(n.id) && M.learnt.has(n.id))
      .map((n) => {
        const ks = new Set(n.types.map((t) => M.kindOf(t, focus, n.id)));
        const shown = KINDS.map((k) => k.key).filter((k) => ks.has(k) && kinds.has(k));
        return { id: n.id, kind: shown[0] ?? [...ks][0], kinds: ks, drawn: shown.length > 0, strength: n.types.length };
      })
    : [];
  // With an item selected, what it is connected to: drawn links and anything it was confused
  // with either way. Everything else fades and does not answer the pointer.
  const connected = focus && byId.has(focus)
    ? new Set([focus, ...links.filter((l) => l.drawn).map((l) => l.id), ...allEdges.filter((e) => e.a === focus || e.b === focus).flatMap((e) => [e.a, e.b])])
    : null;
  const priority = (p) => {
    if (p.id === focus) return 1e9;
    if (connected) return connected.has(p.id) ? 5e8 + (involved.has(p.id) ? 1e6 : 0) - p.it.c.length : 1;
    if (week && involved.has(p.id)) return 1e8 + (incoming.get(p.id)?.size ?? 0) * 1e6 + (wrongBy.get(p.id)?.meaning ?? 0) + (wrongBy.get(p.id)?.reading ?? 0);
    if (inFocus && inFocus(p.id)) return 1e7 + Math.abs(residual(p.id) ?? 0) * 1e4;
    if (!p.learnt) return 10 - p.it.c.length;
    if (p.faint) return 1e3 - p.it.c.length;
    if (colour === 'lifetime') return 1e5 + Math.abs(residual(p.id) ?? 0) * 1e4;
    return 1e5 - p.it.c.length * 100 - p.it.l;
  };
  for (const p of all) { p.col = dotColour(p); p.pri = priority(p); }
  const labelOrder = [...all].sort((a, b) => b.pri - a.pri);

  // ---- The field for contour lines ("height") ------------------------------------------------------
  const contours = height === 'none' ? null : contourSet(`${M.meta.stamp}|${name}|${axis}|${types}|${ghosts}|${burned}`,
    () => difficultyField(all, axis));

  // ---- The land and the weather (lib/weather.js) ------------------------------------------------------
  const css0 = getComputedStyle(document.documentElement);
  const tok = (n) => css0.getPropertyValue(n).trim();
  const landLayer = land ? landFor(M, name, rgbOf(tok('--panel'))) : null;
  const wxAxes = state.axis === 'both' ? ['meaning', 'reading'] : [axis];
  const wxAt = { day: playhead, weigh, axes: wxAxes };
  const rgb = { meaning: rgbOf(tok('--meaning')), reading: rgbOf(tok('--reading')) };
  const weather = wxKind && days.length && !quiet ? {
    kind: wxKind, axes: wxAxes, rgb, key: `${wxKind}|${M.meta.stamp}|${name}|${wxAt.day}|${weigh.key}|${wxAxes}`,
    field: weatherFor(M, name, wxAt),
  } : null;
  const wind = windOn && days.length && !quiet ? windFor(M, name, ctx.list, wxAt) : null;

  // ---- A region, counted over every subject in it, drawn or not ------------------------------------
  const regionInfo = (id) => {
    const r = map.regionById.get(id);
    const at = map.regionAt.get(r.level);
    const out = { r, learnt: [], coming: [], hidden: { learnt: 0, burned: 0, ghost: 0, type: 0 }, comingHidden: [] };
    for (const [sid] of M.index) {
      if (at.get(sid) !== id) continue;
      const why = hiddenWhy(sid);
      const it = M.item(sid);
      if (M.learnt.has(sid)) {
        if (why) { out.hidden.learnt += 1; out.hidden[why] += 1; } else out.learnt.push({ id: sid, it });
      } else if (why) { out.hidden[why] += 1; out.comingHidden.push({ id: sid, it }); } else out.coming.push({ id: sid, it });
    }
    const inRegion = new Set(out.learnt.map((p) => p.id));
    const answers = answersInWindow.filter((a) => a.ax === axis && a.ctx === 'normal' && (a.o === 'ok' || a.o === 'wrong') && inRegion.has(a.s));
    out.answered = answers.reduce((s, a) => s + a.n, 0);
    out.wrong = answers.filter((a) => a.o === 'wrong').reduce((s, a) => s + a.n, 0);
    const lv = lifetime?.levels?.find((l) => l.level === r.level);
    out.lv = lv;
    out.oe = lv?.regions?.[id] ?? null;
    out.levelName = map.levels.find((l) => l.level === r.level)?.name ?? r.level;
    const counted = regionCounts(M, map);
    out.counts = counted.get(id) ?? null;
    out.all = counted.get('all');
    return out;
  };

  // ---- The bar of tools (David, 2026-10-05): map | R K W, LV, burned | filter | colour | settings ----
  const opt = (key, options, current, notes = {}) => Object.entries(options)
    .map(([k, v]) => `<button type="button" class="opt" data-k="${key}" data-v="${k}" aria-pressed="${k === current}">${esc(v)}${notes[k] ? `<small>${esc(notes[k])}</small>` : ''}</button>`).join('');
  const seg = (key, options, current) => `<div class="seg">${Object.entries(options)
    .map(([k, v]) => `<button type="button" data-k="${key}" data-v="${k}" aria-pressed="${k === current}">${esc(v)}</button>`).join('')}</div>`;
  const dd = (id, summary, body, title, cls = '') => `<details class="dd ${cls}" id="${id}"><summary class="ib" title="${esc(title)}">${summary}</summary><div class="dd-pop">${body}</div></details>`;
  const levelNames = Object.fromEntries(map.levels.map((l) => [String(l.level), l.name]));
  const mapNames = Object.fromEntries(Object.keys(MAPS).filter((k) => M.maps[k]).map((k) => [k, k]));
  const vertical = state.layout === 'v';
  const lvState = ghosts === 'none' ? String(level) : ghosts === 'next' ? '+1' : '60';
  const rangeHtml = (() => {
    const sel = `<select data-rk aria-label="Filter by" title="Only items within the span; the rest fade">${Object.entries(RANGES)
      .map(([k, r]) => `<option value="${k}"${k === rk ? ' selected' : ''}>${esc(vertical ? r.short : r.label)}</option>`).join('')}</select>`;
    const track = '<span class="track" data-track><span class="rail"></span><span class="fill"></span><span class="knob" data-k="lo" tabindex="0" role="slider" aria-label="Lower bound"></span><span class="knob" data-k="hi" tabindex="0" role="slider" aria-label="Upper bound"></span></span>';
    return vertical ? `<span class="range v${narrowed ? ' on' : ''}">${sel}<span class="b" data-hi></span>${track}<span class="b" data-lo></span></span>`
      : `<span class="range h${narrowed ? ' on' : ''}">${sel}<span class="b" data-lo></span>${track}<span class="b" data-hi></span></span>`;
  })();
  // Settings in four tabs (David, 2026-10-05: "needs a UI pass"), each a column of labelled rows.
  const STABS = { map: 'Map', answers: 'Answers', view: 'View', about: 'About' };
  const stab = STABS[state.stab] ? state.stab : 'map';
  const row = (label, control, note = '') => `<div class="set-row"><span class="set-l">${label}</span><div class="set-c">${control}${note ? `<p class="set-note">${note}</p>` : ''}</div></div>`;
  const SETTINGS = {
    map: () => [
      row('Regions', seg('regions', { 1: 'shown', 0: 'hidden' }, state.regions === '0' ? '0' : '1')),
      row('Drawn as', seg('rstyle', { outline: 'outlines', territory: 'territories' }, state.rstyle === 'territory' ? 'territory' : 'outline')),
      row('Names of', seg('level', { '': 'the zoom', ...levelNames }, pinned === null ? '' : String(pinned))),
      row('Land', seg('land', { relief: 'crowded English, as relief', '': 'none' }, land)),
      row('Wind', seg('wind', { 1: 'confusions as a flow', '': 'off' }, windOn ? '1' : '')),
    ],
    answers: () => [
      row('Counted', `${seg('prov', { acc: 'accounted', match: '+ exact', lab: '+ labels' }, state.prov)}
        <label class="check"><input type="checkbox" data-check="clean"${state.clean === '1' ? ' checked' : ''}> clean recall only</label>
        <label class="check"><input type="checkbox" data-check="drop"${state.drop === '1' ? ' checked' : ''}> ${esc(ctx.dropLabel)}</label>`),
      row('Arrows', seg('len', { '': 'all', short: 'short only', long: 'long only' }, state.len),
        'Short arrows shrink to nothing and long ones cross the map, so the eye weighs the long one-offs most.'),
      '<h4 class="set-h">At SRS pace</h4>',
      row('Each correct review', seg('fall', FALLS, state.fall || 'leech')),
      row('Time halves it over', seg('fade', FADES, state.fade || '1')),
    ],
    view: () => [
      row('Theme', seg('theme', { auto: 'auto', light: 'light', dark: 'dark' }, state.theme || 'auto')),
      row('Controls', seg('layout', { h: 'horizontal', v: 'vertical' }, vertical ? 'v' : 'h')),
      vertical ? '' : row('Labels', seg('labels', { compact: 'compact', words: 'words' }, state.labels === 'words' ? 'words' : 'compact')),
      row('Timeline', seg('hist', { '': 'the capture only', 1: 'from the first lesson' }, state.hist === '1' ? '1' : ''),
        'From the first lesson, the history of what was learnt comes first on the scrubber.'),
    ],
    about: () => [`<p class="set-about">${esc(ctx.dataline)}</p>`, '<p class="small"><a href="/admin">The sink\'s admin page</a></p>'],
  };
  const settings = `<div class="set-tabs" role="tablist">${Object.entries(STABS).map(([k, v]) => `<button type="button" role="tab" data-k="stab" data-v="${k}" aria-selected="${k === stab}">${v}</button>`).join('')}</div>
    <div class="set-body" role="tabpanel">${SETTINGS[stab]().join('')}</div>`;
  ctx.bar.classList.toggle('vertical', vertical);
  ctx.bar.innerHTML = [
    dd('mapMenu', `${ICON.map}<span class="word">${esc(name)}</span><span class="caret">▾</span>`, opt('map', mapNames, name, MAPS), `The map: ${name}`),
    '<span class="sep"></span>',
    ...TYPE_KEYS.map(([k, t, letter, word]) => `<button type="button" class="ib type t-${t}" data-type="${k}" aria-pressed="${types.has(k)}" title="${word}"><span class="letter">${letter}</span><span class="word">${word}</span></button>`),
    `<button type="button" class="ib cycle lv" data-cycle="ghosts" title="Shown: ${esc(GHOSTS_TITLE[ghosts])} (click for the next)"><span class="lvl">LV</span><span class="state">${lvState}</span></button>`,
    `<button type="button" class="ib cycle" data-cycle="burned" title="${esc(BURNED[burned])} (click for the next)">${ICON[burned]}</button>`,
    '<span class="sep"></span>',
    rangeHtml,
    '<span class="sep"></span>',
    dd('colourMenu', `${ICON.colour}<span class="word">${esc(colour === 'none' ? 'colour' : COLOURS[colour])}</span><span class="caret">▾</span>`,
      `<h4>Colour the dots by</h4>${opt('colour', COLOURS, colour)}`, `Colour the dots: ${COLOURS[colour]}`),
    dd('settingsMenu', ICON.settings, settings, 'Settings', 'dd-wide'),
  ].join('');
  for (const b of ctx.bar.querySelectorAll('button[data-k]')) b.onclick = () => ctx.set({ [b.dataset.k]: b.dataset.v });
  for (const c of ctx.bar.querySelectorAll('input[data-check]')) c.onchange = () => ctx.set({ [c.dataset.check]: c.checked ? '1' : '0' });
  for (const b of ctx.bar.querySelectorAll('[data-type]')) {
    b.onclick = () => {
      const next = new Set(types);
      if (next.has(b.dataset.type)) next.delete(b.dataset.type); else next.add(b.dataset.type);
      ctx.set({ types: 'rkw'.split('').filter((c) => next.has(c)).join('') || '-' });
    };
  }
  const CYCLES = { ghosts: ['none', 'next', 'all'], burned: ['show', 'dim', 'hide'] };
  for (const b of ctx.bar.querySelectorAll('[data-cycle]')) {
    b.onclick = () => { const order = CYCLES[b.dataset.cycle]; const now = b.dataset.cycle === 'ghosts' ? ghosts : burned; ctx.set({ [b.dataset.cycle]: order[(order.indexOf(now) + 1) % order.length] }); };
  }
  ctx.bar.querySelector('select[data-rk]').onchange = (e) => ctx.set({ rk: e.target.value, rlo: '', rhi: '' });
  rangeControl(ctx.bar.querySelector('.range'), R, [lo, hi], vertical, (a, b) => ctx.set({ rlo: a === R.min ? '' : a, rhi: b === R.max ? '' : b }));
  ctx.menus(ctx.bar);

  // ---- The stage: the map, the starburst's filter and the panel ---------------------------------------
  const stage = document.createElement('div');
  stage.className = 'stage';
  stage.innerHTML = '<canvas data-map tabindex="0" role="application" aria-roledescription="map" aria-label="The map. Plus and minus zoom, the arrow keys move it, 0 shows the whole map; search finds an item."></canvas>';
  root.append(stage);
  // The panel: search on top, then what is selected, or the overview and the lists. A list is wide.
  const pane = focus || focusRegion !== null ? null : (LISTS[state.pane] ? state.pane : 'map');
  const wide = state.panel === 'wide' || (pane && pane !== 'map' && state.panel !== 'narrow');
  const overlay = document.createElement('aside');
  overlay.className = `overlay${state.panel === 'min' ? ' min' : wide ? ' wide' : ''}`;
  overlay.innerHTML = '<div class="ov-search"></div><div class="ov-head"><div class="ov-crumbs"></div><div class="ov-tools"></div></div><div class="ov-body"></div>';
  stage.append(overlay);

  /** A kind of link on or off in the starburst (the strip, and the lens's sectors). */
  const toggleKind = (k) => {
    const next = new Set(kinds);
    if (next.has(k)) next.delete(k); else next.add(k);
    const s = KINDS.map((x) => x.key).filter((x) => next.has(x));
    ctx.set({ kinds: s.length ? (s.join(',') === DEFAULT_KINDS.join(',') ? '' : s.join(',')) : '-' });
  };
  if (focus && byId.has(focus)) {
    const counts = new Map(KINDS.map((k) => [k.key, 0]));
    for (const l of links) for (const k of l.kinds) counts.set(k, counts.get(k) + 1);
    const strip = document.createElement('div');
    strip.className = 'kinds';
    strip.innerHTML = `<span class="kl">Lines:</span>${KINDS.filter((k) => counts.get(k.key)).map((k) => `<button type="button" class="k-${k.key}" data-kind="${k.key}" aria-pressed="${kinds.has(k.key)}"><span>${esc(k.label)} ${counts.get(k.key)}</span></button>`).join('')}
      <button type="button" data-kind="*" class="k-none" aria-pressed="false"><span>all</span></button><button type="button" data-kind="-" class="k-none" aria-pressed="false"><span>none</span></button>`;
    for (const b of strip.querySelectorAll('button')) {
      b.onclick = () => {
        const k = b.dataset.kind;
        if (k === '*') return ctx.set({ kinds: KINDS.map((x) => x.key).join(',') });
        if (k === '-') return ctx.set({ kinds: '-' });
        return toggleKind(k);
      };
    }
    stage.append(strip);
  }

  // ---- The map ---------------------------------------------------------------------------------------
  const tip = (id, el) => itemCard(el, id, { M, mapName: name, beyond: beyondAt });
  const pairTip = (a, b, el, redraw) => {
    const key = pairKey(a, b);
    const e = allEdges.find((x) => x.a === a && x.b === b) ?? edges(ctx.list).find((x) => x.a === a && x.b === b) ?? null;
    const ev = evidenceCache.get(key);
    pairCard(el, a, b, { M, e, evidence: ev ?? null });
    if (ev === undefined) {
      evidenceCache.set(key, null);
      ctx.pairEvidence(a, b).then((rows) => {
        evidenceCache.set(key, rows.map((r) => ({ kind: KIND_OF[r.type] === 'parts' && r.type === 'has_component' ? M.kindOf(r.type, a, b) : KIND_OF[r.type], label: TYPE_LABEL[r.type] ?? r.type, text: evidenceText(r, M) })));
        redraw();
      }).catch(() => { evidenceCache.delete(key); });
    }
  };
  const regionTip = (id, el, hint) => {
    const info = regionInfo(id);
    el.innerHTML = regionTipHtml(ctx, info, hint);
  };
  // On a wide screen the overlay covers the map's right side, so the map centres in what is left.
  const padRight = () => (window.innerWidth > 700 && state.panel !== 'min' ? overlay.offsetWidth + 20 : 0);
  const mapCanvas = new MapCanvas(stage.querySelector('canvas'), {
    M, links, connected, key: name, map, items: all, labelOrder, es, wrongBy, incoming, focus, week, contours, involved,
    pinned, focusRegion, inFocus, flows, today, quiet, asOf: quiet ? new Date(`${asof}T23:59:59`).toISOString() : dayIndex < days.length - 1 ? new Date(`${playhead}T23:59:59`).toISOString() : null, beyondAt: (lv, r) => beyondAt(name, lv, r), within, land: landLayer, weather, wind, rgb,
    territory: state.rstyle === 'territory' && state.regions !== '0' ? territoryFor(M, name) : null,
    showRegions: state.regions !== '0', outline: (lv, r) => regionOutline(M, name, lv, r), padRight,
    arrivals: ctx.arrivals?.length ? new Set(ctx.arrivals) : null, arriveStart: ctx.arrivals?.length ? performance.now() : null,
    onItem: (id) => ctx.set({ item: id ?? '' }),
    onRegion: (r) => ctx.set({ region: r ?? '', item: '' }),
    tip, pairTip, regionTip,
  });
  // The keyboard and the buttons (critique, 2026-10-05: the map was pointer-only).
  stage.querySelector('canvas').addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const step = e.shiftKey ? 240 : 80;
    const act = { '+': () => mapCanvas.zoomBy(1.4), '=': () => mapCanvas.zoomBy(1.4), '-': () => mapCanvas.zoomBy(1 / 1.4), _: () => mapCanvas.zoomBy(1 / 1.4),
      0: () => mapCanvas.reset(), ArrowLeft: () => mapCanvas.panBy(-step, 0), ArrowRight: () => mapCanvas.panBy(step, 0),
      ArrowUp: () => mapCanvas.panBy(0, -step), ArrowDown: () => mapCanvas.panBy(0, step) }[e.key];
    if (!act) return;
    e.preventDefault();
    act();
  });
  const zoomEl = document.createElement('div');
  zoomEl.className = 'zoom float';
  zoomEl.setAttribute('role', 'group');
  zoomEl.setAttribute('aria-label', 'Zoom');
  zoomEl.innerHTML = `<button type="button" class="ib" data-zoom="in" title="Zoom in (+)" aria-label="Zoom in">${ICON.plus}</button>
    <button type="button" class="ib" data-zoom="out" title="Zoom out (−)" aria-label="Zoom out">${ICON.minus}</button>
    <button type="button" class="ib" data-zoom="all" title="The whole map (0)" aria-label="The whole map">${ICON.whole}</button>`;
  zoomEl.onclick = (e) => {
    const z = e.target.closest('[data-zoom]')?.dataset.zoom;
    if (z === 'in') mapCanvas.zoomBy(1.4); else if (z === 'out') mapCanvas.zoomBy(1 / 1.4); else if (z === 'all') mapCanvas.reset();
  };
  stage.append(zoomEl);
  const regionKey = focusRegion === null ? null : `${name}|${focusRegion}`;
  if (mapCanvas && regionKey !== null && regionKey !== lastRegion) {
    const r = map.regionById.get(focusRegion);
    mapCanvas.flyTo(r.x, r.y, Math.min(14, 0.9 / Math.max(r.radius, 0.03)));
  }
  lastRegion = regionKey;

  // ---- Progress: what the answers draw, and time (David, 2026-10-05) ----------------------------------
  // Before the capture there are no answers, so what draws them is idle: still switchable, but
  // saying so (critique, 2026-10-05: they looked on and drew nothing).
  const capDay = days.length ? new Date(`${days[0]}T00:00:00`).toLocaleDateString('en-AU', { day: 'numeric', month: 'short' }) : '';
  const idleWhy = ` (nothing before the capture on ${capDay})`;
  const tog = (key, on, values, icon, word, title, answers = true) => `<button type="button" class="ib toggle${quiet && answers ? ' idle' : ''}" data-tog="${key}" data-on="${values[0]}" data-off="${values[1]}" aria-pressed="${on}" title="${esc(title + (quiet && answers ? idleWhy : ''))}">${ICON[icon]}<span class="word">${word}</span></button>`;
  // Progress (David, 2026-10-05: "the bottom bar lacks a visual hierarchy"): time leads, in its own
  // row along the bottom: play, the date in large type, the scrubber, and the window it counts over.
  // Above it, quieter, what the answers draw and on which axis.
  ctx.timebar.innerHTML = `<div class="lines layers">
      ${tog('glow', week, ['1', '0'], 'glow', 'glow', 'A glow where the wrong answers landed')}
      ${tog('flows', flows, ['1', '0'], 'flows', 'arrows', 'Arrows: asked → taken for')}
      ${tog('blink', blink, ['1', '0'], 'blink', 'today', "Blink the mistakes of the playhead's day")}
      ${tog('contours', height !== 'none', ['1', '0'], 'contours', 'contours', `Contour lines of lifetime ${axis} difficulty`, false)}
      ${tog('wx', Boolean(wxKind), ['clouds', ''], 'clouds', 'clouds', 'Clouds: the wrong answers in the window')}
      ${windOn ? tog('wind', true, ['1', ''], 'wind', 'wind', 'Wind: confusions as a flow') : ''}
      <span class="sep"></span>${seg('axis', { meaning: 'meaning', both: 'both', reading: 'reading' }, state.axis)}
      ${quiet ? `<span class="idle-note">No answers before the capture on ${capDay}: only what was learnt is shown.</span>` : ''}
    </div>
    <div class="lines time">
      ${(() => { const t = state.hist === '1' || asof ? 'Play from the first lesson' : 'Play the captured days'; return `<button type="button" class="ib play" data-play title="${t}" aria-label="${t}">${ICON.play}</button>`; })()}
      <span class="when"></span>${asof || state.day !== '' ? '<button type="button" class="ib now" data-now title="Back to the latest day">now</button>' : ''}
      <div class="scrub" title="Drag back through time: before the capture only what was learnt moves; inside it, the answers too"></div>
      <span class="winpick${quiet ? ' idle' : ''}" title="The window of days the answers are counted over${quiet ? idleWhy : ''}">${seg('win', { 1: '1', 3: '3', 7: '7', 30: '30', srs: 'SRS' }, win)}</span>
    </div>`;
  for (const b of ctx.timebar.querySelectorAll('button[data-k]')) b.onclick = () => ctx.set({ [b.dataset.k]: b.dataset.v });
  const nowBtn = ctx.timebar.querySelector('[data-now]');
  if (nowBtn) nowBtn.onclick = () => { clearTimeout(dayTimer); ctx.set({ asof: '', day: '' }); };
  for (const b of ctx.timebar.querySelectorAll('[data-tog]')) b.onclick = () => ctx.set({ [b.dataset.tog]: b.getAttribute('aria-pressed') === 'true' ? b.dataset.off : b.dataset.on });
  const scrub = scrubber(ctx.timebar.querySelector('.scrub'), ctx.timebar.querySelector('.when'), {
    M, days, t0, dayIndex, asof, win, history: state.hist === '1' || Boolean(asof),
    preview: (cut, hush) => { if (mapCanvas) { mapCanvas.asOf = cut; mapCanvas.quiet = hush; mapCanvas.draw(); } },
    commit: (patch) => ctx.set(patch),
  });
  ctx.timebar.querySelector('[data-play]').onclick = () => {
    clearTimeout(dayTimer);
    const thenDays = () => {
      // Then the captured days, one a second.
      let d = 0;
      const tick = () => { ctx.set({ asof: '', day: d === days.length - 1 ? '' : d }); d += 1; if (d < days.length) dayTimer = setTimeout(tick, 900); };
      tick();
    };
    if (state.hist === '1' || asof) scrub.play(thenDays); else thenDays();
  };

  // ---- The key (critique, 2026-10-05) ------------------------------------------------------------------
  // Open unless folded; on a narrow screen it starts folded, as it would cover what is left of the map.
  const keyOpen = state.key === '1' || (state.key === '' && window.innerWidth > 700);
  const keyEl = document.createElement('div');
  keyEl.className = `key float${keyOpen ? '' : ' folded'}`;
  keyEl.setAttribute('aria-label', 'Key');
  keyEl.innerHTML = mapKey({
    esc, colour, axis, ghosts, level, burned, narrowed, R, lo, hi, within: all.filter((p) => !p.out).length, total: all.length,
    week, flows, blink, quiet, height, wx: wxKind, wind: windOn, land, regions: state.regions !== '0' && Boolean(lifetime),
    playhead, t0, t1, rgb, open: keyOpen,
  });
  keyEl.querySelector('[data-key]').onclick = () => ctx.set({ key: keyOpen ? '0' : '1' });
  stage.append(keyEl);

  // ---- The overlay: the close-up of a selected item, a focused region, or the whole map -----------
  const crumbs = overlay.querySelector('.ov-crumbs');
  const body = overlay.querySelector('.ov-body');
  const chain = (r) => { const out = []; for (let p = r; p; p = p.parent === null ? null : map.regionById.get(p.parent)) out.unshift(p); return out; };
  const crumb = (label, region, here = false) => (here ? `<span class="here">${label}</span>`
    : `<span class="crumb" data-crumb="${region}">${label}</span>`);
  const sep = '<span class="sep">›</span>';
  let trail = [crumb(`${esc(name)} map`, '', focusRegion === null && !focus)];
  if (focus && M.item(focus)) {
    // The item's own regions, broadest first: each takes the map to that level.
    const regs = map.levels.map((lv) => map.regionAt.get(lv.level)?.get(focus)).filter((r) => r !== undefined).map((r) => map.regionById.get(r));
    trail = trail.concat(regs.map((r) => crumb(esc(r.name), r.id)), [`<span class="here glyph">${esc(M.glyph(focus))}</span>`]);
    if (LISTS[state.pane]) trail.unshift(`<span class="crumb back" data-back title="Back to the list, where you left it">← ${esc(LISTS[state.pane])}</span>`);
    closeUp(body, ctx, focus, {
      mapName: name, links, byId, all, tip, beyondAt, list: ctx.list, kinds, large: state.panel === 'wide',
      mapHooks: {
        // The lens shows its own compact card; the map only lights the item.
        hoverItem: (o) => mapCanvas.hoverItem(o, false), previewKind: (k) => mapCanvas.previewKind(k), toggleKind,
        include: (o) => M.learnt.has(o) || (M.item(o) && !hiddenWhy(o)),
      },
      // A pair chosen from a list: its card heads the panel (pass 4: the lists lead into the map).
      pairWith: Number(state.with) && M.item(Number(state.with)) ? Number(state.with) : null,
      showPair: (el, b) => { const draw = () => pairTip(focus, b, el, draw); draw(); },
    });
  } else if (focusRegion !== null) {
    trail = trail.concat(chain(map.regionById.get(focusRegion)).map((r) => crumb(esc(r.name), r.id, r.id === focusRegion)));
    body.innerHTML = regionPanel(ctx, { map, info: regionInfo(focusRegion), axis, ghosts, level, quiet });
  } else {
    // Nothing selected: the overview of the map, or one of the lists (David, 2026-10-05: the lists
    // come into the panel, so the landscape is the web page).
    body.innerHTML = `<div class="panes" role="tablist">${[['map', 'Overview'], ...Object.entries(LISTS)]
      .map(([k, v]) => `<button type="button" role="tab" data-pane="${k}" aria-pressed="${k === pane}">${esc(v)}</button>`).join('')}</div><div class="pane"></div>`;
    const box = body.querySelector('.pane');
    if (pane === 'map') box.innerHTML = overviewPanel(ctx, { map, name, axis, posLearnt, stats, lifetime, incoming, quiet, es });
    else listPane(box, { ...ctx, list: ctx.list }, pane);
    for (const el of box.querySelectorAll('[data-pane-go]')) el.onclick = () => ctx.set({ pane: el.dataset.paneGo, sort: '' });
    for (const b of body.querySelectorAll('[data-pane]')) b.onclick = () => ctx.set({ pane: b.dataset.pane, sort: '' });
  }
  if (quiet) {
    const note = document.createElement('p');
    note.className = 'asof-note';
    note.textContent = `The map is at ${new Date(`${asof}T00:00:00`).toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric' })}, before the capture. The panel shows today.`;
    body.prepend(note);
  }
  crumbs.innerHTML = trail.join(sep);
  const tools = overlay.querySelector('.ov-tools');
  tools.innerHTML = `${focus || focusRegion !== null ? '<button type="button" data-t="up" title="Up a level" aria-label="Up a level">↑</button>' : ''}
    <button type="button" data-t="wide" title="${wide ? 'Narrower panel' : 'Wider panel'}" aria-label="${wide ? 'Narrower panel' : 'Wider panel'}">${wide ? '⇥' : '⇤'}</button>
    <button type="button" data-t="min" title="${state.panel === 'min' ? 'Open the panel' : 'Fold the panel away'}" aria-label="${state.panel === 'min' ? 'Open the panel' : 'Fold the panel away'}">${state.panel === 'min' ? '▾' : '▴'}</button>
    ${focus ? '<button type="button" data-t="clear" title="Clear the selection (Esc)" aria-label="Clear the selection">✕</button>' : ''}<a class="admin" href="/admin" title="The sink's admin page">Admin</a>`;
  tools.onclick = (e) => {
    const t = e.target.closest('button')?.dataset.t;
    if (t === 'wide') ctx.set({ panel: wide ? (pane && pane !== 'map' ? 'narrow' : '') : 'wide' });
    else if (t === 'min') ctx.set({ panel: state.panel === 'min' ? '' : 'min' });
    else if (t === 'clear') ctx.set({ item: '' });
    else if (t === 'up') {
      if (focus) ctx.set({ item: '' });
      else ctx.set({ region: map.regionById.get(focusRegion).parent ?? '' });
    }
  };
  for (const el of crumbs.querySelectorAll('[data-crumb]')) el.onclick = () => ctx.set({ region: el.dataset.crumb, item: '' });
  const back = crumbs.querySelector('[data-back]');
  if (back) back.onclick = () => ctx.set({ item: '', region: '' });
  for (const el of body.querySelectorAll('[data-len]')) el.onclick = () => ctx.set({ len: el.dataset.len });
  for (const el of body.querySelectorAll('[data-region]')) el.onclick = () => ctx.set({ region: el.dataset.region, item: '' });
  // A region named in the panel lights up on the map while the pointer is over its name, as if
  // it were hovered there (David, 2026-10-05).
  for (const el of [...body.querySelectorAll('[data-region]'), ...crumbs.querySelectorAll('[data-crumb]')]) {
    const id = el.dataset.region ?? el.dataset.crumb;
    if (id === '' || id === undefined) continue;
    el.addEventListener('mouseenter', () => mapCanvas.preview(Number(id)));
    el.addEventListener('mouseleave', () => mapCanvas.preview(null));
  }
  for (const el of body.querySelectorAll('[data-go]')) el.onclick = () => ctx.set({ item: el.dataset.go, with: el.dataset.with ?? '' });
  wireSections(body);
  // Rows, sortable headings and links in the text answer the keyboard as buttons (critique, 2026-10-05).
  const KEYED = 'tr.click, th.sortable, span.link, span.crumb';
  for (const el of overlay.querySelectorAll(KEYED)) { el.tabIndex = 0; if (el.matches('span')) el.setAttribute('role', 'button'); }
  overlay.addEventListener('keydown', (e) => {
    if ((e.key === 'Enter' || e.key === ' ') && e.target.matches?.(KEYED)) { e.preventDefault(); e.target.click(); }
  });
  searchBox(overlay.querySelector('.ov-search'), ctx, name);
  // Progress runs along the bottom up to the panel; the starburst's strip sits clear of the tools.
  const narrowScreen = window.innerWidth <= 700;
  ctx.timebar.style.right = narrowScreen ? '' : `${overlay.offsetWidth + 24}px`;
  // Above Progress at its left; down the side, clear of the tools. The zoom buttons at its right.
  const pr = ctx.timebar.getBoundingClientRect();
  zoomEl.style.right = `${window.innerWidth - pr.right}px`;
  zoomEl.style.bottom = `${window.innerHeight - pr.top + 8}px`;
  keyEl.style.left = `${vertical && !narrowScreen ? ctx.bar.getBoundingClientRect().right + 10 : pr.left}px`;
  keyEl.style.bottom = `${window.innerHeight - pr.top + 8}px`;
  const strip = stage.querySelector('.kinds');
  if (strip) {
    const tb = ctx.bar.getBoundingClientRect();
    if (vertical) { strip.style.left = `${tb.right + 10}px`; strip.style.top = '12px'; } else strip.style.top = `${tb.bottom + 8}px`;
  }
  mapCanvas?.resize();
  // Painted now, not on the next frame: a new canvas left blank for a frame flickers when the
  // playhead steps through the days.
  mapCanvas?.paint();
}

// ---------------------------------------------------------------------------------------------------
// The overlay's panels

/** The statistics row for the switches in view (the clean switch changes the picture only). */
export function caseFor(stats, state) {
  return stats?.confusions?.cases?.find((c) => c.prov === (state.prov === 'lab' ? 'match' : state.prov)
    && c.axis === state.axis && c.dropTop === (state.drop === '1')) ?? null;
}

function statsNote(ctx) {
  const { state, stats } = ctx;
  if (!stats) return '<p class="muted small">No statistics yet: the sink computes them after the pushes stop.</p>';
  const notes = [];
  if (state.prov === 'lab') notes.push('with reading labels the figures are the exact-match ones');
  if (state.clean === '1') notes.push('they count every context, not clean recall only');
  return notes.length ? `<p class="muted small">Figures: ${notes.join('; ')}.</p>` : '';
}

/**
 * What to fix now (David, 2026-10-05, brought forward from pass 4 after the critique): the active
 * leeches and the slipping items failing now, the stable pairs seen in the window, and whether any region is
 * harder than chance allows; each a row that goes to it on the map. The statistics follow, folded.
 */
function toFixNow(ctx, { es, quiet, lifetime, map }) {
  const { M, esc } = ctx;
  const SHOWN = 5;
  const health = healthAll(M);
  const failing = (grade) => health.filter(([, h]) => h.grade === grade).sort((a, b) => b[1].active - a[1].active);
  const chronic = failing('chronic');
  const trouble = failing('trouble');
  const takenFor = (id) => [...new Set(M.confusions.filter((c) => c.s === id && c.acc).map((c) => c.acc[0]))];
  const itemRow = ([id, h]) => `<tr class="click" data-go="${id}"><td>${ctx.nm(id)}</td><td><span class="health h-${h.grade}">${GRADES[h.grade].short}</span></td>
    <td class="small muted">active ${h.active.toFixed(1)}${takenFor(id).length ? ` · taken for ${takenFor(id).slice(0, 2).map((t) => ctx.nm(t)).join(' ')}` : ''}</td></tr>`;
  const more = (list) => (list.length > SHOWN ? `<p class="muted small">and ${list.length - SHOWN} more in <span class="link" data-pane-go="leeches">Leeches</span></p>` : '');
  const stable = es.filter((e) => stability(e) === 'stable').sort((a, b) => (b.w ?? b.n) - (a.w ?? a.n));
  const pairRow = (e) => `<tr class="click" data-go="${e.a}" data-with="${e.b}"><td>${ctx.nm(e.a)} → ${ctx.nm(e.b)}</td><td class="num small">${e.n} times, ${e.days.size} days</td></tr>`;
  let regionLine = '';
  if (lifetime) {
    const hard = lifetime.levels.flatMap((lv) => Object.entries(lv.regions).filter(([, v]) => v.beyond === 'hard').map(([id, v]) => ({ id: Number(id), ...v, lv })));
    const link = (r) => `<span class="link" data-region="${r.id}">${esc(map.regionById.get(r.id)?.name ?? r.id)}</span> <span class="muted">(${r.oe.toFixed(2)})</span>`;
    if (hard.length) regionLine = `<p class="small">Harder than chance allows: ${hard.map(link).join(', ')}.</p>`;
    else {
      const broad = lifetime.levels[0];
      const top = Object.entries(broad.regions).map(([id, v]) => ({ id: Number(id), ...v })).filter((r) => r.oe !== null).sort((a, b) => b.oe - a.oe).slice(0, 2);
      regionLine = `<p class="small">No region is harder than chance allows yet (at the broad level, above ${broad.hi.toFixed(2)}).${top.length ? ` The hardest: ${top.map(link).join(', ')}.` : ''}</p>`;
    }
  }
  return section('fix', 'To fix now', `
    <h4 class="fix-h">Leeches failing now <span class="muted">${chronic.length}</span></h4>
    ${chronic.length ? `<table class="fix"><tbody>${chronic.slice(0, SHOWN).map(itemRow).join('')}</tbody></table>${more(chronic)}` : '<p class="muted small">None.</p>'}
    ${trouble.length ? `<h4 class="fix-h">Slipping <span class="muted">${trouble.length}</span></h4><table class="fix"><tbody>${trouble.slice(0, SHOWN).map(itemRow).join('')}</tbody></table>${more(trouble)}` : ''}
    <h4 class="fix-h">Pairs seen on two days or more, in the window <span class="muted">${quiet ? '' : stable.length}</span></h4>
    ${quiet ? '<p class="muted small">No answers before the capture.</p>' : stable.length ? `<table class="fix"><tbody>${stable.slice(0, SHOWN).map(pairRow).join('')}</tbody></table>${stable.length > SHOWN ? `<p class="muted small">and ${stable.length - SHOWN} more in <span class="link" data-pane-go="pairs">Pairs</span></p>` : ''}` : '<p class="muted small">None in the window.</p>'}
    ${regionLine}`);
}

function overviewPanel(ctx, { map, name, axis, posLearnt, stats, lifetime, incoming, quiet, es }) {
  const { esc, state } = ctx;
  const pct = (x) => (x === null || x === undefined ? '–' : `${Math.round(100 * x)}%`);
  const here = medianPercentile(ctx.list, posLearnt);
  const seen = new Set();
  const herePairs = medianPercentile(ctx.list.filter((c) => c.tgt && !seen.has(`${c.s}>${c.tgt}`) && seen.add(`${c.s}>${c.tgt}`)), posLearnt);
  const q = (sorted, p) => (sorted.length ? sorted[Math.floor(p * (sorted.length - 1))] : null);
  const row = caseFor(stats, state);
  const levelsHere = row?.levels?.filter((l) => l.map === name) ?? [];
  const control = name === 'curriculum';
  const regionRows = (lv) => {
    const rs = Object.entries(lv.regions).map(([id, v]) => ({ id: Number(id), ...v, name: map.regionById.get(Number(id))?.name ?? id }))
      .filter((r) => r.oe !== null).sort((a, b) => b.oe - a.oe);
    const marked = rs.filter((r) => r.beyond);
    const row_ = (r) => `<tr class="click" data-region="${r.id}"><td class="small">${esc(r.name)}</td>
      <td class="num">${r.o} <span class="muted">/ ${Math.round(r.e)}</span></td><td class="num">${r.oe.toFixed(2)}</td>
      <td class="small ${r.beyond === 'hard' ? 'hot' : 'cool'}">${r.beyond}</td></tr>`;
    return `<h3>${esc(lv.name)} level <span class="muted">(chance ${lv.lo.toFixed(2)} to ${lv.hi.toFixed(2)})</span></h3>
      ${marked.length ? `<table><tbody>${marked.map(row_).join('')}</tbody></table>`
        : `<p class="muted small">No region at this level is harder or easier than chance allows${lv.hi > 2 ? ': its regions are too small for today\'s counts' : ''}.</p>`}`;
  };
  const several = [...incoming].filter(([, s]) => s.size >= 2);
  return [
    toFixNow(ctx, { es, quiet, lifetime, map }),
    '<h3 class="group">Check the analysis</h3>',
    control ? '<p class="small muted">The curriculum map is the control: WaniKani\'s own order, one column per level. The sink computes no statistics on it.</p>' : '',
    section('week', 'Confusions on this map', `<p class="muted small">Every captured answer, whatever the window.</p><div class="stat">Confusions: median <b>${pct(here.median)}</b> of the way out among learnt items, by encounter (${here.n});
      <b>${pct(herePairs.median)}</b> by distinct pair (${herePairs.n}), the middle half ${pct(q(herePairs.all, 0.25))} to ${pct(q(herePairs.all, 0.75))}.
      ${row?.maps?.[name] ? `Twins: ${pct(row.maps[name].twinMedian)} and ${pct(row.maps[name].pairs?.twinMedian)}.` : ''}</div>
      <p class="small">Arrows: <span class="link" data-len="short">short only</span> · <span class="link" data-len="long">long only</span> · <span class="link" data-len="">all</span></p>`, { open: false }),
    section('several', 'Taken for by several items in the window', several.map(([id, s]) => `<p><span class="link" data-go="${id}">${ctx.nm(id)}</span> ← ${[...s].map((a) => ctx.nm(a)).join(' ')}</p>`).join('')
      || `<p class="muted small">${quiet ? 'No answers before the capture.' : 'None.'}</p>`, { n: quiet ? '' : several.length }),
    control ? '' : section('within', 'Confusions within regions', `${levelsHere.length ? `<table><thead><tr><th>level</th><th class="num">same region</th><th class="num">twins</th><th></th></tr></thead><tbody>
      ${levelsHere.map((l) => `<tr><td>${esc(l.name)} <span class="muted small">(${l.regions})</span></td>
        <td class="num">${l.same} of ${l.n} <span class="muted">${pct(l.n ? l.same / l.n : null)}</span></td><td class="num">${pct(l.twinMean)}</td>
        <td class="small ${l.holmMap <= 0.05 ? '' : 'muted'}">${l.holmMap <= 0.05 ? 'beyond chance' : 'not beyond chance'}</td></tr>`).join('')}</tbody></table>
      <p class="muted small">The pair asked and taken for, once per encounter, against ${stats.confusions.twins} shuffled twins; "beyond chance" after Holm's correction over this map's levels.</p>`
      : '<p class="muted small">No statistics yet.</p>'}${statsNote(ctx)}`, { open: false }),
    lifetime ? section('regional', 'Is difficulty regional here?', `<div class="stat">Lifetime ${axis} errors, after type and level: an item resembles its 10 nearest learnt items on this map by
      <b>r = ${lifetime.r.toFixed(2)}</b>; shuffled within type and level, ${lifetime.rNull.toFixed(2)} (${lifetime.rAsHigh} of ${lifetime.perms} as high).
      A tendency across the map, not a set of hard places.</div>`, { open: false }) : '',
    lifetime ? section('beyond', 'Regions beyond chance', `<p class="muted small">Lifetime ${axis} errors of a region's learnt items against what their type and level predict (O/E). Marked only beyond
      what ${stats.lifetime.draws} draws of chance give at that level, corrected for this map's ${map.levels.length} levels.</p>
      ${lifetime.levels.map(regionRows).join('')}`, { open: false }) : '',
  ].join('');
}

/** The hover card for a region: its preview. */
function regionTipHtml(ctx, info, hint) {
  const { esc } = ctx;
  const { r, oe } = info;
  const coming = info.coming.length + info.comingHidden.length;
  const c = info.counts;
  return `<div class="rt-head"><b>${esc(r.name)}</b> <span class="muted">${esc(info.levelName)}</span>
      ${oe?.beyond ? `<span class="${oe.beyond === 'hard' ? 'hot' : 'cool'}">${oe.beyond}</span>` : ''}</div>
    ${c ? `<div class="rt-charts">${srsGauge(c.stages, { w: 200, h: 8 })}${oe && oe.oe !== null ? `<div class="rt-oe">${oeMeter(oe.oe, info.lv?.lo, info.lv?.hi, oe.beyond, { w: 120 })}<span class="small">O/E ${oe.oe.toFixed(2)}</span></div>` : ''}</div>` : ''}
    <div class="tc-line">${info.learnt.length + info.hidden.learnt} learnt${info.hidden.learnt ? ` (${info.hidden.learnt} hidden)` : ''}, ${coming} not learnt yet${info.comingHidden.length ? ` (${info.comingHidden.length} hidden)` : ''}</div>
    ${oe && oe.oe !== null ? `<div class="tc-line">Lifetime errors ${oe.o} against ${Math.round(oe.e)} expected (O/E ${oe.oe.toFixed(2)})</div>` : ''}
    ${info.answered ? `<div class="tc-line">In the days shown: ${info.wrong} wrong of ${info.answered}</div>` : ''}
    ${hint ? `<div class="tc-line tc-muted">${esc(hint)}</div>` : ''}`;
}

function regionPanel(ctx, { map, info, axis, ghosts, level, quiet }) {
  const { M, esc } = ctx;
  const { r, oe, lv } = info;
  const residual = (id) => M.item(id)?.life?.[axis]?.[3];
  const hardest = info.learnt.filter((p) => residual(p.id) !== undefined).sort((a, b) => residual(b.id) - residual(a.id));
  const children = (map.children.get(r.id) ?? []).map((c) => map.regionById.get(c));
  // Every subject in the region, drawn or not: what the Items menu hides is counted and named.
  const h = info.hidden;
  const hiddenLearnt = [h.burned ? `${h.burned} burned` : '', h.learnt - h.burned > 0 ? `${h.learnt - h.burned} of another type` : ''].filter(Boolean).join(', ');
  const comingAll = [...info.coming.map((p) => ({ ...p, shown: true })), ...info.comingHidden.map((p) => ({ ...p, shown: false }))]
    .sort((a, b) => a.it.l - b.it.l || a.id - b.id);
  const levelsOf = (ps) => { const ls = ps.map((p) => p.it.l); return ls.length ? (Math.min(...ls) === Math.max(...ls) ? `level ${ls[0]}` : `levels ${Math.min(...ls)}–${Math.max(...ls)}`) : ''; };
  const why = ghosts === 'none' ? 'the Items menu hides items not learnt' : ghosts === 'next' ? `only levels ${level} and ${level + 1} are shown` : 'hidden by type';
  const summary = `<div class="stat">${info.learnt.length + h.learnt} learnt items here${h.learnt ? ` (${info.learnt.length} shown; ${hiddenLearnt} hidden)` : ''}.
    ${comingAll.length} not learnt yet: ${info.coming.length} shown${info.coming.length ? ` (${levelsOf(info.coming)})` : ''}${info.comingHidden.length ? `, ${info.comingHidden.length} hidden (${levelsOf(info.comingHidden)}; ${why})` : ''}.
    ${oe && oe.oe !== null ? `<br>Lifetime ${axis} errors <b>${oe.o}</b> against ${Math.round(oe.e)} expected for their type and level (O/E ${oe.oe.toFixed(2)};
    chance at this level ${lv.lo.toFixed(2)} to ${lv.hi.toFixed(2)}${oe.beyond ? `: ${oe.beyond}` : ': within it'}).` : ''}
    ${quiet ? '' : `<br>Clean recall in the days shown: ${info.wrong} wrong of ${info.answered}.`}</div>`;
  const c = info.counts;
  const charts = c ? `<div class="regcharts">
      <div class="rc-row"><span class="rc-l">SRS</span><div>${srsGauge(c.stages, { w: 200, h: 10 })}${gaugeKey(c.stages)}</div></div>
      ${oe && oe.oe !== null ? `<div class="rc-row"><span class="rc-l">O/E</span><div class="rc-oe">${oeMeter(oe.oe, lv?.lo, lv?.hi, oe.beyond, { w: 200, h: 14 })}<span class="small"><b>${oe.oe.toFixed(2)}</b> <span class="muted">chance ${lv.lo.toFixed(2)}–${lv.hi.toFixed(2)}</span></span></div></div>` : ''}
      <div class="rc-row"><span class="rc-l">Lifetime</span>${axisMeters(c.life, info.all.life, { w: 104 })}</div></div>` : '';
  return `
    <h2>${esc(r.name)} <span class="small muted">${esc(info.levelName)}${r.linked ? '' : ', no links'}</span>
      ${oe?.beyond ? `<span class="small ${oe.beyond === 'hard' ? 'hot' : 'cool'}">${oe.beyond}</span>` : ''}</h2>
    ${charts}
    ${summary}
    ${children.length ? section('children', 'Within it', `<p class="small">${children.map((c) => `<span class="link" data-region="${c.id}">${esc(c.name)}</span>`).join(' · ')}</p>`, { n: children.length }) : ''}
    ${section('hardest', 'A set to practise together', `<p class="muted small">The hardest learnt items: wrong / answered over their lifetime, then the errors their type and level predict.</p>
      <table><tbody>${hardest.slice(0, 12).map((p) => {
    const rec = M.item(p.id).life[axis];
    return `<tr class="click" data-go="${p.id}"><td>${ctx.nm(p.id)}</td><td class="small muted">${esc(p.it.m ?? '')}</td>
        <td class="num small">${rec[0]} / ${rec[1]}</td><td class="num small muted">${rec[2].toFixed(1)}</td></tr>`;
  }).join('') || '<tr><td class="muted small">No lifetime counts here yet.</td></tr>'}</tbody></table>`, { n: hardest.length })}
    ${comingAll.length ? section('coming', 'Coming here (not learnt yet)', `<p>${comingAll.slice(0, 60).map((p) => `<span class="link${p.shown ? '' : ' hiddenitem'}" data-go="${p.id}" title="level ${p.it.l}${p.shown ? '' : ', hidden on the map'}">${ctx.nm(p.id)}</span>`).join(' ')}${comingAll.length > 60 ? ` … and ${comingAll.length - 60} more` : ''}</p>
      ${info.comingHidden.length ? '<p class="muted small">Faint: hidden on the map by the Items menu.</p>' : ''}`, { n: comingAll.length }) : ''}`;
}

/**
 * The key (critique, 2026-10-05: "no key on the map"): what each mark on the map means, only for the
 * layers that are on, drawn the way the canvas draws them. Floats above Progress at the bottom left;
 * folds to its heading (`key=0`).
 */
function mapKey(o) {
  const { esc, colour, axis, ghosts, level, burned, narrowed, R, lo, hi, within, total, week, flows, blink, quiet, height, wx, wind, land, regions, playhead, t0, t1, rgb, open } = o;
  const g = (body, w = 22) => `<svg class="kg" viewBox="0 0 ${w} 12" aria-hidden="true">${body}</svg>`;
  const dot = (fill, r = 3.2, x = 11) => `<circle cx="${x}" cy="6" r="${r}" fill="${fill}"/>`;
  const row = (glyph, text) => `<div class="krow">${glyph}<span>${text}</span></div>`;
  const hex = (c) => `rgb(${c.join(',')})`;
  const ramp = (id, stops) => `<defs><linearGradient id="${id}">${stops.map((c, i) => `<stop offset="${i / (stops.length - 1)}" stop-color="${c}"/>`).join('')}</linearGradient></defs><rect x="1" y="3.5" width="40" height="5" rx="2.5" fill="url(#${id})"/>`;
  const month = (ms) => new Date(ms).toLocaleDateString('en-AU', { month: 'short', year: 'numeric' });
  const rows = [];
  let guide = 0; // how many rows, from the top, are the dots' guide (kept when the key is folded)
  // The dots.
  if (colour === 'srs') {
    rows.push(row('', `<span class="kh">SRS stage</span> ${[['#dd0093', 'apprentice'], ['#882d9e', 'guru'], ['#294ddb', 'master'], ['#0093dd', 'enlightened'], ['#6b6b6b', 'burned']]
      .map(([c, n]) => `<span class="ksw">${g(dot(c, 3.2, 6), 12)}${n}</span>`).join(' ')}`));
  } else if (colour === 'type') {
    rows.push(row('', `<span class="kh">Type</span> ${[['#00a1f1', 'radicals'], ['#f100a1', 'kanji'], ['#a100f1', 'words']]
      .map(([c, n]) => `<span class="ksw">${g(dot(c, 3.2, 6), 12)}${n}</span>`).join(' ')}`));
  } else if (colour === 'lifetime') {
    rows.push(row(g(ramp('kg-life', [EASY, MID, HARD]), 42), `fewer ↔ more lifetime ${esc(axis)} errors than type and level predict`));
  } else if (colour === 'learnt') {
    rows.push(row(g(ramp('kg-learnt', ['hsl(265,62%,50%)', 'hsl(157,62%,56%)', 'hsl(50,62%,62%)']), 42), `learnt, ${esc(month(t0))} to ${esc(month(t1))}`));
  } else {
    rows.push(row(g(dot('rgb(150,150,150)')), 'learnt'));
    if (week && !quiet) rows.push(row(g(dot('currentColor', 4.2)), "confused in the window: asked, or taken for"));
  }
  guide = rows.length;
  if (ghosts !== 'none') {
    rows.push(row(g(`${dot('currentColor', 1.6)}<circle cx="11" cy="6" r="3" fill="none" stroke="currentColor" stroke-width=".9"/>`), `not learnt, to level ${level + 1}`));
    if (ghosts === 'all') rows.push(row(g('<circle cx="11" cy="6" r="3" fill="none" stroke="currentColor" stroke-width=".9"/>'), 'not learnt, later levels'));
  }
  if (burned === 'dim') rows.push(row(g(`<g opacity=".3">${dot('currentColor')}</g>`), 'burned, faded'));
  if (narrowed) rows.push(row(g(`<g opacity=".15">${dot('currentColor')}</g>`), `faded: outside ${esc(R.label)} ${esc(R.name(lo, 'lo'))}–${esc(R.name(hi, 'hi'))} <span class="muted">(${within.toLocaleString()} of ${total.toLocaleString()} within)</span>`));
  // What the answers draw: nothing before the capture.
  if (!quiet) {
    const glow = (id, c, x) => `<defs><radialGradient id="${id}"><stop offset="0" stop-color="${c}" stop-opacity=".55"/><stop offset="1" stop-color="${c}" stop-opacity="0"/></radialGradient></defs><circle cx="${x}" cy="6" r="6" fill="url(#${id})"/>`;
    if (week) rows.push(row(g(glow('kg-gm', hex(rgb.meaning), 6) + glow('kg-gr', hex(rgb.reading), 17)), 'glow: wrong in the window, <span class="ax-meaning">meaning</span> or <span class="ax-reading">reading</span>'));
    if (flows) rows.push(row(g(`<path d="M2 9 Q11 1 19 6" fill="none" stroke="${hex(rgb.meaning)}" stroke-width="1.6" stroke-linecap="round"/><path d="M16.2 3.6 20 6.2 15.8 7.6z" fill="${hex(rgb.meaning)}"/>`), 'arrow: asked → taken for'));
    if (blink && playhead) rows.push(row(g('<circle cx="11" cy="6" r="4.6" fill="none" stroke="currentColor" stroke-width="1.2"/>' + dot('currentColor', 1.8)), `pulsing: wrong on ${esc(new Date(`${playhead}T00:00:00`).toLocaleDateString('en-AU', { day: 'numeric', month: 'short' }))}`));
    if (wx) rows.push(row(g(`<ellipse cx="7" cy="6" rx="6" ry="4" fill="${hex(rgb.meaning)}" opacity=".28"/><ellipse cx="15" cy="6" rx="6" ry="4" fill="${hex(rgb.reading)}" opacity=".28"/>`), 'clouds: the wrong answers in the window'));
    if (wind) rows.push(row(g(`<path d="M1 4h13M4 8h16" fill="none" stroke="currentColor" stroke-width="1" stroke-linecap="round" opacity=".6"/>`), 'wind: confusions flowing, asked → taken for'));
  }
  if (height === 'difficulty') rows.push(row(g(`<path d="M1 8 Q6 2 11 6" fill="none" stroke="${HARD}" stroke-width="1.2"/><path d="M11 6 Q16 10 21 4" fill="none" stroke="${EASY}" stroke-width="1.2"/>`), `contours of lifetime ${esc(axis)} difficulty: <span class="hot">harder</span>, <span class="cool">easier</span>`));
  if (land) rows.push(row(g('<path d="M1 10 L7 4 L11 7 L15 2 L21 10z" fill="currentColor" opacity=".18"/>'), 'relief: crowded English, high where many have English like it'));
  if (regions) rows.push(row(g(`<path d="M1 4h9" stroke="${HARD}" stroke-width="1.3" stroke-dasharray="3 2"/><path d="M12 8h9" stroke="${EASY}" stroke-width="1.3" stroke-dasharray="3 2"/>`), 'dashed: regions <span class="hot">harder</span> or <span class="cool">easier</span> than chance allows'));
  // Folded, the key keeps the dots' guide on one line beside its heading (David, 2026-10-05).
  return `<button type="button" class="khead" data-key aria-expanded="${open}" title="${open ? 'Fold the key away' : 'Show the whole key'}">Key<span class="caret">${open ? '▾' : '▸'}</span></button>`
    + (open ? `<div class="krows">${rows.join('')}</div>` : `<div class="kline">${rows.slice(0, guide).join('')}</div>`);
}

// ---------------------------------------------------------------------------------------------------
// Fields and contour lines

/** Lifetime difficulty on the axis: each learnt item's residual errors after type and level. */
function difficultyField(all, axis) {
  const pts = [];
  for (const p of all) { const r = p.it.life?.[axis]; if (p.learnt && r) pts.push([p.x, p.y, r[3], 1]); }
  return { pts, levels: [-0.45, -0.3, -0.15, 0.15, 0.3, 0.45], signed: true };
}

function contourSet(key, make) {
  if (fields.has(key)) return fields.get(key);
  const { pts, levels, signed } = make();
  const N = 200;
  const lo = -1.2;
  const hi = 1.2;
  const cell = (hi - lo) / N;
  const h = 0.045;
  const sum = new Float64Array((N + 1) * (N + 1));
  const wts = new Float64Array((N + 1) * (N + 1));
  const reach = Math.ceil((3 * h) / cell);
  for (const [x, y, v, w] of pts) {
    const gx = Math.round((x - lo) / cell);
    const gy = Math.round((y - lo) / cell);
    for (let j = Math.max(0, gy - reach); j <= Math.min(N, gy + reach); j += 1) {
      for (let i = Math.max(0, gx - reach); i <= Math.min(N, gx + reach); i += 1) {
        const dx = lo + i * cell - x;
        const dy = lo + j * cell - y;
        const k = w * Math.exp(-(dx * dx + dy * dy) / (2 * h * h));
        sum[j * (N + 1) + i] += k * v;
        wts[j * (N + 1) + i] += k;
      }
    }
  }
  // Where there is too little to smooth, there is no value (and no line).
  const val = new Float64Array((N + 1) * (N + 1));
  for (let k = 0; k < val.length; k += 1) val[k] = wts[k] > 1.5 ? sum[k] / wts[k] : NaN;
  const lines = levels.map((lv) => ({ level: lv, segs: march(val, N, N, lo, lo, cell, lv) }));
  const out = { lines, signed, grid: { val, N, lo, cell } };
  fields.set(key, out);
  return out;
}

/**
 * A region's outline: where a field smoothed over its members (every subject in it, learnt or not)
 * falls to a quarter of its typical height at a member. Around each island of members, never a
 * circle over them all: on `shape` a region is often several islands (T7-REPORT §4), and the
 * atlas's label circle would join them. Coarser levels are smoothed more, and a lone member far from
 * the rest gets no ring of its own, so the outline says where the region's items mostly sit. In map
 * units, so it is computed once and only transformed when the map moves.
 */
function regionOutline(M, name, level, region) {
  const key = `${M.atlasMeta.terrain}|${name}|${level}|${region}`;
  if (outlines.has(key)) return outlines.get(key);
  const map = M.maps[name];
  const at = map.regionAt.get(level);
  const pts = [];
  for (const [id, i] of M.index) if (at?.get(id) === region && map.x[i] !== null) pts.push([map.x[i], map.y[i]]);
  const rank = map.levels.findIndex((l) => l.level === level);
  const h = [0.05, 0.035, 0.022][Math.max(0, map.levels.length === 2 ? rank + 1 : rank)] ?? 0.022;
  const cell = h / 2.5;
  const reach = 3 * h;
  let x0 = Infinity; let x1 = -Infinity; let y0 = Infinity; let y1 = -Infinity;
  for (const [x, y] of pts) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  if (!pts.length) { outlines.set(key, []); return []; }
  x0 -= reach; y0 -= reach; x1 += reach; y1 += reach;
  const nx = Math.ceil((x1 - x0) / cell);
  const ny = Math.ceil((y1 - y0) / cell);
  const val = new Float64Array((nx + 1) * (ny + 1));
  const r = Math.ceil(reach / cell);
  for (const [x, y] of pts) {
    const gx = Math.round((x - x0) / cell);
    const gy = Math.round((y - y0) / cell);
    for (let j = Math.max(0, gy - r); j <= Math.min(ny, gy + r); j += 1) {
      for (let i = Math.max(0, gx - r); i <= Math.min(nx, gx + r); i += 1) {
        const dx = x0 + i * cell - x;
        const dy = y0 + j * cell - y;
        val[j * (nx + 1) + i] += Math.exp(-(dx * dx + dy * dy) / (2 * h * h));
      }
    }
  }
  const heights = pts.map(([x, y]) => val[Math.round((y - y0) / cell) * (nx + 1) + Math.round((x - x0) / cell)]).sort((a, b) => a - b);
  const typical = heights[Math.floor(heights.length / 2)];
  const segs = march(val, nx, ny, x0, y0, cell, Math.max(0.35, 0.25 * typical));
  outlines.set(key, segs);
  return segs;
}

// ---------------------------------------------------------------------------------------------------
// The canvas

const rgbOf = (hex) => { const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex); return m ? [1, 2, 3].map((i) => parseInt(m[i], 16)) : [128, 128, 128]; };
let lastWeather = null;       // the weather last drawn, to fade from when it changes
let lastLand = null;          // the land last drawn, to fade it in or out
let lastEdges = null;         // the arrows last drawn, by pair, to animate between windows
let lastBurst = null;         // the item whose starburst was last drawn, to grow a new one out
const FADE_MS = 650;
const ARRIVE_MS = 900;
const ARRIVE_STAGGER = 1200;
// Difficulty runs red (harder) through yellow to green (easier), so blue and orange only ever mean
// the meaning and reading axes (David, 2026-10-05, after the critique: they had meant both).
const HARD = 'hsl(4,74%,52%)';
const MID = 'hsl(46,92%,50%)';
const EASY = 'hsl(140,52%,40%)';
/** A difficulty from -1 (easier) to 1 (harder) as a colour on that scale. */
const difficultyHsla = (t, a) => (t >= 0 ? `hsla(${Math.round(46 - 42 * t)},${Math.round(92 - 18 * t)}%,${Math.round(50 + 2 * t)}%,${a})`
  : `hsla(${Math.round(46 + 94 * -t)},${Math.round(92 - 40 * -t)}%,${Math.round(50 - 10 * -t)}%,${a})`);
// A territory's fill by how many levels it is above the level in view: 0 is the level in view.
const FILL_ALPHA = [0.2, 0.1, 0.06];
const toneCache = new WeakMap();

/**
 * Each region's colour: the broad regions (the map's coarsest published level) spread round the
 * colour wheel by the golden angle, in id order; each finer region its parent's hue, nudged in hue
 * and lightness by its place among its siblings, so a family reads as one colour and its members
 * can still be told apart.
 */
function regionTones(map) {
  if (toneCache.has(map)) return toneCache.get(map);
  const tones = new Map();
  const levels = map.levels.map((l) => l.level).sort((a, b) => a - b);
  const byLevel = (lv) => map.regions.filter((r) => r.level === lv && r.linked).sort((a, b) => a.id - b.id);
  byLevel(levels[0]).forEach((r, i) => tones.set(r.id, { h: Math.round((i * 137.508) % 360), s: 55, l: 58 }));
  for (const lv of levels.slice(1)) {
    const siblings = new Map();
    for (const r of byLevel(lv)) {
      const list = siblings.get(r.parent) ?? [];
      list.push(r);
      siblings.set(r.parent, list);
    }
    for (const [parent, list] of siblings) {
      const p = tones.get(parent) ?? { h: 0, s: 0, l: 58 };
      list.forEach((r, j) => {
        const u = list.length > 1 ? j / (list.length - 1) - 0.5 : 0;
        tones.set(r.id, { h: Math.round((p.h + 24 * u + 360) % 360), s: p.s, l: Math.round(p.l + 16 * u) });
      });
    }
  }
  toneCache.set(map, tones);
  return tones;
}
class MapCanvas {
  constructor(canvas, o) {
    Object.assign(this, o);
    this.canvas = canvas;
    // What had been learnt by (an ISO time, or null for now), and whether the answers are silent
    // (before the capture); the scrubber moves both while it is dragged.
    this.asOf = o.asOf ?? null;
    this.quiet = Boolean(o.quiet);
    this.hover = null;            // what the pointer is over: {kind, ...}
    this.view = views.get(this.key) ?? { cx: 0, cy: 0, k: 1 };
    this.css = getComputedStyle(document.documentElement);
    // A grid over the map for finding the item under the pointer.
    this.grid = new Map();
    for (const p of this.items) {
      const g = `${Math.floor(p.x / 0.03)},${Math.floor(p.y / 0.03)}`;
      (this.grid.get(g) ?? this.grid.set(g, []).get(g)).push(p);
    }
    this.byId = new Map(this.items.map((p) => [p.id, p]));
    // Any change of the weather or the land fades rather than cuts (David, 2026-10-04).
    if (lastWeather && (!this.weather || lastWeather.key !== this.weather.key)) {
      this.fadeFrom = lastWeather;
      this.fadeStart = performance.now();
    } else if (!lastWeather && this.weather) this.fadeStart = performance.now();
    lastWeather = this.weather ?? null;
    if ((lastLand ?? null) !== (this.land ?? null)) { this.landFrom = lastLand; this.landStart = performance.now(); }
    lastLand = this.land ?? null;
    // Arrows: new ones draw themselves in, gone ones fade out, the rest change strength smoothly.
    const edgesNow = this.flows ? new Map(this.es.map((e) => [`${e.a}>${e.b}`, e])) : null;
    if (lastEdges || edgesNow) { this.edgeFrom = lastEdges ?? new Map(); this.edgeStart = performance.now(); }
    this.edgesNow = edgesNow ?? new Map();
    lastEdges = edgesNow;
    if (this.focus && this.focus !== lastBurst) this.burstStart = performance.now();
    lastBurst = this.focus ?? null;
    if (this.wind) {
      // The wind has its own canvas over the map, so its particles move without the map repainting.
      this.windCanvas = document.createElement('canvas');
      this.windCanvas.className = 'windlayer';
      this.windCanvas.style.cssText = 'position:absolute;left:0;top:0;pointer-events:none;';
      canvas.after(this.windCanvas);
    }
    if (this.today?.size) {
      this.blinkCanvas = document.createElement('canvas');
      this.blinkCanvas.className = 'blinklayer';
      this.blinkCanvas.style.cssText = 'position:absolute;left:0;top:0;pointer-events:none;';
      (this.windCanvas ?? canvas).after(this.blinkCanvas);
    }
    this.resize();
    this.bind();
    if (this.wind) this.blow();
    if (this.today?.size) this.blinkToday();
    // The observer also fires once when it starts; resizing a canvas clears it, so only a real change
    // of size resizes, and the picture is painted again at once rather than on the next frame.
    new ResizeObserver(() => {
      const w = this.canvas.parentElement.clientWidth || 800;
      const h = this.canvas.parentElement.clientHeight || Math.round(window.innerHeight * 0.7);
      if (w === this.w && h === this.h && (window.devicePixelRatio || 1) === this.dpr) return;
      this.resize();
      this.paint();
    }).observe(canvas.parentElement);
    this.draw();
  }

  resize() {
    const w = this.canvas.parentElement.clientWidth || 800;
    const h = this.canvas.parentElement.clientHeight || Math.round(window.innerHeight * 0.7);
    const dpr = window.devicePixelRatio || 1;
    this.w = w;
    this.h = h;
    this.pad = Math.min(this.padRight?.() ?? 0, w * 0.6);
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    this.canvas.style.width = `${w}px`;
    this.canvas.style.height = `${h}px`;
    this.dpr = dpr;
    this.s0 = Math.min(w - this.pad, h * 1.1) / 2.25;
    // The floating tools and Progress cover the map's edges; the starburst's markers stay clear of them.
    const r = this.canvas.getBoundingClientRect();
    const tb = document.getElementById('tools')?.getBoundingClientRect();
    const pb = document.getElementById('progress')?.getBoundingClientRect();
    const kb = document.querySelector('.key')?.getBoundingClientRect();
    const down = document.body.dataset.layout === 'v';
    this.insets = {
      left: tb && down ? Math.max(0, tb.right - r.left) : 0,
      top: tb && !down ? Math.max(0, tb.bottom - r.top) : 0,
      bottom: Math.max(pb && pb.height ? r.bottom - pb.top : 0, kb && kb.height ? r.bottom - kb.top : 0, 0),
    };
    for (const layer of [this.windCanvas, this.blinkCanvas]) {
      if (!layer) continue;
      layer.width = this.canvas.width; layer.height = this.canvas.height;
      layer.style.width = `${w}px`; layer.style.height = `${h}px`;
    }
  }

  /**
   * The wind: particles carried along the confusions' flow, leaving trails that fade, in the colour
   * of the axis that carries most of the wind where they are. Runs while the canvas is on the page;
   * a move of the map clears the trails.
   */
  blow() {
    const g = this.windCanvas.getContext('2d');
    const N = 900; const STEP = 0.0035; const LIFE = 140;
    const spawn = (p) => {
      const at = windSeed(this.wind, Math.random);
      if (!at) return null;
      p.x = at[0]; p.y = at[1]; p.age = 0; p.life = LIFE * (0.5 + Math.random());
      return p;
    };
    const ps = [];
    for (let i = 0; i < N; i += 1) { const p = spawn({}); if (p) { p.age = Math.floor(Math.random() * p.life); ps.push(p); } }
    if (!ps.length) return;
    const [mr, mg, mb] = this.rgb.meaning; const [rr, rg, rb] = this.rgb.reading;
    let seen = '';
    const frame = () => {
      if (!this.windCanvas.isConnected) return;
      if (this.quiet) { g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, this.windCanvas.width, this.windCanvas.height); requestAnimationFrame(frame); return; }
      const view = `${this.view.cx}|${this.view.cy}|${this.view.k}|${this.w}|${this.h}`;
      g.setTransform(1, 0, 0, 1, 0, 0);
      if (view !== seen) { g.clearRect(0, 0, this.windCanvas.width, this.windCanvas.height); seen = view; }
      g.globalCompositeOperation = 'destination-out';
      g.fillStyle = 'rgba(0,0,0,0.07)';
      g.fillRect(0, 0, this.windCanvas.width, this.windCanvas.height);
      g.globalCompositeOperation = 'source-over';
      g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      const paths = [new Path2D(), new Path2D()];
      for (const p of ps) {
        const v = windAt(this.wind, p.x, p.y);
        p.age += 1;
        const sp = v ? Math.hypot(v[0], v[1]) : 0;
        if (!v || p.age > p.life || sp < 0.04) { spawn(p); continue; }
        const k = Math.min(1, 2 / sp);
        const nx = p.x + v[0] * k * STEP; const ny = p.y + v[1] * k * STEP;
        const path = paths[v[2] >= 0.5 ? 0 : 1];
        path.moveTo(this.sx(p.x), this.sy(p.y));
        path.lineTo(this.sx(nx), this.sy(ny));
        p.x = nx; p.y = ny;
      }
      g.lineWidth = 1.4; g.lineCap = 'round';
      g.strokeStyle = `rgba(${mr},${mg},${mb},0.9)`; g.stroke(paths[0]);
      g.strokeStyle = `rgba(${rr},${rg},${rb},0.9)`; g.stroke(paths[1]);
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  }

  /**
   * Today's mistakes, blinking: a ring that radiates out from each and fades, about once a second and
   * a half (David, 2026-10-05: out only, not in and out), on its own canvas over the map so the map is
   * not repainted for it. Runs while the canvas is on the page.
   */
  blinkToday() {
    const g = this.blinkCanvas.getContext('2d');
    const frame = (t) => {
      if (!this.blinkCanvas.isConnected) return;
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.clearRect(0, 0, this.blinkCanvas.width, this.blinkCanvas.height);
      if (!this.quiet) {
        g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
        const phase = (t % 1400) / 1400;
        const ease = 1 - (1 - phase) ** 2;
        const r = 5 + 13 * ease;
        const w = this.wrongBy;
        for (const id of this.today) {
          const p = this.byId.get(id);
          if (!p || this.dim(p)) continue;
          const x = this.sx(p.x); const y = this.sy(p.y);
          if (x < -20 || x > this.w + 20 || y < -20 || y > this.h + 20) continue;
          const ax = (w.get(id)?.meaning ?? 0) >= (w.get(id)?.reading ?? 0) ? '--meaning' : '--reading';
          g.globalAlpha = (1 - phase) ** 1.5;
          g.strokeStyle = this.css.getPropertyValue(ax).trim();
          g.lineWidth = 2;
          g.beginPath();
          g.arc(x, y, r, 0, 2 * Math.PI);
          g.stroke();
        }
      }
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  }

  sx(x) { return (this.w - this.pad) / 2 + (x - this.view.cx) * this.s0 * this.view.k; }
  sy(y) { return this.h / 2 + (y - this.view.cy) * this.s0 * this.view.k; }
  wx(px) { return this.view.cx + (px - (this.w - this.pad) / 2) / (this.s0 * this.view.k); }
  wy(py) { return this.view.cy + (py - this.h / 2) / (this.s0 * this.view.k); }

  /** Only one kind's lines in the starburst while the lens's sector is hovered, or back to the chosen kinds. */
  previewKind(k) { this.kindPreview = k ?? null; this.draw(); }

  /** An item hovered from the panel (the lens): lit on the map with its card beside it, as if hovered there. */
  hoverItem(id, withTip = true) {
    const p = id === null || id === undefined ? null : this.byId.get(Number(id));
    if (!p || !this.visible(p)) { this.hover = null; this.hideTip?.(); this.draw(); return; }
    this.hover = { kind: 'item', id: p.id, by: 'panel' };
    if (withTip) this.showTipAt?.({ kind: 'item', id: p.id }, this.sx(p.x), this.sy(p.y)); else this.hideTip?.();
    this.draw();
  }

  /** A region shown as hovered, from outside the map (the panel), or none. */
  preview(region) {
    if (this.hover?.kind === 'item' || this.hover?.kind === 'arrow' || this.hover?.kind === 'link') return;
    this.hover = region === null || !this.map.regionById.has(region) ? null : { kind: 'region', region, by: 'panel' };
    this.draw();
  }

  flyTo(x, y, k) { this.view = { cx: x, cy: y, k }; views.set(this.key, this.view); this.draw(); }
  /** Zoom about the middle of the map in view, pan by screen pixels, or go back to the whole map (the keys and the buttons). */
  zoomBy(f) { this.view = { ...this.view, k: Math.max(0.8, Math.min(60, this.view.k * f)) }; views.set(this.key, this.view); this.draw(); }
  panBy(dx, dy) { const S = this.s0 * this.view.k; this.view = { ...this.view, cx: this.view.cx + dx / S, cy: this.view.cy + dy / S }; views.set(this.key, this.view); this.draw(); }
  reset() { this.view = { cx: 0, cy: 0, k: 1 }; views.set(this.key, this.view); this.draw(); }

  visible(p) { return !this.asOf || !p.learnt || String(p.it.s) <= this.asOf; }
  dim(p) { return (this.inFocus !== null && !this.inFocus(p.id)) || (this.connected !== null && !this.connected.has(p.id)); }
  /** The level whose names are drawn: pinned, or the zoom's, but never coarser than a focused region's children. */
  level() {
    if (this.pinned !== null) return this.pinned;
    const z = levelForZoom(this.map.levels, this.view.k);
    if (this.focusRegion === null) return z;
    const f = this.map.regionById.get(this.focusRegion).level;
    const below = this.map.levels.map((l) => l.level).find((l) => l > f) ?? f;
    return Math.max(z, below);
  }

  draw() {
    if (this.pending) return;
    this.pending = requestAnimationFrame(() => { this.pending = null; this.paint(); });
  }

  /** A region's outline (map units, from `regionOutline`), transformed to the screen. */
  stroke(c, segs, colour, width, dash, alpha) {
    c.globalAlpha = alpha;
    c.strokeStyle = colour;
    c.lineWidth = width;
    c.setLineDash(dash);
    c.beginPath();
    for (let i = 0; i < segs.length; i += 4) {
      c.moveTo(this.sx(segs[i]), this.sy(segs[i + 1]));
      c.lineTo(this.sx(segs[i + 2]), this.sy(segs[i + 3]));
    }
    c.stroke();
    c.setLineDash([]);
    c.globalAlpha = 1;
  }

  /**
   * How a region's name is drawn beside the focused region: its own names and those within it in
   * full, those that share its parent in between, the rest faint. Without a focus, all in full.
   */
  nameAlpha(rg) {
    if (this.focusRegion === null) return 0.95;
    if (this.within(rg, this.focusRegion) || this.within(this.map.regionById.get(this.focusRegion), rg.id)) return 0.95;
    const parent = this.map.regionById.get(this.focusRegion).parent;
    return parent !== null && this.within(rg, parent) ? 0.6 : 0.28;
  }

  /**
   * Territories: hard and easy regions at the level in view washed with their colour, the region
   * under the pointer and the focused one shaded, then the borders, coarser ones heavier, down to the
   * level in view. Drawn in map units under one transform.
   */
  paintTerritory(c, level, hovered, fg, muted) {
    const { byRank, fill } = this.territory;
    const S = this.s0 * this.view.k;
    c.save();
    c.setTransform(this.dpr * S, 0, 0, this.dpr * S, this.dpr * ((this.w - this.pad) / 2 - this.view.cx * S), this.dpr * (this.h / 2 - this.view.cy * S));
    // Only with a region focused (David, 2026-10-04: "nothing selected means no tint"): that
    // region's line, the regions it sits in and those within it, each in its broad region's family
    // of colours, from the broadest level down to the level in view. The level in view strongest,
    // each coarser one fainter beneath it, so drilling down keeps the colour of where you came from.
    if (this.focusRegion !== null) {
      const tones = regionTones(this.map);
      const focused = this.map.regionById.get(this.focusRegion);
      for (const rg of this.map.regions) {
        if (rg.level > level || !rg.linked) continue;
        if (!this.within(rg, this.focusRegion) && !this.within(focused, rg.id)) continue;
        const depth = this.map.levels.filter((l) => l.level > rg.level && l.level <= level).length;
        const t = tones.get(rg.id);
        if (!t) continue;
        c.globalAlpha = FILL_ALPHA[depth] ?? 0.03;
        c.fillStyle = `hsl(${t.h},${t.s}%,${t.l}%)`;
        c.fill(fill(rg.level, rg.id));
      }
    }
    // Harder and easier than chance: their colour around the edge, so the fills keep theirs.
    for (const rg of this.map.regions) {
      if (rg.level !== level) continue;
      const b = this.beyondAt(level, rg.id);
      if (!b) continue;
      c.globalAlpha = 0.8;
      c.strokeStyle = b === 'hard' ? HARD : EASY;
      c.lineWidth = 1.6 / S;
      c.setLineDash([5 / S, 4 / S]);
      c.stroke(fill(level, rg.id));
      c.setLineDash([]);
    }
    // The region under the pointer: shaded, and its own outline (the only border drawn when
    // nothing is selected).
    if (hovered !== null && hovered !== undefined) {
      const r = this.map.regionById.get(hovered);
      const b = this.beyondAt(r.level, r.id);
      c.globalAlpha = 0.16;
      c.fillStyle = b === 'hard' ? HARD : b === 'easy' ? EASY : fg;
      c.fill(fill(r.level, r.id));
      c.globalAlpha = 0.7;
      c.strokeStyle = b === 'hard' ? HARD : b === 'easy' ? EASY : fg;
      c.lineWidth = 1.4 / S;
      c.stroke(fill(r.level, r.id));
    }
    // The borders, only with a region selected (David, 2026-10-05: "Territory shouldn't show lines
    // by default"). The top rank is the map's broadest published level (on `shape`, the middle).
    const top = this.map.levels[0].level;
    const style = (rank) => (rank === 0 ? [1.4, [], 0.7] : rank <= top ? [2, [], 0.6] : rank === top + 1 && rank < 3 ? [1.1, [], 0.5] : [0.6, [1.5, 2.5], 0.45]);
    for (const [rank, path] of this.focusRegion === null ? [] : byRank) {
      if (rank > level) continue;
      const [w, dash, a] = style(rank);
      c.globalAlpha = a;
      c.strokeStyle = rank === 0 ? muted : fg;
      c.lineWidth = w / S;
      c.setLineDash(dash.map((d) => d / S));
      c.stroke(path);
    }
    c.setLineDash([]);
    if (this.focusRegion !== null) {
      const fr = this.map.regionById.get(this.focusRegion);
      const b = this.beyondAt(fr.level, fr.id);
      c.globalAlpha = 0.9;
      c.strokeStyle = b === 'hard' ? HARD : b === 'easy' ? EASY : fg;
      c.lineWidth = 1.8 / S;
      c.stroke(fill(fr.level, fr.id));
    }
    c.restore();
    c.globalAlpha = 1;
  }

  /** Map units to the canvas, as paintTerritory's. */
  toMap(c) {
    const S = this.s0 * this.view.k;
    c.setTransform(this.dpr * S, 0, 0, this.dpr * S, this.dpr * ((this.w - this.pad) / 2 - this.view.cx * S), this.dpr * (this.h / 2 - this.view.cy * S));
    return S;
  }

  /** The land `L` at `alpha`: the relief image (no contour lines: David, 2026-10-04). */
  paintLand(c, L, alpha) {
    c.save();
    this.toMap(c);
    c.imageSmoothingEnabled = true;
    c.imageSmoothingQuality = 'high';
    c.globalAlpha = alpha;
    c.drawImage(L.canvas, L.x0 - L.cell / 2, L.y0 - L.cell / 2, (L.nx + 1) * L.cell, (L.ny + 1) * L.cell);
    c.restore();
    c.globalAlpha = 1;
  }

  /** The weather: clouds per axis, at `alpha` (no item named over them: David, 2026-10-05). */
  paintWeather(c, w, alpha) {
    const F = w.field;
    c.save();
    this.toMap(c);
    c.globalAlpha = alpha;
    c.imageSmoothingEnabled = true;
    for (const axis of w.axes) {
      c.drawImage(cloudsImage(F, axis, w.rgb[axis]), F.x0 - F.cell / 2, F.y0 - F.cell / 2, (F.nx + 1) * F.cell, (F.ny + 1) * F.cell);
    }
    c.restore();
    c.globalAlpha = 1;
  }

  paint() {
    const c = this.canvas.getContext('2d');
    const v = (n) => this.css.getPropertyValue(n).trim();
    const fg = v('--fg'); const panel = v('--panel'); const muted = v('--muted');
    c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    c.fillStyle = panel;
    c.fillRect(0, 0, this.w, this.h);
    const k = this.view.k;
    const level = this.level();
    const inView = (p, m = 20) => { const x = this.sx(p.x); const y = this.sy(p.y); return x > -m && x < this.w + m && y > -m && y < this.h + m; };

    // Regions: those harder or easier than chance at the level in view, dashed; the focused one
    // solid; the one under the pointer, its preview, shaded.
    const hovered = this.hover?.kind === 'region' ? this.hover.region : null;
    {
      const t = this.landStart ? Math.min(1, (performance.now() - this.landStart) / FADE_MS) : 1;
      if (this.landFrom && t < 1) this.paintLand(c, this.landFrom, 1 - t);
      if (this.land) this.paintLand(c, this.land, t);
      if (t < 1) requestAnimationFrame(() => this.draw()); else this.landFrom = null;
    }
    if (this.territory) this.paintTerritory(c, level, hovered, fg, muted);
    else if (this.showRegions) {
      for (const rg of this.map.regions) {
        if (rg.level !== level || rg.id === this.focusRegion) continue;
        const b = this.beyondAt(level, rg.id);
        if (b) this.stroke(c, this.outline(level, rg.id), b === 'hard' ? HARD : EASY, 1.3, [5, 4], 0.75);
      }
    }
    if (hovered !== null && !this.territory) {
      const hr = this.map.regionById.get(hovered);
      const b = this.beyondAt(hr.level, hr.id);
      const segs = this.outline(hr.level, hr.id);
      this.stroke(c, segs, b === 'hard' ? HARD : b === 'easy' ? EASY : fg, 2.4, [], 0.55);
    }
    if (this.focusRegion !== null && !this.territory) {
      const fr = this.map.regionById.get(this.focusRegion);
      const b = this.beyondAt(fr.level, fr.id);
      this.stroke(c, this.outline(fr.level, fr.id), b === 'hard' ? HARD : b === 'easy' ? EASY : fg, 1.8, [], 0.9);
    }

    // Contours.
    if (this.contours) {
      for (const { level: lv, segs } of this.contours.lines) {
        const strong = Math.abs(lv);
        // Harder red, easier green.
        c.strokeStyle = lv > 0 ? `hsla(4,74%,52%,${0.25 + strong})` : `hsla(140,52%,40%,${0.25 + strong})`;
        c.lineWidth = 1.1;
        c.beginPath();
        for (let i = 0; i < segs.length; i += 4) {
          c.moveTo(this.sx(segs[i]), this.sy(segs[i + 1]));
          c.lineTo(this.sx(segs[i + 2]), this.sy(segs[i + 3]));
        }
        c.stroke();
      }
    }
    if (!this.quiet && (this.weather || this.fadeFrom)) {
      const t = this.fadeStart ? Math.min(1, (performance.now() - this.fadeStart) / FADE_MS) : 1;
      if (this.fadeFrom && t < 1) this.paintWeather(c, this.fadeFrom, 1 - t);
      if (this.weather) this.paintWeather(c, this.weather, t);
      if (t < 1) requestAnimationFrame(() => this.draw()); else this.fadeFrom = null;
    }
    // The glow where this week's wrong answers landed, under any colour.
    if (this.week && !this.quiet) {
      for (const [id, w] of this.wrongBy) {
        const p = this.byId.get(id);
        if (!p || !inView(p, 60) || this.dim(p) || !this.visible(p)) continue;
        const r = (10 + 7 * Math.sqrt(w.meaning + w.reading)) * Math.min(2, Math.sqrt(k));
        const col = w.meaning >= w.reading ? v('--meaning') : v('--reading');
        const g = c.createRadialGradient(this.sx(p.x), this.sy(p.y), 0, this.sx(p.x), this.sy(p.y), r);
        g.addColorStop(0, `${col}88`);
        g.addColorStop(1, `${col}00`);
        c.fillStyle = g;
        c.fillRect(this.sx(p.x) - r, this.sy(p.y) - r, 2 * r, 2 * r);
      }
    }
    // The selected item's starburst: lines to its learnt neighbours in the kinds chosen, coloured by
    // the kind, stronger the more relation types join the two; the line under the pointer in full.
    const sel = this.focus ? this.byId.get(this.focus) : null;
    this.linkHits = [];
    this.edgeMarks = [];
    if (sel) {
      const hl = this.hover?.kind === 'link' ? this.hover.id : null;
      // A new starburst grows out from its item; neighbours off the screen stop at its edge, as
      // a marker with their character there (David, 2026-10-05), which a click flies to. The markers
      // do not travel out with the lines: each appears in its place as its line arrives.
      const t = this.burstStart ? Math.min(1, (performance.now() - this.burstStart) / FADE_MS) : 1;
      const grow = t * t * (3 - 2 * t);
      if (t < 1) requestAnimationFrame(() => this.draw()); else this.burstStart = null;
      const m = 16;
      const ins = this.insets ?? { left: 0, top: 0, bottom: 0 };
      const box = [m + ins.left, m + ins.top, this.w - this.pad - m, this.h - ins.bottom - m];
      const x1 = this.sx(sel.x); const y1 = this.sy(sel.y);
      const selIn = x1 >= box[0] && x1 <= box[2] && y1 >= box[1] && y1 <= box[3];
      const kp = this.kindPreview;
      for (const l of this.links) {
        if (kp ? !l.kinds.has(kp) : !l.drawn) continue;
        const o = this.byId.get(l.id);
        if (!o || !this.visible(o)) continue;
        const s = Math.min(4, l.strength);
        const lk = kp ?? l.kind;
        const colour = v(`--${lk === 'meaning' ? 'kmeaning' : lk}`) || muted;
        let x2 = this.sx(o.x); let y2 = this.sy(o.y);
        // Off the screen: cut the line where it leaves the box.
        let edge = false;
        if (selIn && (x2 < box[0] || x2 > box[2] || y2 < box[1] || y2 > box[3])) {
          const dx = x2 - x1; const dy = y2 - y1;
          let f = 1;
          if (dx) f = Math.min(f, ((dx > 0 ? box[2] : box[0]) - x1) / dx);
          if (dy) f = Math.min(f, ((dy > 0 ? box[3] : box[1]) - y1) / dy);
          x2 = x1 + dx * f; y2 = y1 + dy * f;
          edge = true;
        }
        const xe = x1 + (x2 - x1) * grow; const ye = y1 + (y2 - y1) * grow;
        c.strokeStyle = colour;
        c.globalAlpha = l.id === hl ? 1 : 0.18 + 0.14 * s;
        c.lineWidth = l.id === hl ? 2.5 : 0.6 + 0.45 * s;
        c.beginPath();
        c.moveTo(x1, y1);
        c.lineTo(xe, ye);
        c.stroke();
        this.linkHits.push({ id: l.id, pts: [x1, y1, xe, ye] });
        if (edge) this.edgeMarks.push({ id: l.id, x: x2, y: y2, colour, alpha: Math.max(0, (grow - 0.85) / 0.15), strength: l.strength });
      }
      c.globalAlpha = 1;
      // Markers never overlap: the strongest links keep theirs, the rest end at the edge unmarked.
      const kept = [];
      for (const e of this.edgeMarks.sort((a, b) => b.strength - a.strength)) {
        if (!kept.some((k) => Math.hypot(k.x - e.x, k.y - e.y) < 23)) kept.push(e);
      }
      this.edgeMarks = kept;
    }
    // Dots: learnt as filled dots, not yet learnt as rings. A region under the pointer is previewed
    // by fading everything outside it.
    const hoverAt = hovered !== null && !this.focus && this.hover.by !== 'zone' ? this.map.regionAt.get(this.map.regionById.get(hovered).level) : null;
    this.outside = (p) => hoverAt !== null && hoverAt.get(p.id) !== hovered;
    const rDot = Math.min(4.5, 1.5 + 0.6 * Math.log2(Math.max(1, k)));
    // The arrivals' delays: spread over ARRIVE_STAGGER in id order, so a session's new items land one by one.
    if (this.arrivals && !this.arriveDelay) {
      const ids = [...this.arrivals].sort((a, b) => a - b);
      this.arriveDelay = new Map(ids.map((id, i) => [id, ids.length > 1 ? (i / (ids.length - 1)) * ARRIVE_STAGGER : 0]));
    }
    const arriving = this.arrivals && performance.now() - this.arriveStart < ARRIVE_MS + ARRIVE_STAGGER + 50 ? this.arriveDelay : null;
    for (const p of this.items) {
      if (!this.visible(p) || !inView(p)) continue;
      c.globalAlpha = this.dim(p) || p.out ? 0.12 : this.outside(p) ? 0.18 : p.faint ? 0.25 : 1;
      if (!p.learnt) {
        // Not learnt: the next level filled with a ring, beyond it a ring only (David, 2026-10-05).
        if (p.it.l <= this.M.meta.level + 1) {
          c.fillStyle = muted;
          c.beginPath();
          c.arc(this.sx(p.x), this.sy(p.y), rDot * 0.5, 0, 2 * Math.PI);
          c.fill();
        }
        c.strokeStyle = muted;
        c.lineWidth = 0.8;
        c.beginPath();
        c.arc(this.sx(p.x), this.sy(p.y), rDot * 0.9, 0, 2 * Math.PI);
        c.stroke();
        continue;
      }
      c.fillStyle = p.col ?? fg;
      // Newly learnt (the "Show them" of new answers): each grows in with a ripple, staggered (pass 4).
      let grow = 1;
      if (arriving?.has(p.id)) {
        const t = Math.max(0, Math.min(1, (performance.now() - this.arriveStart - arriving.get(p.id)) / ARRIVE_MS));
        grow = t < 1 ? 1 + 2.70158 * (t - 1) ** 3 + 1.70158 * (t - 1) ** 2 : 1;
        if (t < 1) {
          const ga = c.globalAlpha;
          c.globalAlpha = ga * (1 - t) * 0.8;
          c.strokeStyle = p.col ?? fg;
          c.lineWidth = 1.5;
          c.beginPath();
          c.arc(this.sx(p.x), this.sy(p.y), rDot + 4 + 18 * t, 0, 2 * Math.PI);
          c.stroke();
          c.globalAlpha = ga;
        }
      }
      if (grow <= 0) continue;
      c.beginPath();
      c.arc(this.sx(p.x), this.sy(p.y), ((this.week && this.involved.has(p.id)) ? rDot + 1.2 : rDot) * grow, 0, 2 * Math.PI);
      c.fill();
    }
    if (arriving && performance.now() - this.arriveStart < ARRIVE_MS + ARRIVE_STAGGER) requestAnimationFrame(() => this.draw());
    // The item under the pointer (or hovered in the panel): larger, at full strength, with a soft
    // halo, so it is plain which one is meant (David, 2026-10-05).
    const hov = this.hover?.kind === 'item' ? this.byId.get(this.hover.id) : null;
    if (hov && this.visible(hov) && inView(hov)) {
      const x = this.sx(hov.x); const y = this.sy(hov.y);
      const col = hov.col ?? fg;
      c.globalAlpha = 0.28;
      c.fillStyle = col;
      c.beginPath(); c.arc(x, y, rDot * 3.2, 0, 2 * Math.PI); c.fill();
      c.globalAlpha = 1;
      c.beginPath(); c.arc(x, y, rDot * 1.8, 0, 2 * Math.PI); c.fill();
      c.strokeStyle = fg; c.lineWidth = 1.4;
      c.beginPath(); c.arc(x, y, rDot * 1.8 + 1.5, 0, 2 * Math.PI); c.stroke();
    }
    c.globalAlpha = 1;
    if (sel) {
      c.strokeStyle = fg;
      c.lineWidth = 2;
      c.beginPath();
      c.arc(this.sx(sel.x), this.sy(sel.y), rDot + 5, 0, 2 * Math.PI);
      c.stroke();
    }
    // Arrows: each a tapering comet from the item asked to the item taken for, thin and faint at its
    // tail, full at its head, stopping short of the target's character. Weighted by the window
    // (recent and repeated stronger), and a long one-off quieter than a short one, which the eye
    // would otherwise weigh most.
    this.arrowHits = [];
    if (!this.quiet && (this.flows || this.edgeFrom)) {
      const t = this.edgeStart ? Math.min(1, (performance.now() - this.edgeStart) / FADE_MS) : 1;
      const ease = t * t * (3 - 2 * t);
      const weightOfEdge = (e) => e.w ?? e.n;
      const drawn = [];
      for (const [key, e] of this.edgesNow) {
        const old = this.edgeFrom?.get(key);
        drawn.push(old ? { e, w: weightOfEdge(old) + (weightOfEdge(e) - weightOfEdge(old)) * ease, grow: 1, fade: 1 }
          : { e, w: weightOfEdge(e), grow: ease, fade: ease });
      }
      if (this.edgeFrom && t < 1) {
        for (const [key, e] of this.edgeFrom) if (!this.edgesNow.has(key)) drawn.push({ e, w: weightOfEdge(e), grow: 1, fade: 1 - ease, gone: true });
      }
      if (t < 1) requestAnimationFrame(() => this.draw()); else this.edgeFrom = null;
      const ha = this.hover?.kind === 'arrow' ? this.hover.e : null;
      const rgbOf2 = (hex) => { const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex); return m ? [1, 2, 3].map((i) => parseInt(m[i], 16)).join(',') : '128,128,128'; };
      const axRgb = { meaning: rgbOf2(v('--meaning')), reading: rgbOf2(v('--reading')) };
      const SEG = 18;
      for (const { e, w: weight, grow, fade, gone } of drawn) {
        const a = this.byId.get(e.a);
        const b = this.byId.get(e.b);
        if (!a || !b || fade <= 0.01) continue;
        const col = axRgb[e.axes.has('meaning') ? 'meaning' : 'reading'];
        const x1 = this.sx(a.x); const y1 = this.sy(a.y); const x2 = this.sx(b.x); const y2 = this.sy(b.y);
        const len = Math.hypot(x2 - x1, y2 - y1);
        if (len < 6) continue;
        const mx = (x1 + x2) / 2 - (y2 - y1) * 0.15;
        const my = (y1 + y2) / 2 + (x2 - x1) * 0.15;
        // The curve, trimmed exactly: from `gapTail` off the source's dot to `gapHead` short of the
        // target's character, found on the curve itself (not by dropping whole samples, which left a
        // long arrow up to a sample's length short at each end); then sampled about every 8 px. A
        // new arrow grows from its source along it.
        const at = (u) => [(1 - u) ** 2 * x1 + 2 * (1 - u) * u * mx + u * u * x2, (1 - u) ** 2 * y1 + 2 * (1 - u) * u * my + u * u * y2];
        const gapHead = Math.min(len * 0.3, 10); const gapTail = Math.min(len * 0.15, 4);
        const solve = (from, to, gap, [px, py]) => { // the u between from and to at `gap` px from (px, py)
          let lo = from; let hi = to;
          for (let i = 0; i < 30; i += 1) {
            const mid = (lo + hi) / 2; const [qx, qy] = at(mid);
            if (Math.hypot(qx - px, qy - py) < gap) lo = mid; else hi = mid; // lo stays inside the gap
          }
          return (lo + hi) / 2;
        };
        const u0 = solve(0, 0.5, gapTail, [x1, y1]);
        const u1 = solve(1, 0.5, gapHead, [x2, y2]);
        const uEnd = u0 + (u1 - u0) * grow;
        const n = Math.max(SEG, Math.ceil(len / 8));
        const pts = [];
        for (let i = 0; i <= n; i += 1) pts.push(at(u0 + ((uEnd - u0) * i) / n));
        if (uEnd - u0 < 1e-3) continue;
        const faded = (this.focus && e.a !== this.focus && e.b !== this.focus) || (this.inFocus !== null && this.dim(a) && this.dim(b));
        const lengthTone = e.n > 1 ? 1 : 0.45 + 0.55 * Math.min(1, 160 / len);
        const alpha = fade * (e === ha ? 1 : faded ? 0.12 : Math.min(0.95, (0.35 + 0.5 * Math.min(1, weight)) * lengthTone));
        const head = (e === ha ? 2.6 : 1.6) + 1.2 * Math.sqrt(weight);
        const tail = 0.35;
        // The comet's outline: the curve offset either side by a width growing towards the head.
        const left = []; const right = [];
        pts.forEach(([x, y], i) => {
          const [px, py] = pts[Math.max(0, i - 1)]; const [nx, ny] = pts[Math.min(pts.length - 1, i + 1)];
          const tx = nx - px; const ty = ny - py; const tl = Math.hypot(tx, ty) || 1;
          const u = i / (pts.length - 1);
          const wd = (tail + (head - tail) * u ** 1.3) / 2;
          left.push([x - (ty / tl) * wd, y + (tx / tl) * wd]);
          right.push([x + (ty / tl) * wd, y - (tx / tl) * wd]);
        });
        const shape = new Path2D();
        shape.moveTo(...left[0]);
        for (const p of left.slice(1)) shape.lineTo(...p);
        for (const p of right.reverse()) shape.lineTo(...p);
        shape.closePath();
        const [sx0, sy0] = pts[0]; const [sx1, sy1] = pts.at(-1);
        const grad = c.createLinearGradient(sx0, sy0, sx1, sy1);
        grad.addColorStop(0, `rgba(${col},0.12)`);
        grad.addColorStop(1, `rgba(${col},1)`);
        c.globalAlpha = alpha;
        if (e.provs.has('acc')) {
          c.fillStyle = grad;
          c.fill(shape);
        } else {
          c.fillStyle = grad;
          c.globalAlpha = alpha * 0.3;
          c.fill(shape);
          c.globalAlpha = alpha;
          c.strokeStyle = grad;
          c.lineWidth = 0.9;
          c.stroke(shape);
        }
        // The head: a small point past the comet's end, along its last direction.
        const [hx0, hy0] = pts.at(-2); const ang = Math.atan2(sy1 - hy0, sx1 - hx0);
        const hs = 3 + head * 0.9;
        c.fillStyle = `rgba(${col},1)`;
        c.beginPath();
        c.moveTo(sx1 + hs * Math.cos(ang), sy1 + hs * Math.sin(ang));
        c.lineTo(sx1 + hs * 0.55 * Math.cos(ang + 2.2), sy1 + hs * 0.55 * Math.sin(ang + 2.2));
        c.lineTo(sx1 + hs * 0.55 * Math.cos(ang - 2.2), sy1 + hs * 0.55 * Math.sin(ang - 2.2));
        c.closePath();
        c.fill();
        if (!faded && !gone) this.arrowHits.push({ e, pts: pts.flat() });
      }
      c.globalAlpha = 1;
    }
    // Labels, most important first, never overlapping (like a map's place names). Region names of
    // the level in view come first, the biggest regions first; then the characters. At the whole map
    // only the few characters that matter most fit; zoom in and the rest appear.
    const taken = new Map();
    const clash = (r) => {
      for (let gx = Math.floor(r[0] / 40); gx <= Math.floor(r[2] / 40); gx += 1) {
        for (let gy = Math.floor(r[1] / 24); gy <= Math.floor(r[3] / 24); gy += 1) {
          for (const o of taken.get(`${gx},${gy}`) ?? []) if (r[0] < o[2] && r[2] > o[0] && r[1] < o[3] && r[3] > o[1]) return true;
        }
      }
      return false;
    };
    const put = (r) => {
      for (let gx = Math.floor(r[0] / 40); gx <= Math.floor(r[2] / 40); gx += 1) {
        for (let gy = Math.floor(r[1] / 24); gy <= Math.floor(r[3] / 24); gy += 1) (taken.get(`${gx},${gy}`) ?? taken.set(`${gx},${gy}`, []).get(`${gx},${gy}`)).push(r);
      }
    };
    this.regionHits = [];
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.lineJoin = 'round';
    // The curriculum's columns: the level at the head of each (the foot is under the legend).
    if (this.map.columns) {
      const y = this.sy(this.map.columnTop) - 10;
      c.font = `600 10px ${v('--sans') || 'sans-serif'}`;
      let lastX = -Infinity;
      for (const col of this.map.columns) {
        const x = this.sx(col.x);
        if (x < -10 || x > this.w + 10 || x - lastX < 16) continue;
        lastX = x;
        c.fillStyle = muted;
        c.fillText(col.label, x, Math.max(y, 8));
        put([x - 8, y - 6, x + 8, y + 6]);
      }
    }
    const regions = !this.showRegions ? [] : this.map.regions.filter((r) => r.level === level).sort((a, b) => b.members - a.members);
    for (const rg of regions) {
      const x = this.sx(rg.x);
      const y = this.sy(rg.y);
      if (x < -80 || x > this.w + 80 || y < -20 || y > this.h + 20) continue;
      const b = this.beyondAt(level, rg.id);
      const focused = this.focusRegion === rg.id;
      const hot = hovered === rg.id;
      const size = focused ? 14 : b ? 12 : 11;
      c.font = `600 ${size}px ${v('--sans') || 'sans-serif'}`;
      const w = c.measureText(rg.name).width;
      const box = [x - w / 2 - 2, y - size / 2 - 1, x + w / 2 + 2, y + size / 2 + 1];
      if (!focused && !hot && clash(box)) continue;
      put(box);
      const alpha = hot ? 1 : this.nameAlpha(rg);
      c.globalAlpha = alpha;
      c.strokeStyle = panel;
      c.lineWidth = 3;
      c.strokeText(rg.name, x, y);
      c.fillStyle = b === 'hard' ? HARD : b === 'easy' ? EASY : focused || hot || (this.focusRegion !== null && alpha > 0.9) ? fg : muted;
      c.fillText(rg.name, x, y);
      this.regionHits.push({ id: rg.id, r: box });
    }
    c.globalAlpha = 1;
    this.placed = [];
    const budget = Math.round(40 * k * k);
    let shown = 0;
    c.textBaseline = 'bottom';
    for (const p of this.labelOrder) {
      if (shown >= budget && p.pri < 1e7) break;
      if (!this.visible(p) || !inView(p, 0)) continue;
      if (this.connected && !this.connected.has(p.id)) continue;
      if (!p.learnt && k < 3) continue;
      if (p.out && p.pri < 5e8) continue;
      const important = p.pri >= 1e7;
      const size = [...p.it.c].length === 1 ? (important ? 17 : 14) : (important ? 14 : 12);
      c.font = `${important ? 600 : 400} ${size}px ${v('--glyph')}`;
      const w = c.measureText(p.it.c).width;
      const x = this.sx(p.x);
      const y = this.sy(p.y) - rDot - 1;
      const r = [x - w / 2 - 1, y - size - 1, x + w / 2 + 1, y + 1];
      if (clash(r)) continue;
      put(r);
      shown += 1;
      c.globalAlpha = this.dim(p) ? 0.2 : this.outside(p) ? 0.25 : p.faint ? 0.3 : p.learnt ? 1 : 0.55;
      c.strokeStyle = panel;
      c.lineWidth = 3;
      c.strokeText(p.it.c, x, y);
      c.fillStyle = p.learnt ? fg : muted;
      c.fillText(p.it.c, x, y);
      this.placed.push({ id: p.id, r });
    }
    c.textBaseline = 'middle';
    for (const e of this.edgeMarks ?? []) {
      const p = this.byId.get(e.id);
      c.globalAlpha = e.alpha;
      c.fillStyle = panel;
      c.strokeStyle = e.colour;
      c.lineWidth = this.hover?.kind === 'item' && this.hover.id === e.id ? 2.2 : 1.3;
      c.beginPath();
      c.arc(e.x, e.y, 11, 0, 2 * Math.PI);
      c.fill();
      c.stroke();
      c.fillStyle = fg;
      const n = [...p.it.c].length;
      c.font = `${n === 1 ? 13 : 9}px ${v('--glyph')}`;
      c.fillText(n > 2 ? `${[...p.it.c].slice(0, 2).join('')}…` : p.it.c, e.x, e.y + 0.5);
    }
    c.globalAlpha = 1;
  }

  itemAt(px, py) {
    const x = this.wx(px);
    const y = this.wy(py);
    const tol = 9 / (this.s0 * this.view.k);
    let best = null;
    let bd = tol * tol;
    for (let gx = Math.floor((x - tol) / 0.03); gx <= Math.floor((x + tol) / 0.03); gx += 1) {
      for (let gy = Math.floor((y - tol) / 0.03); gy <= Math.floor((y + tol) / 0.03); gy += 1) {
        for (const p of this.grid.get(`${gx},${gy}`) ?? []) {
          if (!this.visible(p) || (this.connected && !this.connected.has(p.id))) continue;
          const d = (p.x - x) ** 2 + (p.y - y) ** 2;
          if (d < bd) { bd = d; best = p; }
        }
      }
    }
    if (best) return best.id;
    const label = (this.placed ?? []).find((l) => px >= l.r[0] && px <= l.r[2] && py >= l.r[1] && py <= l.r[3]);
    return label ? label.id : null;
  }

  /**
   * What is under the pointer, in order: an item, an arrow, a line of the starburst, a region's
   * name; anywhere else, "up a level" when a region is focused.
   */
  hit(px, py) {
    const mark = (this.edgeMarks ?? []).find((e) => e.alpha > 0.5 && Math.hypot(e.x - px, e.y - py) < 12);
    if (mark) return { kind: 'item', id: mark.id, edge: true };
    const id = this.itemAt(px, py);
    if (id) return { kind: 'item', id };
    const near = (pts, tol) => {
      for (let i = 0; i + 3 < pts.length; i += 2) {
        const [x1, y1, x2, y2] = [pts[i], pts[i + 1], pts[i + 2], pts[i + 3]];
        const dx = x2 - x1; const dy = y2 - y1;
        const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / (dx * dx + dy * dy || 1)));
        if (Math.hypot(x1 + t * dx - px, y1 + t * dy - py) < tol) return true;
      }
      return false;
    };
    for (let i = (this.arrowHits ?? []).length - 1; i >= 0; i -= 1) if (near(this.arrowHits[i].pts, 5)) return { kind: 'arrow', e: this.arrowHits[i].e };
    for (const l of this.linkHits ?? []) if (near(l.pts, 3.5)) return { kind: 'link', id: l.id };
    // With an item selected everything else is faded, and a click elsewhere lets the item go.
    if (this.focus) return null;
    const name = (this.regionHits ?? []).find((h) => px >= h.r[0] && px <= h.r[2] && py >= h.r[1] && py <= h.r[3]);
    if (name) return { kind: 'region', region: name.id, by: 'name' };
    // Empty space: up a level when a region is focused. With none, on territories, the region
    // under the pointer shows its outline and shade (David, 2026-10-05), without its card or the
    // fading of everything else, so crossing the map is calm; a click goes into it.
    if (this.focusRegion !== null) return { kind: 'up' };
    if (!this.territory) return null;
    const zone = this.territory.T.regionAt(this.level(), this.wx(px), this.wy(py));
    return zone === null ? null : { kind: 'region', region: zone, by: 'zone' };
  }

  bind() {
    const cv = this.canvas;
    const tip = document.createElement('div');
    tip.className = 'tipcard';
    tip.hidden = true;
    cv.parentElement.append(tip);
    const local = (e) => { const r = cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    const place = (px, py) => {
      tip.hidden = false;
      const w = tip.offsetWidth;
      const h = tip.offsetHeight;
      tip.style.left = `${px + 16 + w > this.w ? Math.max(4, px - w - 12) : px + 16}px`;
      tip.style.top = `${Math.max(4, Math.min(py + 12, this.h - h - 4))}px`;
    };
    const showTip = (h, px, py) => {
      const key = h.kind === 'item' ? `i${h.id}` : h.kind === 'arrow' ? `a${h.e.a}>${h.e.b}` : h.kind === 'link' ? `l${h.id}` : h.kind === 'region' ? `r${h.region}` : h.kind;
      if (tip.dataset.key !== key) {
        tip.dataset.key = key;
        tip.classList.toggle('small', h.kind === 'region' || h.kind === 'up');
        if (h.kind === 'item') this.tip(h.id, tip);
        else if (h.kind === 'arrow') this.pairTip(h.e.a, h.e.b, tip, () => { if (tip.dataset.key === key) { this.pairTip(h.e.a, h.e.b, tip, () => {}); place(px, py); } });
        else if (h.kind === 'link') this.pairTip(this.focus, h.id, tip, () => { if (tip.dataset.key === key) { this.pairTip(this.focus, h.id, tip, () => {}); place(px, py); } });
        else if (h.kind === 'region') this.regionTip(h.region, tip, 'Click to go into it');
      }
      place(px, py);
    };
    this.showTipAt = showTip;
    this.hideTip = () => { tip.hidden = true; delete tip.dataset.key; };
    const setHover = (h) => {
      const was = this.hover;
      this.hover = h;
      const same = (a, b) => (a?.kind ?? null) === (b?.kind ?? null) && a?.region === b?.region && a?.by === b?.by && a?.id === b?.id && a?.e === b?.e;
      if (!same(was, h)) this.draw();
      cv.style.cursor = !h ? 'grab' : h.kind === 'up' ? 'zoom-out' : 'pointer';
    };
    const zoomAt = (px, py, f) => {
      const x = this.wx(px);
      const y = this.wy(py);
      const k = Math.max(0.8, Math.min(60, this.view.k * f));
      this.view = { k, cx: x - (px - (this.w - this.pad) / 2) / (this.s0 * k), cy: y - (py - this.h / 2) / (this.s0 * k) };
      views.set(this.key, this.view);
      this.draw();
    };
    cv.addEventListener('wheel', (e) => { e.preventDefault(); const [px, py] = local(e); zoomAt(px, py, Math.exp(-e.deltaY * 0.0022)); }, { passive: false });
    cv.addEventListener('dblclick', () => { this.view = { cx: 0, cy: 0, k: 1 }; views.set(this.key, this.view); this.draw(); });
    const pts = new Map();
    let last = null;
    let moved = 0;
    let hold = null;
    let held = false;
    cv.addEventListener('pointerdown', (e) => {
      cv.setPointerCapture(e.pointerId);
      pts.set(e.pointerId, local(e));
      last = null;
      moved = 0;
      held = false;
      clearTimeout(hold);
      // A long press shows the card where there is no hover (the iPad and the phone).
      if (e.pointerType !== 'mouse' && pts.size === 1) {
        const [px, py] = local(e);
        hold = setTimeout(() => {
          const h = moved <= 6 ? this.hit(px, py) : null;
          if (h && h.kind !== 'up' && h.by !== 'zone') { held = true; showTip(h, px, py); }
        }, 450);
      }
    });
    cv.addEventListener('pointermove', (e) => {
      const [px, py] = local(e);
      if (pts.has(e.pointerId)) {
        const prev = pts.get(e.pointerId);
        pts.set(e.pointerId, [px, py]);
        moved += Math.abs(px - prev[0]) + Math.abs(py - prev[1]);
        if (moved > 6) clearTimeout(hold);
        if (pts.size === 1) {
          this.view = { ...this.view, cx: this.view.cx - (px - prev[0]) / (this.s0 * this.view.k), cy: this.view.cy - (py - prev[1]) / (this.s0 * this.view.k) };
          views.set(this.key, this.view);
          this.draw();
        } else if (pts.size === 2) {
          const [p, q] = [...pts.values()];
          const d = Math.hypot(p[0] - q[0], p[1] - q[1]);
          if (last) zoomAt((p[0] + q[0]) / 2, (p[1] + q[1]) / 2, d / last);
          last = d;
        }
        if (moved > 6) { tip.hidden = true; setHover(null); }
        return;
      }
      if (e.pointerType !== 'mouse') return;
      const h = this.hit(px, py);
      setHover(h);
      if (!h || h.kind === 'up' || h.by === 'zone') { tip.hidden = true; delete tip.dataset.key; return; }
      showTip(h, px, py);
    });
    const up = (e) => {
      const was = pts.has(e.pointerId);
      pts.delete(e.pointerId);
      last = null;
      clearTimeout(hold);
      if (!was || moved > 6 || e.type === 'pointercancel') return;
      if (held) return;
      tip.hidden = true;
      delete tip.dataset.key;
      const [px, py] = local(e);
      const h = this.hit(px, py);
      if (h?.edge) {
        // A neighbour at the screen's edge: the map moves to it as it is chosen.
        const p = this.byId.get(h.id);
        this.view = { ...this.view, cx: p.x, cy: p.y };
        views.set(this.key, this.view);
      }
      if (h?.kind === 'item') return this.onItem(h.id);
      // With an item selected, a click anywhere else lets it go first.
      if (this.focus) return this.onItem(null);
      if (h?.kind === 'arrow') return this.onItem(h.e.a);
      if (h?.kind === 'region') return this.onRegion(h.region);
      if (h?.kind === 'up' || (!h && this.focusRegion !== null)) {
        const f = this.map.regionById.get(this.focusRegion);
        return this.onRegion(f?.parent ?? null);
      }
      return null;
    };
    cv.addEventListener('pointerup', up);
    cv.addEventListener('pointercancel', up);
    cv.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') { tip.hidden = true; delete tip.dataset.key; setHover(null); } });
  }
}
