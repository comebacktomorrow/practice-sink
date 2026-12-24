// Layer 2: the questions people ask. These read Layer 1 and reference data only, never
// `events` (BRIEF.md §4), so their cost stays flat however long the log grows.

import { rollupsStale, trialSwap } from './db.js';
import { localDay } from './rollups.js';

/**
 * Contexts that count as clean recall. Everything else (retry, primed, practice, skipped, anki,
 * and anything a producer adds later) is excluded from strength and kept for topology
 * (BRIEF.md §6). An allow-list, so a new context is excluded until someone decides otherwise.
 */
export const CLEAN_CONTEXTS = ['normal'];

/** The first day of the current calendar month in `tz`. */
export function monthStart(tz, now = new Date()) {
  return localDay(now.toISOString(), tz).slice(0, 8) + '01';
}

/**
 * "Which items have I got wrong most often since `since`, by axis". Counts marked, clean-context
 * answers only unless `allContexts`.
 */
export function wrongMost(db, { since, allContexts = false, limit = 20 }) {
  const contextFilter = allContexts
    ? ''
    : `AND a.context IN (${CLEAN_CONTEXTS.map(() => '?').join(', ')})`;
  const params = allContexts ? [since] : [since, ...CLEAN_CONTEXTS];
  return db
    .prepare(
      `SELECT a.subject_id, s.characters, s.type, a.axis,
              -- Characters more than one subject uses: the kanji 得 and the word 得.
              (SELECT COUNT(*) FROM subject_ref o WHERE o.characters = s.characters) > 1 AS shared,
              SUM(CASE WHEN a.outcome = 'incorrect' THEN a.n ELSE 0 END) AS wrong,
              SUM(CASE WHEN a.outcome IN ('correct', 'incorrect') THEN a.n ELSE 0 END) AS answered
         FROM answer_day a
         LEFT JOIN subject_ref s ON s.id = a.subject_id
        WHERE a.day >= ? ${contextFilter}
        GROUP BY a.subject_id, a.axis
       HAVING wrong > 0
        ORDER BY wrong DESC, answered ASC, a.subject_id
        LIMIT ${Number(limit)}`,
    )
    .all(...params);
}

/**
 * "What has happened to each item since its lesson": for every item whose lesson quiz the sink
 * holds, the quiz by axis (the first answer, and how many retries it took), then each later day's
 * clean-recall answers. The quiz is not recall (rollups.js, `answerContext`), so it is kept out of
 * `wrongMost` and shown here instead: an item followed from the day it was taught is the one whose
 * errors have the fewest other causes (PLAN.md, "Lesson items").
 *
 * Layer 1 has no order within a day, so a day with a wrong and a right answer shows both counts.
 */
export function lessons(db, { since = '0000-00-00' } = {}) {
  const quizzes = db
    .prepare(
      `SELECT a.subject_id, MIN(a.day) AS day, s.characters, s.type
         FROM answer_day a LEFT JOIN subject_ref s ON s.id = a.subject_id
        WHERE a.context LIKE 'lesson_quiz%'
        GROUP BY a.subject_id HAVING MIN(a.day) >= ?
        ORDER BY day, a.subject_id`,
    )
    .all(since);
  const rowsOf = db.prepare(
    `SELECT day, axis, context, outcome, SUM(n) AS n FROM answer_day
      WHERE subject_id = ? AND (context LIKE 'lesson_quiz%' OR context IN (${CLEAN_CONTEXTS.map(() => '?').join(', ')}))
      GROUP BY day, axis, context, outcome ORDER BY day, axis, context, outcome`,
  );
  return quizzes.map((q) => {
    const rows = rowsOf.all(q.subject_id, ...CLEAN_CONTEXTS);
    const quiz = {};
    for (const r of rows.filter((r) => r.context.startsWith('lesson_quiz'))) {
      const axis = (quiz[r.axis] ??= { first: { correct: 0, incorrect: 0, skipped: 0 }, retries: 0 });
      if (r.context === 'lesson_quiz:retry') axis.retries += r.n;
      else axis.first[r.outcome] += r.n;
    }
    const days = new Map();
    for (const r of rows.filter((r) => CLEAN_CONTEXTS.includes(r.context))) {
      const d = days.get(r.day) ?? {};
      const axis = (d[r.axis] ??= { correct: 0, incorrect: 0, skipped: 0 });
      axis[r.outcome] += r.n;
      days.set(r.day, d);
    }
    return { ...q, quiz, after: [...days].map(([day, axes]) => ({ day, axes })) };
  });
}

/**
 * The residual check (TAXONOMY.md §7): the share of annotated wrong attempts that ended in
 * "Something else", judged against David's bands once there are enough of them.
 */
export const RESIDUAL_MINIMUM = 100;

export function residual(db, { since = '0000-00-00' } = {}) {
  const rows = db
    .prepare(
      `SELECT resolution, SUM(n) AS n FROM annotation_day WHERE day >= ?
        GROUP BY resolution ORDER BY n DESC`,
    )
    .all(since);
  const total = rows.reduce((sum, r) => sum + r.n, 0);
  const somethingElse = rows.find((r) => r.resolution === 'something_else')?.n ?? 0;
  const share = total > 0 ? somethingElse / total : null;
  let verdict;
  if (total < RESIDUAL_MINIMUM) verdict = `too early: ${total} of ${RESIDUAL_MINIMUM} annotations`;
  else if (share > 0.5) verdict = 'over 50%: the taxonomy is wrong (back to 1b)';
  else if (share >= 0.2) verdict = '20-50%: something is missing; read the notes';
  else verdict = 'under 20%: carry on';
  return { rows, total, somethingElse, share, verdict };
}

/**
 * The cross-language check (TAXONOMY.md §10.1a): each label a reflection says the phone showed,
 * against this sink's own kana diff for the same answer. Both halves are Layer 1 records (db.js),
 * joined here, so the check works whichever arrived first. Each shown label is one of:
 * - `agree` or `disagree`: both present, from the same version of the diff;
 * - `waiting`: the answer it is about has not been imported yet;
 * - `other_version`: the phone and this sink ran different versions, so they are not comparable.
 * With `reflectionIds` or `attemptIds`, only the checks those events take part in: what an import
 * reports for the events it has just added.
 */
export function labelCheck(db, { reflectionIds, attemptIds } = {}) {
  const filtered = reflectionIds !== undefined || attemptIds !== undefined;
  const statement = db.prepare(
    `SELECT s.reflection_id, s.attempt_id, s.day, s.verdict,
            s.label_version AS shown_version, s.label AS shown,
            r.label_version AS computed_version, r.label AS computed
       FROM shown_label s
       LEFT JOIN reading_label r ON r.attempt_id = s.attempt_id
      ${filtered ? `WHERE s.reflection_id IN (SELECT value FROM json_each(@reflections))
                       OR s.attempt_id IN (SELECT value FROM json_each(@attempts))` : ''}
      ORDER BY s.day, s.reflection_id`,
  );
  const rows = filtered
    ? statement.all({
        reflections: JSON.stringify(reflectionIds ?? []),
        attempts: JSON.stringify(attemptIds ?? []),
      })
    : statement.all();
  const counts = { agree: 0, disagree: 0, waiting: 0, other_version: 0 };
  const verdicts = { agree: 0, disagree: 0, none: 0 };
  const disagreements = [];
  for (const row of rows) {
    let outcome;
    if (row.computed === null) outcome = 'waiting';
    else if (row.shown_version !== row.computed_version) outcome = 'other_version';
    else if (row.shown === row.computed) outcome = 'agree';
    else outcome = 'disagree';
    counts[outcome] += 1;
    if (outcome === 'disagree') disagreements.push(row);
    verdicts[row.verdict ?? 'none'] += 1;
  }
  return { total: rows.length, counts, verdicts, disagreements, stale: rollupsStale(db) };
}

/** What the database holds, from Layer 1 and the bookkeeping tables. */
export function status(db) {
  return {
    tz: db.prepare("SELECT value FROM meta WHERE key = 'tz'").get()?.value,
    byKind: db
      .prepare(
        `SELECT producer, kind, SUM(n) AS n, MIN(day) AS first_day, MAX(day) AS last_day
           FROM event_day GROUP BY producer, kind ORDER BY producer, kind`,
      )
      .all(),
    lastImport: db.prepare('SELECT * FROM imports ORDER BY rowid DESC LIMIT 1').get(),
    conflicts: db.prepare('SELECT COUNT(*) AS n FROM conflicts').get().n,
    rejects: db.prepare('SELECT COUNT(*) AS n FROM rejects').get().n,
    subjects: db.prepare('SELECT COUNT(*) AS n FROM subject_ref').get().n,
    // In a store converted to trials, the old-shaped answers and writings that arrived after it
    // (MIGRATION-PLAN.md S4's gate: zero). Null before the conversion, when they are the norm.
    trialSwap: trialSwap(db),
    legacyShape: trialSwap(db) === null ? null : db.prepare(
      "SELECT COALESCE(SUM(n), 0) AS n FROM event_day WHERE kind IN ('answer', 'writing')",
    ).get().n,
    rollupsStale: rollupsStale(db),
  };
}
