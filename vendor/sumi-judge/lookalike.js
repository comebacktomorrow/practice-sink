// NOT THIS KANJI (Dave, 2026-10-24): a writing from memory that is another kanji, not a poor writing of this one. His
// six missed reviews of 提 that week were all 識, each matching 識's first twelve strokes at 83 to 90 against 22 to 30
// for 提, and cut off there because a writing from memory is judged as soon as it has the kanji's stroke count; a drill
// of 提 held a 次, the kanji of the page before, written without seeing that the page had moved on.
//
// The recall judge is asked about the other kanji too (the ones taught, the sheet's, the page before's): the whole of
// each, and its opening where the writing has fewer strokes than it. Another kanji is what was written when it scores
// well (LOOKALIKE.other) and this one does not (LOOKALIKE.own), by a clear margin, over enough strokes to tell.
// Calibrated on that week (1,100 writings): every confusion above was 75 or more against at most 31 for its own kanji;
// every writing passed was 79 or more for its own, and at most 44 for any other.
import { recallWriting } from './assess.js';

export const LOOKALIKE = { least: 3, other: 75, own: 50, margin: 25 };

/**
 * The other kanji `ink` looks like, or null. `ink` is the strokes written, in the cell's units; `own` this kanji's
 * reference ({ char, ref }) and its score if already judged (`score`); `others` [{ char, ref }]. `opening`: only kanji
 * longer than the writing, by their opening (is this the start of another kanji?). Returns { char, score, own, opening }.
 */
export function lookalike(ink, own, others, { opening = false, L = LOOKALIKE } = {}) {
  const strokes = (ink || []).filter((s) => s.length >= 2);
  if (strokes.length < L.least || !own?.ref) return null;
  const ownScore = Number.isFinite(own.score) ? own.score
    : recallWriting(strokes, strokes.length < own.ref.length ? own.ref.slice(0, strokes.length) : own.ref).score;
  if (ownScore > L.own) return null;
  let best = null;
  for (const o of others || []) {
    if (!o?.ref || o.char === own.char) continue;
    const longer = o.ref.length > strokes.length;
    if (opening && !longer) continue;
    const whole = opening ? 0 : recallWriting(strokes, o.ref).score;
    const start = longer ? recallWriting(strokes, o.ref.slice(0, strokes.length)).score : 0;
    const score = Math.max(whole, start);
    if (!best || score > best.score) best = { char: o.char, score, own: ownScore, opening: start > whole, strokes: o.ref.length };
  }
  return best && best.score >= L.other && best.score - ownScore >= L.margin ? best : null;
}
