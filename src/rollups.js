// Layer 1: what one event adds to the day buckets.
//
// Pure: event in, list of increments out. The same function serves the insert path and
// `rebuild-rollups`, so incremental and rebuilt rollups cannot disagree. Every increment is +1 to
// a count, so the totals do not depend on arrival order.
//
// A kind this file does not know about is still counted in `event_day`; it simply gets no
// kind-specific bucket. A new producer or a new kind needs no change here (BRIEF.md §5).
//
// `recordsFor` is the per-event half of Layer 1: records keyed by the event's own id, for checks
// that join two events (db.js, `reading_label`, `shown_label`, `wrong_answer`, `account`,
// `tile_screen` and `override`). Pure in the same way.
//
// The `trial` event (japanese-apps docs/MIGRATION-PLAN.md, step S1) has its own tables,
// `trial_day` and `trial_wrong`, and is also counted in the tables today's readers read
// (`answer_day`, `wrong_answer`, `reading_label`, `writing_day`, `writing_stroke_day`), through
// the projections of the plan's §5.2. So a report reads an answer the same whether it arrived as
// an `answer` or as a `trial`, until step S5 moves the readers to the trial tables and deletes the
// legacy ones. The legacy `answer` and `writing` paths are unchanged, except that a store already
// converted (`legacy: false`) rolls an old-shaped line into nothing but `event_day`.

import { LABEL_VERSION, labelFor, normalise } from './kanadiff.js';
import { sheetDay, sheetEvent, sheetProblem, trialContext } from './phase3.js';
import { trialProblem } from './trial.js';

/**
 * A meaning as the checker compares it, and as the terrain's `subject_meaning.normalized` holds
 * it (kanji-terrain FORMAT.md, `meaning_rule`; AnswerChecker.normalizedString): Swift whitespace
 * trimmed, lower-cased, hyphens as spaces, full stops, apostrophes and slashes removed.
 */
export function meaningKey(text) {
  const space = (ch) => ch === '\t' || /\p{Zs}/u.test(ch);
  const chars = [...text];
  let start = 0;
  let end = chars.length;
  while (start < end && space(chars[start])) start += 1;
  while (end > start && space(chars[end - 1])) end -= 1;
  return chars.slice(start, end).join('').toLowerCase()
    .replaceAll('-', ' ').replaceAll('.', '').replaceAll("'", '').replaceAll('/', '');
}

/** The typed text of an answer as the checker compares it, by axis (a trial's link). */
export function answerKey(p, axis = p.axis) {
  const text = typeof p.submitted_text === 'string' ? p.submitted_text
    : typeof p.raw_text === 'string' ? p.raw_text : '';
  return axis === 'reading' ? normalise(text) : meaningKey(text);
}

const dayFormatters = new Map();

/** The local calendar day of a UTC timestamp, as `YYYY-MM-DD`, in time zone `tz`. */
export function localDay(ts, tz) {
  let f = dayFormatters.get(tz);
  if (!f) {
    // en-CA formats a date as YYYY-MM-DD.
    f = new Intl.DateTimeFormat('en-CA', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    dayFormatters.set(tz, f);
  }
  return f.format(new Date(ts));
}

/**
 * The payload of an event. The tsurukame fork flattens its payload beside the envelope; a
 * producer that nests it under `payload` is read the same way.
 */
export function payloadOf(event) {
  return event.payload && typeof event.payload === 'object' ? event.payload : event;
}

function answerOutcome(p) {
  if (p.context === 'skipped') return 'skipped';
  if (p.is_correct === true) return 'correct';
  if (p.is_correct === false) return 'incorrect';
  return null;
}

/**
 * The context an answer is counted under. The producer's own, except on an item whose lesson has
 * not started (`assignment.srs_stage` 0): a first answer there is `lesson_quiz`, and a retry or a
 * primed answer is `lesson_quiz:retry` or `lesson_quiz:primed`. The quiz at the
 * end of a batch of lessons runs on the review screen, and the fork records it as `normal`. It
 * is the start of an item's history, not a failure to recall (PLAN.md, "Lesson items"). Checked on
 * 2026-09-26: stage 0 on an answer and `review_kind: lesson_quiz` on its session agree on every
 * answer the sink held. Answers from before the fork recorded `assignment` (2026-09-21 and 22)
 * were all on items already started, so none was a quiz.
 */
export function answerContext(p) {
  if (!p.assignment || p.assignment.srs_stage !== 0 || typeof p.context !== 'string') return p.context;
  return p.context === 'normal' ? 'lesson_quiz' : `lesson_quiz:${p.context}`;
}

function annotationResolution(p) {
  if (Array.isArray(p.chosen) && p.chosen.length > 0) {
    const via = Array.isArray(p.chosen_via) ? p.chosen_via[0] : undefined;
    return typeof via === 'string' ? via : 'chosen';
  }
  if (Array.isArray(p.route) && typeof p.route[0] === 'string') return p.route[0];
  return 'unknown';
}

/**
 * Sumi's help band for a writing (sumi-kanji/public/js/log.js `helpBand`): unaided, a hint, a
 * ghost to copy, a ghost and a demonstration. The boundaries are Sumi's; a change there is a
 * change here, and the golden vectors say so.
 */
export const writingHelp = (h) => {
  const x = typeof h === 'number' && Number.isFinite(h) ? h : 0;
  return x <= 0 ? 'none' : x < 0.5 ? 'hint' : x < 0.8 ? 'copy' : 'led';
};

/** Whether Sumi counts a stroke as failed (log.js `fold`): either of its two stroke shapes. */
const strokeFailed = (s) => s.pass === false || (typeof s.status === 'string' && s.status !== 'ok')
  || (Array.isArray(s.reasons) && s.reasons.length > 0 && s.pass !== true);

/** A writing's `writing_day` row and its `writing_stroke_day` rows, as Sumi folds them. */
function writingRows(day, producer, char, help, pass, strokes) {
  const out = [['writing_day', { day, producer, char, help: writingHelp(help), pass: pass ? 1 : 0 }]];
  for (const s of Array.isArray(strokes) ? strokes : []) {
    if (!s || !Number.isInteger(s.i)) continue;
    if (strokeFailed(s)) out.push(['writing_stroke_day', { day, producer, char, stroke: s.i, reason: '' }]);
    for (const r of Array.isArray(s.reasons) ? s.reasons : []) {
      if (typeof r === 'string' && r.length > 0) {
        out.push(['writing_stroke_day', { day, producer, char, stroke: s.i, reason: r }]);
      }
    }
  }
  return out;
}

// ── trial ────────────────────────────────────────────────────────────────────

const ANSWER_LINKS = new Set(['meaning', 'reading']);
const ANSWER_MODES = new Set(['typed', 'reported']);

/** A trial's target subject, or 0 when it names none. */
const targetSubject = (t) => (Number.isInteger(t.target?.subject_id) && t.target.subject_id > 0 ? t.target.subject_id : 0);
/** The character a trial's target names (a writing's), or ''. */
const targetChar = (t) => (typeof t.target?.char === 'string' ? t.target.char : '');

/**
 * How a trial came out. `correct` null is a skip when the producer says so, otherwise unscored; a
 * writing abandoned part way (`complete` false) is kept apart from one finished and failed, so
 * strength can leave it out while a count of writings still includes it.
 */
export function trialOutcome(t) {
  if (t.correct === true) return 'correct';
  if (t.correct === false) return t.complete === false ? 'incomplete' : 'incorrect';
  return t.context === 'skipped' ? 'skipped' : 'unscored';
}

/**
 * Whether a trial is an answer as `answer_day` counts one: a typed or self-graded answer from
 * the form, on the meaning or the reading (MIGRATION-PLAN.md §2.1, read backwards).
 */
const answerLike = (t) => t.direction === 'from-form' && ANSWER_MODES.has(t.mode) && ANSWER_LINKS.has(t.link);

function trialRollups(t, day, producer) {
  if (trialProblem(t) !== null) return [];
  const out = [];
  const subject = targetSubject(t);
  const char = targetChar(t);
  const context = typeof t.context === 'string' ? answerContext(t) : '';
  const marked = t.marked === true ? 1 : 0;
  // A trial that names neither a subject nor a character is stored and counted in event_day only;
  // the import counts it as unrolled. An answer names its subject as an integer, 0 for a kana
  // practised on its own, and is counted as answer_day counts it, so §5.2's projection holds.
  if (subject > 0 || char.length > 0 || (answerLike(t) && Number.isInteger(t.target?.subject_id))) {
    out.push(['trial_day', {
      day, producer, subject_id: subject, char, link: t.link ?? '', direction: t.direction ?? '', mode: t.mode,
      context, outcome: trialOutcome(t), marked, help: t.help === null ? '' : writingHelp(t.help),
    }]);
  }
  // The tables today's readers read, until S5 moves them (§5.2's projections). `answer_day` takes
  // the subject as answers name it, and a skip by the producer's context, as for an answer.
  if (answerLike(t) && Number.isInteger(t.target.subject_id) && typeof t.context === 'string') {
    const outcome = t.context === 'skipped' ? 'skipped' : t.correct === true ? 'correct'
      : t.correct === false ? 'incorrect' : null;
    if (outcome) {
      out.push(['answer_day', {
        day, producer, subject_id: t.target.subject_id, axis: t.link, context, outcome, marked,
      }]);
    }
  }
  // A drawn trial is a writing. `pass` is the producer's own verdict where it kept one (every
  // converted writing does), so writing_day counts what it counted before; otherwise the trial's.
  if (t.mode === 'drawn' && char.length > 0) {
    out.push(...writingRows(day, producer, char, t.help, typeof t.pass === 'boolean' ? t.pass : t.correct === true, t.strokes));
  }
  return out;
}

function trialRecords(t, day, producer, id) {
  if (trialProblem(t) !== null) return [];
  const out = [];
  const context = trialContext(t, day, producer);
  if (context) out.push(['trial_context', context]);
  const subject = targetSubject(t);
  // A wrong answer is the checker's verdict, as for an answer: a shake is not one, and a
  // self-graded miss has no checker_result.
  if (t.checker_result === 'incorrect' && subject > 0 && typeof t.link === 'string' && typeof t.context === 'string') {
    const common = {
      attempt_id: id, day, producer,
      session_id: typeof t.session_id === 'string' ? t.session_id : null,
      encounter_id: typeof t.encounter_id === 'string' ? t.encounter_id : null,
      subject_id: subject, context: answerContext(t), marked: t.marked === true ? 1 : 0, text: answerKey(t, t.link),
    };
    out.push(['trial_wrong', { ...common, link: t.link, direction: t.direction ?? '', mode: t.mode }]);
    if (answerLike(t)) out.push(['wrong_answer', { ...common, axis: t.link }]);
  }
  // Every wrong reading is labelled, as an answer's is: with or without a subject (a kana practice
  // answer has subject 0) and whatever its context.
  if (t.checker_result === 'incorrect' && t.link === 'reading') {
    // labelFor reads the axis the fork wrote; a trial's link says the same.
    const label = labelFor({ ...t, axis: 'reading' });
    if (label) {
      out.push(['reading_label', { attempt_id: id, day, producer, label_version: LABEL_VERSION, label: canonicalJson(label) }]);
    }
  }
  return out;
}

/**
 * The increments one event contributes: `[table, keyColumns]` pairs. With `legacy: false` (a
 * store converted to trials, db.js `trialSwap`) an `answer` or `writing` adds to `event_day` only.
 */
export function rollupsFor(event, tz, { legacy = true } = {}) {
  const day = localDay(event.ts, tz);
  const { producer, kind } = event;
  const out = [['event_day', { day, producer, kind }]];
  const p = payloadOf(event);

  if (kind === 'trial') {
    out.push(...trialRollups(event, day, producer));
  } else if (kind === 'sheet') {
    // Sumi's sheet summary (Phase 3). One that cannot be read is stored, counted in event_day, and
    // reported as unrolled by the import.
    if (sheetProblem(event) === null) out.push(['sheet_day', sheetDay(event, day, producer)]);
  } else if (kind === 'answer' && legacy) {
    const outcome = answerOutcome(p);
    if (
      Number.isInteger(p.subject_id) &&
      typeof p.axis === 'string' &&
      typeof p.context === 'string' &&
      outcome
    ) {
      out.push([
        'answer_day',
        {
          day,
          producer,
          subject_id: p.subject_id,
          axis: p.axis,
          context: answerContext(p),
          outcome,
          marked: p.marked === true ? 1 : 0,
        },
      ]);
    }
  } else if (kind === 'writing' && legacy) {
    // A writing that names no kanji is stored and counted in event_day, and nowhere else; the
    // import counts it as unrolled, as it does an answer it cannot read.
    if (typeof p.char === 'string' && p.char.length > 0) {
      out.push(...writingRows(day, producer, p.char, p.help, p.pass, p.strokes));
    }
  } else if (kind === 'annotation') {
    out.push([
      'annotation_day',
      {
        day,
        producer,
        resolution: annotationResolution(p),
        collapsed: p.collapsed === true ? 1 : 0,
      },
    ]);
  }
  return out;
}

/** JSON with every object's keys sorted, so two equal values are equal strings. */
export function canonicalJson(value) {
  const sorted = (v) => {
    if (Array.isArray(v)) return v.map(sorted);
    if (v && typeof v === 'object') {
      return Object.fromEntries(
        Object.keys(v)
          .sort()
          .map((k) => [k, sorted(v[k])]),
      );
    }
    return v;
  };
  return JSON.stringify(sorted(value));
}

/** The learner's verdict per change of a label, as JSON [{index, verdict}], or null when none. */
function changeVerdicts(v) {
  if (!Array.isArray(v)) return null;
  const kept = v
    .filter((c) => c && Number.isInteger(c.index) && c.index >= 0 && (c.verdict === 'agree' || c.verdict === 'disagree'))
    .map((c) => ({ index: c.index, verdict: c.verdict }));
  return kept.length ? JSON.stringify(kept) : null;
}

/** Why a card showed no label (schema 10), as the phone records it; anything else is null. */
const LABEL_ABSENT = new Set(['label_withheld', 'label_unavailable', 'no_candidate']);

/**
 * The per-event records one event contributes: `[table, row]` pairs.
 * - A wrong reading answer: the kana diff's label for it, computed here, as the fork's
 *   post-review summary computes it on the phone.
 * - A reflection made with a label on screen: the label it says was shown, and the verdict.
 * - Every account (annotation, reflection, amendment): `account`, with whether the answer was on
 *   screen when it was given and the verdict per change of the label (schema 9), and why it had
 *   no label when it had none for a reason (schema 10).
 * - An annotation that recorded its tiles: the screen (`tile_screen`).
 * - An override: the answer it forgave (`override`).
 * - A trial: `trial_wrong`, and the `wrong_answer` and `reading_label` an answer would have made;
 *   `trial_context`, where Sumi sent Phase 3's context.
 * - A sheet: `sheet_event`.
 */
export function recordsFor(event, tz, { legacy = true } = {}) {
  const p = payloadOf(event);
  const day = localDay(event.ts, tz);
  const { producer, kind } = event;
  if (kind === 'trial') return trialRecords(event, day, producer, event.id);
  if (kind === 'sheet') return sheetProblem(event) === null ? [['sheet_event', sheetEvent(event, day, producer)]] : [];
  // A store converted to trials records nothing for an old-shaped answer (rollupsFor).
  if (kind === 'answer' && !legacy) return [];
  const out = [];
  if (
    kind === 'answer' &&
    p.checker_result === 'incorrect' &&
    Number.isInteger(p.subject_id) &&
    p.subject_id > 0 &&
    typeof p.axis === 'string' &&
    typeof p.context === 'string'
  ) {
    out.push([
      'wrong_answer',
      {
        attempt_id: event.id, day, producer,
        session_id: typeof p.session_id === 'string' ? p.session_id : null,
        encounter_id: typeof p.encounter_id === 'string' ? p.encounter_id : null,
        subject_id: p.subject_id, axis: p.axis, context: answerContext(p),
        marked: p.marked === true ? 1 : 0, text: answerKey(p),
      },
    ]);
  }
  if (['annotation', 'reflection', 'annotation-amend'].includes(kind) && typeof p.attempt_id === 'string') {
    const reflection = kind === 'reflection';
    const str = (v) => (typeof v === 'string' ? v : null);
    out.push([
      'account',
      {
        event_id: event.id, kind, attempt_id: p.attempt_id, ts: event.ts, day, producer,
        chosen: JSON.stringify(Array.isArray(p.chosen) ? p.chosen.filter(Number.isInteger) : []),
        route: Array.isArray(p.route) && typeof p.route[0] === 'string' ? p.route[0] : null,
        // Before 2026-09-25 a reflection named no source: its label was the device's kana diff.
        label_source: reflection && p.labels_shown === true
          ? str(p.label_source) ?? (p.system_label ? 'device' : null) : null,
        label_version: reflection ? str(p.label_source_version) ?? str(p.label_version) : null,
        label_text: reflection ? str(p.label_text) : null,
        verdict: reflection && (p.label_verdict === 'agree' || p.label_verdict === 'disagree') ? p.label_verdict : null,
        // A reflection or amendment is made after the review, with the answer on screen; an
        // annotation only when it says so (schema 9).
        answer_seen: kind !== 'annotation' || p.answer_seen === true ? 1 : 0,
        change_verdicts: changeVerdicts(p.change_verdicts),
        label_absent: LABEL_ABSENT.has(p.label_absent) ? p.label_absent : null,
      },
    ]);
  }
  if (kind === 'annotation' && typeof p.attempt_id === 'string' && Array.isArray(p.offered)) {
    const first = (v) => (Array.isArray(v) ? v[0] : undefined);
    out.push([
      'tile_screen',
      {
        event_id: event.id, attempt_id: p.attempt_id, ts: event.ts, day, producer,
        candidate_source: typeof p.candidate_source === 'string' ? p.candidate_source : null,
        tile_order: typeof p.tile_order === 'string' ? p.tile_order : null,
        offered: JSON.stringify(p.offered
          .filter((t) => t && Number.isInteger(t.subject_id))
          .map((t) => ({ subject_id: t.subject_id, sources: Array.isArray(t.sources) ? t.sources.filter((x) => typeof x === 'string') : [] }))),
        chosen: JSON.stringify(Array.isArray(p.chosen) ? p.chosen.filter(Number.isInteger) : []),
        chosen_via: typeof first(p.chosen_via) === 'string' ? first(p.chosen_via) : null,
        chosen_sources: Array.isArray(first(p.chosen_sources))
          ? JSON.stringify(first(p.chosen_sources).filter((x) => typeof x === 'string')) : null,
        chosen_position: Number.isInteger(first(p.chosen_positions)) ? first(p.chosen_positions) : null,
      },
    ]);
  }
  if (kind === 'override') {
    out.push([
      'override',
      {
        event_id: event.id, ts: event.ts, day, producer,
        attempt_id: typeof p.attempt_id === 'string' ? p.attempt_id : null,
        subject_id: Number.isInteger(p.subject_id) ? p.subject_id : null,
        axis: typeof p.axis === 'string' ? p.axis : null,
        how: typeof p.how === 'string' ? p.how : null,
      },
    ]);
  }
  if (kind === 'answer' && p.axis === 'reading' && p.checker_result === 'incorrect') {
    const label = labelFor(p);
    if (!label) return out;
    return [
      ...out,
      [
        'reading_label',
        { attempt_id: event.id, day, producer, label_version: LABEL_VERSION, label: canonicalJson(label) },
      ],
    ];
  }
  if (
    kind === 'reflection' &&
    p.labels_shown === true &&
    typeof p.attempt_id === 'string' &&
    p.system_label &&
    typeof p.system_label === 'object'
  ) {
    return [
      ...out,
      [
        'shown_label',
        {
          reflection_id: event.id,
          attempt_id: p.attempt_id,
          day,
          producer,
          label_version: typeof p.label_version === 'string' ? p.label_version : 'unknown',
          label: canonicalJson(p.system_label),
          verdict: p.label_verdict === 'agree' || p.label_verdict === 'disagree' ? p.label_verdict : null,
        },
      ],
    ];
  }
  return out;
}

/** Prepared inserts, one per record table. An event is inserted once, so its records are too. */
export function recordWriter(db) {
  const statements = new Map();
  return (table, row) => {
    const cols = Object.keys(row);
    const sig = `${table}:${cols.join(',')}`;
    let stmt = statements.get(sig);
    if (!stmt) {
      stmt = db.prepare(
        `INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map((c) => '@' + c).join(', ')}) ` +
          'ON CONFLICT DO NOTHING',
      );
      statements.set(sig, stmt);
    }
    stmt.run(row);
  };
}

/** Prepared upserts, one per rollup table, that add 1 to a bucket. */
export function rollupWriter(db) {
  const statements = new Map();
  return (table, key) => {
    const cols = Object.keys(key);
    const sig = `${table}:${cols.join(',')}`;
    let stmt = statements.get(sig);
    if (!stmt) {
      stmt = db.prepare(
        `INSERT INTO ${table} (${cols.join(', ')}, n) VALUES (${cols.map((c) => '@' + c).join(', ')}, 1) ` +
          `ON CONFLICT (${cols.join(', ')}) DO UPDATE SET n = n + 1`,
      );
      statements.set(sig, stmt);
    }
    stmt.run(key);
  };
}
