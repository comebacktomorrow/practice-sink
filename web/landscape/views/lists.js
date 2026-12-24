// The lists (LANDSCAPE-BUILD-BRIEF.md §2.4), shown in the map's panel: plain tables for the questions the pictures answered
// badly (VISUALISATION-REPORT.md §9.2: T1, T4 and T5 asked for rankings and counts). Every row
// leads to its item on the map. The figures against chance are the sink's (its statistics); the
// page only sorts and filters.

import { GRADES, MIN_ANSWERS, TOO_EARLY, gradeInfo, healthAll, healthOf, isGraded } from '../lib/health.js';
import { KINDS, TYPE_LABEL, edges, stability } from '../lib/model.js';
import { STAGES } from './card.js';
import { caseFor, MAPS } from './map.js';
import { regionCounts, srsGauge, oeMeter, axisMeters, gaugeKey } from './charts.js';

export const LISTS = {
  pairs: 'Pairs',
  guess: 'Weakest guesses',
  links: 'Links',
  regions: 'Regions',
  leeches: 'Leeches',
};

/**
 * One list, in the panel (David, 2026-10-05: the lists come into the map's panel). Every row leads
 * to its item or region on the map.
 */
export function listPane(box, ctx, which) {
  ({ pairs, guess, links, regions, leeches })[LISTS[which] ? which : 'pairs'](box, ctx);
  for (const el of box.querySelectorAll('[data-go]')) el.onclick = () => ctx.set({ item: el.dataset.go, with: el.dataset.with ?? '', region: '' });
  for (const el of box.querySelectorAll('[data-region]')) el.onclick = () => ctx.set({ region: el.dataset.region, item: '' });
}

/** A header that sorts its column, with the current direction shown. */
const sortHead = (ctx, key, label, cls = '') => {
  const [cur, dir] = (ctx.state.sort || '').split(':');
  const on = cur === key;
  return `<th class="${cls} sortable" data-sort="${key}">${ctx.esc(label)}${on ? (dir === 'asc' ? ' ▲' : ' ▼') : ''}</th>`;
};
const bindSort = (box, ctx) => {
  for (const th of box.querySelectorAll('th[data-sort]')) {
    th.onclick = () => {
      const [cur, dir] = (ctx.state.sort || '').split(':');
      ctx.set({ sort: `${th.dataset.sort}:${cur === th.dataset.sort && dir !== 'asc' ? 'asc' : 'desc'}` });
    };
  }
};
const sorted = (ctx, rows, keys, fallback) => {
  const [cur, dir] = (ctx.state.sort || '').split(':');
  const key = keys[cur];
  if (!key) return rows.sort(fallback);
  const sign = dir === 'asc' ? 1 : -1;
  return rows.sort((a, b) => sign * (key(a) > key(b) ? 1 : key(a) < key(b) ? -1 : 0) || fallback(a, b));
};

// ---- T1: every pair, stable or once ------------------------------------------------------------

function pairs(box, ctx) {
  const { M, esc } = ctx;
  const es = edges(ctx.list);
  const reverse = new Map(es.map((e) => [`${e.a}>${e.b}`, e]));
  const rows = sorted(ctx, es, {
    asked: (e) => M.glyph(e.a), health: (e) => healthRank(M, e.a), taken: (e) => M.glyph(e.b), times: (e) => e.n, days: (e) => e.days.size,
    last: (e) => [...e.days].sort().at(-1), links: (e) => M.kindsBetween(e.a, e.b).length,
  }, (x, y) => y.days.size - x.days.size || y.n - x.n || x.a - y.a);
  const stable = es.filter((e) => stability(e) === 'stable').length;
  const once = es.filter((e) => stability(e) === 'once').length;
  box.innerHTML = `<h2>Who was taken for whom</h2>
    <p class="muted small">Asked → taken for, under the switches above. Times are encounters (a retry in the same encounter counts once).
      Stable: seen on two days or more. ${es.length} pairs: ${stable} stable, ${es.length - stable - once} repeated within a day, ${once} once.</p>
    <div class="scrollx"><table><thead><tr>${sortHead(ctx, 'asked', 'asked')}${sortHead(ctx, 'health', 'its health')}<th></th>${sortHead(ctx, 'taken', 'taken for')}
      ${sortHead(ctx, 'times', 'times', 'num')}${sortHead(ctx, 'days', 'days', 'num')}${sortHead(ctx, 'last', 'last')}${sortHead(ctx, 'links', 'links')}<th>back</th><th></th><th>answers</th></tr></thead>
    <tbody>${rows.map((e) => {
      const back = reverse.get(`${e.b}>${e.a}`);
      const kinds = M.kindsBetween(e.a, e.b);
      const texts = [...new Set(e.list.map((c) => `${c.ax === 'meaning' ? 'M' : 'R'} ${c.tx}`))];
      return `<tr class="click" data-go="${e.a}" data-with="${e.b}">
        <td>${ctx.nm(e.a)}</td>
        <td>${healthBadge(M, e.a)}</td>
        <td>${[...e.axes].map((ax) => `<span class="ax-${ax}" title="${ax}">${ax === 'meaning' ? 'M' : 'R'}</span>`).join('')}</td>
        <td>${ctx.nm(e.b)}</td>
        <td class="num">${e.n}</td><td class="num">${e.days.size}</td><td class="small muted">${esc([...e.days].sort().at(-1).slice(5))}</td>
        <td>${kinds.length ? kinds.map((k) => `<span class="chip k-${k}">${esc(KINDS.find((x) => x.key === k).label)}</span>`).join('') : '<span class="chip k-none">none</span>'}</td>
        <td class="num">${back ? `↺ ${back.n}` : ''}</td>
        <td class="small muted">${stability(e)}${e.provs.has('acc') ? '' : ', no account'}</td>
        <td class="small">${texts.slice(0, 3).map((t) => esc(t)).join(', ')}${texts.length > 3 ? ' …' : ''}</td></tr>`;
    }).join('')}</tbody></table></div>`;
  bindSort(box, ctx);
}

// ---- T4: where the tile order's guess is weakest --------------------------------------------------

const ORDERS = {
  rule: "the phone's rule (today)",
  rule_with_meaning: '+ meaning links',
  rule_meaning_same_slot: '+ meaning links, parts only in the same place',
  history_with_meaning: 'history first, then + meaning links',
};
const EXACT = ['reading_exact', 'meaning_exact'];
const DECIDER = {
  exact: 'only it matched the answer exactly',
  sources: 'it had more kinds of evidence',
  history: 'you named it before',
  affinity: 'same kind of item',
  look: 'WaniKani look-alike',
  part: 'shares a part',
  id: 'a tie, broken by id',
};

/** What put an order's first tile ahead of its second, for the lexicographic rule. */
function decider(keys) {
  if (!keys || keys.length < 2) return 'exact';
  const [a, b] = keys;
  const ex = (t) => t.src.some((s) => EXACT.includes(s));
  if (ex(a) !== ex(b)) return 'exact';
  if (a.src.length !== b.src.length) return 'sources';
  if (a.aff !== b.aff) return 'affinity';
  if (a.src.includes('visually_similar') !== b.src.includes('visually_similar')) return 'look';
  if (a.src.includes('shares_kanji') !== b.src.includes('shares_kanji')) return 'part';
  return 'id';
}

function guess(box, ctx) {
  const { M, state, esc, stats } = ctx;
  const order = ORDERS[state.order] ? state.order : 'rule_meaning_same_slot';
  const screens = M.screens.filter((b) => b.tiles && (state.axis === 'both' || b.ax === state.axis));
  const place = (b, o) => b.orders[o].indexOf(b.target);
  const decide = (b, o) => {
    if (o === 'history_with_meaning') {
      const [x, y] = b.orders[o];
      const h = (id) => b.tiles.find((t) => t.id === id)?.hist?.n ?? 0;
      return h(x) !== h(y) ? 'history' : decider(b.keys.rule_with_meaning);
    }
    return decider(b.keys[o]);
  };
  const all = state.weak === 'all';
  const shown = screens.filter((b) => all || place(b, order) >= 2);
  const rows = sorted(ctx, [...shown], {
    day: (b) => b.ts, place: (b) => place(b, order), phone: (b) => place(b, 'rule'), decided: (b) => DECIDER[decide(b, order)],
  }, (x, y) => place(y, order) - place(x, order) || (y.ts > x.ts ? 1 : -1));
  const groups = new Map();
  for (const b of screens) {
    const d = decide(b, order);
    const g = groups.get(d) ?? { n: 0, first: 0 };
    g.n += 1;
    if (place(b, order) === 0) g.first += 1;
    groups.set(d, g);
  }
  const first = screens.filter((b) => place(b, order) === 0).length;
  const firstRule = screens.filter((b) => place(b, 'rule') === 0).length;
  const shuffled = screens.filter((b) => b.order === 'shuffled').length;
  const recorded = screens.filter((b) => Number.isInteger(b.pos)).length;
  const random = screens.reduce((s, b) => s + 1 / b.tiles.length, 0);
  const selected = shown.find((b) => b.at === state.screen) ?? null;
  box.innerHTML = `<h2>Where the guess is weakest</h2>
    <p class="small">Order: ${Object.entries(ORDERS).map(([k, v]) => `<button type="button" data-order="${k}" aria-pressed="${k === order}">${esc(v)}</button>`).join(' ')}</p>
    <div class="stat">Your choice was first <b>${first} of ${screens.length}</b> in this order; ${firstRule} in the phone's. A tile at random would be first about
      ${random.toFixed(0)} times${stats?.belief ? ` (the sink's ${stats.belief.orders[order] ? `1,000 random draws: ${stats.belief.orders[order].twinMean.toFixed(1)}` : 'draws'})` : ''}.
      Screens shown shuffled: <b>${shuffled}</b>; with the chosen tile's place recorded: ${recorded}. Until shuffled screens accumulate, every figure here is scored on
      screens whose order you saw, so agreement with the phone's order may be partly the order's own doing.</div>
    <h3>By what decided first place</h3>
    <table><thead><tr><th>first place decided by</th><th class="num">right</th></tr></thead><tbody>
      ${[...groups].sort((a, b) => b[1].n - a[1].n).map(([d, g]) => `<tr><td class="small">${esc(DECIDER[d])}</td><td class="num">${g.first} of ${g.n}${g.n <= 2 ? ' <span class="few">few</span>' : ''}</td></tr>`).join('')}</tbody></table>
    <p class="muted small">An order with no probabilities is calibrated when a first place decided by strong evidence (an exact match) is right more often than one decided by a tie.</p>
    <h3>${all ? 'Every screen' : 'Screens where your choice sat third or lower'} <span class="muted">${shown.length}</span>
      <span class="link small" data-weak="${all ? '' : 'all'}">${all ? 'third or lower only' : 'every screen'}</span></h3>
    <div class="scrollx"><table><thead><tr>${sortHead(ctx, 'day', 'day')}<th>asked</th><th>typed</th><th>chosen</th>${sortHead(ctx, 'place', 'place', 'num')}${sortHead(ctx, 'phone', 'phone', 'num')}${sortHead(ctx, 'decided', 'first place decided by')}</tr></thead>
    <tbody>${rows.map((b) => `<tr class="click${selected === b ? ' sel' : ''}" data-screen="${esc(b.at)}"><td class="small muted">${esc(b.day.slice(5))}</td>
      <td>${ctx.nm(b.s)}</td><td class="ax-${b.ax}">${esc(b.tx)}</td><td>${ctx.nm(b.target)}</td>
      <td class="num">${place(b, order) + 1}</td><td class="num muted">${place(b, 'rule') + 1}</td><td class="small muted">${esc(DECIDER[decide(b, order)])}</td></tr>`).join('')}</tbody></table></div>
    ${selected ? screenCard(ctx, selected, order) : ''}`;
  for (const b of box.querySelectorAll('[data-order]')) b.onclick = () => ctx.set({ order: b.dataset.order });
  box.querySelector('[data-weak]').onclick = (e) => ctx.set({ weak: e.target.dataset.weak });
  for (const tr of box.querySelectorAll('tr[data-screen]')) tr.onclick = () => ctx.set({ screen: tr.dataset.screen === state.screen ? '' : tr.dataset.screen });
  bindSort(box, ctx);
}

function screenCard(ctx, b, order) {
  const { M, esc } = ctx;
  const byId = new Map(b.tiles.map((t) => [t.id, t]));
  const mark = (on, title, text = '●') => (on ? `<span class="mark" title="${esc(title)}">${text}</span>` : '<span class="mark muted">·</span>');
  const rows = b.orders[order].map((id, i) => {
    const t = byId.get(id);
    const it = M.item(id);
    const exact = t.src.filter((s) => EXACT.includes(s));
    return `<tr${id === b.target ? ' class="sel"' : ''}><td class="num">${i + 1}</td><td><span class="link" data-go="${id}">${ctx.nm(id)}</span> ${id === b.target ? '★' : ''}</td>
      <td class="small muted">${esc(it?.m ?? '')} · ${esc(it?.r ?? '')}</td>
      <td>${mark(exact.length, exact.join(', '))}</td>
      <td>${mark(t.src.includes('visually_similar'), 'a look-alike')}</td>
      <td>${t.src.includes('shares_kanji') ? `<span class="mark" title="shares a part${t.slot ? `: ${t.slot.join(', ')}` : ''}">${t.slot ? '◆' : '◇'}</span>` : mark(false)}</td>
      <td>${mark(t.mean?.length, (t.mean ?? []).join(', '))}</td>
      <td class="num">${t.hist ? t.hist.n : '<span class="muted">·</span>'}</td>
      ${Object.keys(ORDERS).map((o) => `<td class="num${o === order ? '' : ' muted'}">${b.orders[o].indexOf(id) + 1}</td>`).join('')}</tr>`;
  });
  return `<h3><span class="link" data-go="${b.s}">${ctx.nm(b.s)}</span> answered <span class="ax-${b.ax}">${esc(b.tx)}</span> <span class="muted small">${esc(b.day)}, ${esc(b.ax)}${b.order ? `, shown ${esc(b.order)}` : ''}</span></h3>
    <div class="scrollx"><table><thead><tr><th class="num">#</th><th>tile</th><th></th><th title="the answer is exactly its answer">exact</th><th title="look-alike">look</th>
      <th title="shares a part: ◆ in the same place, ◇ elsewhere">part</th><th title="the terrain links their meanings">mean</th><th class="num" title="you named it for this pair before">hist</th>
      ${Object.keys(ORDERS).map((o) => `<th class="num" title="${esc(ORDERS[o])}">${o === 'rule' ? 'phone' : o === 'rule_with_meaning' ? '+mean' : o === 'rule_meaning_same_slot' ? '+slot' : 'hist'}</th>`).join('')}</tr></thead>
    <tbody>${rows.join('')}</tbody></table></div>
    <p class="muted small">★ your choice. Each column is one piece of evidence; the orders combine them differently.</p>`;
}

// ---- T5: what the errors run along, per axis, against the twins -----------------------------------

function links(box, ctx) {
  const { M, esc, state, stats } = ctx;
  const row = caseFor(stats, state);
  const axes = state.axis === 'both' ? ['meaning', 'reading'] : [state.axis];
  const real = Object.fromEntries(axes.map((ax) => [ax, row?.byType?.[ax] ?? null]));
  const cell = (ax, type) => {
    const r = real[ax];
    if (!r) return '<td class="muted">–</td><td></td>';
    const k = type === null ? r.none : r.counts[type] ?? 0;
    const share = r.n ? k / r.n : 0;
    const tm = type === null ? r.twinNone : r.twinShare[type] ?? 0;
    return `<td class="num">${k ? `${k} <span class="muted">of ${r.n}</span>` : '<span class="muted">0</span>'}</td>
      <td class="num small">${Math.round(100 * share)}% <span class="muted">twins ${Math.round(100 * tm)}%</span></td>`;
  };
  const trs = [];
  for (const kind of KINDS) {
    const present = kind.types.filter((t) => axes.some((ax) => real[ax]?.counts?.[t]) || M.hasRelation(t) || t === 'kanji_in_word');
    trs.push(`<tr><th colspan="${1 + axes.length * 2}" class="k-${kind.key}">${esc(kind.label)}</th></tr>`);
    for (const t of present) trs.push(`<tr><td>${esc(TYPE_LABEL[t] ?? t)}</td>${axes.map((ax) => cell(ax, t)).join('')}</tr>`);
  }
  trs.push(`<tr><th colspan="${1 + axes.length * 2}" class="k-none">no relation at all</th></tr>`);
  trs.push(`<tr><td>the terrain is silent</td>${axes.map((ax) => cell(ax, null)).join('')}</tr>`);
  const silent = edges(ctx.list).filter((e) => M.typesBetween(e.a, e.b).length === 0).sort((x, y) => y.n - x.n);
  box.innerHTML = `<h2>What the errors run along</h2>
    ${row ? `<div class="stat">Pairs with any terrain link: <b>${row.related.related} of ${row.related.n}</b> (${Math.round(100 * row.related.share)}%);
      shuffled twins ${Math.round(100 * row.related.twinMean)}% on average, and ${row.related.twins.k} of ${row.related.twins.n} reached the real share.</div>` : '<p class="muted small">No statistics yet.</p>'}
    <p class="muted small">Each wrong answer taken for another item (once per encounter), by the terrain's links between the two. One pair can run along several links,
      so rows overlap. Beside each share, where ${stats?.confusions?.twins ?? 'the'} shuffled twins put it on average. Accounted pairs are partly bound to be linked:
      the tiles you pick from are built from links. Exact matches are not.${state.clean === '1' ? ' These figures count every context.' : ''}</p>
    <div class="scrollx"><table><thead><tr><th>link</th>${axes.map((ax) => `<th class="num ax-${ax}">${ax}</th><th></th>`).join('')}</tr></thead><tbody>${trs.join('')}</tbody></table></div>
    <h3>Pairs with no link at all <span class="muted">${silent.length}</span></h3>
    ${silent.length ? `<table><tbody>${silent.map((e) => `<tr class="click" data-go="${e.a}" data-with="${e.b}"><td>${ctx.nm(e.a)} → ${ctx.nm(e.b)}</td><td class="num">${e.n}</td>
      <td class="small">${[...new Set(e.list.map((c) => `${c.ax === 'meaning' ? 'M' : 'R'} ${c.tx}`))].map((t) => esc(t)).join(', ')}</td></tr>`).join('')}</tbody></table>
      <p class="muted small">A relation the terrain lacks, or an account to check.</p>` : '<p class="muted small">None.</p>'}`;
}

// ---- Regions: a tree from the broad level down, each a row of meters --------------------------------
//
// David, 2026-10-05 (pass 4): expandable (+ to drill down), each bar an SRS completion gauge, an
// overall measure of reading and meaning, and room for counts in the thousands. Which are open is
// kept for the session, per map.

const openRegions = new Set();

function regions(box, ctx) {
  const { M, esc, state, stats } = ctx;
  const name = MAPS[state.map] && M.maps[state.map] ? state.map : 'meaning';
  const map = M.maps[name];
  const axis = state.axis === 'reading' ? 'reading' : 'meaning';
  const life = stats?.lifetime?.axes?.[axis]?.maps?.[name];
  const counts = regionCounts(M, map);
  const all = counts.get('all');
  const row = caseFor(stats, state);
  const lvOf = (level) => life?.levels?.find((l) => l.level === level);
  const levelName = (level) => map.levels.find((l) => l.level === level)?.name ?? level;
  const key = (id) => `${name}|${id}`;
  const keys = {
    name: (r) => r.name, learnt: (r) => counts.get(r.id)?.learnt ?? 0, errors: (r) => lvOf(r.level)?.regions?.[r.id]?.o ?? -1,
    oe: (r) => lvOf(r.level)?.regions?.[r.id]?.oe ?? -1,
  };
  const order = (rs) => sorted(ctx, [...rs], keys, (a, b) => (keys.oe(b) - keys.oe(a)) || a.id - b.id);
  const rowsOf = (rs, depth) => order(rs).flatMap((r) => {
    const c = counts.get(r.id) ?? { stages: [0, 0, 0, 0, 0, 0], learnt: 0, members: 0 };
    const lv = lvOf(r.level);
    const v = lv?.regions?.[r.id] ?? {};
    const kids = (map.children.get(r.id) ?? []).map((k) => map.regionById.get(k)).filter(Boolean);
    const open = openRegions.has(key(r.id));
    const tr = `<tr class="click rtree d${depth}" data-region="${r.id}">
      <td class="rname">${kids.length ? `<button type="button" class="rx" data-rx="${r.id}" aria-expanded="${open}" aria-label="${open ? 'Fold' : 'Open'} ${esc(r.name)}">${open ? '−' : '+'}</button>` : '<span class="rx-none"></span>'}<span class="small">${esc(r.name)}</span>${r.linked ? '' : ' <span class="muted small">(no links)</span>'}</td>
      <td>${srsGauge(c.stages, { w: 84 })}</td>
      <td class="num small">${c.learnt.toLocaleString()} <span class="muted">/ ${c.members.toLocaleString()}</span></td>
      <td class="num small">${v.o === undefined ? '–' : v.o.toLocaleString()} <span class="muted">/ ${v.e === undefined ? '–' : Math.round(v.e).toLocaleString()}</span></td>
      <td class="oecell">${oeMeter(v.oe ?? null, lv?.lo, lv?.hi, v.beyond)}<span class="num small">${v.oe === undefined || v.oe === null ? '' : v.oe.toFixed(2)}</span></td>
      <td class="small ${v.beyond === 'hard' ? 'hot' : v.beyond === 'easy' ? 'cool' : ''}">${v.beyond ?? ''}</td></tr>`;
    return [tr, ...(open ? rowsOf(kids, depth + 1) : [])];
  });
  const top = map.levels[0].level;
  const same = row?.levels?.find((l) => l.map === name && l.level === top);
  box.innerHTML = `<h2>Regions of the ${esc(name)} map</h2>
    <div class="overall"><div class="ov-g">${srsGauge(all.stages, { w: 220, h: 10 })}${gaugeKey(all.stages)}</div>
      ${axisMeters(all.life, null, { w: 180 })}</div>
    ${lvOf(top) ? `<p class="muted small">Lifetime ${esc(axis)} errors against what type and level predict (O/E): the shaded band is what chance allows at each level
      (${stats.lifetime.draws} draws, corrected for ${map.levels.length} levels); a dot outside it is marked. Rows open to the level below with +.${same ? ` Confusions within one ${esc(levelName(top))} region: ${same.same} of ${same.n} (twins ${Math.round(100 * same.twinMean)}%), ${same.holmMap <= 0.05 ? 'beyond chance' : 'not beyond chance'}.` : ''}</p>`
      : '<p class="muted small">No statistics yet.</p>'}
    <div class="scrollx"><table class="regtree"><thead><tr>${sortHead(ctx, 'name', 'region')}<th>SRS</th>${sortHead(ctx, 'learnt', 'learnt', 'num')}${sortHead(ctx, 'errors', 'errors / expected', 'num')}${sortHead(ctx, 'oe', 'O/E')}<th></th></tr></thead>
    <tbody>${rowsOf(map.regions.filter((r) => r.level === top), 0).join('')}</tbody></table></div>`;
  for (const b of box.querySelectorAll('[data-rx]')) {
    b.onclick = (e) => {
      e.stopPropagation();
      const k = key(Number(b.dataset.rx));
      if (openRegions.has(k)) openRegions.delete(k); else openRegions.add(k);
      ctx.set({});
    };
  }
  bindSort(box, ctx);
}

// ---- Leeches: item health (lib/health.js; docs/proposals/LEECH-SCORE.md) -------------------------

const healthRank = (M, id) => { const h = healthOf(M, id); return h ? gradeInfo(h.grade).rank * 1000 + (h.enhanced ?? 0) : -2000; };
const healthBadge = (M, id) => {
  const h = healthOf(M, id);
  if (h?.grade === TOO_EARLY) return '<span class="muted small">too early</span>';
  return h && h.grade !== 'healthy' ? `<span class="health h-${h.grade}">${GRADES[h.grade].short}</span>` : '';
};
const LEECH_LISTS = {
  enhanced: 'leeches (enhanced)',
  standard: "leeches (standard, the app's)",
  trouble: 'any trouble',
  all: 'all of these',
};

function leeches(box, ctx) {
  const { M, state, esc } = ctx;
  const which = LEECH_LISTS[state.lq] ? state.lq : 'enhanced';
  const every = healthAll(M);
  const keep = {
    enhanced: (h) => h.enhancedListed,
    standard: (h) => h.standardListed,
    // Too early is not trouble: it has no grade (item_health_v2).
    trouble: (h) => gradeInfo(h.grade).rank > 0,
    all: (h) => h.enhancedListed || h.standardListed || gradeInfo(h.grade).rank > 0,
  }[which];
  const lastMiss = (id) => (M.answersBy.get(id) ?? []).filter((a) => a.ctx === 'normal' && a.o === 'wrong').map((a) => a.day).sort().at(-1) ?? '';
  const takenFor = (id) => [...new Set(M.confusions.filter((c) => c.s === id && c.acc).map((c) => c.acc[0]))];
  const rows = sorted(ctx, every.filter(([, h]) => keep(h)).map(([id, h]) => ({ id, h, it: M.item(id) })), {
    item: (r) => M.glyph(r.id), health: (r) => gradeInfo(r.h.grade).rank, enhanced: (r) => r.h.enhanced ?? -1,
    standard: (r) => r.h.standard ?? -1, active: (r) => r.h.active, stage: (r) => r.it.st ?? -1, last: (r) => lastMiss(r.id),
  }, (x, y) => gradeInfo(y.h.grade).rank - gradeInfo(x.h.grade).rank || (y.h.enhanced ?? 0) - (x.h.enhanced ?? 0) || x.id - y.id);
  const count = (f) => every.filter(([, h]) => f(h)).length;
  const both = count((h) => h.standardListed && h.enhancedListed);
  const life = (it, ax) => { const r = it.life?.[ax]; return r && r[1] ? `${r[0]}/${r[1]}` : ''; };
  const tick = (on) => (on ? ' <span title="on this list">✓</span>' : '');
  box.innerHTML = `<h2>Leeches and item health</h2>
    <p class="muted small">Health: <span class="health h-chronic">leech</span> failing now; <span class="health h-recovering">dormant</span> a leech that is quiet now;
      <span class="health h-trouble">slipping</span> failing now, not a leech. A leech: the enhanced score 1 or more, passed, not burned; failing now: recent mistakes
      worn down by the correct reviews since, 0.5 or more. The standard score is the app's; the two are under test until 1 November (LEECH-SCORE.md).</p>
    <p class="small">${count((h) => h.enhancedListed)} leeches by the enhanced score, ${count((h) => h.standardListed)} by the standard (the app's); ${both} by both,
      ${count((h) => h.standardListed && !h.enhancedListed)} by the standard only, ${count((h) => h.enhancedListed && !h.standardListed)} by the enhanced only.
      ${Object.entries(GRADES).filter(([g]) => g !== 'healthy').map(([g, d]) => `${count((h) => h.grade === g)} ${d.short}`).join(', ')};
      ${count((h) => h.grade === TOO_EARLY)} too early (passed, with under ${MIN_ANSWERS} answers on a side).</p>
    <div class="controls">${Object.entries(LEECH_LISTS).map(([k, v]) => `<button type="button" data-lq="${k}" aria-pressed="${k === which}">${esc(v)}</button>`).join('')}</div>
    <div class="scrollx"><table><thead><tr>${sortHead(ctx, 'item', 'item')}${sortHead(ctx, 'health', 'health')}${sortHead(ctx, 'enhanced', 'leech', 'num')}${sortHead(ctx, 'standard', 'standard', 'num')}
      ${sortHead(ctx, 'active', 'active', 'num')}${sortHead(ctx, 'stage', 'stage')}<th class="num">meaning wrong</th><th class="num">reading wrong</th>${sortHead(ctx, 'last', 'last missed')}<th>taken for</th></tr></thead>
    <tbody>${rows.map((r) => `<tr class="click" data-go="${r.id}">
      <td>${ctx.nm(r.id)}</td>
      <td>${isGraded(r.h.grade) && r.h.grade !== 'healthy' ? `<span class="health h-${r.h.grade}">${GRADES[r.h.grade].short}</span>` : `<span class="muted small">${gradeInfo(r.h.grade).short}</span>`}</td>
      <td class="num">${r.h.enhanced === null ? '' : r.h.enhanced.toFixed(1)}${tick(r.h.enhancedListed)}</td>
      <td class="num">${r.h.standard === null ? '' : r.h.standard.toFixed(1)}${tick(r.h.standardListed)}</td>
      <td class="num">${r.h.active.toFixed(2)}</td>
      <td class="small">${esc(STAGES[r.it.st] ?? '')}</td>
      <td class="num small">${life(r.it, 'meaning')}</td><td class="num small">${life(r.it, 'reading')}</td>
      <td class="small muted">${esc(lastMiss(r.id).slice(5))}</td>
      <td class="nowrap">${takenFor(r.id).slice(0, 2).map((t) => ctx.nm(t)).join(' ')}${takenFor(r.id).length > 2 ? ` <span class="muted small">+${takenFor(r.id).length - 2}</span>` : ''}</td></tr>`).join('')}</tbody></table></div>`;
  for (const b of box.querySelectorAll('[data-lq]')) b.onclick = () => ctx.set({ lq: b.dataset.lq, sort: '' });
  bindSort(box, ctx);
}
