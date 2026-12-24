// The contamination join (japanese-apps docs/DECISIONS-AND-OPEN-QUESTIONS.md A3, made overdue by
// D27): for every phone answer, how long since Sumi last wrote that kanji, or a kanji in that word.
// An analysis-side covariate, so that an analysis of recognition (the leech score, custody's
// baselines, D27's randomised leech lead) can adjust for writing it did not cause. It changes no
// answer and is kept nowhere: it is computed from Layer 0 when asked for.
//
// Joined on the character, never the subject id: Sumi's writing from an address with no WaniKani
// cache carries no subject id (all 1,923 trials moved on 2026-11-15, OPEN-QUESTIONS-REVIEW §7),
// and a kanji's character is unambiguous. A word is joined through each kanji in it; the nearest
// writing of any of them counts. Every Sumi writing counts as exposure whatever it was for
// (introduce, practise, check, a rewrite, an erased one): the question is whether the hand had
// just been over the kanji, not whether it earned strength. Only writings strictly before the
// answer count. A radical is not joined (`kanji` is empty), since Sumi writes kanji.

import { withAnswers } from './answers.js';

/** The bands the summary counts answers in, by hours since the last writing. */
export const BANDS = [['within 24 h', 24], ['within 7 d', 168], ['over 7 d', Infinity]];

const HAN = /\p{Script=Han}/u;
/** The kanji in a subject's characters, in order and once each (々 is not one: it is a mark). */
export const kanjiIn = (characters) => [...new Set([...(characters ?? '')].filter((c) => HAN.test(c) && c !== '々'))];

/** The index of the last time in sorted `times` strictly before `t`, or -1. */
function lastBefore(times, t) {
  let lo = 0;
  let hi = times.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (times[mid] < t) lo = mid + 1;
    else hi = mid;
  }
  return lo - 1;
}

/**
 * One row per phone answer in [since, until] (the fork's, as `withAnswers` reads them, in every
 * context; `context` says which): the subject, its kanji, and the last Sumi writing before it of
 * any of them (`sumi_ts`, `sumi_char`, `sumi_function`, `hours`), or nulls when there was none.
 * `writings` counts Sumi's writings of those kanji before the answer.
 */
export function sumiExposure(db, { since = '0000', until = '9999' } = {}) {
  const writings = new Map();
  for (const r of db.prepare(
    `SELECT ts, json_extract(line, '$.char') AS char, json_extract(line, '$.function') AS function,
            json_extract(line, '$.rewrite') AS rewrite
       FROM events WHERE producer = 'sumi' AND kind = 'trial' ORDER BY ts`,
  ).all()) {
    if (!r.char) continue;
    const w = writings.get(r.char) ?? { times: [], functions: [] };
    w.times.push(Date.parse(r.ts));
    w.functions.push(r.rewrite ? `${r.function ?? 'none'}+rewrite` : r.function ?? 'none');
    writings.set(r.char, w);
  }
  const subject = db.prepare('SELECT characters, type FROM subject_ref WHERE id = ?');
  const rows = db.prepare(
    "SELECT id, kind, ts, line FROM events WHERE producer = 'tsurukame' AND kind IN ('answer', 'trial') AND ts >= ? AND ts <= ? ORDER BY ts, id",
  ).all(since, until);
  const answers = withAnswers(rows.map((r) => ({ ...JSON.parse(r.line), id: r.id, kind: r.kind, ts: r.ts })))
    .filter((a) => a.kind === 'answer');

  const out = [];
  for (const a of answers) {
    const s = a.subject_id ? subject.get(a.subject_id) : null;
    const kanji = s && s.type !== 'radical' ? kanjiIn(s.characters) : [];
    const at = Date.parse(a.ts);
    let best = null;
    let count = 0;
    for (const c of kanji) {
      const w = writings.get(c);
      if (!w) continue;
      const i = lastBefore(w.times, at);
      count += i + 1;
      if (i >= 0 && (best === null || w.times[i] > best.time)) best = { time: w.times[i], char: c, function: w.functions[i] };
    }
    out.push({
      attempt_id: a.id, ts: a.ts, subject_id: a.subject_id ?? null, characters: s?.characters ?? null, type: s?.type ?? null,
      axis: a.axis ?? null, context: a.context ?? null, correct: typeof a.is_correct === 'boolean' ? a.is_correct : null,
      kanji, writings: count,
      sumi_ts: best ? new Date(best.time).toISOString() : null, sumi_char: best?.char ?? null, sumi_function: best?.function ?? null,
      hours: best ? Math.round(((at - best.time) / 3_600_000) * 100) / 100 : null,
    });
  }
  return out;
}

/** The band of an answer's exposure: never written, or the first band its hours fall in. */
export const band = (hours) => (hours === null ? 'never written' : BANDS.find(([, h]) => hours <= h)[0]);

/**
 * Counts by kind of subject (kanji, word) and band, with how many were wrong: the table
 * OPEN-QUESTIONS-REVIEW §7 gave, for ordinary reviews (`context` normal) after Sumi's first writing.
 */
export function exposureSummary(rows, { firstWriting = null } = {}) {
  const groups = { kanji: {}, word: {} };
  for (const r of rows) {
    if (r.context !== 'normal' || (firstWriting && r.ts < firstWriting)) continue;
    const g = r.type === 'kanji' ? groups.kanji : r.type === 'vocabulary' || r.type === 'kana_vocabulary' ? groups.word : null;
    if (!g || r.kanji.length === 0) continue;
    const b = band(r.hours);
    g[b] ??= { answers: 0, wrong: 0 };
    g[b].answers += 1;
    if (r.correct === false) g[b].wrong += 1;
  }
  return groups;
}
