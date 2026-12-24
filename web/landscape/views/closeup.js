// The close-up of a selected item (LANDSCAPE-BUILD-BRIEF.md §2.3): the lens as an ordered panel.
// The map already draws the item's links in place; this says what they are, in order. Its learnt
// neighbours grouped by the kind of link, within a group those it was confused with first, then by
// how many kinds of link join them; its confusions with their texts, days and accounts; what it was
// confused with that the terrain does not link; and the nearest items on the map with no link at
// all. Never an unordered list (VISUALISATION-REPORT.md §9.1). The prototype's lens picture is not
// built (David, 2026-09-29): whether it heads the panel is the UI pass's.

import { KINDS, TYPE_LABEL, KIND_OF, edges, stability } from '../lib/model.js';
import { evidenceText } from '../lib/evidence.js';
import { itemCard } from './card.js';
import { section } from './sections.js';
import { miniLens } from './minilens.js';
import { miniTimeline } from './minitime.js';

const SHOWN = 12;

export function closeUp(side, ctx, id, { mapName, links, byId, all, beyondAt, list, kinds, large = false, mapHooks = {}, pairWith = null, showPair = null }) {
  const { M, esc } = ctx;
  const es = edges(list);
  const out = es.filter((e) => e.a === id);
  const inn = es.filter((e) => e.b === id);
  const confused = new Set([...out.map((e) => e.b), ...inn.map((e) => e.a)]);

  // Neighbours by the kind of link: each under its first kind, in the page's fixed order.
  const order = KINDS.map((k) => k.key);
  const neighbours = M.neighbours(id).filter((n) => M.learnt.has(n.id)).map((n) => {
    const kinds = [...new Set(n.types.map((t) => M.kindOf(t, id, n.id)))].filter((k) => order.includes(k)).sort((a, b) => order.indexOf(a) - order.indexOf(b));
    return { ...n, kinds, first: kinds[0] };
  });
  const groups = KINDS.map((k) => ({
    k,
    list: neighbours.filter((n) => n.first === k.key)
      .sort((a, b) => (confused.has(b.id) - confused.has(a.id)) || (b.kinds.length - a.kinds.length)
        || (M.item(a.id).l - M.item(b.id).l) || a.id - b.id),
  })).filter((g) => g.list.length);
  const linked = new Set(neighbours.map((n) => n.id));
  const silent = [...confused].filter((o) => !linked.has(o));
  const me = byId.get(id);
  const near = me ? all.filter((p) => p.learnt && p.id !== id && !linked.has(p.id))
    .map((p) => ({ p, d: (p.x - me.x) ** 2 + (p.y - me.y) ** 2 })).sort((a, b) => a.d - b.d).slice(0, 8) : [];

  const rowsOf = (list_, dir) => list_.sort((a, b) => b.days.size - a.days.size || b.n - a.n).map((e) => {
    const other = dir === 'out' ? e.b : e.a;
    const texts = [...new Set(e.list.map((c) => `${c.ax === 'meaning' ? 'M' : 'R'} ${c.tx}`))];
    return `<tr class="click" data-pair="${e.a},${e.b}"><td>${ctx.nm(other)}</td><td class="num">${e.n}</td>
      <td class="small">${texts.map((t) => esc(t)).join('<br>')}</td>
      <td class="small muted">${[...e.days].sort().map((d) => esc(d.slice(5))).join(', ')}<br>${stability(e)}${e.provs.has('acc') ? '' : ', no account'}</td></tr>`;
  }).join('');
  const chipsOf = (n) => n.kinds.map((k) => `<span class="chip k-${k}">${esc(KINDS.find((x) => x.key === k).label)}</span>`).join('');
  const groupHtml = (g) => {
    const row = (n) => `<tr class="click" data-go="${n.id}"><td>${ctx.nm(n.id)}${confused.has(n.id) ? ' <span class="few" title="confused with it">confused</span>' : ''}</td>
      <td class="small muted">${esc(M.item(n.id).m ?? '')}</td><td class="small">${chipsOf(n)}</td></tr>`;
    const head = g.list.slice(0, SHOWN).map(row).join('');
    const rest = g.list.slice(SHOWN);
    return `<h3 class="k-${g.k.key}">${esc(g.k.label)} <span class="muted">${g.list.length}</span></h3>
      <table><tbody>${head}</tbody></table>
      ${rest.length ? `<details><summary class="small">${rest.length} more</summary><table><tbody>${rest.map(row).join('')}</tbody></table></details>` : ''}`;
  };

  const hiddenKinds = links.filter((l) => !l.drawn).length;
  const none = '<p class="small muted">Nothing in the days shown.</p>';
  side.innerHTML = `${pairWith ? '<div class="tipcard static pairhead" id="pairCard"></div>' : ''}<div class="tipcard static" id="closeCard"></div>
    ${section('lens', 'Lens', '<div id="miniLens"></div>')}
    ${section('time', 'Timeline', '<div id="miniTime"></div>')}
    ${section('takenfor', 'Taken for', out.length ? `<table><tbody>${rowsOf(out, 'out')}</tbody></table>` : none, { n: out.length || '' })}
    ${section('takenforit', 'Taken for it', inn.length ? `<table><tbody>${rowsOf(inn, 'in')}</tbody></table>` : none, { n: inn.length || '' })}
    <div id="pairEv" class="small"></div>
    ${section('neighbours', 'Its learnt neighbours, by the kind of link', `<p class="muted small">The lines on the map are the kinds chosen over the map${hiddenKinds ? `; ${hiddenKinds} neighbours in other kinds are listed here, not drawn` : ''}. A line is stronger the more relation types join the two.</p>
      ${groups.map(groupHtml).join('') || '<p class="small muted">No learnt neighbours in the terrain.</p>'}`, { n: neighbours.length, open: false })}
    ${silent.length ? section('silent', 'Confused, but no link in the terrain', `<p>${silent.map((o) => `<span class="link" data-go="${o}">${ctx.nm(o)}</span>`).join(' ')}</p>`, { n: silent.length }) : ''}
    ${near.length ? section('near', `Nearest on the ${esc(mapName)} map, with no link`, `<p class="small">${near.map((n) => `<span class="link" data-go="${n.p.id}">${ctx.nm(n.p.id)}</span>`).join(' ')}</p>
      <p class="muted small">Nearness the relations miss, or the map's blending of several: a map position is never a relation.</p>`, { open: false }) : ''}
    ${section('todo', 'To do after looking', `<div class="todo"><ul>${todo(ctx, id, out, inn).join('')}</ul></div>`)}`;
  itemCard(side.querySelector('#closeCard'), id, { M, mapName, beyond: beyondAt });
  if (pairWith && showPair) showPair(side.querySelector('#pairCard'), pairWith);
  // The lens picture and the item's time, small in the panel and large when it is widened. The
  // lens shows every kind's items; the kinds drawn on the map are filled, the rest outlined (David,
  // 2026-10-05). Hovering an item there is hovering it on the map; a sector previews or toggles its kind.
  miniLens(side.querySelector('#miniLens'), { ...ctx, list }, id, {
    large, on: kinds, include: mapHooks.include, onItem: (o) => ctx.set({ item: o }), onMore: () => ctx.set({ panel: 'wide' }),
    onHover: mapHooks.hoverItem, onKind: mapHooks.toggleKind, onKindHover: mapHooks.previewKind,
  });
  miniTimeline(side.querySelector('#miniTime'), { ...ctx, list }, id, { large });
  for (const el of side.querySelectorAll('[data-go]')) el.onclick = () => ctx.set({ item: el.dataset.go });
  for (const tr of side.querySelectorAll('tr[data-pair]')) {
    tr.onclick = () => {
      const [a, b] = tr.dataset.pair.split(',').map(Number);
      const box = side.querySelector('#pairEv');
      box.textContent = 'links…';
      ctx.pairEvidence(a, b).then((rows) => {
        box.innerHTML = `<h3>${ctx.nm(a)} and ${ctx.nm(b)}</h3>${rows.length ? rows.map((r) => `<div><span class="chip k-${KIND_OF[r.type]}">${esc(TYPE_LABEL[r.type] ?? r.type)}</span> ${esc(evidenceText(r, M))}</div>`).join('') : '<p class="muted">No link in the terrain.</p>'}`;
      }).catch(() => { box.textContent = 'Could not load the links.'; });
    };
  }
}

function todo(ctx, id, out, inn) {
  const { M } = ctx;
  const items = [];
  const pairs = new Map();
  for (const e of [...out, ...inn]) {
    const other = e.a === id ? e.b : e.a;
    const p = pairs.get(other) ?? { n: 0, days: new Set(), both: 0, axes: new Set() };
    p.n += e.n;
    for (const d of e.days) p.days.add(d);
    for (const a of e.axes) p.axes.add(a);
    p.both += 1;
    pairs.set(other, p);
  }
  for (const [other, p] of [...pairs].sort((a, b) => b[1].n - a[1].n)) {
    if (p.days.size >= 2) {
      items.push(`<li>Practise ${ctx.nm(id)} beside ${ctx.nm(other)}: ${p.n} times on ${p.days.size} days${p.both > 1 ? ', both ways' : ''}${p.axes.size > 1 ? ', on both axes (it is being misread, not misremembered)' : ''}.</li>`);
    } else {
      items.push(`<li>Watch ${ctx.nm(id)} / ${ctx.nm(other)}: ${p.n === 1 ? 'once so far' : `${p.n} times, one day`}.</li>`);
    }
    if (!M.typesBetween(id, other).length) items.push(`<li>The terrain has no link between ${ctx.nm(id)} and ${ctx.nm(other)}: a relation to add, or an account to check.</li>`);
  }
  if (!items.length) items.push('<li class="muted">Nothing to act on in the days shown.</li>');
  return items;
}
