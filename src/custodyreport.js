// The custody test's reports (build step S3 of japanese-apps docs/CUSTODY-STACKS-QUESTIONS.md;
// spec docs/specifications/CUSTODY-SERVICE.md, "Reports"). Three of them, for the operator only:
// nothing here is served, to the phone or anyone else.
//
//   - `custodyReport`: is the test running as registered? Sessions done and missed, lapses, reviews
//     that got past a hold, days with Recovery off, changed grading settings, pace. Any day.
//   - `stacksReport`: which stack showed each review, and what became of D26's reinforcement. Any day.
//   - `custodyExposure`: the per-arm counts CUSTODY-RELEASE-TEST §8 (2026-12-21) asks the readout for.
//     Refused until the analysis date (§7: 10 weeks after entry closes).
//
// While the test runs no outcome is tabulated by arm and no control item is named (D35 A8). Custody
// sessions exist in one arm only, so they are that arm's cost and the phone shows them already. What
// these reports must also not do is let an arm's outcome be worked out: so no pass rate is given for
// a stack (with custody's reviews held, Fallen's is mostly the control arm's), and practice on entered
// items is given for both arms together.
//
// They read custody's own tables, and the phone's practice trials and capture-state rows from the
// log, from the test's start on.

import { bucketZone } from './db.js';
import { localDay } from './rollups.js';
import { CUSTODY } from './leechrules.js';
import { custodyState } from './custody.js';

const DAY_MS = 864e5;
/** The analysis date is this long after entry closes (CUSTODY-RELEASE-TEST §7). */
export const ANALYSIS_WEEKS = 10;
/** A wrong option's own review must be further off than this (§8, 2026-12-21, item 2). */
export const DUE_SOON_MS = 2 * DAY_MS;
/** The phone's grading settings, fixed for the test (§5, D35 A6). */
export const GRADING_SETTINGS = ['allow_skipping_reviews', 'enable_cheats', 'minimize_review_penalty', 'anki_mode', 'exact_match'];
/** WaniKani's statistics can trail the phone's submission by this much and still be the same review. */
const SAME_REVIEW_MS = 10 * 60e3;

const meta = (db, key) => db.prepare('SELECT value FROM meta WHERE key = ?').pluck().get(key) ?? null;
const nameOf = (db, id) => db.prepare('SELECT characters FROM subject_ref WHERE id = ?').pluck().get(id) ?? `#${id}`;
const tally = (rows, key) => {
  const out = {};
  for (const r of rows) out[key(r)] = (out[key(r)] ?? 0) + 1;
  return out;
};
const median = (xs) => {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/** The Monday of a local day's week. */
export function weekOf(day) {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}

/** The days with an ordinary review in the fork, in order: what custody's lapse counts (D35 A5). */
const reviewDays = (db) => db.prepare(
  'SELECT DISTINCT day FROM review_half WHERE is_lesson = 0 AND encounter_event IS NOT NULL ORDER BY day').pluck().all();

/** The phone's parsed rows of one kind from `since` on. A line that is no JSON is left out. */
function phoneRows(db, kind, since, where = '') {
  return db.prepare(
    `SELECT id, ts, line FROM events
      WHERE producer = 'tsurukame' AND kind = ? AND ts >= ? AND json_valid(line) ${where} ORDER BY ts, id`,
  ).all(kind, since).map((r) => ({ ...JSON.parse(r.line), id: r.id, ts: r.ts }));
}

/** Every practice answer from `since` on: custody's, reinforcement's, and the app's own practice. */
const practiceTrials = (db, since) => phoneRows(db, 'trial', since,
  "AND (json_extract(line, '$.practice_session') = 1 OR json_extract(line, '$.context') = 'practice')");

/**
 * One custody item's sessions: when each opened, when it was done, and the days it was missed. A
 * missed day is a finished local day, after the one the session opened on, that had a review session
 * and on which this item's open session was not done. The opening day is never counted, since the
 * session may have opened after that day's reviews.
 */
function sessionHistory(entry, state, days, tz, today) {
  const { sessions, end } = state;
  const endDay = end ? localDay(end.at, tz) : null;
  const history = [];
  let opened = entry.entered_at;
  for (let i = 0; i < CUSTODY.sessions; i++) {
    const done = sessions[i] ?? null;
    if (!done && end && end.at <= opened) break;
    const openedDay = localDay(opened, tz);
    const until = done?.day ?? endDay ?? today;
    history.push({
      session: i + 1,
      opened_at: opened,
      done_at: done?.ts ?? null,
      missed_days: days.filter((d) => d > openedDay && d < until),
    });
    if (!done) break;
    opened = new Date(Date.parse(done.ts) + CUSTODY.min_gap_days * DAY_MS).toISOString();
  }
  return history;
}

/** The test's days: from binding until entry has closed and nothing is held any more (§8, 2026-12-21). */
function testPeriod(db, now) {
  const bound = meta(db, 'custody_bound_at');
  if (!bound) return null;
  const closed = meta(db, 'custody_closed_at');
  const held = db.prepare(
    `SELECT COUNT(*) FROM custody_entry e WHERE e.arm = 'custody'
        AND NOT EXISTS (SELECT 1 FROM custody_end x WHERE x.subject_id = e.subject_id)`).pluck().get();
  if (!closed || held > 0) return { from: bound, to: now.toISOString(), over: false };
  const lastEnd = db.prepare('SELECT MAX(at) FROM custody_end').pluck().get();
  return { from: bound, to: lastEnd && lastEnd > closed ? lastEnd : closed, over: true };
}

/**
 * How Recovery was set on each day of the test, from the settings the phone logs at the start of
 * each session (`stack_recovery`, `stack_recovery_woven`). `unknown` are days with reviews but no
 * such row: capture was off, or a build from before the setting.
 */
function recoverySetting(db, period, tz) {
  const off = new Set();
  const notInReviews = new Set();
  const seen = new Set();
  const grading = [];
  let last = null;
  for (const row of phoneRows(db, 'capture-state', period.from)) {
    if (row.ts > period.to || row.settings === null || typeof row.settings !== 'object') continue;
    const day = localDay(row.ts, tz);
    const s = row.settings;
    if (typeof s.stack_recovery === 'boolean') {
      seen.add(day);
      if (!s.stack_recovery) off.add(day);
      else if (s.stack_recovery_woven === false) notInReviews.add(day);
    }
    const now = Object.fromEntries(GRADING_SETTINGS.filter((k) => k in s).map((k) => [k, s[k]]));
    if (last) {
      for (const [k, v] of Object.entries(now)) {
        if (k in last && last[k] !== v) grading.push({ day, setting: k, from: last[k], to: v });
      }
    }
    last = { ...last, ...now };
  }
  const fromDay = localDay(period.from, tz);
  const toDay = localDay(period.to, tz);
  // The day of binding is left out of `unknown`: its session may have started before the test bound.
  const unknown = reviewDays(db).filter((d) => d > fromDay && d <= toDay && !seen.has(d));
  return {
    off_days: [...off].sort(),
    not_in_reviews_days: [...notInReviews].sort(),
    unknown_days: unknown,
    grading_now: last,
    grading_changes: grading,
  };
}

/** Practice sessions of a custody plan that were opened and answered in, but never finished. */
function abandonedSessions(trials, outcomes, planIds) {
  const finished = new Set(outcomes.map((o) => o.session_id).filter(Boolean));
  const started = new Set();
  for (const t of trials) if (planIds.has(t.plan_id) && t.session_id) started.add(t.session_id);
  return [...started].filter((id) => !finished.has(id)).length;
}

/** Every time an item was shown as a wrong option: [{ subject_id, asked, ts, rule }]. */
function optionShowings(trials) {
  const out = [];
  for (const t of trials) {
    if (!Array.isArray(t.options)) continue;
    const asked = t.subject_id ?? t.target?.subject_id ?? null;
    for (const o of t.options) {
      // `answer` is the right option; a near miss is a made-up reading and no subject.
      if (!Number.isInteger(o?.subject_id) || o.rule === 'answer' || o.subject_id === asked) continue;
      out.push({ subject_id: o.subject_id, asked, ts: t.ts, rule: o.rule ?? 'unknown' });
    }
  }
  return out;
}

/** What gave a practice answer: custody's session, a reinforcement, a development try, or the app's own practice. */
function practiceSource(trial, custodyPlanIds) {
  if (trial.plan_id) return custodyPlanIds.has(trial.plan_id) ? 'custody session' : 'reinforcement';
  return trial.question_type ? 'development' : 'app practice';
}

/** Is the test running as registered? Nothing by arm, and no control item named (D35 A8). */
export function custodyReport(db, { now = new Date() } = {}) {
  const tz = bucketZone(db);
  const today = localDay(now.toISOString(), tz);
  const period = testPeriod(db, now);
  const base = { as_of: now.toISOString(), on_from: meta(db, 'custody_on_from'), bound_at: meta(db, 'custody_bound_at'), closed_at: meta(db, 'custody_closed_at') };
  if (!period) return { ...base, bound: false };

  const days = reviewDays(db);
  const entries = db.prepare('SELECT * FROM custody_entry ORDER BY entry_no').all();
  const held = entries.filter((e) => e.arm === 'custody');
  const planIds = new Set(held.map((e) => e.plan_id));
  const first = entries.reduce((m, e) => (e.entered_at < m ? e.entered_at : m), period.from);
  const trials = practiceTrials(db, first);
  const outcomes = phoneRows(db, 'plan-outcome', first);

  const items = held.map((e) => {
    const state = custodyState(db, e, now, tz);
    const history = sessionHistory(e, state, days, tz, today);
    const open = state.status === 'open' ? history.at(-1) : null;
    return {
      subject_id: e.subject_id, characters: nameOf(db, e.subject_id), status: state.status, entered_at: e.entered_at,
      ended_at: state.end?.at ?? null, sessions_done: state.sessions.length, idle: state.lapse.idle_session_days, history, open,
    };
  });
  const sessions = items.flatMap((i) => i.history);
  const done = sessions.filter((s) => s.done_at);
  const missedDays = sessions.flatMap((s) => s.missed_days);

  const recorded = db.prepare("SELECT * FROM plan_outcome_record WHERE track = 'custody' AND outcome = 'done'").all()
    .filter((r) => planIds.has(r.plan_id));
  const attempts = recorded.flatMap((r) => Object.values(JSON.parse(r.attempts ?? '{}') ?? {})).filter(Number.isFinite);

  // Ordinary reviews of a held item. Before the sink had the fall, no hold could have reached the
  // phone (§4: it stands); after it, the phone had not fetched the hold, or did not keep it.
  const recordedAt = new Map(held.map((e) => [e.subject_id, e.recorded_at]));
  const during = db.prepare('SELECT subject_id, ts FROM custody_review ORDER BY ts').all();
  const beforeHold = during.filter((r) => r.ts <= recordedAt.get(r.subject_id));
  // And reviews done outside the fork while the item is held now: WaniKani's own count has moved
  // since the last review the phone submitted. Only seen while the hold lasts, so run this weekly.
  const lastSubmitted = db.prepare(
    `SELECT MAX(e.ts) FROM review_half r JOIN events e ON e.id = r.result_event
      WHERE r.subject_id = ? AND r.result_status = 'submitted'`).pluck();
  const elsewhere = items.filter((i) => i.status === 'open' || i.status === 'releasing').filter((i) => {
    const moved = db.prepare('SELECT updated_at FROM lifetime_ref WHERE subject_id = ?').pluck().get(i.subject_id);
    const known = Math.max(Date.parse(i.entered_at), Date.parse(lastSubmitted.get(i.subject_id) ?? i.entered_at));
    return moved != null && Date.parse(moved) > known + SAME_REVIEW_MS;
  });

  // Entered items of both arms together, never split: see the note at the top.
  const enteredAt = new Map(entries.map((e) => [e.subject_id, e.entered_at]));
  const showings = optionShowings(trials);
  const due = db.prepare(
    `SELECT available_at FROM review_half WHERE subject_id = ? AND result_status = 'submitted' AND ts <= ? ORDER BY ts DESC LIMIT 1`).pluck();
  const shownDueSoon = showings.filter((s) => s.ts >= period.from).filter((s) => {
    const next = due.get(s.subject_id, s.ts);
    return next != null && Date.parse(next) <= Date.parse(s.ts) + DUE_SOON_MS;
  });
  const onEntered = trials.filter((t) => enteredAt.has(t.subject_id) && t.ts > enteredAt.get(t.subject_id));

  const weeks = new Map();
  const add = (day, key, n = 1) => {
    const w = weekOf(day);
    if (!weeks.has(w)) weeks.set(w, { week: w, entries: 0, sessions_done: 0, missed_days: 0, released: 0, lapsed: 0, lessons: 0, reviews: 0 });
    weeks.get(w)[key] += n;
  };
  const fromWeek = weekOf(localDay(period.from, tz));
  // A lesson's result says `lesson_started`, never `submitted`, so it is not folded as a review is.
  for (const r of db.prepare(
    `SELECT day, is_lesson, COUNT(*) AS n FROM review_half
      WHERE day >= ? AND ((is_lesson = 0 AND folded = 1) OR (is_lesson = 1 AND result_status = 'lesson_started'))
      GROUP BY day, is_lesson`).all(fromWeek)) add(r.day, r.is_lesson ? 'lessons' : 'reviews', r.n);
  for (const e of entries) add(localDay(e.entered_at, tz), 'entries');
  for (const s of done) add(localDay(s.done_at, tz), 'sessions_done');
  for (const d of missedDays) add(d, 'missed_days');
  for (const i of items) if (i.ended_at) add(localDay(i.ended_at, tz), i.status);

  const one = (sql) => db.prepare(sql).pluck().get();
  return {
    ...base,
    bound: true,
    period,
    entries: entries.length,
    clusters: new Set(entries.map((e) => e.cluster)).size,
    sessions: {
      done: done.length,
      early: recorded.filter((r) => r.early).length,
      abandoned: abandonedSessions(trials, outcomes, planIds),
      days_to_do: median(done.map((s) => (Date.parse(s.done_at) - Date.parse(s.opened_at)) / DAY_MS)),
      with_a_missed_day: sessions.filter((s) => s.missed_days.length > 0).length,
      missed_days: missedDays.length,
      escalated: recorded.filter((r) => r.escalated).length,
      attempts_median: median(attempts),
      attempts_most: attempts.length ? Math.max(...attempts) : null,
    },
    status: tally(items, (i) => i.status),
    days_in_custody: median(items.filter((i) => i.ended_at).map((i) => (Date.parse(i.ended_at) - Date.parse(i.entered_at)) / DAY_MS)),
    waiting: items.filter((i) => i.open && i.open.opened_at <= now.toISOString()).map((i) => ({
      characters: i.characters, session: i.open.session, opened_at: i.open.opened_at,
      missed_days: i.open.missed_days.length, idle: i.idle,
    })).sort((a, b) => b.idle - a.idle || b.missed_days - a.missed_days || (a.opened_at < b.opened_at ? -1 : 1)),
    holds: {
      reviewed_before_hold: beforeHold.length,
      reviewed_despite_hold: during.length - beforeHold.length,
      reviewed_elsewhere_now: elsewhere.map((i) => i.characters),
    },
    recovery: recoverySetting(db, period, tz),
    options: { shown: showings.filter((s) => s.ts >= period.from).length, shown_due_within_2_days: shownDueSoon.length },
    practice_on_entered: {
      ...tally(onEntered, (t) => practiceSource(t, planIds)),
    },
    weeks: [...weeks.values()].sort((a, b) => (a.week < b.week ? -1 : 1)),
    sync_falls: tally(db.prepare("SELECT COALESCE(settled, 'waiting') AS how FROM stage_drop WHERE seen_at >= ?").all(period.from), (r) => r.how),
    faults: one('SELECT COUNT(*) FROM custody_fault'),
  };
}

/**
 * Which stack showed each review from `since` on, and what became of D26's reinforcement. No pass
 * rate by stack: see the note at the top.
 */
export function stacksReport(db, { since = '0000-00-00' } = {}) {
  const reviews = db.prepare(
    `SELECT COALESCE(review_stack, 'not said') AS stack, COUNT(*) AS n, COUNT(DISTINCT day) AS days FROM review_half
      WHERE folded = 1 AND is_lesson = 0 AND day >= ? GROUP BY 1 ORDER BY n DESC`).all(since);
  const tz = bucketZone(db);
  const inRange = (ts) => ts != null && localDay(ts, tz) >= since;
  const plans = db.prepare("SELECT * FROM plan_record WHERE track = 'reinforcement'").all().filter((p) => inRange(p.made_at));
  const outcome = db.prepare('SELECT outcome, ts FROM plan_outcome_record WHERE plan_id = ? ORDER BY ts LIMIT 1');
  const miss = db.prepare('SELECT ts FROM miss_track WHERE encounter_id = ?').pluck();
  const gaps = [];
  const outcomes = {};
  let outside = 0;
  for (const p of plans) {
    const o = outcome.get(p.plan_id);
    outcomes[o?.outcome ?? 'owed'] = (outcomes[o?.outcome ?? 'owed'] ?? 0) + 1;
    if (o?.outcome !== 'done') continue;
    const missed = miss.get(p.cause_encounter_id);
    if (missed) gaps.push((Date.parse(o.ts) - Date.parse(missed)) / 3600e3);
    if ((p.opens_at && o.ts < p.opens_at) || (p.closes_at && o.ts > p.closes_at)) outside += 1;
  }
  const misses = db.prepare('SELECT ts, track, holdout_arm FROM miss_track').all().filter((m) => inRange(m.ts));
  return {
    since,
    reviews,
    misses: tally(misses, (m) => m.track),
    first_failures: tally(misses.filter((m) => m.track === 'first_failure'), (m) => m.holdout_arm ?? 'none'),
    reinforcement: { plans: plans.length, outcomes, gap_hours_median: median(gaps), outside_window: outside },
    disagreements: tally(db.prepare('SELECT what, at FROM rules_disagreement').all().filter((d) => inRange(d.at)), (d) => d.what),
  };
}

/** The first day the per-arm counts may be read (§7), or null while entry is open. */
export function analysisFrom(db) {
  const closed = meta(db, 'custody_closed_at');
  return closed ? new Date(Date.parse(closed) + ANALYSIS_WEEKS * 7 * DAY_MS).toISOString() : null;
}

/**
 * An entered item's outcome reviews (§5): the first Guru 1 review after entry, and when the primary
 * outcome was determined, by that review failing, by the first Guru 2 review, by a fall from Guru no
 * captured review explains, or by a custody lapse. Instants only: whether it passed is not returned.
 */
export function outcomeReviews(db, entry) {
  const reviews = db.prepare(
    `SELECT ts, stage_before, stage_after FROM review_half
      WHERE subject_id = ? AND folded = 1 AND is_lesson = 0 AND ts > ? AND stage_before IN (5, 6) AND stage_after IS NOT NULL
      ORDER BY ts`).all(entry.subject_id, entry.entered_at);
  const g1 = reviews.find((r) => r.stage_before === 5) ?? null;
  const g2 = reviews.find((r) => r.stage_before === 6) ?? null;
  const ends = [];
  if (g1 && g1.stage_after <= 5) ends.push(g1.ts);
  if (g2) ends.push(g2.ts);
  const lapse = db.prepare("SELECT at FROM custody_end WHERE subject_id = ? AND outcome = 'lapsed'").pluck().get(entry.subject_id);
  if (lapse) ends.push(lapse);
  const drop = db.prepare(
    `SELECT MIN(seen_at) FROM stage_drop WHERE subject_id = ? AND from_stage >= 5 AND seen_at > ?
        AND settled IS NOT 'explained' AND 'sync-drop:' || id IS NOT ?`,
  ).pluck().get(entry.subject_id, entry.entered_at, entry.cause_encounter_id);
  if (drop) ends.push(drop);
  return { guru1_at: g1?.ts ?? null, determined_at: ends.length ? ends.sort()[0] : null };
}

/**
 * The readout's per-arm counts (§8, 2026-12-21, items 2 and 4): how often each arm's items were shown
 * as a wrong option before their outcome reviews, and the practice they had. Throws before the
 * analysis date, whoever asks (D35 A8).
 */
export function custodyExposure(db, { now = new Date() } = {}) {
  const from = analysisFrom(db);
  if (!from) throw new Error('no counts by arm while the custody test is taking entries (D35 A8); they open 10 weeks after entry closes');
  if (now.toISOString() < from) throw new Error(`no counts by arm before the analysis date, ${localDay(from, bucketZone(db))} (D35 A8)`);
  const entries = db.prepare('SELECT * FROM custody_entry ORDER BY entry_no').all();
  const planIds = new Set(entries.map((e) => e.plan_id).filter(Boolean));
  const first = entries.reduce((m, e) => (e.entered_at < m ? e.entered_at : m), now.toISOString());
  const trials = practiceTrials(db, first);
  const kinds = new Map(phoneRows(db, 'capture-state', first)
    .filter((r) => r.session_id && r.review_kind).map((r) => [r.session_id, r.review_kind]));
  const by = (rows) => {
    const m = new Map();
    for (const r of rows) m.set(r.subject_id, [...(m.get(r.subject_id) ?? []), r]);
    return m;
  };
  const showings = by(optionShowings(trials));
  const practice = by(trials);

  const items = entries.map((e) => {
    const { guru1_at: guru1, determined_at: determined } = outcomeReviews(db, e);
    const until = determined ?? now.toISOString();
    const inside = (r) => r.ts > e.entered_at && r.ts < until;
    const shown = (showings.get(e.subject_id) ?? []).filter(inside);
    const worked = (practice.get(e.subject_id) ?? []).filter(inside);
    const source = (t) => {
      const s = practiceSource(t, planIds);
      return s === 'app practice' ? `app practice: ${kinds.get(t.session_id) ?? 'unknown list'}` : s;
    };
    return {
      arm: e.arm,
      // Before the first Guru 1 review, then between it and the review that settled the outcome.
      shown_before_guru1: shown.filter((s) => !guru1 || s.ts < guru1).length,
      shown_after_guru1: shown.filter((s) => guru1 && s.ts >= guru1).length,
      shown_rules: shown.map((s) => s.rule),
      practice: worked.map(source),
    };
  });
  const arms = {};
  for (const arm of ['control', 'custody']) {
    const own = items.filter((i) => i.arm === arm);
    const total = own.map((i) => i.shown_before_guru1 + i.shown_after_guru1);
    const sum = (xs) => xs.reduce((a, b) => a + b, 0);
    arms[arm] = {
      items: own.length,
      shown_as_option: {
        items: total.filter((n) => n > 0).length,
        times: sum(total),
        per_item: own.length ? sum(total) / own.length : null,
        most: total.length ? Math.max(...total) : null,
        before_guru1: sum(own.map((i) => i.shown_before_guru1)),
        guru1_to_guru2: sum(own.map((i) => i.shown_after_guru1)),
        by_rule: tally(own.flatMap((i) => i.shown_rules), (r) => r),
      },
      practice: {
        items: own.filter((i) => i.practice.length > 0).length,
        answers: tally(own.flatMap((i) => i.practice), (s) => s),
      },
    };
  }
  const period = testPeriod(db, now);
  return { as_of: now.toISOString(), analysis_from: from, arms, recovery: recoverySetting(db, period, bucketZone(db)) };
}

// ── printing ─────────────────────────────────────────────────────────────────

const counts = (o) => Object.entries(o).map(([k, n]) => `${k} ${n}`).join(', ') || 'none';
const num = (x, unit = '') => (x === null ? '-' : `${Math.round(x * 10) / 10}${unit}`);
const list = (xs) => (xs.length ? xs.join(', ') : 'none');
const some = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

function printRecovery(r) {
  console.log(`days with Recovery off: ${list(r.off_days)}`);
  console.log(`  on, but not In Reviews: ${list(r.not_in_reviews_days)}`);
  if (r.unknown_days.length) console.log(`  reviews, but no setting logged: ${r.unknown_days.length > 7
    ? `${r.unknown_days.length} days, ${r.unknown_days[0]} to ${r.unknown_days.at(-1)}` : list(r.unknown_days)}`);
  console.log(`grading settings: ${r.grading_now ? Object.entries(r.grading_now).map(([k, v]) => `${k} ${v}`).join(', ') : 'none logged yet'}`);
  for (const c of r.grading_changes) console.log(`  ${c.day}  ${c.setting} changed from ${c.from} to ${c.to}`);
}

export function printCustody(r, tz) {
  if (!r.bound) {
    console.log(r.on_from ? `custody is on from ${r.on_from}; nothing has entered yet` : 'custody is off; nothing has entered');
    return;
  }
  console.log(`custody test: ${r.entries} entries in ${r.clusters} clusters since ${localDay(r.bound_at, tz)}` +
    `${r.closed_at ? `; entry closed ${localDay(r.closed_at, tz)}` : ''}. Nothing here is by arm (D35 A8)`);
  const s = r.sessions;
  console.log(`sessions: ${s.done} done, usually ${num(s.days_to_do, ' days')} after opening; ${s.early} too early to count, ${s.abandoned} opened and not finished`);
  console.log(`  missed: ${some(s.with_a_missed_day, 'session')} left undone on a day with reviews, ${some(s.missed_days, 'such day')} in all`);
  console.log(`  typed tries per side: median ${num(s.attempts_median)}, most ${num(s.attempts_most)}; ${some(s.escalated, 'session')} escalated`);
  console.log(`items in Recovery: ${counts(r.status)}; ended after ${num(r.days_in_custody, ' days')} (median)`);
  for (const w of r.waiting) {
    console.log(`  ${w.characters}  session ${w.session} of ${CUSTODY.sessions} open since ${localDay(w.opened_at, tz)}, ` +
      `missed on ${some(w.missed_days, 'day')}; ${w.idle} of ${CUSTODY.lapse_session_days} idle days before it lapses`);
  }
  console.log(`reviews of a held item: ${r.holds.reviewed_before_hold} before the hold was made, ${r.holds.reviewed_despite_hold} after it; ` +
    `outside the app now: ${list(r.holds.reviewed_elsewhere_now)}`);
  printRecovery(r.recovery);
  console.log(`wrong options shown: ${r.options.shown}, ${r.options.shown_due_within_2_days} with their own review due within 2 days (should be 0)`);
  console.log(`practice answers on entered items, both arms together: ${counts(r.practice_on_entered)}`);
  console.log(`falls only the WaniKani sync saw: ${counts(r.sync_falls)}; events set aside: ${r.faults}`);
  console.log('week of      entries  sessions  missed days  released  lapsed  lessons  reviews');
  for (const w of r.weeks) {
    console.log(`${w.week}  ${String(w.entries).padStart(8)}  ${String(w.sessions_done).padStart(8)}  ${String(w.missed_days).padStart(11)}  ` +
      `${String(w.released).padStart(8)}  ${String(w.lapsed).padStart(6)}  ${String(w.lessons).padStart(7)}  ${String(w.reviews).padStart(7)}`);
  }
}

export function printStacks(r) {
  console.log(`reviews by the stack that showed them${r.since > '0000-00-00' ? ` since ${r.since}` : ''}:`);
  for (const s of r.reviews) console.log(`  ${s.stack.padEnd(9)} ${String(s.n).padStart(6)}  (${num(s.n / s.days)} a day over ${s.days} days)`);
  console.log(`misses by track: ${counts(r.misses)}; first failures by D26's hash: ${counts(r.first_failures)}`);
  const f = r.reinforcement;
  console.log(`reinforcement: ${f.plans} owed by the phone: ${counts(f.outcomes)}; done ${num(f.gap_hours_median, ' h')} after the miss (median), ${f.outside_window} outside the window`);
  console.log(`phone and sink disagreements: ${counts(r.disagreements)}`);
}

export function printExposure(r, tz) {
  console.log(`by arm, from entry to the review that settled each item's outcome (analysis date ${localDay(r.analysis_from, tz)}):`);
  for (const [arm, a] of Object.entries(r.arms)) {
    const o = a.shown_as_option;
    console.log(`${arm}: ${a.items} items`);
    console.log(`  shown as a wrong option: ${o.times} times on ${o.items} items (${num(o.per_item)} an item, most ${num(o.most)}); ` +
      `${o.before_guru1} before the first Guru 1 review, ${o.guru1_to_guru2} after it; by source: ${counts(o.by_rule)}`);
    console.log(`  practised: ${a.practice.items} items; answers: ${counts(a.practice.answers)}`);
  }
  printRecovery(r.recovery);
}
