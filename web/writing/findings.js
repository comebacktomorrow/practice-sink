// What to work on (japanese-apps docs/SUMI-KANJI-LIFE.md): only what holds across a set of writings, rolled up to the
// part it belongs to. Pure: the writing page draws it (served as /admin/writing/app/findings.js), and the read API's
// `sumi-writing` sends it to Sumi's library (src/writing.js `writingSummary`), so the two say the same.
//
// `L` is writingLife's payload for one kanji (its model, parts and alignments), `ws` the writings it is about (each
// with its strokeForms, parts, aligns, tries and order).

/** A point of KanjiVG's 109 box in the cell's units, as Sumi lays a kanji out (a 12% margin). */
const toCell = ([x, y]) => [0.12 + (x * 0.76) / 109, 0.12 + (y * 0.76) / 109];
const KIND_WORDS = { start: 'start', end: 'end', top: 'top', bottom: 'foot', left: 'left edge', right: 'right edge', level: 'line', line: 'line', middle: 'its middle' };
const memberName = (m) => `${m.part ?? 'the kanji'}'s stroke ${m.n}${m.kind === 'level' || m.kind === 'line' ? '' : ` (${KIND_WORDS[m.kind]})`}`;

/**
 * How well a set of writings fits the model (David: a fit summary on each batch). The shape left over once each
 * writing's size and place are taken out (`form.resid`), its median, graded: close, fair or loose (from the spread over
 * the kanji written so far: a quarter of writings are under 0.026 of the cell, a quarter over 0.035); and the share of
 * the model's strokes that passed the judge at the first attempt.
 */
export function gradeOf(ws) {
  // a teaching after a miss is written over the answer, and holds what was kept of the miss: not how the kanji is written
  const r = ws.filter((w) => !w.rewrite && Number.isFinite(w.form?.resid)).map((w) => w.form.resid).sort((a, b) => a - b);
  const med = r.length ? r[Math.floor(r.length / 2)] : null;
  let first = 0, firstOk = 0;
  for (const w of ws) {
    if (w.rewrite) continue;
    const seen = new Set();
    for (const t of w.tries || []) { if (seen.has(t.i)) continue; seen.add(t.i); first++; if (t.ok) firstOk++; }
  }
  return { med, n: r.length, grade: med == null ? null : med < 0.028 ? 'close' : med < 0.036 ? 'fair' : 'loose', first: first ? firstOk / first : null };
}

// ── what to work on ──
// Only what holds across the chosen writings: a stroke, a part or an alignment off the model the same way in at least
// two thirds of the writings that show it, and by more than a threshold (CONSISTENT, below). Each says whether the
// judge rejects it (its strokes were rejected in at least a quarter of their attempts here) or lets it pass, which is
// as much about how the judge is tuned as about the writing.
export const CONSISTENT = { share: 2 / 3, least: 3, angle: 10, offset: 2, len: 0.2, lenMm: 3, size: 0.12, shift: 1.5, align: 2, rejects: 0.25, partSpan: 0.12, stack: 0.025 };
export function findingsOf(L, ws) {
  const out = [];
  const mean = (v) => v.reduce((a, b) => a + b, 0) / v.length;
  // the same sign in enough of them, and big enough on average
  const steady = (vals, over) => {
    const v = vals.filter(Number.isFinite);
    if (v.length < CONSISTENT.least) return null;
    const m = mean(v);
    const same = v.filter((x) => Math.sign(x) === Math.sign(m) && Math.abs(x) >= over / 2).length;
    return Math.abs(m) >= over && same / v.length >= CONSISTENT.share ? { m, k: same, of: v.length } : null;
  };
  const tried = new Map(), failed = new Map();
  for (const w of ws) for (const t of w.tries || []) { tried.set(t.i + 1, (tried.get(t.i + 1) ?? 0) + 1); if (!t.ok) failed.set(t.i + 1, (failed.get(t.i + 1) ?? 0) + 1); }
  // The tag at the end (David, 2026-10-19): [warn] where the judge rejects it (a quarter of those strokes' attempts or
  // more, here), [hint] where it lets it pass but it is consistently off the model.
  const judge = (ns) => {
    const a = ns.reduce((x, n) => x + (tried.get(n) ?? 0), 0), r = ns.reduce((x, n) => x + (failed.get(n) ?? 0), 0);
    return a && r / a >= CONSISTENT.rejects ? `[warn]` : '[hint]';
  };
  // In words, not millimetres (David): "a little" past a threshold, "clearly" past twice it.
  const much = (m, t) => (Math.abs(m) >= 2 * t ? 'clearly' : 'a little');
  const where = (dx, dy, t) => [Math.abs(dx) >= t * 0.6 ? `${much(dx, t)} too far ${dx > 0 ? 'right' : 'left'}` : null,
    Math.abs(dy) >= t * 0.6 ? `${much(dy, t)} too ${dy > 0 ? 'low' : 'high'}` : null].filter(Boolean).join(' and ');
  const partOf = (n) => {
    let best = null;
    for (const p of L.parts) if (p.element && p.strokes.some(([a, b]) => n >= a && n <= b) && (!best || p.depth > best.depth)) best = p;
    return best?.element ? ` (${best.element})` : '';
  };
  const formed = ws.filter((w) => w.strokeForms);
  for (const n of Object.keys(L.model || {}).map(Number)) {
    const f = formed.map((w) => w.strokeForms[n]).filter(Boolean);
    if (f.some((x) => x.dot)) {
      const hx = steady(f.map((x) => x.cx), CONSISTENT.offset), hy = steady(f.map((x) => x.cy), CONSISTENT.offset);
      if (hx || hy) {
        const k = Math.min(...[hx, hy].filter(Boolean).map((h) => h.k)), of = Math.max(...[hx, hy].filter(Boolean).map((h) => h.of));
        out.push({ kind: 'stroke', n, sub: 'offset', at: 'mid', vec: [hx?.m ?? 0, hy?.m ?? 0], score: Math.hypot(hx?.m ?? 0, hy?.m ?? 0) / CONSISTENT.offset * k / of,
          text: `Stroke ${n}${partOf(n)} sits ${where(hx?.m ?? 0, hy?.m ?? 0, CONSISTENT.offset)} (${k} of ${of}) ${judge([n])}` });
      }
      continue;
    }
    const turn = steady(f.map((x) => x.angle), CONSISTENT.angle);
    if (turn) out.push({ kind: 'stroke', n, sub: 'turn', sign: Math.sign(turn.m), deg: turn.m, score: Math.abs(turn.m) / CONSISTENT.angle * turn.k / turn.of,
      text: `Stroke ${n}${partOf(n)} slants ${much(turn.m, CONSISTENT.angle)} ${turn.m > 0 ? 'clockwise' : 'anticlockwise'} of the model's (${turn.k} of ${turn.of}) ${judge([n])}` });
    for (const [end, xs, ys] of [['starts', 'sx', 'sy'], ['ends', 'ex', 'ey']]) {
      const hx = steady(f.map((x) => x[xs]), CONSISTENT.offset), hy = steady(f.map((x) => x[ys]), CONSISTENT.offset);
      if (hx || hy) {
        const k = Math.min(...[hx, hy].filter(Boolean).map((h) => h.k)), of = Math.max(...[hx, hy].filter(Boolean).map((h) => h.of));
        out.push({ kind: 'stroke', n, sub: 'offset', at: end === 'starts' ? 'start' : 'end', vec: [hx?.m ?? 0, hy?.m ?? 0], score: Math.hypot(hx?.m ?? 0, hy?.m ?? 0) / CONSISTENT.offset * k / of,
          text: `Stroke ${n}${partOf(n)} ${end === 'ends' && f.some((x) => x.hook) ? 'turns into its hook' : end} ${where(hx?.m ?? 0, hy?.m ?? 0, CONSISTENT.offset)} (${k} of ${of}) ${judge([n])}` });
      }
    }
    // a hook, measured apart from the stroke's body: its length against the model's hook
    const hooked = f.filter((x) => x.hook);
    if (hooked.length) {
      const h = steady(hooked.map((x) => x.hook.ratio - 1), 0.6);
      const mm = hooked.reduce((a, x) => a + x.hook.dmm, 0) / hooked.length;
      if (h && Math.abs(mm) >= CONSISTENT.lenMm && (h.m < 0 || h.m >= 1)) out.push({ kind: 'stroke', n, sub: 'hook', score: Math.abs(mm) / CONSISTENT.lenMm * h.k / h.of,
        text: h.m > 0 ? `The hook at the end of stroke ${n}${partOf(n)} is ${h.m >= 1.5 ? "clearly" : "a little"} too long, about ${(h.m + 1).toFixed(0)}× the model's (${h.k} of ${h.of}) ${judge([n])}`
          : `The hook at the end of stroke ${n}${partOf(n)} is ${h.m <= -0.9 ? 'missing' : 'too short'} (${h.k} of ${h.of}) ${judge([n])}` });
    }
    // length: only on a stroke long enough to measure, and only where it is off both as a share and in mm
    const len = f.some((x) => x.short) ? null : steady(f.map((x) => (Number.isFinite(x.len) && Math.abs(x.dlen) >= CONSISTENT.lenMm ? x.len - 1 : 0)), CONSISTENT.len);
    if (len) out.push({ kind: 'stroke', n, sub: 'len', sign: Math.sign(len.m), score: Math.abs(len.m) / CONSISTENT.len * len.k / len.of,
      text: `Stroke ${n}${partOf(n)} is ${much(len.m, CONSISTENT.len)} too ${len.m > 0 ? 'long' : 'short'} (${len.k} of ${len.of}) ${judge([n])}` });
  }
  const parted = ws.filter((w) => w.parts);
  for (const p of L.parts.filter((q) => q.element)) {
    const v = parted.map((w) => w.parts[p.position]).filter(Boolean);
    const ns = p.strokes.flatMap(([a, b]) => Array.from({ length: b - a + 1 }, (_, k) => a + k));
    // named with its strokes: KanjiVG can name two parts alike (識's 戈 at 17–19, and the 戈 it marks in 立's stroke 12)
    const pname = `${p.element} (stroke${ns.length > 1 ? 's' : ''} ${p.strokes.map(([a, b]) => (a === b ? `${a}` : `${a}–${b}`)).join(', ')})`;
    // a part of one stroke is that stroke, which the strokes above cover
    if (ns.length < 2) continue;
    // size: only on an axis the part spans enough of (a part that is one dot, or one level stroke, has no height)
    const span = (k) => {
      const vals = ns.flatMap((n) => (L.model[n] || []).map((q) => toCell(q)[k]));
      return vals.length ? Math.max(...vals) - Math.min(...vals) : 0;
    };
    const wd = span(0) >= CONSISTENT.partSpan ? steady(v.map((x) => x.w - 1), CONSISTENT.size) : null;
    const ht = span(1) >= CONSISTENT.partSpan ? steady(v.map((x) => x.h - 1), CONSISTENT.size) : null;
    for (const [h, word, axis] of [[wd, ['wide', 'narrow'], 0], [ht, ['tall', 'short'], 1]]) {
      if (h) out.push({ kind: 'part', part: p.position, sub: 'size', sign: Math.sign(h.m), axis, m: h.m, score: Math.abs(h.m) / CONSISTENT.size * h.k / h.of,
        text: `${pname} is ${much(h.m, CONSISTENT.size)} too ${h.m > 0 ? word[0] : word[1]} for its place (${h.k} of ${h.of}) ${judge(ns)}` });
    }
    const sx = steady(v.map((x) => x.dx), CONSISTENT.shift), sy = steady(v.map((x) => x.dy), CONSISTENT.shift);
    if (sx || sy) out.push({ kind: 'part', part: p.position, sub: 'shift', vec: [sx?.m ?? 0, sy?.m ?? 0], score: Math.hypot(sx?.m ?? 0, sy?.m ?? 0) / CONSISTENT.shift * 0.9,
      text: `${pname} sits ${where(sx?.m ?? 0, sy?.m ?? 0, CONSISTENT.shift)} in its place (${(sx ?? sy).k} of ${(sx ?? sy).of}) ${judge(ns)}` });
  }
  // The stack (Dave, 2026-10-25): parts laid one above another, each taking its share of the kanji's height, measured in
  // the whole kanji (a part in its parent's frame cannot see 冖 riding up in 夢). One finding at most: the part furthest
  // from its share; the shares add up, so another takes the difference.
  const stacked = ws.filter((w) => w.stack?.parts?.length);
  if (stacked.length >= CONSISTENT.least) {
    let best = null;
    for (const p of stacked[0].stack.parts) {
      const h = steady(stacked.map((w) => w.stack.parts.find((q) => q.position === p.position)?.share), CONSISTENT.stack);
      if (h && (!best || Math.abs(h.m) > Math.abs(best.h.m))) best = { p, h };
    }
    if (best) {
      const { p, h } = best, ax = stacked[0].stack.axis === 'y' ? 'height' : 'width';
      const ns = p.strokes, pname = `${p.element} (strokes ${ns[0]}–${ns[ns.length - 1]})`;
      out.push({ kind: 'part', part: p.position, sub: 'stack', sign: Math.sign(h.m), m: h.m, score: Math.abs(h.m) / CONSISTENT.stack * h.k / h.of,
        text: `${pname} takes ${much(h.m, CONSISTENT.stack)} too ${h.m > 0 ? 'much' : 'little'} of the kanji's ${ax}, about ${Math.round(Math.abs(h.m) * 100)}% ${h.m > 0 ? 'more' : 'less'} than the model's (${h.k} of ${h.of}) ${judge(ns)}` });
    }
  }
  // An alignment is one finding at most: the stroke furthest off the line it shares with the others (with two, that
  // is the pair being apart, and either can be named; the one the judge rejects more, or the first).
  (L.alignments || []).forEach((a, i) => {
    const rs = ws.map((w) => w.aligns?.[i]).filter(Array.isArray);
    let best = null;
    a.members.forEach((m, j) => {
      const h = steady(rs.map((r) => r[j]), CONSISTENT.align);
      if (h && (!best || Math.abs(h.m) > Math.abs(best.h.m) + 0.05 || (a.members.length === 2 && (failed.get(m.n) ?? 0) > (failed.get(best.m.n) ?? 0)))) best = { m, j, h };
    });
    if (!best) return;
    const { m, h } = best;
    const others = a.members.filter((x) => x !== m).map(memberName).join(' and ');
    const way = a.axis === 'y' ? (h.m > 0 ? 'too low' : 'too high') : (h.m > 0 ? 'too far right' : 'too far left');
    const shape = a.axis === 'y' ? 'level with' : 'upright with';
    out.push({ kind: 'align', guide: i, n: m.n, score: Math.abs(h.m) / CONSISTENT.align * h.k / h.of,
      text: `In the model, ${memberName(m)} is ${shape} ${others}; yours sits ${much(h.m, CONSISTENT.align)} ${way} (${h.k} of ${h.of}) ${judge(a.members.map((x) => x.n))}` });
  });
  const orders = ws.filter((w) => w.judge === 'recall');
  if (orders.length >= CONSISTENT.least) {
    const count = new Map();
    for (const w of orders) for (const i of w.order || []) count.set(i + 1, (count.get(i + 1) ?? 0) + 1);
    for (const [n, k] of count) if (k / orders.length >= CONSISTENT.share) out.push({ kind: 'stroke', n, score: 2 * k / orders.length,
      text: `Stroke ${n}${partOf(n)} comes out of order (${k} of ${orders.length} from memory) [warn]` });
  }
  return rollUp(L, out, formed, judge).sort((a, b) => b.score - a.score);
}

/**
 * Put each issue at the level it belongs to (David, 2026-10-19: most strokes are parts, not isolated). Strokes of one
 * part all turned the same way are the part slanted, said once. A stroke off where it should be because the part it
 * is in sits off (that part, or one holding it) is the part's, and is folded under it, unless it is off by more than
 * the part explains. A stroke long or short in a part too big or small that way is the part's too. What is folded
 * stays readable under the part's finding.
 */
function rollUp(L, out, formed, judge) {
  const named = L.parts.filter((p) => p.element);
  const strokesIn = (p) => p.strokes.flatMap(([a, b]) => Array.from({ length: b - a + 1 }, (_, k) => a + k));
  // the parts holding a stroke, the deepest first; only parts of two strokes or more
  const chainOf = (n) => named.filter((p) => strokesIn(p).length >= 2 && strokesIn(p).includes(n)).sort((a, b) => b.depth - a.depth);
  const nameOf = (p) => `${p.element} (strokes ${p.strokes.map(([a, b]) => (a === b ? `${a}` : `${a}–${b}`)).join(', ')})`;
  const isDot = (n) => formed.some((w) => w.strokeForms?.[n]?.dot);
  const gone = new Set();
  const fold = (into, f) => { (into.covers ||= []).push(f); into.score += 0.25 * f.score; gone.add(f); };

  // 1. Slants: the deepest part whose strokes (dots aside) turn the same way, two of them at least and two thirds of them.
  for (const p of [...named].sort((a, b) => b.depth - a.depth)) {
    const ns = strokesIn(p).filter((n) => !isDot(n));
    if (ns.length < 2) continue;
    for (const sign of [1, -1]) {
      const turns = out.filter((f) => !gone.has(f) && f.sub === 'turn' && f.sign === sign && ns.includes(f.n));
      if (turns.length < 2 || turns.length / ns.length < CONSISTENT.share) continue;
      const deg = Math.round(Math.abs(turns.reduce((a, f) => a + f.deg, 0) / turns.length));
      const slant = { kind: 'part', part: p.position, sub: 'slant', score: turns.reduce((a, f) => a + f.score, 0) / turns.length * 1.1,
        text: `${nameOf(p)} slants ${deg >= 2 * CONSISTENT.angle ? 'clearly' : 'a little'} ${sign > 0 ? 'clockwise' : 'anticlockwise'}: ${turns.length} of its ${ns.length} strokes turn that way ${judge(ns)}` };
      out.push(slant);
      for (const f of turns) fold(slant, f);
    }
  }
  // 2. Strokes off because their part is: the part shifts along the chain add up; what is left over is the stroke's.
  const shifts = out.filter((f) => f.sub === 'shift');
  const sizes0 = () => out.filter((f) => f.sub === 'size');
  for (const f of out.filter((x) => !gone.has(x) && x.sub === 'offset')) {
    const chain = chainOf(f.n).map((p) => ({ p, sh: shifts.find((x) => x.part === p.position) })).filter((c) => c.sh);
    if (!chain.length) continue;
    const sum = chain.reduce((a, c) => [a[0] + c.sh.vec[0], a[1] + c.sh.vec[1]], [0, 0]);
    const left = Math.hypot(f.vec[0] - sum[0], f.vec[1] - sum[1]);
    if (f.vec[0] * sum[0] + f.vec[1] * sum[1] > 0 && left < CONSISTENT.offset) fold(chain[0].sh, f);
  }
  // 2b. Strokes off because their part is too big or small: a part grown about its middle moves its top strokes up and
  // its bottom ones down. Where that (and any shift above) accounts for the stroke, it is the part's size.
  const mmPerCell = (() => { const px = formed.map((w) => w.cellPx).filter(Number.isFinite).sort((a, b) => a - b); return px.length ? px[Math.floor(px.length / 2)] / 6.4 : 1; })();
  for (const f of out.filter((x) => !gone.has(x) && x.sub === 'offset')) {
    const pts = (L.model[f.n] || []).map(toCell);
    if (!pts.length) continue;
    const at = f.at === 'start' ? pts[0] : f.at === 'end' ? pts[pts.length - 1] : [pts.reduce((a, q) => a + q[0], 0) / pts.length, pts.reduce((a, q) => a + q[1], 0) / pts.length];
    for (const p of chainOf(f.n)) {
      const own = sizes0().filter((x) => x.part === p.position);
      if (!own.length) continue;
      const all = strokesIn(p).flatMap((n) => (L.model[n] || []).map(toCell));
      const mid = [all.reduce((a, q) => a + q[0], 0) / all.length, all.reduce((a, q) => a + q[1], 0) / all.length];
      const want = [0, 0];
      for (const z of own) want[z.axis] = (at[z.axis] - mid[z.axis]) * z.m * mmPerCell;
      const left = Math.hypot(f.vec[0] - want[0], f.vec[1] - want[1]);
      if (f.vec[0] * want[0] + f.vec[1] * want[1] > 0 && left < CONSISTENT.offset) { fold(own[0], f); break; }
    }
  }
  // 2c. Several strokes of one part off the same way, though the part as measured inside its parent is not: the
  // strokes are measured in the whole kanji, so this is the part sitting off (with what holds it). Half its strokes at
  // least, two at least, each within 60° of their mean.
  const muchOf = (v) => (Math.abs(v) >= 2 * CONSISTENT.offset ? 'clearly' : 'a little');
  const dirWords = (v) => [Math.abs(v[0]) >= 0.5 ? `${muchOf(v[0])} too far ${v[0] > 0 ? 'right' : 'left'}` : null,
    Math.abs(v[1]) >= 0.5 ? `${muchOf(v[1])} too ${v[1] > 0 ? 'low' : 'high'}` : null].filter(Boolean).join(' and ');
  for (const p of [...named].sort((a, b) => b.depth - a.depth)) {
    const ns = strokesIn(p);
    if (ns.length < 2) continue;
    const offs = out.filter((f) => !gone.has(f) && f.sub === 'offset' && ns.includes(f.n));
    const by = new Map();
    for (const f of offs) (by.get(f.n) ?? by.set(f.n, []).get(f.n)).push(f);
    if (by.size < 2 || by.size / ns.length < 0.5) continue;
    const vecs = [...by.values()].map((fs) => [fs.reduce((a, f) => a + f.vec[0], 0) / fs.length, fs.reduce((a, f) => a + f.vec[1], 0) / fs.length]);
    const m = [vecs.reduce((a, v) => a + v[0], 0) / vecs.length, vecs.reduce((a, v) => a + v[1], 0) / vecs.length];
    const cos = (a, b) => (a[0] * b[0] + a[1] * b[1]) / (Math.hypot(...a) * Math.hypot(...b) || 1);
    if (!vecs.every((v) => cos(v, m) >= Math.cos(Math.PI / 3)) || Math.hypot(...m) < CONSISTENT.offset) continue;
    const drift = { kind: 'part', part: p.position, sub: 'drift', score: offs.reduce((a, f) => a + f.score, 0) / offs.length * 1.2,
      text: `${nameOf(p)} sits ${dirWords(m)}: ${by.size} of its ${ns.length} strokes are off that way ${judge(ns)}` };
    out.push(drift);
    for (const f of offs) fold(drift, f);
  }
  // 3. Strokes long or short in a part too big or small that way.
  const sizes = out.filter((f) => f.sub === 'size');
  for (const f of out.filter((x) => !gone.has(x) && x.sub === 'len')) {
    const holder = chainOf(f.n).map((p) => sizes.find((x) => x.part === p.position && x.sign === f.sign)).find(Boolean);
    if (holder) fold(holder, f);
  }
  return out.filter((f) => !gone.has(f));
}

