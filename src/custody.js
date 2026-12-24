// The custody service (build step S2 of japanese-apps docs/CUSTODY-STACKS-QUESTIONS.md; D55 to D66).
//
// What it does, after each import and at the receiver's start (`custodyPass`):
//   - pairs each `encounter` with its `encounter-result` into one ordinary review (CUSTODY-RELEASE-TEST
//     §2 and §5: not a lesson, the stage after as WaniKani gave it, a rejected submission no review);
//   - folds the review into the item's trough and works out which track the miss starts, with the
//     shared rules (src/leechrules.js, `leech_rules_v1`): custody's trigger first, then D26's first
//     failure with its hashed arm and reinforcement window. It compares those with the phone's own
//     `plan-item` and logs any disagreement; it never corrects the phone (D54);
//   - enters an item into the custody test at its first trigger on or after the day the switch was
//     set for (never before 2027-01-11, D55), flipping its arm from the pinned allocation list or
//     inheriting the arm of a linked item (§3, D35 A2), and makes the custody plan for the custody arm;
//   - records the phone's `plan-outcome` events, counts custody sessions, and settles release (2 days
//     after the third session) and lapse (14 session days with nothing worked, D35 A5);
//   - serves the open custody plans to the phone (`custodyPlans`, GET /v1/plan, push token, D61).
//
// Its tables are decisions, not Layer 1: they are written once, in arrival order, and never rebuilt
// from the events (an arm must never move). So they carry no schema version (db.js), and the
// receiver's rollup rebuild leaves them alone. The pass reads only the events it has not yet seen,
// by rowid, from a watermark in `meta`: the one routine read of Layer 0, kept to new rows.
//
// While the test runs, the control arm is never shown to the phone, and nothing here tabulates an
// outcome by arm (D35 A8).

import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import { bucketZone } from './db.js';
import { localDay } from './rollups.js';
import {
  CUSTODY, RULES_VERSION, custodyClock, custodyLapse, holdoutArm, missTrack, reinforcementWindow,
} from './leechrules.js';

/** The terrain the cluster rule is pinned to (CUSTODY-RELEASE-TEST §3, D35 A2). */
export const CUSTODY_TERRAIN_VERSION = 'v1-d4fadf3eea74';
/** The allocation list's sha256, as §3 records it. */
export const ALLOCATION_SHA256 = '1d51bb7f0321f989ef903e03878fa007e891eadf2103b65082e5d7ae6cb1c7da';
/** The earliest day the switch can be set for (D55: the day after round 7's window closes). */
export const EARLIEST_ON = '2027-01-11';
/** Entry closes at 300 items or 78 weeks after binding (§7). */
export const ENTRY_CAP = 300;
export const ENTRY_WEEKS = 78;

const DAY_MS = 864e5;
const here = path.dirname(fileURLToPath(import.meta.url));
const ALLOCATION_FILE = path.join(here, '..', 'private', 'custody-allocation.json');
const KINDS = ['encounter', 'encounter-result', 'plan-item', 'plan-outcome'];

/**
 * Whether this copy of the sink carries the list. A copy without it (one shared publicly) runs
 * normally with custody off, and `setCustodyOn` refuses to turn it on.
 */
export const hasAllocation = (file = ALLOCATION_FILE) => fs.existsSync(file);

let allocationCache = null;
/** The pinned list, checked against its sha256 before any slot is read. */
export function allocation(file = ALLOCATION_FILE) {
  if (allocationCache && allocationCache.file === file) return allocationCache.list;
  const bytes = fs.readFileSync(file);
  const sha = createHash('sha256').update(bytes).digest('hex');
  if (sha !== ALLOCATION_SHA256) throw new Error(`allocation list ${file} has sha256 ${sha}, not the pinned ${ALLOCATION_SHA256}`);
  const list = JSON.parse(bytes.toString('utf8'));
  allocationCache = { file, list };
  return list;
}

/** Opens the pinned terrain read-only, or returns null when it is missing. Refuses another version. */
export function openCustodyTerrain(file) {
  if (!file || !fs.existsSync(file)) return null;
  const db = new Database(file, { readonly: true, fileMustExist: true });
  const version = db.prepare("SELECT value FROM meta WHERE key = 'version'").pluck().get();
  if (version !== CUSTODY_TERRAIN_VERSION) {
    db.close();
    throw new Error(`custody terrain ${file} is ${version}; the cluster rule is pinned to ${CUSTODY_TERRAIN_VERSION}`);
  }
  return db;
}

/** Raised when an entry needs the pinned terrain and it is not there: the pass stops before that event. */
export class CustodyBlocked extends Error {}

const meta = (db, key) => db.prepare('SELECT value FROM meta WHERE key = ?').pluck().get(key) ?? null;
const setMeta = (db, key, value) => db.prepare('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)').run(key, String(value));

/** The custody switch: the local day from which a trigger enters, or null while it is off. */
export function custodyOnFrom(db) {
  return meta(db, 'custody_on_from');
}

/**
 * Sets the switch. Refused before D55's day, once the test has bound, and without the pinned
 * allocation list, so a missing or altered list shows here and not at the first trigger.
 */
export function setCustodyOn(db, day, { allocationFile } = {}) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new Error('give the day as YYYY-MM-DD');
  if (day < EARLIEST_ON) throw new Error(`custody cannot switch on before ${EARLIEST_ON} (D55)`);
  if (meta(db, 'custody_bound_at')) throw new Error('the custody test has bound; its start day cannot change');
  if (!hasAllocation(allocationFile)) throw new Error('this copy of the sink has no custody allocation list, so custody stays off');
  allocation(allocationFile);
  setMeta(db, 'custody_on_from', day);
  return day;
}

const norm = (s) => String(s ?? '').toLowerCase().split(/\s+/).filter(Boolean).join(' ');

/**
 * The entered items an entering item is linked to (§3): terrain relations, and confusions the sink
 * recorded on or before the day of the fall. Returns [{ subject_id, why }] in entry order.
 */
function linkedEntered(db, terrain, subjectId, fallDay) {
  const entered = db.prepare('SELECT subject_id, entry_no, entered_at FROM custody_entry ORDER BY entry_no').all();
  if (entered.length === 0) return [];
  const ids = entered.map((e) => e.subject_id);
  const marks = ids.map(() => '?').join(',');
  const why = new Map();
  const rel = terrain.prepare(
    `SELECT a, b, type, evidence FROM relation
      WHERE ((a = ? AND b IN (${marks})) OR (b = ? AND a IN (${marks})))
        AND type IN ('visually_similar', 'twin', 'shape_neighbour')`);
  for (const r of rel.all(subjectId, ...ids, subjectId, ...ids)) {
    if (r.type === 'shape_neighbour') {
      const e = JSON.parse(r.evidence ?? '{}');
      const ranks = [];
      for (const s of ['yencken_stroke_edit', 'yencken_yeh_li', 'kanjidist_transport']) {
        for (const k of ['a_ranks_b', 'b_ranks_a']) if (e[s]?.[k]) ranks.push(e[s][k]);
      }
      if (ranks.length === 0 || Math.min(...ranks) > 3) continue;
    }
    const other = r.a === subjectId ? r.b : r.a;
    if (!why.has(other)) why.set(other, r.type);
  }
  // Confusions: a wrong answer on one of the pair, not forgiven, whose typed text is exactly an
  // accepted meaning or a reading of the other; every exact match, whatever the account. Never a
  // practice answer: only custody-arm items get sessions, so their practice misses would make
  // clustering depend on the arm (§8, 2026-12-06).
  const both = [subjectId, ...ids];
  const meanings = new Map();
  const readings = new Map();
  const q = both.map(() => '?').join(',');
  for (const r of terrain.prepare(`SELECT subject, normalized FROM subject_meaning WHERE accepted = 1 AND subject IN (${q})`).all(...both)) {
    if (!meanings.has(r.subject)) meanings.set(r.subject, new Set());
    meanings.get(r.subject).add(r.normalized);
  }
  for (const r of terrain.prepare(`SELECT subject, hiragana FROM subject_reading WHERE subject IN (${q})`).all(...both)) {
    if (!readings.has(r.subject)) readings.set(r.subject, new Set());
    readings.get(r.subject).add(r.hiragana);
  }
  const wrong = db.prepare(
    `SELECT w.subject_id, w.axis, w.text, w.day FROM wrong_answer w
      WHERE w.subject_id IN (${q}) AND w.day <= ?
        AND w.context NOT LIKE 'practice%' AND w.context NOT LIKE '%:practice%'
        AND NOT EXISTS (SELECT 1 FROM override o WHERE o.attempt_id = w.attempt_id AND o.how IN ('mark_correct', 'typo_retyped'))`);
  const matches = (other, axis, text) => (axis === 'meaning'
    ? meanings.get(other)?.has(norm(text))
    : readings.get(other)?.has(text));
  // A wrong answer on an item already entered counts only up to the day it entered: after that, its
  // arm shapes what it is asked (custody holds its reviews and gives it sessions), so its later
  // misses would make the clusters depend on the arm (§8, 2026-12-06).
  const enteredDay = new Map(entered.map((e) => [e.subject_id, localDay(e.entered_at, bucketZone(db))]));
  for (const w of wrong.all(...both, fallDay)) {
    if (w.subject_id !== subjectId && enteredDay.has(w.subject_id) && w.day > enteredDay.get(w.subject_id)) continue;
    if (w.subject_id === subjectId) {
      for (const o of ids) if (o !== subjectId && !why.has(o) && matches(o, w.axis, w.text)) why.set(o, 'confusion');
    } else if (ids.includes(w.subject_id) && !why.has(w.subject_id) && matches(subjectId, w.axis, w.text)) {
      why.set(w.subject_id, 'confusion');
    }
  }
  return entered.filter((e) => why.has(e.subject_id)).map((e) => ({ subject_id: e.subject_id, why: why.get(e.subject_id) }));
}

/** Whether entry has closed, stamping the close once (300 items, or 78 weeks after binding). */
function entryClosed(db, now) {
  if (meta(db, 'custody_closed_at')) return true;
  const bound = meta(db, 'custody_bound_at');
  if (!bound) return false;
  const n = db.prepare('SELECT COUNT(*) FROM custody_entry').pluck().get();
  if (n >= ENTRY_CAP || now.getTime() >= Date.parse(bound) + ENTRY_WEEKS * 7 * DAY_MS) {
    setMeta(db, 'custody_closed_at', now.toISOString());
    return true;
  }
  return false;
}

/** A trigger: enter the item, or record why not. Throws CustodyBlocked when the terrain is missing. */
/**
 * A trigger. Anything that goes wrong while entering (the allocation file, the list used up, the
 * terrain, a busy store) blocks the pass like a missing terrain does, so a trigger is never skipped.
 */
function onTrigger(db, review, ctx) {
  try {
    return enterTrigger(db, review, ctx);
  } catch (err) {
    if (err instanceof CustodyBlocked) throw err;
    throw new CustodyBlocked(`custody could not enter subject ${review.subject_id}: ${err.message}`);
  }
}

function enterTrigger(db, review, { tz, terrain, now, allocationFile }) {
  const seen = db.prepare(
    `INSERT OR IGNORE INTO custody_trigger (encounter_id, subject_id, ts, entered, why) VALUES (?, ?, ?, ?, ?)`);
  const day = localDay(review.ts, tz);
  const on = custodyOnFrom(db);
  if (!on) return seen.run(review.encounter_id, review.subject_id, review.ts, 0, 'switch off');
  if (day < on) return seen.run(review.encounter_id, review.subject_id, review.ts, 0, 'before the start day');
  if (db.prepare('SELECT 1 FROM custody_entry WHERE subject_id = ?').get(review.subject_id)) {
    return seen.run(review.encounter_id, review.subject_id, review.ts, 0, 'already entered');
  }
  if (entryClosed(db, now)) return seen.run(review.encounter_id, review.subject_id, review.ts, 0, 'entry closed');
  if (!terrain) throw new CustodyBlocked(`custody needs terrain ${CUSTODY_TERRAIN_VERSION} to enter subject ${review.subject_id}`);

  const type = db.prepare('SELECT type FROM subject_ref WHERE id = ?').pluck().get(review.subject_id);
  const stratum = type === 'kanji' ? 'kanji' : 'other';
  const linked = linkedEntered(db, terrain, review.subject_id, day);
  const entryNo = db.prepare('SELECT COALESCE(MAX(entry_no), 0) + 1 FROM custody_entry').pluck().get();
  let arm;
  let slot = null;
  let cluster;
  let conflict = 0;
  if (linked.length > 0) {
    const rows = linked.map((l) => db.prepare('SELECT arm, cluster, entry_no FROM custody_entry WHERE subject_id = ?').get(l.subject_id));
    rows.sort((a, b) => a.entry_no - b.entry_no);
    ({ arm, cluster } = rows[0]);
    conflict = new Set(rows.map((r) => r.arm)).size > 1 ? 1 : 0;
  } else {
    slot = db.prepare('SELECT COUNT(*) FROM custody_entry WHERE stratum = ? AND slot IS NOT NULL').pluck().get(stratum);
    const list = allocation(allocationFile).strata[stratum];
    if (slot >= list.length) throw new Error(`allocation list for ${stratum} is used up`);
    arm = list[slot];
    cluster = entryNo;
  }
  const planId = arm === 'custody' ? randomUUID() : null;
  const axes = [review.meaning_wrong ? 'meaning' : null, review.reading_wrong ? 'reading' : null].filter(Boolean);
  db.prepare(
    `INSERT INTO custody_entry (subject_id, entry_no, entered_at, recorded_at, stratum, slot, arm, cluster, linked,
       conflict, cause_encounter_id, axes, landed_stage, plan_id, rules_version, terrain_version)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(review.subject_id, entryNo, review.ts, now.toISOString(), stratum, slot, arm, cluster, JSON.stringify(linked),
    conflict, review.encounter_id, JSON.stringify(axes), review.stage_after, planId, RULES_VERSION, CUSTODY_TERRAIN_VERSION);
  if (planId) {
    db.prepare(
      `INSERT INTO plan_record (plan_id, subject_id, track, arm, made_by, cause_encounter_id, opens_at, closes_at, made_at, event_id)
       VALUES (?, ?, 'custody', 'custody', 'sink', ?, ?, NULL, ?, NULL)`,
    ).run(planId, review.subject_id, review.encounter_id, review.ts, now.toISOString());
  }
  if (!meta(db, 'custody_bound_at')) setMeta(db, 'custody_bound_at', now.toISOString());
  seen.run(review.encounter_id, review.subject_id, review.ts, 1, conflict ? 'entered; linked clusters disagreed' : 'entered');
  entryClosed(db, now);
}

const isBusy = (err) => typeof err?.code === 'string' && (err.code.startsWith('SQLITE_BUSY') || err.code.startsWith('SQLITE_LOCKED'));

const fault = (db, { source, ref, err, now }) => db.prepare(
  'INSERT INTO custody_fault (source, ref, error, at) VALUES (?, ?, ?, ?)',
).run(source, ref, String(err?.stack ?? err).slice(0, 2000), now.toISOString());

const disagree = (db, { eventId, subjectId, what, phone, sink, now }) => db.prepare(
  'INSERT INTO rules_disagreement (event_id, subject_id, what, phone, sink, at) VALUES (?, ?, ?, ?, ?, ?)',
).run(eventId ?? null, subjectId ?? null, what, phone == null ? null : JSON.stringify(phone), sink == null ? null : JSON.stringify(sink), now.toISOString());

/** Checks a phone-made reinforcement plan against the sink's own miss record. */
function checkReinforcement(db, plan, miss, now) {
  const base = { eventId: plan.event_id, subjectId: plan.subject_id, now };
  if (!miss) return disagree(db, { ...base, what: 'reinforcement plan for a review the sink has no miss for', phone: plan.cause_encounter_id });
  if (miss.track !== 'first_failure') return disagree(db, { ...base, what: 'reinforcement plan for a miss that is not a first failure', phone: 'first_failure', sink: miss.track });
  if (miss.holdout_arm !== (plan.arm ?? 'reinforce')) disagree(db, { ...base, what: 'D26 arm', phone: plan.arm, sink: miss.holdout_arm });
  if (miss.opens_at && (miss.opens_at !== plan.opens_at || miss.closes_at !== plan.closes_at)) {
    disagree(db, { ...base, what: 'reinforcement window', phone: [plan.opens_at, plan.closes_at], sink: [miss.opens_at, miss.closes_at] });
  }
}

/** One ordinary review, both halves present: trough, track, the phone's stack, custody. */
function fold(db, r, ctx) {
  const { tz, now } = ctx;
  db.prepare('UPDATE review_half SET folded = 1 WHERE subject_id = ? AND assignment_id = ? AND created_at = ?')
    .run(r.subject_id, r.assignment_id, r.created_at);
  if (r.is_lesson || r.stage_after == null || r.stage_before == null) return;
  const passedAt = db.prepare('SELECT passed_at FROM learnt_ref WHERE subject_id = ?').pluck().get(r.subject_id);
  const passed = r.stage_before >= 5 || (passedAt != null && passedAt < r.ts);
  const correct = r.stage_after > r.stage_before;

  // A review of a custody-arm item before its custody ended: the hold did not reach the phone in
  // time, or the review happened elsewhere. It stands (§4); it is counted as custody's cost.
  const entry = db.prepare('SELECT arm, entered_at FROM custody_entry WHERE subject_id = ?').get(r.subject_id);
  if (entry?.arm === 'custody' && r.ts > entry.entered_at
      && !db.prepare('SELECT 1 FROM custody_end WHERE subject_id = ? AND at <= ?').get(r.subject_id, r.ts)) {
    db.prepare('INSERT OR IGNORE INTO custody_review (encounter_id, subject_id, ts, review_stack) VALUES (?, ?, ?, ?)')
      .run(r.encounter_id, r.subject_id, r.ts, r.review_stack);
  }

  // The phone's stack: the sink can check Fallen and the stage range of Leeches. The switches and
  // the leech score's inputs are the phone's, so membership itself is not second-guessed here.
  if (r.review_stack === 'fallen' && !(passed && r.stage_before >= 1 && r.stage_before <= 4)) {
    disagree(db, { eventId: r.encounter_event, subjectId: r.subject_id, what: 'review_stack fallen', phone: 'fallen', sink: { passed, stage_before: r.stage_before }, now });
  }
  if (r.review_stack === 'leeches' && !(r.stage_before >= 5 && r.stage_before <= 8)) {
    disagree(db, { eventId: r.encounter_event, subjectId: r.subject_id, what: 'review_stack leeches', phone: 'leeches', sink: { stage_before: r.stage_before }, now });
  }

  const prev = db.prepare('SELECT in_trough, failures FROM item_trough WHERE subject_id = ?').get(r.subject_id);
  const step = missTrack({ in_trough: Boolean(prev?.in_trough), failures: prev?.failures ?? 0 },
    { passed, stage_before: r.stage_before, stage_after: r.stage_after, correct });
  db.prepare('INSERT OR REPLACE INTO item_trough (subject_id, in_trough, failures, updated_at) VALUES (?, ?, ?, ?)')
    .run(r.subject_id, step.state.in_trough ? 1 : 0, step.state.failures, r.ts);
  if (!step.track || !r.encounter_id) return;

  let hold = null;
  let win = null;
  if (step.track === 'first_failure') {
    // The miss instant is the review's created_at, as the phone uses it (Reinforcement.review), not
    // the envelope's ts, which can differ by under a second and flip D26's day.
    const missAt = r.created_at && !Number.isNaN(Date.parse(r.created_at)) ? new Date(r.created_at).toISOString() : r.ts;
    hold = holdoutArm({ subject_id: r.subject_id, miss_at: missAt });
    win = r.available_at ? reinforcementWindow({ miss_at: missAt, next_review_at: r.available_at, landed: r.stage_after }) : null;
  }
  db.prepare(
    `INSERT OR IGNORE INTO miss_track (encounter_id, subject_id, ts, track, failure, landed, holdout_arm, holdout_byte, available_at, opens_at, closes_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(r.encounter_id, r.subject_id, r.ts, step.track, step.failure, r.stage_after, hold?.arm ?? null, hold?.byte ?? null,
    r.available_at ?? null, win?.opens_at ?? null, win?.closes_at ?? null);
  const miss = db.prepare('SELECT * FROM miss_track WHERE encounter_id = ?').get(r.encounter_id);
  for (const plan of db.prepare("SELECT * FROM plan_record WHERE made_by = 'phone' AND track = 'reinforcement' AND cause_encounter_id = ?").all(r.encounter_id)) {
    checkReinforcement(db, plan, miss, now);
  }
  if (step.track === 'custody') onTrigger(db, r, ctx);
}

function halfOf(db, e) {
  return db.prepare('SELECT * FROM review_half WHERE subject_id = ? AND assignment_id = ? AND created_at = ?')
    .get(e.subject_id, e.assignment_id, e.created_at);
}

function onEncounter(db, e, rowid, ctx) {
  if (!Number.isInteger(e.subject_id) || !Number.isInteger(e.assignment_id) || typeof e.created_at !== 'string') return;
  db.prepare(
    `INSERT INTO review_half (subject_id, assignment_id, created_at, encounter_event, encounter_id, ts, day, stage_before,
       is_lesson, meaning_wrong, reading_wrong, review_stack)
     VALUES (@subject_id, @assignment_id, @created_at, @event, @encounter_id, @ts, @day, @stage_before, @is_lesson,
       @meaning_wrong, @reading_wrong, @review_stack)
     ON CONFLICT (subject_id, assignment_id, created_at) DO UPDATE SET
       encounter_event = excluded.encounter_event, encounter_id = excluded.encounter_id, ts = excluded.ts,
       day = excluded.day, stage_before = excluded.stage_before, is_lesson = excluded.is_lesson,
       meaning_wrong = excluded.meaning_wrong, reading_wrong = excluded.reading_wrong, review_stack = excluded.review_stack
     WHERE review_half.encounter_event IS NULL`,
  ).run({
    subject_id: e.subject_id, assignment_id: e.assignment_id, created_at: e.created_at, event: e.id,
    encounter_id: e.encounter_id ?? null, ts: e.ts, day: localDay(e.ts, ctx.tz),
    stage_before: Number.isInteger(e.srs_stage_before) ? e.srs_stage_before : null, is_lesson: e.is_lesson ? 1 : 0,
    meaning_wrong: e.meaning_wrong || (e.meaning_wrong_count ?? 0) > 0 ? 1 : 0,
    reading_wrong: e.reading_wrong || (e.reading_wrong_count ?? 0) > 0 ? 1 : 0,
    review_stack: typeof e.review_stack === 'string' ? e.review_stack : null,
  });
  const r = halfOf(db, e);
  if (r.result_status === 'submitted' && !r.folded) fold(db, r, ctx);
}

function onResult(db, e, rowid, ctx) {
  if (!Number.isInteger(e.subject_id) || !Number.isInteger(e.assignment_id) || typeof e.created_at !== 'string') return;
  const submitted = e.status === 'submitted' && Number.isInteger(e.after?.srs_stage);
  const prev = halfOf(db, e);
  if (prev?.result_status === 'submitted') return;   // the first submitted result stands
  db.prepare(
    `INSERT INTO review_half (subject_id, assignment_id, created_at, result_event, result_status, stage_after, available_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (subject_id, assignment_id, created_at) DO UPDATE SET
       result_event = excluded.result_event, result_status = excluded.result_status,
       stage_after = excluded.stage_after, available_at = excluded.available_at`,
  ).run(e.subject_id, e.assignment_id, e.created_at, e.id, submitted ? 'submitted' : String(e.status ?? 'unknown'),
    submitted ? e.after.srs_stage : null, submitted ? (e.after.available_at ?? null) : null);
  const r = halfOf(db, e);
  if (submitted && r.encounter_event && !r.folded) fold(db, r, ctx);
}

function onPlanItem(db, e, ctx) {
  if (typeof e.plan_id !== 'string') return;
  db.prepare(
    `INSERT OR IGNORE INTO plan_record (plan_id, subject_id, track, arm, made_by, cause_encounter_id, opens_at, closes_at, made_at, event_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(e.plan_id, e.subject_id ?? null, e.track ?? null, e.arm ?? null, e.made_by ?? 'phone', e.cause_encounter_id ?? null,
    e.opens_at ?? null, e.closes_at ?? null, e.ts, e.id);
  if (e.track === 'reinforcement' && (e.made_by ?? 'phone') === 'phone' && e.cause_encounter_id) {
    const miss = db.prepare('SELECT * FROM miss_track WHERE encounter_id = ?').get(e.cause_encounter_id);
    // A plan that arrives before its review is checked when the review is folded.
    if (miss) checkReinforcement(db, db.prepare('SELECT * FROM plan_record WHERE plan_id = ?').get(e.plan_id), miss, ctx.now);
  }
  if (e.track === 'custody' && e.made_by !== 'sink') {
    disagree(db, { eventId: e.id, subjectId: e.subject_id, what: 'custody plan made on the phone while the sink owns custody', phone: e.plan_id, now: ctx.now });
  }
}

function onPlanOutcome(db, e, ctx) {
  if (typeof e.plan_id !== 'string') return;
  const plan = db.prepare('SELECT * FROM plan_record WHERE plan_id = ?').get(e.plan_id);
  let early = 0;
  if (plan?.track === 'custody' && e.outcome === 'done') {
    const sessions = db.prepare("SELECT ts FROM plan_outcome_record WHERE plan_id = ? AND outcome = 'done' AND early = 0 ORDER BY ts").pluck().all(e.plan_id);
    const entry = db.prepare('SELECT entered_at FROM custody_entry WHERE plan_id = ?').get(e.plan_id);
    const clock = entry ? custodyClock({ entered_at: entry.entered_at, sessions }) : null;
    if (!entry) {
      // A custody plan the sink never entered (one the phone made itself): logged, never counted.
      early = 1;
      disagree(db, { eventId: e.id, subjectId: e.subject_id, what: 'custody session on a plan with no custody entry', phone: e.plan_id, now: ctx.now });
    } else if (clock.next_session_from === null || e.ts < clock.next_session_from) {
      early = 1;
      disagree(db, { eventId: e.id, subjectId: e.subject_id, what: 'custody session outside its spacing', phone: e.ts, sink: clock, now: ctx.now });
    }
  }
  db.prepare(
    `INSERT OR IGNORE INTO plan_outcome_record (event_id, plan_id, subject_id, track, session_index, outcome, attempts, escalated, ts, day, early)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(e.id, e.plan_id, e.subject_id ?? null, e.track ?? null, Number.isInteger(e.session_index) ? e.session_index : null,
    String(e.outcome ?? ''), e.attempts == null ? null : JSON.stringify(e.attempts), e.escalated ? 1 : 0, e.ts,
    localDay(e.ts, ctx.tz), early);
  if (!plan) disagree(db, { eventId: e.id, subjectId: e.subject_id, what: 'outcome for a plan the sink does not know', phone: e.plan_id, now: ctx.now });
}

/** How long a sync-only fall whose side can't be told waits for the phone's review or the statistics. */
export const DROP_WAIT_DAYS = 7;

/**
 * A fall the WaniKani sync saw. Skipped when a captured review explains it. Otherwise the side comes
 * from WaniKani's wrong-answer counts (which moved since just before that sync). If neither has
 * moved, it waits up to DROP_WAIT_DAYS for the phone's review or the statistics to catch up
 * (David, 2026-12-06), then is logged and skipped. Returns false while it waits.
 */
function onStageDrop(db, d, ctx) {
  const settle = (how) => db.prepare('UPDATE stage_drop SET settled = ?, settled_at = ? WHERE id = ?')
    .run(how, ctx.now.toISOString(), d.id);
  const since = new Date(Date.parse(d.seen_at) - DROP_WAIT_DAYS * DAY_MS).toISOString();
  const captured = db.prepare(
    `SELECT 1 FROM review_half WHERE subject_id = ? AND folded = 1 AND stage_after = ? AND ts >= ?`,
  ).get(d.subject_id, d.to_stage, since);
  if (captured) {
    settle('explained');
    return true;
  }
  const now = db.prepare('SELECT meaning_incorrect, reading_incorrect, updated_at FROM lifetime_ref WHERE subject_id = ?').get(d.subject_id);
  const moved = (after, before) => (Number.isInteger(after) && Number.isInteger(before) && after > before ? 1 : 0);
  let meaning = moved(now?.meaning_incorrect, d.meaning_incorrect_before);
  let reading = moved(now?.reading_incorrect, d.reading_incorrect_before);
  if (!meaning && !reading) {
    if (ctx.now.getTime() - Date.parse(d.seen_at) < DROP_WAIT_DAYS * DAY_MS) return false;
    // Nothing moved in 7 days: almost never a failed review (the sync brings stages and counts
    // together), so it is logged and not entered (David, 2026-12-06).
    settle('skipped, sides unknown');
    return true;
  }
  // When the fall happened: the statistic's own update time when the counts moved (WaniKani stamps
  // it at the review), else the sync's. So a fall on 10 Jan seen on 11 Jan stays before the start day.
  const statAt = now?.updated_at;
  const ts = typeof statAt === 'string' && statAt <= d.seen_at ? new Date(statAt).toISOString() : d.seen_at;
  const encounterId = `sync-drop:${d.id}`;
  onTrigger(db, {
    subject_id: d.subject_id, ts, encounter_id: encounterId, stage_after: d.to_stage,
    meaning_wrong: meaning, reading_wrong: reading,
  }, ctx);
  const t = db.prepare('SELECT entered, why FROM custody_trigger WHERE encounter_id = ?').get(encounterId);
  settle(t?.entered ? 'entered' : `not entered: ${t?.why ?? 'unknown'}`);
  return true;
}

/** The state of one custody-arm entry at `now`: sessions, clock, lapse. */
export function custodyState(db, entry, now, tz) {
  const sessions = db.prepare("SELECT ts, day FROM plan_outcome_record WHERE plan_id = ? AND outcome = 'done' AND early = 0 ORDER BY ts LIMIT ?")
    .all(entry.plan_id, CUSTODY.sessions);
  const clock = custodyClock({ entered_at: entry.entered_at, sessions: sessions.map((s) => s.ts) });
  // Any session done counts as worked for the lapse, an early one too; only on-time ones count for the clock.
  const worked = db.prepare("SELECT MAX(day) FROM plan_outcome_record WHERE plan_id = ? AND outcome = 'done'").pluck().get(entry.plan_id);
  const lastDay = worked ?? localDay(entry.entered_at, tz);
  const days = db.prepare('SELECT DISTINCT day FROM review_half WHERE day > ? AND is_lesson = 0 AND encounter_event IS NOT NULL').pluck().all(lastDay);
  const today = localDay(now.toISOString(), tz);
  const lapse = custodyLapse({ last_worked_day: lastDay, session_days: days.filter((d) => d <= today) });
  const end = db.prepare('SELECT outcome, at FROM custody_end WHERE subject_id = ?').get(entry.subject_id);
  let status = 'open';
  if (end) status = end.outcome;
  else if (clock.release_at && now.toISOString() >= clock.release_at) status = 'released';
  else if (clock.release_at) status = 'releasing';
  else if (lapse.lapsed) status = 'lapsed';
  return { sessions, clock, lapse, status, end };
}

/** Writes custody's ends (release, lapse) that have come due. */
function settle(db, now, tz) {
  const open = db.prepare(
    `SELECT e.* FROM custody_entry e WHERE e.arm = 'custody' AND NOT EXISTS (SELECT 1 FROM custody_end x WHERE x.subject_id = e.subject_id)`).all();
  for (const entry of open) {
    const s = custodyState(db, entry, now, tz);
    if (s.status === 'released') {
      db.prepare("INSERT OR IGNORE INTO custody_end (subject_id, outcome, at) VALUES (?, 'released', ?)").run(entry.subject_id, s.clock.release_at);
    } else if (s.status === 'lapsed') {
      db.prepare("INSERT OR IGNORE INTO custody_end (subject_id, outcome, at) VALUES (?, 'lapsed', ?)").run(entry.subject_id, now.toISOString());
    }
  }
}

/**
 * Works through the events imported since the last pass, in arrival order, one transaction per
 * event, then settles releases and lapses. Stops before an event that needs the pinned terrain when
 * it is missing, so entries are never made out of order. Returns what it did.
 */
export function custodyPass(db, { terrain = null, now = new Date(), allocationFile, log = () => {} } = {}) {
  const tz = bucketZone(db);
  const ctx = { tz, terrain, now, allocationFile };
  const from = Number(meta(db, 'custody_rowid') ?? 0);
  const rows = db.prepare(
    `SELECT rowid, kind, line FROM events WHERE rowid > ? AND kind IN (${KINDS.map(() => '?').join(',')}) ORDER BY rowid`,
  ).all(from, ...KINDS);
  const counts = { events: 0, blocked: null };
  let last = from;
  for (const row of rows) {
    try {
      db.transaction(() => {
        const e = JSON.parse(row.line);
        if (row.kind === 'encounter') onEncounter(db, e, row.rowid, ctx);
        else if (row.kind === 'encounter-result') onResult(db, e, row.rowid, ctx);
        else if (row.kind === 'plan-item') onPlanItem(db, e, ctx);
        else if (row.kind === 'plan-outcome') onPlanOutcome(db, e, ctx);
        setMeta(db, 'custody_rowid', row.rowid);
      })();
    } catch (err) {
      if (err instanceof CustodyBlocked || isBusy(err)) {
        counts.blocked = err.message;
        log(`custody: ${err.message}; waiting before event rowid ${row.rowid}`);
        break;
      }
      // Any other failure is a bug in this code or a malformed event. It must not stop custody for
      // good, so the event is set aside in custody_fault (shown by `custody status`) and the pass
      // moves on.
      fault(db, { source: 'event', ref: row.rowid, err, now });
      setMeta(db, 'custody_rowid', row.rowid);
      log(`custody: event rowid ${row.rowid} set aside: ${err.message}`);
      counts.faults = (counts.faults ?? 0) + 1;
    }
    last = row.rowid;
    counts.events += 1;
  }
  // Then the drops the WaniKani sync saw, after every captured review this pass could fold.
  if (!counts.blocked) {
    for (const d of db.prepare('SELECT * FROM stage_drop WHERE settled IS NULL ORDER BY id').all()) {
      let done;
      try {
        done = db.transaction(() => onStageDrop(db, d, ctx))();
      } catch (err) {
        if (err instanceof CustodyBlocked || isBusy(err)) {
          counts.blocked = err.message;
          break;
        }
        fault(db, { source: 'stage_drop', ref: d.id, err, now });
        db.prepare("UPDATE stage_drop SET settled = 'fault', settled_at = ? WHERE id = ?").run(now.toISOString(), d.id);
        log(`custody: stage drop ${d.id} set aside: ${err.message}`);
        counts.faults = (counts.faults ?? 0) + 1;
        continue;
      }
      if (!done) {
        counts.drops_waiting = (counts.drops_waiting ?? 0) + 1;
        continue;
      }
      counts.drops = (counts.drops ?? 0) + 1;
    }
  }
  db.transaction(() => {
    if (meta(db, 'custody_bound_at')) entryClosed(db, now);
    settle(db, now, tz);
  })();
  return counts;
}

/**
 * The open custody plans, for the phone (GET /v1/plan). Custody-arm items only: a control item is
 * never named (D35 A8). In queue order: entry order, a cluster's members together (§4).
 */
export function custodyPlans(db, { now = new Date() } = {}) {
  const tz = bucketZone(db);
  const entries = db.prepare("SELECT * FROM custody_entry WHERE arm = 'custody' ORDER BY entry_no").all();
  const firstOf = new Map();
  for (const e of db.prepare('SELECT cluster, MIN(entry_no) AS first FROM custody_entry GROUP BY cluster').all()) firstOf.set(e.cluster, e.first);
  entries.sort((a, b) => firstOf.get(a.cluster) - firstOf.get(b.cluster) || a.entry_no - b.entry_no);
  const recent = now.getTime() - CUSTODY.lapse_session_days * DAY_MS;
  const plans = [];
  for (const e of entries) {
    const s = custodyState(db, e, now, tz);
    const endAt = s.end?.at ?? (s.status === 'released' ? s.clock.release_at : null);
    if (endAt && Date.parse(endAt) < recent) continue;   // ended a while ago: the phone no longer needs it
    plans.push({
      plan_id: e.plan_id,
      subject_id: e.subject_id,
      track: 'custody',
      entered_at: e.entered_at,
      axes: JSON.parse(e.axes),
      landed_stage: e.landed_stage,
      sessions_done: s.sessions.length,
      sessions: s.sessions.map((x) => x.ts),
      next_session_from: s.status === 'open' ? s.clock.next_session_from : null,
      release_at: s.clock.release_at,
      hold: s.status === 'open' || s.status === 'releasing',
      status: s.status,
      ended_at: endAt,
      idle_session_days: s.lapse.idle_session_days,
    });
  }
  return {
    rules_version: RULES_VERSION,
    generated_at: now.toISOString(),
    custody_on_from: custodyOnFrom(db),
    bound: Boolean(meta(db, 'custody_bound_at')),
    entry_closed: Boolean(meta(db, 'custody_closed_at')),
    plans,
  };
}

/**
 * Counts for the operator, never by arm (D35 A8): entries, clusters, triggers not entered and why,
 * reviews during custody, lapses, disagreements.
 */
export function custodyStatus(db, { now = new Date() } = {}) {
  const one = (sql, ...a) => db.prepare(sql).pluck().get(...a);
  return {
    on_from: custodyOnFrom(db),
    bound_at: meta(db, 'custody_bound_at'),
    closed_at: meta(db, 'custody_closed_at'),
    watermark: Number(meta(db, 'custody_rowid') ?? 0),
    entries: one('SELECT COUNT(*) FROM custody_entry'),
    clusters: one('SELECT COUNT(DISTINCT cluster) FROM custody_entry'),
    inherited: one('SELECT COUNT(*) FROM custody_entry WHERE slot IS NULL'),
    cluster_conflicts: one('SELECT COUNT(*) FROM custody_entry WHERE conflict = 1'),
    triggers_not_entered: Object.fromEntries(db.prepare('SELECT why, COUNT(*) AS n FROM custody_trigger WHERE entered = 0 GROUP BY why').all().map((r) => [r.why, r.n])),
    reviews_during_custody: one('SELECT COUNT(*) FROM custody_review'),
    faults: one('SELECT COUNT(*) FROM custody_fault'),
    last_fault: db.prepare('SELECT source, ref, substr(error, 1, 200) AS error, at FROM custody_fault ORDER BY id DESC LIMIT 1').get() ?? null,
    sync_drops: Object.fromEntries(db.prepare("SELECT COALESCE(settled, 'waiting') AS how, COUNT(*) AS n FROM stage_drop GROUP BY 1").all().map((r) => [r.how, r.n])),
    ended: Object.fromEntries(db.prepare('SELECT outcome, COUNT(*) AS n FROM custody_end GROUP BY outcome').all().map((r) => [r.outcome, r.n])),
    misses: Object.fromEntries(db.prepare('SELECT track, COUNT(*) AS n FROM miss_track GROUP BY track').all().map((r) => [r.track, r.n])),
    disagreements: Object.fromEntries(db.prepare('SELECT what, COUNT(*) AS n FROM rules_disagreement GROUP BY what').all().map((r) => [r.what, r.n])),
    as_of: now.toISOString(),
  };
}
