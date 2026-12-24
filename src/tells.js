// Telling look-alikes apart, read on the sink (japanese-apps docs/SUMI-TELLING-LOOK-ALIKES.md, stage 1; the handover's
// §5). A kept recall that Sumi judged right in shape is judged again with the pinned judge under the tolerances it
// logged, and its strokes, as the judge matched them, are read against each look-alike of the same stroke count the
// pinned table holds for the kanji (vendor/sumi-judge/tells.js and tells.json): this kanji (`own`), `unclear`, or the
// look-alike (`other`); `none` where the pair has no tell.
//
// LOGGED AND SHOWN HERE ONLY. Nothing reads a reading into a verdict, a score, `wrote` or the set-aside rules: a
// reading is for David to look at and label (`tell_label`) before Sumi ever acts on one.

import { readFileSync } from 'node:fs';
import { judgeAgain, recallVerdicts } from '../vendor/sumi-judge/assess.js';
import { matchedStrokes, readAll, READ } from '../vendor/sumi-judge/tells.js';
import { referenceFor } from './judgeagain.js';

export { READ };

/** The pinned table: { version, pairs: { char: [{ c, at, tells }] } }. */
export const TELLS_TABLE = JSON.parse(readFileSync(new URL('../vendor/sumi-judge/tells.json', import.meta.url), 'utf8'));

/** The table's look-alikes for a kanji, or null. */
export const tellsFor = (char, table = TELLS_TABLE) => (table?.pairs?.[char]?.length ? table.pairs[char] : null);

/** The cell's side in millimetres: as Sumi logged it, else from its pixels (assess.js PX_PER_MM). */
export const cellMmOf = (t) => (Number.isFinite(t?.cellMm) && t.cellMm > 0 ? t.cellMm
  : Number.isFinite(t?.cellPx) && t.cellPx > 0 ? t.cellPx / 6.4 : null);

/** One look-alike's reading as Sumi logs it (log.js `tellsFact`): `by` each voting tell, `v` to three places; and, for
 *  the writing page, the two models' own values (`a` this kanji's, `b` the look-alike's), which the log leaves out. */
const shapeOf = (a) => ({
  c: a.char, verdict: a.verdict,
  by: a.by.map((b) => ({ kind: b.tell.kind, i: b.tell.i, j: b.tell.j, ...(b.tell.kind === 'longer' ? {} : { start: !!b.tell.atStart }),
    v: +b.v.toFixed(3), side: b.side, a: b.tell.a, b: b.tell.b })),
});

/**
 * A kept recall read against its look-alikes, now. `w`: { judge, complete, correct, ink (Sumi's logged ink, as
 * [[x, y], …] per stroke), tuning, cellMm, cellPx }; `ref` the kanji's reference (judgeagain.js `referenceFor`).
 * Returns [{ c, verdict, by }], or null where there is nothing to read: not a finished recall with ink that Sumi
 * judged right in shape, no tolerances or reference, no look-alike in the table, or a writing that judging again does
 * not reproduce as right in shape (one of David's 提 is like this).
 */
export function readKept(w, ref, char, table = TELLS_TABLE) {
  if (!w || w.judge !== 'recall' || w.complete === false || w.correct !== true || !Array.isArray(w.ink) || !w.ink.length) return null;
  const others = tellsFor(char, table), mm = cellMmOf(w);
  if (!others || !ref || !w.tuning || !mm) return null;
  const ink = w.ink.map((st) => st.map(([x, y]) => ({ x, y })));
  const r = judgeAgain({ judge: 'recall', strokes: ink, complete: true }, ref, w.tuning).recall;
  if (!r || !recallVerdicts(r)?.shape) return null;
  const mine = matchedStrokes(ink, r);
  if (!mine) return null;
  return readAll(mine, others, mm).map(shapeOf);
}

const WORST = { other: 3, unclear: 2, own: 1, none: 0 };
/** The reading that matters most of a writing's ({ c, verdict }): the look-alike it reads as, else one it is unclear
 *  against, else one it reads as itself against; null when nothing was read. */
export function worstOf(now) {
  if (!Array.isArray(now) || !now.length) return null;
  const w = now.reduce((a, b) => (WORST[b.verdict] > WORST[a.verdict] ? b : a));
  return { c: w.c, verdict: w.verdict };
}

/** A reference per kanji, laid from the terrain once. */
export function referenceCache(terrain) {
  const refs = new Map();
  return (char) => (refs.has(char) ? refs.get(char) : refs.set(char, referenceFor(terrain, char)).get(char));
}

// ── David's labels on a reading ─────────────────────────────────────────────
// Kept apart from `judge_label`, which is keyed by attempt (-1 already being the recall as a whole): one row per
// writing and look-alike.

export const TELL_LABELS = ['right', 'wrong'];

/** Every label on these trials: { trialId: { other: { label, note, at } } }. */
export function tellLabelsFor(db, ids) {
  const out = {};
  const q = db.prepare('SELECT trial_id, other, label, note, at FROM tell_label WHERE trial_id = ?');
  for (const id of ids) for (const r of q.all(id)) (out[id] ??= {})[r.other] = { label: r.label, note: r.note ?? null, at: r.at };
  return out;
}

/**
 * Set, change or clear David's label on how a writing read against one look-alike: 'right' (the reading is right),
 * 'wrong', or '' to clear. Refuses a trial that is not Sumi's, one that is not a recall, and a look-alike the table
 * does not hold for its kanji. Returns the label as stored, or null when cleared; throws with a reason when refused.
 */
export function setTellLabel(db, { trial, other, label, note = null, now = () => new Date(), table = TELLS_TABLE }) {
  const row = db.prepare("SELECT line FROM events WHERE id = ? AND producer = 'sumi' AND kind = 'trial'").get(trial);
  if (!row) throw new Error('no such trial');
  const t = JSON.parse(row.line);
  if (t.judge !== 'recall') throw new Error('only a writing from memory is read against its look-alikes');
  if (typeof other !== 'string' || !(tellsFor(t.char, table) ?? []).some((o) => o.c === other)) throw new Error('no such look-alike for this kanji');
  if (label === '' || label == null) {
    db.prepare('DELETE FROM tell_label WHERE trial_id = ? AND other = ?').run(trial, other);
    return null;
  }
  if (!TELL_LABELS.includes(label)) throw new Error('label must be right or wrong');
  const text = typeof note === 'string' && note.trim() ? note.trim().slice(0, 500) : null;
  const at = now().toISOString();
  db.prepare(`INSERT INTO tell_label (trial_id, other, label, note, at) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT (trial_id, other) DO UPDATE SET label = excluded.label, note = excluded.note, at = excluded.at`).run(trial, other, label, text, at);
  return { label, note: text, at };
}
