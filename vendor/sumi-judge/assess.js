// Judging a writing — docs/assessment.md is the design, this is it.
//
// Three judges, chosen by what the page shows while you write:
//   traceStroke    a ghost is shown: each stroke IN PLACE, against the ghost
//   contextStroke  no ghost, still stroke by stroke: each stroke against the strokes
//                  you have already written, so where KanjiVG puts it does not matter
//   recallWriting  the whole character at its end: fitted to the reference, strokes
//                  matched up, then each judged, and the order read off the matching
//
// NO DOM and no renderer: points in, judgements out, so the bench (tools/assess-bench.mjs)
// runs these in Node against every jōyō kanji. Everything is in CELL UNITS — 1 is the
// side of the cell — so nothing depends on the grid, the page or the screen.
//
// ONE JUDGE, TWO PLACES (japanese-apps docs/SUMI-JUDGE-ON-THE-SINK.md §2.1): the sink keeps a
// pinned copy of this file to judge kept writings again under any tuning, and a test on each
// side holds the copy to this one. So this file imports nothing, and what a page does around
// a judgement that the sink must do the same way lives here too: the tolerances for a cell
// (`tolerancesFor`), laying KanjiVG's strokes into the cell (`referenceFromPaths`), and
// judging a kept writing again (`judgeAgain`).

// Points per stroke once resampled evenly along its length.
// The judge, as a thing that can be named. Stored with every logged writing, so a verdict can
// always be attributed to the code that reached it (docs/practice-data.md §2). Raise it when a
// measure or a threshold changes — not when a comment does, and not for the tuning, which is
// stored separately because it moves while the judge does not.
// 2 (2026-10-12): a stroke is judged on its path with the pen's dwell taken out (`simplify`), which
// moves every short stroke's length.
export const JUDGE_VERSION = 2;

export const N = 32;
// A reference stroke shorter than this (cells) is a dot: its direction is not judged —
// on a stroke that short it is noise (Mantelli found the same), and a dot's direction is
// really its ending.
export const DOT = 0.08;

// The tolerances, in cells (docs/assessment.md, "Tolerances are measured, not chosen").
//
// Trace and context are DAVID'S, set by eye on the judge sheet against his kept writings
// (2026-09-16) — far stricter than the bench's first calibration, which was trace
// { offset 0.055, reach 0.07, angle 22, long 1.7, short 0.66, minLen 0.3, overshoot 0 } and
// context { shape 0.07, angle 30, place 0.15, firstPlace 0.25, long 1.9, short 0.58,
// minLen 0.3 }. At a 624 px cell trace's reach sits on its millimetre floor. Recall is still
// the bench's: no recall has been kept yet.
export const TOLERANCE = {
  trace:   { offset: 0.025, reach: 0.02, angle: 19, long: 1.5, short: 0.54, minLen: 0.45, overshoot: 0.05, align: 0 },
  context: { shape: 0.025, angle: 23, place: 0.07, firstPlace: 0.16, long: 1.4, short: 0.8, minLen: 0.4, align: 0 },
  recall:  { shape: 0.07, angle: 30, place: 0.12, long: 2.0, short: 0.58, minLen: 0.3, unmatched: 0.2, order: 'fail', joined: 'fail', align: 0 },
};
// ALIGNMENT (David, 2026-10-24, of 夢's 夕 sitting in from the left edge 艹 and 冖 keep: "the judge needs a setting to
// dial that in. Different tolerances for different checks"): how far, in millimetres, a stroke may sit off a line it
// shares with strokes of other parts in the model, before the judge fails it. 0 is off, as shipped. The judges here
// do not see parts; the guides ask form.js `alignmentFault` once a stroke (or a writing from memory) has passed.
// SHORT STROKES (David, after 犬's and 玉's dots kept failing): a dot is not judged by the
// ratio of its length, or by how far it runs past its end.
//   minLen     a stroke LONGER than the reference is judged as if the reference were at
//              least this long (cells). KanjiVG draws a dot about 0.1 cells; a brush dot is
//              two or three times that, and as a ratio that is "2.4× too long" — as a
//              difference it is 0.15 cells, which on a stroke of 0.3 is ×1.5. Only the long
//              side: a short stroke cut in half is still half (the bench lost a sixth of
//              its half-length catches when both sides were eased).
//   overshoot  "off the line" can measure across the stroke only: the reference's path
//              run on this far (cells) past each end before your stroke is measured
//              against it, so running past the end counts as LENGTH alone. First shipped
//              off — at the old offset tolerance it moved none of David's verdicts, and at
//              0.05 the bench lost a twentieth of its catches of a stroke slid along its own
//              line — and turned on by David with offset tightened to 0.025, where it matters.

// A hand has a floor: nobody traces a small cell to a fraction of it as closely as a big
// one, because the pen's precision is in millimetres, not cells. A tolerance in cells is
// never tighter than this many millimetres on the glass (~6.4 CSS px to the mm on an
// iPad). The judges work in cells; the page, which knows how big a cell is, applies it.
export const FLOOR_MM = { offset: 1.5, reach: 2, shape: 1, place: 2.5, firstPlace: 4 };
export const PX_PER_MM = 6.4;
export function forCell(t, cellPx, pxPerMm = PX_PER_MM, floor = 1) {
  const out = { ...t };
  for (const [k, mm] of Object.entries(FLOOR_MM)) if (k in out) out[k] = Math.max(out[k], floor * mm * pxPerMm / Math.max(1, cellPx));
  return out;
}

// SMALL CELLS ARE JUDGED MORE LOOSELY THAN THE MILLIMETRE FLOOR ALONE ALLOWS (Dave, on the preview: "it's
// very picky"). The floor eases position, but a stroke a centimetre long is also drawn with more error in its
// ANGLE and its LENGTH, which the floor does not touch. So below a reference cell size every knob is eased by
// a factor that grows as the cell shrinks, times the writer's own leniency (settings → misc). 1 at REF_MM and
// above; a 10 mm cell gets about 1.6×. Position knobs are multiplied, the angle too (capped), and the length
// ratios widened by the same factor. A grid's cells are eased; a lesson's one big cell is not.
export const REF_MM = 25;
export function easeForSize(t, cellMm, leniency = 1) {
  const f = Math.max(1, Math.min(1.8, Math.sqrt(REF_MM / Math.max(1, cellMm)))) * leniency;
  const out = { ...t };
  for (const key of ['offset', 'reach', 'shape', 'place', 'firstPlace', 'overshoot']) if (key in out) out[key] = out[key] * f;
  if ('angle' in out) out.angle = Math.min(45, out.angle * f);
  if ('long' in out) out.long = 1 + (out.long - 1) * f;
  if ('short' in out) out.short = Math.pow(out.short, f);
  return out;
}

/**
 * The tolerances one judge holds a stroke to in a cell `cellPx` page pixels across, from a tuning: its knobs,
 * floored in millimetres, and on a grid eased for the cell's size. What every page judges with, and what each
 * writing logs as its `tuning`.
 */
export function tolerancesFor(judge, tuning, cellPx, { grid = false, leniency = 1, pxPerMm = PX_PER_MM } = {}) {
  const t = tuningFrom(tuning);
  const floored = forCell(t[judge], cellPx, pxPerMm, t.floor);
  return grid ? easeForSize(floored, cellPx / pxPerMm, leniency) : floored;
}

// EVERYTHING ABOUT JUDGING THAT CAN BE TUNED, as shipped. The lab's judge panel edits a
// copy of this (judge-panel.js) and the guide reads whichever it is given:
//   trace / context / recall   the tolerances above
//   floor      × the millimetre floors (0 turns them off)
//   touchMm    a stroke shorter than this is a TOUCH — the pen set down and lifted, a
//              stutter at a stroke's start — and is washed away without being judged.
//              Never more than `touchOfStroke` of the stroke expected, so a dot in a
//              small cell is still a dot. From David's first kept writings: the misses
//              that were not mistakes were 2–4 mm of pen
//   settleMs / idleMs   when a recall is judged: after its last stroke with all of them,
//              and with fewer
export const TUNING = {
  trace: TOLERANCE.trace, context: TOLERANCE.context, recall: TOLERANCE.recall,
  floor: 1, touchMm: 3, touchOfStroke: 0.25, settleMs: 600, idleMs: 4000,
};
// A tuning with every group filled in from the shipped one — a stored copy from an
// older build may lack a knob added since.
export function tuningFrom(over = {}) {
  const out = { ...TUNING, ...over };
  for (const g of ['trace', 'context', 'recall']) out[g] = { ...TUNING[g], ...(over[g] || {}) };
  return out;
}

// Is this stroke only a touch? `expected` is the reference stroke it would be judged
// against, or null (a recall: then the shortest stroke of the character).
export function isTouch(pts, expectedLen, cellPx, tuning = TUNING) {
  const limit = Math.min(tuning.touchMm * PX_PER_MM / Math.max(1, cellPx), tuning.touchOfStroke * expectedLen);
  return pathLength(pts) < limit;
}

// ── geometry ─────────────────────────────────────────────────────────────────
const hyp = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

// THE PEN'S DWELL, taken out (found in the preview's captures, 2026-10-12). Where the Pencil rests — at
// the start of a stroke, at its end — it goes on reporting points, about 240 a second, and they flick
// between two neighbouring pixels. Every flick is counted as length. On a stroke a centimetre long that
// back-and-forth is as long as the stroke, so in 12 mm practice cells strokes whose ends sat on the ghost
// measured 1.6–2.9× the reference and failed as "too long": 84 of 140 strokes captured.
//
// Simplifying the path (Ramer–Douglas–Peucker) to within `eps` page pixels keeps every bend a hand means
// and drops the flicks. Re-judged, the same 140 strokes: 107 pass, and the result barely moves between
// 1 and 4 px, so the choice of 1.5 is not delicate. The page applies it before a stroke is judged.
export const SIMPLIFY_PX = 1.5;
export function simplify(pts, eps = SIMPLIFY_PX) {
  if (pts.length < 3 || !(eps > 0)) return pts.slice();
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    const A = pts[a], B = pts[b];
    const dx = B.x - A.x, dy = B.y - A.y, L = Math.hypot(dx, dy);
    let far = -1, at = -1;
    for (let i = a + 1; i < b; i++) {
      const P = pts[i];
      const d = L < 1e-9 ? Math.hypot(P.x - A.x, P.y - A.y) : Math.abs(dy * P.x - dx * P.y + B.x * A.y - B.y * A.x) / L;
      if (d > far) { far = d; at = i; }
    }
    if (far > eps) { keep[at] = 1; stack.push([a, at], [at, b]); }
  }
  return pts.filter((_, i) => keep[i]);
}

export function pathLength(pts) {
  let len = 0;
  for (let i = 1; i < pts.length; i++) len += hyp(pts[i - 1], pts[i]);
  return len;
}

// `n` points evenly spaced along the path, ends included. Speed and sample rate gone.
export function resample(pts, n = N) {
  if (!pts.length) return [];
  const total = pathLength(pts);
  if (pts.length < 2 || total < 1e-9) return Array.from({ length: n }, () => ({ x: pts[0].x, y: pts[0].y }));
  const out = [{ x: pts[0].x, y: pts[0].y }];
  const step = total / (n - 1);
  let want = step, walked = 0;
  for (let i = 1; i < pts.length && out.length < n - 1; i++) {
    const a = pts[i - 1], b = pts[i];
    const seg = hyp(a, b);
    while (seg > 0 && walked + seg >= want && out.length < n - 1) {
      const t = (want - walked) / seg;
      out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
      want += step;
    }
    walked += seg;
  }
  const last = pts[pts.length - 1];
  while (out.length < n) out.push({ x: last.x, y: last.y });
  return out;
}

export const centroid = (pts) => {
  let x = 0, y = 0;
  for (const p of pts) { x += p.x; y += p.y; }
  return { x: x / pts.length, y: y / pts.length };
};

// Page points into the cell's units.
export const toCell = (pts, cell) => pts.map((p) => ({ x: (p.x - cell.x) / cell.w, y: (p.y - cell.y) / cell.w }));

// The reference, sampled from KanjiVG strokes (anything with `sample(t)` in viewBox
// units) through the page transform, into the cell's units.
export function referenceIn(kanji, transform, cell, steps = 64) {
  return kanji.strokes.map((st) => {
    const pts = [];
    for (let i = 0; i <= steps; i++) pts.push(transform(st.sample(i / steps)));
    return toCell(pts, cell);
  });
}

// ── KanjiVG without a DOM ────────────────────────────────────────────────────
// The page samples a stroke through SVGPathElement (kanjivg.js); Node cannot, so this flattens the path data
// itself. KanjiVG uses M/m, C/c and S/s; the rest of the path grammar is here for safety.
const CURVE_SEGMENTS = 16;          // per curve; sampling by length evens it out afterwards
export function flattenPath(d) {
  const tokens = d.match(/[a-zA-Z]|-?(?:\d+\.?\d*|\.\d+)(?:e-?\d+)?/g) || [];
  const out = [];
  let i = 0, cmd = '', x = 0, y = 0, sx = 0, sy = 0, lcx = null, lcy = null;
  const num = () => parseFloat(tokens[i++]);
  const cubic = (x1, y1, x2, y2, ex, ey) => {
    for (let k = 1; k <= CURVE_SEGMENTS; k++) {
      const t = k / CURVE_SEGMENTS, m = 1 - t;
      out.push({ x: m * m * m * x + 3 * m * m * t * x1 + 3 * m * t * t * x2 + t * t * t * ex,
                 y: m * m * m * y + 3 * m * m * t * y1 + 3 * m * t * t * y2 + t * t * t * ey });
    }
    lcx = x2; lcy = y2; x = ex; y = ey;
  };
  while (i < tokens.length) {
    if (/[a-zA-Z]/.test(tokens[i])) cmd = tokens[i++];
    const rel = cmd === cmd.toLowerCase();
    const ox = rel ? x : 0, oy = rel ? y : 0;
    switch (cmd.toLowerCase()) {
      case 'm': x = ox + num(); y = oy + num(); sx = x; sy = y; out.push({ x, y }); cmd = rel ? 'l' : 'L'; lcx = null; break;
      case 'l': x = ox + num(); y = oy + num(); out.push({ x, y }); lcx = null; break;
      case 'h': x = ox + num(); out.push({ x, y }); lcx = null; break;
      case 'v': y = oy + num(); out.push({ x, y }); lcx = null; break;
      case 'c': { const a = [num(), num(), num(), num(), num(), num()];
        cubic(ox + a[0], oy + a[1], ox + a[2], oy + a[3], ox + a[4], oy + a[5]); break; }
      case 's': { const a = [num(), num(), num(), num()];
        const x1 = lcx === null ? x : 2 * x - lcx, y1 = lcy === null ? y : 2 * y - lcy;
        cubic(x1, y1, ox + a[0], oy + a[1], ox + a[2], oy + a[3]); break; }
      case 'z': x = sx; y = sy; out.push({ x, y }); lcx = null; break;
      default: i++;     // not in KanjiVG; skip a token rather than loop forever
    }
  }
  return out;
}

// KanjiVG's 109 box laid in the cell as every page lays it (kanji-space.js cellTransform: a 12% margin).
export const MARGIN = 0.12;
export const VIEWBOX = 109;
/** Points `steps + 1` along a polyline evenly by length, ends included: SVGPathElement.getPointAtLength's way. */
function byLength(pts, steps) {
  const out = [];
  const total = pathLength(pts);
  let j = 0, walked = 0;
  for (let k = 0; k <= steps; k++) {
    const want = (total * k) / steps;
    while (j < pts.length - 2 && walked + hyp(pts[j], pts[j + 1]) < want) { walked += hyp(pts[j], pts[j + 1]); j++; }
    const a = pts[j], b = pts[Math.min(j + 1, pts.length - 1)], seg = hyp(a, b);
    const t = seg > 0 ? Math.max(0, Math.min(1, (want - walked) / seg)) : 0;
    out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
  }
  return out;
}
/**
 * The reference in the cell's units from KanjiVG's stroke paths (`d`, in its 109 box), sampled as `referenceIn`
 * samples them on the page: `steps + 1` points evenly along each stroke. The bench and the sink judge with this.
 */
export function referenceFromPaths(paths, steps = 64) {
  const scale = (1 - 2 * MARGIN) / VIEWBOX;
  return paths.map((d) => byLength(flattenPath(d), steps).map((p) => ({ x: MARGIN + p.x * scale, y: MARGIN + p.y * scale })));
}

function distToSegment(p, a, b) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const l2 = dx * dx + dy * dy;
  const t = l2 > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0;
  return Math.hypot(p.x - (a.x + dx * t), p.y - (a.y + dy * t));
}
function distToPath(p, path) {
  if (path.length === 1) return hyp(p, path[0]);
  let best = Infinity;
  for (let i = 1; i < path.length; i++) best = Math.min(best, distToSegment(p, path[i - 1], path[i]));
  return best;
}
// Mean distance from the points of `a` to the path `b`.
const meanToPath = (a, b) => a.reduce((s, p) => s + distToPath(p, b), 0) / a.length;
// Mean distance between corresponding points, `b` shifted by (dx, dy).
function pairMean(a, b, dx = 0, dy = 0) {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += Math.hypot(a[i].x - b[i].x - dx, a[i].y - b[i].y - dy);
  return s / a.length;
}
const reversed = (pts) => pts.slice().reverse();
const apply = (fit, pts) => pts.map((p) => ({ x: fit.ax * p.x + fit.bx, y: fit.ay * p.y + fit.by }));
const IDENTITY = { ax: 1, bx: 0, ay: 1, by: 0 };

// A measure's share of the score: 1 with no error, 0.5 at the tolerance, 0 at twice it.
// A stroke's score is its WORST measure, so a score of 50 or more means every measure
// is inside tolerance — the number and the pass cannot disagree.
const part = (err, tol) => Math.max(0, Math.min(1, 1 - 0.5 * err / tol));
// THE STROKE YOU WERE ASKED FOR IS THE FAVOURITE. Another stroke is only named when it
// fits clearly better than the one expected, and never when the expected one is wrong
// about nothing but its LENGTH: 手's upper horizontal drawn long is that stroke drawn
// long, not its lower one, however close the two get in length (David, 2026-09-16 —
// his was 0.05 cells from stroke 2's centre and 0.1 from stroke 3's, and still called
// stroke 3).
const WRONG_STROKE_MARGIN = 0.15;
const onlyLength = (m) => !m.backwards && m.scores.length < 0.5
  && Object.entries(m.scores).every(([k, v]) => k === 'length' || v >= 0.5);
const lengthErr = (ratio, t) => (ratio >= 1 ? Math.log(ratio) / Math.log(t.long) : Math.log(1 / Math.max(ratio, 1e-6)) / Math.log(1 / t.short));
// Your length against the reference's: the plain ratio, except that running LONG on a
// stroke shorter than `minLen` is measured over `minLen` (TOLERANCE, "short strokes").
// The short side keeps a little slack added to both, so a dot written small is not
// "a third of its length" either.
const SLACK = 0.04;
const lengthRatio = (u, r, minLen = 0) => {
  const lu = pathLength(u), lr = Math.max(pathLength(r), 1e-6);
  return lu <= lr ? (lu + SLACK) / (lr + SLACK) : 1 + (lu - lr) / Math.max(lr, minLen);
};
// The path run on past each end along its own direction — for measuring across a stroke.
function extended(path, by) {
  if (!(by > 0) || path.length < 2) return path;
  const dir = (a, b) => { const dx = b.x - a.x, dy = b.y - a.y, l = Math.hypot(dx, dy) || 1; return { x: dx / l, y: dy / l }; };
  const k = Math.min(3, path.length - 1);
  const s = dir(path[k], path[0]), e = dir(path[path.length - 1 - k], path[path.length - 1]);
  return [{ x: path[0].x + s.x * by, y: path[0].y + s.y * by }, ...path,
          { x: path[path.length - 1].x + e.x * by, y: path[path.length - 1].y + e.y * by }];
}

// A stroke's FORM against the reference's: yours centred on it and scaled to its length,
// so shape is judged apart from size and place (length and placement are measures of
// their own). Forwards against backwards is also which way it goes — not judged on a dot.
//
// Where a stroke ends is loose in anyone's writing, and on a curved stroke a tenth more
// or less at one end moves every corresponding point along the curve. So the form is the
// best of nine: each end as written, or a tenth off yours, or a tenth off theirs — with a
// small charge for trimming, so an untrimmed match wins a tie.
const TRIM = 3;                         // of the N points: about a tenth of the stroke
function formDistance(u, r) {
  let best = Infinity;
  for (const [ua, ra] of [[0, 0], [TRIM, 0], [0, TRIM]]) {
    for (const [ub, rb] of [[0, 0], [TRIM, 0], [0, TRIM]]) {
      const us = ua || ub ? resample(u.slice(ua, u.length - ub)) : u;
      const rs = ra || rb ? resample(r.slice(ra, r.length - rb)) : r;
      const cu = centroid(us), cr = centroid(rs);
      const k = pathLength(rs) / Math.max(1e-6, pathLength(us));
      let d = 0;
      for (let i = 0; i < N; i++) d += Math.hypot(cr.x + (us[i].x - cu.x) * k - rs[i].x, cr.y + (us[i].y - cu.y) * k - rs[i].y);
      best = Math.min(best, d / N + 0.002 * ((ua || ra ? 1 : 0) + (ub || rb ? 1 : 0)));
    }
  }
  return best;
}
function form(u, r, isDot) {
  const fwd = formDistance(u, r), back = formDistance(reversed(u), r);
  const backwards = !isDot && back < fwd * 0.8 && fwd - back > 0.015;
  return { backwards, fwd, back };
}

// How far your stroke is turned from the reference's, in degrees: the angle between the
// lines from start to end. Scale-free, which the form is not — a short stroke turned 35°
// moves few points far. Only on a STRAIGHT reference stroke, long enough to have a
// direction (CHORD) and nearly as long start to end as along itself: on a curve, that
// line swings with wherever the stroke happens to stop, and the form judges curves.
//
// A trace judges it down to a shorter line (TRACE_CHORD), dots included: over a ghost, a dot
// written across the ghost's dot sits close to it all along its length, so offset and
// reach pass it — David's 犬, its dot drawn up and to the right, did (2026-09-15).
const CHORD = 0.1, TRACE_CHORD = 0.05, STRAIGHT = 0.8;
function turn(u, r, backwards, minChord = CHORD) {
  const rx = r[r.length - 1].x - r[0].x, ry = r[r.length - 1].y - r[0].y;
  const chord = Math.hypot(rx, ry);
  if (chord < minChord || chord < STRAIGHT * pathLength(r)) return 0;
  const [s, e] = backwards ? [u[u.length - 1], u[0]] : [u[0], u[u.length - 1]];
  if (Math.hypot(e.x - s.x, e.y - s.y) < 1e-6) return 180;
  const d = Math.atan2(e.y - s.y, e.x - s.x) - Math.atan2(ry, rx);
  return Math.abs(Math.atan2(Math.sin(d), Math.cos(d))) * 180 / Math.PI;
}

// ── in place ─────────────────────────────────────────────────────────────────
function inPlace(user, ref, t) {
  const u = resample(user), r = resample(ref);
  const refLen = pathLength(r);
  const isDot = refLen < DOT;
  const dir = form(u, r, isDot);
  const offset = meanToPath(u, extended(r, t.overshoot));
  const reach = meanToPath(r, u);
  const len = lengthRatio(u, r, t.minLen);
  const angle = t.angle ? turn(u, r, dir.backwards, TRACE_CHORD) : 0;
  const scores = { offset: part(offset, t.offset), reach: part(reach, t.reach), angle: t.angle ? part(angle, t.angle) : 1,
                   length: part(lengthErr(len, t), 1) };
  const score = dir.backwards ? 0 : Math.min(...Object.values(scores));
  return { score, backwards: dir.backwards, offset, reach, angle, len, scores, isDot };
}

/**
 * One stroke traced over the ghost.
 * @param user   the stroke's points, in cells
 * @param ref    the reference's strokes, in cells (referenceIn)
 * @param index  the stroke expected
 * @returns { pass, score 0–100, reasons[], wrote (another stroke it matches, or null),
 *            backwards, offset, reach, len }
 */
export function traceStroke(user, ref, index, t = TOLERANCE.trace) {
  if (user.length < 2) return { pass: false, score: 0, reasons: ['too short'], wrote: null };
  const m = inPlace(user, ref[index], t);
  const pass = m.score >= 0.5;
  const reasons = [];
  let wrote = null;
  if (!pass && !onlyLength(m)) {
    // Another stroke it fits better — the stroke-order mistake, named.
    let best = m.score + WRONG_STROKE_MARGIN;
    ref.forEach((r, j) => {
      if (j === index) return;
      const o = inPlace(user, r, t);
      if (o.score >= 0.5 && o.score > best) { best = o.score; wrote = j; }
    });
    if (wrote !== null) reasons.push('another stroke');
    else {
      if (m.backwards) reasons.push('backwards');
      if (m.scores.offset < 0.5) reasons.push('off the line');
      if (m.scores.angle < 0.5) reasons.push('angle');
      // Reach failing with the length about right is part of the ghost missed, not a stroke
      // too short — "too short, ×0.999" read as a bug.
      if (m.scores.reach < 0.5 && m.scores.offset >= 0.5) reasons.push(m.len < 0.85 ? 'too short' : 'missed part');
      if (m.scores.length < 0.5) reasons.push(m.len < 1 ? 'too short' : 'too long');
    }
  }
  return { pass, score: Math.round(m.score * 100), reasons: [...new Set(reasons)], wrote,
           backwards: m.backwards, offset: m.offset, reach: m.reach, angle: m.angle, len: m.len };
}

// ── fitting your writing to the reference ────────────────────────────────────
// Least squares over corresponding points `[yours, theirs, weight]`: first one scale for
// both axes, since a character is mostly written bigger or smaller as a whole, then each
// axis its own scale, pulled towards the shared one in proportion to how little spread
// that axis has — a single horizontal stroke says how big you write and nothing about
// your proportions. The shared scale is pulled towards `scale` the same way when there
// is almost nothing to fit (a dot). The aspect is held within reason, so a fit cannot
// squash a character flat to excuse it.
const RIDGE = 0.004;          // a variance: ≈ a spread of 0.06 cells before the data outweighs the prior
const ASPECT = 1.45;
export function fitAxes(pairs, scale = 1) {
  if (!pairs.length) return { ax: scale, bx: 0, ay: scale, by: 0 };
  let W = 0, mux = 0, muy = 0, mrx = 0, mry = 0;
  for (const [u, r, w = 1] of pairs) { W += w; mux += w * u.x; muy += w * u.y; mrx += w * r.x; mry += w * r.y; }
  mux /= W; muy /= W; mrx /= W; mry /= W;
  let vx = 0, vy = 0, cx = 0, cy = 0;
  for (const [u, r, w = 1] of pairs) {
    vx += w * (u.x - mux) ** 2; cx += w * (u.x - mux) * (r.x - mrx);
    vy += w * (u.y - muy) ** 2; cy += w * (u.y - muy) * (r.y - mry);
  }
  vx /= W; vy /= W; cx /= W; cy /= W;
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const s = clamp((cx + cy + RIDGE * scale) / (vx + vy + RIDGE), 0.3, 3);
  const ax = clamp((cx + RIDGE * s) / (vx + RIDGE), s / ASPECT, s * ASPECT);
  const ay = clamp((cy + RIDGE * s) / (vy + RIDGE), s / ASPECT, s * ASPECT);
  return { ax, bx: mrx - ax * mux, ay, by: mry - ay * muy };
}

// Your stroke against a reference stroke once both are in the reference's frame: form,
// turn, placement (the centroids), length, direction.
function relative(u, r, t, placeTol) {
  const isDot = pathLength(r) < DOT;
  const f = form(u, r, isDot);
  const place = hyp(centroid(u), centroid(r));
  const len = lengthRatio(u, r, t.minLen);
  const shape = f.backwards ? f.back : f.fwd;
  const angle = isDot ? 0 : turn(u, r, f.backwards);
  const scores = { shape: part(shape, t.shape), angle: part(angle, t.angle), place: part(place, placeTol),
                   length: part(lengthErr(len, t), 1) };
  const score = f.backwards ? 0 : Math.min(...Object.values(scores));
  return { score, backwards: f.backwards, shape, angle, place, len, scores, isDot };
}

function reasonsOf(m) {
  const out = [];
  if (m.backwards) out.push('backwards');
  if (m.scores.shape < 0.5) out.push('shape');
  if (m.scores.angle < 0.5) out.push('angle');
  if (m.scores.place < 0.5) out.push('placement');
  if (m.scores.length < 0.5) out.push(m.len < 1 ? 'too short' : 'too long');
  return out;
}

// ── in context ───────────────────────────────────────────────────────────────
/**
 * The frame a no-ghost stroke is judged in: the strokes already accepted, fitted to the
 * reference's. Maps YOUR cell coordinates onto the reference's (the identity with nothing
 * written). The stroke being judged is not part of its own fit, or a misplaced stroke
 * would drag the frame after it. Whatever shows the writer where the next stroke goes
 * must go through the inverse of this (`framePlacer`), or it points where the judge
 * will not pass.
 */
export function contextFrame(written, ref) {
  const pairs = [];
  written.forEach((w, i) => {
    if (!ref[i]) return;
    const a = resample(w), b = resample(ref[i]);
    for (let k = 0; k < N; k++) pairs.push([a[k], b[k]]);
  });
  return fitAxes(pairs);
}

/**
 * The page transform (kanji units → page px) moved into the writer's own frame: where the
 * judge expects a stroke to be, for a writer whose earlier strokes set `fit`. `cell` is
 * the page rectangle `toCell` uses.
 */
export function framePlacer(transform, cell, fit) {
  return (pt) => {
    const p = transform(pt);
    const cx = (p.x - cell.x) / cell.w, cy = (p.y - cell.y) / cell.w;
    return { x: cell.x + ((cx - fit.bx) / fit.ax) * cell.w, y: cell.y + ((cy - fit.by) / fit.ay) * cell.w };
  };
}

/**
 * One stroke written with no ghost, judged against the strokes before it.
 * @param user      this stroke's points, in cells
 * @param written   the strokes already accepted, in cells, in order (stroke 0 first)
 * @param ref       the reference's strokes, in cells
 * @param index     the stroke expected (normally written.length)
 * @returns { pass, score 0–100, reasons[], wrote, backwards, shape, place, len, fit }
 */
export function contextStroke(user, written, ref, index, t = TOLERANCE.context) {
  if (user.length < 2) return { pass: false, score: 0, reasons: ['too short'], wrote: null };
  const fit = contextFrame(written, ref);
  const u = resample(apply(fit, user));
  // The first stroke has no frame: how big you write is not known yet, so its length and
  // place are judged loosely against the cell.
  const first = !written.length;
  const tt = first ? { ...t, long: t.long * 1.4, short: t.short / 1.4 } : t;
  const placeTol = first ? t.firstPlace : t.place;
  const m = relative(u, resample(ref[index]), tt, placeTol);
  const pass = m.score >= 0.5;
  let wrote = null;
  if (!pass && !onlyLength(m)) {
    let best = m.score + WRONG_STROKE_MARGIN;
    ref.forEach((r, j) => {
      if (j === index || j < written.length) return;
      const o = relative(u, resample(r), tt, placeTol);
      if (o.score >= 0.5 && o.score > best) { best = o.score; wrote = j; }
    });
  }
  return { pass, score: Math.round(m.score * 100), reasons: wrote !== null ? ['another stroke'] : pass ? [] : reasonsOf(m),
           wrote, backwards: m.backwards, shape: m.shape, angle: m.angle, place: m.place, len: m.len, fit };
}

// ── the form of a whole writing, for the log ─────────────────────────────────
/**
 * How a writing sits on the reference, as a number the log can keep: the strokes it has fitted
 * to the reference's by one scale and shift per axis (the judges' own `fitAxes`), and how far
 * they are from it AFTER that fit. The judges normalise this away before they judge, so a
 * writing that has crept smaller, or off to one side, or wider, passes and leaves no trace.
 * This is the trace. Read it as: `fit` maps your cell units onto the reference's, so your size
 * ÷ the reference's is 1/√(ax·ay), and the shift is `bx`, `by`; `resid` is the shape that is
 * left, as a mean distance in cells.
 *
 * Which strokes: with no `pairing` they are matched to the reference by position (the accepted
 * strokes of a trace or context writing, in order); a recall passes the judge's matching,
 * [[your stroke, its reference stroke, written backwards], …], so a stroke it matched out of
 * order still counts. A ridge pulls the fit toward no change when there is little to go on, so
 * `n` (strokes used) says how far to trust it. `null` when nothing is matched.
 */
export function formOf(strokes, ref, pairing = null) {
  const mine = strokes.filter((s) => s.length >= 2);
  const pick = pairing || mine.slice(0, ref.length).map((_, i) => [i, i, false]);
  const used = [];
  const pairs = [];
  for (const [i, j, backwards] of pick) {
    if (!mine[i] || !ref[j]) continue;
    const u = resample(mine[i]), r = resample(ref[j]);
    const uu = backwards ? reversed(u) : u;
    used.push([uu, r]);
    for (let k = 0; k < N; k++) pairs.push([uu[k], r[k]]);
  }
  if (!used.length) return null;
  const fit = fitAxes(pairs);
  let resid = 0;
  for (const [u, r] of used) {
    const f = apply(fit, u);
    for (let k = 0; k < N; k++) resid += Math.hypot(f[k].x - r[k].x, f[k].y - r[k].y);
  }
  return { n: used.length, fit, resid: resid / (used.length * N) };
}

/** The pairing `formOf` wants, read off a recall's result: the strokes the judge matched. */
export const pairingOf = (result) => (result?.strokes || [])
  .filter((s) => (s.status === 'ok' || s.status === 'wrong') && s.user !== null && s.user !== undefined)
  .map((s) => [s.user, s.ref, !!s.backwards]);

// ── the whole character ──────────────────────────────────────────────────────
// Every point of every stroke, weighted by the length it stands for.
function moments(strokes) {
  let w = 0, x = 0, y = 0;
  const pts = [];
  for (const s of strokes) {
    const r = resample(s);
    const each = Math.max(pathLength(s), 1e-3) / N;
    for (const p of r) { pts.push([p, each]); w += each; x += p.x * each; y += p.y * each; }
  }
  const c = { x: x / w, y: y / w };
  let spread = 0;
  for (const [p, each] of pts) spread += each * ((p.x - c.x) ** 2 + (p.y - c.y) ** 2);
  return { c, rms: Math.sqrt(spread / w) };
}

// The cheapest one-to-one assignment on a square cost matrix (Kuhn–Munkres, O(n³)).
export function hungarian(cost) {
  const n = cost.length;
  const u = new Array(n + 1).fill(0), v = new Array(n + 1).fill(0);
  const p = new Array(n + 1).fill(0), way = new Array(n + 1).fill(0);
  for (let i = 1; i <= n; i++) {
    p[0] = i;
    let j0 = 0;
    const minv = new Array(n + 1).fill(Infinity), used = new Array(n + 1).fill(false);
    do {
      used[j0] = true;
      const i0 = p[j0];
      let delta = Infinity, j1 = 0;
      for (let j = 1; j <= n; j++) {
        if (used[j]) continue;
        const cur = cost[i0 - 1][j - 1] - u[i0] - v[j];
        if (cur < minv[j]) { minv[j] = cur; way[j] = j0; }
        if (minv[j] < delta) { delta = minv[j]; j1 = j; }
      }
      for (let j = 0; j <= n; j++) {
        if (used[j]) { u[p[j]] += delta; v[j] -= delta; } else minv[j] -= delta;
      }
      j0 = j1;
    } while (p[j0] !== 0);
    do { const j1 = way[j0]; p[j0] = p[j1]; j0 = j1; } while (j0);
  }
  const rowToCol = new Array(n).fill(-1);
  for (let j = 1; j <= n; j++) if (p[j]) rowToCol[p[j] - 1] = j - 1;
  return rowToCol;
}

// Your strokes (already in the reference's frame) matched to the reference's. A stroke
// may stay unmatched at `unmatched` cost; a small nudge towards the same place in the
// order settles ties between strokes that look alike (三).
function match(us, rs, unmatched) {
  const m = us.length, n = rs.length, size = m + n;
  const BIG = 1e6;
  const cost = Array.from({ length: size }, () => new Array(size).fill(0));
  for (let i = 0; i < size; i++) for (let j = 0; j < size; j++) {
    if (i < m && j < n) {
      const d = Math.min(pairMean(us[i], rs[j]), pairMean(reversed(us[i]), rs[j]));
      cost[i][j] = d + Math.min(0.04, 0.01 * Math.abs(i - j));
    } else if (i < m) cost[i][j] = j - n === i ? unmatched : BIG;     // user i left unmatched
    else if (j < n) cost[i][j] = i - m === j ? unmatched : BIG;       // ref j left unmatched
  }
  const rowToCol = hungarian(cost);
  const userToRef = new Array(m).fill(null);
  for (let i = 0; i < m; i++) if (rowToCol[i] < n) userToRef[i] = rowToCol[i];
  return userToRef;
}

// The reference strokes, in your order, that are NOT on the longest run in the
// reference's order — the strokes written out of order.
function outOfOrder(seq) {
  const n = seq.length;
  if (!n) return [];
  const len = new Array(n).fill(1), prev = new Array(n).fill(-1);
  for (let i = 0; i < n; i++) for (let j = 0; j < i; j++) {
    if (seq[j] < seq[i] && len[j] + 1 > len[i]) { len[i] = len[j] + 1; prev[i] = j; }
  }
  let end = 0;
  for (let i = 1; i < n; i++) if (len[i] > len[end]) end = i;
  const keep = new Set();
  for (let i = end; i >= 0; i = prev[i]) keep.add(seq[i]);
  return seq.filter((s) => !keep.has(s));
}

/**
 * A character written from memory, judged when it is finished.
 * @param user  your strokes, in cells, in the order written
 * @param ref   the reference's strokes, in cells
 * @returns {
 *   pass, score 0–100,
 *   strokes: [{ ref, user, status: ok|wrong|missing|joined, backwards, shape, place, len, score, reasons }],
 *   extra:   [{ user, split }],      split: the reference stroke it continues, or null
 *   order:   the reference strokes written out of order,
 *   fit      your cell coordinates → the reference's
 * }
 */
/**
 * The two verdicts a recall carries, apart (SUMI-PHASES §B3.5, theory §4). SHAPE is whether it is the
 * character — every reference stroke matched and none extra. ORDER is whether the strokes came in
 * order. A right shape in the wrong order is REMEMBERED, WITH ORDER FLAGGED: not a plain fail. The
 * page acts on shape, and the trial records both (log.js `trialEvent`).
 * `null` where there is nothing to read them from (an abandoned or unjudged writing).
 */
export function recallVerdicts(result) {
  if (!result || !Array.isArray(result.strokes) || result.strokes.length === 0) return null;
  return {
    shape: result.strokes.every((s) => s.status === 'ok') && !(result.extra?.length),
    orderOk: !(Array.isArray(result.order) && result.order.length > 0),
  };
}

export function recallWriting(user, ref, t = TOLERANCE.recall, { refit = true } = {}) {
  const strokes = user.filter((s) => s.length >= 2);
  const rs = ref.map((r) => resample(r));
  if (!strokes.length) {
    return { pass: false, score: 0, strokes: rs.map((_, j) => ({ ref: j, user: null, status: 'missing', score: 0, reasons: ['missing'] })),
             extra: [], order: [], fit: { ...IDENTITY } };
  }

  // 1. Normalise by moments: centroid onto centroid, spread onto spread.
  const mu = moments(strokes), mr = moments(ref);
  const s = mr.rms / Math.max(1e-6, mu.rms);
  let fit = { ax: s, bx: mr.c.x - s * mu.c.x, ay: s, by: mr.c.y - s * mu.c.y };

  // 2–3. Match, refit on the matched pairs, match again — twice. The second refit weighs
  // each stroke by how well it already fits, so one misplaced stroke cannot drag the
  // frame after it and hide itself (a Cauchy weight, reweighted least squares).
  let userToRef = null;
  for (let round = 0; round < 3; round++) {
    const us = strokes.map((st) => resample(apply(fit, st)));
    userToRef = match(us, rs, t.unmatched);
    if (round === 2) break;
    const pairs = [];
    userToRef.forEach((j, i) => {
      if (j === null) return;
      const f = pairMean(us[i], rs[j]), b = pairMean(reversed(us[i]), rs[j]);
      const w = round === 0 ? 1 : 1 / (1 + (Math.min(f, b) / 0.04) ** 2);
      const raw = resample(strokes[i]);
      const a = f <= b ? raw : reversed(raw);
      for (let k = 0; k < N; k++) pairs.push([a[k], rs[j][k], w]);
    });
    if (refit && pairs.length >= N * Math.min(2, ref.length)) fit = fitAxes(pairs, Math.sqrt(fit.ax * fit.ay));
  }

  const us = strokes.map((st) => resample(apply(fit, st)));
  const refToUser = new Array(ref.length).fill(null);
  userToRef.forEach((j, i) => { if (j !== null) refToUser[j] = i; });

  // 4. Each reference stroke.
  const out = rs.map((r, j) => {
    const i = refToUser[j];
    if (i === null) return { ref: j, user: null, status: 'missing', score: 0, reasons: ['missing'] };
    const m = relative(us[i], r, t, t.place);
    return { ref: j, user: i, status: m.score >= 0.5 ? 'ok' : 'wrong', backwards: m.backwards,
             shape: m.shape, angle: m.angle, place: m.place, len: m.len, score: Math.round(m.score * 100), reasons: reasonsOf(m) };
  });

  // Joined: a missing stroke that a neighbour's match covers along with its own.
  for (const o of out) {
    if (o.status !== 'missing') continue;
    for (const nb of [o.ref - 1, o.ref + 1]) {
      const other = out[nb];
      if (!other || other.user === null) continue;
      const both = resample(nb < o.ref ? [...ref[nb], ...ref[o.ref]] : [...ref[o.ref], ...ref[nb]]);
      const u = us[other.user];
      const d = Math.min(pairMean(u, both), pairMean(reversed(u), both));
      if (d <= t.shape * 1.5) {
        // JOINED STROKES, A JUDGE OPTION, OFF BY DEFAULT (Dave, 2026-10-18, decision 50): off, the pair is `joined`
        // and the kanji fails on shape, as before; on (`joined: 'pass'`), one stroke drawn where the kanji has two
        // counts as both, as a brush writer often draws them, and `joined` stays among the reasons for the record.
        if (t.joined === 'pass') {
          o.status = 'ok'; o.user = other.user; o.reasons = ['joined'];
          other.status = 'ok'; other.reasons = ['joined'];
        } else { o.status = 'joined'; o.user = other.user; o.reasons = ['joined']; }
        break;
      }
    }
  }

  // Extra strokes, and whether one continues a neighbour (split).
  const extra = [];
  userToRef.forEach((j, i) => {
    if (j !== null) return;
    let split = null;
    for (const nb of [i - 1, i + 1]) {
      const rj = userToRef[nb];
      if (rj == null) continue;
      const joinedUser = resample(apply(fit, nb < i ? [...strokes[nb], ...strokes[i]] : [...strokes[i], ...strokes[nb]]));
      const d = Math.min(pairMean(joinedUser, rs[rj]), pairMean(reversed(joinedUser), rs[rj]));
      const alone = Math.min(pairMean(us[nb], rs[rj]), pairMean(reversed(us[nb]), rs[rj]));
      if (d < alone && d <= t.shape * 1.5) { split = rj; break; }
    }
    extra.push({ user: i, split });
  });
  for (const e of extra) if (e.split !== null) out[e.split].reasons = [...new Set([...out[e.split].reasons, 'split'])];

  // 5. Order, read off the matching.
  const seq = userToRef.filter((j) => j !== null);
  const order = outOfOrder(seq);
  if (t.order !== 'ignore') for (const j of order) out[j].reasons = [...new Set([...out[j].reasons, 'order'])];

  const splitRefs = new Set(extra.filter((e) => e.split !== null).map((e) => e.split));
  const scored = out.map((o) => {
    let sc = o.status === 'ok' || o.status === 'wrong' ? o.score : 0;
    if (t.order === 'fail' && order.includes(o.ref)) sc = Math.min(sc, 49);
    if (splitRefs.has(o.ref)) sc = Math.min(sc, 49);
    return sc;
  });
  const score = Math.round(scored.reduce((a, b) => a + b, 0) / (ref.length + extra.filter((e) => e.split === null).length));
  const pass = out.every((o) => o.status === 'ok') && !extra.length && (t.order !== 'fail' || !order.length);
  return { pass, score, strokes: out, extra, order, fit };
}

/**
 * A recall cut short — scribbled out before it was finished (scribble-erase.js) — judged as far as it went.
 * The whole judge would read the strokes not yet written as missing, and its fit would stretch a part of the
 * kanji over the whole of it, so a right first stroke would come out wrong. Instead the writing is judged
 * against the reference strokes it reached, read two ways: the first strokes in order (as most writers go),
 * and each stroke paired in the cell with the reference stroke it is nearest to (for one written out of
 * order). It is wrong only if both readings find a stroke wrong. Lenient on purpose: what it finds counts
 * against the writer (Dave, 2026-10-18: "if no wrong prior strokes were laid, then that doesnt carry a
 * penalty, but if they were, the judgement stands"). tools/erase-judge-check.mjs measures both errors.
 * @returns recallWriting's result, its `ref` indices the whole kanji's, with `reached`: the reference strokes
 *   judged. `strokes` holds only those; null when nothing was written.
 */
export function recallSoFar(user, ref, t = TOLERANCE.recall) {
  const strokes = user.filter((s) => s.length >= 2);
  if (!strokes.length || !ref.length) return null;
  // One stroke alone gives the refit nothing to hold it: free to stretch each axis, it would lay a diagonal
  // flat onto a horizontal. Judged against one reference stroke, it keeps the first fit, the same scale both ways.
  const judgeOn = (reached) => {
    const r = recallWriting(strokes, reached.map((j) => ref[j]), t, { refit: reached.length > 1 });
    const whole = (j) => (j === null || j === undefined ? j : reached[j]);
    return {
      ...r,
      strokes: r.strokes.map((s) => ({ ...s, ref: whole(s.ref) })),
      extra: r.extra.map((e) => ({ ...e, split: whole(e.split) })),
      order: r.order.map(whole),
      reached,
    };
  };
  const inOrder = judgeOn(ref.map((_, j) => j).slice(0, strokes.length));
  if (recallVerdicts(inOrder)?.shape) return inOrder;
  const near = match(strokes.map((s) => resample(s)), ref.map((r) => resample(r)), 1e3);
  const reached = [...new Set(near.filter((j) => j !== null))].sort((a, b) => a - b);
  if (reached.join() === inOrder.reached.join()) return inOrder;
  const nearest = judgeOn(reached);
  return recallVerdicts(nearest)?.shape ? nearest : inOrder;
}

/**
 * Which of the writer's strokes a failed recall keeps on the page: the ones that matched a reference stroke
 * right. A stroke judged wrong, one that joins two reference strokes, and an extra one wash away, as a wrong
 * stroke does in Lessons and Drill (Dave, 2026-10-17); the right ones stay, so what is left is what was known.
 * `user` indexes are into the strokes the judge was given (those of two or more points, in order).
 */
export function keptStrokes(result) {
  const keep = new Set(), drop = new Set();
  for (const st of result?.strokes || []) {
    if (st.user === null || st.user === undefined) continue;
    if (st.status === 'ok') keep.add(st.user); else drop.add(st.user);
  }
  for (const e of result?.extra || []) drop.add(e.user);
  return new Set([...keep].filter((u) => !drop.has(u)));
}

// ── judging a kept writing again ─────────────────────────────────────────────
/**
 * A writing as it was logged, judged again (the sink's re-judging, SUMI-JUDGE-ON-THE-SINK.md §2.2), in cell units:
 *   judge     'trace' | 'context' | 'recall'
 *   attempts  a trace's or context's every judged stroke in the order written: { i (the stroke asked for), ink,
 *             stood (whether it was accepted then) }. A context stroke is judged against the strokes that STOOD
 *             before it, as they stood then, so a change of verdict cannot rewrite the rest of the writing.
 *   strokes   a recall's ink, every stroke as written; `complete` false for one cut short (judged as far as it went)
 *   ref       the reference (referenceIn, referenceFromPaths); `t` the judge's tolerances for the cell
 * Returns { attempts: [the stroke judge's result for each attempt] } or { recall: recallWriting's result }.
 */
export function judgeAgain({ judge, attempts = [], strokes = [], complete = true }, ref, t) {
  if (judge === 'recall') return { recall: complete ? recallWriting(strokes, ref, t) : recallSoFar(strokes, ref, t) };
  const written = [];
  return {
    attempts: attempts.map((a) => {
      const r = judge === 'trace' ? traceStroke(a.ink, ref, a.i, t) : contextStroke(a.ink, written, ref, a.i, t);
      if (a.stood) written.push(a.ink);
      return r;
    }),
  };
}
