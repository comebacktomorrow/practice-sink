// Judging a kept writing again, on the sink (japanese-apps docs/SUMI-JUDGE-ON-THE-SINK.md §2.2, step 2 of §4).
//
// The judge is Sumi's own, pinned (vendor/sumi-judge/assess.js). A writing's attempts are rebuilt in the order
// they were judged (writing.js `writingDetail`), the reference is laid from the terrain's KanjiVG paths as Sumi lays
// it, and each attempt is judged again under the tolerances the writing logged (`tuning`), or under others. What
// comes back is each attempt's verdict then and now, so a verdict that does not reproduce, or that a change of
// tuning would move, can be seen beside it.
import { judgeAgain, referenceFromPaths, JUDGE_VERSION } from '../vendor/sumi-judge/assess.js';

export { JUDGE_VERSION };

/** A kanji's stroke paths (KanjiVG's `d`, in its 109 box) from the terrain; null where it has none. */
export function pathsFor(terrain, char) {
  const tdb = terrain?.db;
  if (!tdb || !tdb.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'stroke'").get()) return null;
  const sid = tdb.prepare("SELECT id FROM subject WHERE type = 'kanji' AND characters = ?").pluck().get(char);
  if (sid == null) return null;
  const paths = tdb.prepare('SELECT path FROM stroke WHERE subject = ? ORDER BY stroke').pluck().all(sid);
  return paths.length ? paths : null;
}

/** The reference for a kanji, in the cell's units, from the terrain's stroke paths; null where it has none. */
export function referenceFor(terrain, char) {
  const paths = pathsFor(terrain, char);
  return paths ? referenceFromPaths(paths) : null;
}

const pts = (ink) => ink.map(([x, y]) => ({ x, y }));
const MEASURES = { trace: ['offset', 'reach', 'angle', 'len'], context: ['shape', 'angle', 'place', 'len'], recall: ['shape', 'angle', 'place', 'len'] };
const pick = (judge, r) => Object.fromEntries(MEASURES[judge].filter((k) => Number.isFinite(r?.[k])).map((k) => [k, r[k]]));

/**
 * A writing (`writingDetail`'s) judged again. `tol`: the tolerances to judge under; the writing's own when null.
 * Returns null where it cannot be (no ink, no reference, no tolerances), else
 * { judgeVersion (the pinned judge's), then (the version that judged it), tolerances, attempts: [{ k, ok (then),
 *   now: { pass, score, reasons, measures } }], agree, of }; a recall also { shape, order } now.
 * A trace's or context's attempt without ink (a rejected stroke from before rejected ink was kept) cannot be judged
 * again, and a context stroke after it is judged without it: such a writing is not judged again.
 */
export function judgeWritingAgain(d, ref, tol = null) {
  const t = tol ?? d?.tuning;
  if (!d || !d.hasInk || !ref || !t || !['trace', 'context', 'recall'].includes(d.judge)) return null;
  let attempts;
  if (d.judge === 'recall') {
    const raw = d.inkAll;
    if (!Array.isArray(raw) || !raw.length) return null;
    const r = judgeAgain({ judge: 'recall', strokes: raw.map(pts), complete: d.complete !== false }, ref, t).recall;
    if (!r) return null;
    const byRef = new Map(r.strokes.map((s) => [s.ref, s]));
    attempts = d.attempts.map((a) => {
      const s = byRef.get(a.i);
      return { k: a.k, ok: a.ok, now: s ? { pass: s.status === 'ok', status: s.status, score: s.score, reasons: s.reasons ?? [], measures: pick('recall', s) } : null };
    });
    const out = { judgeVersion: JUDGE_VERSION, then: d.judgeVersion, tolerances: t, attempts,
      shape: r.strokes.every((s) => s.status === 'ok') && !r.extra?.length, order: !(r.order?.length) };
    return { ...out, agree: attempts.filter((a) => a.now && a.now.pass === a.ok).length, of: attempts.filter((a) => a.now).length };
  }
  if (d.attempts.some((a) => !a.ink)) return null;
  // A context stroke is judged against the strokes standing before it; in a teaching after a miss some of those
  // were kept from the miss and were never this writing's attempts, so it cannot be replayed.
  if (d.judge === 'context' && d.rewrite) return null;
  const again = judgeAgain({ judge: d.judge, attempts: d.attempts.map((a) => ({ i: a.i, ink: pts(a.ink), stood: a.ok })) }, ref, t).attempts;
  attempts = d.attempts.map((a, j) => ({ k: a.k, ok: a.ok,
    now: { pass: again[j].pass, score: again[j].score, reasons: again[j].reasons, wrote: again[j].wrote ?? null, measures: pick(d.judge, again[j]) } }));
  return { judgeVersion: JUDGE_VERSION, then: d.judgeVersion, tolerances: t, attempts,
    agree: attempts.filter((a) => a.now.pass === a.ok).length, of: attempts.length };
}
