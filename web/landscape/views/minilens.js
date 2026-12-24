// The mini lens: the prototype's lens picture (viz/web/views/lens.js) small enough for the close-up's
// side panel, and a larger one for when the panel expands. One item at the centre; its learnt
// neighbours in fixed sectors by the kind of link (the prototype's angles, so every item's lens
// reads the same way round), nearer the centre the more kinds of link join them; arrows for what it
// was taken for (out) and what was taken for it (in), solid when David accounted for it, dashed
// otherwise; what it was confused with that the terrain does not link sits apart, at the bottom.
//
// Each neighbour is a box placed at the first clear spot in its sector's ring (rows gathered on the
// sector's centre, outside in), so words of any length never overlap. A ring of a sector is drawn
// as characters when it all fits as characters, as characters-where-they-fit for a few, as dots
// when not, and past the dots as a "+N" count, so an item with 170 neighbours stays legible. Rows
// are shared out between the rings per item (`allocateRows`). Confused neighbours are always
// characters, ringed, and never left in a count.
//
// Layout is pure (`lensLayout`, testable under node); `lensSvg` turns it into markup; `miniLens`
// renders it into an element and wires hover and click. Served under style-src 'self': no style
// attributes, colours by class (mini.css).

import { KINDS, edges } from '../lib/model.js';
import { GRADES, TOO_EARLY, healthOf, isGraded } from '../lib/health.js';
import { STAGES } from './card.js';

/** Sector centres in degrees, clockwise from the right (SVG's y points down); the prototype's. */
export const SECTOR = { look: -150, parts: -95, sound: -40, meaning: 15, words: 70, twin: 125 };
export const SPAN = 50;
export const KIND_KEYS = KINDS.map((k) => k.key);
const SHORT = { look: 'look', parts: 'parts', sound: 'sound', meaning: 'meaning', words: 'words', twin: 'same' };

/**
 * Two sizes. The rings' bands run from `rMax` inwards in rows of `step`: ring 1 (one kind of link)
 * outermost, then ring 2, then ring 3 (three or more), with a wider gap between rings. How many rows
 * each ring gets is decided per item (`allocateRows`), so a crowded ring borrows the space an empty
 * one leaves; inside a band, boxes are placed on candidates `cand` apart. Units are the viewBox's; the compact lens is drawn about 1:1 in a 320px panel, the
 * large one in about 600px.
 */
export const GEOMETRY = {
  compact: {
    size: 300, disc: 19, centreFont: [0, 24, 17, 12.5, 10], font: [0, 13, 10.5, 9, 8], maxGlyphW: 36,
    rMax: 124, rMin: 31, step: 13, gapBase: 5, gapMax: 30, cand: 2.5, mixMax: 10,
    dotSlot: 6, dotR: 2.3, hitR: 4.6, pad: 2.5, confH: 17, wedgeR: 131, labelR: 137, labelFont: 9.5,
    silentY: 164, silentW: 220, silentExtra: 38, moreFont: 9, marker: 6.5, stroke: [0.9, 0.8],
  },
  large: {
    size: 600, disc: 36, centreFont: [0, 44, 30, 22, 17], font: [0, 17, 13.5, 11, 10], maxGlyphW: 64,
    rMax: 264, rMin: 60, step: 22, gapBase: 8, gapMax: 52, cand: 3.5, mixMax: 16,
    dotSlot: 8.5, dotR: 3, hitR: 6, pad: 4, confH: 24, wedgeR: 276, labelR: 284, labelFont: 13,
    silentY: 322, silentW: 440, silentExtra: 62, moreFont: 12, marker: 9, stroke: [1.2, 1.2],
  },
};

const RAD = Math.PI / 180;
const chars = (s) => [...String(s)];
/** Width of a label at a font size: CJK characters are an em, anything else about 0.6. */
export function textWidth(text, font) {
  let w = 0;
  for (const ch of chars(text)) w += ch.codePointAt(0) >= 0x2e80 ? font : 0.6 * font;
  return w;
}
const fontFor = (g, text, table = g.font) => table[Math.min(chars(text).length, 4)] ?? table[4];

/** Boxes already placed in a sector, bucketed on a coarse grid so a collision test is cheap. */
export class BoxGrid {
  constructor(cell = 10) { this.cell = cell; this.cells = new Map(); }
  keys(b) {
    const c = this.cell;
    const out = [];
    for (let i = Math.floor((b.x - b.w / 2) / c); i <= Math.floor((b.x + b.w / 2) / c); i += 1) {
      for (let j = Math.floor((b.y - b.h / 2) / c); j <= Math.floor((b.y + b.h / 2) / c); j += 1) out.push(`${i},${j}`);
    }
    return out;
  }
  hits(b) {
    for (const k of this.keys(b)) {
      for (const o of this.cells.get(k) ?? []) {
        if (Math.abs(o.x - b.x) * 2 < o.w + b.w && Math.abs(o.y - b.y) * 2 < o.h + b.h) return true;
      }
    }
    return false;
  }
  add(b) { for (const k of this.keys(b)) (this.cells.get(k) ?? this.cells.set(k, []).get(k)).push(b); }
  remove(b) { for (const k of this.keys(b)) { const l = this.cells.get(k); if (l) this.cells.set(k, l.filter((o) => o !== b)); } }
}

/**
 * Whether an axis-aligned box (centre x, y; size w, h) lies inside the annular wedge around (C, C)
 * between radii rIn..rOut and angles a0..a1 (radians, within -pi..pi, a1 - a0 < pi).
 */
export function inWedge(b, C, rIn, rOut, a0, a1) {
  const xs = [b.x - b.w / 2, b.x + b.w / 2];
  const ys = [b.y - b.h / 2, b.y + b.h / 2];
  for (const x of xs) {
    for (const y of ys) {
      const dx = x - C;
      const dy = y - C;
      const a = Math.atan2(dy, dx);
      if (a < a0 || a > a1 || dx * dx + dy * dy > rOut * rOut) return false;
    }
  }
  // The nearest point of the box to the centre must stay outside the inner radius.
  const nx = Math.max(xs[0], Math.min(C, xs[1])) - C;
  const ny = Math.max(ys[0], Math.min(C, ys[1])) - C;
  return nx * nx + ny * ny >= rIn * rIn;
}

/**
 * Candidate centres in a band of a sector: radii from the outside in, `d` apart; at each radius,
 * angles from the sector's centre outwards, alternately either side, about `d` of arc apart. A box
 * put at the first free candidate fills the band as rows gathered on the sector's centre.
 */
export function candidates(C, rIn, rOut, a0, a1, d) {
  const out = [];
  const mid = (a0 + a1) / 2;
  for (let r = rOut - d / 2; r >= rIn; r -= d) {
    const half = Math.floor(((a1 - a0) / 2) * r / d);
    for (let k = 0; k <= half; k += 1) {
      for (const sgn of k ? [-1, 1] : [1]) {
        const a = mid + (sgn * k * d) / r;
        out.push({ x: C + r * Math.cos(a), y: C + r * Math.sin(a) });
      }
    }
  }
  return out;
}

/**
 * Place `items` in priority order into a band of a sector, each at the first candidate where its
 * box (`boxOf(item)` -> { w, h }, padding included) is inside the wedge and clear of `grid`.
 * Returns { placed: [{ item, x, y, box }], failed: [item] }; placed boxes are added to the grid.
 */
export function placeInBand(items, grid, cands, wedge, boxOf) {
  const placed = [];
  const failed = [];
  // The grid only fills, so a candidate refused for a box of one size stays refused: each size
  // resumes where the last of its size was put.
  const from = new Map();
  for (const item of items) {
    // `boxOf` may give alternatives, best first (a character, else a dot).
    const alts = [boxOf(item)].flat();
    let hit = null;
    let alt = 0;
    for (; alt < alts.length && !hit; alt += 1) {
      const { w, h } = alts[alt];
      const size = `${w}x${h}`;
      for (let i = from.get(size) ?? 0; i < cands.length; i += 1) {
        const b = { x: cands[i].x, y: cands[i].y, w, h };
        if (!inWedge(b, ...wedge) || grid.hits(b)) continue;
        hit = b;
        from.set(size, i + 1);
        break;
      }
      if (!hit) from.set(size, cands.length);
    }
    if (hit) { grid.add(hit); placed.push({ item, x: hit.x, y: hit.y, box: hit, alt: alt - 1 }); } else failed.push(item);
  }
  return { placed, failed };
}

/** Pack a straight row centred on `cx`: the placed items with their x, and the overflow `{ n, x }` or null. */
function packLine(items, cx, width, widthOf, moreW) {
  const out = [];
  let used = 0;
  let i = 0;
  while (i < items.length && used + widthOf(items[i]) <= width) { used += widthOf(items[i]); i += 1; }
  let more = null;
  if (i < items.length) {
    while (i > 0 && used + moreW > width) { i -= 1; used -= widthOf(items[i]); }
    more = { n: items.length - i };
  }
  let x = cx - (used + (more ? moreW : 0)) / 2;
  for (const it of items.slice(0, i)) { const w = widthOf(it); out.push({ item: it, x: x + w / 2 }); x += w; }
  if (more) more.x = x + moreW / 2;
  return { placed: out, more };
}

/**
 * Rows for each ring present (1 outermost), given `fit(ring, radii)` -> { undrawn, dots, n }: how
 * many of that ring's n neighbours those rows leave undrawn, and how many they reduce to dots. Every
 * ring starts with one row; then, a row at a time while the radius allows, the row goes where the
 * whole lens comes out best: the least share undrawn, summed over rings (so a ring of five with one
 * left out counts as much as a ring of two hundred with forty), then the least share as dots. A row
 * that pushes another ring inwards into failing costs what it gains. Looks ahead up to three rows. Spare radius widens the gaps
 * between rings (up to `gapMax`). Returns { radii: Map ring -> [radius, ...], guides: [radius] }.
 */
export function allocateRows(g, rings, fit) {
  const alloc = new Map(rings.map((r) => [r, 1]));
  const layout = (a) => {
    const k = [...a.values()].reduce((x, y) => x + y, 0);
    const G = rings.length;
    const need = g.step * Math.max(0, k - 1) + g.gapBase * Math.max(0, G - 1);
    const slack = g.rMax - g.rMin - need;
    if (slack < 0) return null;
    const extra = G > 1 ? Math.min(slack / G, g.gapMax - g.gapBase) : 0;
    const radii = new Map();
    const guides = [];
    let r = g.rMax;
    rings.forEach((ring, i) => {
      if (i) {
        guides.push(r + g.step - (g.step + g.gapBase + extra) / 2);
        r -= g.gapBase + extra;
      }
      const rs = [];
      for (let j = 0; j < a.get(ring); j += 1) { rs.push(r); r -= g.step; }
      radii.set(ring, rs);
    });
    return { radii, guides };
  };
  const cost = (lay) => {
    let undrawn = 0;
    let dots = 0;
    for (const ring of rings) {
      const f = fit(ring, lay.radii.get(ring));
      if (!f.n) continue;
      undrawn += f.undrawn / f.n;
      dots += f.dots / f.n;
    }
    return undrawn * 1000 + dots;
  };
  let cur = layout(alloc);
  if (!cur) return { radii: new Map(), guides: [] };
  let now = cost(cur);
  while (now > 1e-9) {
    let best = null;
    // A wide box in a sector lying across the radius needs a band two or three rows deep before
    // it fits at all, so look up to three rows ahead and judge by the gain per row.
    for (const ring of rings) {
      for (let k = 1; k <= 3; k += 1) {
        const trial = new Map(alloc).set(ring, alloc.get(ring) + k);
        const next = layout(trial);
        if (!next) break;
        const c = cost(next);
        const gain = (now - c) / k;
        if (gain > 1e-9 && (!best || gain > best.gain)) best = { c, gain, trial, next };
      }
    }
    if (!best) break;
    for (const [k, v] of best.trial) alloc.set(k, v);
    cur = best.next;
    now = best.c;
  }
  return cur;
}

/**
 * The lens for `id`, as geometry. `list` is the resolved confusions (resolve()); `opts.kinds` the
 * kinds of link to show (default all); `opts.keepConfused` (default true) keeps a confused
 * neighbour in its sector even when none of its kinds is shown; `opts.large` the expanded size.
 */
export function lensLayout(M, list, id, opts = {}) {
  const g = opts.large ? GEOMETRY.large : GEOMETRY.compact;
  const show = new Set(opts.kinds ? [...opts.kinds] : KIND_KEYS);
  const keepConfused = opts.keepConfused !== false;
  const C = g.size / 2;
  const it = M.item(id);

  const outE = new Map();
  const inE = new Map();
  for (const e of edges(list)) {
    if (e.a === e.b) continue;
    if (e.a === id) outE.set(e.b, e);
    else if (e.b === id) inE.set(e.a, e);
  }
  const confused = new Set([...outE.keys(), ...inE.keys()]);

  // Which neighbours: learnt ones, and with `opts.include` whatever the map shows (David, 2026-10-05:
  // not yet learnt on a light tint, burned on another).
  const include = opts.include ?? ((o) => M.learnt.has(o));
  const neigh = M.neighbours(id).filter((n) => n.id !== id && include(n.id)).map((n) => {
    const kinds = [...new Set(n.types.map((t) => M.kindOf(t, id, n.id)))]
      .filter((k) => KIND_KEYS.includes(k)).sort((a, b) => KIND_KEYS.indexOf(a) - KIND_KEYS.indexOf(b));
    const shownKinds = kinds.filter((k) => show.has(k));
    const isConf = confused.has(n.id);
    const sector = shownKinds[0] ?? (isConf && keepConfused ? kinds[0] : null);
    return { id: n.id, kinds, sector, ring: Math.min(kinds.length, 3), confused: isConf, level: M.item(n.id)?.l ?? 0 };
  });
  // `opts.close` (the fork's History page, step 4): only the mix-ups and the neighbours linked two
  // or more ways, so a phone-sized lens stays legible. Everything else still counts in its sector.
  if (opts.close) {
    const all = new Map();
    for (const n of neigh) for (const k of n.kinds) all.set(k, (all.get(k) ?? 0) + 1);
    opts = { ...opts, totals: all };
    for (let i = neigh.length - 1; i >= 0; i -= 1) if (!neigh[i].confused && neigh[i].kinds.length < 2) neigh.splice(i, 1);
  }
  const linked = new Set(neigh.map((n) => n.id));
  const hidden = neigh.filter((n) => !n.sector).length;

  const label = (o) => M.glyph(o);
  const glyphW = (o) => textWidth(label(o), fontFor(g, label(o)));
  const confText = (o) => { const c = chars(label(o)); return c.length > 4 ? `${c.slice(0, 3).join('')}…` : c.join(''); };
  const confW = (o) => Math.max(g.confH, textWidth(confText(o), fontFor(g, confText(o))) + g.confH * 0.45);
  const moreW = textWidth('+000', g.moreFont);

  // A sector is "on" when its kind is drawn on the map (`opts.on`); its items show either way.
  const on = new Set(opts.on ? [...opts.on] : show);
  const sectors = KINDS.map((k) => ({ key: k.key, label: k.label, short: SHORT[k.key], on: on.has(k.key), n: 0, drawn: 0, mode: 'glyph', ...(opts.totals ? { total: opts.totals.get(k.key) ?? 0 } : {}) }));
  const buckets = [];
  for (const sec of sectors) {
    const inSector = neigh.filter((n) => n.sector === sec.key);
    sec.n = inSector.length;
    for (const ring of [3, 2, 1]) {
      const items = inSector.filter((n) => n.ring === ring)
        .sort((a, b) => (b.confused - a.confused) || (b.kinds.length - a.kinds.length) || (a.level - b.level) || (a.id - b.id));
      if (items.length) buckets.push({ sec, ring, items });
    }
  }
  const asGlyph = (n) => n.confused || glyphW(n.id) <= g.maxGlyphW;
  const pill = (n) => ({ w: confW(n.id) + g.pad, h: g.confH + g.pad });
  const dot = { w: g.dotSlot, h: g.dotSlot };
  const boxGlyph = (n) => (n.confused ? pill(n) : asGlyph(n) ? { w: glyphW(n.id) + g.pad, h: fontFor(g, label(n.id)) + g.pad } : dot);
  const boxDot = (n) => (n.confused ? pill(n) : dot);
  const bandOf = (rs) => [Math.min(...rs) - g.step / 2, Math.max(...rs) + g.step / 2];

  // Place a bucket (a sector's ring) in a band: characters when all of it fits as characters, dots
  // when not, then "+N" for the rest, giving back the last placed until the count fits. Bands never
  // overlap, so each bucket has its own grid. Memoised: the row allocation tries bands repeatedly.
  const memo = new Map();
  const placeBucket = (b, rs) => {
    const key = `${b.sec.key}|${b.ring}|${rs.join(',')}`;
    if (memo.has(key)) return memo.get(key);
    const [rIn, rOut] = bandOf(rs);
    const a0 = (SECTOR[b.sec.key] - SPAN / 2) * RAD;
    const a1 = (SECTOR[b.sec.key] + SPAN / 2) * RAD;
    const wedge = [C, rIn, rOut, a0, a1];
    const cands = candidates(C, rIn, rOut, a0, a1, g.cand);
    let grid = new BoxGrid(g.step);
    let mode = 'glyph';
    // Characters are not tried when their boxes alone would more than fill the band.
    const bandArea = ((SPAN * RAD) / 2) * (rOut * rOut - rIn * rIn);
    const glyphArea = b.items.reduce((t, n) => { const x = boxGlyph(n); return t + x.w * x.h; }, 0);
    let res = glyphArea > 0.85 * bandArea ? { placed: [], failed: b.items } : placeInBand(b.items, grid, cands, wedge, boxGlyph);
    if (res.failed.length && b.items.length <= g.mixMax) {
      // A few neighbours: characters where they fit, dots where they do not.
      grid = new BoxGrid(g.step);
      mode = 'mixed';
      res = placeInBand(b.items, grid, cands, wedge, (n) => (n.confused ? pill(n) : [boxGlyph(n), dot]));
    }
    if (res.failed.length) {
      grid = new BoxGrid(g.step);
      mode = 'dot';
      res = placeInBand(b.items, grid, cands, wedge, boxDot);
    }
    let moreAt = null;
    const failed = res.failed.length;
    if (failed) {
      for (;;) {
        const n = b.items.length - res.placed.length;
        const box = { w: textWidth(`+${n}`, g.moreFont) + 2, h: g.moreFont + 2 };
        const at = cands.find((c) => { const t = { ...box, x: c.x, y: c.y }; return inWedge(t, ...wedge) && !grid.hits(t); });
        if (at || !res.placed.length) {
          moreAt = { n, x: at?.x ?? C + ((rIn + rOut) / 2) * Math.cos(SECTOR[b.sec.key] * RAD), y: at?.y ?? C + ((rIn + rOut) / 2) * Math.sin(SECTOR[b.sec.key] * RAD) };
          break;
        }
        grid.remove(res.placed.pop().box);
      }
    }
    const got = new Set(res.placed.map((p) => p.item));
    const out = { mode, placed: res.placed, failed, more: moreAt, left: b.items.filter((n) => !got.has(n)) };
    memo.set(key, out);
    return out;
  };
  const rings = [1, 2, 3].filter((r) => buckets.some((b) => b.ring === r));
  const { radii, guides } = allocateRows(g, rings, (ring, rs) => buckets.filter((b) => b.ring === ring).reduce((t, b) => {
    const r = placeBucket(b, rs);
    t.undrawn += r.failed;
    t.dots += r.mode === 'dot' ? b.items.length : r.mode === 'mixed' ? r.placed.filter((p) => p.alt).length : 0;
    t.n += b.items.length;
    return t;
  }, { undrawn: 0, dots: 0, n: 0 }));

  const nodes = [];
  const more = [];
  const rescued = new Map();
  for (const b of buckets) {
    const { sec, ring } = b;
    const res = placeBucket(b, radii.get(ring));
    const { mode } = res;
    if (mode !== 'glyph' && sec.mode !== 'dot') sec.mode = mode;
    if (res.more) more.push({ sector: sec.key, ring, ...res.more });
    // A confused neighbour is never left in a count: when its ring has no room (a long word in a
    // narrow inner ring), it goes wherever its sector has room, at any depth.
    const lost = res.left.filter((n) => n.confused);
    const extra = [];
    if (lost.length) {
      const grid = new BoxGrid(g.step);
      for (const other of buckets.filter((x) => x.sec === sec)) {
        const r = placeBucket(other, radii.get(other.ring));
        for (const p of r.placed) grid.add(p.box);
        if (r.more) grid.add({ x: r.more.x, y: r.more.y, w: textWidth(`+${r.more.n}`, g.moreFont) + 2, h: g.moreFont + 2 });
      }
      for (const x of rescued.get(sec.key) ?? []) grid.add(x.box);
      const rIn = g.rMin - g.step / 2;
      const rOut = g.rMax + g.step / 2;
      const a0 = (SECTOR[sec.key] - SPAN / 2) * RAD;
      const a1 = (SECTOR[sec.key] + SPAN / 2) * RAD;
      const got = placeInBand(lost, grid, candidates(C, rIn, rOut, a0, a1, g.cand), [C, rIn, rOut, a0, a1], pill);
      for (const n of got.failed) {
        // Nowhere clear: at the middle of its band, over what is there.
        const [bi, bo] = bandOf(radii.get(ring));
        const box = { ...pill(n), x: C + ((bi + bo) / 2) * Math.cos(SECTOR[sec.key] * RAD), y: C + ((bi + bo) / 2) * Math.sin(SECTOR[sec.key] * RAD) };
        got.placed.push({ item: n, x: box.x, y: box.y, box });
      }
      extra.push(...got.placed);
      (rescued.get(sec.key) ?? rescued.set(sec.key, []).get(sec.key)).push(...got.placed);
      const m = more.find((x) => x.sector === sec.key && x.ring === ring);
      if (m) { m.n -= lost.length; if (m.n <= 0) more.splice(more.indexOf(m), 1); }
    }
    for (const p of [...res.placed, ...extra]) {
      const n = p.item;
      const shape = n.confused ? 'conf' : (mode === 'glyph' || (mode === 'mixed' && p.alt === 0)) && asGlyph(n) ? 'glyph' : 'dot';
      const text = shape === 'conf' ? confText(n.id) : label(n.id);
      nodes.push({
        id: n.id, x: p.x, y: p.y, box: p.box, shape, text, font: fontFor(g, text),
        w: shape === 'conf' ? confW(n.id) : shape === 'glyph' ? glyphW(n.id) : g.dotSlot, h: shape === 'conf' ? g.confH : shape === 'glyph' ? fontFor(g, text) : g.dotSlot,
        kinds: n.kinds, sector: sec.key, ring, out: outE.get(n.id) ?? null, in: inE.get(n.id) ?? null,
        state: !M.learnt.has(n.id) ? 'not' : M.item(n.id)?.st === 9 ? 'burned' : 'learnt',
      });
    }
    sec.drawn += res.placed.length + extra.length;
  }

  // Confused, but no link in the terrain: a row below the circle.
  const silentIds = [...confused].filter((o) => !linked.has(o))
    .sort((a, b) => ((outE.get(b)?.n ?? 0) + (inE.get(b)?.n ?? 0)) - ((outE.get(a)?.n ?? 0) + (inE.get(a)?.n ?? 0)) || a - b);
  let silent = null;
  if (silentIds.length) {
    const y = C + g.silentY;
    const res = packLine(silentIds, C, g.silentW, (o) => confW(o) + g.pad * 2, moreW);
    for (const p of res.placed) {
      const text = confText(p.item);
      nodes.push({
        id: p.item, x: p.x, y, shape: 'conf', text, font: fontFor(g, text), w: confW(p.item), h: g.confH, kinds: [], sector: 'silent',
        ring: 0, out: outE.get(p.item) ?? null, in: inE.get(p.item) ?? null,
      });
    }
    if (res.more) more.push({ sector: 'silent', ring: 0, n: res.more.n, x: res.more.x, y });
    silent = { n: silentIds.length, y, labelY: y + g.confH / 2 + g.labelFont + 2 };
  }

  // Arrows, one per axis an edge ran on.
  const centre = { x: C, y: C, w: g.disc * 2, h: g.disc * 2, round: true };
  const arrows = [];
  for (const n of nodes) {
    for (const dir of ['out', 'in']) {
      const e = n[dir];
      if (!e) continue;
      const axes = ['meaning', 'reading'].filter((a) => e.axes.has(a));
      axes.forEach((ax, i) => {
        const on = e.list.filter((c) => c.ax === ax);
        const enc = new Set(on.map((c) => c.enc ?? c.at)).size;
        const from = dir === 'out' ? centre : n;
        const to = dir === 'out' ? n : centre;
        const bend = (dir === 'in' ? 1 : -1) * (axes.length === 1 ? 0.14 : 0.1 + 0.1 * i);
        const mx = (from.x + to.x) / 2 - (to.y - from.y) * bend;
        const my = (from.y + to.y) / 2 + (to.x - from.x) * bend;
        const start = edgePoint(from, mx, my, 2);
        const end = edgePoint(to, mx, my, 2.5);
        arrows.push({
          other: n.id, dir, ax, enc, acc: on.some((c) => c.prov === 'acc'), days: new Set(on.map((c) => c.day)).size,
          d: `M${f(start.x)},${f(start.y)} Q${f(mx)},${f(my)} ${f(end.x)},${f(end.y)}`, mx, my,
          width: g.stroke[0] + g.stroke[1] * Math.sqrt(enc),
        });
      });
    }
  }

  return {
    id, g, C, width: g.size, height: g.size + (silent ? g.silentExtra : 0), large: Boolean(opts.large),
    centre: { text: it ? label(id) : `#${id}`, font: fontFor(g, it ? label(id) : '#', g.centreFont) },
    sectors, nodes, more, silent, arrows, guides,
    counts: { neighbours: neigh.length, drawn: nodes.filter((n) => n.sector !== 'silent').length, hidden, confused: confused.size, silent: silentIds.length },
  };
}

const f = (v) => Math.round(v * 10) / 10;

/** Where the line from (px, py) towards a shape's centre meets its outline, `gap` short of it. */
function edgePoint(s, px, py, gap) {
  const dx = px - s.x;
  const dy = py - s.y;
  const L = Math.hypot(dx, dy) || 1;
  let t;
  if (s.round) t = s.w / 2;
  else {
    const hw = (s.w ?? 6) / 2;
    const hh = (s.h ?? 6) / 2;
    t = Math.min(dx ? hw / Math.abs(dx / L) : Infinity, dy ? hh / Math.abs(dy / L) : Infinity);
  }
  t = Math.min(t + gap, L);
  return { x: s.x + (dx / L) * t, y: s.y + (dy / L) * t };
}

const escHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** The layout as SVG markup. `uid` keeps marker ids unique on a page with several lenses. */
export function lensSvg(L, { esc = escHtml, uid = 0, label = '' } = {}) {
  const { g, C } = L;
  const s = [];
  const top = 0;
  s.push(`<svg class="ml${L.large ? ' ml-large' : ''}" viewBox="0 ${top} ${L.width} ${L.height}" role="img" aria-label="${esc(label || `Its learnt neighbours by the kind of link: ${L.counts.neighbours}`)}">`);
  s.push('<defs>');
  for (const ax of ['meaning', 'reading']) {
    s.push(`<marker id="ml${uid}-${ax[0]}" viewBox="0 0 10 10" refX="8.5" refY="5" markerUnits="userSpaceOnUse" markerWidth="${g.marker}" markerHeight="${g.marker}" orient="auto-start-reverse"><path class="ml-mk ml-ax-${ax}" d="M0,0 L10,5 L0,10 z"/></marker>`);
  }
  for (const sec of L.sectors) {
    // Labels read left to right: clockwise along the top half, anticlockwise along the bottom.
    const a0 = (SECTOR[sec.key] - SPAN / 2) * RAD;
    const a1 = (SECTOR[sec.key] + SPAN / 2) * RAD;
    const bottom = SECTOR[sec.key] > 0 && SECTOR[sec.key] < 180;
    const R = bottom ? g.labelR + g.labelFont * 0.72 : g.labelR;
    const p0 = [C + R * Math.cos(a0), C + R * Math.sin(a0)];
    const p1 = [C + R * Math.cos(a1), C + R * Math.sin(a1)];
    s.push(bottom
      ? `<path id="ml${uid}-lp-${sec.key}" d="M${f(p1[0])},${f(p1[1])} A${R},${R} 0 0 0 ${f(p0[0])},${f(p0[1])}"/>`
      : `<path id="ml${uid}-lp-${sec.key}" d="M${f(p0[0])},${f(p0[1])} A${R},${R} 0 0 1 ${f(p1[0])},${f(p1[1])}"/>`);
  }
  s.push('</defs>');

  // Sector wedges, ring guides, labels.
  for (const sec of L.sectors) {
    const a0 = (SECTOR[sec.key] - SPAN / 2) * RAD;
    const a1 = (SECTOR[sec.key] + SPAN / 2) * RAD;
    const R = g.wedgeR;
    s.push(`<path class="ml-wedge ml-k-${sec.key}${sec.on ? '' : ' ml-off'}" data-kind="${sec.key}" d="M${C},${C} L${f(C + R * Math.cos(a0))},${f(C + R * Math.sin(a0))} A${R},${R} 0 0 1 ${f(C + R * Math.cos(a1))},${f(C + R * Math.sin(a1))} z"/>`);
  }
  for (const r of L.guides) s.push(`<circle class="ml-guide" cx="${C}" cy="${C}" r="${f(r)}"/>`);
  for (const sec of L.sectors) {
    const name = L.large ? sec.label : sec.short;
    s.push(`<text class="ml-slabel ml-k-${sec.key}${sec.on ? '' : ' ml-off'}" font-size="${g.labelFont}"><textPath href="#ml${uid}-lp-${sec.key}" startOffset="50%" text-anchor="middle">${esc(name)} ${sec.n}</textPath></text>`);
  }
  if (L.silent) {
    s.push(`<text class="ml-note" x="${C}" y="${f(L.silent.labelY)}" text-anchor="middle" font-size="${g.labelFont}">${L.large ? 'confused, but no link in the terrain' : 'confused, no link'}</text>`);
  }

  // Arrows, under the nodes.
  s.push('<g class="ml-arrows">');
  for (const a of L.arrows) {
    s.push(`<path class="ml-ar ml-ax-${a.ax}${a.acc ? '' : ' ml-dash'}" data-o="${a.other}" d="${a.d}" stroke-width="${f(a.width)}" marker-end="url(#ml${uid}-${a.ax[0]})"/>`);
    if (L.large && a.enc > 1) s.push(`<text class="ml-count ml-ax-${a.ax}" x="${f(a.mx)}" y="${f(a.my)}" text-anchor="middle" dominant-baseline="central" font-size="10">${a.enc}</text>`);
  }
  s.push('</g>');

  // Nodes.
  s.push('<g class="ml-nodes">');
  for (const n of L.nodes) {
    const x = f(n.x);
    const y = f(n.y);
    const k = n.sector === 'silent' ? 'none' : n.sector;
    const st = n.state && n.state !== 'learnt' ? ` ml-st-${n.state}` : '';
    if (n.shape === 'dot') {
      s.push(`<g class="ml-node ml-dotnode${st}" data-id="${n.id}"><circle class="ml-hit" cx="${x}" cy="${y}" r="${g.hitR}"/><circle class="ml-dot ml-k-${k}" cx="${x}" cy="${y}" r="${g.dotR}"/></g>`);
    } else if (n.shape === 'glyph') {
      s.push(`<g class="ml-node${st}" data-id="${n.id}"><rect class="ml-hit" x="${f(n.x - n.w / 2 - 2)}" y="${f(n.y - n.h / 2 - 2)}" width="${f(n.w + 4)}" height="${f(n.h + 4)}" rx="3"/><text class="ml-g ml-glyph" x="${x}" y="${y}" text-anchor="middle" dominant-baseline="central" font-size="${n.font}">${esc(n.text)}</text></g>`);
    } else {
      const both = n.out && n.in ? ' ml-both' : '';
      s.push(`<g class="ml-node ml-conf${both}${st}" data-id="${n.id}"><rect class="ml-pill ml-k-${k}" x="${f(n.x - n.w / 2)}" y="${f(n.y - n.h / 2)}" width="${f(n.w)}" height="${f(n.h)}" rx="${f(n.h / 2)}"/><text class="ml-g ml-glyph" x="${x}" y="${y}" text-anchor="middle" dominant-baseline="central" font-size="${n.font}">${esc(n.text)}</text></g>`);
    }
  }
  for (const m of L.more) {
    s.push(`<text class="ml-more" data-more="${m.sector}" x="${f(m.x)}" y="${f(m.y)}" text-anchor="middle" dominant-baseline="central" font-size="${g.moreFont}">+${m.n}</text>`);
  }
  s.push('</g>');

  // The centre.
  s.push(`<circle class="ml-centre" cx="${C}" cy="${C}" r="${g.disc}"/>`);
  s.push(`<text class="ml-g ml-centreglyph" x="${C}" y="${C}" text-anchor="middle" dominant-baseline="central" font-size="${L.centre.font}">${esc(L.centre.text)}</text>`);
  s.push('</svg>');
  return s.join('');
}

let seq = 0;

/**
 * Render the lens for `id` into `el`. ctx: { M, list, esc, set } (as the page's). opts:
 *   large         the expanded version (about 600px wide, full labels, counts on arrows)
 *   kinds         a Set (or array) of kind keys to show; default all
 *   keepConfused  keep confused neighbours whose kinds are all hidden (default true)
 *   onItem(id)    a neighbour clicked (default ctx.set({ item }))
 *   onHover(id|null)  a neighbour hovered; without it the lens shows its own small tip
 *   onMore(sector)    a "+N" clicked (e.g. to expand the panel)
 *   on            the kinds drawn on the map: their sectors filled, the rest outlined
 *   onKind(kind)  a sector's empty space clicked (to turn its kind on or off on the map)
 *   onKindHover(kind|null)  a sector's empty space hovered (to show only its lines on the map)
 *   caption       false to leave out the one-line key under the picture
 * Returns { layout, highlight(id|null), destroy() }.
 */
export function miniLens(el, ctx, id, opts = {}) {
  const { M } = ctx;
  const esc = ctx.esc ?? escHtml;
  const L = lensLayout(M, ctx.list ?? [], id, opts);
  const uid = ++seq;
  el.classList.add('ml-wrap');
  el.classList.toggle('ml-wrap-large', Boolean(opts.large));
  const caption = opts.caption === false ? '' : `<div class="ml-cap">${L.large
    ? 'Sectors: the kind of link, the same place for every item. Inner rings: more kinds of link. Arrows: <span class="ml-ax-meaning">meaning</span> or <span class="ml-ax-reading">reading</span>; out = this item taken for that one, in = that one taken for this; solid = accounted, dashed = not; thicker = more encounters.'
    : 'Inner = more kinds of link · arrows <span class="ml-ax-meaning">meaning</span> / <span class="ml-ax-reading">reading</span>, out = taken for, dashed = no account'}${L.counts.hidden ? ` · ${L.counts.hidden} of other kinds hidden` : ''}</div>`;
  el.innerHTML = `${lensSvg(L, { esc, uid, label: `Its learnt neighbours by the kind of link: ${L.counts.neighbours}` })}${caption}<div class="ml-tip" hidden></div>`;
  const svg = el.querySelector('svg');
  const tip = el.querySelector('.ml-tip');
  const byId = new Map(L.nodes.map((n) => [n.id, n]));
  let hl = null;

  // The hovered item's echoes: a faint copy in each other sector it belongs to, joined through the
  // centre (David, 2026-10-05: echoes, but only for the item hovered).
  const echoes = () => {
    svg.querySelector('.ml-echoes')?.remove();
    const n = hl === null ? null : byId.get(hl);
    if (!n || n.kinds.length < 2) return;
    const C = L.C;
    const r = Math.hypot(n.x - C, n.y - C);
    const parts = n.kinds.filter((k) => k !== n.sector && SECTOR[k] !== undefined).map((k) => {
      const x = C + r * Math.cos(SECTOR[k] * RAD);
      const y = C + r * Math.sin(SECTOR[k] * RAD);
      return `<path class="ml-echo-line ml-k-${k}" d="M${f(n.x)},${f(n.y)} Q${C},${C} ${f(x)},${f(y)}"/>`
        + `<text class="ml-g ml-echo ml-k-${k}" x="${f(x)}" y="${f(y)}" text-anchor="middle" dominant-baseline="central" font-size="${n.font}">${esc(n.text)}</text>`;
    });
    svg.querySelector('.ml-nodes').insertAdjacentHTML('beforebegin', `<g class="ml-echoes">${parts.join('')}</g>`);
  };
  const highlight = (o) => {
    if (o === hl) return;
    for (const x of svg.querySelectorAll('.hl')) x.classList.remove('hl');
    hl = o;
    echoes();
    if (o !== null) {
      for (const x of svg.querySelectorAll(`[data-id="${o}"], [data-o="${o}"]`)) x.classList.add('hl');
      for (const x of svg.querySelectorAll(`.ml-node[data-id="${o}"]`)) x.parentNode.append(x); // on top
    }
    svg.classList.toggle('ml-focus', o !== null && svg.querySelector(`[data-o="${o}"]`) !== null);
  };
  // Hovering an item shows a compact card (David, 2026-10-05): its characters in its type's colour,
  // meaning and reading, level and SRS stage, health, and what joins it to the centre.
  const TYPE_CLASS = { radical: 'radical', kanji: 'kanji', vocabulary: 'word', kana_vocabulary: 'word' };
  const tipHtml = (o) => {
    const n = byId.get(o);
    const it = M.item(o);
    const kinds = n?.kinds.map((k) => KINDS.find((x) => x.key === k)?.label).join(', ') || 'no link in the terrain';
    const conf = [n?.out ? `taken for it ${n.out.n}×` : '', n?.in ? `it was taken for this ${n.in.n}×` : ''].filter(Boolean).join(' · ');
    const h = healthOf(M, o);
    const learnt = M.learnt.has(o);
    const stage = learnt && Number.isInteger(it?.st) ? `<span class="tc-stage s${it.st}">${esc(STAGES[it.st] ?? '')}</span>` : '<span class="mlc-nl">not learnt</span>';
    return `<div class="mlc-head t-${TYPE_CLASS[it?.t] ?? 'other'}"><span class="mlc-g">${esc(M.glyph(o))}</span><span class="mlc-who"><b>${esc(it?.m ?? '')}</b><span>${esc(it?.r ?? '')}</span></span></div>
      <div class="mlc-row">level ${it?.l ?? '?'} ${stage}${h && isGraded(h.grade) && h.grade !== 'healthy' ? ` <span class="health h-${h.grade}">${esc(GRADES[h.grade].short)}</span>` : h?.grade === TOO_EARLY ? ' <span class="muted small">too early</span>' : ''}</div>
      <div class="mlc-sub">${esc(kinds)}</div>${conf ? `<div class="mlc-sub">${esc(conf)}</div>` : ''}`;
  };
  const place = (e) => {
    const r = el.getBoundingClientRect();
    const x = e.clientX - r.left;
    const y = e.clientY - r.top;
    tip.style.left = `${Math.max(2, x + 12 + tip.offsetWidth > r.width ? x - tip.offsetWidth - 10 : x + 12)}px`;
    tip.style.top = `${Math.max(2, y + 14)}px`;
  };
  const nodeOf = (t) => t?.closest?.('[data-id], [data-o]');
  // A sector's empty space: hover shows its kind alone on the map, a click turns it on or off there
  // (David, 2026-10-05: "regions on the mini lens act as filters").
  let kindHl = null;
  const kindOf = (t) => (nodeOf(t) ? null : t?.closest?.('[data-kind]')?.dataset.kind ?? null);
  svg.addEventListener('pointerover', (e) => {
    const k = kindOf(e.target);
    if (k !== kindHl) { kindHl = k; svg.querySelector('.ml-wedge.kh')?.classList.remove('kh'); if (k) svg.querySelector(`.ml-wedge[data-kind="${k}"]`)?.classList.add('kh'); opts.onKindHover?.(k); }
  });
  svg.addEventListener('pointerover', (e) => {
    const g = nodeOf(e.target);
    const o = g ? Number(g.dataset.id ?? g.dataset.o) : null;
    if (o === hl) return;
    highlight(o);
    opts.onHover?.(o);
    if (o === null) tip.hidden = true;
    else {
      tip.innerHTML = tipHtml(o);
      tip.hidden = false;
      place(e);
    }
  });
  svg.addEventListener('pointermove', (e) => { if (!tip.hidden) place(e); });
  svg.addEventListener('pointerleave', () => { highlight(null); tip.hidden = true; opts.onHover?.(null); if (kindHl) { kindHl = null; svg.querySelector('.ml-wedge.kh')?.classList.remove('kh'); opts.onKindHover?.(null); } });
  svg.addEventListener('click', (e) => {
    const m = e.target.closest?.('[data-more]');
    if (m) { opts.onMore?.(m.dataset.more); return; }
    const g = nodeOf(e.target);
    if (!g) { const k = kindOf(e.target); if (k) opts.onKind?.(k); return; }
    const o = Number(g.dataset.id ?? g.dataset.o);
    if (opts.onItem) opts.onItem(o);
    else ctx.set?.({ item: String(o) });
  });
  return {
    layout: L,
    highlight: (o) => highlight(o === null || o === undefined ? null : Number(o)),
    destroy: () => { el.replaceChildren(); el.classList.remove('ml-wrap', 'ml-wrap-large'); },
  };
}
