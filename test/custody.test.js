// The custody service (src/custody.js): pairing reviews, the sink's recompute of the phone's rules,
// the custody test's entries and arms, custody's clock, release and lapse, and the phone's plan view.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import Database from 'better-sqlite3';

import { openDatabase } from '../src/db.js';
import { importLines } from '../src/ingest.js';
import { holdoutArm, reinforcementWindow } from '../src/leechrules.js';
import {
  ALLOCATION_SHA256, CUSTODY_TERRAIN_VERSION, hasAllocation, allocation, custodyPass, custodyPlans, custodyStatus,
  openCustodyTerrain, setCustodyOn,
} from '../src/custody.js';

// Entering an item needs the pinned allocation list, which a public copy of the sink doesn't have.
const needsList = (name, fn) => test(name, { skip: !hasAllocation() && 'no custody allocation list in this copy' }, fn);

const TZ = 'Australia/Brisbane';
let n = 0;
const uuid = () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
const iso = (s) => new Date(s).toISOString();
const plus = (ts, days) => new Date(Date.parse(ts) + days * 864e5).toISOString();

function store() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sink-custody-'));
  const db = openDatabase(path.join(dir, 'sink.sqlite'), { tz: TZ });
  const subject = db.prepare('INSERT INTO subject_ref (id, characters, type, level) VALUES (?, ?, ?, ?)');
  subject.run(101, '末', 'kanji', 5);
  subject.run(102, '未', 'kanji', 5);
  subject.run(103, '週末', 'vocabulary', 6);
  subject.run(104, '非', 'kanji', 9);
  subject.run(105, '罪', 'kanji', 12);
  subject.run(106, '海', 'kanji', 7);
  const learnt = db.prepare('INSERT INTO learnt_ref (subject_id, started_at, srs_stage, passed_at) VALUES (?, ?, ?, ?)');
  for (const id of [101, 102, 103, 104, 105, 106]) learnt.run(id, '2026-09-01T00:00:00.000Z', 3, '2026-10-01T00:00:00.000Z');
  return { db, dir };
}

function terrainFile(dir, { version = CUSTODY_TERRAIN_VERSION } = {}) {
  const file = path.join(dir, `terrain-${version}.sqlite`);
  const t = new Database(file);
  t.exec(`CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT);
          CREATE TABLE relation (a INTEGER, b INTEGER, type TEXT, evidence TEXT);
          CREATE TABLE subject_meaning (subject INTEGER, normalized TEXT, accepted INTEGER);
          CREATE TABLE subject_reading (subject INTEGER, hiragana TEXT);`);
  t.prepare("INSERT INTO meta VALUES ('version', ?)").run(version);
  t.prepare("INSERT INTO relation VALUES (101, 102, 'visually_similar', NULL)").run();
  t.prepare("INSERT INTO relation VALUES (104, 106, 'shape_neighbour', ?)").run(JSON.stringify({ yencken_stroke_edit: { a_ranks_b: 9, b_ranks_a: 12 } }));
  for (const [s, m] of [[104, 'injustice'], [104, 'un'], [105, 'guilt'], [106, 'sea']]) t.prepare('INSERT INTO subject_meaning VALUES (?, ?, 1)').run(s, m);
  for (const [s, r] of [[104, 'ひ'], [105, 'ざい']]) t.prepare('INSERT INTO subject_reading VALUES (?, ?)').run(s, r);
  t.close();
  return file;
}

/** An encounter and its result: one ordinary review. Returns the lines and the encounter id. */
function review(sid, ts, before, after, { wrong = 'meaning', lesson = false, stack, availableAt, status = 'submitted', resultFirst = false } = {}) {
  const encounterId = uuid();
  const created = ts;
  const enc = {
    v: 1, id: uuid(), ts, device: 'phone', producer: 'tsurukame', kind: 'encounter', subject_id: sid,
    assignment_id: 9000 + sid, created_at: created, encounter_id: encounterId, is_lesson: lesson,
    srs_stage_before: before, status: 'queued', session_id: uuid(),
    meaning_wrong: wrong === 'meaning' || wrong === 'both', reading_wrong: wrong === 'reading' || wrong === 'both',
    meaning_wrong_count: wrong === 'meaning' || wrong === 'both' ? 1 : 0, reading_wrong_count: wrong === 'reading' || wrong === 'both' ? 1 : 0,
    ...(stack ? { review_stack: stack } : {}),
  };
  const res = {
    v: 1, id: uuid(), ts: plus(ts, 1 / 86400), device: 'phone', producer: 'tsurukame', kind: 'encounter-result',
    subject_id: sid, assignment_id: 9000 + sid, created_at: created, status,
    after: { srs_stage: after, available_at: availableAt ?? plus(ts, after <= 2 ? 0.25 : 2) },
    meaning_wrong_count: enc.meaning_wrong_count, reading_wrong_count: enc.reading_wrong_count,
  };
  const lines = resultFirst ? [res, enc] : [enc, res];
  return { lines: lines.map((l) => JSON.stringify(l)), encounterId, enc, res };
}

function push(db, lines) {
  importLines(db, (Array.isArray(lines) ? lines : [lines]).join('\n'), { source: `s${++n}`, name: 'test' });
}

function outcome(planId, sid, ts, { outcomeName = 'done', index = 1, track = 'custody' } = {}) {
  return JSON.stringify({
    v: 1, id: uuid(), ts, device: 'phone', producer: 'tsurukame', kind: 'plan-outcome', plan_id: planId,
    subject_id: sid, track, session_index: index, steps: ['typed_recall'], attempts: { meaning: 1 },
    escalated: false, outcome: outcomeName, session_id: uuid(),
  });
}

const ON_DAY = '2027-01-12T00:00:00.000Z';   // 10:00 on 12 Jan in Brisbane

needsList('the allocation list is the pinned one', () => {
  const list = allocation();
  assert.equal(list.seed, 20261117);
  assert.equal(list.strata.kanji.length, 400);
  assert.equal(list.strata.other[0], 'control');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sink-alloc-'));
  const bad = path.join(dir, 'allocation.json');
  fs.writeFileSync(bad, JSON.stringify({ ...list, seed: 1 }));
  assert.throws(() => allocation(bad), new RegExp(ALLOCATION_SHA256));
});

needsList('the switch cannot be set before 11 January 2027, nor moved once bound', () => {
  const { db } = store();
  assert.throws(() => setCustodyOn(db, '2027-01-10'), /D55/);
  assert.throws(() => setCustodyOn(db, '11 Jan'), /YYYY-MM-DD/);
  assert.equal(setCustodyOn(db, '2027-01-11'), '2027-01-11');
  db.prepare("INSERT INTO meta (key, value) VALUES ('custody_bound_at', 'x')").run();
  assert.throws(() => setCustodyOn(db, '2027-01-12'), /bound/);
});

test('a terrain of another version is refused; a missing one is null', () => {
  const { dir } = store();
  assert.equal(openCustodyTerrain(path.join(dir, 'none.sqlite')), null);
  assert.throws(() => openCustodyTerrain(terrainFile(dir, { version: 'v1-other' })), /pinned/);
});

test('with the switch off a trigger enters nothing, but the miss and its track are recorded', () => {
  const { db, dir } = store();
  const terrain = openCustodyTerrain(terrainFile(dir));
  const r = review(101, ON_DAY, 3, 2);
  push(db, r.lines);
  custodyPass(db, { terrain });
  assert.equal(db.prepare('SELECT COUNT(*) FROM custody_entry').pluck().get(), 0);
  assert.deepEqual(db.prepare('SELECT entered, why FROM custody_trigger').get(), { entered: 0, why: 'switch off' });
  assert.equal(db.prepare('SELECT track FROM miss_track WHERE encounter_id = ?').pluck().get(r.encounterId), 'custody');
  assert.deepEqual(custodyPlans(db).plans, []);
});

needsList('a fall before the start day does not enter; the next trigger after it does', () => {
  const { db, dir } = store();
  const terrain = openCustodyTerrain(terrainFile(dir));
  setCustodyOn(db, '2027-01-11');
  push(db, review(101, '2027-01-10T12:00:00.000Z', 3, 2).lines);   // 22:00 on 10 Jan in Brisbane
  custodyPass(db, { terrain });
  assert.equal(db.prepare('SELECT why FROM custody_trigger').pluck().get(), 'before the start day');
  push(db, review(101, '2027-01-10T14:30:00.000Z', 3, 2).lines);   // 00:30 on 11 Jan
  custodyPass(db, { terrain, now: new Date('2027-01-11T01:00:00Z') });
  assert.equal(db.prepare('SELECT COUNT(*) FROM custody_entry').pluck().get(), 1);
});

needsList('entries take slots in order per stratum; only custody-arm items reach the phone', () => {
  const { db, dir } = store();
  const terrain = openCustodyTerrain(terrainFile(dir));
  setCustodyOn(db, '2027-01-11');
  const list = allocation();
  push(db, review(104, ON_DAY, 3, 2).lines);                 // kanji, slot 0
  push(db, review(103, plus(ON_DAY, 0.01), 3, 2).lines);     // other, slot 0
  push(db, review(105, plus(ON_DAY, 0.02), 3, 1, { wrong: 'both' }).lines);   // kanji, slot 1
  const now = new Date(plus(ON_DAY, 0.1));
  const done = custodyPass(db, { terrain, now });
  assert.equal(done.blocked, null);
  const rows = db.prepare('SELECT subject_id, entry_no, stratum, slot, arm, cluster, axes FROM custody_entry ORDER BY entry_no').all();
  assert.deepEqual(rows.map((r) => [r.subject_id, r.stratum, r.slot, r.arm]), [
    [104, 'kanji', 0, list.strata.kanji[0]],
    [103, 'other', 0, list.strata.other[0]],
    [105, 'kanji', 1, list.strata.kanji[1]],
  ]);
  assert.deepEqual(JSON.parse(rows[2].axes), ['meaning', 'reading']);
  const custodyIds = rows.filter((r) => r.arm === 'custody').map((r) => r.subject_id);
  const view = custodyPlans(db, { now });
  assert.deepEqual(view.plans.map((p) => p.subject_id), custodyIds);
  assert.ok(view.plans.every((p) => p.hold && p.status === 'open' && p.sessions_done === 0));
  assert.equal(view.bound, true);
  assert.ok(!JSON.stringify(view).includes('"control"'));
  const status = custodyStatus(db, { now });
  assert.equal(status.entries, 3);
  assert.ok(!('arms' in status));
});

needsList('a linked item inherits the arm of the item it is linked to; a far shape neighbour is no link', () => {
  const { db, dir } = store();
  const terrain = openCustodyTerrain(terrainFile(dir));
  setCustodyOn(db, '2027-01-11');
  push(db, review(101, ON_DAY, 3, 2).lines);
  push(db, review(102, plus(ON_DAY, 0.01), 3, 2).lines);     // visually similar to 101
  push(db, review(104, plus(ON_DAY, 0.02), 3, 2).lines);
  push(db, review(106, plus(ON_DAY, 0.03), 3, 2).lines);     // shape neighbour of 104, rank 9: not linked
  custodyPass(db, { terrain, now: new Date(plus(ON_DAY, 0.1)) });
  const by = Object.fromEntries(db.prepare('SELECT subject_id, slot, arm, cluster, linked FROM custody_entry').all().map((r) => [r.subject_id, r]));
  assert.equal(by[102].slot, null);
  assert.equal(by[102].arm, by[101].arm);
  assert.equal(by[102].cluster, by[101].cluster);
  assert.deepEqual(JSON.parse(by[102].linked), [{ subject_id: 101, why: 'visually_similar' }]);
  assert.equal(by[104].slot, 1);
  assert.equal(by[106].slot, 2);
  assert.notEqual(by[106].cluster, by[104].cluster);
});

needsList('a confusion recorded before the fall links two items; a forgiven one does not', () => {
  const { db, dir } = store();
  const terrain = openCustodyTerrain(terrainFile(dir));
  setCustodyOn(db, '2027-01-11');
  const wrong = db.prepare(
    `INSERT INTO wrong_answer (attempt_id, day, producer, subject_id, axis, context, marked, text) VALUES (?, ?, 'tsurukame', ?, ?, 'normal', 0, ?)`);
  wrong.run('a1', '2026-12-20', 104, 'meaning', 'Guilt');   // 非 answered with 罪's meaning
  wrong.run('a2', '2026-12-20', 106, 'meaning', 'injustice');
  db.prepare("INSERT INTO override (event_id, attempt_id, ts, day, producer, how) VALUES ('o1', 'a2', 'x', '2026-12-20', 'tsurukame', 'mark_correct')").run();
  push(db, review(105, ON_DAY, 3, 2).lines);
  push(db, review(104, plus(ON_DAY, 0.01), 3, 2).lines);
  push(db, review(106, plus(ON_DAY, 0.02), 3, 2).lines);
  custodyPass(db, { terrain, now: new Date(plus(ON_DAY, 0.1)) });
  const by = Object.fromEntries(db.prepare('SELECT subject_id, slot, cluster, linked FROM custody_entry').all().map((r) => [r.subject_id, r]));
  assert.deepEqual(JSON.parse(by[104].linked), [{ subject_id: 105, why: 'confusion' }]);
  assert.equal(by[104].cluster, by[105].cluster);
  assert.equal(by[106].slot, 1);   // its confusion with 非 was forgiven
});

needsList('without the pinned terrain the pass waits before the entry, then carries on in order', () => {
  const { db, dir } = store();
  setCustodyOn(db, '2027-01-11');
  push(db, review(101, ON_DAY, 3, 2).lines);
  push(db, review(104, plus(ON_DAY, 0.01), 7, 5).lines);   // a first failure after it
  const first = custodyPass(db, { terrain: null, now: new Date(plus(ON_DAY, 0.1)) });
  assert.match(first.blocked, /terrain/);
  assert.equal(db.prepare('SELECT COUNT(*) FROM custody_entry').pluck().get(), 0);
  assert.equal(db.prepare('SELECT COUNT(*) FROM miss_track').pluck().get(), 0);
  const terrain = openCustodyTerrain(terrainFile(dir));
  const second = custodyPass(db, { terrain, now: new Date(plus(ON_DAY, 0.1)) });
  assert.equal(second.blocked, null);
  assert.equal(db.prepare('SELECT COUNT(*) FROM custody_entry').pluck().get(), 1);
  assert.equal(db.prepare('SELECT COUNT(*) FROM miss_track').pluck().get(), 2);
});

needsList('an item enters once; its later trigger is recorded as already entered', () => {
  const { db, dir } = store();
  const terrain = openCustodyTerrain(terrainFile(dir));
  setCustodyOn(db, '2027-01-11');
  push(db, review(101, ON_DAY, 3, 2).lines);
  push(db, review(101, plus(ON_DAY, 5), 3, 2).lines);
  custodyPass(db, { terrain, now: new Date(plus(ON_DAY, 6)) });
  assert.deepEqual(db.prepare('SELECT entered, why FROM custody_trigger ORDER BY ts').all().map((r) => r.why), ['entered', 'already entered']);
});

test('a result that arrives first is paired all the same; lessons and rejected submissions are not reviews', () => {
  const { db } = store();
  const a = review(104, ON_DAY, 7, 5, { resultFirst: true });
  push(db, a.lines.slice(0, 1));
  custodyPass(db);
  assert.equal(db.prepare('SELECT COUNT(*) FROM miss_track').pluck().get(), 0);
  push(db, a.lines.slice(1));
  custodyPass(db);
  assert.equal(db.prepare('SELECT track FROM miss_track').pluck().get(), 'first_failure');
  push(db, review(105, ON_DAY, 7, 5, { lesson: true }).lines);
  push(db, review(106, ON_DAY, 7, 5, { status: 'rejected' }).lines);
  custodyPass(db);
  assert.equal(db.prepare('SELECT COUNT(*) FROM miss_track').pluck().get(), 1);
});

test('a first failure gets D26 arm and window; the phone plan that matches is quiet, one that differs is logged', () => {
  const { db } = store();
  const r = review(104, '2026-12-10T03:00:00.000Z', 7, 5, { availableAt: '2026-12-17T03:00:00.000Z' });
  push(db, r.lines);
  custodyPass(db);
  const miss = db.prepare('SELECT * FROM miss_track WHERE encounter_id = ?').get(r.encounterId);
  const arm = holdoutArm({ subject_id: 104, miss_at: '2026-12-10T03:00:00.000Z' });
  const win = reinforcementWindow({ miss_at: '2026-12-10T03:00:00.000Z', next_review_at: '2026-12-17T03:00:00.000Z', landed: 5 });
  assert.equal(miss.track, 'first_failure');
  assert.equal(miss.holdout_arm, arm.arm);
  assert.equal(miss.opens_at, win.opens_at);
  const plan = (opens) => JSON.stringify({
    v: 1, id: uuid(), ts: '2026-12-10T03:00:05.000Z', device: 'phone', producer: 'tsurukame', kind: 'plan-item',
    plan_id: uuid(), subject_id: 104, track: 'reinforcement', arm: arm.arm, axes: ['meaning'], cause_encounter_id: r.encounterId,
    landed_stage: 5, opens_at: opens, closes_at: win.closes_at, made_by: 'phone', rules_version: 'leech_rules_v1', session_id: uuid(),
  });
  push(db, plan(win.opens_at));
  custodyPass(db);
  assert.equal(db.prepare('SELECT COUNT(*) FROM rules_disagreement').pluck().get(), 0);
  push(db, plan('2026-12-11T00:00:00.000Z'));
  custodyPass(db);
  assert.deepEqual(db.prepare('SELECT what FROM rules_disagreement').pluck().all(), ['reinforcement window']);
});

test('a phone plan that arrives before its review is checked when the review is paired', () => {
  const { db } = store();
  const r = review(104, '2026-12-10T03:00:00.000Z', 7, 5);
  push(db, JSON.stringify({
    v: 1, id: uuid(), ts: '2026-12-10T03:00:05.000Z', device: 'phone', producer: 'tsurukame', kind: 'plan-item',
    plan_id: uuid(), subject_id: 104, track: 'reinforcement', arm: 'reinforce', cause_encounter_id: r.encounterId,
    opens_at: 'x', closes_at: 'y', made_by: 'phone', session_id: uuid(),
  }));
  custodyPass(db);
  push(db, r.lines);
  custodyPass(db);
  const what = db.prepare('SELECT what FROM rules_disagreement').pluck().all();
  assert.ok(what.includes('reinforcement window'), what.join());
});

test('a review in the Fallen stack of an item not fallen is logged', () => {
  const { db } = store();
  push(db, review(104, '2026-12-10T03:00:00.000Z', 7, 8, { stack: 'fallen', wrong: 'none' }).lines);
  push(db, review(105, '2026-12-10T03:00:00.000Z', 3, 4, { stack: 'fallen', wrong: 'none' }).lines);
  custodyPass(db);
  assert.deepEqual(db.prepare('SELECT subject_id FROM rules_disagreement').pluck().all(), [104]);
});

needsList('custody: three sessions two days apart, release two days after the third; an early one is flagged', () => {
  const { db, dir } = store();
  const terrain = openCustodyTerrain(terrainFile(dir));
  setCustodyOn(db, '2027-01-11');
  // 104 is the first kanji: find which arm slot 0 gives, and use an item that lands in custody.
  const kanjiArm = allocation().strata.kanji[0];
  assert.equal(kanjiArm, 'custody', 'the list starts kanji with custody; the test relies on it');
  push(db, review(104, ON_DAY, 3, 2).lines);
  custodyPass(db, { terrain, now: new Date(plus(ON_DAY, 0.1)) });
  const planId = db.prepare('SELECT plan_id FROM custody_entry WHERE subject_id = 104').pluck().get();
  assert.ok(planId);
  const s1 = plus(ON_DAY, 0.5);
  const early = plus(ON_DAY, 1.5);
  const s2 = plus(ON_DAY, 2.6);
  const s3 = plus(ON_DAY, 4.7);
  push(db, [outcome(planId, 104, s1), outcome(planId, 104, early, { index: 2 }), outcome(planId, 104, s2, { index: 2 })]);
  custodyPass(db, { terrain, now: new Date(plus(ON_DAY, 3)) });
  let view = custodyPlans(db, { now: new Date(plus(ON_DAY, 3)) });
  assert.equal(view.plans[0].sessions_done, 2);
  assert.equal(view.plans[0].next_session_from, plus(s2, 2));
  assert.deepEqual(db.prepare('SELECT what FROM rules_disagreement').pluck().all(), ['custody session outside its spacing']);
  push(db, outcome(planId, 104, s3, { index: 3 }));
  custodyPass(db, { terrain, now: new Date(plus(ON_DAY, 5)) });
  view = custodyPlans(db, { now: new Date(plus(ON_DAY, 5)) });
  assert.equal(view.plans[0].status, 'releasing');
  assert.equal(view.plans[0].release_at, plus(s3, 2));
  assert.equal(view.plans[0].hold, true);
  custodyPass(db, { terrain, now: new Date(plus(s3, 2.1)) });
  assert.deepEqual(db.prepare('SELECT outcome, at FROM custody_end').get(), { outcome: 'released', at: plus(s3, 2) });
  view = custodyPlans(db, { now: new Date(plus(s3, 2.1)) });
  assert.equal(view.plans[0].status, 'released');
  assert.equal(view.plans[0].hold, false);
  // Fourteen days on, a released plan is no longer served.
  assert.deepEqual(custodyPlans(db, { now: new Date(plus(s3, 20)) }).plans, []);
});

needsList('custody lapses after 14 days with a review session and nothing worked; days without reviews do not count', () => {
  const { db, dir } = store();
  const terrain = openCustodyTerrain(terrainFile(dir));
  setCustodyOn(db, '2027-01-11');
  push(db, review(104, ON_DAY, 3, 2).lines);
  custodyPass(db, { terrain, now: new Date(plus(ON_DAY, 0.1)) });
  // Other items reviewed on 13 later days, with a 30-day break in the middle.
  for (let d = 1; d <= 13; d++) push(db, review(101, plus(ON_DAY, d + (d > 6 ? 30 : 0)), 6, 7, { wrong: 'none' }).lines);
  custodyPass(db, { terrain, now: new Date(plus(ON_DAY, 44)) });
  assert.equal(custodyPlans(db, { now: new Date(plus(ON_DAY, 44)) }).plans[0].status, 'open');
  push(db, review(101, plus(ON_DAY, 45), 6, 7, { wrong: 'none' }).lines);
  custodyPass(db, { terrain, now: new Date(plus(ON_DAY, 45.1)) });
  assert.equal(db.prepare('SELECT outcome FROM custody_end WHERE subject_id = 104').pluck().get(), 'lapsed');
});

needsList('an ordinary review of a custody-arm item during custody is recorded as custody cost', () => {
  const { db, dir } = store();
  const terrain = openCustodyTerrain(terrainFile(dir));
  setCustodyOn(db, '2027-01-11');
  push(db, review(104, ON_DAY, 3, 2).lines);
  push(db, review(104, plus(ON_DAY, 0.3), 2, 3, { wrong: 'none' }).lines);
  custodyPass(db, { terrain, now: new Date(plus(ON_DAY, 0.4)) });
  assert.equal(custodyStatus(db).reviews_during_custody, 1);
});

needsList('the pass is idempotent: a second run over the same events changes nothing', () => {
  const { db, dir } = store();
  const terrain = openCustodyTerrain(terrainFile(dir));
  setCustodyOn(db, '2027-01-11');
  push(db, review(104, ON_DAY, 3, 2).lines);
  const now = new Date(plus(ON_DAY, 0.1));
  custodyPass(db, { terrain, now });
  const before = JSON.stringify(db.prepare('SELECT * FROM custody_entry').all());
  assert.equal(custodyPass(db, { terrain, now }).events, 0);
  assert.equal(JSON.stringify(db.prepare('SELECT * FROM custody_entry').all()), before);
});

needsList('a sync-only fall takes its side from the statistics; one a captured review explains does not enter', () => {
  const { db, dir } = store();
  const terrain = openCustodyTerrain(terrainFile(dir));
  setCustodyOn(db, '2027-01-11');
  push(db, review(104, ON_DAY, 3, 2).lines);                                   // captured fall
  const stats = db.prepare(`INSERT OR REPLACE INTO lifetime_ref (subject_id, meaning_correct, meaning_incorrect, meaning_current_streak,
    meaning_max_streak, reading_correct, reading_incorrect, reading_current_streak, reading_max_streak, hidden) VALUES (?, 5, ?, 0, 3, 5, ?, 0, 3, 0)`);
  stats.run(106, 3, 2);                                                        // after the sync: meaning went 2 -> 3
  const drop = db.prepare(`INSERT INTO stage_drop (subject_id, from_stage, to_stage, seen_at, meaning_incorrect_before, reading_incorrect_before)
                           VALUES (?, ?, ?, ?, ?, ?)`);
  drop.run(104, 3, 2, plus(ON_DAY, 0.5), null, null);                          // the sync sees the captured fall
  drop.run(106, 4, 1, plus(ON_DAY, 0.5), 2, 2);                                // a fall answered elsewhere
  const done = custodyPass(db, { terrain, now: new Date(plus(ON_DAY, 0.6)) });
  assert.equal(done.drops, 2);
  const rows = db.prepare('SELECT subject_id, cause_encounter_id AS encounter_id, axes FROM custody_entry ORDER BY entry_no').all();
  assert.deepEqual(rows.map((r) => r.subject_id), [104, 106]);
  assert.equal(rows[1].encounter_id, 'sync-drop:2');
  assert.deepEqual(JSON.parse(rows[1].axes), ['meaning']);
  assert.deepEqual(db.prepare('SELECT settled FROM stage_drop ORDER BY id').pluck().all(), ['explained', 'entered']);
  assert.equal(db.prepare('SELECT COUNT(*) FROM custody_trigger WHERE subject_id = 104').pluck().get(), 1);
  assert.equal(custodyPass(db, { terrain, now: new Date(plus(ON_DAY, 0.7)) }).drops, undefined);
});

needsList('a sync-only fall the statistics cannot place waits: for the phone\'s review, else 7 days and skipped', () => {
  const { db, dir } = store();
  const terrain = openCustodyTerrain(terrainFile(dir));
  setCustodyOn(db, '2027-01-11');
  const drop = db.prepare(`INSERT INTO stage_drop (subject_id, from_stage, to_stage, seen_at, meaning_incorrect_before, reading_incorrect_before)
                           VALUES (?, ?, ?, ?, NULL, NULL)`);
  drop.run(104, 3, 2, ON_DAY);
  drop.run(105, 3, 1, ON_DAY);
  let done = custodyPass(db, { terrain, now: new Date(plus(ON_DAY, 1)) });
  assert.equal(done.drops_waiting, 2);
  assert.equal(db.prepare('SELECT COUNT(*) FROM custody_entry').pluck().get(), 0);
  assert.deepEqual(custodyStatus(db).sync_drops, { waiting: 2 });
  // The phone's review of 104 turns up late, from before the sync: it enters on its own side.
  push(db, review(104, plus(ON_DAY, -0.2), 3, 2, { wrong: 'reading' }).lines);
  done = custodyPass(db, { terrain, now: new Date(plus(ON_DAY, 2)) });
  assert.equal(done.drops, 1);
  assert.deepEqual(JSON.parse(db.prepare('SELECT axes FROM custody_entry WHERE subject_id = 104').pluck().get()), ['reading']);
  assert.equal(db.prepare('SELECT COUNT(*) FROM custody_entry WHERE subject_id = 105').pluck().get(), 0);
  // Nothing comes for 105: after 7 days it is logged and skipped.
  done = custodyPass(db, { terrain, now: new Date(plus(ON_DAY, 7.1)) });
  assert.equal(done.drops, 1);
  assert.equal(db.prepare('SELECT COUNT(*) FROM custody_entry WHERE subject_id = 105').pluck().get(), 0);
  assert.deepEqual(custodyStatus(db).sync_drops, { explained: 1, 'skipped, sides unknown': 1 });
});

needsList('a custody plan the phone made, then a done outcome on it, is logged and never stops the pass', () => {
  const { db, dir } = store();
  const terrain = openCustodyTerrain(terrainFile(dir));
  setCustodyOn(db, '2027-01-11');
  const planId = uuid();
  push(db, [JSON.stringify({ v: 1, id: uuid(), ts: ON_DAY, device: 'phone', producer: 'tsurukame', kind: 'plan-item', plan_id: planId,
    subject_id: 104, track: 'custody', arm: 'custody', axes: ['meaning'], made_by: 'phone', rules_version: 'leech_rules_v1' }),
  outcome(planId, 104, plus(ON_DAY, 0.1))]);
  push(db, review(105, plus(ON_DAY, 0.2), 3, 2).lines);
  const done = custodyPass(db, { terrain, now: new Date(plus(ON_DAY, 0.3)) });
  assert.equal(done.faults, undefined);
  assert.equal(db.prepare('SELECT COUNT(*) FROM custody_entry WHERE subject_id = 105').pluck().get(), 1);
  assert.ok(custodyStatus(db).disagreements['custody session on a plan with no custody entry']);
});

needsList('an event the pass cannot handle is set aside and shown, and the pass carries on', () => {
  const { db, dir } = store();
  const terrain = openCustodyTerrain(terrainFile(dir));
  setCustodyOn(db, '2027-01-11');
  push(db, review(104, ON_DAY, 3, 2).lines);
  push(db, review(105, plus(ON_DAY, 0.1), 3, 2).lines);
  db.prepare("UPDATE events SET line = '{not json' WHERE rowid = (SELECT MIN(rowid) FROM events WHERE kind = 'encounter')").run();
  const done = custodyPass(db, { terrain, now: new Date(plus(ON_DAY, 0.3)) });
  assert.equal(done.faults, 1);
  assert.equal(db.prepare('SELECT COUNT(*) FROM custody_entry WHERE subject_id = 105').pluck().get(), 1);
  const status = custodyStatus(db);
  assert.equal(status.faults, 1);
  assert.equal(status.last_fault.source, 'event');
  assert.equal(custodyPass(db, { terrain, now: new Date(plus(ON_DAY, 0.4)) }).faults, undefined);
});

needsList('a sync-only fall says when it did not enter, and dates itself by the statistic', () => {
  const { db, dir } = store();
  const terrain = openCustodyTerrain(terrainFile(dir));
  db.prepare(`INSERT INTO lifetime_ref (subject_id, meaning_correct, meaning_incorrect, meaning_current_streak, meaning_max_streak,
    reading_correct, reading_incorrect, reading_current_streak, reading_max_streak, hidden, updated_at)
    VALUES (106, 5, 3, 0, 3, 5, 2, 0, 3, 0, '2027-01-10T12:00:00.000000Z')`).run();   // 22:00 on 10 Jan in Brisbane
  const drop = db.prepare(`INSERT INTO stage_drop (subject_id, from_stage, to_stage, seen_at, meaning_incorrect_before, reading_incorrect_before)
                           VALUES (?, ?, ?, ?, ?, ?)`);
  drop.run(106, 4, 1, '2027-01-11T01:00:00.000Z', 2, 2);
  custodyPass(db, { terrain, now: new Date('2027-01-11T02:00:00Z') });
  assert.equal(db.prepare('SELECT settled FROM stage_drop').pluck().get(), 'not entered: switch off');
  setCustodyOn(db, '2027-01-11');
  drop.run(106, 4, 1, '2027-01-11T03:00:00.000Z', 2, 2);
  custodyPass(db, { terrain, now: new Date('2027-01-11T04:00:00Z') });
  assert.equal(db.prepare('SELECT settled FROM stage_drop WHERE id = 2').pluck().get(), 'not entered: before the start day');
  assert.equal(db.prepare('SELECT COUNT(*) FROM custody_entry').pluck().get(), 0);
});

needsList('a fault while entering blocks the pass instead of skipping the trigger', () => {
  const { db, dir } = store();
  const terrain = openCustodyTerrain(terrainFile(dir));
  setCustodyOn(db, '2027-01-11');
  push(db, review(104, ON_DAY, 3, 2).lines);
  const bad = custodyPass(db, { terrain, now: new Date(plus(ON_DAY, 0.1)), allocationFile: path.join(dir, 'missing.json') });
  assert.match(bad.blocked, /could not enter subject 104/);
  assert.equal(bad.faults, undefined);
  assert.equal(db.prepare('SELECT COUNT(*) FROM custody_entry').pluck().get(), 0);
  custodyPass(db, { terrain, now: new Date(plus(ON_DAY, 0.2)) });
  assert.equal(db.prepare('SELECT COUNT(*) FROM custody_entry WHERE subject_id = 104').pluck().get(), 1);
});

test('D26 uses the review\'s created_at as the miss instant, as the phone does', () => {
  const { db } = store();
  const r = review(106, '2027-01-11T23:59:59.900Z', 6, 5);
  const created = '2027-01-11T23:59:59Z';
  r.enc.created_at = created; r.res.created_at = created;
  push(db, [JSON.stringify({ ...r.enc, ts: '2027-01-12T00:00:00.400Z' }), JSON.stringify(r.res)]);
  custodyPass(db, { terrain: null, now: new Date('2027-01-12T01:00:00Z') });
  const m = db.prepare('SELECT holdout_arm, opens_at FROM miss_track').get();
  assert.ok(m, 'a first failure is tracked');
  assert.equal(m.holdout_arm, holdoutArm({ subject_id: 106, miss_at: '2027-01-11T23:59:59.000Z' }).arm);
});

needsList('a practice answer never makes a confusion link', () => {
  const { db, dir } = store();
  const terrain = openCustodyTerrain(terrainFile(dir));
  setCustodyOn(db, '2027-01-11');
  db.prepare(`INSERT INTO wrong_answer (attempt_id, day, producer, subject_id, axis, context, marked, text)
              VALUES ('p1', '2027-01-12', 'tsurukame', 105, 'meaning', 'practice', 0, 'injustice')`).run();   // 罪 practised, answered with 非's meaning
  push(db, review(105, ON_DAY, 3, 2).lines);
  push(db, review(104, plus(ON_DAY, 0.01), 3, 2).lines);
  custodyPass(db, { terrain, now: new Date(plus(ON_DAY, 0.1)) });
  assert.deepEqual(JSON.parse(db.prepare('SELECT linked FROM custody_entry WHERE subject_id = 104').pluck().get()), []);
});

needsList('an entered item\'s wrong answers count for links only up to the day it entered', () => {
  const { db, dir } = store();
  const terrain = openCustodyTerrain(terrainFile(dir));
  setCustodyOn(db, '2027-01-11');
  push(db, review(105, ON_DAY, 3, 2).lines);
  custodyPass(db, { terrain, now: new Date(plus(ON_DAY, 0.1)) });
  db.prepare(`INSERT INTO wrong_answer (attempt_id, day, producer, subject_id, axis, context, marked, text)
              VALUES ('n1', '2027-01-20', 'tsurukame', 105, 'meaning', 'normal', 0, 'injustice')`).run();   // after 罪 entered
  push(db, review(104, plus(ON_DAY, 10), 3, 2).lines);
  custodyPass(db, { terrain, now: new Date(plus(ON_DAY, 10.1)) });
  assert.deepEqual(JSON.parse(db.prepare('SELECT linked FROM custody_entry WHERE subject_id = 104').pluck().get()), []);
});

needsList('entry closes at the cap', () => {
  const { db, dir } = store();
  const terrain = openCustodyTerrain(terrainFile(dir));
  setCustodyOn(db, '2027-01-11');
  db.prepare("INSERT INTO meta (key, value) VALUES ('custody_bound_at', ?)").run(ON_DAY);
  const ins = db.prepare(`INSERT INTO custody_entry (subject_id, entry_no, entered_at, recorded_at, stratum, slot, arm, cluster, linked, conflict, axes, rules_version, terrain_version)
                          VALUES (?, ?, ?, ?, 'other', ?, 'control', ?, '[]', 0, '[]', 'leech_rules_v1', ?)`);
  for (let i = 1; i <= 299; i++) ins.run(10000 + i, i, ON_DAY, ON_DAY, i - 1, i, CUSTODY_TERRAIN_VERSION);
  push(db, review(104, plus(ON_DAY, 1), 3, 2).lines);
  push(db, review(105, plus(ON_DAY, 1.1), 3, 2).lines);
  custodyPass(db, { terrain, now: new Date(plus(ON_DAY, 2)) });
  assert.equal(db.prepare('SELECT COUNT(*) FROM custody_entry').pluck().get(), 300);
  assert.equal(db.prepare('SELECT why FROM custody_trigger WHERE subject_id = 105').pluck().get(), 'entry closed');
  assert.ok(custodyStatus(db).closed_at);
});

test('GET /v1/plan serves the plans to a push token, and to nothing else', async () => {
  const { createReceiver } = await import('../src/serve.js');
  const { TokenStore } = await import('../src/tokens.js');
  const { db, dir } = store();
  const tokens = new TokenStore(dir);
  const push_ = tokens.create('phone').token;
  const read = tokens.create('sumi', { scope: 'read' }).token;
  const start = async (options) => {
    const server = createReceiver({ db, dataDir: dir, tokens, ...options });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const get = (token) => fetch(`http://127.0.0.1:${server.address().port}/v1/plan`, { headers: { authorization: `Bearer ${token}` } });
    return { get, close: () => new Promise((resolve) => server.close(resolve)) };
  };
  const without = await start({});
  assert.equal((await without.get(push_)).status, 503);
  await without.close();
  const withPlans = await start({ plans: () => custodyPlans(db) });
  assert.equal((await withPlans.get(read)).status, 401);
  const res = await withPlans.get(push_);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.rules_version, 'leech_rules_v1');
  assert.deepEqual(body.plans, []);
  await withPlans.close();
});
