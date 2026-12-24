// TELLING LOOK-ALIKES APART (japanese-apps docs/SUMI-TELLING-LOOK-ALIKES.md, 2026-11-16): the look-alike that PASSES.
//
// A recall is judged loosely on purpose, so a kanji of the same stroke count that differs by one relation between two
// strokes passes as this one: 牛 for 午, 末 for 未, 堤 for 提 (88 such pairs at check size; tools/tells-bench.mjs).
// lookalike.js names another kanji once a writing has FAILED; this reads a writing that has passed.
//
// Tightening the judge is the wrong cure (it fails a hand's ordinary variation), and so is asking which model the whole
// writing fits better (an ordinary shift of one stroke counts as evidence: 2 to 7% of Dave's right writings read as the
// look-alike at the sizes these pairs differ by). What tells such a pair apart is one of three plain things, and only
// that is read, on the two strokes involved, in the writer's own frame:
//
//   poke / cross   a stroke crosses another and runs on past it, or stops at it (`poke`) or well short of it (`cross`)
//   touch          an end sits on a stroke, or stays clear of it
//   longer         which of two straight, near-parallel strokes is the longer
//
// THREE OUTCOMES, so it can be fair: `own` (this kanji), `unclear`, `other` (the look-alike). Only a writing clearly
// on the other side reads `other`. NOTHING HERE MOVES A VERDICT OR SHOWS ON A PAGE: since stage 1 a finished recall
// right in shape is read against every look-alike the table holds (`readAll`, from guide.js) and the reading is
// logged (log.js `tells`); the sink reads its kept recalls the same way, with this file pinned.
//
// No DOM, and nothing imported but the judge, so the sink can pin it beside assess.js and lookalike.js.
import { recallWriting, resample, pathLength, TOLERANCE } from './assess.js';

/** What counts as a tell between two models (cells). */
export const TELL = {
  touch: 0.03,        // an end this near a stroke sits on it
  poke: 0.07,         // a stroke that runs this far past another pokes through it
  apart: 0.08,        // an end this far from a stroke stays clear of it
  near: 0.5,          // a crossing belongs to the end it is nearer: within this share of the stroke's length
  parallel: 25,       // degrees: two strokes this close in direction can be compared for length
  straight: 0.85,     // start to end over length: straight enough to compare
  longer: 1.15,       // each model must have its longer stroke at least this many times the other
};

/** How a writing is read against a tell. */
export const READ = {
  stop: 0.25,         // of the model's poke (or gap): this much or less reads as stopping (touching)
  poke: 0.5,          // this much or more reads as poking through (staying clear)
  even: 1.1,          // the right stroke longer by this reads as this kanji
  longer: 1.15,       // the wrong stroke longer by this reads as the look-alike
  mm: 1.5,            // a tell whose whole difference is under twice this on the glass reads unclear at most
};

// The surest kind a pair has decides.
const RANK = { poke: 0, cross: 1, longer: 2, touch: 3 };

// ── geometry ─────────────────────────────────────────────────────────────────
function crossing(p, q, r, s) {                       // where segment pq meets rs, as a share of pq; or null
  const d1x = q.x - p.x, d1y = q.y - p.y, d2x = s.x - r.x, d2y = s.y - r.y, den = d1x * d2y - d1y * d2x;
  if (Math.abs(den) < 1e-12) return null;
  const t = ((r.x - p.x) * d2y - (r.y - p.y) * d2x) / den, u = ((r.x - p.x) * d1y - (r.y - p.y) * d1x) / den;
  return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? t : null;
}
function distToPath(p, path) {
  let best = Infinity;
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1], b = path[i], dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy;
    const t = l2 > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0;
    best = Math.min(best, Math.hypot(p.x - (a.x + dx * t), p.y - (a.y + dy * t)));
  }
  return best;
}

/**
 * How far stroke `P` runs past stroke `Q` from one of its ends (cells): the length of P between that end and its first
 * crossing of Q, looking no further along P than `within` of its length; where it does not cross there, MINUS the gap
 * from the end to Q. So 0.15 pokes through by 0.15, 0 sits on it, -0.1 stops 0.1 short.
 */
export function overshoot(P, Q, atStart, within = 0.8) {
  const p = atStart ? P : P.slice().reverse();
  const total = pathLength(p);
  let walked = 0;
  for (let i = 1; i < p.length; i++) {
    const L = Math.hypot(p[i].x - p[i - 1].x, p[i].y - p[i - 1].y);
    let best = null;
    for (let j = 1; j < Q.length; j++) {
      const t = crossing(p[i - 1], p[i], Q[j - 1], Q[j]);
      if (t !== null && (best === null || t < best)) best = t;
    }
    if (best !== null && walked + best * L <= within * total) return walked + best * L;
    walked += L;
    if (walked > within * total) break;
  }
  return -distToPath(p[0], Q);
}

const direction = (s) => Math.atan2(s[s.length - 1].y - s[0].y, s[s.length - 1].x - s[0].x) * 180 / Math.PI;
const straightness = (s) => Math.hypot(s[s.length - 1].x - s[0].x, s[s.length - 1].y - s[0].y) / Math.max(1e-6, pathLength(s));

// ── a pair's tells, from the two models ──────────────────────────────────────
// Loose enough that the look-alike's every stroke finds its partner in the kanji asked for.
const LAY = { ...TOLERANCE.recall, shape: 0.2, place: 0.4, angle: 60, long: 3, short: 0.3, unmatched: 0.5, order: 'ignore' };

/**
 * The look-alike's model laid on the asked-for kanji's: `{ a, b }`, both in the asked-for kanji's stroke order,
 * direction and frame (the judge's own matching and fit, model to model). `null` where the strokes do not pair off.
 */
export function layPair(refA, refB) {
  if (refA.length !== refB.length) return null;
  const r = recallWriting(refB, refA, LAY);
  if (r.extra.length || r.strokes.some((s) => s.user === null || s.user === undefined)) return null;
  const a = refA.map((s) => resample(s));
  const b = r.strokes.map((s) => {
    const p = resample(refB[s.user].map((q) => ({ x: r.fit.ax * q.x + r.fit.bx, y: r.fit.ay * q.y + r.fit.by })));
    return s.backwards ? p.reverse() : p;
  });
  return { a, b };
}

/**
 * What tells the kanji asked for (`refA`) from a look-alike of the same stroke count (`refB`), surest first:
 *   { kind: 'poke' | 'cross' | 'touch', i, j, atStart, a, b, size }   stroke i's end (its start if `atStart`) against
 *        stroke j; `a` and `b` are the overshoot in each model (cells)
 *   { kind: 'longer', i, j, a, b, size }   log(length i ÷ length j) in each model: opposite signs
 * Stroke numbers are the asked-for kanji's, from 0. `[]` where nothing of these kinds differs (七 and 十: a bend).
 */
export function tellsOf(refA, refB, L = TELL) {
  const pair = layPair(refA, refB);
  if (!pair) return [];
  const { a, b } = pair, n = a.length, out = [];
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    if (i === j) continue;
    for (const atStart of [true, false]) {
      // near this end, and anywhere along the stroke from it
      const na = overshoot(a[i], a[j], atStart, L.near), nb = overshoot(b[i], b[j], atStart, L.near);
      const fa = overshoot(a[i], a[j], atStart, 1), fb = overshoot(b[i], b[j], atStart, 1);
      const pa = na >= L.poke, pb = nb >= L.poke;
      if (pa !== pb) {
        // one model crosses near this end and pokes out; the other does not cross from this end at all
        const far = pa ? fb : fa;
        if (far <= L.touch) {
          out.push({ kind: far >= -0.06 ? 'poke' : 'cross', i, j, atStart, a: pa ? na : Math.min(fa, 0), b: pb ? nb : Math.min(fb, 0), size: pa ? na : nb });
          continue;
        }
      }
      // neither crosses: in one this end sits on the stroke, in the other it stays clear of it
      const lo = Math.min(fa, fb), hi = Math.max(fa, fb);
      if (hi <= L.touch && hi >= -L.touch && lo <= -L.apart) out.push({ kind: 'touch', i, j, atStart, a: fa, b: fb, size: hi - lo });
    }
  }
  const la = a.map(pathLength), lb = b.map(pathLength), da = a.map(direction);
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
    if (Math.min(straightness(a[i]), straightness(a[j]), straightness(b[i]), straightness(b[j])) < L.straight) continue;
    let turn = Math.abs(da[i] - da[j]); if (turn > 180) turn = 360 - turn;
    if (turn > L.parallel) continue;
    const ra = Math.log(la[i] / la[j]), rb = Math.log(lb[i] / lb[j]);
    if (ra * rb < 0 && Math.min(Math.abs(ra), Math.abs(rb)) >= Math.log(L.longer)) out.push({ kind: 'longer', i, j, a: ra, b: rb, size: Math.abs(ra - rb) });
  }
  return out.sort((x, y) => RANK[x.kind] - RANK[y.kind] || y.size - x.size);
}

// ── reading a writing ────────────────────────────────────────────────────────
/**
 * A recall's strokes as the judge matched them (`result`: recallWriting's), in the asked-for kanji's stroke order and
 * direction and in the judge's fit, so lengths are in the model's cells. `null` unless every model stroke has one.
 */
export function matchedStrokes(ink, result) {
  const strokes = (ink || []).filter((s) => s.length >= 2), out = [];
  for (const s of result?.strokes || []) {
    if (s.user === null || s.user === undefined || !strokes[s.user]) return null;
    const p = strokes[s.user].map((q) => ({ x: result.fit.ax * q.x + result.fit.bx, y: result.fit.ay * q.y + result.fit.by }));
    out[s.ref] = s.backwards ? p.reverse() : p;
  }
  return out.length ? out : null;
}

/**
 * A writing read against one look-alike's tells. `mine`: matchedStrokes'; `cellMm` the cell's side in millimetres.
 * Returns { verdict: 'own' | 'unclear' | 'other' | 'none', by: [{ tell, v, side }] } — `v` what was read (an overshoot
 * in cells, or the log of the two lengths' ratio), `none` where the pair has no tell.
 */
export function readTells(mine, tells, cellMm = 98, K = READ) {
  const floor = K.mm / Math.max(1, cellMm), by = [];
  for (const t of tells) {
    let side = 'unclear', v;
    if (t.kind === 'longer') {
      const li = pathLength(mine[t.i]), lj = pathLength(mine[t.j]);
      v = Math.log(li / lj);
      const s = Math.sign(t.a);                                   // the asked-for kanji's order of length
      // the same floor as a junction's: a difference in length under it on the glass says nothing either way
      if (Math.abs(li - lj) >= 2 * floor) side = s * v >= Math.log(K.even) ? 'own' : -s * v >= Math.log(K.longer) ? 'other' : 'unclear';
    } else {
      v = overshoot(mine[t.i], mine[t.j], t.atStart);
      const touch = t.kind === 'touch';
      // `far`: the model at the far end (the one that pokes through, or stays clear); `near` the other (stops, touches)
      const far = touch ? (t.a < t.b ? 'own' : 'other') : (t.a > t.b ? 'own' : 'other');
      const near = far === 'own' ? 'other' : 'own';
      // `size`: the model's poke, or for a touch the span between the two models' values; `d`: how far this writing
      // is along it. A poke or a crossing is measured from the stroke it crosses. A touch is measured from the touching
      // model's own value: that model may itself sit a little off the stroke (冗 against 欠: 0.028 cells, past a
      // quarter of the 0.07 gap), and measuring from the stroke read most of a right 冗 as unclear.
      // (Measured from the stopping model's value, a poke reads more right writings unclear on the bench, 1.8% to
      // 3.4%; a crossing catches more look-alikes but would read a stroke that reaches the other as crossing it.)
      const nearAt = near === 'own' ? t.a : t.b;
      const size = touch ? Math.abs(t.a - t.b) : Math.max(t.a, t.b);
      const d = touch ? nearAt - v : v;
      if (size >= 2 * floor) side = d >= Math.max(K.poke * size, floor) ? far : d <= K.stop * size ? near : 'unclear';
    }
    by.push({ tell: t, v, side });
  }
  if (!by.length) return { verdict: 'none', by };
  const top = by.filter((b) => b.tell.kind === by[0].tell.kind);    // `tells` come surest first
  const own = top.some((b) => b.side === 'own'), other = top.some((b) => b.side === 'other');
  return { verdict: other && !own ? 'other' : own && !other ? 'own' : 'unclear', by };
}

/** The verdicts a reading can have. */
export const VERDICTS = ['own', 'unclear', 'other', 'none'];

/**
 * A writing read against EVERY look-alike the table holds for the kanji asked for, as the log keeps it (stage 1).
 *   mine     matchedStrokes' (the writing's strokes as the judge matched them, in its fit)
 *   others   the table's entries for the kanji (public/data/tells.json `pairs[char]`): [{ c, tells }]
 * Returns [{ char, verdict, by }], one per look-alike, `by` only the tells that voted (the surest kind the pair has):
 * [{ tell, v, side }]. The look-alike's own model is not needed. An entry whose tells name a stroke the writing does
 * not have (a table built from another KanjiVG) is left out.
 */
export function readAll(mine, others, cellMm = 98, K = READ) {
  if (!Array.isArray(mine) || !mine.length) return [];
  const has = (k) => Number.isInteger(k) && Array.isArray(mine[k]) && mine[k].length >= 2;
  const out = [];
  for (const o of others || []) {
    if (!o || typeof o.c !== 'string' || !Array.isArray(o.tells) || !o.tells.every((t) => has(t.i) && has(t.j))) continue;
    const r = readTells(mine, o.tells, cellMm, K);
    const kind = r.by[0]?.tell.kind;
    out.push({ char: o.c, verdict: r.verdict, by: r.by.filter((b) => b.tell.kind === kind) });
  }
  return out;
}

/**
 * A recall that has passed on shape, read against the kanji's look-alikes of the same stroke count.
 *   ink, result   the strokes written (cells) and recallWriting's result for the kanji asked for
 *   own           { char, ref }
 *   others        [{ char, ref, tells? }] — `tells` from the table (public/data/tells.json), else found here
 * Returns the reading that matters most, { char, verdict, by }: a look-alike it reads as, else one it is unclear
 * against, else null (it reads as this kanji against every one, or there is nothing to read).
 */
export function tellApart(ink, result, own, others, { cellMm = 98, K = READ } = {}) {
  const mine = matchedStrokes(ink, result);
  if (!mine || !own?.ref || mine.length !== own.ref.length) return null;
  let worst = null;
  for (const o of others || []) {
    if (!o?.ref || o.char === own.char || o.ref.length !== own.ref.length) continue;
    const r = readTells(mine, o.tells || tellsOf(own.ref, o.ref), cellMm, K);
    if (r.verdict === 'other') return { char: o.char, ...r };
    if (r.verdict === 'unclear' && !worst) worst = { char: o.char, ...r };
  }
  return worst;
}
