// The custody test's reports (src/custodyreport.js): sessions done and missed, holds, days with
// Recovery off, and the per-arm counts that stay shut until the analysis date (D35 A8).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import Database from 'better-sqlite3';

import { openDatabase } from '../src/db.js';
import { importLines } from '../src/ingest.js';
import { CUSTODY_TERRAIN_VERSION, hasAllocation, custodyPass, openCustodyTerrain, setCustodyOn } from '../src/custody.js';
import {
  custodyExposure, custodyReport, outcomeReviews, printCustody, printExposure, printStacks, stacksReport, weekOf,
} from '../src/custodyreport.js';

// Entering an item needs the pinned allocation list, which a public copy of the sink doesn't have.
const needsList = (name, fn) => test(name, { skip: !hasAllocation() && 'no custody allocation list in this copy' }, fn);

const TZ = 'Australia/Brisbane';
const T0 = '2027-01-12T00:00:00.000Z';   // 10:00 on Tuesday 12 Jan in Brisbane
let n = 0;
const uuid = () => `00000000-0000-4000-9000-${String(++n).padStart(12, '0')}`;
const at = (days) => new Date(Date.parse(T0) + days * 864e5).toISOString();
const base = (kind, ts) => ({ v: 1, id: uuid(), ts, device: 'phone', producer: 'tsurukame', kind });

// 104 (kanji) takes the first kanji slot, custody; 103 (a word) the first other slot, control.
const HELD = 104;
const CONTROL = 103;

function store() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sink-custodyreport-'));
  const db = openDatabase(path.join(dir, 'sink.sqlite'), { tz: TZ });
  const subject = db.prepare('INSERT INTO subject_ref (id, characters, type, level) VALUES (?, ?, ?, ?)');
  const learnt = db.prepare('INSERT INTO learnt_ref (subject_id, started_at, srs_stage, passed_at) VALUES (?, ?, ?, ?)');
  for (const [id, chars, type] of [[103, '週末', 'vocabulary'], [104, '非', 'kanji'], [107, '山', 'kanji']]) {
    subject.run(id, chars, type, 5);
    learnt.run(id, '2026-09-01T00:00:00.000Z', 3, '2026-10-01T00:00:00.000Z');
  }
  const file = path.join(dir, 'terrain.sqlite');
  const t = new Database(file);
  t.exec(`CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT);
          CREATE TABLE relation (a INTEGER, b INTEGER, type TEXT, evidence TEXT);
          CREATE TABLE subject_meaning (subject INTEGER, normalized TEXT, accepted INTEGER);
          CREATE TABLE subject_reading (subject INTEGER, hiragana TEXT);`);
  t.prepare("INSERT INTO meta VALUES ('version', ?)").run(CUSTODY_TERRAIN_VERSION);
  t.close();
  setCustodyOn(db, '2027-01-11');
  const terrain = openCustodyTerrain(file);
  return {
    db,
    push: (...events) => importLines(db, events.flat().map((e) => JSON.stringify(e)).join('\n'), { source: `r${++n}`, name: 'test' }),
    pass: (now) => custodyPass(db, { terrain, now: new Date(now) }),
  };
}

function review(sid, ts, before, after, { stack = 'reviews', availableAt = at(400) } = {}) {
  const wrong = after <= before ? 1 : 0;
  const pair = { subject_id: sid, assignment_id: 9000 + sid, created_at: ts, meaning_wrong_count: wrong, reading_wrong_count: 0 };
  return [
    { ...base('encounter', ts), ...pair, encounter_id: uuid(), is_lesson: false, srs_stage_before: before, status: 'queued', session_id: uuid(), meaning_wrong: Boolean(wrong), reading_wrong: false, review_stack: stack },
    { ...base('encounter-result', ts), ...pair, status: 'submitted', after: { srs_stage: after, available_at: availableAt } },
  ];
}

function state(ts, settings, extra = {}) {
  return { ...base('capture-state', ts), trigger: 'session_start', session_id: uuid(), review_kind: 'srs', practice_session: false, capture_enabled: true, settings, ...extra };
}

const ON = {
  stack_recovery: true, stack_recovery_woven: true, allow_skipping_reviews: true, enable_cheats: true,
  minimize_review_penalty: true, anki_mode: false, exact_match: false,
};

function practice(sid, ts, { planId = null, sessionId = uuid(), questionType = 'typed_recall', options = null } = {}) {
  return {
    ...base('trial', ts), trial_v: 1, link: 'meaning', direction: options ? 'to-form' : 'from-form', mode: options ? 'chosen' : 'typed',
    cue: { subject_id: sid, facet: 'form' }, target: { subject_id: sid, facet: 'meaning' }, correct: true, help: null, source: null, timing: null,
    subject_id: sid, axis: 'meaning', is_correct: true, marked: !options, checker_result: options ? null : 'precise', submitted_text: 'x', raw_text: 'x',
    context: 'practice', practice_session: true, encounter_id: uuid(), session_id: sessionId, attempt_index: 0,
    question_type: questionType, step: 1, options, plan_id: planId,
  };
}

/** A finished custody session: its typed recall and its outcome. */
function session(planId, ts, index, { attempts = 1, escalated = false } = {}) {
  const sessionId = uuid();
  return [
    practice(HELD, ts, { planId, sessionId }),
    { ...base('plan-outcome', ts), plan_id: planId, subject_id: HELD, track: 'custody', session_index: index, steps: ['typed_recall'], attempts: { meaning: attempts }, escalated, outcome: 'done', session_id: sessionId },
  ];
}

/** Both items entered at T0, a review of another item on each of the days given. */
function entered(reviewDays = []) {
  const s = store();
  s.push(review(HELD, at(0), 3, 2), review(CONTROL, at(0.01), 3, 2));
  s.pass(at(0.02));
  const planId = s.db.prepare('SELECT plan_id FROM custody_entry WHERE subject_id = ?').pluck().get(HELD);
  assert.ok(planId, '104 is in custody');
  assert.equal(s.db.prepare('SELECT arm FROM custody_entry WHERE subject_id = ?').pluck().get(CONTROL), 'control');
  for (const d of reviewDays) s.push(review(107, at(d), 6, 7));
  return { ...s, planId };
}

const captured = (fn) => {
  const lines = [];
  const log = console.log;
  console.log = (x) => lines.push(x);
  try { fn(); } finally { console.log = log; }
  return lines.join('\n');
};

needsList('before anything has entered, the report only says how the switch stands', () => {
  const { db } = store();
  const r = custodyReport(db, { now: new Date(at(0)) });
  assert.equal(r.bound, false);
  assert.match(captured(() => printCustody(r, TZ)), /on from 2027-01-11; nothing has entered yet/);
});

needsList('missed sessions: finished days with reviews, after the opening day, with the open session undone', () => {
  // Session 1 opens on day 0. Reviews on days 1 and 2; done on day 3. Session 2 opens on day 5;
  // reviews on day 5 (the opening day: not counted), 6 and 8, no reviews on 7. Now is day 8.
  const s = entered([1, 2, 5.2, 6, 8]);
  s.push(session(s.planId, at(3), 1, { attempts: 5, escalated: true }));
  s.pass(at(8.1));
  const r = custodyReport(s.db, { now: new Date(at(8.1)) });
  assert.equal(r.sessions.done, 1);
  assert.equal(r.sessions.days_to_do, 3);
  assert.equal(r.sessions.missed_days, 3, 'days 1 and 2 for the first, day 6 for the second; today is not over');
  assert.equal(r.sessions.with_a_missed_day, 2);
  assert.equal(r.sessions.escalated, 1);
  assert.equal(r.sessions.attempts_most, 5);
  assert.deepEqual(r.status, { open: 1 });
  assert.deepEqual(r.waiting, [{ characters: '非', session: 2, opened_at: at(5), missed_days: 1, idle: 3 }]);
  const text = captured(() => printCustody(r, TZ));
  assert.match(text, /非 {2}session 2 of 3 open since 2027-01-17, missed on 1 day; 3 of 14 idle days/);
});

needsList('a session not yet open is not waiting', () => {
  const s = entered([1]);
  s.push(session(s.planId, at(1), 1));
  s.pass(at(1.1));
  const r = custodyReport(s.db, { now: new Date(at(1.1)) });
  assert.deepEqual(r.waiting, []);
  assert.equal(r.sessions.missed_days, 0);
});

needsList('a lapse is counted in its week, and its missed days stop there', () => {
  const days = Array.from({ length: 16 }, (_, i) => i + 1);
  const s = entered(days.slice(0, 14));
  s.pass(at(14.1));
  for (const d of days.slice(14)) s.push(review(107, at(d), 6, 7));
  s.pass(at(16.1));
  const r = custodyReport(s.db, { now: new Date(at(16.1)) });
  assert.deepEqual(r.status, { lapsed: 1 });
  assert.equal(r.sessions.missed_days, 13);
  assert.equal(r.weeks.find((w) => w.week === '2027-01-25').lapsed, 1);
  assert.deepEqual(r.waiting, []);
});

needsList('a session opened and not finished is counted as abandoned', () => {
  const s = entered();
  s.push(practice(HELD, at(1), { planId: s.planId }), session(s.planId, at(2), 1));
  s.pass(at(2.1));
  assert.equal(custodyReport(s.db, { now: new Date(at(2.1)) }).sessions.abandoned, 1);
});

needsList('reviews of a held item: before the hold was made, after it, and outside the app', () => {
  const s = store();
  s.push(review(HELD, at(0), 3, 2), review(HELD, at(0.3), 2, 3));
  s.pass(at(0.4));                                     // the fall reaches the sink after the next review
  s.push(review(HELD, at(1), 3, 4));
  s.pass(at(1.1));
  const stat = s.db.prepare(`INSERT OR REPLACE INTO lifetime_ref (subject_id, meaning_correct, meaning_incorrect, meaning_current_streak,
    meaning_max_streak, reading_correct, reading_incorrect, reading_current_streak, reading_max_streak, hidden, updated_at)
    VALUES (?, 5, 1, 0, 3, 5, 1, 0, 3, 0, ?)`);
  stat.run(HELD, at(1.001));                           // the same review, stamped a minute later
  let holds = custodyReport(s.db, { now: new Date(at(1.2)) }).holds;
  assert.deepEqual(holds, { reviewed_before_hold: 1, reviewed_despite_hold: 1, reviewed_elsewhere_now: [] });
  stat.run(HELD, at(2));
  holds = custodyReport(s.db, { now: new Date(at(2.1)) }).holds;
  assert.deepEqual(holds.reviewed_elsewhere_now, ['非']);
});

needsList('days with Recovery off are given with their dates; other placements and gaps apart', () => {
  const s = entered([1, 2, 3, 4]);
  s.push(
    state(at(-1), { ...ON, stack_recovery: false }),   // before the test bound
    state(at(1), ON),
    state(at(2), { ...ON, stack_recovery: false, stack_recovery_woven: false }),
    state(at(3), { ...ON, stack_recovery_woven: false, enable_cheats: false }),
  );
  s.pass(at(5));
  const r = custodyReport(s.db, { now: new Date(at(5)) }).recovery;
  assert.deepEqual(r.off_days, ['2027-01-14']);
  assert.deepEqual(r.not_in_reviews_days, ['2027-01-15']);
  assert.deepEqual(r.unknown_days, ['2027-01-16']);
  assert.deepEqual(r.grading_changes, [{ day: '2027-01-15', setting: 'enable_cheats', from: true, to: false }]);
});

needsList('Recovery off after entry has closed and nothing is held is not the test\'s concern', () => {
  const s = entered();
  s.db.prepare("INSERT INTO meta (key, value) VALUES ('custody_closed_at', ?)").run(at(1));
  s.push(state(at(3), { ...ON, stack_recovery: false }));
  assert.deepEqual(custodyReport(s.db, { now: new Date(at(4)) }).recovery.off_days, ['2027-01-15'], 'something is still held');
  s.db.prepare("INSERT INTO custody_end VALUES (?, 'released', ?)").run(HELD, at(2));
  assert.deepEqual(custodyReport(s.db, { now: new Date(at(4)) }).recovery.off_days, []);
});

const opts = (...ids) => [{ subject_id: HELD, rule: 'answer' }, { subject_id: null, rule: 'near_miss', text: 'ひい' }, ...ids.map((id) => ({ subject_id: id, rule: 'look_alike' }))];

needsList('nothing in the running report is by arm, and no control item is named', () => {
  const s = entered([1]);
  s.push(practice(HELD, at(0.5), { planId: s.planId, questionType: 'which_kanji_means', options: opts(CONTROL) }));
  s.push(practice(CONTROL, at(0.6), { questionType: null }));
  s.pass(at(1.1));
  const r = custodyReport(s.db, { now: new Date(at(1.1)) });
  assert.deepEqual(r.practice_on_entered, { 'custody session': 1, 'app practice': 1 });
  assert.deepEqual(r.options, { shown: 1, shown_due_within_2_days: 0 });
  for (const text of [JSON.stringify(r), captured(() => printCustody(r, TZ)), JSON.stringify(stacksReport(s.db))]) {
    assert.doesNotMatch(text, /control/i);
    assert.doesNotMatch(text, /週末/);
  }
});

needsList('a wrong option shown within 2 days of its own review is counted', () => {
  const s = entered();
  s.push(review(107, at(0.1), 6, 7, { availableAt: at(3) }));
  s.push(practice(HELD, at(0.5), { planId: s.planId, options: opts(107) }), practice(HELD, at(1.5), { planId: s.planId, options: opts(107) }));
  s.pass(at(2));
  assert.deepEqual(custodyReport(s.db, { now: new Date(at(2)) }).options, { shown: 2, shown_due_within_2_days: 1 });
});

needsList('outcome reviews: the first Guru 1 review, and what settles the primary', () => {
  const s = entered();
  const entry = s.db.prepare('SELECT * FROM custody_entry WHERE subject_id = ?').get(CONTROL);
  s.push(review(CONTROL, at(1), 2, 1), review(CONTROL, at(2), 4, 5));
  s.pass(at(3));
  assert.deepEqual(outcomeReviews(s.db, entry), { guru1_at: null, determined_at: null }, 'Apprentice misses settle nothing');
  s.push(review(CONTROL, at(9), 5, 6));
  s.pass(at(10));
  assert.deepEqual(outcomeReviews(s.db, entry), { guru1_at: at(9), determined_at: null });
  s.push(review(CONTROL, at(23), 6, 7), review(CONTROL, at(50), 7, 5), review(CONTROL, at(57), 5, 3));
  s.pass(at(58));
  assert.deepEqual(outcomeReviews(s.db, entry), { guru1_at: at(9), determined_at: at(23) });
});

needsList('a failed Guru 1 review, a lapse or an uncaptured fall from Guru settles it; the entering fall does not', () => {
  const s = entered();
  const entry = s.db.prepare('SELECT * FROM custody_entry WHERE subject_id = ?').get(CONTROL);
  const drop = s.db.prepare("INSERT INTO stage_drop (id, subject_id, from_stage, to_stage, seen_at, settled) VALUES (?, ?, ?, ?, ?, ?)");
  drop.run(1, CONTROL, 5, 2, at(0.5), 'entered');
  assert.equal(outcomeReviews(s.db, { ...entry, cause_encounter_id: 'sync-drop:1' }).determined_at, null);
  s.db.prepare('DELETE FROM stage_drop').run();
  drop.run(2, CONTROL, 5, 2, at(20), 'not entered: already entered');
  assert.equal(outcomeReviews(s.db, entry).determined_at, at(20));
  s.push(review(CONTROL, at(9), 5, 3));
  s.pass(at(10));
  assert.equal(outcomeReviews(s.db, entry).determined_at, at(9));
  s.db.prepare("INSERT INTO custody_end VALUES (?, 'lapsed', ?)").run(HELD, at(15));
  assert.equal(outcomeReviews(s.db, s.db.prepare('SELECT * FROM custody_entry WHERE subject_id = ?').get(HELD)).determined_at, at(15));
});

needsList('the counts by arm are refused until 10 weeks after entry closes', () => {
  const s = entered();
  assert.throws(() => custodyExposure(s.db, { now: new Date(at(400)) }), /while the custody test is taking entries/);
  s.db.prepare("INSERT INTO meta (key, value) VALUES ('custody_closed_at', ?)").run(at(1));
  assert.throws(() => custodyExposure(s.db, { now: new Date(at(70.9)) }), /before the analysis date, 2027-03-24/);
  assert.ok(custodyExposure(s.db, { now: new Date(at(71)) }).arms.control);
});

needsList('by arm at the readout: options shown and practice, only between entry and the settling review', () => {
  const s = entered();
  const list = state(at(4), ON, { review_kind: 'recent_mistakes', practice_session: true });
  s.push(
    list,
    practice(107, at(-1), { options: opts(CONTROL) }),                 // before entry
    practice(HELD, at(1), { planId: s.planId, options: opts(CONTROL, 107) }),
    practice(107, at(10), { options: opts(CONTROL) }),                 // after the Guru 1 review
    practice(107, at(30), { options: opts(CONTROL) }),                 // after the outcome was settled
    practice(CONTROL, at(4), { sessionId: list.session_id, questionType: null }),
    review(CONTROL, at(9), 5, 6), review(CONTROL, at(23), 6, 7),
  );
  s.pass(at(31));
  s.db.prepare("INSERT INTO meta (key, value) VALUES ('custody_closed_at', ?)").run(at(1));
  const r = custodyExposure(s.db, { now: new Date(at(80)) });
  assert.deepEqual(r.arms.control.shown_as_option, { items: 1, times: 2, per_item: 2, most: 2, before_guru1: 1, guru1_to_guru2: 1, by_rule: { look_alike: 2 } });
  assert.deepEqual(r.arms.control.practice, { items: 1, answers: { 'app practice: recent_mistakes': 1 } });
  // 非 is the right answer in every one of these, never a wrong option.
  assert.equal(r.arms.custody.shown_as_option.times, 0);
  assert.deepEqual(r.arms.custody.practice.answers, { 'custody session': 1 });
  assert.match(captured(() => printExposure(r, TZ)), /control: 1 items/);
});

needsList('stacks: reviews by stack, and what became of reinforcement; no pass rate', () => {
  const s = entered([1, 2]);
  s.push(review(107, at(3), 4, 5, { stack: 'fallen' }));
  const miss = review(107, at(4), 7, 5, { availableAt: at(11) });
  const planId = uuid();
  s.push(miss, { ...base('plan-item', at(4)), plan_id: planId, subject_id: 107, track: 'reinforcement', arm: 'reinforce', axes: ['meaning'], cause_encounter_id: miss[0].encounter_id, landed_stage: 5, opens_at: at(5), closes_at: at(6), made_by: 'phone', rules_version: 'leech_rules_v1', session_id: uuid() },
    { ...base('plan-outcome', at(5.5)), plan_id: planId, subject_id: 107, track: 'reinforcement', session_index: 1, steps: ['typed_recall'], attempts: { meaning: 1 }, escalated: false, outcome: 'done', session_id: uuid() });
  s.pass(at(6));
  const r = stacksReport(s.db, { since: '2027-01-11' });
  assert.deepEqual(r.reviews.map((x) => [x.stack, x.n]), [['reviews', 5], ['fallen', 1]]);
  assert.equal(r.reinforcement.gap_hours_median, 36);
  assert.deepEqual(r.reinforcement.outcomes, { done: 1 });
  assert.equal(r.reinforcement.outside_window, 0);
  assert.doesNotMatch(captured(() => printStacks(r)), /pass/);
  assert.deepEqual(stacksReport(s.db, { since: '2027-02-01' }).reviews, []);
});

needsList('lessons and ordinary reviews are counted by week, for pace', () => {
  const s = entered([1]);
  const pair = { subject_id: 107, assignment_id: 1, created_at: at(2) };
  s.push({ ...base('encounter', at(2)), ...pair, encounter_id: uuid(), is_lesson: true, srs_stage_before: 0, status: 'queued', session_id: uuid() },
    { ...base('encounter-result', at(2)), ...pair, status: 'lesson_started', after: null });
  s.pass(at(3));
  const [week] = custodyReport(s.db, { now: new Date(at(3)) }).weeks;
  assert.deepEqual([week.lessons, week.reviews, week.entries], [1, 3, 2]);
});

test('weeks start on Monday', () => {
  assert.equal(weekOf('2027-01-11'), '2027-01-11');
  assert.equal(weekOf('2027-01-17'), '2027-01-11');
});
