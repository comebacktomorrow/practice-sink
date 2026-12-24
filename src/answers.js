// Answers as the readers of Layer 0 read them, whichever shape they were stored in.
//
// The fork's answers arrive as `answer` today and as `trial` once it moves (japanese-apps
// docs/MIGRATION-PLAN.md S2), and converted history is all `trial` after the swap (S4). The reports
// that read answer lines straight from the event log (readingreport, replay, tilereport,
// batchreport, bin/custody-triggers) read both through this, so they need no other change and give
// the same output on converted history. A trial is an answer when it is one as `answer_day` counts
// it (rollups.js): from the form, typed or self-graded. Its subject and axis are read from the
// common fields; everything else is the producer's own field, which the trial keeps flat.

import { trialProblem } from './trial.js';

/** The stored kinds an answer can be, for a `WHERE kind IN (...)`. */
export const ANSWER_KINDS_SQL = "kind IN ('answer', 'trial')";

const ANSWER_MODES = new Set(['typed', 'reported']);

/**
 * A parsed event as an `answer`, or null when it is not one. An `answer` comes back as it is. A
 * `trial` from the form, typed or self-graded, comes back with `kind`, `axis`, `subject_id` and
 * `is_correct` as an answer has them (`is_correct` from `correct`, or the producer's own where the
 * trial is unscored, as a skip is). Any other event, or a trial that breaks the contract, is null.
 */
export function asAnswer(event) {
  if (event?.kind === 'answer') return event;
  if (event?.kind !== 'trial' || trialProblem(event) !== null) return null;
  if (event.direction !== 'from-form' || !ANSWER_MODES.has(event.mode)) return null;
  return {
    ...event,
    kind: 'answer',
    axis: event.link,
    subject_id: event.target?.subject_id ?? null,
    is_correct: typeof event.correct === 'boolean' ? event.correct : event.is_correct,
  };
}

/** Events with every answer-shaped trial read as an `answer`; other events unchanged. */
export const withAnswers = (events) => events.map((e) => (e.kind === 'trial' ? asAnswer(e) ?? e : e));
