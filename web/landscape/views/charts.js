// Small charts for the regions (David, 2026-10-05, pass 4: "the region summary should provide graphs,
// charts, meters, not just text"; "each bar could be an SRS completion gauge"; "an overall measure of
// reading and meaning"). Inline SVG sized by attributes, coloured by class (style-src 'self').

/** The SRS groups, in order, with their CSS class: not learnt, then apprentice to burned. */
export const STAGE_GROUPS = [
  ['not', 'not learnt'], ['app', 'apprentice'], ['guru', 'guru'], ['master', 'master'], ['enl', 'enlightened'], ['burn', 'burned'],
];
const groupOf = (st) => (!Number.isInteger(st) || st < 1 ? 0 : st <= 4 ? 1 : st <= 6 ? 2 : st === 7 ? 3 : st === 8 ? 4 : 5);

const cache = new WeakMap();

/**
 * Every region of a map, counted once: its subjects by SRS group, its learnt items' lifetime counts
 * per axis ([wrong, answered, expected wrong]), and the same for the whole map (key `all`).
 */
export function regionCounts(M, map) {
  if (cache.has(map)) return cache.get(map);
  const out = new Map();
  const blank = () => ({ stages: [0, 0, 0, 0, 0, 0], members: 0, learnt: 0, life: { meaning: [0, 0, 0], reading: [0, 0, 0] } });
  const all = blank();
  const add = (c, id) => {
    const it = M.item(id);
    if (!it) return;
    const learnt = M.learnt.has(id);
    c.members += 1;
    c.stages[learnt ? Math.max(1, groupOf(it.st)) : 0] += 1;
    if (!learnt) return;
    c.learnt += 1;
    for (const ax of ['meaning', 'reading']) {
      const r = it.life?.[ax];
      if (r) { c.life[ax][0] += r[0]; c.life[ax][1] += r[1]; c.life[ax][2] += r[2]; }
    }
  };
  for (const [id] of M.index) {
    add(all, id);
    for (const lv of map.levels) {
      const r = map.regionAt.get(lv.level)?.get(id);
      if (r === undefined) continue;
      add(out.get(r) ?? out.set(r, blank()).get(r), id);
    }
  }
  out.set('all', all);
  cache.set(map, out);
  return out;
}

const f = (x) => Math.round(x * 10) / 10;
/** Left to right: enlightened, master, guru, apprentice, not learnt, burned. */
const GAUGE_ORDER = [4, 3, 2, 1, 0, 5];
let clip = 0;

/** A stacked bar of a region's subjects by SRS group: how far through it is. */
export function srsGauge(stages, { w = 96, h = 8, label = true } = {}) {
  const n = stages.reduce((a, b) => a + b, 0) || 1;
  let x = 0;
  const parts = [];
  // Enlightened down to apprentice, then not learnt (hatched), then burned (David, 2026-10-05).
  const id = ++clip;
  for (const g of GAUGE_ORDER) {
    const pw = (stages[g] / n) * w;
    if (pw > 0) parts.push(g === 0 ? `<rect fill="url(#gh${id})" x="${f(x)}" y="0" width="${f(pw)}" height="${h}"/>` : `<rect class="g-${STAGE_GROUPS[g][0]}" x="${f(x)}" y="0" width="${f(pw)}" height="${h}"/>`);
    x += pw;
  }
  const title = GAUGE_ORDER.map((g) => (stages[g] ? `${stages[g]} ${STAGE_GROUPS[g][1]}` : '')).filter(Boolean).join(', ');
  return `<svg class="gauge" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}"${label ? ` role="img" aria-label="${title}"` : ' aria-hidden="true"'}><title>${title}</title>`
    + `<defs><clipPath id="gc${id}"><rect width="${w}" height="${h}" rx="${h / 2}"/></clipPath>`
    + `<pattern id="gh${id}" width="4" height="4" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect class="g-not" width="4" height="4"/><line class="g-hatch" x1="0" y1="0" x2="0" y2="4"/></pattern></defs>`
    + `<g clip-path="url(#gc${id})"><rect class="g-track" width="${w}" height="${h}"/>${parts.join('')}</g></svg>`;
}

/**
 * Observed against expected errors (O/E) on a track from 0 to 2: the band chance allows shaded, 1
 * marked, the region's value a dot coloured by whether it is beyond the band.
 */
export function oeMeter(oe, lo, hi, beyond, { w = 72, h = 12 } = {}) {
  if (oe === null || oe === undefined) return '<span class="muted small">–</span>';
  const X = (v) => f(4 + (Math.max(0, Math.min(2, v)) / 2) * (w - 8));
  const band = lo !== undefined && hi !== undefined ? `<rect class="oe-band" x="${X(lo)}" y="${h / 2 - 3}" width="${f(X(hi) - X(lo))}" height="6" rx="3"/>` : '';
  return `<svg class="oe" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" role="img" aria-label="O/E ${oe.toFixed(2)}${beyond ? `, ${beyond}` : ''}">`
    + `<title>O/E ${oe.toFixed(2)}${lo !== undefined ? `; chance ${lo.toFixed(2)} to ${hi.toFixed(2)}` : ''}</title>`
    + `<line class="oe-track" x1="4" y1="${h / 2}" x2="${w - 4}" y2="${h / 2}"/>${band}<line class="oe-one" x1="${X(1)}" y1="1" x2="${X(1)}" y2="${h - 1}"/>`
    + `<circle class="oe-dot${beyond ? ` oe-${beyond}` : ''}" cx="${X(oe)}" cy="${h / 2}" r="3.6"/></svg>`;
}

/**
 * Meaning and reading side by side: each axis's wrong share as a bar, the share its type and level
 * predict as a tick, and the whole map's as a fainter tick, so a region reads against both.
 */
export function axisMeters(life, overall, { w = 150 } = {}) {
  const rows = ['meaning', 'reading'].map((ax) => {
    const [wr, n, e] = life[ax];
    if (!n) return `<div class="axm"><span class="axm-l ax-${ax}">${ax}</span><span class="muted small">no answers</span></div>`;
    const share = wr / n;
    const top = Math.max(0.25, share * 1.25, e / n * 1.25, overall?.[ax]?.[1] ? (overall[ax][0] / overall[ax][1]) * 1.25 : 0);
    const X = (v) => f((Math.min(v, top) / top) * w);
    const o = overall?.[ax]?.[1] ? overall[ax][0] / overall[ax][1] : null;
    return `<div class="axm"><span class="axm-l ax-${ax}">${ax}</span>
      <svg class="axm-bar" viewBox="0 0 ${w} 10" width="${w}" height="10" role="img" aria-label="${ax}: ${Math.round(100 * share)}% wrong, ${Math.round(100 * e / n)}% expected">
        <rect class="axm-track" width="${w}" height="10" rx="2"/><rect class="axm-fill ax-${ax}-fill" width="${X(share)}" height="10" rx="2"/>
        <line class="axm-exp" x1="${X(e / n)}" y1="0" x2="${X(e / n)}" y2="10"/>${o === null ? '' : `<line class="axm-all" x1="${X(o)}" y1="0" x2="${X(o)}" y2="10"/>`}</svg>
      <span class="axm-n">${Math.round(100 * share)}% <span class="muted">of ${n.toLocaleString()}</span></span></div>`;
  });
  return `<div class="axms">${rows.join('')}<div class="axm-key muted small">wrong · <span class="axm-k-exp"></span> expected for type and level${overall ? ' · <span class="axm-k-all"></span> the whole map' : ''}</div></div>`;
}

/** A legend for the gauge: the groups present, as swatches. */
export function gaugeKey(stages) {
  return `<div class="gauge-key small">${GAUGE_ORDER.filter((g) => stages[g]).map((g) => `<span><i class="sw g-${STAGE_GROUPS[g][0]}"></i>${stages[g].toLocaleString()} ${STAGE_GROUPS[g][1]}</span>`).join('')}</div>`;
}
