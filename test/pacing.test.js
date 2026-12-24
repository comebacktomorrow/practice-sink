import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { openDatabase } from '../src/db.js';
import { importLines } from '../src/ingest.js';
import { createPacingFeed, nextMidnight, pacingBacktest, pacingState, sinkPacing } from '../src/pacing.js';
import { pacingRates } from '../src/pacingrules.js';
import { createReceiver } from '../src/serve.js';
import { TokenStore } from '../src/tokens.js';

// The sink's side of the pacing rules (src/pacing.js): the state from the store, the fallback
// feed, the recompute beside the phone's `pacing` event, and the back-test.
let n = 0;
const uuid = () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
const ev = (kind, ts, body) => ({ id: uuid(), v: 1, ts, device: 'd', producer: 'tsurukame', kind, ...body });
const H = 3600e3;
const NOW = Date.parse('2026-12-22T00:30:00Z'); // 10:30 in Brisbane

// One review: an encounter and its result, `hoursAgo` before NOW.
function review(subject, hoursAgo, before, after, availableInHours) {
  const at = new Date(NOW - hoursAgo * H).toISOString();
  return [
    ev('encounter', at, { subject_id: subject, assignment_id: subject + 1000, created_at: at, srs_stage_before: before, is_lesson: false }),
    ev('encounter-result', at, { subject_id: subject, assignment_id: subject + 1000, created_at: at, status: 'submitted',
      after: { srs_stage: after, available_at: new Date(NOW - hoursAgo * H + availableInHours * H).toISOString() } }),
  ];
}
function lesson(subject, hoursAgo) {
  const at = new Date(NOW - hoursAgo * H).toISOString();
  return [ev('encounter-result', at, { subject_id: subject, assignment_id: subject + 1000, created_at: at, status: 'lesson_started',
    after: { srs_stage: 1, available_at: new Date(NOW - hoursAgo * H + 4 * H).toISOString() } })];
}

function setup(events, { learnt = [], life = [] } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sink-pacing-'));
  const db = openDatabase(path.join(dir, 'sink.sqlite'), { tz: 'Australia/Brisbane' });
  importLines(db, events.map((e) => JSON.stringify(e)).join('\n'), { source: 'fixture', name: 'fixture', now: new Date(NOW) });
  const add = db.prepare('INSERT INTO learnt_ref (subject_id, started_at, srs_stage, passed_at) VALUES (?, ?, ?, ?)');
  for (const [id, stage, passed] of learnt) add.run(id, '2026-09-01T00:00:00Z', stage, passed);
  const lt = db.prepare(`INSERT INTO lifetime_ref (subject_id, meaning_correct, meaning_incorrect, meaning_current_streak, meaning_max_streak,
    reading_correct, reading_incorrect, reading_current_streak, reading_max_streak, hidden, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`);
  for (const [id, mi, cur, mx] of life) lt.run(id, 10, mi, cur, mx, 10, 0, 5, 5, '2026-12-01T00:00:00Z');
  return { db, dir };
}

test('next local midnight in Brisbane', () => {
  assert.equal(new Date(nextMidnight(NOW, 'Australia/Brisbane')).toISOString(), '2026-12-22T14:00:00.000Z');
});

test('the state from the store: reviews, due times, groups and today\'s lessons', () => {
  // 1: new, at Apprentice 2. 2: passed, a leech (12 wrong, streak 1). 3: passed, not a leech.
  const events = [...review(1, 30, 1, 2, 8), ...review(2, 50, 5, 3, 23), ...review(3, 20, 6, 7, 719),
    ...review(2, 5, 3, 4, 47), ...lesson(4, 2), ...lesson(5, 26)];
  const { db } = setup(events, {
    learnt: [[1, 2, null], [2, 4, '2026-10-01T00:00:00Z'], [3, 7, '2026-10-01T00:00:00Z'], [4, 1, null], [5, 1, null]],
    life: [[2, 12, 1, 2], [3, 0, 8, 8]],
  });
  const s = pacingState(db, { now: NOW });
  assert.equal(s.day, '2026-12-22');
  assert.equal(s.done, 1);                // lesson 4 today; lesson 5 was yesterday
  assert.equal(s.apprentice, 4);
  assert.equal(s.reviews_in_window, 4);
  const byStage = Object.fromEntries(s.items.map((i) => [i.stage, i]));
  assert.equal(byStage[7].group, 'other');
  assert.equal(byStage[4].group, 'leech');
  assert.equal(byStage[4].due, NOW - 5 * H + 47 * H);
  // The second review of item 2 (at Apprentice 3) was due when the first said: 50 - 23 = 27 hours
  // ago, done 22 hours late. No Guru review has a due time, so Guru borrows Apprentice's.
  assert.deepEqual(s.delays.apprentice, [[22, 1]]);
  assert.deepEqual(s.delays.guru_up, [[22, 1]]);
  const same = pacingRates({ now: NOW, lessons: [NOW - 2 * H, NOW - 26 * H], reviews: [
    { at: NOW - 50 * H, stage_before: 5, stage_after: 3, passed_at: Date.parse('2026-10-01T00:00:00Z'), leech: true, due_before: null },
    { at: NOW - 30 * H, stage_before: 1, stage_after: 2, passed_at: null, leech: false, due_before: null },
    { at: NOW - 20 * H, stage_before: 6, stage_after: 7, passed_at: Date.parse('2026-10-01T00:00:00Z'), leech: false, due_before: null },
    { at: NOW - 5 * H, stage_before: 3, stage_after: 4, passed_at: Date.parse('2026-10-01T00:00:00Z'), leech: true, due_before: NOW - 27 * H }] });
  assert.deepEqual(s.rates, same.rates);
  assert.equal(s.lesson_hour_utc, same.lesson_hour_utc);
});

test('the recompute sits beside the phone\'s pacing event, with the phone\'s limits', () => {
  const events = [...review(1, 30, 1, 2, 8), ev('pacing', new Date(NOW - H).toISOString(), {
    rules_version: 'pacing_rules_v1', day: '2026-12-22', n: 999, p_apprentice: 999, p_reviews: 999, binding: 'apprentice',
    binding_day: 3, done: 0, days: 84, apprentice_limit: 75, review_target: 130, reviews_in_window: 1, rates_source: 'sink' })];
  const { db } = setup(events, { learnt: [[1, 2, null]] });
  const r = sinkPacing(db, { now: NOW });
  assert.equal(r.apprentice_limit, 75);
  assert.equal(r.review_target, 130);
  assert.equal(r.phone.length, 1);
  assert.equal(typeof r.sink.n, 'number');
  assert.equal(r.agrees, false);
  assert.equal(sinkPacing(db, { now: NOW, apprenticeLimit: null, reviewTarget: null }).sink.n, null);
});

test('GET /v1/pacing: the rates for push tokens, with an ETag', async () => {
  const { db, dir } = setup([...review(1, 30, 1, 2, 8)], { learnt: [[1, 2, null]] });
  const feed = createPacingFeed({ db, now: () => NOW });
  const body = JSON.parse(feed().text);
  assert.equal(body.version, 'pacing_rules_v1');
  assert.equal(body.reviews_in_window, 1);
  assert.deepEqual(Object.keys(body.rates), ['1', '2', '3', '4', '5', '6', '7', '8']);
  const tokens = new TokenStore(dir);
  const push = tokens.create('phone').token;
  const read = tokens.create('sumi', { scope: 'read' }).token;
  const server = createReceiver({ db, dataDir: dir, tokens, pacing: feed });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}/v1/pacing`;
  try {
    const ok = await fetch(url, { headers: { authorization: `Bearer ${push}` } });
    assert.equal(ok.status, 200);
    assert.equal((await ok.json()).version, 'pacing_rules_v1');
    const again = await fetch(url, { headers: { authorization: `Bearer ${push}`, 'if-none-match': ok.headers.get('etag') } });
    assert.equal(again.status, 304);
    assert.equal((await fetch(url, { headers: { authorization: `Bearer ${read}` } })).status, 401);
  } finally {
    server.close();
  }
});

test('the back-test runs the snapshot forward against what happened', () => {
  const early = [...review(1, 30, 1, 2, 8)];
  const { db: snap } = setup(early, { learnt: [[1, 2, null]] });
  // Later: item 1 reviewed today and tomorrow, a lesson tomorrow, and a review the day after, which
  // only marks how far the live store reaches (one whole day after today).
  const later = [...early, ...review(1, -8, 2, 3, 23), ...review(1, -31, 3, 4, 47), ...lesson(6, -30), ...review(1, -60, 4, 5, 167)];
  const { db: live } = setup(later, { learnt: [[1, 4, null], [6, 1, null]] });
  const r = pacingBacktest(snap, live, { at: NOW, days: 5 });
  assert.equal(r.days, 1);
  assert.equal(r.lessons_today, 0);
  assert.equal(r.pace, 1);
  assert.equal(r.rows.length, 2);
  assert.equal(r.rows[0].reviews.actual, 1);
  assert.equal(r.rows[1].reviews.actual, 1);
  assert.equal(r.rows[1].apprentice.actual, 2);
  assert.equal(r.total_reviews.actual, 2);
});
