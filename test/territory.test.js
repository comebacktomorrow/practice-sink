// Territories (web/landscape/lib/territory.js) on a small synthetic map: two broad regions, four
// middle, eight fine, laid on a jittered grid with a lake in it, an island off the coast, strays
// dropped into their neighbours' land (enclaves), and a few unplaced subjects.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { territories } from '../web/landscape/lib/territory.js';
import { rng } from '../web/landscape/lib/model.js';

function synthetic({ levels = [1, 2, 3] } = {}) {
  const random = rng(7);
  const regions = [];
  for (const b of [1, 2]) {
    if (levels.includes(1)) regions.push({ id: b, level: 1, parent: null });
    for (const m of [0, 1]) {
      const mid = b * 10 + m;
      regions.push({ id: mid, level: 2, parent: levels.includes(1) ? b : null });
      for (const f of [0, 1]) regions.push({ id: mid * 10 + f, level: 3, parent: mid });
    }
  }
  const fine = regions.filter((r) => r.level === 3).map((r) => r.id);
  // Fine region by place: broad by x, middle by y, fine by x again within the broad half.
  const byPlace = (x, y) => {
    const b = x < 0 ? 1 : 2;
    const m = y < 0 ? 0 : 1;
    const f = (x < 0 ? x < -0.35 : x < 0.35) ? 0 : 1;
    return (b * 10 + m) * 10 + f;
  };
  const x = []; const y = []; const region = [];
  const put = (px, py, r) => { x.push(px); y.push(py); region.push(r); };
  for (let j = 0; j < 28; j += 1) {
    for (let i = 0; i < 28; i += 1) {
      const px = -0.7 + i * 0.052 + (random() - 0.5) * 0.02;
      const py = -0.7 + j * 0.052 + (random() - 0.5) * 0.02;
      if (px * px + (py - 0.3) ** 2 < 0.07) continue;       // a lake
      put(px, py, random() < 0.05 ? fine[Math.floor(random() * fine.length)] : byPlace(px, py));
    }
  }
  for (let q = 0; q < 6; q += 1) put(1.1 + (q % 3) * 0.05, 1.1 + Math.floor(q / 3) * 0.05, fine[3]);   // an island
  for (let q = 0; q < 3; q += 1) { x.push(null); y.push(null); region.push(fine[0]); }                 // unplaced
  return { x, y, region, regions, levels: levels.map((level) => ({ level })) };
}

const parentAt = (map, id, level) => {
  const byId = new Map(map.regions.map((r) => [r.id, r]));
  let r = byId.get(id);
  while (r && r.level !== level) r = byId.get(r.parent);
  return r ? r.id : null;
};
const pairsOf = (lines) => {
  const set = new Set();
  for (const l of lines) for (let q = 0; q + 3 < l.length; q += 2) {
    const a = `${l[q]},${l[q + 1]}`; const b = `${l[q + 2]},${l[q + 3]}`;
    set.add(`${a}|${b}`); set.add(`${b}|${a}`);
  }
  return set;
};
/** Winding number of `rings` around (x, y). */
function winding(rings, x, y) {
  let w = 0;
  for (const r of rings) {
    for (let q = 0; q < r.length; q += 2) {
      const x1 = r[q]; const y1 = r[q + 1]; const x2 = r[(q + 2) % r.length]; const y2 = r[(q + 3) % r.length];
      const cross = (x2 - x1) * (y - y1) - (x - x1) * (y2 - y1);
      if (y1 <= y) { if (y2 > y && cross > 0) w += 1; } else if (y2 <= y && cross < 0) w -= 1;
    }
  }
  return w;
}

for (const mode of ['nearest', 'vote']) {
  test(`${mode}: a coarser level's borders are fine borders, and its territory is its children's`, () => {
    const map = synthetic();
    const T = territories(map, { mode });
    for (const [lo, hi] of [[1, 2], [2, 3]]) {
      const coarse = new Set(T.levels[lo].chains);
      for (const k of coarse) assert.ok(T.levels[hi].chains.includes(k), `chain ${k} at level ${lo} is not at ${hi}`);
      const fine = pairsOf(T.levels[hi].lines);
      const segs = T.levels[lo].segs;
      assert.ok(segs.length > 0);
      for (let q = 0; q < segs.length; q += 4) assert.ok(fine.has(`${segs[q]},${segs[q + 1]}|${segs[q + 2]},${segs[q + 3]}`), 'a coarse segment off the fine borders');
      assert.ok(T.levels[hi].segs.length > segs.length);
      // Every land cell's region at `lo` is the parent of its region at `hi`.
      const { nx, ny, x0, y0, cell } = T.raster;
      for (let j = 0; j < ny; j += 1) {
        for (let i = 0; i < nx; i += 1) {
          const cx = x0 + (i + 0.5) * cell; const cy = y0 + (j + 0.5) * cell;
          const child = T.regionAt(hi, cx, cy);
          const parent = T.regionAt(lo, cx, cy);
          assert.equal(parent, child === null ? null : parentAt(map, child, lo));
        }
      }
    }
    // Every fill ring runs along the drawn borders or the coast, vertex for vertex.
    const drawn = pairsOf([...T.levels[3].lines, ...T.coast.lines]);
    for (const level of [1, 2, 3]) {
      for (const rings of T.levels[level].fills.values()) {
        for (const r of rings) {
          for (let q = 0; q < r.length; q += 2) {
            const key = `${r[q]},${r[q + 1]}|${r[(q + 2) % r.length]},${r[(q + 3) % r.length]}`;
            assert.ok(drawn.has(key), `level ${level}: a fill edge off the borders`);
          }
        }
      }
    }
  });

  test(`${mode}: the coast encloses every subject, and nothing far from them is land`, () => {
    const map = synthetic();
    const T = territories(map, { mode });
    const all = [...T.levels[3].fills.values()].flat();
    let placed = 0;
    for (let i = 0; i < map.x.length; i += 1) {
      if (map.x[i] === null) continue;
      placed += 1;
      assert.notEqual(T.regionAt(3, map.x[i], map.y[i]), null, `subject ${i} at sea`);
      assert.equal(winding(all, map.x[i], map.y[i]), 1, `subject ${i} outside the land's outline`);
      if (mode === 'nearest') {
        // Nearest: every dot sits in its own region's territory, at every level, raster and outline.
        for (const level of [1, 2, 3]) {
          const own = parentAt(map, map.region[i], level);
          assert.equal(T.regionAt(level, map.x[i], map.y[i]), own);
          assert.equal(winding(T.levels[level].fills.get(own), map.x[i], map.y[i]), 1, `subject ${i} outside its region at ${level}`);
        }
      }
    }
    assert.equal(placed, map.x.length - 3);
    // The lake, the sea between the island and the mainland, and the far corners are not land.
    for (const [x, y] of [[0, 0.3], [0.9, 0.9], [-1, 1], [1.3, -0.9]]) assert.equal(T.regionAt(3, x, y), null, `${x},${y} is land`);
    assert.equal(winding(all, 0, 0.3), 0);
    assert.ok(T.coast.lines.length >= 3, 'mainland, lake and island coasts');
  });

  test(`${mode}: no border crosses the inside of a region, and no two borders cross`, () => {
    const map = synthetic();
    const T = territories(map, { mode });
    const { nx, ny, x0, y0, cell } = T.raster;
    const reach = 3 * cell + 0.5 * T.spacing;
    // Every border segment, anywhere along it, is near cells of two different regions at its level.
    for (const level of [1, 2, 3]) {
      const segs = T.levels[level].segs;
      for (let q = 0; q < segs.length; q += 4) {
        for (const t of [0.25, 0.5, 0.75]) {
          const x = segs[q] + t * (segs[q + 2] - segs[q]); const y = segs[q + 1] + t * (segs[q + 3] - segs[q + 1]);
          const seen = new Set();
          const i0 = Math.floor((x - reach - x0) / cell); const i1 = Math.floor((x + reach - x0) / cell);
          const j0 = Math.floor((y - reach - y0) / cell); const j1 = Math.floor((y + reach - y0) / cell);
          for (let j = Math.max(0, j0); j <= Math.min(ny - 1, j1); j += 1) {
            for (let i = Math.max(0, i0); i <= Math.min(nx - 1, i1); i += 1) {
              const r = T.regionAt(level, x0 + (i + 0.5) * cell, y0 + (j + 0.5) * cell);
              if (r !== null) seen.add(r);
            }
          }
          assert.ok(seen.size >= 2, `level ${level}: a border inside one region`);
        }
      }
      for (const k of T.levels[level].chains) {
        const ch = T.chains[k];
        assert.ok(ch.rank > 0 && ch.rank <= level);
        const [a, b] = [ch.a, ch.b].map((f) => T.raster.leafRegion[f * T.raster.levels.length + T.raster.levels.indexOf(level)]);
        assert.notEqual(a, b, 'a border between two leaves of one region');
      }
    }
    // Planar: segments of all chains (coast included) meet only at shared ends.
    const segs = [];
    for (const ch of T.chains) for (let q = 0; q + 3 < ch.pts.length; q += 2) segs.push([ch.pts[q], ch.pts[q + 1], ch.pts[q + 2], ch.pts[q + 3]]);
    const orient = (ax, ay, bx, by, cx, cy) => Math.sign((bx - ax) * (cy - ay) - (by - ay) * (cx - ax));
    const G = 0.02; const grid = new Map();
    segs.forEach((s, n) => {
      for (let gx = Math.floor(Math.min(s[0], s[2]) / G); gx <= Math.floor(Math.max(s[0], s[2]) / G); gx += 1) {
        for (let gy = Math.floor(Math.min(s[1], s[3]) / G); gy <= Math.floor(Math.max(s[1], s[3]) / G); gy += 1) {
          const key = `${gx},${gy}`;
          (grid.get(key) ?? grid.set(key, []).get(key)).push(n);
        }
      }
    });
    let crossings = 0;
    for (const list of grid.values()) {
      for (let u = 0; u < list.length; u += 1) {
        for (let v = u + 1; v < list.length; v += 1) {
          const [a, b] = [segs[list[u]], segs[list[v]]];
          const o1 = orient(a[0], a[1], a[2], a[3], b[0], b[1]); const o2 = orient(a[0], a[1], a[2], a[3], b[2], b[3]);
          const o3 = orient(b[0], b[1], b[2], b[3], a[0], a[1]); const o4 = orient(b[0], b[1], b[2], b[3], a[2], a[3]);
          if (o1 * o2 < 0 && o3 * o4 < 0) crossings += 1;
        }
      }
    }
    assert.equal(crossings, 0);
  });
}

test('a map without a broad level nests its middle into its fine, and an empty map is empty', () => {
  const map = synthetic({ levels: [2, 3] });
  const T = territories(map);
  assert.deepEqual(Object.keys(T.levels).map(Number), [2, 3]);
  for (const k of T.levels[2].chains) assert.ok(T.levels[3].chains.includes(k));
  assert.equal(T.levels[2].fills.size, 4);
  assert.equal(T.levels[3].fills.size, 8);
  const E = territories({ x: [null], y: [null], region: [111], regions: map.regions, levels: map.levels });
  assert.equal(E.levels[3].segs.length, 0);
  assert.equal(E.regionAt(3, 0, 0), null);
});

test('fills cover exactly the land of their region, saddles and holes included', () => {
  // A random two-region pattern on an exact grid, one raster cell per subject, no smoothing: every
  // ring must enclose exactly its region's cells, however the region touches itself corner to corner.
  const random = rng(11);
  const s = 0.05;
  const regions = [{ id: 1, level: 1, parent: null }, { id: 11, level: 2, parent: 1 }, { id: 12, level: 2, parent: 1 }];
  const x = []; const y = []; const region = [];
  for (let j = 0; j < 20; j += 1) for (let i = 0; i < 20; i += 1) { x.push(i * s); y.push(j * s); region.push(random() < 0.5 ? 11 : 12); }
  const map = { x, y, region, regions, levels: [{ level: 1 }, { level: 2 }] };
  const T = territories(map, { cell: s, spacing: s, coastSigma: s, coastRadius: 1.5 * s, smooth: 0, tolerance: 1e-9 });
  const { nx, ny, leaf } = T.raster;
  let saddles = 0;
  for (let j = 1; j < ny; j += 1) {
    for (let i = 1; i < nx; i += 1) {
      const [a, b, c, d] = [leaf[(j - 1) * nx + i - 1], leaf[(j - 1) * nx + i], leaf[j * nx + i - 1], leaf[j * nx + i]];
      if (a === d && b === c && a !== b && a >= 0 && b >= 0) saddles += 1;
    }
  }
  assert.ok(saddles > 20, `only ${saddles} saddles`);
  for (const level of [1, 2]) {
    for (const [r, rings] of T.levels[level].fills) {
      let a = 0;
      for (const p of rings) for (let q = 0; q < p.length; q += 2) a += p[q] * p[(q + 3) % p.length] - p[(q + 2) % p.length] * p[q + 1];
      assert.ok(Math.abs(a / 2 - T.levels[level].area.get(r)) < 1e-4 * T.levels[level].area.get(r), `level ${level} region ${r}: ${a / 2} vs ${T.levels[level].area.get(r)}`);
    }
  }
  // Every subject is in its own region, and each level-2 region has pieces and holes counted.
  for (let i = 0; i < x.length; i += 1) assert.equal(T.regionAt(2, x[i], y[i]), region[i]);
  assert.ok(T.levels[2].pieces.get(11) > 1 && T.levels[2].pieces.get(12) > 1);
});
