// Search, at the top of the panel (David, 2026-10-05): characters, English or reading, and the
// map's regions by name. Results open over the panel rather than pushing it down; each says the
// item's type (its colour at the edge), English and reading, level and SRS stage, and why it is
// there (which of its fields matched, and its region on the map in view).

import { STAGES } from './card.js';

const TYPE_CLASS = { radical: 'radical', kanji: 'kanji', vocabulary: 'word', kana_vocabulary: 'word' };
const SHOWN = 8;
// Results close when the pointer goes elsewhere: one listener, for the box on the page now.
let current = null;
document.addEventListener('pointerdown', (e) => { if (current && !current.form.contains(e.target)) current.box.hidden = true; });

/** The search box and its results, in `host`. `mapName` is the map in view. */
export function searchBox(host, ctx, mapName) {
  const { M, esc } = ctx;
  host.innerHTML = `<form class="search" role="search"><input type="search" placeholder="Search: 待, wait, まつ, a region" autocomplete="off" spellcheck="false" aria-label="Search">
    <div class="results" hidden></div></form>`;
  const form = host.querySelector('form');
  const input = form.querySelector('input');
  const box = form.querySelector('.results');
  const map = M.maps[mapName];
  const regionPath = (id) => {
    if (!map) return '';
    const names = map.levels.map((lv) => map.regionAt.get(lv.level)?.get(id)).filter((r) => r !== undefined).map((r) => map.regionById.get(r)?.name);
    return names.slice(-2).join(' › ');
  };
  const show = () => {
    const q = input.value.trim().toLowerCase();
    if (!q) { box.hidden = true; box.replaceChildren(); return; }
    const hits = [];
    for (const [id, v] of M.items) {
      const by = v.c === q ? 'characters' : v.c.includes(q) ? 'characters' : (v.m ?? '').toLowerCase().includes(q) ? 'English' : (v.r ?? '').includes(q) ? 'reading' : null;
      if (by) hits.push({ id, v, by });
    }
    hits.sort((a, b) => (b.v.c === q) - (a.v.c === q) || M.learnt.has(b.id) - M.learnt.has(a.id)
      || ((a.v.m ?? '').toLowerCase().startsWith(q) ? 0 : 1) - ((b.v.m ?? '').toLowerCase().startsWith(q) ? 0 : 1) || a.v.c.length - b.v.c.length);
    const regions = map ? map.regions.filter((r) => r.name.toLowerCase().includes(q)).sort((a, b) => a.level - b.level).slice(0, 3) : [];
    const levelName = (lv) => map.levels.find((l) => l.level === lv)?.name ?? lv;
    box.innerHTML = hits.slice(0, SHOWN).map(({ id, v, by }) => {
      const learnt = M.learnt.has(id);
      const stage = learnt && Number.isInteger(v.st) ? `<span class="tc-stage s${v.st}">${esc(STAGES[v.st] ?? '')}</span>` : `<span class="muted">${learnt ? 'learnt' : 'not learnt'}</span>`;
      const region = regionPath(id);
      return `<button type="button" class="result t-${TYPE_CLASS[v.t] ?? 'other'}" data-go="${id}">
        <span class="edge"></span><span class="g">${esc(v.c)}</span>
        <span class="who"><b>${esc(v.m ?? '')}</b><span class="rd">${esc(v.r ?? '')}</span></span>
        <span class="meta">level ${v.l}<br>${stage}</span>
        <span class="why">${esc(by === 'characters' ? '' : `by its ${by}`)}${by !== 'characters' && region ? ' · ' : ''}${esc(region)}</span></button>`;
    }).join('') + regions.map((r) => `<button type="button" class="result region" data-region="${r.id}"><span class="edge"></span><span class="g">◎</span>
        <span class="who"><b>${esc(r.name)}</b><span class="rd">${esc(levelName(r.level))} region, ${r.members} items</span></span><span class="meta"></span></button>`).join('')
      + (hits.length > SHOWN ? `<p class="muted small more">${hits.length - SHOWN} more: type more of it</p>` : '')
      + (!hits.length && !regions.length ? '<p class="muted small more">Nothing matches.</p>' : '');
    box.hidden = false;
    // A pick closes the results and keeps the query, to open them again (critique, 2026-10-05).
    const pick = (patch) => { box.hidden = true; input.focus({ preventScroll: true }); ctx.set(patch); };
    for (const b of box.querySelectorAll('[data-go]')) b.onclick = () => pick({ item: b.dataset.go, region: '' });
    for (const b of box.querySelectorAll('[data-region]')) b.onclick = () => pick({ region: b.dataset.region, item: '' });
  };
  input.oninput = show;
  // ↓ into the results, ↑ ↓ through them, Escape back to the box (then clears it).
  const results = () => [...box.querySelectorAll('button.result')];
  input.onkeydown = (e) => {
    if (e.key === 'Escape') { e.stopPropagation(); if (!box.hidden) { box.hidden = true; return; } input.value = ''; show(); input.blur(); }
    if (e.key === 'ArrowDown') { if (box.hidden && input.value.trim()) show(); const r = results(); if (r.length) { e.preventDefault(); r[0].focus(); } }
  };
  box.onkeydown = (e) => {
    const r = results();
    const i = r.indexOf(document.activeElement);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); const j = i + (e.key === 'ArrowDown' ? 1 : -1); if (j < 0) input.focus(); else r[Math.min(r.length - 1, j)].focus(); }
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); box.hidden = true; input.focus(); }
  };
  form.onsubmit = (e) => { e.preventDefault(); box.querySelector('button')?.click(); };
  current = { form, box };
  input.onfocus = () => { if (input.value.trim()) show(); };
}
