// The database: its schema, and the settings a rollup depends on.
//
// Three layers (BRIEF.md §4). Layer 0 is `events`: append-only, never edited, never read on a
// routine path. It holds what the producer wrote, or its conversion with `from_legacy.line_sha256`
// pointing at the archived original (japanese-apps docs/MIGRATION-PLAN.md §1; src/convert.js). Layer 1 is the `*_day` tables (counts in day buckets) and a few per-event records
// keyed by the event's own id, all updated in the same transaction as the insert that caused them.
// Anything user-facing (Layer 2) reads Layer 1 only.
//
// No migrations framework (BRIEF.md §7). The schema is idempotent `CREATE ... IF NOT EXISTS`,
// and `user_version` records which shape a file has. A change to what a rollup means is not a
// migration: it is `rebuild-rollups`, a deliberate replay of Layer 0.

import Database from 'better-sqlite3';

// 2 (2026-09-23): the per-event label records. An existing database needs one `rebuild-rollups`
// to backfill them; `rollupsStale` says so until it has had one.
// 3 (2026-09-26): a lesson quiz's first answers are counted as `lesson_quiz`, not `normal`
// (rollups.js, `answerContext`). One `rebuild-rollups` moves the ones already counted.
// 4 (2026-09-26): `wrong_answer` and `account`, the per-event records the repeat, X1 and verdict
// reports read. One `rebuild-rollups` backfills them.
// 5 (2026-09-29): `tile_screen` and `override`, the per-event records the landscape page reads
// (docs/proposals/LANDSCAPE-BUILD-BRIEF.md §3). One `rebuild-rollups` backfills them; the
// receiver does it at start.
// 6 (2026-10-08): `writing_day` and `writing_stroke_day`, Sumi's writing on the production axis,
// counted as Sumi counts it (sumi-kanji/public/js/log.js `fold`). One `rebuild-rollups` backfills
// them; the receiver does it at start.
// 7 (2026-10-11): the `trial` event (japanese-apps docs/MIGRATION-PLAN.md, step S1): `trial_day`
// and `trial_wrong`, and trials counted in the tables the readers already read. The legacy
// `answer` and `writing` paths are unchanged. One-way: the code before this refuses a schema 7
// file, so a rollback is the snapshot taken before deploying it.
// 8 (2026-10-12): Sumi's Phase 3 fields and the `sheet` event (japanese-apps
// docs/SUMI-PHASES-3-4-SPEC.md, B3.6 and B5): the per-event `trial_context` and `sheet_event`
// records and the `sheet_day` count. Only new tables: `trial_day` and every table a reader reads
// are as they were. One `rebuild-rollups` backfills them; the receiver does it at start. One-way
// again: the code before this refuses a schema 8 file.
// 9 (2026-11-21): `account` gains `answer_seen` and `change_verdicts` (the fork's review-flow
// prototype, tsurukame-capture#9): whether the account was given with the answer on screen, and
// the learner's verdict on each change of the label. The columns are added in place
// (migrateLayer1); one `rebuild-rollups` fills them, and the receiver does it at start. One-way:
// the code before this refuses a schema 9 file, so a rollback is the snapshot taken before.
// 10 (2026-11-30): `account` gains `label_absent`: why the card had no label on it, when it had
// none for a reason (`label_withheld`, the unlabelled sample; `label_unavailable`, the sink or its
// labels service did not answer; `no_candidate`, an answer that says nothing about another item,
// tsurukame-capture's CandidateProvider.isBlank). Added in place (migrateLayer1) and filled by the
// rebuild at start, as in 9. One-way, as 9.
export const SCHEMA_VERSION = 10;

const SCHEMA = `
-- Layer 0. One row per event, keyed by the producer's own UUID, holding the line exactly as it
-- arrived. The extracted columns are the envelope only; everything else stays in \`line\`.
CREATE TABLE IF NOT EXISTS events (
  id          TEXT PRIMARY KEY,
  v           INTEGER NOT NULL,
  ts          TEXT NOT NULL,
  device      TEXT NOT NULL,
  producer    TEXT NOT NULL,
  kind        TEXT NOT NULL,
  line        TEXT NOT NULL,
  imported_at TEXT NOT NULL,
  source      TEXT NOT NULL
) STRICT;

-- The same id arriving with different content is a producer bug. Never overwrite: keep both
-- and say so.
CREATE TABLE IF NOT EXISTS conflicts (
  id      TEXT NOT NULL,
  line    TEXT NOT NULL,
  seen_at TEXT NOT NULL,
  source  TEXT NOT NULL,
  PRIMARY KEY (id, line)
) STRICT;

-- Lines that could not be stored as events. Kept, not dropped, so a bad export is visible.
-- \`line\` is NULL when the line was refused for looking like it held a credential: that
-- content is never written anywhere (BRIEF.md §8).
CREATE TABLE IF NOT EXISTS rejects (
  source  TEXT NOT NULL,
  line_no INTEGER NOT NULL,
  reason  TEXT NOT NULL,
  line    TEXT,
  seen_at TEXT NOT NULL,
  PRIMARY KEY (source, line_no)
) STRICT;

-- One row per file per import run.
CREATE TABLE IF NOT EXISTS imports (
  run_at     TEXT NOT NULL,
  source     TEXT NOT NULL,
  name       TEXT NOT NULL,
  lines      INTEGER NOT NULL,
  inserted   INTEGER NOT NULL,
  duplicates INTEGER NOT NULL,
  conflicts  INTEGER NOT NULL,
  rejected   INTEGER NOT NULL
) STRICT;

-- Settings a rollup's meaning depends on. Changing one means rebuilding the rollups.
CREATE TABLE IF NOT EXISTS meta (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
) STRICT;

-- Layer 1. Counts, never averages: counts add to the same totals in any arrival order, which
-- two producers merging logs guarantee will vary (BRIEF.md §4). \`day\` is the local calendar
-- day in the configured time zone.
CREATE TABLE IF NOT EXISTS event_day (
  day      TEXT NOT NULL,
  producer TEXT NOT NULL,
  kind     TEXT NOT NULL,
  n        INTEGER NOT NULL,
  PRIMARY KEY (day, producer, kind)
) STRICT, WITHOUT ROWID;

-- \`outcome\`: correct, incorrect, or skipped. \`context\` is kept so a strength measure can
-- exclude retry, primed, practice and the rest (BRIEF.md §6), and topology can keep them.
CREATE TABLE IF NOT EXISTS answer_day (
  day        TEXT NOT NULL,
  producer   TEXT NOT NULL,
  subject_id INTEGER NOT NULL,
  axis       TEXT NOT NULL,
  context    TEXT NOT NULL,
  outcome    TEXT NOT NULL,
  marked     INTEGER NOT NULL,
  n          INTEGER NOT NULL,
  PRIMARY KEY (day, producer, subject_id, axis, context, outcome, marked)
) STRICT, WITHOUT ROWID;

-- How each annotation was resolved: \`offered\`, \`searched\` or \`typed\` when an item was
-- chosen, otherwise the category. This is what the residual thresholds read (TAXONOMY.md §7).
CREATE TABLE IF NOT EXISTS annotation_day (
  day        TEXT NOT NULL,
  producer   TEXT NOT NULL,
  resolution TEXT NOT NULL,
  collapsed  INTEGER NOT NULL,
  n          INTEGER NOT NULL,
  PRIMARY KEY (day, producer, resolution, collapsed)
) STRICT, WITHOUT ROWID;

-- Sumi's writing: the production axis, which no other producer can supply. Counted as Sumi
-- counts its own day buckets (sumi-kanji/public/js/log.js \`fold\`), so the two can be checked
-- against one set of golden vectors (test/sumi-events.test.js) rather than trusted to agree.
-- Keyed by \`char\`, not \`subject_id\`: Sumi writes kanji WaniKani may not have, and sends
-- null for those. \`help\` is Sumi's band: none, hint, copy, led (log.js \`helpBand\`).
CREATE TABLE IF NOT EXISTS writing_day (
  day      TEXT NOT NULL,
  producer TEXT NOT NULL,
  char     TEXT NOT NULL,
  help     TEXT NOT NULL,
  pass     INTEGER NOT NULL,
  n        INTEGER NOT NULL,
  PRIMARY KEY (day, producer, char, help, pass)
) STRICT, WITHOUT ROWID;

-- Per stroke, within a writing. \`reason\` is '' for the row that counts the stroke failing, and
-- otherwise one reason the judge gave — so a failed stroke with two reasons is one '' row and two
-- reason rows, and neither count is inferred from the other. \`stroke\` is the reference stroke
-- (Sumi's \`i\`), never the order it was drawn in. This is mechanism evidence, not strength:
-- which stroke, and what kind of wrong (LEECH-CUSTODY.md §4).
CREATE TABLE IF NOT EXISTS writing_stroke_day (
  day      TEXT NOT NULL,
  producer TEXT NOT NULL,
  char     TEXT NOT NULL,
  stroke   INTEGER NOT NULL,
  reason   TEXT NOT NULL,
  n        INTEGER NOT NULL,
  PRIMARY KEY (day, producer, char, stroke, reason)
) STRICT, WITHOUT ROWID;

-- The \`trial\` event (japanese-apps docs/MIGRATION-PLAN.md §2, §5.2): one row per judged thing,
-- whatever the activity, keyed by what strength is kept per (link, direction, mode) and what a
-- report needs to set aside (context, outcome, marked, help). \`subject_id\` is the target's (0 when
-- it has none) and \`char\` the character a writing names ('' when none): a writing of a kanji
-- WaniKani lacks is counted by its character. A null link or direction (a converted writing, whose
-- cue was never recorded; a trace) is ''. \`context\` is \`answerContext\`'s, '' when the producer
-- has none. \`outcome\`: correct, incorrect, incomplete (a writing abandoned part way), skipped, or
-- unscored. \`help\` is Sumi's band of \`help\`, '' when none was recorded.
CREATE TABLE IF NOT EXISTS trial_day (
  day        TEXT NOT NULL,
  producer   TEXT NOT NULL,
  subject_id INTEGER NOT NULL,
  char       TEXT NOT NULL,
  link       TEXT NOT NULL,
  direction  TEXT NOT NULL,
  mode       TEXT NOT NULL,
  context    TEXT NOT NULL,
  outcome    TEXT NOT NULL,
  marked     INTEGER NOT NULL,
  help       TEXT NOT NULL,
  n          INTEGER NOT NULL,
  PRIMARY KEY (day, producer, subject_id, char, link, direction, mode, context, outcome, marked, help)
) STRICT, WITHOUT ROWID;

-- Sumi's Phase 3 (japanese-apps docs/SUMI-PHASES-3-4-SPEC.md, B3.6 and B5), kept apart from
-- \`trial_day\` so that nothing a reader reads moves. One row per drawn trial that carries the
-- context (\`function\` or \`recipe\`), by its event id: what the sheet was for, which recipe and
-- source chose it, where on the sheet it sat, whether it was a rewrite or an earned repeat, the
-- tapes peeled on a check (\`hints\`, JSON \`[{tape, at}]\`, NULL when the trial is no check) and the
-- earlier writings in view (\`visible_earlier\`, JSON \`[{rep, fade}]\`). Strength is a check that is
-- not a rewrite and not assisted; this table is where that is told apart. Null where Sumi sent none.
CREATE TABLE IF NOT EXISTS trial_context (
  event_id        TEXT PRIMARY KEY,
  day             TEXT NOT NULL,
  producer        TEXT NOT NULL,
  subject_id      INTEGER NOT NULL,
  char            TEXT NOT NULL,
  function        TEXT,
  recipe          TEXT,
  recipe_version  INTEGER,
  session         TEXT,
  prompt          TEXT,
  link            TEXT,
  direction       TEXT,
  source_kind     TEXT,
  source_group    TEXT,
  source_seed     TEXT,
  band            INTEGER,
  cell            INTEGER,
  cell_mm         REAL,
  rewrite         INTEGER NOT NULL,
  added_repeat    INTEGER NOT NULL,
  hints           TEXT,
  hint_count      INTEGER,
  visible_earlier TEXT,
  visible_count   INTEGER,
  correct         INTEGER,
  order_ok        INTEGER,
  help            REAL
) STRICT;
CREATE INDEX IF NOT EXISTS trial_context_day ON trial_context (day, producer, function, recipe);
CREATE INDEX IF NOT EXISTS trial_context_subject ON trial_context (subject_id, char);

-- The \`sheet\` event: a summary of one sheet, with a defined end. \`end\` is finished or left;
-- \`taught\` is true when an introduce sheet finished, which is what makes a kanji taught. The
-- count by day is \`sheet_day\`; the sheet itself is \`sheet_event\`, by its event id. \`chars\` and
-- \`subject_ids\` are JSON lists, the latter null for a kanji WaniKani lacks.
CREATE TABLE IF NOT EXISTS sheet_day (
  day      TEXT NOT NULL,
  producer TEXT NOT NULL,
  function TEXT NOT NULL,
  recipe   TEXT NOT NULL,
  end      TEXT NOT NULL,
  taught   INTEGER NOT NULL,
  n        INTEGER NOT NULL,
  PRIMARY KEY (day, producer, function, recipe, end, taught)
) STRICT, WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS sheet_event (
  event_id       TEXT PRIMARY KEY,
  day            TEXT NOT NULL,
  producer       TEXT NOT NULL,
  session        TEXT,
  function       TEXT,
  recipe         TEXT,
  recipe_version INTEGER,
  source_kind    TEXT,
  source_group   TEXT,
  source_seed    TEXT,
  layout_cols    INTEGER,
  layout_rows    INTEGER,
  chars          TEXT,
  subject_ids    TEXT,
  started_at     TEXT NOT NULL,
  ended_at       TEXT NOT NULL,
  planned        INTEGER NOT NULL,
  written        INTEGER NOT NULL,
  added_repeats  INTEGER NOT NULL,
  rewrites       INTEGER NOT NULL,
  strays         INTEGER NOT NULL,
  abandoned      INTEGER NOT NULL,
  wash           TEXT,
  end            TEXT NOT NULL,
  taught         INTEGER NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS sheet_event_day ON sheet_event (day, producer, function);

-- Layer 1, per event rather than per day. A check that needs two events cannot be a count: a
-- reflection and the answer it is about can arrive in either order, in different files. So each
-- half is kept here as a small record keyed by its own event, and the two are joined when read
-- (BRIEF.md §4). Both are pure functions of one event, rebuilt with the rest of Layer 1.
--
-- The kana diff's label for each wrong reading answer, computed here from the answer row alone
-- (KANA-DIFF.md; src/kanadiff.js \`labelFor\`). \`label\` is canonical JSON: {against, edits, near}.
CREATE TABLE IF NOT EXISTS reading_label (
  attempt_id    TEXT PRIMARY KEY,
  day           TEXT NOT NULL,
  producer      TEXT NOT NULL,
  label_version TEXT NOT NULL,
  label         TEXT NOT NULL
) STRICT;

-- What a reflection says the phone showed (\`labels_shown\`), and the learner's verdict on it:
-- agree, disagree, or NULL when none was given.
CREATE TABLE IF NOT EXISTS shown_label (
  reflection_id TEXT PRIMARY KEY,
  attempt_id    TEXT NOT NULL,
  day           TEXT NOT NULL,
  producer      TEXT NOT NULL,
  label_version TEXT NOT NULL,
  label         TEXT NOT NULL,
  verdict       TEXT
) STRICT;
CREATE INDEX IF NOT EXISTS shown_label_attempt ON shown_label (attempt_id);

-- One row per answer the checker called wrong (\`checker_result\` incorrect; a shake is not one),
-- with the typed text as the checker compares it: a reading in hiragana, a meaning by the meaning
-- rule. \`context\` as answer_day counts it. For repeats (the same answer in separate encounters)
-- and X1 (both axes of one encounter pointing at the same other item).
CREATE TABLE IF NOT EXISTS wrong_answer (
  attempt_id   TEXT PRIMARY KEY,
  day          TEXT NOT NULL,
  producer     TEXT NOT NULL,
  session_id   TEXT,
  encounter_id TEXT,
  subject_id   INTEGER NOT NULL,
  axis         TEXT NOT NULL,
  context      TEXT NOT NULL,
  marked       INTEGER NOT NULL,
  text         TEXT NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS wrong_answer_subject ON wrong_answer (subject_id, axis, text);
CREATE INDEX IF NOT EXISTS wrong_answer_encounter ON wrong_answer (encounter_id);

-- \`wrong_answer\` for a trial: one row per trial the checker called wrong (\`checker_result\`
-- incorrect, as there), with its link, direction and mode in place of the axis.
CREATE TABLE IF NOT EXISTS trial_wrong (
  attempt_id   TEXT PRIMARY KEY,
  day          TEXT NOT NULL,
  producer     TEXT NOT NULL,
  session_id   TEXT,
  encounter_id TEXT,
  subject_id   INTEGER NOT NULL,
  link         TEXT NOT NULL,
  direction    TEXT NOT NULL,
  mode         TEXT NOT NULL,
  context      TEXT NOT NULL,
  marked       INTEGER NOT NULL,
  text         TEXT NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS trial_wrong_subject ON trial_wrong (subject_id, link, text);
CREATE INDEX IF NOT EXISTS trial_wrong_encounter ON trial_wrong (encounter_id);

-- One row per account of an attempt: an in-review annotation, a post-review reflection, or an
-- amendment. \`chosen\` is a JSON array of subject ids; \`route\` the first category, when no item was
-- chosen. On a reflection, the label that was on screen, where it came from, and the verdict.
-- \`answer_seen\` is 1 when the account was given with the answer on screen: every reflection and
-- amendment (they come after the review), and an annotation that says so (\`answer_seen: true\`,
-- the eye or a reveal before the choice, fork review-flow prototype 2026-11-21); 0 for an
-- annotation given blind, which is every one before then. \`change_verdicts\` is the learner's
-- verdict on each change of the label, as JSON [{index, verdict}] in the phone's order, \`index\`
-- being the edit's place in the kana diff; NULL when none was given.
CREATE TABLE IF NOT EXISTS account (
  event_id      TEXT PRIMARY KEY,
  kind          TEXT NOT NULL,
  attempt_id    TEXT NOT NULL,
  ts            TEXT NOT NULL,
  day           TEXT NOT NULL,
  producer      TEXT NOT NULL,
  chosen        TEXT NOT NULL,
  route         TEXT,
  label_source  TEXT,
  label_version TEXT,
  label_text    TEXT,
  verdict       TEXT,
  answer_seen   INTEGER,
  change_verdicts TEXT,
  label_absent  TEXT
) STRICT;
CREATE INDEX IF NOT EXISTS account_attempt ON account (attempt_id);

-- One row per annotation that recorded the candidate tiles it offered (\`offered\`): what was on
-- screen and what was chosen, as the phone recorded it. \`offered\` is every tile but the chosen
-- one, in the order recorded, as JSON [{subject_id, sources}]; the chosen tile's sources are
-- \`chosen_sources\`. \`chosen_position\` is where the chosen tile sat, recorded since fork 56d5d29
-- (2026-09-28) and NULL before; \`tile_order\` is ranked or shuffled from then on too. For the tile
-- orders and their calibration (the landscape's lists, \`report tiles\`, \`report replay\`).
CREATE TABLE IF NOT EXISTS tile_screen (
  event_id         TEXT PRIMARY KEY,
  attempt_id       TEXT NOT NULL,
  ts               TEXT NOT NULL,
  day              TEXT NOT NULL,
  producer         TEXT NOT NULL,
  candidate_source TEXT,
  tile_order       TEXT,
  offered          TEXT NOT NULL,
  chosen           TEXT NOT NULL,
  chosen_via       TEXT,
  chosen_sources   TEXT,
  chosen_position  INTEGER
) STRICT;
CREATE INDEX IF NOT EXISTS tile_screen_attempt ON tile_screen (attempt_id);

-- One row per override: an answer the learner undid (\`mark_correct\`) or a Typo forgiven by a
-- correct retype (\`typo_retyped\`), TAXONOMY.md B7. \`attempt_id\` names the answer undone; the
-- phone leaves it out when there was none. Forgiven answers are left out of every confusion.
CREATE TABLE IF NOT EXISTS override (
  event_id   TEXT PRIMARY KEY,
  attempt_id TEXT,
  ts         TEXT NOT NULL,
  day        TEXT NOT NULL,
  producer   TEXT NOT NULL,
  subject_id INTEGER,
  axis       TEXT,
  how        TEXT
) STRICT;
CREATE INDEX IF NOT EXISTS override_attempt ON override (attempt_id);

-- Reference data, not events: which characters a subject id stands for, so reports can print
-- them. Refreshing it is a re-derivation, never a rewrite of anything measured.
CREATE TABLE IF NOT EXISTS subject_ref (
  id         INTEGER PRIMARY KEY,
  characters TEXT,
  type       TEXT,
  level      INTEGER
) STRICT;

-- David's verdicts on Sumi's judge (japanese-apps docs/SUMI-JUDGE-ON-THE-SINK.md §2.3): for an attempt of a
-- trial (its place in the trial's \`strokes\`; -1 for a writing from memory as a whole), whether the judge was right.
-- The sink's own data, not events: kept with the store and its snapshots. Nothing in Layer 1 reads it, so it needs no
-- schema version of its own.
-- Tunings of Sumi's judge kept from the writing page's tuning view (SUMI-JUDGE-ON-THE-SINK.md §2.4): the knobs as
-- assess.js TUNING has them, and the judge version they were made against. Making one current is a later step.
CREATE TABLE IF NOT EXISTS judge_tuning (
  id            INTEGER PRIMARY KEY,
  at            TEXT NOT NULL,
  name          TEXT NOT NULL,
  note          TEXT,
  knobs         TEXT NOT NULL,
  judge_version INTEGER NOT NULL
) STRICT;

-- Which kept tuning is current, as a history: the latest row is it (a null tuning: Sumi's shipped knobs). Making one
-- current is deliberate, from the writing page; Sumi fetches it with GET /v1/tuning/sumi.
CREATE TABLE IF NOT EXISTS judge_tuning_current (
  at        TEXT NOT NULL,
  tuning_id INTEGER
) STRICT;

-- Which kept tuning Sumi's CHECKS are judged under, as a history like judge_tuning_current (D29, David 2026-11-15:
-- a new tuning reaches checks only when he applies it to them; practice takes the current one at the next fetch).
-- A change here is a break in check evidence. Seeded once, from the current tuning, by seedChecksTuning below.
CREATE TABLE IF NOT EXISTS judge_tuning_checks (
  at        TEXT NOT NULL,
  tuning_id INTEGER
) STRICT;

-- A writing set aside on the writing page, or put back (1 or 0), over what the sink decides for itself (writing.js
-- \`asideOf\`): out of the stacks and findings, or back in them. One row a writing; none, the sink's own call.
CREATE TABLE IF NOT EXISTS writing_aside (
  trial_id TEXT PRIMARY KEY,
  aside    INTEGER NOT NULL CHECK (aside IN (0, 1)),
  at       TEXT NOT NULL
) STRICT;

CREATE TABLE IF NOT EXISTS judge_label (
  trial_id TEXT NOT NULL,
  attempt  INTEGER NOT NULL,
  label    TEXT NOT NULL CHECK (label IN ('right', 'wrong')),
  note     TEXT,
  at       TEXT NOT NULL,
  PRIMARY KEY (trial_id, attempt)
) STRICT;

-- David's label on how a writing from memory read against one look-alike (tells.js; japanese-apps
-- docs/SUMI-TELLING-LOOK-ALIKES.md, stage 1): the reading right or wrong. Apart from judge_label, which is keyed by
-- attempt: one row a writing and look-alike.
CREATE TABLE IF NOT EXISTS tell_label (
  trial_id TEXT NOT NULL,
  other    TEXT NOT NULL,
  label    TEXT NOT NULL CHECK (label IN ('right', 'wrong')),
  note     TEXT,
  at       TEXT NOT NULL,
  PRIMARY KEY (trial_id, other)
) STRICT;

-- Reference data about the learner: the subjects a tsurukame cache says were started, and when
-- (\`import-learnt\`). The reading split names only learnt items (READING-SPLIT.md); \`report readings\`
-- takes these, plus whatever the sink saw answered, as learnt. Replaced whole on each import.
-- Nothing in Layer 1 depends on it, so it needs no schema version of its own.
-- srs_stage, passed_at and burned_at (2026-09-28, terrain-fit REPORT-5.md section 8) are each
-- started subject's current stage and dates, from the same assignments.
CREATE TABLE IF NOT EXISTS learnt_ref (
  subject_id INTEGER PRIMARY KEY,
  started_at TEXT NOT NULL,
  srs_stage  INTEGER,
  passed_at  TEXT,
  burned_at  TEXT
) STRICT;

-- The learner's lifetime counts per subject, from WaniKani's review statistics with the sink's own
-- token (2026-09-28; the visualisation report and terrain-fit asked for them). Numbers only.
-- lifetime_day keeps, for each local day, the counts of the subjects that changed that day, so
-- lifetime difficulty can be followed over time; and, from 2026-10-04, their streaks, so a leech
-- score can be too (docs/proposals/LEECH-SCORE.md; null on the days before). Reference data, like learnt_ref: nothing in
-- Layer 1 depends on it, so no schema version.
CREATE TABLE IF NOT EXISTS lifetime_ref (
  subject_id             INTEGER PRIMARY KEY,
  meaning_correct        INTEGER NOT NULL,
  meaning_incorrect      INTEGER NOT NULL,
  meaning_current_streak INTEGER NOT NULL,
  meaning_max_streak     INTEGER NOT NULL,
  reading_correct        INTEGER NOT NULL,
  reading_incorrect      INTEGER NOT NULL,
  reading_current_streak INTEGER NOT NULL,
  reading_max_streak     INTEGER NOT NULL,
  percentage_correct     INTEGER,
  hidden                 INTEGER NOT NULL,
  updated_at             TEXT
) STRICT;
CREATE TABLE IF NOT EXISTS lifetime_day (
  day               TEXT NOT NULL,
  subject_id        INTEGER NOT NULL,
  meaning_correct   INTEGER NOT NULL,
  meaning_incorrect INTEGER NOT NULL,
  reading_correct   INTEGER NOT NULL,
  reading_incorrect INTEGER NOT NULL,
  meaning_current_streak INTEGER,
  meaning_max_streak     INTEGER,
  reading_current_streak INTEGER,
  reading_max_streak     INTEGER,
  PRIMARY KEY (day, subject_id)
) STRICT;

-- Custody's decisions (src/custody.js; japanese-apps docs/CUSTODY-STACKS-QUESTIONS.md, S2). Not
-- Layer 1: written once, in arrival order, by the custody pass, and never rebuilt from the events,
-- because an arm must never move. So no schema version: code before them ignores them, and a
-- rollback needs no snapshot for their sake (take one anyway, as for every deploy).
-- review_half: an encounter and its encounter-result, paired into one ordinary review.
CREATE TABLE IF NOT EXISTS review_half (
  subject_id      INTEGER NOT NULL,
  assignment_id   INTEGER NOT NULL,
  created_at      TEXT NOT NULL,
  encounter_event TEXT,
  encounter_id    TEXT,
  ts              TEXT,
  day             TEXT,
  stage_before    INTEGER,
  is_lesson       INTEGER,
  meaning_wrong   INTEGER,
  reading_wrong   INTEGER,
  review_stack    TEXT,
  result_event    TEXT,
  result_status   TEXT,
  stage_after     INTEGER,
  available_at    TEXT,
  folded          INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (subject_id, assignment_id, created_at)
) STRICT;
CREATE INDEX IF NOT EXISTS review_half_day ON review_half (day);
-- The sink's own trough per item, folded review by review (leechrules.js troughStep).
CREATE TABLE IF NOT EXISTS item_trough (
  subject_id INTEGER PRIMARY KEY,
  in_trough  INTEGER NOT NULL,
  failures   INTEGER NOT NULL,
  updated_at TEXT NOT NULL
) STRICT;
-- Each miss that starts a track, as the sink works it out (missTrack; D26's arm and window).
CREATE TABLE IF NOT EXISTS miss_track (
  encounter_id TEXT PRIMARY KEY,
  subject_id   INTEGER NOT NULL,
  ts           TEXT NOT NULL,
  track        TEXT NOT NULL,
  failure      INTEGER,
  landed       INTEGER,
  holdout_arm  TEXT,
  holdout_byte INTEGER,
  available_at TEXT,
  opens_at     TEXT,
  closes_at    TEXT
) STRICT;
-- Every custody trigger, and whether it entered (and why not).
CREATE TABLE IF NOT EXISTS custody_trigger (
  encounter_id TEXT PRIMARY KEY,
  subject_id   INTEGER NOT NULL,
  ts           TEXT NOT NULL,
  entered      INTEGER NOT NULL,
  why          TEXT NOT NULL
) STRICT;
-- The custody test's entries: one per item, its stratum, slot (null when it inherited), arm and cluster.
CREATE TABLE IF NOT EXISTS custody_entry (
  subject_id         INTEGER PRIMARY KEY,
  entry_no           INTEGER NOT NULL UNIQUE,
  entered_at         TEXT NOT NULL,
  recorded_at        TEXT NOT NULL,
  stratum            TEXT NOT NULL,
  slot               INTEGER,
  arm                TEXT NOT NULL,
  cluster            INTEGER NOT NULL,
  linked             TEXT NOT NULL,
  conflict           INTEGER NOT NULL,
  cause_encounter_id TEXT,
  axes               TEXT NOT NULL,
  landed_stage       INTEGER,
  plan_id            TEXT UNIQUE,
  rules_version      TEXT NOT NULL,
  terrain_version    TEXT NOT NULL
) STRICT;
-- Plans: the sink's custody plans and the phone's own (reinforcement), with who made each.
CREATE TABLE IF NOT EXISTS plan_record (
  plan_id            TEXT PRIMARY KEY,
  subject_id         INTEGER,
  track              TEXT,
  arm                TEXT,
  made_by            TEXT NOT NULL,
  cause_encounter_id TEXT,
  opens_at           TEXT,
  closes_at          TEXT,
  made_at            TEXT NOT NULL,
  event_id           TEXT
) STRICT;
CREATE INDEX IF NOT EXISTS plan_record_cause ON plan_record (cause_encounter_id);
CREATE TABLE IF NOT EXISTS plan_outcome_record (
  event_id      TEXT PRIMARY KEY,
  plan_id       TEXT NOT NULL,
  subject_id    INTEGER,
  track         TEXT,
  session_index INTEGER,
  outcome       TEXT NOT NULL,
  attempts      TEXT,
  escalated     INTEGER NOT NULL,
  ts            TEXT NOT NULL,
  day           TEXT NOT NULL,
  early         INTEGER NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS plan_outcome_plan ON plan_outcome_record (plan_id);
-- How a custody-arm item's custody ended: released or lapsed.
CREATE TABLE IF NOT EXISTS custody_end (
  subject_id INTEGER PRIMARY KEY,
  outcome    TEXT NOT NULL,
  at         TEXT NOT NULL
) STRICT;
-- Ordinary reviews of a custody-arm item during its custody (the hold came too late, or elsewhere).
CREATE TABLE IF NOT EXISTS custody_review (
  encounter_id TEXT PRIMARY KEY,
  subject_id   INTEGER NOT NULL,
  ts           TEXT NOT NULL,
  review_stack TEXT
) STRICT;
-- A passed item's stage dropping to Apprentice 1 or 2 between two WaniKani syncs (wkreference.js).
-- custody.js treats one that no captured review explains as a trigger (CUSTODY-RELEASE-TEST §2).
CREATE TABLE IF NOT EXISTS stage_drop (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  subject_id INTEGER NOT NULL,
  from_stage INTEGER NOT NULL,
  to_stage   INTEGER NOT NULL,
  seen_at    TEXT NOT NULL,
  -- WaniKani's wrong-answer counts for the item just before this sync, so custody can tell which
  -- side the fall was on from how they moved (null: no statistics then).
  meaning_incorrect_before INTEGER,
  reading_incorrect_before INTEGER,
  -- What custody made of it: null while it waits, else 'explained', 'entered', 'skipped, sides unknown',
  -- 'not entered: <why>' or 'fault'.
  settled    TEXT,
  settled_at TEXT
);
-- Events and stage drops the custody pass could not handle (a bug or a malformed event): set aside
-- so one bad row never stops custody, and shown by sink custody status.
CREATE TABLE IF NOT EXISTS custody_fault (
  id     INTEGER PRIMARY KEY AUTOINCREMENT,
  source TEXT NOT NULL,
  ref    INTEGER NOT NULL,
  error  TEXT NOT NULL,
  at     TEXT NOT NULL
);
-- Where the sink's recompute and the phone disagreed (D54: logged, never corrected).
CREATE TABLE IF NOT EXISTS rules_disagreement (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id   TEXT,
  subject_id INTEGER,
  what       TEXT NOT NULL,
  phone      TEXT,
  sink       TEXT,
  at         TEXT NOT NULL
);
-- The leeches Sumi teaches from, as they were on the day the list was made (leechlist.js). Written once, never
-- updated: \`half\` is lead (offered first) or held (waits for the release), \`taught_before\` whether Sumi had
-- taught it by then. When it was made and released is in \`meta\`.
CREATE TABLE IF NOT EXISTS leech_list (
  char          TEXT PRIMARY KEY,
  subject_id    INTEGER NOT NULL,
  stage         INTEGER,
  score         REAL NOT NULL,
  half          TEXT NOT NULL,
  taught_before INTEGER NOT NULL
) STRICT;
`;

export const ROLLUP_TABLES = [
  'event_day', 'answer_day', 'annotation_day', 'reading_label', 'shown_label', 'wrong_answer', 'account',
  'tile_screen', 'override', 'writing_day', 'writing_stroke_day', 'trial_day', 'trial_wrong',
  'trial_context', 'sheet_day', 'sheet_event',
];

/**
 * When this store was converted to the `trial` shape (MIGRATION-PLAN.md S3 and S4), or null
 * before. `bin/convert` writes it into the new store. From then on an old-shaped `answer` or
 * `writing` should never arrive (the cutover is controlled): one that does is stored and counted
 * as `legacy_shape`, and is rolled into nothing but `event_day`. `bin/convert` folds it in.
 */
export function trialSwap(db) {
  return db.prepare("SELECT value FROM meta WHERE key = 'trial_swap'").get()?.value ?? null;
}

/**
 * Whether Layer 1 predates this schema: an upgraded database has the new tables but nothing in
 * them for the events it already held, until one `rebuild-rollups`. Null when it is current.
 */
export function rollupsStale(db) {
  const built = Number(db.prepare("SELECT value FROM meta WHERE key = 'rollups_schema'").get()?.value ?? 1);
  return built < SCHEMA_VERSION
    ? `Layer 1 was built for schema ${built}, and this is ${SCHEMA_VERSION}: run rebuild-rollups once`
    : null;
}

/**
 * The zone this database's day buckets are counted in. Read from the database, never passed in,
 * so an import can never bucket with a different zone from the one the rollups were built with.
 */
export function bucketZone(db) {
  return db.prepare("SELECT value FROM meta WHERE key = 'tz'").get().value;
}

/**
 * Opens (creating if needed) the database at `path`, and pins the time zone its day buckets use.
 * Opening with a different zone than the one the rollups were built with is refused: the
 * buckets would silently mix two definitions of "day".
 */
/**
 * Reference tables grow in place: they are not Layer 1, so no schema version, and nothing is
 * rebuilt from events. A column added to `learnt_ref` is filled by the next WaniKani sync, which is
 * made to fetch every assignment again by forgetting its watermark.
 */
function migrateReference(db) {
  // lifetime_day's streaks: added empty; the days before keep none (nothing to fetch again).
  const daily = new Set(db.prepare('PRAGMA table_info(lifetime_day)').all().map((c) => c.name));
  for (const name of ['meaning_current_streak', 'meaning_max_streak', 'reading_current_streak', 'reading_max_streak']) {
    if (!daily.has(name)) db.exec(`ALTER TABLE lifetime_day ADD COLUMN ${name} INTEGER`);
  }
  const columns = new Set(db.prepare('PRAGMA table_info(learnt_ref)').all().map((c) => c.name));
  const added = [['srs_stage', 'INTEGER'], ['passed_at', 'TEXT'], ['burned_at', 'TEXT']].filter(([name]) => !columns.has(name));
  if (added.length === 0) return;
  db.transaction(() => {
    for (const [name, type] of added) db.exec(`ALTER TABLE learnt_ref ADD COLUMN ${name} ${type}`);
    db.prepare("DELETE FROM meta WHERE key = 'wk_assignments_updated_after'").run();
  })();
}

/**
 * Layer 1 tables that gained columns after they were first made: added in place, empty. The
 * schema bump that comes with them makes the receiver rebuild Layer 1 at start, which fills them.
 */
function migrateLayer1(db) {
  const account = new Set(db.prepare('PRAGMA table_info(account)').all().map((c) => c.name));
  for (const [name, type] of [['answer_seen', 'INTEGER'], ['change_verdicts', 'TEXT'], ['label_absent', 'TEXT']]) {
    if (!account.has(name)) db.exec(`ALTER TABLE account ADD COLUMN ${name} ${type}`);
  }
}

/**
 * Once per store (D29): checks start under the tuning that is current when the table arrives, so nothing a check is
 * judged by moves at the deploy. Marked in `meta`, so a tuning made current later is never copied to checks by this.
 */
function seedChecksTuning(db) {
  if (db.prepare("SELECT 1 FROM meta WHERE key = 'checks_tuning_seeded'").get()) return;
  db.transaction(() => {
    const cur = db.prepare('SELECT at, tuning_id FROM judge_tuning_current ORDER BY rowid DESC LIMIT 1').get();
    if (cur && !db.prepare('SELECT 1 FROM judge_tuning_checks LIMIT 1').get()) {
      db.prepare('INSERT INTO judge_tuning_checks (at, tuning_id) VALUES (?, ?)').run(cur.at, cur.tuning_id);
    }
    db.prepare("INSERT INTO meta (key, value) VALUES ('checks_tuning_seeded', ?)").run(new Date().toISOString());
  })();
}

export function openDatabase(path, { tz, retz = false }) {
  const db = new Database(path);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');

  const version = db.pragma('user_version', { simple: true });
  if (version > SCHEMA_VERSION) {
    db.close();
    throw new Error(`database is schema ${version}; this code knows up to ${SCHEMA_VERSION}`);
  }
  db.exec(SCHEMA);
  migrateLayer1(db);
  migrateReference(db);
  seedChecksTuning(db);
  db.pragma(`user_version = ${SCHEMA_VERSION}`);
  // A new file has no events, so its (empty) Layer 1 is complete for this schema. An upgraded one
  // keeps whatever it had, and `rollupsStale` reports it until it is rebuilt.
  if (version === 0) {
    db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('rollups_schema', ?)").run(String(SCHEMA_VERSION));
  }

  const stored = db.prepare("SELECT value FROM meta WHERE key = 'tz'").get();
  if (!stored) {
    db.prepare("INSERT INTO meta (key, value) VALUES ('tz', ?)").run(tz);
  } else if (stored.value !== tz && retz) {
    // Only rebuild-rollups passes `retz`, and it rebuilds every bucket straight afterwards.
    db.prepare("UPDATE meta SET value = ? WHERE key = 'tz'").run(tz);
  } else if (stored.value !== tz) {
    db.close();
    throw new Error(
      `rollups were built in ${stored.value}, not ${tz}. ` +
        `Run rebuild-rollups with the new zone deliberately, or keep the old one.`,
    );
  }
  return db;
}
