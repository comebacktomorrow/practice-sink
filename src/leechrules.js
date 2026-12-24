// The leech rules the phone and the sink share (japanese-apps docs/CUSTODY-STACKS-QUESTIONS.md,
// settled 2026-12-04 as D55 to D65, build step S1; spec docs/specifications/LEECH-RULES.md).
//
// The phone decides these things itself, offline, so that its review stacks, reinforcement and
// custody work with no sink (D54). This file is the same rules in JavaScript, so the sink can
// recompute every decision the phone made. Both copies are held to the hand-written vectors in
// test/fixtures/leech-rules.json (the fork's LeechRules.swift and LeechRulesTest). Change a rule only
// as a new RULES_VERSION with new vectors: the phone never retunes itself.
//
// What is here:
//   - where a missed review lands (WaniKani's rule);
//   - the trough: the failures of a passed item fallen to Guru 1 or below, counted until it passes
//     Guru 1 again (LEECH-CUSTODY §2d, bin/custody-triggers);
//   - the reinforcement window, on the sliding scale (LEECH-CUSTODY §2d);
//   - D26's first-failure holdout: a pinned hash of the item and the day of the miss;
//   - the custody trigger (D25) and custody's clock (CUSTODY-RELEASE-TEST §4);
//   - which track a missed review starts: custody's trigger first, then D26's first failure (D62);
//   - which review stack an item is in: Reviews, Fallen or Leeches (LEECH-STREAM §3, and
//     D64 for the names), with the leech rule's sticky membership (D57).
// What is not: the custody coin flip and its clusters. While the custody test runs only the sink
// makes them (D24, D35, D54), from private/custody-allocation.json.

import { createHash } from 'node:crypto';

export const RULES_VERSION = 'leech_rules_v1';

/** SRS stages: Apprentice 1-4, Guru 1 = 5, Guru 2 = 6, Master 7, Enlightened 8, Burned 9. */
export const GURU_1 = 5;

const HOUR = 3600e3;
const DAY = 24 * HOUR;

/**
 * Where a missed review leaves the item (knowledge.wanikani.com, "SRS stages"):
 * stage - ceil(wrong / 2) x (2 at Guru or above, else 1), never below 1. `wrong` counts the wrong
 * answers in the review across both halves (at least 1 for a miss).
 */
export function landingStage(stageBefore, wrong) {
  if (!wrong) return stageBefore;
  const step = Math.ceil(wrong / 2) * (stageBefore >= GURU_1 ? 2 : 1);
  return Math.max(1, stageBefore - step);
}

// ── the trough ────────────────────────────────────────────────────────────────

/**
 * One review of an item, folded into its trough state.
 *
 * state: { in_trough: boolean, failures: number } (start: { in_trough: false, failures: 0 }).
 * review: { passed: whether the item had passed (reached Guru) before this review,
 *           stage_before, stage_after: as WaniKani recorded them, correct: boolean }.
 * Returns { state, failure: null, or the failure's number in the trough (1 = the fall, the first
 *           failure; 2 = the second; ...) }.
 *
 * A passed item's failed review that leaves it at Guru 1 or below is a failure in the trough; the
 * first one is the fall. The item leaves the trough when a review at Guru 1 passes. Only passed
 * items have a trough. Burned or not, an unpassed item's state never changes.
 */
export function troughStep(state, review) {
  const s = { in_trough: Boolean(state?.in_trough), failures: state?.failures ?? 0 };
  if (!review.passed) return { state: s, failure: null };
  if (!review.correct && review.stage_after <= GURU_1) {
    const failures = s.in_trough ? s.failures + 1 : 1;
    return { state: { in_trough: true, failures }, failure: failures };
  }
  if (review.correct && s.in_trough && review.stage_before === GURU_1) {
    return { state: { in_trough: false, failures: 0 }, failure: null };
  }
  return { state: s, failure: null };
}

// ── the reinforcement window ─────────────────────────────────────────────────

/**
 * The sliding scale (LEECH-CUSTODY §2d, David 2026-10-08): the gap from the miss to the
 * reinforcement, as a share r of the time left before WaniKani's next review, by the stage the miss
 * landed at. A written-down parameter, not a finding: every reinforcement logs its actual gap.
 */
export const WINDOW_SHARE = Object.freeze({ 1: 0.40, 2: 0.37, 3: 0.33, 4: 0.30, 5: 0.25, 6: 0.20 });
/** The window stays open until this many times its opening offset (so it ends by about 43%). */
export const WINDOW_CLOSE = 1.5;

/**
 * The reinforcement window for a miss.
 *
 * input: { miss_at: ISO instant of the missed review, next_review_at: the assignment's
 *          available_at after it, landed: the stage the miss left it at }.
 * Returns { share, opens_at, closes_at } as ISO instants (whole ms), or null when the stage has no
 * share or the next review is not after the miss.
 * Opens at T x r / (1 + r) after the miss, T being the time to the next review; closes at 1.5x that.
 */
export function reinforcementWindow({ miss_at: missAt, next_review_at: nextAt, landed }) {
  const share = WINDOW_SHARE[landed];
  const miss = Date.parse(missAt);
  const span = Date.parse(nextAt) - miss;
  if (share === undefined || !(span > 0)) return null;
  const offset = (span * share) / (1 + share);
  return {
    share,
    opens_at: new Date(Math.round(miss + offset)).toISOString(),
    closes_at: new Date(Math.round(miss + WINDOW_CLOSE * offset)).toISOString(),
  };
}

// ── D26: the first-failure holdout ───────────────────────────────────────────

/** Pinned 2026-12-04, before any assignment was made. Never change it within RULES_VERSION. */
export const HOLDOUT_SALT = 'd26-first-failure-holdout-v1-acc0489bcf035fe4';

/**
 * D26's arm for a first failure in the trough: SHA-256 of `salt|subject_id|day`, the day being the
 * UTC calendar date of the miss; the first byte under 128 gives reinforcement, else none.
 * Returns { day, byte, arm: 'reinforce' | 'none' }.
 */
export function holdoutArm({ subject_id: subjectId, miss_at: missAt }) {
  const day = new Date(Date.parse(missAt)).toISOString().slice(0, 10);
  const hex = createHash('sha256').update(`${HOLDOUT_SALT}|${subjectId}|${day}`, 'utf8').digest('hex');
  const byte = parseInt(hex.slice(0, 2), 16);
  return { day, byte, arm: byte < 128 ? 'reinforce' : 'none' };
}

// ── custody ──────────────────────────────────────────────────────────────────

/**
 * D25's trigger: an ordinary review of a passed item that fails and leaves it at Apprentice 1 or 2.
 * Entry itself (once per item, after binding, before entry closes) is the sink's to decide while
 * the test runs; this is only whether the review meets the trigger.
 */
export function custodyTrigger({ passed, correct, stage_after: stageAfter }) {
  return Boolean(passed) && correct === false && stageAfter <= 2;
}

/** CUSTODY-RELEASE-TEST §4: three sessions at least 2 days apart, release 2 days after the third. */
export const CUSTODY = Object.freeze({ sessions: 3, min_gap_days: 2, release_after_days: 2, lapse_session_days: 14 });

/**
 * Custody's clock for one entered item.
 *
 * input: { entered_at, sessions: ISO instants of the sessions worked so far, in order }.
 * Returns { next_session_from: ISO or null (null once three are done), release_at: ISO or null
 * (set once three are done) }. The first session is open from entry; each later one from 2 days
 * after the one before.
 */
export function custodyClock({ entered_at: enteredAt, sessions = [] }) {
  const done = sessions.length;
  if (done >= CUSTODY.sessions) {
    const last = Date.parse(sessions[CUSTODY.sessions - 1]);
    return { next_session_from: null, release_at: new Date(last + CUSTODY.release_after_days * DAY).toISOString() };
  }
  const from = done === 0 ? Date.parse(enteredAt) : Date.parse(sessions[done - 1]) + CUSTODY.min_gap_days * DAY;
  return { next_session_from: new Date(from).toISOString(), release_at: null };
}

/**
 * Whether custody has lapsed (D35, A5): 14 days that had a review session in the fork, after the
 * last day anything was worked on the item (or its entry day), with nothing worked.
 *
 * input: { last_worked_day: 'YYYY-MM-DD' (the local day of entry or of the last session),
 *          session_days: the local days that had a review session, any order, repeats allowed }.
 * Returns { idle_session_days, lapsed }.
 */
export function custodyLapse({ last_worked_day: lastDay, session_days: days = [] }) {
  const idle = new Set(days.filter((d) => d > lastDay)).size;
  return { idle_session_days: idle, lapsed: idle >= CUSTODY.lapse_session_days };
}

// ── which track a miss starts ────────────────────────────────────────────────

/**
 * The precedence between custody and D26 (D62; CUSTODY-RELEASE-TEST §8, 2026-12-04): a review that
 * meets the custody trigger is never also a D26 first failure, whatever its arm and whether or not
 * the sink enters it, so the control arm stays in WaniKani's loop and D26's analysis drops these
 * reviews by rule. Otherwise the trough's failure number decides: 1 is D26's first failure (hashed),
 * 2 or more a later failure (the second rung).
 *
 * missTrack(state, review) -> { state, failure, track: 'custody' | 'first_failure' |
 *                              'later_failure' | null }, `state` and `review` as for troughStep.
 */
export function missTrack(state, review) {
  const step = troughStep(state, review);
  let track = null;
  if (custodyTrigger(review)) track = 'custody';
  else if (step.failure === 1) track = 'first_failure';
  else if (step.failure >= 2) track = 'later_failure';
  return { ...step, track };
}

// ── the review stacks ────────────────────────────────────────────────────────

export const STACKS = Object.freeze(['reviews', 'fallen', 'leeches']);

/**
 * The leech rule (LEECH-STREAM §3; D57, accepted 2026-12-04): enhanced score 1 or more, passed,
 * not burned, decided when the item reaches Guru 1 and kept until it clears Enlightened (burns) or
 * falls below Guru 1. `leechStep` folds one review into membership; `leechSeed` decides it for an
 * item already at Guru 1 or above when the stack is first switched on.
 *
 * leechStep(member, { stage_before, stage_after, enhanced: the enhanced score after the review,
 *                     or null }) -> boolean
 */
export function leechStep(member, { stage_before: before, stage_after: after, enhanced }) {
  if (after < GURU_1 || after >= 9) return false;
  if (before < GURU_1 && after >= GURU_1) return enhanced !== null && enhanced !== undefined && enhanced >= 1;
  return Boolean(member);
}

export function leechSeed({ stage, passed, enhanced }) {
  return Boolean(passed) && stage >= GURU_1 && stage < 9 && enhanced !== null && enhanced !== undefined && enhanced >= 1;
}

/**
 * Which stack shows an item's due review.
 *
 * input: { passed, stage, leech_member, fallen_on, leeches_on } -> 'reviews' | 'fallen' | 'leeches'.
 * Fallen: a passed item back at Apprentice (1 to 4). Each stack is a switch, and off means the
 * review stays in Reviews, so the app falls back to one queue.
 */
export function stackOf({ passed, stage, leech_member: member, fallen_on: fallenOn, leeches_on: leechesOn }) {
  if (fallenOn && passed && stage >= 1 && stage < GURU_1) return 'fallen';
  if (leechesOn && member && stage >= GURU_1 && stage < 9) return 'leeches';
  return 'reviews';
}
