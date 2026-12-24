// The land and the weather (prototype, David 2026-10-04): the map's ground is a fixed relief of
// crowded English, shaded like a topographic map in one quiet tone; the learner's mistakes are the
// weather over it, the only colour, and they move with time.
//
// - **Land**: each subject's crowding among every subject (how many subjects' primary English is
//   within cosine 0.8 of its own: the sink's crowd lists), smoothed into a surface by a kernel
//   *average* of nearby subjects' values (not their density, which is t-SNE's packing), then lit
//   from the upper left. Where the subjects thin out the land ends. It moves only when WaniKani's
//   content does, so it is computed once per terrain and map.
// - **Weather**: wrong answers (clean recall) weighted by their age at the playhead, smoothed into
//   an intensity: one error at a point counts 1 there. Drawn as clouds (the isobars and the hex
//   grid were tried and dropped, David 2026-10-05). No weather where nothing was answered in the window (no coverage), so a quiet place
//   is not mistaken for an easy one.
// - **Windows**: the last 1, 3, 7 or 30 days; or at each item's SRS pace (half after the interval
//   of its current stage, so an error on a Master item lingers longer than one on an Apprentice
//   item). The same window drives the glow and the arrows (views/map.js).
//
// Pure computation and offscreen canvases; no state of the page.

const GRID = 440;               // cells across the longer side of the map (and its margin)
const LAND_H = 0.048;           // the land's smoothing, map units: hills, not every subject
const RELIEF = 20;              // how strongly slopes lighten or darken, in % lightness at full slope
const HEIGHT = 5;               // how much lighter the highest ground is than the lowest's darker, in % lightness
const WEATHER_H = 0.065;        // the weather's smoothing, map units: wide enough that nearby errors make one system
const LIGHT = (() => { const v = [-1, -1, 1.5]; const n = Math.hypot(...v); return v.map((x) => x / n); })();
// The SRS stages' intervals in days (WaniKani's: 4 h, 8 h, 1 d, 2 d, 1 w, 2 w, ~1 month, ~4 months).
const SRS_DAYS = [1, 0.17, 0.33, 1, 2, 7, 14, 30, 120, 120];

const WIND_H = 0.035;           // how far a confusion's current spreads either side of its line
const WIND_END = 0.0005;        // and how far past its two items: next to nothing, so it stops at them

// One window for everything the map shows of the answers (David, 2026-10-04): the last 1, 3, 7 or
// 30 days to the playhead, or each item at its SRS pace.
export const WINDOWS = { 1: '1 day', 3: '3 days', 7: '7 days', 30: '30 days', srs: 'SRS pace' };
// SRS pace's falloff (David, 2026-10-04: "make the falloff configurable"): what each later correct
// review leaves of a mistake, and over how long time fades it.
export const FALLS = { leech: 'leech ÷ (1 + n)^1.5', 0.75: 'keeps ¾', 0.5: 'keeps ½', 0.25: 'keeps ¼' };
export const FADES = { 0: 'never', 1: 'its SRS interval', 2: 'twice its interval' };

/**
 * The window's weights, as two functions of an answer's (day, subject, axis) at the playhead:
 * `wrong`, how much a wrong answer counts; `seen`, how much any answer counts towards coverage.
 *
 * Days windows: 1 inside the last `win` days, else 0. SRS pace: a mistake starts at 1 and
 * - each correct review of the item on that axis on a later day (not the same session's retry)
 *   leaves `fall` of it: on the leech curve, 1 / (1 + n)^1.5 after n of them (the fork's leech
 *   score, incorrect / streak^1.5, for one mistake); or ¾, ½ or ¼ each;
 * - time halves it over `fade` times the SRS interval of the stage the review left the item at
 *   (after a mistake, the stage it dropped to: when WaniKani brings it back), or never.
 * Another wrong answer is a new mistake at full strength, so a leech keeps its weight.
 */
export function weigher(M, { win, playhead, fall = 'leech', fade = '1' }) {
  const t = dayMs(playhead);
  const ageOf = (day) => (t - dayMs(day)) / 864e5;
  if (win !== 'srs') {
    const inside = (day) => (day <= playhead && ageOf(day) < Number(win) ? 1 : 0);
    return { key: win, wrong: inside, seen: inside };
  }
  const corrects = new Map();
  for (const a of M.answers) {
    if (a.ctx !== 'normal' || a.o !== 'ok' || a.day > playhead) continue;
    const k = `${a.s}|${a.ax}`;
    (corrects.get(k) ?? corrects.set(k, []).get(k)).push([a.day, a.n]);
  }
  const laterCorrect = (id, ax, day) => { let n = 0; for (const [d, k] of corrects.get(`${id}|${ax}`) ?? []) if (d > day) n += k; return n; };
  // The stage the mistake's review left the item at: its encounter's, when known; else the day's lowest.
  const stageAfter = (id, day, enc) => {
    if (enc && M.encStage?.[enc] !== undefined) return M.encStage[enc];
    for (const [d, st] of M.stages?.[id] ?? []) if (d >= day) return st;
    return M.item(id)?.st ?? 0;
  };
  const keep = fall === 'leech' ? (n) => (1 + n) ** -1.5 : (n) => Number(fall) ** n;
  const timeOf = (id, day, enc) => (fade === '0' ? 1 : 0.5 ** (ageOf(day) / (Math.max(0.17, SRS_DAYS[stageAfter(id, day, enc)] ?? 7) * Number(fade))));
  return {
    key: `srs|${fall}|${fade}`,
    wrong: (day, id, ax, enc) => (day > playhead ? 0 : keep(laterCorrect(id, ax, day)) * timeOf(id, day, enc)),
    // Coverage: anything answered in the last 30 days, so the weather's "no data" mask still means it.
    seen: (day) => (day <= playhead && ageOf(day) < 30 ? 1 : 0),
  };
}

const landCache = new Map();
const weatherCache = new Map();

function geometry(map) {
  let x0 = Infinity; let x1 = -Infinity; let y0 = Infinity; let y1 = -Infinity;
  for (let i = 0; i < map.x.length; i += 1) {
    if (map.x[i] === null) continue;
    x0 = Math.min(x0, map.x[i]); x1 = Math.max(x1, map.x[i]); y0 = Math.min(y0, map.y[i]); y1 = Math.max(y1, map.y[i]);
  }
  const m = 0.45; // room for the land to fall away past the last subjects
  x0 -= m; y0 -= m; x1 += m; y1 += m;
  const cell = Math.max(x1 - x0, y1 - y0) / GRID;
  return { x0, y0, cell, nx: Math.ceil((x1 - x0) / cell), ny: Math.ceil((y1 - y0) / cell) };
}

/** Kernel sums over the grid: Σ k·v and Σ k for points [x, y, v, w], out to `cut` kernel widths. */
function splat(g, pts, h, cut = 3) {
  const { x0, y0, cell, nx, ny } = g;
  const sum = new Float64Array((nx + 1) * (ny + 1));
  const wts = new Float64Array((nx + 1) * (ny + 1));
  const reach = Math.ceil((cut * h) / cell);
  for (const [x, y, v, w] of pts) {
    const gx = Math.round((x - x0) / cell);
    const gy = Math.round((y - y0) / cell);
    for (let j = Math.max(0, gy - reach); j <= Math.min(ny, gy + reach); j += 1) {
      const dy = y0 + j * cell - y;
      for (let i = Math.max(0, gx - reach); i <= Math.min(nx, gx + reach); i += 1) {
        const dx = x0 + i * cell - x;
        const k = w * Math.exp(-(dx * dx + dy * dy) / (2 * h * h));
        sum[j * (nx + 1) + i] += k * v;
        wts[j * (nx + 1) + i] += k;
      }
    }
  }
  return { sum, wts };
}

/**
 * A wide kernel's sums on the fine grid, computed on a grid `factor` times coarser and read back
 * bilinearly: out to 4.5 kernel widths, so the cut-off leaves no straight steps where only the
 * kernels' tails reach (the far margin), and cheap enough to do so.
 */
function smoothWide(g, pts, h, factor) {
  const c = { x0: g.x0, y0: g.y0, cell: g.cell * factor, nx: Math.ceil(g.nx / factor) + 1, ny: Math.ceil(g.ny / factor) + 1 };
  const coarse = splat(c, pts, h, 4.5);
  const W = g.nx + 1; const CW = c.nx + 1;
  const sum = new Float64Array(W * (g.ny + 1));
  const wts = new Float64Array(W * (g.ny + 1));
  for (let j = 0; j <= g.ny; j += 1) {
    const fy = j / factor; const j0 = Math.min(c.ny - 1, Math.floor(fy)); const ty = fy - j0;
    for (let i = 0; i <= g.nx; i += 1) {
      const fx = i / factor; const i0 = Math.min(c.nx - 1, Math.floor(fx)); const tx = fx - i0;
      const a = j0 * CW + i0; const k = j * W + i;
      for (const [src, dst] of [[coarse.sum, sum], [coarse.wts, wts]]) {
        dst[k] = (src[a] * (1 - tx) + src[a + 1] * tx) * (1 - ty) + (src[a + CW] * (1 - tx) + src[a + CW + 1] * tx) * ty;
      }
    }
  }
  return { sum, wts };
}

const canvasOf = (nx, ny) => { const c = document.createElement('canvas'); c.width = nx + 1; c.height = ny + 1; return c; };

/**
 * The land of one map: an image of the relief (grid cells as pixels), in map units. Flat ground is exactly the page's background (`panel`, [r, g, b]); only slopes lighten
 * or darken it, and the relief fades to flat towards the coast, so the land has no edge of its own.
 */
export function landFor(M, name, panel) {
  const key = `${M.atlasMeta.terrain}|${name}|${panel.join()}`;
  if (landCache.has(key)) return landCache.get(key);
  const map = M.maps[name];
  const g = geometry(map);
  const pts = [];
  for (const [id, i] of M.index) {
    if (map.x[i] === null) continue;
    pts.push([map.x[i], map.y[i], Math.log2(1 + (M.crowdAll[id] ?? 0)), 1]);
  }
  const { sum, wts } = splat(g, pts, LAND_H);
  const mean = pts.reduce((s, p) => s + p[2], 0) / Math.max(1, pts.length);
  const W = g.nx + 1;
  const z = new Float64Array(sum.length);
  // A whisker of the mean where nothing is near, so empty cells have a value; not enough to pull the
  // edge of the land down (or up) towards it, which drew a slope, and a lit rim, all round the coast.
  // Where few subjects are near (the coast), a handful would set the height and draw steep little
  // slopes; there it leans on the wider neighbourhood's average (2.5 times the smoothing), which
  // runs out to the coast the same way, so the land neither tilts nor rims at its edge.
  // Further out still, past the wider neighbourhood's reach, the widest one (5 times) carries the
  // height on, so the land stays level as it fades rather than drifting to the map's mean.
  const broad = smoothWide(g, pts, LAND_H * 2.5, 2);
  const wide = smoothWide(g, pts, LAND_H * 5, 4);
  for (let k = 0; k < z.length; k += 1) {
    const zw = (wide.sum[k] + 0.01 * mean) / (wide.wts[k] + 0.01);
    const zb = (broad.sum[k] + 1.5 * zw) / (broad.wts[k] + 1.5);
    z[k] = (sum[k] + 1.5 * zb) / (wts[k] + 1.5);
  }
  // Heights scaled between the 2nd and 98th percentile on land, so one crowd does not flatten the rest.
  const onLand = [];
  for (let k = 0; k < z.length; k += 1) if (wts[k] > 0.6) onLand.push(z[k]);
  onLand.sort((a, b) => a - b);
  const lo = onLand[Math.floor(onLand.length * 0.02)] ?? 0;
  const hi = onLand[Math.floor(onLand.length * 0.98)] ?? 1;
  for (let k = 0; k < z.length; k += 1) z[k] = Math.max(0, Math.min(1, (z[k] - lo) / Math.max(1e-9, hi - lo)));
  const mid = Math.max(0, Math.min(1, ((onLand[Math.floor(onLand.length / 2)] ?? 0.5) - lo) / Math.max(1e-9, hi - lo)));
  // The land's outline: the density of subjects over a wide neighbourhood (5 times the smoothing),
  // so the relief falls away gradually well past the last subjects rather than just beyond them.
  const outline = wide.wts;
  const dens = [];
  for (let k = 0; k < z.length; k += 1) if (outline[k] > 1) dens.push(outline[k]);
  dens.sort((a, b) => a - b);
  const inland = dens[Math.floor(dens.length / 2)] ?? 1;
  const canvas = canvasOf(g.nx, g.ny);
  const cx = canvas.getContext('2d');
  const img = cx.createImageData(W, g.ny + 1);
  const E = 14; // relief exaggeration
  const zAt = (i, j) => z[Math.max(0, Math.min(g.ny, j)) * W + Math.max(0, Math.min(g.nx, i))];
  for (let j = 0; j <= g.ny; j += 1) {
    for (let i = 0; i <= g.nx; i += 1) {
      const k = j * W + i;
      // The relief fades out over a wide band, against the land's smooth outline (as a share of its
      // typical density inland), not the last few subjects, where the slopes are least to be
      // trusted: from the outer subjects it falls away gradually, and the land has no edge of its own.
      const u = Math.max(0, Math.min(1, (outline[k] / inland - 0.02) / 0.55));
      const coast = u * u * (3 - 2 * u);
      if (coast <= 0) continue;
      const dzdx = (zAt(i + 1, j) - zAt(i - 1, j)) / 2 * E;
      const dzdy = (zAt(i, j + 1) - zAt(i, j - 1)) / 2 * E;
      // The slope towards the light, compressed: as much lighter facing it as darker facing away, so
      // the land averages out to the background. (Lambert's n·L darkens every tilt, which made the
      // whole land a darker disc with a visible edge.)
      const towards = -(dzdx * LIGHT[0] + dzdy * LIGHT[1]) / Math.hypot(LIGHT[0], LIGHT[1]);
      const shade = Math.tanh(1.6 * towards);
      // Lit slopes lighter, slopes in shade darker. Slopes alone say nothing of which way is up, so
      // a crowd read as a hollow (David, 2026-10-05): high ground is also a little lighter and low
      // ground darker, about the land's middle height, so the land still averages to the background.
      const d = (2.55 * RELIEF * 0.45 * shade + 2.55 * HEIGHT * 2 * (z[k] - mid)) * coast;
      img.data[4 * k] = Math.max(0, Math.min(255, Math.round(panel[0] + d)));
      img.data[4 * k + 1] = Math.max(0, Math.min(255, Math.round(panel[1] + d)));
      img.data[4 * k + 2] = Math.max(0, Math.min(255, Math.round(panel[2] + d * 0.94)));
      img.data[4 * k + 3] = 255;
    }
  }
  cx.putImageData(img, 0, 0);
  const out = { ...g, canvas };
  landCache.set(key, out);
  return out;
}

export const dayMs = (d) => Date.parse(`${d}T00:00:00Z`);

/**
 * The weather at the playhead `day`, per axis: intensity (weighted errors nearby), masked where
 * nothing was answered nearby.
 */
export function weatherFor(M, name, { day, weigh, axes }) {
  const key = `${M.meta.stamp}|${name}|${day}|${weigh.key}|${axes.join(',')}`;
  if (weatherCache.has(key)) return weatherCache.get(key);
  const map = M.maps[name];
  const g = geometry(map);
  const out = { key, ...g, axes: {} };
  for (const axis of axes) {
    const wrong = new Map();
    const seen = new Map();
    for (const a of M.answers) {
      if (a.ax !== axis || a.ctx !== 'normal' || (a.o !== 'ok' && a.o !== 'wrong') || a.day > day) continue;
      const sw = weigh.seen(a.day, a.s, a.ax) * a.n;
      if (sw > 1e-3) seen.set(a.s, (seen.get(a.s) ?? 0) + sw);
      const ww = a.o === 'wrong' ? weigh.wrong(a.day, a.s, a.ax) * a.n : 0;
      if (ww > 1e-3) wrong.set(a.s, (wrong.get(a.s) ?? 0) + ww);
    }
    const ptsW = []; const ptsC = [];
    for (const [id, w] of seen) {
      const i = M.index.get(id);
      if (i === undefined || map.x[i] === null) continue;
      ptsC.push([map.x[i], map.y[i], 1, Math.min(1, w)]);
      const e = wrong.get(id);
      if (e) ptsW.push([map.x[i], map.y[i], 1, e]);
    }
    const I = splat(g, ptsW, WEATHER_H).wts;
    const C = splat(g, ptsC, WEATHER_H * 1.6).wts;
    const val = new Float64Array(I.length);
    for (let k = 0; k < I.length; k += 1) val[k] = C[k] > 0.2 ? I[k] : NaN;
    out.axes[axis] = { val };
  }
  weatherCache.set(key, out);
  if (weatherCache.size > 60) weatherCache.delete(weatherCache.keys().next().value);
  return out;
}

// Fixed value noise, so clouds have texture but the same weather always looks the same.
function noise(x, y) {
  const h = (a, b) => { let n = (a * 374761393 + b * 668265263) | 0; n = (n ^ (n >>> 13)) * 1274126177; return ((n ^ (n >>> 16)) >>> 0) / 4294967296; };
  const xi = Math.floor(x); const yi = Math.floor(y); const fx = x - xi; const fy = y - yi;
  const s = (t) => t * t * (3 - 2 * t);
  const a = h(xi, yi); const b = h(xi + 1, yi); const c = h(xi, yi + 1); const d = h(xi + 1, yi + 1);
  return a + (b - a) * s(fx) + (c - a) * s(fy) + (a - b - c + d) * s(fx) * s(fy);
}

/** Clouds for one axis, as an image over the weather's grid, in `rgb` ([r, g, b]). */
export function cloudsImage(wx, axis, rgb) {
  const f = wx.axes[axis];
  if (f.clouds?.[rgb.join()]) return f.clouds[rgb.join()];
  const W = wx.nx + 1;
  const canvas = canvasOf(wx.nx, wx.ny);
  const cx = canvas.getContext('2d');
  const img = cx.createImageData(W, wx.ny + 1);
  for (let j = 0; j <= wx.ny; j += 1) {
    for (let i = 0; i <= wx.nx; i += 1) {
      const k = j * W + i;
      const v = f.val[k];
      if (!(v > 0.05)) continue;
      const tex = 0.55 * noise(i / 9, j / 9) + 0.3 * noise(i / 4 + 31, j / 4 + 17) + 0.15;
      const u = Math.max(0, Math.min(1, (v - 0.4) / 2.6));
      const a = 0.7 * u * u * (3 - 2 * u) * (0.5 + 0.5 * tex);
      img.data[4 * k] = rgb[0]; img.data[4 * k + 1] = rgb[1]; img.data[4 * k + 2] = rgb[2];
      img.data[4 * k + 3] = Math.round(255 * Math.min(0.75, a));
    }
  }
  cx.putImageData(img, 0, 0);
  f.clouds = { ...(f.clouds ?? {}), [rgb.join()]: canvas };
  return canvas;
}

/**
 * The wind: each confusion in the window (asked → taken for, both on the map) pushes a current
 * along the line from the one to the other, as strong as its weight at the playhead, spreading
 * WIND_H either side and ending at the two items. Summed over the land's grid; `share` is the
 * meaning axis's part of the strength at each cell (for the colour). Long one-offs and repeated short ones both show, but a
 * route taken again and again is a steady current, not one more line.
 */
export function windFor(M, name, list, { day, weigh, axes }) {
  const map = M.maps[name];
  // The land's grid: a coarser one smeared each current a cell past its items.
  const g = geometry(map);
  const W = g.nx + 1;
  const vx = new Float64Array(W * (g.ny + 1));
  const vy = new Float64Array(W * (g.ny + 1));
  const mean = new Float64Array(W * (g.ny + 1));
  const total = new Float64Array(W * (g.ny + 1));
  const reach = Math.ceil((3 * WIND_H) / g.cell);
  let routes = 0;
  for (const c of list) {
    if (!c.tgt || !axes.includes(c.ax) || c.day > day) continue;
    const w = weigh.wrong(c.day, c.s, c.ax, c.enc);
    if (w <= 1e-3) continue;
    const a = map.pos(c.s); const b = map.pos(c.tgt);
    if (!a || !b || a[0] === null || b[0] === null) continue;
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (len < 1e-6) continue;
    routes += 1;
    const ux = (b[0] - a[0]) / len; const uy = (b[1] - a[1]) / len;
    // Each cell near the route: WIND_H either side of it, but only a short way past its ends
    // (WIND_END), so the current runs from the item asked to the item taken for and stops there,
    // not two widths beyond each (which carried particles 0.07 map units past both items, like the
    // arrows before they were trimmed: David, 2026-10-05). The
    // strength is what the line of samples along the route gave before, so long routes stay weaker.
    const per = (w / Math.sqrt(Math.max(1, Math.ceil(len / (g.cell / 2))))) * (Math.sqrt(2 * Math.PI) * WIND_H) / (g.cell / 2);
    const i0 = Math.max(0, Math.floor((Math.min(a[0], b[0]) - g.x0) / g.cell) - reach); const i1 = Math.min(g.nx, Math.ceil((Math.max(a[0], b[0]) - g.x0) / g.cell) + reach);
    const j0 = Math.max(0, Math.floor((Math.min(a[1], b[1]) - g.y0) / g.cell) - reach); const j1 = Math.min(g.ny, Math.ceil((Math.max(a[1], b[1]) - g.y0) / g.cell) + reach);
    for (let j = j0; j <= j1; j += 1) {
      for (let i = i0; i <= i1; i += 1) {
        const px = g.x0 + i * g.cell - a[0]; const py = g.y0 + j * g.cell - a[1];
        const along = px * ux + py * uy;
        const across = px * uy - py * ux;
        const past = along < 0 ? -along : along > len ? along - len : 0;
        const k = per * Math.exp(-(across * across) / (2 * WIND_H * WIND_H) - (past * past) / (2 * WIND_END * WIND_END));
        if (k < 1e-4) continue;
        const at = j * W + i;
        vx[at] += k * ux; vy[at] += k * uy; total[at] += k;
        if (c.ax === 'meaning') mean[at] += k;
      }
    }
  }
  const speeds = [];
  for (let k = 0; k < vx.length; k += 1) { const sp = Math.hypot(vx[k], vy[k]); if (sp > 1e-3) speeds.push(sp); }
  speeds.sort((p, q) => p - q);
  const ref = speeds[Math.floor(speeds.length * 0.9)] ?? 1;
  const share = new Float64Array(vx.length);
  for (let k = 0; k < vx.length; k += 1) share[k] = total[k] > 0 ? mean[k] / total[k] : 0.5;
  // Where particles are born: cells with wind, in proportion to its speed.
  const cells = []; const cum = []; let acc = 0;
  for (let k = 0; k < vx.length; k += 1) {
    const sp = Math.hypot(vx[k], vy[k]) / ref;
    if (sp < 0.08) continue;
    acc += Math.min(1, sp); cells.push(k); cum.push(acc);
  }
  return { ...g, vx, vy, share, ref, cells, cum, acc, routes };
}

/** The wind at (x, y), bilinear, in units of its 90th-percentile speed; and the meaning share. */
export function windAt(w, x, y) {
  const fx = (x - w.x0) / w.cell; const fy = (y - w.y0) / w.cell;
  const i = Math.floor(fx); const j = Math.floor(fy);
  if (i < 0 || j < 0 || i >= w.nx || j >= w.ny) return null;
  const tx = fx - i; const ty = fy - j; const W = w.nx + 1; const a = j * W + i;
  const lerp = (f) => (f[a] * (1 - tx) + f[a + 1] * tx) * (1 - ty) + (f[a + W] * (1 - tx) + f[a + W + 1] * tx) * ty;
  return [lerp(w.vx) / w.ref, lerp(w.vy) / w.ref, lerp(w.share)];
}

/** A random place to start a particle, where the wind blows (rand: () => [0, 1)). */
export function windSeed(w, rand) {
  if (!w.cells.length) return null;
  const r = rand() * w.acc;
  let lo = 0; let hi = w.cum.length - 1;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (w.cum[mid] < r) lo = mid + 1; else hi = mid; }
  const k = w.cells[lo]; const W = w.nx + 1;
  return [w.x0 + ((k % W) + rand() - 0.5) * w.cell, w.y0 + (Math.floor(k / W) + rand() - 0.5) * w.cell];
}
