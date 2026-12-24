// Territories: the map plane cut into regions the way a political map is cut into countries,
// states and counties. Every piece of land near a subject belongs to exactly one fine region, and a
// coarser region's territory is, by construction, exactly the union of its children's: a cell of
// the plane takes the whole chain of regions (broad, middle, fine) of the one subject it is given
// to, so a border between two broad regions is always also a border between two fine ones. Land
// ends at a coastline, where the subjects thin out, so empty sea is never claimed.
//
// How (all in map units, on a raster over the map's bounds):
//   1. the coast: a Gaussian density of every placed subject, cut at the height an isolated subject
//      has `coastRadius` away from itself; every subject's own cell is land whatever the density;
//   2. every land cell is given a subject: the nearest one (`mode: 'nearest'`, a Voronoi diagram, so
//      every dot sits in its own region's territory), or by a kernel vote taken level by level from
//      the broadest down (`mode: 'vote'`: smoother territories, fewer enclaves, but a stray dot can
//      sit in a neighbour's territory);
//   3. the borders: the raster edges between cells of different leaves (a leaf is the whole chain of
//      regions), cut into chains at the corners where three or more meet. Each chain has one pair
//      of leaves on its two sides all along, so it is a border at every level where their regions
//      differ ("rank": the broadest such level; 0 for the coast). Each chain is smoothed once
//      (Taubin, ends fixed, so it neither shrinks nor comes loose from its junctions) and simplified;
//   4. the fills: every region's outline is traced on the raster, at every level, through the same
//      smoothed corners, so a fill's edge lies exactly on the drawn borders.
// Pure: no DOM and no Node.

/**
 * @param {object} map   what `prepare()` gives per map: `x`, `y` (null when unplaced) and `region`
 *   (the finest region id) per subject index, `regions` [{id, level, parent}], `levels` [{level}].
 *   `regionById` is used when present.
 * @param {object} [o]
 * @param {'nearest'|'vote'} [o.mode='nearest']
 * @param {number} [o.cell]        raster cell, map units (default spacing / 3, at most ~600k cells)
 * @param {number} [o.coastRadius] land radius around a lone subject (default 2 × spacing)
 * @param {number} [o.coastSigma]  smoothing of the coast's density (default 1.5 × spacing)
 * @param {number} [o.voteSigma]   the vote's kernel (default 1.5 × spacing)
 * @param {number} [o.smooth]      how far borders are smoothed, map units (default 0.5 × spacing)
 * @param {number} [o.tolerance]   simplification tolerance, map units (default cell / 4)
 * `spacing` is the median distance from a subject to its nearest neighbour.
 */
export function territories(map, o = {}) {
  const t0 = now();
  const levels = map.levels.map((l) => l.level).sort((a, b) => a - b);
  const nL = levels.length;
  const byId = map.regionById ?? new Map(map.regions.map((r) => [r.id, r]));

  // ---- Subjects and their leaves ------------------------------------------------------------------
  const px = []; const py = []; const subj = []; const leafOf = [];
  const leafKey = new Map();
  const leafRegion = [];        // leaf * nL + level index → region id (-1: none at that level)
  for (let i = 0; i < map.x.length; i += 1) {
    if (map.x[i] === null || map.x[i] === undefined || map.y[i] === null || map.y[i] === undefined) continue;
    const chain = new Array(nL).fill(-1);
    let r = byId.get(map.region?.[i]);
    while (r) {
      const li = levels.indexOf(r.level);
      if (li >= 0) chain[li] = r.id;
      r = r.parent === null || r.parent === undefined ? null : byId.get(r.parent);
    }
    const key = chain.join(',');
    let leaf = leafKey.get(key);
    if (leaf === undefined) { leaf = leafKey.size; leafKey.set(key, leaf); leafRegion.push(...chain); }
    px.push(map.x[i]); py.push(map.y[i]); subj.push(i); leafOf.push(leaf);
  }
  const N = px.length;
  const nLeaves = leafKey.size;
  const X = Float64Array.from(px); const Y = Float64Array.from(py);
  const leaf = Int32Array.from(leafOf);
  if (!N) return empty(levels);

  // ---- Scale -----------------------------------------------------------------------------------------
  let bx0 = Infinity; let by0 = Infinity; let bx1 = -Infinity; let by1 = -Infinity;
  for (let k = 0; k < N; k += 1) { bx0 = Math.min(bx0, X[k]); bx1 = Math.max(bx1, X[k]); by0 = Math.min(by0, Y[k]); by1 = Math.max(by1, Y[k]); }
  const extent = Math.max(bx1 - bx0, by1 - by0, 1e-9);
  const spacing = o.spacing ?? medianSpacing(X, Y, extent);
  const coastRadius = o.coastRadius ?? 2 * spacing;
  const coastSigma = o.coastSigma ?? 1.5 * spacing;
  const voteSigma = o.voteSigma ?? 1.5 * spacing;
  const smooth = o.smooth ?? 0.5 * spacing;
  const margin = coastRadius + 3 * coastSigma;
  let cell = o.cell ?? spacing / 3;
  const maxCells = o.maxCells ?? 600000;
  while (((bx1 - bx0 + 2 * margin) / cell + 3) * ((by1 - by0 + 2 * margin) / cell + 3) > maxCells) cell *= 1.1;
  const tolerance = o.tolerance ?? cell / 4;
  const x0 = bx0 - margin - cell; const y0 = by0 - margin - cell;
  const nx = Math.ceil((bx1 + margin + cell - x0) / cell);
  const ny = Math.ceil((by1 + margin + cell - y0) / cell);
  const nCells = nx * ny;

  // ---- 1. Land -----------------------------------------------------------------------------------------
  const dens = new Float32Array(nCells);
  for (let k = 0; k < N; k += 1) {
    const u = (X[k] - x0) / cell - 0.5; const v = (Y[k] - y0) / cell - 0.5;
    const i = Math.floor(u); const j = Math.floor(v); const fu = u - i; const fv = v - j;
    dens[j * nx + i] += (1 - fu) * (1 - fv); dens[j * nx + i + 1] += fu * (1 - fv);
    dens[(j + 1) * nx + i] += (1 - fu) * fv; dens[(j + 1) * nx + i + 1] += fu * fv;
  }
  blur(dens, nx, ny, coastSigma / cell);
  const tau = Math.exp(-0.5 * (coastRadius / coastSigma) ** 2);
  const land = new Uint8Array(nCells);
  for (let c = 0; c < nCells; c += 1) land[c] = dens[c] >= tau ? 1 : 0;
  for (let k = 0; k < N; k += 1) land[Math.floor((Y[k] - y0) / cell) * nx + Math.floor((X[k] - x0) / cell)] = 1;
  const tLand = now();

  // ---- 2. Every land cell's subject, and so its leaf ------------------------------------------------
  const B = buckets(X, Y, Math.max(2 * spacing, cell));
  const owner = new Int32Array(nCells).fill(-1);    // index into the placed subjects
  const mode = o.mode === 'vote' ? 'vote' : 'nearest';
  if (mode === 'nearest') {
    for (let j = 0; j < ny; j += 1) {
      const cy = y0 + (j + 0.5) * cell;
      for (let i = 0; i < nx; i += 1) if (land[j * nx + i]) owner[j * nx + i] = nearest(B, X, Y, x0 + (i + 0.5) * cell, cy);
    }
  } else {
    vote(B, X, Y, leaf, leafRegion, nL, nLeaves, voteSigma, land, owner, nx, ny, x0, y0, cell);
  }
  const lab = new Int32Array(nCells).fill(-1);      // the leaf of each cell, -1 at sea
  for (let c = 0; c < nCells; c += 1) if (owner[c] >= 0) lab[c] = leaf[owner[c]];
  const tAssign = now();

  // ---- 3. Border chains ------------------------------------------------------------------------------
  const NX = nx + 1; const NY = ny + 1; const nCorners = NX * NY;
  const L = (i, j) => (i < 0 || j < 0 || i >= nx || j >= ny ? -1 : lab[j * nx + i]);
  // Edge ids: corner * 2 (east, along y = j) and corner * 2 + 1 (south, along x = i).
  const bnd = new Uint8Array(nCorners * 2);
  const deg = new Uint8Array(nCorners);
  for (let j = 0; j < NY; j += 1) {
    for (let i = 0; i < NX; i += 1) {
      const c = j * NX + i;
      if (i < nx && L(i, j - 1) !== L(i, j)) { bnd[c * 2] = 1; deg[c] += 1; deg[c + 1] += 1; }
      if (j < ny && L(i - 1, j) !== L(i, j)) { bnd[c * 2 + 1] = 1; deg[c] += 1; deg[c + NX] += 1; }
    }
  }
  // The boundary edges at a corner: [edge id, the corner at its other end].
  const around = (c, out) => {
    let n = 0;
    if (bnd[c * 2]) { out[n++] = c * 2; out[n++] = c + 1; }
    if (bnd[c * 2 + 1]) { out[n++] = c * 2 + 1; out[n++] = c + NX; }
    if (c % NX > 0 && bnd[(c - 1) * 2]) { out[n++] = (c - 1) * 2; out[n++] = c - 1; }
    if (c >= NX && bnd[(c - NX) * 2 + 1]) { out[n++] = (c - NX) * 2 + 1; out[n++] = c - NX; }
    return n;
  };
  const sides = (e) => {
    const c = e >> 1; const i = c % NX; const j = (c - i) / NX;
    return e & 1 ? [L(i - 1, j), L(i, j)] : [L(i, j - 1), L(i, j)];
  };
  const used = new Uint8Array(nCorners * 2);
  const chainCorners = [];      // flat corner indices
  const chainStart = [0];
  const chainA = []; const chainB = []; const chainClosed = [];
  const buf = new Int32Array(8);
  const walk = (c, e, next, closed) => {
    const [a, b] = sides(e);
    chainCorners.push(c);
    let cur = c; let edge = e; let nxt = next;
    for (;;) {
      used[edge] = 1;
      chainCorners.push(nxt);
      cur = nxt;
      if (deg[cur] !== 2 || (closed && cur === c)) break;
      const n = around(cur, buf);
      let found = false;
      for (let q = 0; q < n; q += 2) if (!used[buf[q]]) { edge = buf[q]; nxt = buf[q + 1]; found = true; break; }
      if (!found) break;
    }
    chainStart.push(chainCorners.length);
    chainA.push(Math.min(a, b)); chainB.push(Math.max(a, b)); chainClosed.push(closed && cur === c);
  };
  for (let c = 0; c < nCorners; c += 1) {
    if (deg[c] === 0 || deg[c] === 2) continue;
    const n = around(c, buf);
    const list = Array.from(buf.subarray(0, n));
    for (let q = 0; q < n; q += 2) if (!used[list[q]]) walk(c, list[q], list[q + 1], false);
  }
  for (let c = 0; c < nCorners; c += 1) {    // loops with no junction: an island, an enclave
    if (deg[c] !== 2) continue;
    const n = around(c, buf);
    if (!used[buf[0]]) walk(c, buf[0], buf[1], true);
    else if (n > 2 && !used[buf[2]]) walk(c, buf[2], buf[3], true);
  }
  const nChains = chainA.length;
  const rank = new Int8Array(nChains);
  for (let k = 0; k < nChains; k += 1) {
    const a = chainA[k]; const b = chainB[k];
    if (a < 0) { rank[k] = 0; continue; }
    let li = 0;
    while (li < nL && leafRegion[a * nL + li] === leafRegion[b * nL + li]) li += 1;
    rank[k] = levels[Math.min(li, nL - 1)];
  }

  // Smoothing and simplification, once per chain: every corner a border passes belongs to one chain
  // (or is a junction, fixed), so every level's borders and fills pass through the same points.
  const sx = new Float64Array(nCorners); const sy = new Float64Array(nCorners);
  const keep = new Uint8Array(nCorners);
  const iters = Math.max(0, Math.round(2 * (smooth / cell) ** 2));
  const chainPts = new Array(nChains);
  for (let k = 0; k < nChains; k += 1) {
    const s = chainStart[k]; const e = chainStart[k + 1];
    const closed = chainClosed[k];
    const n = closed ? e - s - 1 : e - s;          // a loop's last corner repeats its first
    const cx = new Float64Array(n); const cy = new Float64Array(n);
    for (let q = 0; q < n; q += 1) { const c = chainCorners[s + q]; cx[q] = x0 + (c % NX) * cell; cy[q] = y0 + Math.floor(c / NX) * cell; }
    taubin(cx, cy, closed, iters);
    for (let q = 0; q < n; q += 1) { const c = chainCorners[s + q]; sx[c] = cx[q]; sy[c] = cy[q]; }
    const kept = simplify(cx, cy, closed, tolerance);
    const pts = new Float32Array(2 * (kept.length + (closed ? 1 : 0)));
    kept.forEach((q, m) => { keep[chainCorners[s + q]] = 1; pts[2 * m] = cx[q]; pts[2 * m + 1] = cy[q]; });
    if (closed) { pts[pts.length - 2] = pts[0]; pts[pts.length - 1] = pts[1]; }
    chainPts[k] = pts;
  }
  const tBorders = now();

  // ---- 4. Per level: borders and fills -------------------------------------------------------------
  const out = {};
  const leafAt = levels.map((_, li) => Int32Array.from({ length: nLeaves }, (_, f) => leafRegion[f * nL + li]));
  for (let li = 0; li < nL; li += 1) {
    const level = levels[li];
    const chains = [];
    for (let k = 0; k < nChains; k += 1) if (rank[k] > 0 && rank[k] <= level) chains.push(k);
    const lines = chains.map((k) => chainPts[k]);
    const regLab = new Int32Array(nCells);
    for (let c = 0; c < nCells; c += 1) regLab[c] = lab[c] < 0 ? -1 : leafAt[li][lab[c]];
    const { rings, area, pieces, holes } = traceFills(regLab, nx, ny, sx, sy, keep, cell);
    out[level] = { level, chains: Int32Array.from(chains), lines, segs: toSegments(lines), fills: rings, area, pieces, holes };
  }
  const coastChains = [];
  for (let k = 0; k < nChains; k += 1) if (rank[k] === 0) coastChains.push(k);
  const coastLines = coastChains.map((k) => chainPts[k]);
  const tEnd = now();

  return {
    mode, levels: out, spacing, cell,
    coast: { chains: Int32Array.from(coastChains), lines: coastLines, segs: toSegments(coastLines) },
    chains: chainPts.map((pts, k) => ({ pts, rank: rank[k], closed: chainClosed[k], a: chainA[k], b: chainB[k] })),
    raster: { x0, y0, cell, nx, ny, leaf: lab, owner, subject: Int32Array.from(subj), leafRegion: Int32Array.from(leafRegion), levels },
    regionAt(level, x, y) {
      const li = levels.indexOf(level);
      const i = Math.floor((x - x0) / cell); const j = Math.floor((y - y0) / cell);
      if (li < 0 || i < 0 || j < 0 || i >= nx || j >= ny || lab[j * nx + i] < 0) return null;
      const r = leafRegion[lab[j * nx + i] * nL + li];
      return r < 0 ? null : r;
    },
    ms: { land: tLand - t0, assign: tAssign - tLand, borders: tBorders - tAssign, fills: tEnd - tBorders, total: tEnd - t0 },
  };
}

/** Polylines [x, y, x, y, ...] as flat segments [x1, y1, x2, y2, ...]. */
export function toSegments(lines) {
  let n = 0;
  for (const l of lines) n += Math.max(0, l.length / 2 - 1);
  const out = new Float32Array(4 * n);
  let m = 0;
  for (const l of lines) for (let q = 0; q + 3 < l.length; q += 2) { out[m++] = l[q]; out[m++] = l[q + 1]; out[m++] = l[q + 2]; out[m++] = l[q + 3]; }
  return out;
}

/**
 * Add rings (or polylines) to anything with moveTo/lineTo/closePath: a canvas context or a Path2D,
 * through an optional transform `(x, y) => [px, py]`. Fill with either rule: holes wind the other way.
 */
export function traceRings(target, rings, f = null, close = true) {
  for (const r of rings) {
    for (let q = 0; q < r.length; q += 2) {
      const x = f ? f(r[q], r[q + 1]) : null;
      if (q === 0) (x ? target.moveTo(x[0], x[1]) : target.moveTo(r[0], r[1]));
      else (x ? target.lineTo(x[0], x[1]) : target.lineTo(r[q], r[q + 1]));
    }
    if (close) target.closePath();
  }
}

// ---------------------------------------------------------------------------------------------------

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

function empty(levels) {
  const out = {};
  for (const level of levels) out[level] = { level, chains: new Int32Array(0), lines: [], segs: new Float32Array(0), fills: new Map(), area: new Map(), pieces: new Map(), holes: new Map() };
  return { mode: 'nearest', levels: out, spacing: 0, cell: 0, coast: { chains: new Int32Array(0), lines: [], segs: new Float32Array(0) }, chains: [], raster: null, regionAt: () => null, ms: { total: 0 } };
}

function medianSpacing(X, Y, extent) {
  const B = buckets(X, Y, extent / Math.sqrt(X.length) * 2);
  const d = new Float64Array(X.length);
  for (let k = 0; k < X.length; k += 1) {
    const q = nearest(B, X, Y, X[k], Y[k], k);
    d[k] = q < 0 ? extent : Math.hypot(X[q] - X[k], Y[q] - Y[k]);
  }
  d.sort();
  return d[Math.floor((d.length - 1) / 2)] || extent / 10;
}

/** Points by square bucket, compressed rows. */
function buckets(X, Y, size) {
  let x0 = Infinity; let y0 = Infinity; let x1 = -Infinity; let y1 = -Infinity;
  for (let k = 0; k < X.length; k += 1) { x0 = Math.min(x0, X[k]); x1 = Math.max(x1, X[k]); y0 = Math.min(y0, Y[k]); y1 = Math.max(y1, Y[k]); }
  const bw = Math.floor((x1 - x0) / size) + 1; const bh = Math.floor((y1 - y0) / size) + 1;
  const start = new Int32Array(bw * bh + 1);
  const at = new Int32Array(X.length);
  for (let k = 0; k < X.length; k += 1) { at[k] = Math.floor((Y[k] - y0) / size) * bw + Math.floor((X[k] - x0) / size); start[at[k] + 1] += 1; }
  for (let b = 0; b < bw * bh; b += 1) start[b + 1] += start[b];
  const fill = start.slice(0, -1);
  const items = new Int32Array(X.length);
  for (let k = 0; k < X.length; k += 1) items[fill[at[k]]++] = k;
  return { x0, y0, size, bw, bh, start, items };
}

/** The nearest point to (x, y), rings of buckets outwards until none can be nearer. */
function nearest(B, X, Y, x, y, skip = -1) {
  const bx = Math.floor((x - B.x0) / B.size); const by = Math.floor((y - B.y0) / B.size);
  let best = -1; let bd = Infinity;
  const maxR = Math.max(B.bw, B.bh) + Math.abs(bx) + Math.abs(by);
  for (let r = 0; r <= maxR; r += 1) {
    for (let j = by - r; j <= by + r; j += 1) {
      if (j < 0 || j >= B.bh) continue;
      const edge = j === by - r || j === by + r;
      for (let i = bx - r; i <= bx + r; i += edge ? 1 : 2 * r) {
        if (i >= 0 && i < B.bw) {
          const b = j * B.bw + i;
          for (let q = B.start[b]; q < B.start[b + 1]; q += 1) {
            const k = B.items[q];
            if (k === skip) continue;
            const d = (X[k] - x) ** 2 + (Y[k] - y) ** 2;
            if (d < bd || (d === bd && k < best)) { bd = d; best = k; }
          }
        }
        if (r === 0) break;
      }
    }
    // Anything in ring r + 1 is at least r bucket-widths away.
    if (best >= 0 && Math.sqrt(bd) <= r * B.size) break;
  }
  return best;
}

/**
 * The vote: every subject within 3σ weighs in with a Gaussian of its distance; the broadest level's
 * region with the most weight wins, then the heaviest of its children, and so on down, so the leaf
 * chosen always nests. A cell no subject reaches goes to its nearest.
 */
function vote(B, X, Y, leaf, leafRegion, nL, nLeaves, sigma, land, owner, nx, ny, x0, y0, cell) {
  const reach2 = 9 * sigma * sigma;
  const LUT = 1024;
  const lut = new Float64Array(LUT + 1);
  for (let q = 0; q <= LUT; q += 1) lut[q] = Math.exp(-0.5 * 9 * (q / LUT));
  const w = new Float64Array(nLeaves);
  const best = new Int32Array(nLeaves).fill(-1);   // per leaf, its nearest voter in this cell
  const bestD = new Float64Array(nLeaves);
  const touched = [];
  const rr = Math.ceil(Math.sqrt(reach2) / B.size);
  const sums = new Map();
  for (let j = 0; j < ny; j += 1) {
    const y = y0 + (j + 0.5) * cell;
    for (let i = 0; i < nx; i += 1) {
      const c = j * nx + i;
      if (!land[c]) continue;
      const x = x0 + (i + 0.5) * cell;
      const bx = Math.floor((x - B.x0) / B.size); const by = Math.floor((y - B.y0) / B.size);
      for (let bj = Math.max(0, by - rr); bj <= Math.min(B.bh - 1, by + rr); bj += 1) {
        for (let bi = Math.max(0, bx - rr); bi <= Math.min(B.bw - 1, bx + rr); bi += 1) {
          const b = bj * B.bw + bi;
          for (let q = B.start[b]; q < B.start[b + 1]; q += 1) {
            const k = B.items[q];
            const d = (X[k] - x) ** 2 + (Y[k] - y) ** 2;
            if (d >= reach2) continue;
            const f = leaf[k];
            if (best[f] < 0) { touched.push(f); w[f] = 0; best[f] = k; bestD[f] = d; }
            else if (d < bestD[f]) { best[f] = k; bestD[f] = d; }
            w[f] += lut[Math.round((d / reach2) * LUT)];
          }
        }
      }
      if (!touched.length) { owner[c] = nearest(B, X, Y, x, y); continue; }
      let alive = touched;
      for (let li = 0; li < nL && alive.length > 1; li += 1) {
        sums.clear();
        for (const f of alive) { const r = leafRegion[f * nL + li]; sums.set(r, (sums.get(r) ?? 0) + w[f]); }
        let win = null; let ww = -1;
        for (const [r, s] of sums) if (s > ww || (s === ww && r < win)) { ww = s; win = r; }
        alive = alive.filter((f) => leafRegion[f * nL + li] === win);
      }
      owner[c] = best[alive[0]];
      for (const f of touched) best[f] = -1;
      touched.length = 0;
    }
  }
}

/** Separable Gaussian blur in place, σ in cells, unnormalised (a lone unit spike keeps height 1). */
function blur(a, nx, ny, s) {
  const r = Math.max(1, Math.ceil(3 * s));
  const k = new Float32Array(2 * r + 1);
  for (let q = -r; q <= r; q += 1) k[q + r] = Math.exp(-0.5 * (q / s) ** 2);
  const tmp = new Float32Array(a.length);
  for (let j = 0; j < ny; j += 1) {
    const row = j * nx;
    for (let i = 0; i < nx; i += 1) {
      const v = a[row + i];
      if (!v) continue;
      for (let q = Math.max(-r, -i); q <= Math.min(r, nx - 1 - i); q += 1) tmp[row + i + q] += v * k[q + r];
    }
  }
  a.fill(0);
  for (let j = 0; j < ny; j += 1) {
    for (let i = 0; i < nx; i += 1) {
      const v = tmp[j * nx + i];
      if (!v) continue;
      for (let q = Math.max(-r, -j); q <= Math.min(r, ny - 1 - j); q += 1) a[(j + q) * nx + i] += v * k[q + r];
    }
  }
}

/** Taubin λ|μ smoothing: removes the raster's staircase without shrinking loops. Ends stay put. */
function taubin(x, y, closed, iters) {
  const n = x.length;
  if (n < 3) return;
  const tx = new Float64Array(n); const ty = new Float64Array(n);
  for (let it = 0; it < 2 * iters; it += 1) {
    const f = it % 2 ? -0.53 : 0.5;
    for (let q = 0; q < n; q += 1) {
      if (!closed && (q === 0 || q === n - 1)) { tx[q] = x[q]; ty[q] = y[q]; continue; }
      const a = q === 0 ? n - 1 : q - 1; const b = q === n - 1 ? 0 : q + 1;
      tx[q] = x[q] + f * ((x[a] + x[b]) / 2 - x[q]);
      ty[q] = y[q] + f * ((y[a] + y[b]) / 2 - y[q]);
    }
    x.set(tx); y.set(ty);
  }
}

/** Douglas–Peucker: the indices kept. A loop keeps its first point and the one farthest from it. */
function simplify(x, y, closed, tol) {
  const n = x.length;
  const keep = new Uint8Array(n);
  keep[0] = 1;
  const stack = [];
  if (closed) {
    let far = 0; let fd = -1;
    for (let q = 1; q < n; q += 1) { const d = (x[q] - x[0]) ** 2 + (y[q] - y[0]) ** 2; if (d > fd) { fd = d; far = q; } }
    keep[far] = 1;
    stack.push([0, far], [far, n]);          // n stands for the first point again
  } else {
    keep[n - 1] = 1;
    stack.push([0, n - 1]);
  }
  const tol2 = tol * tol;
  while (stack.length) {
    const [a, b] = stack.pop();
    if (b - a < 2) continue;
    const bx = x[b % n]; const by = y[b % n];
    const dx = bx - x[a]; const dy = by - y[a];
    const len2 = dx * dx + dy * dy;
    let far = -1; let fd = tol2;
    for (let q = a + 1; q < b; q += 1) {
      let d;
      if (len2 === 0) d = (x[q] - x[a]) ** 2 + (y[q] - y[a]) ** 2;
      else {
        const t = Math.max(0, Math.min(1, ((x[q] - x[a]) * dx + (y[q] - y[a]) * dy) / len2));
        d = (x[a] + t * dx - x[q]) ** 2 + (y[a] + t * dy - y[q]) ** 2;
      }
      if (d > fd) { fd = d; far = q; }
    }
    if (far >= 0) { keep[far] = 1; stack.push([a, far], [far, b]); }
  }
  const out = [];
  for (let q = 0; q < n; q += 1) if (keep[q]) out.push(q);
  return out;
}

/**
 * Every region's outline on a label raster (-1 at sea), region on the right of travel in screen
 * orientation (y down); outer rings and holes wind opposite ways. Traced through every raster corner,
 * written through the kept ones at their smoothed places. Pieces and holes are counted on the raw
 * raster rings (exact), area in map units².
 */
function traceFills(lab, nx, ny, sx, sy, keep, cell) {
  const NX = nx + 1;
  const L = (i, j) => (i < 0 || j < 0 || i >= nx || j >= ny ? -1 : lab[j * nx + i]);
  // An edge leaving corner (i, j) in direction d with region R on its right:
  // 0 → +x: below (i, j) is R, above (i, j-1) is not; 1 → +y: left (i-1, j) is R, right (i, j) is not;
  // 2 → -x: above (i-1, j-1) is R, below (i-1, j) is not; 3 → -y: right (i, j-1) is R, left (i-1, j-1) is not.
  const out = (i, j, d, R) => {
    if (d === 0) return L(i, j) === R && L(i, j - 1) !== R;
    if (d === 1) return L(i - 1, j) === R && L(i, j) !== R;
    if (d === 2) return L(i - 1, j - 1) === R && L(i - 1, j) !== R;
    return L(i, j - 1) === R && L(i - 1, j - 1) !== R;
  };
  const DI = [1, 0, -1, 0]; const DJ = [0, 1, 0, -1];
  const seen = new Uint8Array(NX * (ny + 1) * 4);
  const rings = new Map(); const area = new Map(); const pieces = new Map(); const holes = new Map();
  for (let c = 0; c < nx * ny; c += 1) if (lab[c] >= 0) area.set(lab[c], (area.get(lab[c]) ?? 0) + cell * cell);
  for (let j = 0; j < ny; j += 1) {
    for (let i = 0; i < nx; i += 1) {
      const R = lab[j * nx + i];
      if (R < 0 || L(i, j - 1) === R) continue;
      // The top edge of a cell whose upper neighbour differs: a ring starts at corner (i, j) going +x.
      if (seen[(j * NX + i) * 4]) continue;
      const corners = [];
      let ci = i; let cj = j; let d = 0; let twice = 0;
      for (;;) {
        seen[(cj * NX + ci) * 4 + d] = 1;
        corners.push(cj * NX + ci);
        twice += ci * DJ[d] - DI[d] * cj;        // shoelace on the raster corners
        ci += DI[d]; cj += DJ[d];
        // The tightest turn first (right, around the same cell), then straight, then left.
        const r = (d + 1) % 4; const l = (d + 3) % 4;
        d = out(ci, cj, r, R) ? r : out(ci, cj, d, R) ? d : l;
        // Done when back on the first edge: a ring can pass its first corner once before, at a saddle.
        if (ci === i && cj === j && d === 0) break;
      }
      let use = corners.filter((c) => keep[c]);
      if (use.length < 3) use = corners;
      const pts = new Float32Array(2 * use.length);
      use.forEach((c, m) => { pts[2 * m] = sx[c]; pts[2 * m + 1] = sy[c]; });
      // With the region on the right (y down), an outer ring has a positive shoelace sum, a hole negative.
      const outer = twice > 0;
      (rings.get(R) ?? rings.set(R, []).get(R)).push(pts);
      if (outer) pieces.set(R, (pieces.get(R) ?? 0) + 1); else holes.set(R, (holes.get(R) ?? 0) + 1);
    }
  }
  return { rings, area, pieces, holes };
}
