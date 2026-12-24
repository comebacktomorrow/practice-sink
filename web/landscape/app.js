// The landscape page (LANDSCAPE-BUILD-BRIEF.md §2): the map fills the window and everything floats
// over it (David, 2026-10-05; docs/proposals/LANDSCAPE-NOTES-PLAN.md, pass 3): one bar of tools,
// across the top or down the side; Progress along the bottom; and a panel on the right with search
// at its top, holding what is selected, or the overview and the lists. State lives in the URL hash,
// so any view can be linked to. The page draws, zooms and filters; everything that needs the terrain
// file or the twins is the sink's (§4), fetched from /admin/landscape/data/.

import { prepare, resolve, biggestPair } from './lib/model.js';
import { addCurriculum } from './lib/curriculum.js';
import * as map from './views/map.js';

const DEFAULTS = {
  item: '', axis: 'both', prov: 'match', clean: '0', drop: '0',
  map: 'meaning', colour: 'none', glow: '1', blink: '0', contours: '1', types: 'rkw', ghosts: 'next', burned: 'show',
  win: '7', day: '', asof: '', len: '',
  level: '', region: '', regions: '1', rstyle: 'outline', flows: '1', kinds: '', panel: '',
  pane: 'map', sort: '', order: 'rule_meaning_same_slot', screen: '', weak: '',
  land: 'relief', wx: 'clouds', wind: '', fall: 'leech', fade: '1', lq: 'enhanced',
  rk: 'level', rlo: '', rhi: '', layout: 'h', labels: 'compact', theme: 'auto', key: '', stab: 'map', hist: '', with: '',
};
const DATA = '/admin/landscape/data';

const $ = (id) => document.getElementById(id);
let M;
let stats = null;
let status = null;
let state = { ...DEFAULTS };
let arrivals = null;          // items learnt since the last load, animated in once (pass 4)

// ---------------------------------------------------------------------------------------------
// State in the hash

function readHash() {
  const p = new URLSearchParams(location.hash.slice(1));
  const raw = Object.fromEntries(p);
  state = { ...DEFAULTS, ...Object.fromEntries([...p].filter(([k]) => k in DEFAULTS)) };
  // Links from before the colour and the week's glow were separated.
  if (state.colour === 'week') state.colour = 'none';
  // Links from before the types became three switches, the lists moved into the panel, and the
  // contour lines became a switch.
  if (raw.types) state.types = { all: 'rkw', kanji: 'k', words: 'w', radicals: 'r' }[raw.types] ?? raw.types;
  if (raw.tab === 'lists' && raw.list) state.pane = raw.list;
  if (raw.height === 'none') state.contours = '0';
}
function writeHash() {
  const p = new URLSearchParams(Object.entries(state).filter(([k, v]) => DEFAULTS[k] !== v));
  history.replaceState(null, '', `#${p}`);
}
export function set(patch) {
  // A pair (`with`) belongs to the item it was chosen with: choosing another item lets it go.
  if ('item' in patch && !('with' in patch)) patch = { ...patch, with: '' };
  state = { ...state, ...Object.fromEntries(Object.entries(patch).map(([k, v]) => [k, v === null || v === undefined ? '' : String(v)])) };
  writeHash();
  render();
}

// ---------------------------------------------------------------------------------------------
// Data

async function getJson(what) {
  const r = await fetch(`${DATA}/${what}`, { credentials: 'same-origin' });
  if (r.status === 401) { location.href = '/admin'; throw new Error('signed out'); }
  if (!r.ok) {
    let text = `${r.status}`;
    try { text = (await r.json()).error ?? text; } catch { /* not JSON */ }
    const err = new Error(text);
    err.status = r.status;
    throw err;
  }
  return r.json();
}

async function load() {
  const [atlas, learner] = await Promise.all([getJson('atlas'), getJson('learner')]);
  M = prepare(atlas, learner);
  addCurriculum(M);
  stats = await getJson('stats').catch(() => null);
  status = await getJson('status').catch(() => null);
}

/** Every minute: new statistics are taken in; new answers wait for David to ask (the map would move under him). */
async function poll() {
  try {
    const s = await getJson('status');
    status = s;
    if (s.stats.computed && s.stats.computed !== stats?.computed) {
      stats = (await getJson('stats').catch(() => stats)) ?? stats;
      render();
    }
    $('newer').hidden = !(s.stamp && s.stamp !== M.meta.stamp);
  } catch {
    // The receiver restarting; try again next time.
  }
}

/**
 * Drop-down menus are <details> elements: one open at a time, closed by a click elsewhere or Escape.
 * Exported so a view can wire the menus it adds.
 */
export function menus(root) {
  for (const d of root.querySelectorAll('details.dd')) {
    if (d.dataset.wired) continue;
    d.dataset.wired = '1';
    d.addEventListener('toggle', () => {
      if (d.open) for (const o of document.querySelectorAll('details.dd[open]')) if (o !== d) o.open = false;
    });
  }
}
document.addEventListener('pointerdown', (e) => {
  for (const d of document.querySelectorAll('details.dd[open]')) if (!d.contains(e.target)) d.open = false;
});
// Escape closes an open menu; with none open, it lets go of the selection: the item, then the
// region (critique, 2026-10-05). A field being typed in keeps its own Escape.
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || !M) return;
  const open = document.querySelectorAll('details.dd[open]');
  if (open.length) { for (const d of open) d.open = false; return; }
  if (e.target.closest?.('input, select, textarea')) return;
  if (state.item) set({ item: '' });
  else if (state.region) set({ region: '' });
});

/** What the data is, for the settings' About. */
function dataline() {
  const m = M.meta;
  const when = (iso) => new Date(iso).toLocaleString('en-AU', { dateStyle: 'medium', timeStyle: 'short' });
  const s = status?.stats;
  const figures = !stats ? (s?.state === 'running' ? 'statistics being computed' : 'no statistics yet')
    : `statistics of ${when(stats.computed)}${s && !s.current ? (s.state === 'running' ? ', newer ones being computed' : ', newer answers to be counted') : ''}`;
  return `${m.first ?? '?'} to ${m.last ?? '?'} · ${m.answers} answers, ${m.wrong} wrong · ${m.learnt} learnt items, level ${m.level}`
    + ` · terrain ${M.atlasMeta.terrain} · ${figures}`;
}

// ---------------------------------------------------------------------------------------------
// Rendering

function filters(over = {}) {
  const s = { ...state, ...over };
  return { axis: s.axis, prov: s.prov, clean: s.clean === '1', dropTop: s.drop === '1' };
}

// ---------------------------------------------------------------------------------------------
// Keeping the reader's place (critique, 2026-10-05): every change redraws the controls and the
// panel, so the control that had the focus gets it back, and every box keeps how far it was
// scrolled. The panel's are remembered per view (its pane, item and region), so going back to a
// list finds it where it was left.

const ROOTS = ['main', 'tools', 'progress'];
const scrolled = new Map();   // `${root}\n${view}\n${path}` → [top, left]
let shownView = '';
const viewOf = (s) => `${s.pane}|${s.item}|${s.region}|${s.panel}`;

/**
 * Where `el` is under `root`, as a selector that finds the same place in the redrawn page: each step
 * counted among the siblings of its first class, so layers the map adds beside it do not move it.
 */
function pathOf(el, root) {
  const parts = [];
  for (let e = el; e && e !== root; e = e.parentElement) {
    const tag = e.tagName.toLowerCase();
    const cls = e.classList[0];
    const sibs = [...e.parentElement.children].filter((x) => (cls ? x.classList.contains(cls) : true));
    parts.unshift(cls ? `${tag}:nth-child(${sibs.indexOf(e) + 1} of .${CSS.escape(cls)})` : `${tag}:nth-child(${sibs.indexOf(e) + 1})`);
  }
  return `#${root.id} > ${parts.join(' > ')}`;
}

/** A control by what it does (its id or data-* attributes), else by where it is. */
function selectorOf(el, root) {
  if (el.id) return `#${CSS.escape(el.id)}`;
  const data = [...el.attributes].filter((a) => a.name.startsWith('data-') && a.name !== 'data-wired');
  if (data.length) return `#${root.id} ${el.tagName.toLowerCase()}${data.map((a) => `[${a.name}="${CSS.escape(a.value)}"]`).join('')}`;
  const menu = el.tagName === 'SUMMARY' && el.parentElement?.id;
  return menu ? `#${CSS.escape(menu)} > summary` : pathOf(el, root);
}

function rememberPlace() {
  const roots = ROOTS.map($);
  for (const root of roots) {
    const view = root.id === 'main' ? shownView : '';
    const prefix = `${root.id}\n${view}\n`;
    for (const k of scrolled.keys()) if (k.startsWith(prefix)) scrolled.delete(k);
    for (const el of root.querySelectorAll('*')) {
      if (el.scrollTop || el.scrollLeft) scrolled.set(prefix + pathOf(el, root), [el.scrollTop, el.scrollLeft]);
    }
  }
  const a = document.activeElement;
  const root = a && roots.find((r) => r.contains(a));
  if (!root) return null;
  const typed = a.matches('input[type="search"]') ? { value: a.value, from: a.selectionStart, to: a.selectionEnd, open: a.form?.querySelector('.results')?.hidden === false } : null;
  return { sel: selectorOf(a, root), typed };
}

function restorePlace(focus) {
  const view = viewOf(state);
  for (const [k, [top, left]] of scrolled) {
    const [rootId, v, path] = k.split('\n');
    if (v !== (rootId === 'main' ? view : '')) continue;
    const el = document.querySelector(path);
    if (el) { el.scrollTop = top; el.scrollLeft = left; }
  }
  shownView = view;
  if (!focus) return;
  let el = null;
  try { el = document.querySelector(focus.sel); } catch { /* a selector the redraw no longer has */ }
  if (!el) return;
  el.focus({ preventScroll: true });
  if (focus.typed && el.matches('input[type="search"]') && focus.typed.value) {
    el.value = focus.typed.value;
    el.setSelectionRange(focus.typed.from, focus.typed.to);
    // The results open again only if they were open (a pick closes them).
    if (focus.typed.open) el.dispatchEvent(new Event('input'));
  }
}

function render() {
  const place = rememberPlace();
  const root = document.documentElement;
  if (state.theme === 'light' || state.theme === 'dark') root.dataset.theme = state.theme; else delete root.dataset.theme;
  document.body.dataset.layout = state.layout === 'v' ? 'v' : 'h';
  document.body.classList.toggle('compact', state.layout !== 'v' && state.labels !== 'words');
  const main = $('main');
  // A menu left open stays open across the redraw its own button caused.
  const open = [...document.querySelectorAll('#tools details.dd[open], #progress details.dd[open]')].map((d) => d.id);
  main.replaceChildren();
  $('tools').replaceChildren();
  $('progress').replaceChildren();
  const top = biggestPair(resolve(M, filters({ drop: '0' })));
  const ctx = {
    M, state, set, stats, list: resolve(M, filters()), esc, menus,
    bar: $('tools'), timebar: $('progress'), dataline: dataline(),
    dropLabel: top ? `without ${M.name(top.a)} ↔ ${M.name(top.b)} (${top.n})` : 'without the biggest pair',
    // An item as HTML: its characters, with a small type tag when another learnt item shares them.
    nm: (id, cls = 'item') => `<span class="${cls}" title="${esc(`${M.item(id)?.m ?? ''} · ${M.item(id)?.r ?? ''}`)}">${esc(M.glyph(id))}</span>${M.tag(id) ? `<sup class="tag">${esc(M.tag(id))}</sup>` : ''}`,
    pairEvidence: (a, b) => getJson(`pair?a=${a}&b=${b}`),
    arrivals,
  };
  map.render(main, ctx);
  for (const id of open) { const d = document.getElementById(id); if (d) d.open = true; }
  restorePlace(place);
}

export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

async function main() {
  readHash();
  await load();
  $('loadNewer').onclick = async () => {
    $('newer').hidden = true;
    const before = new Set(M.learnt);
    await load();
    arrivals = [...M.learnt].filter((id) => !before.has(id));
    render();
    arrivals = null;
  };
  window.addEventListener('hashchange', () => { readHash(); render(); });
  render();
  setInterval(poll, 60_000);
}

main().catch((err) => {
  // What failed, and where to look next (critique, 2026-10-05).
  const box = document.createElement('div');
  box.className = 'loading failed';
  const head = document.createElement('p');
  head.textContent = err.status === 503 ? `No landscape yet: ${err.message}.` : `The landscape didn't load: ${err.message}.`;
  const next = document.createElement('p');
  next.className = 'muted small';
  next.append(err.status === 503 ? 'The sink makes it once a terrain is installed. ' : 'Reload to try again. ', 'The ');
  const a = document.createElement('a');
  a.href = '/admin';
  a.textContent = "sink's admin page";
  next.append(a, ' shows its state.');
  box.append(head, next);
  $('main').replaceChildren(box);
  console.error(err);
});
