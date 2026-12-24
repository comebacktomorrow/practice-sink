import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import Database from 'better-sqlite3';
import { openDatabase } from '../src/db.js';
import { waniKaniClient } from '../src/wanikani.js';
import { referenceStatus, syncReference } from '../src/wkreference.js';

function sink() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sink-wkref-'));
  const db = openDatabase(path.join(dir, 'sink.sqlite'), { tz: 'Australia/Brisbane' });
  // As the 2026-09-20 cache left them: 塩素 unknown, 倒 started.
  db.prepare("INSERT INTO subject_ref VALUES (21370, '倒', 'kanji', 40)").run();
  db.prepare("INSERT INTO learnt_ref (subject_id, started_at) VALUES (21370, '2025-01-01T00:00:00.000Z')").run();
  db.prepare("INSERT INTO learnt_ref (subject_id, started_at) VALUES (4000, '2025-01-01T00:00:00.000Z')").run();
  return db;
}

/** A fake API: the account, and each collection's answer for (since, extra). */
function fakeApi({ subscription, subjects, assignments, statistics = () => ({ records: [], updatedAt: null }), calls = [] }) {
  return {
    async user() { return { username: 'x', level: 23, subscription }; },
    async changed(name, since, extra) {
      calls.push([name, since, extra]);
      return { subjects, assignments, review_statistics: statistics }[name](since);
    },
  };
}
const LIFETIME = { type: 'lifetime', active: true, max_level_granted: 60 };
const subject = (id, characters, object, level, hidden = null) => ({ id, object, data: { characters, level, hidden_at: hidden } });
const assignment = (subjectId, startedAt, extra = {}) => ({ id: subjectId + 100000, object: 'assignment', data: { subject_id: subjectId, started_at: startedAt, ...extra } });

test('the first sync replaces the started list, names new subjects, and keeps the watermarks', async () => {
  const db = sink();
  const calls = [];
  const api = fakeApi({
    subscription: LIFETIME, calls,
    subjects: () => ({ records: [subject(22990, '塩素', 'vocabulary', 42), subject(22970, null, 'radical', 5),
      subject(8000, '昌', 'kanji', 45, '2026-07-01T00:00:00Z')], updatedAt: '2026-09-24T14:16:14.085605Z' }),
    assignments: () => ({ records: [assignment(21370, '2025-02-01T00:00:00.000000Z'), assignment(22560, '2026-09-26T00:18:00.000000Z'),
      assignment(5000, null)], updatedAt: '2026-09-27T01:51:00.000000Z' }),
  });
  const r = await syncReference(db, api, { now: () => new Date('2026-09-27T04:00:00Z') });
  assert.deepEqual(r, { full: true, levels: 60, subjects: 3, started: 2, removed: 0, lifetime: 0 });
  assert.deepEqual(calls, [['subjects', null, ''], ['assignments', null, ''], ['review_statistics', null, '']]);
  assert.deepEqual(db.prepare('SELECT subject_id FROM learnt_ref ORDER BY 1').pluck().all(), [21370, 22560], '4000 was only in the cache');
  assert.deepEqual({ ...db.prepare('SELECT * FROM subject_ref WHERE id = 22990').get() }, { id: 22990, characters: '塩素', type: 'vocabulary', level: 42 });
  assert.equal(db.prepare('SELECT characters FROM subject_ref WHERE id = 8000').pluck().get(), '昌', 'a hidden subject stays named');
  assert.deepEqual(referenceStatus(db), { subjects: 4, started: 2, lifetime: 0, synced: '2026-09-27T04:00:00.000Z' });

  // The next sync asks only for what changed, and a reset (started_at cleared) unlearns.
  calls.length = 0;
  const next = fakeApi({
    subscription: LIFETIME, calls,
    subjects: () => ({ records: [], updatedAt: null }),
    assignments: () => ({ records: [assignment(22560, null), assignment(22990, '2026-09-27T02:00:00.000000Z')], updatedAt: '2026-09-27T03:00:00.000000Z' }),
  });
  const r2 = await syncReference(db, next);
  assert.deepEqual(r2, { full: false, levels: 60, subjects: 0, started: 1, removed: 1, lifetime: 0 });
  assert.deepEqual(calls, [['subjects', '2026-09-24T14:16:14.085605Z', ''], ['assignments', '2026-09-27T01:51:00.000000Z', ''],
    ['review_statistics', null, '']]);
  assert.deepEqual(db.prepare('SELECT subject_id FROM learnt_ref ORDER BY 1').pluck().all(), [21370, 22990]);
});

test('a free account asks for levels 1 to 3 only, and a change of subscription fetches everything again', async () => {
  const db = sink();
  const calls = [];
  const empty = () => ({ records: [], updatedAt: '2026-09-27T00:00:00Z' });
  await syncReference(db, fakeApi({ subscription: LIFETIME, calls, subjects: empty, assignments: empty }));
  calls.length = 0;
  const r = await syncReference(db, fakeApi({ subscription: { type: 'free', active: false, max_level_granted: 3 }, calls,
    subjects: empty, assignments: empty }));
  assert.equal(r.full, true);
  assert.deepEqual(calls, [['subjects', null, 'levels=1,2,3'], ['assignments', null, 'levels=1,2,3'], ['review_statistics', null, '']]);
});

test('each started subject keeps its SRS stage and its passed and burned dates', async () => {
  const db = sink();
  const empty = () => ({ records: [], updatedAt: null });
  await syncReference(db, fakeApi({ subscription: LIFETIME, subjects: empty,
    assignments: () => ({ records: [
      assignment(21370, '2025-02-01T00:00:00Z', { srs_stage: 9, passed_at: '2025-02-06T00:00:00Z', burned_at: '2025-09-01T00:00:00Z' }),
      assignment(22560, '2026-09-26T00:18:00Z', { srs_stage: 1, passed_at: null, burned_at: null }),
    ], updatedAt: '2026-09-28T00:00:00Z' }) }));
  assert.deepEqual(db.prepare('SELECT subject_id, srs_stage, passed_at, burned_at FROM learnt_ref ORDER BY 1').all().map((r) => ({ ...r })), [
    { subject_id: 21370, srs_stage: 9, passed_at: '2025-02-06T00:00:00Z', burned_at: '2025-09-01T00:00:00Z' },
    { subject_id: 22560, srs_stage: 1, passed_at: null, burned_at: null },
  ]);
});

test('an older database gains the columns, and forgets the assignments watermark so they are filled', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sink-migrate-'));
  const file = path.join(dir, 'sink.sqlite');
  openDatabase(file, { tz: 'Australia/Brisbane' }).close();
  // Put it back in the shape it had before 2026-09-28: a two-column learnt_ref and a watermark.
  const old = new Database(file);
  old.exec(`DROP TABLE learnt_ref; CREATE TABLE learnt_ref (subject_id INTEGER PRIMARY KEY, started_at TEXT NOT NULL) STRICT;
    INSERT INTO learnt_ref VALUES (21370, '2025-01-01T00:00:00.000Z');
    INSERT OR REPLACE INTO meta (key, value) VALUES ('wk_assignments_updated_after', '2026-09-27T00:00:00Z');
    DROP TABLE lifetime_day; CREATE TABLE lifetime_day (day TEXT NOT NULL, subject_id INTEGER NOT NULL,
      meaning_correct INTEGER NOT NULL, meaning_incorrect INTEGER NOT NULL, reading_correct INTEGER NOT NULL,
      reading_incorrect INTEGER NOT NULL, PRIMARY KEY (day, subject_id)) STRICT;
    INSERT INTO lifetime_day VALUES ('2026-10-01', 21370, 30, 12, 28, 4);`);
  old.close();
  const db = openDatabase(file, { tz: 'Australia/Brisbane' });
  assert.deepEqual(db.prepare('PRAGMA table_info(learnt_ref)').all().map((c) => c.name),
    ['subject_id', 'started_at', 'srs_stage', 'passed_at', 'burned_at']);
  assert.equal(db.prepare('SELECT started_at FROM learnt_ref WHERE subject_id = 21370').pluck().get(), '2025-01-01T00:00:00.000Z', 'rows kept');
  // lifetime_day (before 2026-10-04) gains its streaks, empty on the days it already has.
  assert.deepEqual({ ...db.prepare('SELECT meaning_incorrect, meaning_current_streak, reading_max_streak FROM lifetime_day').get() },
    { meaning_incorrect: 12, meaning_current_streak: null, reading_max_streak: null });
  assert.equal(db.prepare("SELECT value FROM meta WHERE key = 'wk_assignments_updated_after'").pluck().get(), undefined);
  db.close();
  // Opening again changes nothing more.
  const again = openDatabase(file, { tz: 'Australia/Brisbane' });
  again.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('wk_assignments_updated_after', 'x')").run();
  again.close();
  assert.equal(openDatabase(file, { tz: 'Australia/Brisbane' }).prepare("SELECT value FROM meta WHERE key = 'wk_assignments_updated_after'").pluck().get(), 'x');
});

const stat = (subjectId, mc, mi, rc, ri, updated = '2026-09-28T01:00:00.000000Z') => ({
  id: subjectId + 200000, object: 'review_statistic', data_updated_at: updated,
  data: { subject_id: subjectId, meaning_correct: mc, meaning_incorrect: mi, meaning_current_streak: 2, meaning_max_streak: 9,
    reading_correct: rc, reading_incorrect: ri, reading_current_streak: 1, reading_max_streak: 7, percentage_correct: 80, hidden: false },
});

test('lifetime counts: kept per subject, snapshotted per local day, incremental, and within a free account\'s levels', async () => {
  const db = sink();
  db.prepare("INSERT INTO subject_ref VALUES (20400, '一', 'kanji', 1)").run();
  const calls = [];
  const empty = () => ({ records: [], updatedAt: null });
  // 2026-09-27T20:00Z is the 28th in Brisbane: the day is the sink's local day.
  const r = await syncReference(db, fakeApi({ subscription: LIFETIME, calls, subjects: empty, assignments: empty,
    statistics: () => ({ records: [stat(21370, 30, 12, 28, 4), stat(20400, 50, 1, 49, 0)], updatedAt: '2026-09-28T01:00:00.000000Z' }) }),
  { now: () => new Date('2026-09-27T20:00:00Z') });
  assert.equal(r.lifetime, 2);
  assert.deepEqual({ ...db.prepare('SELECT meaning_incorrect, reading_incorrect, meaning_max_streak, hidden FROM lifetime_ref WHERE subject_id = 21370').get() },
    { meaning_incorrect: 12, reading_incorrect: 4, meaning_max_streak: 9, hidden: 0 });
  assert.deepEqual(db.prepare('SELECT day, subject_id FROM lifetime_day ORDER BY subject_id').all().map((x) => [x.day, x.subject_id]),
    [['2026-09-28', 20400], ['2026-09-28', 21370]]);
  // The day's streaks too, so a leech score can be followed over time.
  assert.deepEqual({ ...db.prepare('SELECT meaning_current_streak, meaning_max_streak, reading_current_streak, reading_max_streak FROM lifetime_day WHERE subject_id = 21370').get() },
    { meaning_current_streak: 2, meaning_max_streak: 9, reading_current_streak: 1, reading_max_streak: 7 });

  // The next day, only what changed comes back, from the watermark, and is added to that day.
  calls.length = 0;
  await syncReference(db, fakeApi({ subscription: LIFETIME, calls, subjects: empty, assignments: empty,
    statistics: () => ({ records: [stat(21370, 30, 13, 29, 4)], updatedAt: '2026-09-29T01:00:00.000000Z' }) }),
  { now: () => new Date('2026-09-28T20:00:00Z') });
  assert.deepEqual(calls[2], ['review_statistics', '2026-09-28T01:00:00.000000Z', '']);
  assert.equal(db.prepare('SELECT meaning_incorrect FROM lifetime_ref WHERE subject_id = 21370').pluck().get(), 13);
  assert.deepEqual(db.prepare('SELECT day, meaning_incorrect FROM lifetime_day WHERE subject_id = 21370 ORDER BY day').all().map((x) => [x.day, x.meaning_incorrect]),
    [['2026-09-28', 12], ['2026-09-29', 13]]);

  // A free account: everything again, and only subjects at levels 1 to 3 kept (倒 is level 40 here).
  await syncReference(db, fakeApi({ subscription: { type: 'free', active: false, max_level_granted: 3 }, subjects: empty, assignments: empty,
    statistics: () => ({ records: [stat(21370, 30, 13, 29, 4), stat(20400, 50, 1, 49, 0)], updatedAt: '2026-09-29T02:00:00.000000Z' }) }));
  assert.deepEqual(db.prepare('SELECT subject_id FROM lifetime_ref').pluck().all(), [20400]);
});

test('collections are fetched whole, unconditionally, and never kept in the response cache', async () => {
  const seen = [];
  const cache = new Map();
  const fetchImpl = async (url, init) => {
    seen.push({ url, conditional: 'if-none-match' in init.headers });
    const second = url.includes('page_after_id');
    return new Response(JSON.stringify({
      data_updated_at: '2026-09-24T14:16:14Z',
      data: [{ id: second ? 2 : 1, object: 'kanji', data: { characters: second ? '二' : '一', meaning_mnemonic: 'prose' } }],
      pages: { next_url: second ? null : 'https://api.wanikani.com/v2/subjects?page_after_id=1' },
    }), { headers: { etag: 'W/"x"' } });
  };
  const api = waniKaniClient('0f1e2d3c-4b5a-4968-8776-a5b4c3d2e1f0', { fetchImpl, cache });
  const r = await api.changed('subjects', null, 'levels=1,2,3');
  assert.deepEqual(r.records.map((s) => s.id), [1, 2]);
  assert.equal(r.updatedAt, '2026-09-24T14:16:14Z');
  assert.equal(seen[0].url, 'https://api.wanikani.com/v2/subjects?levels=1,2,3');
  assert.deepEqual(seen.map((s) => s.conditional), [false, false]);
  assert.equal(cache.size, 0, 'no subject body, and so no mnemonic, is cached');
});

test('a passed item whose stage drops to Apprentice 1 or 2 in a sync is recorded for custody', async () => {
  const db = sink();
  const empty = () => ({ records: [], updatedAt: null });
  db.prepare("UPDATE learnt_ref SET srs_stage = 5, passed_at = '2025-02-06T00:00:00Z' WHERE subject_id = 21370").run();
  db.prepare("INSERT INTO learnt_ref (subject_id, started_at, srs_stage, passed_at) VALUES (1111, '2025-01-01T00:00:00Z', 6, '2025-02-06T00:00:00Z')").run();
  db.prepare("INSERT INTO learnt_ref (subject_id, started_at, srs_stage, passed_at) VALUES (1112, '2025-01-01T00:00:00Z', 9, '2025-02-06T00:00:00Z')").run();
  db.prepare(`INSERT INTO lifetime_ref (subject_id, meaning_correct, meaning_incorrect, meaning_current_streak, meaning_max_streak,
    reading_correct, reading_incorrect, reading_current_streak, reading_max_streak, hidden) VALUES (21370, 9, 4, 3, 5, 9, 1, 3, 5, 0)`).run();
  await syncReference(db, fakeApi({ subscription: LIFETIME, subjects: empty,
    assignments: () => ({ records: [
      assignment(21370, '2025-01-01T00:00:00Z', { srs_stage: 2, passed_at: '2025-02-06T00:00:00Z' }),
      assignment(1111, '2025-01-01T00:00:00Z', { srs_stage: 3, passed_at: '2025-02-06T00:00:00Z' }),
      assignment(4000, '2025-01-01T00:00:00Z', { srs_stage: 1, passed_at: null }),
      assignment(1112, '2025-01-01T00:00:00Z', { srs_stage: 1, passed_at: '2025-02-06T00:00:00Z' }),   // resurrected: not a fall
    ], updatedAt: '2026-12-01T00:00:00Z' }) }), { now: () => new Date('2026-12-01T01:00:00Z') });
  assert.deepEqual(db.prepare(`SELECT subject_id, from_stage, to_stage, seen_at, meaning_incorrect_before, reading_incorrect_before
                               FROM stage_drop`).all().map((r) => ({ ...r })), [
    { subject_id: 21370, from_stage: 5, to_stage: 2, seen_at: '2026-12-01T01:00:00.000Z', meaning_incorrect_before: 4, reading_incorrect_before: 1 },
  ]);
});
