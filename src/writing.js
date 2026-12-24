import { createHash } from 'node:crypto';
// The writing page's payloads (japanese-apps docs/SUMI-KANJI-LIFE.md): what Sumi's trials say about how each
// kanji has been written, read straight from Layer 0. Sumi's trials carry their ink (the strokes that stand), the
// strokes the judge rejected (`miss_ink`) and how the writing sat on the model (`form`) since sumi-kanji#62; older
// trials have none of the three and are still listed, with their facts.
//
// Description only. Nothing here is a score, and nothing feeds the leech score, the plan or anything Sumi reads:
// writing may say something about the mechanism of an error, never about how strong a recognition is
// (LEECH-CUSTODY §4).

import { alignmentReadings, alignmentsOf, balanceOf, FORM_LIMITS, partForms, stackForms, stretchOf, strokeForms, touchForms } from './writingform.js';
import { JUDGE_VERSION, judgeWritingAgain, pathsFor, referenceFor } from './judgeagain.js';
import { CONSISTENT, findingsOf, gradeOf } from '../web/writing/findings.js';
import { TUNING } from '../vendor/sumi-judge/assess.js';
import { lookalike } from '../vendor/sumi-judge/lookalike.js';
import { readKept, referenceCache, tellLabelsFor, tellsFor, worstOf, TELLS_TABLE } from './tells.js';

/** Whether Sumi counts a stroke as failed (log.js `fold`), as rollups.js reads it. */
const strokeFailed = (s) => s.pass === false || (typeof s.status === 'string' && s.status !== 'ok')
  || (Array.isArray(s.reasons) && s.reasons.length > 0 && s.pass !== true);

const parse = (row) => {
  try {
    return { ...JSON.parse(row.line), id: row.id, ts: row.ts };
  } catch {
    return null;
  }
};

function sumiTrials(db, char = null) {
  const sql = "SELECT id, ts, line FROM events WHERE producer = 'sumi' AND kind = 'trial'"
    + (char ? " AND json_extract(line, '$.char') = ?" : '') + ' ORDER BY ts, id';
  return db.prepare(sql).all(...(char ? [char] : [])).map(parse).filter((t) => t && typeof t.char === 'string');
}

/**
 * The sheets that hold a kanji (the `sheet` events naming it), oldest first: a lesson, a drill, a worksheet, a review.
 * `id` is the sheet's own `sheet_id` where it has one (Sumi since 2026-10-19), else its event id.
 */
function sheetsFor(db, char) {
  const out = [];
  for (const row of db.prepare("SELECT id, ts, line FROM events WHERE producer = 'sumi' AND kind = 'sheet' ORDER BY ts").all()) {
    const s = parse(row);
    if (!s || !Array.isArray(s.chars) || !s.chars.includes(char)) continue;
    out.push({ id: typeof s.sheet_id === 'string' ? s.sheet_id : s.id, named: typeof s.sheet_id === 'string', session: s.session ?? null,
      function: s.function ?? null, recipe: s.recipe ?? null, startedAt: s.started_at ?? null, endedAt: s.ended_at ?? s.ts,
      end: s.end ?? null, taught: s.taught === true });
  }
  return out;
}

/**
 * Which sheet each writing was on: the one it names (`sheet_id`), or, for a writing from before trials named their
 * sheet, the sheet of the same session whose time it falls within. A writing on no sheet goes in a batch of its own
 * session, so every writing is in exactly one batch.
 */
function batchesFor(trials, sheets) {
  const byId = new Map(sheets.map((s) => [s.id, s]));
  const slack = 2000;  // ms either side: a sheet's first writing can be judged a moment before it records its start
  const within = (t, s) => s.session === t.session && s.startedAt && Date.parse(t.ts) >= Date.parse(s.startedAt) - slack
    && Date.parse(t.ts) <= Date.parse(s.endedAt) + slack;
  const batchOf = new Map();
  const loose = new Map();
  for (const t of trials) {
    let s = typeof t.sheet_id === 'string' ? byId.get(t.sheet_id) : null;
    if (!s && typeof t.sheet_id !== 'string') s = sheets.find((x) => !x.named && within(t, x)) ?? null;
    if (s) { batchOf.set(t.id, s.id); continue; }
    const key = `session:${t.session ?? '?'}:${t.sheet_id ?? ''}`;
    if (!loose.has(key)) loose.set(key, { id: key, named: false, session: t.session ?? null, function: t.function ?? null, recipe: t.recipe ?? null,
      startedAt: t.ts, endedAt: t.ts, end: null, taught: false, sheetless: true });
    loose.get(key).endedAt = t.ts;
    batchOf.set(t.id, key);
  }
  const all = [...sheets, ...loose.values()].map((b) => {
    const ws = trials.filter((t) => batchOf.get(t.id) === b.id);
    const mm = ws.map((t) => t.cell_mm).filter(Number.isFinite).sort((a, c) => a - c);
    return { id: b.id, function: b.function, recipe: b.recipe, startedAt: b.startedAt ?? ws[0]?.ts ?? null, endedAt: b.endedAt,
      end: b.end, taught: b.taught, sheetless: b.sheetless === true, writings: ws.length, inked: ws.filter((t) => Array.isArray(t.ink)).length,
      cellMm: mm.length ? mm[Math.floor(mm.length / 2)] : null };
  }).filter((b) => b.writings > 0).sort((a, c) => (a.startedAt < c.startedAt ? -1 : 1));
  return { batches: all, batchOf };
}

/** Other kanji that have each element of this one, from the terrain's part tree: the ones written in Sumi first. */
function relatedFor(terrain, parts, char, written) {
  const tdb = terrain?.db;
  if (!tdb || !parts.length) return {};
  const q = tdb.prepare("SELECT DISTINCT s.characters FROM layout l JOIN subject s ON s.id = l.subject WHERE l.element = ? AND s.characters != ? AND s.type = 'kanji'");
  const out = {};
  for (const el of new Set(parts.map((p) => p.element).filter(Boolean))) {
    const chars = q.pluck().all(el, char);
    out[el] = [...chars.filter((c) => written.has(c)), ...chars.filter((c) => !written.has(c))].slice(0, 40)
      .map((c) => ({ char: c, written: written.has(c) }));
    out[el].total = chars.length;
  }
  return Object.fromEntries(Object.entries(out).map(([k, v]) => [k, { kanji: v, total: v.total }]));
}

function refOf(t) {
  if (t.judge !== 'recall') return t.ink.map((_, k) => k + 1);
  const out = t.ink.map(() => null);
  for (const f of Array.isArray(t.strokes) ? t.strokes : []) {
    if (f && Number.isInteger(f.user) && Number.isInteger(f.i) && f.user < out.length && (f.status === 'ok' || f.status === 'wrong')) out[f.user] = f.i + 1;
  }
  return out;
}

const rejectedIn = (t) => (Array.isArray(t.strokes) ? t.strokes.filter((s) => s && strokeFailed(s)).length : 0);
const isCheck = (t) => t.function === 'check' && t.rewrite !== true;

/**
 * RATES THAT ALLOW FOR HOW MUCH THERE IS (David, 2026-10-25: rejections are "not just sum", they need to take the
 * number of strokes and of writings into account): a rate per stroke judged, drawn towards the rate over every kanji
 * by this many strokes' worth of it, so a kanji written twice is not the most rejected for one slip.
 */
export const RATE_PRIOR = 60;
const shrunk = (k, n, prior) => (n + RATE_PRIOR > 0 ? (k + prior * RATE_PRIOR) / (n + RATE_PRIOR) : null);

/**
 * Every kanji Sumi has a trial for: how much, how it went, and whether its ink is kept. Most recent first.
 *   rejected  strokes the judge failed, summed; `judged` the strokes it judged (a recall's every reference stroke, a
 *             stroke by stroke writing's every attempt); `rejectRate` the share failed, drawn towards the share over
 *             every kanji (RATE_PRIOR)
 *   warned    the form layer's notes on practice writings, as Sumi logged them (weak form: a note, never a fail);
 *             `practised` the strokes of those writings; `warnRate` notes per stroke, drawn the same way
 */
export function writingKanji(db) {
  const by = new Map();
  for (const t of sumiTrials(db)) {
    const k = by.get(t.char) ?? { char: t.char, writings: 0, inked: 0, checks: 0, missed: 0, rejected: 0, judged: 0, warned: 0, practised: 0, first: t.ts, last: t.ts };
    k.writings++;
    if (Array.isArray(t.ink)) k.inked++;
    if (isCheck(t) && t.complete !== false) {
      k.checks++;
      if (t.correct === false) k.missed++;
    }
    k.rejected += rejectedIn(t);
    k.judged += Array.isArray(t.strokes) ? t.strokes.filter((s) => s && Number.isInteger(s.i)).length : 0;
    if (Array.isArray(t.form_notes) && t.rewrite !== true && Number.isInteger(t.strokes_expected)) {
      k.warned += t.form_notes.length;
      k.practised += t.strokes_expected;
    }
    k.last = t.ts;
    by.set(t.char, k);
  }
  const all = [...by.values()];
  const sum = (key) => all.reduce((a, k) => a + k[key], 0);
  const rejectPrior = sum('judged') ? sum('rejected') / sum('judged') : 0, warnPrior = sum('practised') ? sum('warned') / sum('practised') : 0;
  for (const k of all) {
    k.rejectRate = k.judged ? shrunk(k.rejected, k.judged, rejectPrior) : null;
    k.warnRate = k.practised ? shrunk(k.warned, k.practised, warnPrior) : null;
  }
  return all.sort((a, b) => (a.last < b.last ? 1 : a.last > b.last ? -1 : 0));
}

/**
 * The model from the terrain, where it has it (kanji-terrain T6.1 `stroke`, T6 `layout`): the kanji's strokes in
 * KanjiVG's 109 box, by number, and its part tree. Null pieces where the terrain is older or does not draw the kanji.
 */
export function modelFor(terrain, char) {
  const tdb = terrain?.db;
  if (!tdb) return { strokes: null, parts: [] };
  const sid = tdb.prepare("SELECT id FROM subject WHERE type = 'kanji' AND characters = ?").pluck().get(char);
  if (sid == null) return { strokes: null, parts: [] };
  const has = (t) => tdb.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t);
  const strokes = has('stroke')
    ? Object.fromEntries(tdb.prepare('SELECT stroke, points FROM stroke WHERE subject = ? ORDER BY stroke').all(sid).map((r) => [r.stroke, JSON.parse(r.points)]))
    : null;
  // KanjiVG's stroke types (㇔ a dot, ㇓ a sweep, …), for reading a stroke by what it is
  const types = has('stroke')
    ? Object.fromEntries(tdb.prepare('SELECT stroke, type FROM stroke WHERE subject = ? ORDER BY stroke').all(sid).map((r) => [r.stroke, r.type]))
    : {};
  const parts = has('layout')
    ? tdb.prepare('SELECT position, element, path, depth, strokes FROM layout WHERE subject = ? ORDER BY position').all(sid)
      .map((r) => ({ ...r, strokes: JSON.parse(r.strokes) }))
    : [];
  return { strokes: strokes && Object.keys(strokes).length ? strokes : null, parts, types };
}

/**
 * One kanji's life: each writing with its ink and facts and its batch (the sheet it was on), the milestones marked,
 * and where its strokes were rejected. Milestones (SUMI-KANJI-LIFE §3, David's choice): `first` the earliest writing;
 * `taught` the last writing of the lesson that taught it; `check` each check that was not a rewrite; and `latest`, the
 * most recent writing where it is none of those.
 */
export function writingLife(db, char, terrain = null) {
  const trials = sumiTrials(db, char);
  const model = modelFor(terrain, char);
  const sheets = sheetsFor(db, char);
  const { batches, batchOf } = batchesFor(trials, sheets);
  // Where the model's strokes line up across its parts (writingform.js), for the guide lines and how a writing keeps them.
  const aligns = model.strokes && model.parts.length ? alignmentsOf(model.strokes, model.parts, 5, model.types) : [];
  const marks = new Map();
  const mark = (t, m) => { if (t) (marks.get(t.id) ?? marks.set(t.id, []).get(t.id)).push(m); };
  mark(trials[0], 'first');
  for (const s of sheets.filter((x) => x.taught)) {
    // The lesson's last finished writing that was not a rewrite: the kanji as the lesson left it.
    const lesson = trials.filter((t) => batchOf.get(t.id) === s.id && t.complete !== false && t.rewrite !== true);
    mark(lesson[lesson.length - 1], 'taught');
  }
  for (const t of trials) if (isCheck(t) && t.complete !== false) mark(t, 'check');
  // The latest writing, where it is no milestone already (David, 2026-10-19).
  const last = [...trials].reverse().find((t) => t.complete !== false && t.rewrite !== true);
  if (last && !marks.has(last.id)) mark(last, 'latest');

  // Where the strokes were rejected, over every writing: by reference stroke, how often and why.
  const byStroke = new Map();
  for (const t of trials) {
    for (const s of Array.isArray(t.strokes) ? t.strokes : []) {
      if (!s || !Number.isInteger(s.i) || !strokeFailed(s)) continue;
      const r = byStroke.get(s.i) ?? { i: s.i, rejected: 0, reasons: {} };
      r.rejected++;
      for (const why of Array.isArray(s.reasons) && s.reasons.length ? s.reasons : ['wrong']) r.reasons[why] = (r.reasons[why] ?? 0) + 1;
      byStroke.set(s.i, r);
    }
  }
  const written = new Set(writingKanji(db).map((k) => k.char));
  const labels = labelsFor(db, trials.map((t) => t.id));
  // Writings of the wrong kanji, or abandoned far from it, set aside (David, 2026-10-19: 提's drill holds a 業): ANOTHER
  // KANJI written (David, 2026-10-24: 識 for 提 in review, 次 on 提's page): the trial says so (Sumi's `wrote`), or a
  // miss from memory is one, read with Sumi's own lookalike.js against the other kanji written here; the shape left
  // over once size and place are fitted is far beyond the kanji's own (three times its median, and past 0.06 of the
  // cell); or there are clearly more strokes than the kanji has. Out of the stacks and findings by default. Set aside
  // or put back on the writing page (`writing_aside`) wins over all of these.
  const resids = trials.map((t) => t.form?.resid).filter(Number.isFinite).sort((a, b) => a - b);
  const medianResid = resids.length ? resids[Math.floor(resids.length / 2)] : null;
  const marked = asidesFor(db, trials.map((t) => t.id));
  // How each kept recall right in shape reads against its look-alikes (tells.js), the worst of them, for a tag on its
  // drawing. Read only: nothing here sets a writing aside or moves a verdict for it.
  const tellRef = tellsFor(char) ? referenceFor(terrain, char) : null;
  const worstTell = (t) => (tellRef ? worstOf(readKept({ judge: t.judge, complete: t.complete !== false, correct: t.correct, ink: t.ink,
    tuning: t.tuning, cellMm: t.cell_mm, cellPx: t.cell_px }, tellRef, char)) : null);
  const others = otherKanji(terrain, char, written);
  const wroteOf = (t) => {
    if (typeof t.wrote === 'string' && t.wrote) return t.wrote;
    if (t.rewrite === true || t.judge !== 'recall' || t.correct === true || t.pass === true || !Array.isArray(t.ink) || !others.any) return null;
    const own = cellRef(model.strokes);
    if (!own) return null;
    const ink = t.ink.map((st) => st.map(([x, y]) => ({ x, y })));
    return lookalike(ink, { char, ref: own, score: t.complete !== false && Number.isFinite(t.score) ? t.score : undefined }, others.list())?.char ?? null;
  };
  const asideOf = (t, wrote) => {
    if (marked.get(t.id) === 1) return 'marked';
    if (marked.get(t.id) === 0) return null;
    // a teaching after a miss is never in the stacks or findings, so there is nothing to set it aside from
    if (t.rewrite === true) return null;
    if (wrote) return 'other';
    if (!Array.isArray(t.ink)) return null;
    if (medianResid != null && Number.isFinite(t.form?.resid) && t.form.resid > Math.max(3 * medianResid, 0.06)) return 'shape';
    if (Number.isInteger(t.strokes_expected) && t.ink.length > t.strokes_expected + 1) return 'strokes';
    return null;
  };

  return {
    char,
    writings: trials.map((t) => ({ t, wrote: wroteOf(t) })).map(({ t, wrote }) => ({
      id: t.id, ts: t.ts, function: t.function ?? null, judge: t.judge ?? null, repetition: t.repetition ?? null,
      correct: t.correct ?? null, rewrite: t.rewrite === true, complete: t.complete !== false, help: t.help ?? null,
      strokesExpected: t.strokes_expected ?? null, cellPx: t.cell_px ?? null, cellMm: t.cell_mm ?? null, batch: batchOf.get(t.id),
      ink: Array.isArray(t.ink) ? t.ink : null, missInk: Array.isArray(t.miss_ink) ? t.miss_ink : null,
      form: t.form ?? null, rejected: rejectedIn(t), marks: marks.get(t.id) ?? [], labelled: Object.keys(labels[t.id] ?? {}).length, setAside: asideOf(t, wrote),
      wrote, putBack: marked.get(t.id) === 0,
      // the worst reading against a look-alike of the same stroke count ({ c, verdict }), or null where none was read
      tells: worstTell(t),
      // Forgot pressed (a miss said so); with no ink, nothing was written before it
      forgot: Array.isArray(t.hints) && t.hints.some((h) => h?.tape === 'forgot'),
      // the tolerances it was judged by, for drawing what the judge accepts
      tuning: t.tuning && typeof t.tuning === 'object' ? t.tuning : null, grid: onGrid(t),
      // Every stroke judged, as the judge saw it (0-based `i`, passed, why not), so the page can count over any choice
      // of writings: a trace's or context's every attempt, a recall's every reference stroke.
      tries: (Array.isArray(t.strokes) ? t.strokes : []).filter((x) => x && Number.isInteger(x.i))
        .map((x) => ({ i: x.i, ok: !strokeFailed(x), ...(Array.isArray(x.reasons) && x.reasons.length ? { why: x.reasons } : {}),
          // the judge's own measures, for the form layer: what a tighter reading would say of the same stroke
          ...(['shape', 'angle', 'place', 'len', 'offset', 'reach'].some((k) => Number.isFinite(x[k]))
            ? { m: Object.fromEntries(['shape', 'angle', 'place', 'len', 'offset', 'reach'].filter((k) => Number.isFinite(x[k])).map((k) => [k, x[k]])) } : {}) })),
      // Which reference stroke each stroke of ink is (1-based; null for one the judge matched to none), so the page can
      // colour by part: a trace's or context's ink is in order, a recall's is read through the judge's matching.
      refOf: Array.isArray(t.ink) ? refOf(t) : null,
      // How each part sat against the model, measured against its parent (writingform.js); none without ink or model.
      parts: Array.isArray(t.ink) && model.strokes && model.parts.length
        ? partForms({ ink: t.ink, judge: t.judge, strokeFacts: t.strokes, cellPx: t.cell_px }, model.strokes, model.parts, model.types) : null,
      // Each stroke against the model's, signed (which way it turns, where it starts and ends, how long), and how the
      // writing keeps each of the model's alignments; both in the whole kanji's frame.
      strokeForms: Array.isArray(t.ink) && model.strokes ? strokeForms({ ink: t.ink, judge: t.judge, strokeFacts: t.strokes, cellPx: t.cell_px }, model.strokes, model.types) : null,
      // Which strokes touch, and where the ink's balance sits, against the model (Dave, 2026-10-26)
      touch: Array.isArray(t.ink) && model.strokes ? touchForms({ ink: t.ink, judge: t.judge, strokeFacts: t.strokes, cellPx: t.cell_px }, model.strokes) : null,
      balance: Array.isArray(t.ink) && model.strokes ? balanceOf({ ink: t.ink, judge: t.judge, strokeFacts: t.strokes, cellPx: t.cell_px }, model.strokes) : null,
      // How much taller or squatter than the model it is written (Dave, 2026-10-26: lined up hides it)
      stretch: Array.isArray(t.ink) && model.strokes ? stretchOf({ ink: t.ink, judge: t.judge, strokeFacts: t.strokes, cellPx: t.cell_px }, model.strokes) : null,
      // Where its stacked parts begin in the whole kanji (Dave, 2026-10-25: 冖 riding up in 夢); none where it is no stack.
      stack: Array.isArray(t.ink) && model.strokes && model.parts.length ? stackForms({ ink: t.ink, judge: t.judge, strokeFacts: t.strokes, cellPx: t.cell_px }, model.strokes, model.parts, model.types) : null,
      aligns: Array.isArray(t.ink) && aligns.length ? alignmentReadings({ ink: t.ink, judge: t.judge, strokeFacts: t.strokes, cellPx: t.cell_px }, model.strokes, aligns, model.types) : null,
      order: Array.isArray(t.order) && t.order.length ? t.order : null,
    })),
    batches,
    strokes: [...byStroke.values()].sort((a, b) => a.i - b.i),
    // The model, in KanjiVG's 109 box (the page lays it in the cell as Sumi does), the part tree, and the other kanji
    // that share each part (written in Sumi first), to go to.
    formTuning: FORM_TUNING,
    model: model.strokes, types: model.types ?? {}, parts: model.parts, related: relatedFor(terrain, model.parts, char, written),
    alignments: aligns,
  };
}

// ── one writing up close, and David's verdicts on the judge ─────────────────
// (japanese-apps docs/SUMI-JUDGE-ON-THE-SINK.md §2.3, step 1 of §4.) A writing's attempts in the order the judge saw
// them, each with its ink, its verdict, its measures and the tolerances it was held to; and a label on each, the judge
// right or wrong, kept in `judge_label`.

const MEASURES = ['offset', 'reach', 'shape', 'angle', 'place', 'len', 'score'];
// ── setting aside ──
/** A kanji's strokes in KanjiVG's box as the judges take a reference: in a cell's units (Sumi's cellTransform, 12%). */
const cellRef = (strokes) => (strokes ? Object.keys(strokes).map(Number).sort((a, b) => a - b)
  .map((n) => strokes[n].map(([x, y]) => ({ x: 0.12 + (x * 0.76) / 109, y: 0.12 + (y * 0.76) / 109 }))) : null);
/** The other kanji written here, as lookalike.js takes them, read from the terrain once and only when asked. */
function otherKanji(terrain, char, written) {
  const chars = terrain ? [...written].filter((c) => c !== char) : [];
  let refs = null;
  return { any: chars.length > 0, list: () => (refs ??= chars.map((c) => ({ char: c, ref: cellRef(modelFor(terrain, c).strokes) })).filter((o) => o.ref)) };
}
/** Writings set aside (1) or put back (0) on the writing page, by trial id. */
export function asidesFor(db, ids) {
  const out = new Map();
  const q = db.prepare('SELECT aside FROM writing_aside WHERE trial_id = ?');
  for (const id of ids) { const r = q.get(id); if (r) out.set(id, r.aside); }
  return out;
}
/**
 * Set a writing aside (`aside` '1'), put it back ('0'), or leave it to the sink again (''). Refuses a trial that is not
 * Sumi's. Returns the row as stored, or null when cleared.
 */
export function setAside(db, { trial, aside, now = () => new Date() }) {
  if (!db.prepare("SELECT 1 FROM events WHERE id = ? AND producer = 'sumi' AND kind = 'trial'").get(trial)) throw new Error('no such trial');
  if (aside === '' || aside == null) {
    db.prepare('DELETE FROM writing_aside WHERE trial_id = ?').run(trial);
    return null;
  }
  if (aside !== '1' && aside !== '0') throw new Error('aside must be 1, 0 or empty');
  const at = now().toISOString();
  db.prepare(`INSERT INTO writing_aside (trial_id, aside, at) VALUES (?, ?, ?)
    ON CONFLICT (trial_id) DO UPDATE SET aside = excluded.aside, at = excluded.at`).run(trial, Number(aside), at);
  return { aside: Number(aside), at };
}

export const LABELS = ['right', 'wrong'];

// ── washed lesson strokes, for David to label (D30) ──────────────────────────
/**
 * D30 (David, 2026-11-15, the judge review's recommendation 10): trace strictness in lessons is re-checked on live
 * writing. David labels a sample of the lesson strokes the trace judge washed, and the tolerances move only where he
 * would call the strokes right; no number is chosen in advance.
 *
 * The queue is every washed attempt of a lesson's trace (function `introduce`, not a rewrite) that has its ink and was
 * washed on a tolerance (off the line, turned, too long or short, part of the stroke missed), not for a structural
 * reason (another stroke written, or backwards). It is in a pinned random order (sha256 of the seed and the attempt), so
 * labelling from the top is a random sample, and the order holds as new lessons are written (each finds its place).
 */
export const WASHED_SEED = 'd30-lesson-trace-2026-11-16';
const STRUCTURAL = ['another stroke', 'backwards'];
export function washedLessons(db) {
  const rows = db.prepare("SELECT id, ts, line FROM events WHERE producer = 'sumi' AND kind = 'trial' ORDER BY ts").all();
  const items = [];
  let washed = 0, attempts = 0;
  for (const r of rows) {
    const t = JSON.parse(r.line);
    if (t.function !== 'introduce' || t.judge !== 'trace' || t.rewrite) continue;
    const d = writingDetail(db, r.id);
    if (!d) continue;
    for (const a of d.attempts) {
      attempts++;
      if (a.ok) continue;
      washed++;
      if (!a.ink || a.backwards || a.reasons.some((x) => STRUCTURAL.includes(x))) continue;
      const order = createHash('sha256').update(`${WASHED_SEED}:${r.id}:${a.k}`).digest('hex').slice(0, 12);
      items.push({ trial: r.id, char: t.char, ts: r.ts, attempt: a.k, stroke: a.i + 1, reasons: a.reasons, order });
    }
  }
  items.sort((a, b) => (a.order < b.order ? -1 : a.order > b.order ? 1 : 0));
  const labels = labelsFor(db, [...new Set(items.map((x) => x.trial))]);
  for (const x of items) x.label = labels[x.trial]?.[x.attempt]?.label ?? null;
  return { seed: WASHED_SEED, attempts, washed, items };
}

/** Every label on these trials: { trialId: { attempt: { label, note, at } } }. */
export function labelsFor(db, ids) {
  const out = {};
  if (!ids.length) return out;
  const q = db.prepare('SELECT trial_id, attempt, label, note, at FROM judge_label WHERE trial_id = ?');
  for (const id of ids) for (const r of q.all(id)) (out[id] ??= {})[r.attempt] = { label: r.label, note: r.note ?? null, at: r.at };
  return out;
}

/**
 * Set, change or clear a label. `attempt` is the attempt's place in the trial's `strokes` (from 0), or -1 for a writing
 * from memory as a whole. `label` 'right' or 'wrong', or '' to clear. Refuses a trial that is not Sumi's, or an attempt
 * the trial does not have. Returns the label as stored, or null when cleared; throws with a reason when refused.
 */
export function setLabel(db, { trial, attempt, label, note = null, now = () => new Date() }) {
  const row = db.prepare("SELECT line FROM events WHERE id = ? AND producer = 'sumi' AND kind = 'trial'").get(trial);
  if (!row) throw new Error('no such trial');
  const t = JSON.parse(row.line);
  const n = Number(attempt);
  const rows = Array.isArray(t.strokes) ? t.strokes : [];
  if (!Number.isInteger(n) || n < -1 || n >= rows.length) throw new Error('no such attempt');
  if (n === -1 && t.judge !== 'recall') throw new Error('only a writing from memory has a verdict as a whole');
  if (label === '' || label == null) {
    db.prepare('DELETE FROM judge_label WHERE trial_id = ? AND attempt = ?').run(trial, n);
    return null;
  }
  if (!LABELS.includes(label)) throw new Error('label must be right or wrong');
  const text = typeof note === 'string' && note.trim() ? note.trim().slice(0, 500) : null;
  const at = now().toISOString();
  db.prepare(`INSERT INTO judge_label (trial_id, attempt, label, note, at) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT (trial_id, attempt) DO UPDATE SET label = excluded.label, note = excluded.note, at = excluded.at`).run(trial, n, label, text, at);
  return { label, note: text, at };
}

/**
 * One writing, up close: its facts, the tolerances it was judged by, and its attempts in order. For a trace or context
 * writing an attempt is each stroke as it was judged, accepted (its ink from `ink`, in order) or rejected (from
 * `miss_ink`, in order); for a recall, each reference stroke with the stroke of yours the judge matched to it, and
 * the strokes it matched to none as `extras`. Null for a trial that is not Sumi's.
 */
export function writingDetail(db, id, terrain = null) {
  const row = db.prepare("SELECT id, ts, line FROM events WHERE id = ? AND producer = 'sumi' AND kind = 'trial'").get(id);
  if (!row) return null;
  const t = { ...JSON.parse(row.line), id: row.id, ts: row.ts };
  const rows = Array.isArray(t.strokes) ? t.strokes : [];
  const ink = Array.isArray(t.ink) ? t.ink : null;
  const misses = Array.isArray(t.miss_ink) ? t.miss_ink : [];
  const measures = (r) => Object.fromEntries(MEASURES.filter((k) => Number.isFinite(r[k])).map((k) => [k, r[k]]));
  const attempts = [];
  const used = new Set();
  let acc = 0, miss = 0;
  // A teaching after a miss judges only the strokes it teaches, while its ink is the whole kanji as it stands (the
  // strokes kept from the miss as well, first): the strokes it accepted are the last of the ink, in turn.
  const accepted = rows.filter((r) => r && Number.isInteger(r.i) && !strokeFailed(r)).length;
  const whole = t.judge !== 'recall' && ink && ink.length > accepted;
  rows.forEach((r, k) => {
    if (!r || !Number.isInteger(r.i)) return;
    const ok = !strokeFailed(r);
    let stroke = null;
    if (t.judge === 'recall') {
      if (ink && Number.isInteger(r.user) && ink[r.user]) { stroke = ink[r.user]; used.add(r.user); }
    } else if (ok) {
      stroke = (whole ? ink[ink.length - accepted + acc] : ink?.[acc]) ?? null;
      acc++;
    } else {
      const m = misses[miss];
      stroke = m && m.i === r.i ? m.ink : null;
      miss++;
    }
    attempts.push({ k, i: r.i, ok, status: r.status ?? null, reasons: Array.isArray(r.reasons) ? r.reasons : [],
      backwards: r.backwards === true, wrote: Number.isInteger(r.wrote) ? r.wrote : null, measures: measures(r), ink: stroke });
  });
  const extras = t.judge === 'recall' && ink ? ink.filter((_, u) => !used.has(u)) : [];
  const model = modelFor(terrain, t.char).strokes;
  const detail = {
    id: t.id, ts: t.ts, char: t.char, judge: t.judge ?? null, function: t.function ?? null, repetition: t.repetition ?? null,
    rewrite: t.rewrite === true, correct: t.correct ?? null, pass: t.pass ?? null, orderOk: t.order_ok ?? null, score: t.score ?? null,
    judgeVersion: t.judge_version ?? null, tuning: t.tuning ?? null, cellPx: t.cell_px ?? null, cellMm: t.cell_mm ?? null,
    order: Array.isArray(t.order) ? t.order : null, extra: t.extra ?? null, hasInk: Boolean(ink),
    attempts, extras, model, labels: labelsFor(db, [t.id])[t.id] ?? {},
    complete: t.complete !== false, inkAll: t.judge === 'recall' ? ink : null,
  };
  // Judged again by Sumi's pinned judge under the tolerances it logged (judgeagain.js): a verdict that does not
  // reproduce shows beside the one it had.
  const ref = referenceFor(terrain, t.char);
  detail.again = judgeWritingAgain(detail, ref);
  // How it reads against its look-alikes (tells.js): what Sumi logged then, and what the pinned module reads now, with
  // David's labels on each. Null for a writing that is neither logged nor read.
  const now = readKept({ judge: t.judge, complete: t.complete !== false, correct: t.correct, ink, tuning: t.tuning, cellMm: t.cell_mm, cellPx: t.cell_px }, ref, t.char);
  const logged = t.tells && typeof t.tells === 'object' ? t.tells : null;
  detail.tells = logged || now ? { logged, now, labels: tellLabelsFor(db, [t.id])[t.id] ?? {} } : null;
  return detail;
}

// ── tuning the judge (SUMI-JUDGE-ON-THE-SINK.md §2.4, step 4 of §4) ─────────
// The page judges in the browser with the pinned judge (served as /admin/writing/app/judge.js), so a knob answers at
// once; the sink sends what it needs and keeps the tunings made.

/** Whether a writing was on a grid (a drill's or a worksheet's cells), whose tolerances Sumi eases for the cell's size. */
export const onGrid = (t) => typeof t.recipe === 'string' && /^(drill|worksheet)/.test(t.recipe);

/**
 * Every writing with ink of one kanji (or of every kanji), as the tuning view re-judges them: its judge, cell, the
 * tolerances it was judged by (`then`), its attempts in order with ink and verdict, a recall's ink as written, and
 * David's labels; and each kanji's stroke paths from the terrain, to lay the reference. Writings set aside are left
 * out (they are not this kanji), as are those that cannot be replayed (see judgeagain.js).
 */
export function benchFor(db, terrain, char = null) {
  const chars = char ? [char] : writingKanji(db).map((k) => k.char);
  const writings = [], refs = {}, models = {};
  for (const c of chars) {
    const paths = pathsFor(terrain, c);
    if (!paths) continue;
    const life = writingLife(db, c, terrain);
    const aside = new Set(life.writings.filter((w) => w.setAside).map((w) => w.id));
    const lifeOf = new Map(life.writings.map((w) => [w.id, w]));
    let any = false;
    for (const t of sumiTrials(db, c)) {
      if (!Array.isArray(t.ink) || aside.has(t.id) || !['trace', 'context', 'recall'].includes(t.judge) || !t.tuning || !t.cell_px) continue;
      const d = writingDetail(db, t.id, null);
      if (d.judge !== 'recall' && (d.attempts.some((a) => !a.ink) || (d.judge === 'context' && d.rewrite))) continue;
      any = true;
      writings.push({ id: d.id, char: c, ts: d.ts, judge: d.judge, cellPx: d.cellPx, grid: onGrid(t), complete: d.complete, rewrite: d.rewrite,
        correct: d.correct, function: d.function, then: d.tuning, fit: t.form?.fit ?? null,
        // what the form layer reads (writingLife's): the judge's measures per stroke, and the sink's own
        tries: lifeOf.get(t.id)?.tries ?? [], strokeForms: lifeOf.get(t.id)?.strokeForms ?? null, parts: lifeOf.get(t.id)?.parts ?? null, stack: lifeOf.get(t.id)?.stack ?? null, stretch: lifeOf.get(t.id)?.stretch ?? null, touch: lifeOf.get(t.id)?.touch ?? null, balance: lifeOf.get(t.id)?.balance ?? null,
        aligns: lifeOf.get(t.id)?.aligns ?? null, attempts: d.attempts.map((a) => ({ k: a.k, i: a.i, ok: a.ok, ink: a.ink })), inkAll: d.inkAll, labels: d.labels });
    }
    if (any) { refs[c] = paths; models[c] = { types: life.types, parts: life.parts, alignments: life.alignments }; }
  }
  return { judgeVersion: JUDGE_VERSION, shipped: { ...TUNING, form: FORM_TUNING }, refs, models, writings, tunings: tuningsIn(db) };
}

/** The tunings kept, newest first, the current one marked, and the one checks are judged under (D29). */
export function tuningsIn(db) {
  const cur = currentTuning(db)?.id ?? null, chk = checksTuning(db)?.id ?? null;
  return db.prepare('SELECT id, at, name, note, knobs, judge_version FROM judge_tuning ORDER BY id DESC').all()
    .map((r) => ({ id: r.id, at: r.at, name: r.name, note: r.note, knobs: JSON.parse(r.knobs), judgeVersion: r.judge_version, current: r.id === cur, checks: r.id === chk }));
}

// The latest row of a history (judge_tuning_current, judge_tuning_checks) as the kept tuning it names, or null.
function tuningFromHistory(db, table) {
  const row = db.prepare(`SELECT at, tuning_id FROM ${table} ORDER BY rowid DESC LIMIT 1`).get();
  if (!row || row.tuning_id == null) return null;
  const t = db.prepare('SELECT id, at, name, note, knobs, judge_version FROM judge_tuning WHERE id = ?').get(row.tuning_id);
  return t ? { id: t.id, name: t.name, note: t.note, at: t.at, knobs: JSON.parse(t.knobs), judgeVersion: t.judge_version, madeCurrentAt: row.at } : null;
}
function setHistory(db, table, id, now) {
  const n = id === null || id === '' || id === undefined ? null : Number(id);
  if (n !== null && !(Number.isInteger(n) && db.prepare('SELECT 1 FROM judge_tuning WHERE id = ?').get(n))) throw new Error('no such tuning');
  db.prepare(`INSERT INTO ${table} (at, tuning_id) VALUES (?, ?)`).run(now().toISOString(), n);
}

/** The current tuning ({ id, name, note, at, knobs, judgeVersion, madeCurrentAt }), or null for Sumi's shipped one. */
export const currentTuning = (db) => tuningFromHistory(db, 'judge_tuning_current');

/**
 * Make a kept tuning current (an id), or none (null: Sumi judges with its shipped knobs). Practice takes it at Sumi's
 * next fetch; checks do not (D29: setChecksTuning).
 */
export function setCurrentTuning(db, { id, now = () => new Date() }) {
  setHistory(db, 'judge_tuning_current', id, now);
  return currentTuning(db);
}

/**
 * The tuning Sumi's checks are judged under (D29), the same shape as currentTuning, `madeCurrentAt` the moment it was
 * applied to checks; null for Sumi's shipped knobs.
 */
export const checksTuning = (db) => tuningFromHistory(db, 'judge_tuning_checks');

/**
 * Apply a kept tuning to checks (an id), or the shipped knobs (null). Deliberate, from the writing page only: a change
 * of the tuning checks run under is a break in the check evidence the memory model reads (D29, A4's principle).
 */
export function setChecksTuning(db, { id, now = () => new Date() }) {
  setHistory(db, 'judge_tuning_checks', id, now);
  return checksTuning(db);
}

const wire = (t) => (t ? { id: t.id, name: t.name, note: t.note, at: t.at, madeCurrentAt: t.madeCurrentAt, judgeVersion: t.judgeVersion, knobs: t.knobs } : null);
/**
 * The read API's `sumi-tuning` (docs/specifications/READ-API.md): the current tuning for Sumi to judge practice with,
 * and the one for checks, at its next fetch, with an ETag. Either null: Sumi's own shipped knobs.
 */
export function sumiTuning(db) {
  const text = JSON.stringify({ api: 'sumi-tuning', version: 1, tuning: wire(currentTuning(db)), checks: wire(checksTuning(db)) });
  return { etag: `"${createHash('sha256').update(text).digest('hex').slice(0, 24)}"`, text };
}

/** The form layer's limits as shipped: Sumi's (vendor/sumi-judge/form.js, japanese-apps docs/SUMI-FORM-LAYER.md). */
export const FORM_TUNING = FORM_LIMITS;
const KNOB_GROUPS = ['trace', 'context', 'recall'];
/** Keep a tuning: only TUNING's own knobs, numbers where TUNING has numbers, within reason. */
export function keepTuning(db, { name, note = null, knobs, now = () => new Date() }) {
  const label = typeof name === 'string' ? name.trim().slice(0, 80) : '';
  if (!label) throw new Error('a tuning needs a name');
  let k;
  try { k = typeof knobs === 'string' ? JSON.parse(knobs) : knobs; } catch { throw new Error('knobs must be JSON'); }
  if (!k || typeof k !== 'object' || Array.isArray(k)) throw new Error('knobs must be an object');
  const clean = {};
  for (const [key, v] of Object.entries(k)) {
    if (key === 'form') {
      if (!v || typeof v !== 'object') throw new Error('form must be an object');
      clean.form = {};
      for (const [kk, vv] of Object.entries(v)) {
        if (!(kk in FORM_TUNING)) throw new Error(`no knob form.${kk}`);
        if (!(Number.isFinite(vv) && vv >= 0 && vv <= 360)) throw new Error(`form.${kk} is out of range`);
        clean.form[kk] = vv;
      }
    } else if (KNOB_GROUPS.includes(key)) {
      if (!v || typeof v !== 'object') throw new Error(`${key} must be an object`);
      clean[key] = {};
      for (const [kk, vv] of Object.entries(v)) {
        if (!(kk in TUNING[key])) throw new Error(`no knob ${key}.${kk}`);
        const ok = typeof TUNING[key][kk] === 'number' ? Number.isFinite(vv) && vv >= 0 && vv <= 360 : typeof vv === 'string' && /^[a-z]{1,16}$/.test(vv);
        if (!ok) throw new Error(`${key}.${kk} is out of range`);
        clean[key][kk] = vv;
      }
    } else {
      if (!(key in TUNING) || typeof TUNING[key] !== 'number') throw new Error(`no knob ${key}`);
      if (!Number.isFinite(v) || v < 0 || v > 100000) throw new Error(`${key} is out of range`);
      clean[key] = v;
    }
  }
  const text = typeof note === 'string' && note.trim() ? note.trim().slice(0, 500) : null;
  const r = db.prepare('INSERT INTO judge_tuning (at, name, note, knobs, judge_version) VALUES (?, ?, ?, ?, ?)')
    .run(now().toISOString(), label, text, JSON.stringify(clean), JUDGE_VERSION);
  return { id: Number(r.lastInsertRowid), name: label, note: text, knobs: clean, judgeVersion: JUDGE_VERSION };
}

// ── a kanji's writing, for Sumi's library (READ-API.md `sumi-writing`) ─────────
/**
 * One kanji's writing as Sumi's library shows it (Dave, 2026-10-20: "the last stack drawing, what to work on, the
 * writing strength"): its last batch with ink (each writing's ink and fit, so Sumi can stack them lined up), the grade
 * and first-time share of that batch and of every writing, and the first three things to work on (findings.js, as the
 * writing page says them) over the last batch, or over every writing when the batch has too few to show a habit.
 */
export function writingSummary(db, terrain, char) {
  const L = writingLife(db, char, terrain);
  const usable = (w) => w.ink && !w.rewrite && !w.setAside;
  const all = L.writings.filter(usable);
  const last = [...L.batches].reverse().find((b) => all.some((w) => w.batch === b.id)) ?? null;
  const ws = last ? all.filter((w) => w.batch === last.id) : [];
  const enough = (set) => set.filter((w) => w.strokeForms).length >= CONSISTENT.least;
  const pool = enough(ws) ? ws : all;
  const firsts = [];
  if (L.model && enough(pool)) {
    const keyOf = (f) => (f.kind === 'part' ? `p${f.part}` : f.kind === 'align' ? `a${f.guide}` : `s${f.n}`);
    for (const f of findingsOf(L, pool)) {
      if (firsts.some((g) => keyOf(g) === keyOf(f))) continue;
      firsts.push(f);
      if (firsts.length >= 3) break;
    }
  }
  const g = gradeOf(ws), whole = gradeOf(all);
  const round = (v) => (v == null ? null : +v.toFixed(3));
  return {
    api: 'sumi-writing', version: 1, char,
    batch: last ? { function: last.function ?? null, recipe: last.recipe ?? null, startedAt: last.startedAt,
      grade: g.grade, first: round(g.first), writings: ws.map((w) => ({ ts: w.ts, ink: w.ink, fit: w.form?.fit ?? null })) } : null,
    strength: { writings: all.length, grade: whole.grade, first: round(whole.first) },
    work: firsts.map((f) => ({ kind: f.kind, text: f.text })), workOver: firsts.length ? (pool === ws ? 'batch' : 'all') : null,
  };
}
/** The same, served: with an ETag, as the feed is. */
export function sumiWriting(db, terrain, char) {
  const text = JSON.stringify(writingSummary(db, terrain, char));
  return { etag: `"${createHash('sha256').update(text).digest('hex').slice(0, 24)}"`, text };
}

// ── every kept recall against its look-alikes, in one place (the handover's §5.3) ──
/**
 * What David looks at before a look-alike reading may ever fail a writing (stage 2): per kanji and look-alike, how many
 * kept recalls right in shape were read, and how many read as this kanji, unclear, the look-alike, or had no tell, with
 * the ids of those that did not read as this kanji; the rows with look-alike and unclear readings first. A recall Sumi
 * judged right that judging again does not reproduce is counted apart (`notReproduced`), not read. `logged` compares
 * what Sumi logged (since stage 1) with what the pinned module reads now.
 */
export function tellsSummary(db, terrain) {
  const refOf = referenceCache(terrain);
  const rows = new Map(), kanji = new Map();
  let kept = 0, withAlike = 0, read = 0, notReproduced = 0, noReference = 0;
  const logged = { compared: 0, agree: 0, differ: [] };
  for (const t of sumiTrials(db)) {
    if (t.judge !== 'recall' || t.complete === false || t.correct !== true || !Array.isArray(t.ink)) continue;
    kept++;
    if (!tellsFor(t.char)) continue;
    withAlike++;
    const ref = refOf(t.char);
    if (!ref) { noReference++; continue; }
    const now = readKept({ judge: t.judge, complete: true, correct: true, ink: t.ink, tuning: t.tuning, cellMm: t.cell_mm, cellPx: t.cell_px }, ref, t.char);
    const k = kanji.get(t.char) ?? { char: t.char, read: 0, notReproduced: 0 };
    kanji.set(t.char, k);
    if (!now) { notReproduced++; k.notReproduced++; continue; }
    read++;
    k.read++;
    for (const a of now) {
      const key = `${t.char}\u0000${a.c}`;
      const r = rows.get(key) ?? { char: t.char, alike: a.c, read: 0, own: 0, unclear: 0, other: 0, none: 0, notOwn: [] };
      rows.set(key, r);
      r.read++;
      r[a.verdict]++;
      if (a.verdict !== 'own') r.notOwn.push({ id: t.id, ts: t.ts, verdict: a.verdict, cellMm: t.cell_mm ?? null });
      const then = Array.isArray(t.tells?.against) ? t.tells.against.find((x) => x?.c === a.c) : null;
      if (then) {
        logged.compared++;
        if (then.verdict === a.verdict) logged.agree++; else logged.differ.push({ id: t.id, char: t.char, alike: a.c, then: then.verdict, now: a.verdict });
      }
    }
  }
  const labels = tellLabelsFor(db, [...new Set([...rows.values()].flatMap((r) => r.notOwn.map((x) => x.id)))]);
  for (const r of rows.values()) for (const x of r.notOwn) x.label = labels[x.id]?.[r.alike] ?? null;
  return {
    judgeVersion: JUDGE_VERSION, table: { version: TELLS_TABLE.version, built: TELLS_TABLE.built ?? null, kanji: Object.keys(TELLS_TABLE.pairs).length },
    kept, withAlike, read, notReproduced, noReference,
    rows: [...rows.values()].sort((a, b) => b.other - a.other || b.unclear - a.unclear || b.read - a.read || (a.char < b.char ? -1 : 1)),
    kanji: [...kanji.values()].sort((a, b) => b.read - a.read),
    logged,
  };
}
