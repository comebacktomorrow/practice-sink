// The form of a writing: how its strokes and parts sit against the model, beyond what the judge measures
// (japanese-apps docs/SUMI-FORM-LAYER.md, docs/SUMI-JUDGE-AUDIT.md). Pure geometry over a writing's ink in the cell's
// units and KanjiVG's strokes (in its 109 box), their types, and its part tree.
//
// ONE MODULE, THREE PLACES, as the judge is (assess.js): Sumi reads a writing's form with it; the sink keeps a pinned,
// byte-for-byte copy (practice-sink vendor/sumi-judge/form.js) to read every kept writing, and serves it to its writing
// page, which reads notes under the limits as they are tuned. So it imports nothing.
//
// Each part is measured against its PARENT, not the whole kanji (David, 2026-10-19: parts are made of parts): the
// writer's strokes of the parent are first fitted to the model's (a scale and a shift per axis), so a parent written
// too small is not counted again in every part inside it; then the part, in that frame, against the model's part.
// What comes out, per part: its width and height as a share of the model's, how far its middle sits from where the
// model's does (in mm on the glass, right and down positive), and the shape left once its own size and place are taken
// out (mm). A part is { position, element, path, depth, strokes: [[a, b]] } (the terrain's `layout`; Sumi's KanjiVG
// groups give the same).

const N = 24;                          // points per stroke, once resampled
const MARGIN = 0.12;                   // Sumi's cell margin (cellTransform): KanjiVG's 109 box sits inside it
const PX_PER_MM = 6.4;                 // Sumi's: an iPad's CSS px per mm
const FLAT = 0.0004;                   // an axis whose spread is under this (cells²) cannot be scaled on its own

/** A point of KanjiVG's 109 × 109 box, in the cell's units as Sumi lays the kanji out. */
export const toCell = ([x, y]) => [MARGIN + (x * (1 - 2 * MARGIN)) / 109, MARGIN + (y * (1 - 2 * MARGIN)) / 109];

/** A polyline resampled to `n` points evenly along its length. */
export function resample(pts, n = N) {
  if (!pts.length) return [];
  if (pts.length === 1) return Array.from({ length: n }, () => pts[0]);
  const d = [0];
  for (let i = 1; i < pts.length; i++) d.push(d[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  const L = d[d.length - 1];
  if (L === 0) return Array.from({ length: n }, () => pts[0]);
  const out = [];
  let j = 0;
  for (let k = 0; k < n; k++) {
    const t = (k / (n - 1)) * L;
    while (j < d.length - 2 && d[j + 1] < t) j++;
    const f = d[j + 1] > d[j] ? (t - d[j]) / (d[j + 1] - d[j]) : 0;
    out.push([pts[j][0] + (pts[j + 1][0] - pts[j][0]) * f, pts[j][1] + (pts[j + 1][1] - pts[j][1]) * f]);
  }
  return out;
}

/**
 * The scale and shift per axis taking `pairs` ([mine, model]) from mine onto the model's, by least squares. An axis
 * with almost no spread (a part that is one horizontal stroke has no height) takes the scale of both axes together.
 */
export function fit(pairs, { uniform = false } = {}) {
  if (!pairs.length) return null;
  // a pair may carry a weight, third: the robust frame below weighs a stroke far off the rest down
  let n = 0, mx = 0, my = 0, rx = 0, ry = 0;
  for (const [[ux, uy], [vx, vy], w = 1] of pairs) { n += w; mx += w * ux; my += w * uy; rx += w * vx; ry += w * vy; }
  if (!(n > 0)) return null;
  mx /= n; my /= n; rx /= n; ry /= n;
  let vx = 0, vy = 0, cx = 0, cy = 0;
  for (const [[ux, uy], [wx, wy], w = 1] of pairs) {
    vx += w * (ux - mx) ** 2; cx += w * (ux - mx) * (wx - rx);
    vy += w * (uy - my) ** 2; cy += w * (uy - my) * (wy - ry);
  }
  vx /= n; vy /= n; cx /= n; cy /= n;
  const both = vx + vy > 1e-12 ? (cx + cy) / (vx + vy) : 1;
  // one scale for both axes (Form, Dave 2026-10-26): a writing stretched tall or squat keeps its stretch
  const ax = uniform ? both : vx > FLAT ? cx / vx : both;
  const ay = uniform ? both : vy > FLAT ? cy / vy : both;
  return { ax, bx: rx - ax * mx, ay, by: ry - ay * my, mine: [mx, my], model: [rx, ry] };
}

const apply = (f, [x, y]) => [f.ax * x + f.bx, f.ay * y + f.by];
const reversed = (s) => s.slice().reverse();

/**
 * The writer's stroke for each reference stroke number (1-based), resampled and in the right direction: a trace's or
 * context's ink is its accepted strokes in order; a recall's is read through the judge's matching (`strokes` facts:
 * `i` the reference stroke, `user` the writer's, `status`, `backwards`).
 */
export function writerStrokes(w, { raw = false } = {}) {
  const out = new Map();
  if (!Array.isArray(w.ink)) return out;
  const prep = raw ? (st) => st.slice() : resample;
  if (w.judge === 'recall') {
    for (const s of Array.isArray(w.strokeFacts) ? w.strokeFacts : []) {
      if (!s || !Number.isInteger(s.i) || !Number.isInteger(s.user) || !w.ink[s.user]) continue;
      if (s.status !== 'ok' && s.status !== 'wrong') continue;
      const r = prep(w.ink[s.user]);
      out.set(s.i + 1, s.backwards ? reversed(r) : r);
    }
  } else {
    w.ink.forEach((st, k) => out.set(k + 1, prep(st)));
  }
  return out;
}

/**
 * A stroke's body and its hook, if it has one (David, 2026-10-19: 識's stroke 17 read as "ends a centimetre high" when
 * it was the hook at its end that was long). The body runs in the stroke's main direction (start to 80% of the way);
 * a hook is a short tail after the body's furthest point that turns back against it: under 40% of the stroke, and
 * more than about 100° from the body's direction. A turn into a second straight run (㇕) is not a hook. Works in any
 * units. `hook` is null where there is none.
 */
/**
 * The strokes KanjiVG types as ending in a hook (鉤: ㇁ ㇂ ㇃ ㇆ ㇈ ㇉ ㇌ ㇖ ㇚ ㇟ ㇠ ㇡). Where a stroke's type is known,
 * only these are split into a body and a hook: a turn such as 罒's ㇕, whose down-stroke the geometry alone can read
 * as a hook, is not one (David, 2026-10-19: 罪's stroke 2 read as a hook missing in every writing).
 */
export const HOOKED = /^[㇁㇂㇃㇆㇈㇉㇌㇖㇚㇟㇠㇡]/;
const hookable = (type) => type == null || HOOKED.test(type);
/** splitHook, for a stroke of a known type: no hook unless its type has one. */
export const splitTyped = (pts, type) => (hookable(type) ? splitHook(pts) : { body: pts, hook: null });

export function splitHook(pts) {
  if (pts.length < 3) return { body: pts, hook: null };
  const total = lengthOf(pts);
  if (!(total > 0)) return { body: pts, hook: null };
  let acc = 0, k80 = pts.length - 1;
  for (let i = 1; i < pts.length; i++) { acc += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); if (acc >= 0.8 * total) { k80 = i; break; } }
  const ux0 = pts[k80][0] - pts[0][0], uy0 = pts[k80][1] - pts[0][1], ul = Math.hypot(ux0, uy0) || 1;
  const u = [ux0 / ul, uy0 / ul];
  let far = 0, best = -Infinity;
  pts.forEach((p, i) => { const d = (p[0] - pts[0][0]) * u[0] + (p[1] - pts[0][1]) * u[1]; if (d > best) { best = d; far = i; } });
  if (far >= pts.length - 1) return { body: pts, hook: null };
  const tail = pts.slice(far);
  const tl = lengthOf(tail);
  const tx = tail[tail.length - 1][0] - tail[0][0], ty = tail[tail.length - 1][1] - tail[0][1], tn = Math.hypot(tx, ty) || 1;
  if (tl / total < 0.02 || tl / total > 0.4 || (tx * u[0] + ty * u[1]) / tn > -0.2) return { body: pts, hook: null };
  return { body: pts.slice(0, far + 1), hook: tail };
}

/**
 * The part that holds each part. KanjiVG's tree is in document order (`position`), so a part's parent is the nearest
 * part before it one level up. Not by path: two siblings placed nowhere both have the path `right/-` (戠's 音 and 戈).
 */
export function parentFinder(parts) {
  const ordered = [...parts].sort((a, b) => a.position - b.position);
  const parent = new Map();
  ordered.forEach((p, k) => {
    for (let j = k - 1; j >= 0; j--) if (ordered[j].depth === p.depth - 1) { parent.set(p.position, ordered[j]); break; } else if (ordered[j].depth < p.depth - 1) break;
  });
  return (p) => parent.get(p.position) ?? null;
}

const strokesOf = (ranges) => ranges.flatMap(([a, b]) => Array.from({ length: b - a + 1 }, (_, k) => a + k));

/** Point pairs over the strokes both have; each of the writer's strokes taken the way round that fits its model's. */
function pairsFor(nums, mine, model, frame = null) {
  const pairs = [];
  for (const n of nums) {
    const u = mine.get(n), v = model.get(n);
    if (!u || !v) continue;
    const uu = frame ? u.map((p) => apply(frame, p)) : u;
    const fwd = uu.reduce((a, p, k) => a + Math.hypot(p[0] - v[k][0], p[1] - v[k][1]), 0);
    const back = uu.reduce((a, p, k) => a + Math.hypot(p[0] - v[N - 1 - k][0], p[1] - v[N - 1 - k][1]), 0);
    const use = back < fwd ? reversed(uu) : uu;
    for (let k = 0; k < N; k++) pairs.push([use[k], v[k]]);
  }
  return pairs;
}

/**
 * Every part's form in one writing. `model` is { strokeNumber: [[x, y] in KanjiVG's box] }; `parts` the terrain's
 * layout rows for the kanji ({ position, element, path, depth, strokes: [[a, b]] }); the whole kanji is the parent of
 * the top-level parts. Returns { position: { n, w, h, dx, dy, shape, mw, mh } }, mm where the cell's size is known,
 * cells if not; `mw`, `mh` are the model part's own width and height (cells), for reading a thin part's size fairly.
 */
export function partForms(w, model, parts) {
  const mine = writerStrokes(w);
  if (!mine.size) return {};
  const mdl = new Map(Object.entries(model).map(([n, pts]) => [Number(n), resample(pts.map(toCell))]));
  const all = [...mdl.keys()];
  const scale = w.cellPx ? w.cellPx / PX_PER_MM : 1;
  const parentOf = parentFinder(parts);
  const out = {};
  for (const p of parts) {
    const nums = strokesOf(p.strokes);
    const parent = parentOf(p);
    // ITS SIZE FRAMED BY THE REST OF ITS PARENT (David, 2026-10-24, of 夢's 夕: "a factor that takes into account overall
    // compression, lined up vs as written"): a big part written too tall makes the whole kanji taller, and a frame fitted
    // to every stroke, its own among them, fits most of that away. Its width and height are read in the frame the
    // parent's OTHER strokes set, where those are a steady reference: at least twice its strokes, over two parts or more
    // (夢's 艹, 罒 and 冖 above its 夕; not 次's 欠 beside its 冫, where one part framed by the other takes the other's
    // error: 冫 read 7 mm off its place so). Its place and shape are read in the whole parent's frame, as before. On his
    // labelled 夢s, 夕's height read ×1.03 against ×1.12 (right, wrong) in the whole frame, ×1.09 against ×1.22 in this.
    const pnums = parent ? strokesOf(parent.strokes) : all;
    const rest = pnums.filter((n) => !nums.includes(n) && mine.has(n));
    const inRest = parts.filter((q) => q.element && q !== p && strokesOf(q.strokes).every((n) => rest.includes(n)));
    const leaves = inRest.filter((q) => !inRest.some((r) => r !== q && strokesOf(r.strokes).every((n) => strokesOf(q.strokes).includes(n))));
    const frame = fit(pairsFor(pnums, mine, mdl));
    if (!frame) continue;
    const pairs = pairsFor(nums, mine, mdl, frame);
    if (!pairs.length) continue;
    const own = fit(pairs);
    const restFrame = rest.length >= 2 * nums.length && leaves.length >= 2 ? fit(pairsFor(rest, mine, mdl)) : null;
    const sized = restFrame ? fit(pairsFor(nums, mine, mdl, restFrame)) ?? own : own;
    const span = (k) => { const v = nums.flatMap((n) => (mdl.get(n) || []).map((q) => q[k])); return v.length ? Math.max(...v) - Math.min(...v) : 0; };
    let shape = 0;
    for (const [u, v] of pairs) { const q = apply(own, u); shape += Math.hypot(q[0] - v[0], q[1] - v[1]); }
    out[p.position] = {
      n: pairs.length / N,
      w: 1 / sized.ax, h: 1 / sized.ay,
      dx: (own.mine[0] - own.model[0]) * scale, dy: (own.mine[1] - own.model[1]) * scale,
      shape: (shape / pairs.length) * scale,
      unit: w.cellPx ? 'mm' : 'cells',
      mw: span(0), mh: span(1),
    };
  }
  return out;
}

// ── each stroke against the model's, signed ─────────────────────────────────
// The judges say how far off a stroke was; these say which way. Measured in the whole kanji's frame (the writer's
// strokes fitted to the model's by a scale and shift per axis), so a kanji written small or off-centre is not every
// stroke "too short" or "too far left": what is left is the stroke against the rest of the character.

const DOTLIKE = 0.1;   // a model stroke shorter than this (cells) is a dot, or near one: only where its middle sits counts
const SHORTISH = 0.15; // shorter than this, a brush's own width and its ends swamp a stroke's length
/**
 * The whole kanji's frame, robustly: fitted once, then three times more with each stroke weighted by how well it
 * already fits (a Cauchy weight at 0.02 cells, tighter than Sumi's recall judge's 0.04: this is for saying which way a
 * stroke is off, not whether it passes), so one stroke drawn far off barely drags the frame and makes the rest look off.
 */
function robustFrame(mine, mdl, uniform = false) {
  const nums = [...mdl.keys()].filter((n) => mine.has(n));
  let frame = fit(pairsFor(nums, mine, mdl), { uniform });
  for (let round = 0; round < 3 && frame; round++) {
    const weighted = [];
    for (const n of nums) {
      const ps = pairsFor([n], mine, mdl);
      const r = ps.reduce((a, [u, v]) => { const q = apply(frame, u); return a + Math.hypot(q[0] - v[0], q[1] - v[1]); }, 0) / ps.length;
      const w = 1 / (1 + (r / 0.02) ** 2);
      for (const [u, v] of ps) weighted.push([u, v, w]);
    }
    frame = fit(weighted, { uniform }) ?? frame;
  }
  return frame;
}

const lengthOf = (pts) => pts.slice(1).reduce((a, p, k) => a + Math.hypot(p[0] - pts[k][0], p[1] - pts[k][1]), 0);
/** A stroke's direction at its start or its end: over its first or last quarter. */
const dirAt = (pts, end) => {
  const q = Math.max(2, Math.floor(pts.length / 4)), a = end ? pts[pts.length - 1 - q] : pts[0], b = end ? pts[pts.length - 1] : pts[q];
  const L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
  return [(b[0] - a[0]) / L, (b[1] - a[1]) / L];
};
const angleOf = (pts) => (Math.atan2(pts[pts.length - 1][1] - pts[0][1], pts[pts.length - 1][0] - pts[0][0]) * 180) / Math.PI;
const wrapDeg = (d) => ((d + 540) % 360) - 180;

/**
 * Every stroke of one writing against the model's: { n: { angle, sx, sy, ex, ey, len, dlen, short } } — the turn from
 * the model's direction in degrees (positive: clockwise on the page, so a stroke that should run down-right running more
 * nearly down), where it starts and ends against where the model's does (mm, right and down positive), and its length
 * as a share of the model's and as a difference in mm (`short` where the model's is too short for its length to mean
 * much). A dot, or a stroke little longer (DOTLIKE), is { dot: true, cx, cy }: where its middle sits.
 */
export function strokeForms(w, model, types = null) {
  const mine = writerStrokes(w);
  if (!mine.size) return {};
  const mdl = new Map(Object.entries(model).map(([n, pts]) => [Number(n), resample(pts.map(toCell))]));
  const frame = robustFrame(mine, mdl, !!w.uniform);
  if (!frame) return {};
  const scale = w.cellPx ? w.cellPx / PX_PER_MM : 1;
  const out = {};
  const raw = writerStrokes(w, { raw: true });
  for (const [n, v] of mdl) {
    const u0 = mine.get(n);
    if (!u0) continue;
    const u = u0.map((p) => apply(frame, p));
    const L = lengthOf(v);
    const mid = (pts) => [pts.reduce((a, p) => a + p[0], 0) / pts.length, pts.reduce((a, p) => a + p[1], 0) / pts.length];
    if (L < DOTLIKE) {
      // A dot, or a stroke little longer: KanjiVG draws it as a nick and a brush lays it as a blot, so its ends, its
      // length and its turn say little; where its middle sits says what matters.
      const [a, b] = [mid(u), mid(v)];
      out[n] = { dot: true, cx: (a[0] - b[0]) * scale, cy: (a[1] - b[1]) * scale };
      continue;
    }
    // A hooked stroke is measured on its body, where it turns, and its hook apart: a long flick moves the stroke's end
    // a long way without the body being anywhere but where it should be.
    const mh = splitTyped(model[n].map(toCell), types?.[n]);
    const wh = splitTyped((raw.get(n) || u0).map((p) => apply(frame, p)), types?.[n]);
    const mb = resample(mh.body), wb = resample(wh.body);
    const Lb = lengthOf(mb);
    // how far each end runs on past the model's, along the stroke (mm): a start before the model's start, or an end
    // past its end, is positive (Dave, 2026-10-25: sweeps that run long and bars that start late were his habits)
    const ds = dirAt(mb, false), de = dirAt(mb, true);
    out[n] = {
      along: { start: -((wb[0][0] - mb[0][0]) * ds[0] + (wb[0][1] - mb[0][1]) * ds[1]) * scale,
        end: ((wb[N - 1][0] - mb[N - 1][0]) * de[0] + (wb[N - 1][1] - mb[N - 1][1]) * de[1]) * scale },
      angle: wrapDeg(angleOf(wb) - angleOf(mb)),
      sx: (wb[0][0] - mb[0][0]) * scale, sy: (wb[0][1] - mb[0][1]) * scale,
      ex: (wb[N - 1][0] - mb[N - 1][0]) * scale, ey: (wb[N - 1][1] - mb[N - 1][1]) * scale,
      len: Lb > 0 ? lengthOf(wb) / Lb : null, dlen: (lengthOf(wb) - Lb) * scale, short: L < SHORTISH,
      ...(mh.hook ? { hook: { ratio: (wh.hook ? lengthOf(wh.hook) : 0) / lengthOf(mh.hook), dmm: ((wh.hook ? lengthOf(wh.hook) : 0) - lengthOf(mh.hook)) * scale } } : {}),
    };
  }
  return out;
}

// ── stretch: the writing's own aspect against the model's ──────────────────
/**
 * How much taller (positive) or squatter (negative) the writing is than the model, as a share: the whole-kanji
 * frame's two scales against each other, which lining up per axis otherwise takes out (Dave, 2026-10-26: "the
 * lined up can hide issues"; his 夢 and 罪 ran 17–19% tall, and on his 夢 labels the wrong ones ran 22%, the right
 * ones 16%). Null where it cannot be read, or where the kanji is flat or thin, which has no aspect to keep.
 */
export function stretchOf(w, model) {
  const mine = writerStrokes(w);
  if (!mine.size) return null;
  const mdl = new Map(Object.entries(model).map(([n, pts]) => [Number(n), resample(pts.map(toCell))]));
  const all = [...mdl.values()].flat(), span = (k) => Math.max(...all.map((p) => p[k])) - Math.min(...all.map((p) => p[k]));
  if (Math.min(span(0), span(1)) < 0.25 * Math.max(span(0), span(1))) return null;
  const frame = robustFrame(mine, mdl);
  return frame && frame.ay > 0 ? frame.ax / frame.ay - 1 : null;
}

// ── touching: which strokes meet, against the model's ───────────────────────
// Watanabe and Saruta (2001) found unwanted crossing or touching among the few things that tell good handwriting from
// poor; across David's writings (2026-10-26) it is steady: 識's 立 dots run onto its bar (10–12, 11–12 in 150 of 158),
// 夢's 冖 meets 夕 and 夕's dot meets its sweep, 次's 冫 runs into 欠. Strokes touch when their centre lines come within
// `gap` of the writing's own size (KanjiVG's lines stop short where a drawn stroke would touch, so not zero).
const segDistance = (p, a, b) => { const dx = b[0] - a[0], dy = b[1] - a[1], L = dx * dx + dy * dy; const t = L ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L)) : 0; return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy); };
/** Where two segments cross, or null. */
function crossAt(p1, p2, p3, p4) {
  const d = (p2[0] - p1[0]) * (p4[1] - p3[1]) - (p2[1] - p1[1]) * (p4[0] - p3[0]);
  if (Math.abs(d) < 1e-12) return null;
  const t = ((p3[0] - p1[0]) * (p4[1] - p3[1]) - (p3[1] - p1[1]) * (p4[0] - p3[0])) / d;
  const u = ((p3[0] - p1[0]) * (p2[1] - p1[1]) - (p3[1] - p1[1]) * (p2[0] - p1[0])) / d;
  return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? [p1[0] + t * (p2[0] - p1[0]), p1[1] + t * (p2[1] - p1[1])] : null;
}
/** The nearest two strokes come, and where on the first: nothing between them where they cross. */
function nearest(s, t) {
  for (let i = 1; i < s.length; i++) for (let j = 1; j < t.length; j++) { const c = crossAt(s[i - 1], s[i], t[j - 1], t[j]); if (c) return { d: 0, at: c }; }
  let best = { d: Infinity, at: s[0] };
  for (const p of s) for (let i = 1; i < t.length; i++) { const d = segDistance(p, t[i - 1], t[i]); if (d < best.d) best = { d, at: p }; }
  for (const p of t) for (let i = 1; i < s.length; i++) { const d = segDistance(p, s[i - 1], s[i]); if (d < best.d) best = { d, at: p }; }
  return best;
}
/**
 * How near each pair of strokes comes, in the writing and in the model: [{ a, b, y, m, at }], `y` and `m` as shares of
 * each one's own size (the larger of width and height), `at` where the model's two come nearest (the cell's units), for
 * drawing. Only pairs within `reach` in either. Whether they touch is the limit's to say (formNotes, `touch`).
 */
export function touchForms(w, model, reach = 0.1) {
  const mine = writerStrokes(w, { raw: true });
  if (!mine.size) return null;
  const nums = Object.keys(model).map(Number).filter((n) => mine.has(n)).sort((a, b) => a - b);
  const mdl = new Map(nums.map((n) => [n, model[n].map(toCell)]));
  const sizeOf = (strokes) => { const all = strokes.flat(); return Math.max(Math.max(...all.map((p) => p[0])) - Math.min(...all.map((p) => p[0])), Math.max(...all.map((p) => p[1])) - Math.min(...all.map((p) => p[1]))) || 1; };
  const ms = sizeOf([...mdl.values()]), ys = sizeOf(nums.map((n) => mine.get(n)));
  const out = [];
  for (let i = 0; i < nums.length; i++) for (let j = i + 1; j < nums.length; j++) {
    const a = nums[i], b = nums[j];
    const m = nearest(mdl.get(a), mdl.get(b)), y = nearest(mine.get(a), mine.get(b));
    if (m.d / ms <= reach || y.d / ys <= reach) out.push({ a, b, y: y.d / ys, m: m.d / ms, at: m.at });
  }
  return out;
}

/** The ink's centre of gravity against the model's, each in its own box (a share of it; right and down positive). */
export function balanceOf(w, model) {
  const mine = writerStrokes(w, { raw: true });
  if (!mine.size) return null;
  const nums = Object.keys(model).map(Number).filter((n) => mine.has(n));
  const g = (strokes) => {
    let W = 0, x = 0, y = 0;
    for (const s of strokes) for (let i = 1; i < s.length; i++) { const l = Math.hypot(s[i][0] - s[i - 1][0], s[i][1] - s[i - 1][1]); W += l; x += l * (s[i][0] + s[i - 1][0]) / 2; y += l * (s[i][1] + s[i - 1][1]) / 2; }
    const all = strokes.flat(), x0 = Math.min(...all.map((p) => p[0])), x1 = Math.max(...all.map((p) => p[0])), y0 = Math.min(...all.map((p) => p[1])), y1 = Math.max(...all.map((p) => p[1]));
    return W ? [(x / W - (x0 + x1) / 2) / (x1 - x0 || 1), (y / W - (y0 + y1) / 2) / (y1 - y0 || 1)] : [0, 0];
  };
  const [ax, ay] = g(nums.map((n) => mine.get(n))), [bx, by] = g(nums.map((n) => model[n].map(toCell)));
  return { dx: ax - bx, dy: ay - by };
}

// ── the stack: where parts laid one above another meet ──────────────────────
// Dave, 2026-10-25, labelling 夢 right and wrong to isolate 夕: what split them was not 夕's height in its place but
// where 冖 sat in the whole kanji (riding up against 罒 in the wrong ones) and how much of the height went below it
// (his "compression": a stretched 夕 pushes the rest up). A part measured in its parent's frame cannot see this: 冖's
// parent is 艹罒冖 together, which moves with it. So the stack is read in the whole kanji's frame: the kanji's named
// leaf parts, where they lie one above another (or side by side), and how much of the kanji's height (or width) each
// takes, from where it begins to where the next does, against the model's share. Hooks are left out of a part's
// extent. On his 23 labelled 夢s, a note that 夕 takes over 0.025 more of the height than KanjiVG gives 20 of 23 as he called
// them (wrong when it did, right when it did not).

/** The leaf parts of a stack, in order, on the axis they are laid along: { axis, leaves } or null for none. */
function stackOf(parts, mdl) {
  const named = parts.filter((p) => p.element && partStrokes(p).length >= 2);
  const leaves = named.filter((p) => !named.some((q) => q !== p && partStrokes(q).every((n) => partStrokes(p).includes(n))));
  const all = [...mdl.keys()];
  const covered = new Set(leaves.flatMap(partStrokes));
  if (leaves.length < 2 || covered.size < 0.8 * all.length) return null;
  // one above another only, for now: side by side, 次's 欠 begins over 冫's tip in nearly all of David's writings
  // (KanjiVG keeps them apart), which a share of the width would note every time; there are no labels for it yet
  for (const axis of [1]) {
    const span = (p) => { const v = partStrokes(p).filter((n) => mdl.has(n)).flatMap((n) => mdl.get(n).map((q) => q[axis])); return v.length ? [Math.min(...v), Math.max(...v)] : null; };
    const spans = leaves.map((p) => ({ p, s: span(p) })).filter((x) => x.s).sort((a, b) => a.s[0] - b.s[0]);
    // one after another: each beginning and ending after the one before, and overlapping it by under three quarters of
    // the smaller (冖's dot reaches down beside 夕's first stroke, 70% of 冖's height; 提's 日 lies within 人's width)
    const ok = spans.every((x, i) => { if (i === 0) return true; const a = spans[i - 1].s, b = x.s;
      return b[0] > a[0] && b[1] > a[1] && Math.min(a[1], b[1]) - b[0] < 0.75 * Math.min(a[1] - a[0], b[1] - b[0]); });
    if (ok) return { axis: axis ? 'y' : 'x', leaves: spans.map((x) => x.p) };
  }
  return null;
}

/**
 * How a writing's stacked parts share the kanji, against the model: { axis, parts: [{ position, element, strokes,
 * share, mm, yours, its }] }, `share` how much more of the kanji's height (or width) the part takes than the model's
 * does (from its top, or left, to the next part's, the last to the kanji's end), `mm` the same on the glass, `yours`
 * and `its` the two shares themselves. Null where the kanji is no stack.
 */
export function stackForms(w, model, parts, types = null) {
  const mine0 = writerStrokes(w);
  if (!mine0.size || !parts?.length) return null;
  const body = (n, pts) => resample(splitTyped(pts, types?.[n]).body);
  const mdl = new Map(Object.entries(model).map(([n, pts]) => [Number(n), body(n, pts.map(toCell))]));
  const mine = new Map([...mine0].map(([n, pts]) => [n, body(n, pts)]));
  const st = stackOf(parts, mdl);
  if (!st) return null;
  const frame = robustFrame(mine, mdl, !!w.uniform);
  if (!frame) return null;
  const k = st.axis === 'y' ? 1 : 0;
  const nums = [...mdl.keys()].filter((n) => mine.has(n));
  const yours = new Map(nums.map((n) => [n, mine.get(n).map((p) => apply(frame, p))]));
  const extent = (set, ns) => { const v = ns.filter((n) => set.has(n)).flatMap((n) => set.get(n).map((q) => q[k])); return v.length ? [Math.min(...v), Math.max(...v)] : null; };
  const [y0, y1] = extent(yours, nums), [m0, m1] = extent(mdl, nums);
  if (!(y1 > y0) || !(m1 > m0)) return null;
  const scale = w.cellPx ? w.cellPx / PX_PER_MM : 1;
  // where each part begins, as a share of the kanji, yours and the model's; the first at the kanji's own beginning
  const starts = st.leaves.map((p, i) => {
    const ns = partStrokes(p), a = extent(yours, ns), b = extent(mdl, ns);
    return i === 0 ? [0, 0] : a && b ? [(a[0] - y0) / (y1 - y0), (b[0] - m0) / (m1 - m0)] : null;
  });
  if (starts.some((x) => !x)) return null;
  starts.push([1, 1]);
  const out = st.leaves.map((p, i) => {
    const yours = starts[i + 1][0] - starts[i][0], its = starts[i + 1][1] - starts[i][1];
    return { position: p.position, element: p.element, strokes: partStrokes(p), share: yours - its, mm: (yours - its) * (m1 - m0) * scale, yours, its };
  });
  return { axis: st.axis, parts: out };
}

// ── where the model's strokes line up ───────────────────────────────────────
// David, 2026-10-19: seeing that 戈's dot lines up with 言's second stroke and with 立, and the foot of one stroke with
// the foot of 口's vertical, is part of building a mental geometry of the kanji. KanjiVG draws the model with those
// alignments in it; these find them, and say whether a writing keeps them.

const LEVEL = 1.3;      // features this close (in KanjiVG's 109 units) are on one line
const FLATTISH = 0.4;   // a stroke whose rise is under this share of its run is horizontal (its level is its mean y)

/** Each stroke's features in KanjiVG's box: its start and end, top and bottom, left and right, and its level if level. */
function featuresOf(n, stroke, type = null) {
  const mean = (v) => v.reduce((a, b) => a + b, 0) / v.length;
  if (lengthOf(stroke.map(toCell)) < DOTLIKE) {
    // a dot, or a stroke little longer, is where its middle is
    // with the middle half of its extent: a line through the body of the dot passes it (a brush dot is a blot, not a
    // point), but not one only grazing its tip
    const ys = stroke.map((p) => p[1]), xs = stroke.map((p) => p[0]);
    const half = (v) => { const m = mean(v), r = (Math.max(...v) - Math.min(...v)) / 4; return { at: m, lo: m - r, hi: m + r }; };
    return [{ n, kind: 'middle', axis: 'y', ...half(ys) }, { n, kind: 'middle', axis: 'x', ...half(xs) }];
  }
  // a hooked stroke's features are its body's: a hook's tip is where a flick happened to stop, not a place to line up on
  const pts = splitTyped(stroke, type).body;
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  const [x0, y0] = pts[0], [x1, y1] = pts[pts.length - 1];
  const run = Math.abs(x1 - x0), rise = Math.abs(y1 - y0);
  const f = [
    { n, kind: 'start', axis: 'y', at: y0 }, { n, kind: 'end', axis: 'y', at: y1 },
    { n, kind: 'top', axis: 'y', at: Math.min(...ys) }, { n, kind: 'bottom', axis: 'y', at: Math.max(...ys) },
    { n, kind: 'start', axis: 'x', at: x0 }, { n, kind: 'end', axis: 'x', at: x1 },
    { n, kind: 'left', axis: 'x', at: Math.min(...xs) }, { n, kind: 'right', axis: 'x', at: Math.max(...xs) },
  ];
  if (run > 0 && rise / run < FLATTISH) f.push({ n, kind: 'level', axis: 'y', at: ys.reduce((a, b) => a + b, 0) / ys.length });
  if (rise > 0 && run / rise < FLATTISH) f.push({ n, kind: 'line', axis: 'x', at: xs.reduce((a, b) => a + b, 0) / xs.length });
  // A free end is where the brush lifts away: how long the stroke runs, not a place to line up on (David, 2026-10-19:
  // 悲's 非 stroke 6, a bar, read as upright with 心's last dot because their x happen to meet in KanjiVG). For a stroke
  // whose type ends freely, its end is dropped, and any extent that is that end.
  if (FREE_END.test(type ?? '')) return f.filter((x) => x.kind !== 'end' && !(['top', 'bottom', 'left', 'right'].includes(x.kind) && Math.abs(x.at - (x.axis === 'x' ? x1 : y1)) < 0.5));
  return f;
}
/**
 * The features that make an alignment, and only with features of their own kind (David, 2026-10-20: 識's 言 stroke 2's
 * start read as level with 立's dot because a start and a dot's middle happened to meet). A design lines up like with
 * like: bars at one height (level), uprights on one line (line), strokes starting from one edge (start), parts' tops,
 * feet and sides (top, bottom, left, right). A stroke's end is how long it ran, and a dot's middle where it fell.
 */
const ALIGN_KINDS = { level: true, line: true, start: true, top: true, bottom: true, left: true, right: true, end: false, middle: false };
/** The stroke types that end freely, where the brush lifts away: a bar (㇐), a sweep (㇓, ㇏), a rise (㇀), a dot (㇔). */
export const FREE_END = /^[㇐㇓㇏㇀㇔]/;

/**
 * The model's strong alignments: lines (a height, or an upright) where features of strokes from different parts meet
 * within LEVEL, each stroke counted once on a line. Only lines that join two parts or more are kept, those joining the
 * kanji's top-level parts first, at most `limit`. A stroke's part is the deepest named part holding it.
 */
export function alignmentsOf(model, parts, limit = 5, types = null) {
  const leaf = new Map(), top = new Map();
  for (const p of [...parts].sort((a, b) => a.depth - b.depth)) {
    if (!p.element) continue;
    for (const [a, b] of p.strokes) for (let n = a; n <= b; n++) { leaf.set(n, p); if (p.depth === 1) top.set(n, p); }
  }
  const feats = Object.entries(model).flatMap(([n, pts]) => featuresOf(Number(n), pts, types?.[n]));
  const lines = [];
  for (const axis of ['y', 'x']) {
    const fs = feats.filter((f) => f.axis === axis);
    for (const f of fs) {
      // the features within LEVEL of this one, one per stroke (the closest), from two parts or more
      // how far a feature is from another: a dot's from anything is how far that is outside the dot's extent
      const apart = (g, h) => (g.lo != null ? Math.max(0, g.lo - h.at, h.at - g.hi) : h.lo != null ? Math.max(0, h.lo - g.at, g.at - h.hi) : Math.abs(g.at - h.at));
      const near = new Map();
      for (const g of fs) {
        if (g.kind !== f.kind || ALIGN_KINDS[g.kind] !== true) continue;
        if (apart(g, f) > LEVEL) continue;
        const prev = near.get(g.n);
        if (!prev || apart(g, f) < apart(prev, f)) near.set(g.n, g);
      }
      const members = [...near.values()].sort((a, b) => a.n - b.n);
      const leaves = new Set(members.map((m) => leaf.get(m.n)?.position ?? `s${m.n}`));
      const tops = new Set(members.map((m) => top.get(m.n)?.position ?? `s${m.n}`));
      // two bars at one height or two uprights on one line are a design; two starts or edges meeting may be chance,
      // so those need a third stroke on the line
      if (members.length < (f.kind === 'level' || f.kind === 'line' ? 2 : 3) || leaves.size < 2) continue;
      // the line's height (or upright) is the strokes' own, a dot's middle only where the line is all dots
      const firm = members.filter((m) => m.lo == null);
      const on = firm.length ? firm : members;
      const at = on.reduce((a, m) => a + m.at, 0) / on.length;
      const spread = Math.max(...on.map((m) => m.at)) - Math.min(...on.map((m) => m.at));
      if (spread > LEVEL) continue;   // the strokes themselves must meet: a dot's extent cannot join two far apart
      lines.push({ axis, at, spread, tops: tops.size, leaves: leaves.size,
        members: members.map((m) => ({ n: m.n, kind: m.kind, part: leaf.get(m.n)?.element ?? null })) });
    }
  }
  // The ones that tie the kanji's big parts together first (言 to 戠), then its smaller ones, the tightest first; one
  // line where several land on the same strokes at nearly the same place.
  lines.sort((a, b) => b.tops - a.tops || b.leaves - a.leaves || a.spread - b.spread);
  const out = [];
  for (const l of lines) {
    const ns = new Set(l.members.map((m) => m.n));
    if (out.some((k) => k.axis === l.axis && Math.abs(k.at - l.at) < 2.5 && k.members.some((m) => ns.has(m.n)))) continue;
    out.push(l);
    if (out.length >= limit) break;
  }
  return out.map(({ tops, leaves, ...l }) => l);
}

const featureAt = (pts, kind, axis) => {
  const k = axis === 'y' ? 1 : 0;
  const vals = pts.map((p) => p[k]);
  if (kind === 'start') return pts[0][k];
  if (kind === 'end') return pts[pts.length - 1][k];
  if (kind === 'top' || kind === 'left') return Math.min(...vals);
  if (kind === 'bottom' || kind === 'right') return Math.max(...vals);
  return vals.reduce((a, b) => a + b, 0) / vals.length;   // level, line, a dot's middle
};

/**
 * How one writing keeps each alignment: each member's feature against the line through the others (mm; down or right
 * positive), in the whole kanji's frame. Null for a line it has not the strokes for.
 */
export function alignmentReadings(w, model, lines, types = null) {
  const mine = writerStrokes(w);
  if (!mine.size || !lines.length) return [];
  const mdl = new Map(Object.entries(model).map(([n, pts]) => [Number(n), resample(pts.map(toCell))]));
  const frame = robustFrame(mine, mdl, !!w.uniform);
  if (!frame) return [];
  const scale = w.cellPx ? w.cellPx / PX_PER_MM : 1;
  return lines.map((l) => {
    if (!l.members.every((m) => mine.has(m.n))) return null;
    const raw = writerStrokes(w, { raw: true });
    const at = l.members.map((m) => featureAt(splitTyped((raw.get(m.n) || mine.get(m.n)).map((p) => apply(frame, p)), types?.[m.n]).body, m.kind, l.axis));
    return l.members.map((m, i) => {
      const others = at.filter((_, j) => j !== i);
      return (at[i] - others.reduce((a, b) => a + b, 0) / others.length) * scale;
    });
  });
}

/**
 * The alignment a judge holds a writing to (assess.js TOLERANCE `align`, mm; 0 or none: off). Of the model's lines
 * whose strokes are all written: stroke by stroke (`stroke`, the one just written), how far that stroke sits off the
 * line through the others; from memory (no `stroke`), the stroke furthest off any line. Returns the fault past
 * `limitMm` ({ guide, n, off }, `off` signed mm: down or right positive), or null.
 */
export function alignmentFault(w, model, lines, limitMm, { types = null, stroke = null } = {}) {
  if (!(limitMm > 0) || !lines?.length) return null;
  const readings = alignmentReadings(w, model, lines, types);
  let worst = null;
  readings.forEach((r, guide) => {
    if (!Array.isArray(r)) return;
    lines[guide].members.forEach((m, j) => {
      if (stroke != null && m.n !== stroke) return;
      if (Number.isFinite(r[j]) && Math.abs(r[j]) > limitMm && (!worst || Math.abs(r[j]) > Math.abs(worst.off))) worst = { guide, n: m.n, off: r[j] };
    });
  });
  return worst;
}

// ── the form layer: weak form, a note and never a fail ───────────────────────
/**
 * The form layer's limits as shipped: a second, tighter reading of a writing, past which a stroke or a part is weak in
 * form. The judge's own measures at David's working draft (2026-10-19: shape 0.028, turn 15°, too short ×0.68), and
 * what this module measures that the judge does not: hooks, parts in their place on each axis (a share either way),
 * part places and alignments (mm).
 */
export const FORM_LIMITS = {
  shape: 0.028, turn: 15, turnDot: 0, long: 1.6, short: 0.68, place: 0.08,
  hookLong: 0, hookShort: 0.5, wide: 0.2, tall: 0.2, partSlack: 0.1, partShift: 3, align: 5, ends: 4, stack: 0.025, stretch: 0.18, touch: 0.03, balance: 0,
};
/**
 * Notes that are OFF whatever a tuning says (D28, David 2026-11-15, the judge review's recommendation 3), until they
 * are shown to be fair: "hook too long" (38% of all notes were hooks, mostly describing KanjiVG's small hooks: David's
 * ㄈ hook is a median 2.4 times the model's, traced over the ghost too) and the turn of a dot or a sweep (flagged 14
 * times as often as other strokes; their direction is style). The sink's current tuning still sets both limits, so
 * shipping them at 0 is not enough: formNotes holds them off here. "Hook missing" stays.
 */
export const FORM_OFF = Object.freeze(['hookLong', 'turnDot']);
/**
 * Is a note known to be an error, rather than a difference from KanjiVG's drawing? Only a missing hook, for now (D28:
 * where a note is not known to be an error it says it differs from the model). formWords words the rest against the
 * model, and a screen can say "differs from the model" beside them.
 */
export const knownError = (x) => x?.key === 'hookShort' && x.v < 0.1;
/**
 * How much further a sweep's or rise's end may run (×): where the brush lifts away its length is more a matter of style.
 * At 4 mm, about one of David's writings in three of the simpler kanji, and most of the bigger ones, show a habit.
 */
export const SWEEP_EASE = 1.5;
/** A stacked part taking less than this share of the kanji's height in the model is a thin slot, never the note. */
export const STACK_THIN = 0.1;
const SWEEPING = /^[㇓㇏㇒㇀]/;
/**
 * A part's width or height against the model's, eased for a thin part (David, 2026-10-19: "too wide" was over-
 * sensitive on upright strokes, "too tall" on short ones): both are taken with `slack` (cells) added, as the judge
 * takes a stroke's length (assess.js SLACK, `minLen`), so a millimetre on a part a few millimetres across is not
 * "half as wide again". `ratio` is yours over the model's; `span` the model's, in cells.
 */
export const easedRatio = (ratio, span, slack) => (Number.isFinite(span) && slack > 0 ? (ratio * span + slack) / (span + slack) : ratio);
/** A dot (㇔) or a sweep (㇓), whose direction is more a matter of style: its turn is read against `turnDot`. */
export const isDotOrSweep = (type) => typeof type === 'string' && /^[㇔㇓]/.test(type);
const partStrokes = (p) => p.strokes.flatMap(([a, b]) => Array.from({ length: b - a + 1 }, (_, k) => a + k));

/**
 * A writing's form notes under the limits (the form layer is for practice, David 2026-10-19: weak form is
 * reinforcement, apart from grading, so a caller reads it for practice writings only): each { key (the limit it is past), v (its measure), and what it is about:
 * n (a stroke, 1-based), part (a part's position, with its strokes), or guide (an alignment's index, with n the stroke
 * off the line) }, with what a note needs to be put in words (a part's w, h, dx, dy; an alignment's signed offset).
 *   w     { tries: [{ i (0-based), ok, m: { shape, angle, place, len } }] (the judge's measures per attempt),
 *           strokeForms, parts, aligns (this module's readings of the writing) }
 *   meta  { types: { n: KanjiVG type }, parts, alignments } of the kanji
 * A stroke the judge failed is the verdict's, not the form's: only strokes that stood are read.
 */
export function formNotes(w, meta, limits = FORM_LIMITS) {
  const L0 = { ...FORM_LIMITS, ...limits };
  // A limit of exactly 0 is OFF (David, 2026-10-24: "dragged to 0, but it doesn't say off"): nothing is past it. Those
  // read from below (too short, hook too short) are off at 0 already.
  const F = Object.fromEntries(Object.entries(L0).map(([k, v]) => [k, v === 0 && !['short', 'hookShort', 'partSlack'].includes(k) ? Infinity : v]));
  for (const k of FORM_OFF) F[k] = Infinity;   // D28: off whatever the tuning says
  const notes = [];
  // the judge's measures: a recall's per model stroke; a stroke by stroke writing's from the attempt that stood
  const tries = new Map();
  for (const t of w.tries || []) if (t.m && (t.ok || !tries.has(t.i + 1))) tries.set(t.i + 1, t);
  for (const [n, t] of tries) {
    if (!t.ok) continue;
    const m = t.m, dot = isDotOrSweep(meta.types?.[n]);
    if (m.shape > F.shape) notes.push({ key: 'shape', n, v: m.shape });
    if (m.angle > (dot ? F.turnDot : F.turn)) notes.push({ key: dot ? 'turnDot' : 'turn', n, v: m.angle });
    if (m.len > F.long) notes.push({ key: 'long', n, v: m.len });
    if (m.len < F.short) notes.push({ key: 'short', n, v: m.len });
    if (m.place > F.place) notes.push({ key: 'place', n, v: m.place });
  }
  // strokes that touch where the model's don't, or are apart where the model's meet (`touch` is the gap that counts as
  // touching, read when the writing was: here, on or off)
  // Clearly one and not the other: touching within the limit, and apart by more than twice it (KanjiVG's centre lines
  // stop short of a join by about a stroke's width, so a near miss in the model is no gap to keep).
  for (const t of Array.isArray(w.touch) ? w.touch : []) {
    if (t.y <= F.touch && t.m > 2 * F.touch) notes.push({ key: 'touchAdd', n: Math.max(t.a, t.b), pair: [t.a, t.b], at: t.at, v: t.m });
    if (t.m <= F.touch && t.y > 2 * F.touch) notes.push({ key: 'touchGap', n: Math.max(t.a, t.b), pair: [t.a, t.b], at: t.at, v: t.y });
  }
  // the ink's balance off the model's, in its own box (off as shipped)
  if (w.balance && Math.hypot(w.balance.dx, w.balance.dy) > F.balance) notes.push({ key: 'balance', v: Math.hypot(w.balance.dx, w.balance.dy), dx: w.balance.dx, dy: w.balance.dy });
  // the whole writing stretched tall or squat past the limit: one note, about the kanji
  if (Number.isFinite(w.stretch) && Math.abs(w.stretch) > F.stretch) notes.push({ key: 'stretch', v: Math.abs(w.stretch), stretch: w.stretch });
  for (const [nk, f] of Object.entries(w.strokeForms || {})) {
    if (!f?.along) continue;
    const n = Number(nk), ease = SWEEPING.test(meta.types?.[n] ?? '') ? SWEEP_EASE : 1;
    // where a stroke starts or ends, along its own line: further on than the model's, or short of it (mm); `v` is read
    // against the limit as it stands, so a sweep's end counts for less, and `along` is the millimetres themselves
    if (Math.abs(f.along.start) > F.ends) notes.push({ key: 'startOff', n, v: Math.abs(f.along.start), along: f.along.start });
    if (Math.abs(f.along.end) / ease > F.ends) notes.push({ key: 'endOff', n, v: Math.abs(f.along.end) / ease, along: f.along.end });
  }
  // One note: the part taking the most too much of the height, where one is past the limit, else the one taking the
  // most too little. The shares add up, so a part taking too little is another's taking too much, and the part taking
  // too much is the one to change as it is written (David, 2026-10-25: a drill of 罪 drew "非 taller" at 非, with 罒
  // already written too tall above it). Not a thin slot (under a tenth of the height, as 冖 is in 夢): David's 冖 took
  // 0.03 to 0.06 less than KanjiVG's in every writing, those he called right as well.
  const past = (w.stack?.parts || []).filter((p) => !(p.its < STACK_THIN) && Math.abs(p.share) > F.stack);
  const worst = [...past].sort((a, b) => (b.share > 0) - (a.share > 0) || Math.abs(b.share) - Math.abs(a.share))[0];
  if (worst) {
    notes.push({ key: 'stack', v: Math.abs(worst.share), share: worst.share, mm: worst.mm, axis: w.stack.axis, part: worst.position, strokes: worst.strokes, element: worst.element });
  }
  for (const [nk, f] of Object.entries(w.strokeForms || {})) {
    if (!f?.hook) continue;
    const n = Number(nk), r = f.hook.ratio;
    if (r > F.hookLong) notes.push({ key: 'hookLong', n, v: r });
    if (r < F.hookShort) notes.push({ key: 'hookShort', n, v: r });
  }
  for (const p of (meta.parts || []).filter((q) => q.element && partStrokes(q).length >= 2)) {
    const f = w.parts?.[p.position];
    if (!f) continue;
    const rw = easedRatio(f.w, f.mw, F.partSlack), rh = easedRatio(f.h, f.mh, F.partSlack);
    const about = { part: p.position, strokes: partStrokes(p), element: p.element, w: rw, h: rh, dx: f.dx, dy: f.dy };
    if (Number.isFinite(rw) && Math.abs(rw - 1) > F.wide) notes.push({ key: 'wide', v: Math.abs(rw - 1), ...about });
    if (Number.isFinite(rh) && Math.abs(rh - 1) > F.tall) notes.push({ key: 'tall', v: Math.abs(rh - 1), ...about });
    const shift = Math.hypot(f.dx ?? 0, f.dy ?? 0);
    if (f.unit === 'mm' && shift > F.partShift) notes.push({ key: 'partShift', v: shift, ...about });
  }
  (meta.alignments || []).forEach((a, i) => {
    const r = w.aligns?.[i];
    if (!Array.isArray(r)) return;
    let j = -1, worst = 0;
    r.forEach((x, k) => { if (Number.isFinite(x) && Math.abs(x) > worst) { worst = Math.abs(x); j = k; } });
    if (j < 0 || worst <= F.align) return;
    notes.push({ key: 'align', guide: i, n: a.members[j].n, member: j, off: r[j], v: worst });
  });
  return notes;
}

// ── form notes in words ──────────────────────────────────────────────────────
const KIND_WORDS = { start: 'start', end: 'end', top: 'top', bottom: 'foot', left: 'left edge', right: 'right edge', level: 'line', line: 'line', middle: 'its middle' };
/** A member of an alignment named: "言's stroke 2 (start)". */
export const memberName = (m) => `${m.part ?? 'the kanji'}'s stroke ${m.n}${m.kind === 'level' || m.kind === 'line' ? '' : ` (${KIND_WORDS[m.kind]})`}`;
// Where something sits against the model's: "right of and below", or "away from" where it is under half a unit either way.
const offWords = (dx, dy) => [Math.abs(dx) >= 0.5 ? `${dx > 0 ? 'right' : 'left'} of` : null, Math.abs(dy) >= 0.5 ? (dy > 0 ? 'below' : 'above') : null].filter(Boolean).join(' and ') || 'away from';
/**
 * A form note in words, the same in Sumi and on the sink's writing page. `short`: without the stroke's number, for a
 * note shown beside the stroke itself ("turns 24° from the model's", "hook is missing").
 * Every note but a known error (knownError: a missing hook) is said against the model, never as a fault (D28): a note
 * says how the writing differs from KanjiVG's drawing, which is one designer's choice and not a standard.
 */
export function formWords(x, alignments = [], { short = false } = {}) {
  const s = short ? '' : `stroke ${x.n}`;
  const its = short ? '' : `stroke ${x.n}'s `;
  const cap = (t) => (short ? t.charAt(0).toUpperCase() + t.slice(1) : t);
  switch (x.key) {
    case 'shape': return cap(`${its}shape differs from the model's`.trim());
    case 'turn': case 'turnDot': return cap(`${s} turns ${Math.round(x.v)}° from the model's`.trim());
    case 'long': return cap(`${s} is longer than the model's (×${x.v.toFixed(2)})`.trim());
    case 'short': return cap(`${s} is shorter than the model's (×${x.v.toFixed(2)})`.trim());
    case 'place': return cap(`${s} sits away from the model's place`.trim());
    case 'hookLong': return cap(`${its}hook is longer than the model's (×${x.v.toFixed(1)})`.trim());
    case 'hookShort': return cap(x.v < 0.1 ? `${its}hook is missing`.trim() : `${its}hook is shorter than the model's (×${x.v.toFixed(1)})`.trim());
    case 'wide': return `${x.element} is ${x.w > 1 ? 'wider' : 'narrower'} than the model's (×${x.w.toFixed(2)})`;
    case 'tall': return `${x.element} is ${x.h > 1 ? 'taller' : 'shorter'} than the model's (×${x.h.toFixed(2)})`;
    case 'partShift': return `${x.element} sits ${offWords(x.dx, x.dy)} the model's place (${x.v.toFixed(1)} mm)`;
    case 'startOff': return cap(`${s} starts ${x.along > 0 ? 'before' : 'after'} the model's start (${Math.abs(x.along).toFixed(1)} mm)`.trim());
    case 'endOff': return cap(`${s} ${x.along > 0 ? 'runs past' : 'stops short of'} the model's end (${Math.abs(x.along).toFixed(1)} mm)`.trim());
    case 'touchAdd': return `strokes ${x.pair[0]} and ${x.pair[1]} touch, which the model's do not`;
    case 'touchGap': return `strokes ${x.pair[0]} and ${x.pair[1]} do not meet, as the model's do`;
    case 'balance': return `the ink's balance sits ${offWords(x.dx * 10, x.dy * 10)} the model's`;
    case 'stretch': return `the kanji is ${Math.round(Math.abs(x.stretch) * 100)}% ${x.stretch > 0 ? 'taller' : 'squatter'} for its width than the model's`;
    case 'stack': return `${x.element} takes ${x.share > 0 ? 'more' : 'less'} of the kanji's ${x.axis === 'y' ? 'height' : 'width'} than the model's (${Math.abs(x.mm).toFixed(1)} mm)`;
    case 'align': {
      const a = alignments[x.guide];
      if (!a) return 'off a line the model keeps';
      const m = a.members[x.member];
      const others = a.members.filter((y) => y !== m).map(memberName).join(' and ');
      return `${memberName(m)} is not ${a.axis === 'y' ? 'level' : 'upright'} with ${others}, as the model's are (${x.v.toFixed(1)} mm ${a.axis === 'y' ? (x.off > 0 ? 'low' : 'high') : (x.off > 0 ? 'right' : 'left')})`;
    }
    default: return x.key;
  }
}

/**
 * KanjiVG's groups as Sumi's kanjivg.js reads them ({ element, strokes: 0-based indices, depth }, the character itself
 * at depth 0) in the shape the rest of this module takes (the terrain's `layout`: { position, element, path, depth,
 * strokes: [[a, b]] 1-based }), the character itself left out.
 */
export function partsFromGroups(groups, char = null) {
  const out = [];
  (groups || []).forEach((g, k) => {
    if (g.depth === 0 || (char && g.element === char && g.depth === 0)) return;
    const ranges = [];
    for (const i of [...g.strokes].sort((a, b) => a - b)) {
      const n = i + 1, last = ranges[ranges.length - 1];
      if (last && last[1] === n - 1) last[1] = n; else ranges.push([n, n]);
    }
    out.push({ position: k, element: g.element, path: null, depth: g.depth, strokes: ranges });
  });
  return out;
}
