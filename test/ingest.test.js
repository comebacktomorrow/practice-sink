import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { openDatabase, ROLLUP_TABLES } from '../src/db.js';
import { importLines, rebuildIfStale, rebuildRollups } from '../src/ingest.js';
import { lessons, residual, wrongMost } from '../src/reports.js';

const TZ = 'Australia/Brisbane';
const here = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE = fs.readFileSync(path.join(here, 'fixtures', 'tsurukame-synthetic.jsonl'), 'utf8');
const fixtureLines = FIXTURE.trim().split('\n');

function freshDb(tz = TZ) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sink-test-'));
  const file = path.join(dir, 'sink.sqlite');
  return { db: openDatabase(file, { tz }), file };
}

function rollups(db) {
  const out = {};
  for (const table of ROLLUP_TABLES) {
    const cols = db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
    out[table] = db.prepare(`SELECT * FROM ${table} ORDER BY ${cols.join(', ')}`).all();
  }
  return out;
}

const load = (db, text, source = 'fixture') => importLines(db, text, { source, name: source });

test('the contract fixture imports whole', () => {
  const { db } = freshDb();
  const c = load(db, FIXTURE);
  assert.deepEqual(c, {
    lines: 40, inserted: 40, duplicates: 0, conflicts: 0, rejected: 0, unrolled: 0, legacy_shape: 0,
    // The fixture's one reflection made with a label on screen, checked against its answer.
    labels: { agree: 1, disagree: 0, waiting: 0, other_version: 0 },
  });
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM events').get().n, 40);
});

test('importing the same file twice changes nothing', () => {
  const { db } = freshDb();
  load(db, FIXTURE);
  const before = rollups(db);
  const c = load(db, FIXTURE);
  assert.deepEqual(c, {
    lines: 40, inserted: 0, duplicates: 40, conflicts: 0, rejected: 0, unrolled: 0, legacy_shape: 0,
    labels: { agree: 0, disagree: 0, waiting: 0, other_version: 0 },
  });
  assert.deepEqual(rollups(db), before);
});

test('the same event with its keys in another order is a duplicate, not a conflict', () => {
  const { db } = freshDb();
  load(db, FIXTURE);
  const e = JSON.parse(fixtureLines[1]);
  const reordered = JSON.stringify(Object.fromEntries(Object.entries(e).reverse()));
  assert.deepEqual(load(db, reordered, 'reordered'), {
    lines: 1, inserted: 0, duplicates: 1, conflicts: 0, rejected: 0, unrolled: 0, legacy_shape: 0,
    labels: { agree: 0, disagree: 0, waiting: 0, other_version: 0 },
  });
});

test('the same id with different content is recorded and never overwrites', () => {
  const { db } = freshDb();
  load(db, FIXTURE);
  const e = JSON.parse(fixtureLines[1]);
  const original = db.prepare('SELECT line FROM events WHERE id = ?').get(e.id).line;
  const changed = JSON.stringify({ ...e, raw_text: 'changed' });
  const c = load(db, changed, 'changed');
  assert.equal(c.conflicts, 1);
  assert.equal(db.prepare('SELECT line FROM events WHERE id = ?').get(e.id).line, original);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM conflicts').get().n, 1);
});

test('an answer the rollups cannot read is stored, and counted so the change is visible', () => {
  const { db } = freshDb();
  const e = JSON.parse(fixtureLines[1]);
  delete e.is_correct;
  const c = load(db, JSON.stringify(e), 'drifted');
  assert.equal(c.inserted, 1);
  assert.equal(c.unrolled, 1);
});

test('bad lines are kept as rejects; good lines beside them still import', () => {
  const { db } = freshDb();
  const text = [
    fixtureLines[0],
    'not json',
    JSON.stringify({ v: 1, id: 'NOT-A-UUID', ts: '2026-09-23T00:00:00.000Z', device: 'd', producer: 'p', kind: 'k' }),
    JSON.stringify({ v: 1, id: '00000000-0000-4000-8000-00000000ffff', ts: '2026-09-23T00:00:00', device: 'd', producer: 'p', kind: 'k' }),
    fixtureLines[1],
  ].join('\n');
  const c = load(db, text, 'mixed');
  assert.equal(c.inserted, 2);
  assert.equal(c.rejected, 3);
  const reasons = db.prepare('SELECT line_no, reason FROM rejects ORDER BY line_no').all();
  assert.deepEqual(reasons.map((r) => r.line_no), [2, 3, 4]);
  assert.match(reasons[2].reason, /zone/);
});

test('a line that looks like it carries a credential is refused, and its content is stored nowhere', () => {
  const { db, file } = freshDb();
  const secret = 'deadbeef-dead-4bee-8eef-feedfacecafe';
  const byText = `{"v":1,"id":"00000000-0000-4000-8000-00000000aaaa","ts":"2026-09-23T00:00:00.000Z","device":"d","producer":"p","kind":"k","header":"Authorization: Token token=${secret}"}`;
  const byKey = JSON.stringify({ v: 1, id: '00000000-0000-4000-8000-00000000bbbb', ts: '2026-09-23T00:00:00.000Z', device: 'd', producer: 'p', kind: 'k', api_token: secret });
  const c = load(db, [byText, byKey].join('\n'), 'leaky');
  assert.equal(c.rejected, 2);
  assert.equal(c.inserted, 0);
  const rows = db.prepare('SELECT line FROM rejects').all();
  assert.ok(rows.every((r) => r.line === null));
  db.close();
  for (const f of [file, `${file}-wal`]) {
    if (fs.existsSync(f)) assert.ok(!fs.readFileSync(f).includes(secret), `${path.basename(f)} holds the secret`);
  }
});

test('answer and annotation rollups count what the fixture holds', () => {
  const { db } = freshDb();
  load(db, FIXTURE);
  const get = (where, ...params) =>
    db.prepare(`SELECT COALESCE(SUM(n), 0) AS n FROM answer_day WHERE ${where}`).get(...params).n;
  assert.equal(get("subject_id = 101 AND axis = 'meaning' AND context = 'retry' AND outcome = 'incorrect' AND marked = 0"), 1);
  assert.equal(get("subject_id = 101 AND axis = 'meaning' AND context = 'normal' AND outcome = 'incorrect' AND marked = 1"), 1);
  assert.equal(get("subject_id = 106 AND outcome = 'skipped'"), 1);
  assert.equal(get("context = 'anki' AND outcome = 'correct'"), 1);
  assert.equal(get("context = 'primed'"), 1);

  const resolutions = Object.fromEntries(
    db.prepare('SELECT resolution, SUM(n) AS n FROM annotation_day GROUP BY resolution').all().map((r) => [r.resolution, r.n]),
  );
  assert.deepEqual(resolutions, { drew_a_blank: 1, misremembered: 1, offered: 1, searched: 1, something_else: 1, typo: 1 });
});

test('days are counted in the configured zone, not UTC', () => {
  const { db } = freshDb();
  load(db, FIXTURE);
  // Session 2 starts at 15:00Z on the 23rd, which is 01:00 on the 24th in Brisbane.
  const days = db.prepare("SELECT DISTINCT day FROM answer_day WHERE context IN ('practice', 'anki')").all();
  assert.deepEqual(days.map((d) => d.day), ['2026-09-24']);
  const utc = freshDb('UTC').db;
  load(utc, FIXTURE);
  const utcDays = utc.prepare("SELECT DISTINCT day FROM answer_day WHERE context IN ('practice', 'anki')").all();
  assert.deepEqual(utcDays.map((d) => d.day), ['2026-09-23']);
});

test('rollups do not depend on arrival order, and a rebuild matches the incremental result', () => {
  const forward = freshDb().db;
  load(forward, FIXTURE);
  const backward = freshDb().db;
  load(backward, [...fixtureLines].reverse().join('\n'));
  assert.deepEqual(rollups(backward), rollups(forward));

  const incremental = rollups(forward);
  const n = rebuildRollups(forward, { tables: ROLLUP_TABLES });
  assert.equal(n, 40);
  assert.deepEqual(rollups(forward), incremental);
});

test('another producer imports through the same path, with no code of its own', () => {
  const { db } = freshDb();
  const sumi = JSON.stringify({
    v: 1,
    id: '00000000-0000-4000-8000-00000000cccc',
    ts: '2026-09-23T01:00:00.000Z',
    device: 'ipad',
    producer: 'sumi',
    kind: 'writing',
    payload: { subject_id: 20760, help: 0.4 },
  });
  const c = load(db, sumi, 'sumi');
  assert.equal(c.inserted, 1);
  const row = db.prepare("SELECT n FROM event_day WHERE producer = 'sumi' AND kind = 'writing'").get();
  assert.equal(row.n, 1);
});

test('opening with a different zone is refused unless rebuilding', () => {
  const { db, file } = freshDb();
  db.close();
  assert.throws(() => openDatabase(file, { tz: 'UTC' }), /rollups were built in Australia\/Brisbane/);
  const reopened = openDatabase(file, { tz: 'UTC', retz: true });
  assert.equal(reopened.prepare("SELECT value FROM meta WHERE key = 'tz'").get().value, 'UTC');
});

test('the wrong-most report counts clean recall only, unless asked', () => {
  const { db } = freshDb();
  load(db, FIXTURE);
  const clean = wrongMost(db, { since: '2026-09-01' });
  const key = (r) => `${r.subject_id}/${r.axis}:${r.wrong}/${r.answered}`;
  // 101 meaning: one clean wrong (the retries are excluded). 104 reading: the other-kanji-reading
  // shake and one marked wrong, both in context normal, and the primed correct answer excluded.
  assert.deepEqual(clean.map(key).sort(), ['101/meaning:1/1', '104/reading:2/2', '105/meaning:1/1', '107/meaning:1/2', '112/reading:1/1']);
  const all = wrongMost(db, { since: '2026-09-01', allContexts: true });
  assert.ok(all.find((r) => r.subject_id === 101 && r.axis === 'meaning').wrong === 2);
});

test('the wrong-most report says when two subjects share characters', () => {
  // David's 2026-09-23 export: the kanji 得 and the word 得 both appeared, and printed alike.
  const { db } = freshDb();
  load(db, FIXTURE);
  const ref = db.prepare('INSERT INTO subject_ref (id, characters, type, level) VALUES (?, ?, ?, ?)');
  ref.run(101, '傘', 'kanji', 5);
  ref.run(107, '得', 'kanji', 5);
  ref.run(20005, '得', 'vocabulary', 5);
  const rows = wrongMost(db, { since: '2026-09-01' });
  assert.equal(rows.find((r) => r.subject_id === 107).shared, 1);
  assert.equal(rows.find((r) => r.subject_id === 101).shared, 0);
});

test('the residual check waits for enough annotations', () => {
  const { db } = freshDb();
  load(db, FIXTURE);
  const r = residual(db);
  assert.equal(r.total, 6);
  assert.equal(r.somethingElse, 1);
  assert.match(r.verdict, /too early: 6 of 100/);
});

test('an answer that names its subject fills a gap in the subject list, never overwrites', async () => {
  const { openDatabase } = await import('../src/db.js');
  const { importLines } = await import('../src/ingest.js');
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sink-subject-'));
  const db = openDatabase(path.join(dir, 'sink.sqlite'), { tz: 'Australia/Brisbane' });
  db.prepare("INSERT INTO subject_ref (id, characters, type, level) VALUES (21490, '領', 'kanji', 41)").run();
  const answer = (id, subject, ref) => JSON.stringify({
    id, v: 1, ts: '2026-09-25T05:40:05.000Z', device: 'd', producer: 'tsurukame', kind: 'answer',
    subject_id: subject, axis: 'reading', context: 'normal', is_correct: true, marked: true,
    subject_ref: ref,
  });
  importLines(db, [
    answer('00000000-0000-4000-8000-000000000001', 22990, { characters: '塩素', type: 'vocabulary', level: 42 }),
    answer('00000000-0000-4000-8000-000000000002', 21490, { characters: 'X', type: 'radical', level: 1 }),
  ].join('\n'), { source: 's', name: 'n' });
  assert.deepEqual({ ...db.prepare('SELECT * FROM subject_ref WHERE id = 22990').get() },
    { id: 22990, characters: '塩素', type: 'vocabulary', level: 42 });
  assert.equal(db.prepare('SELECT characters FROM subject_ref WHERE id = 21490').get().characters, '領');
});

test('a lesson quiz is kept out of clean recall, and followed in report lessons', () => {
  // David's 2026-09-26 quiz on 倒れる: its meaning wrong, then right on retry; its reading wrong
  // (primed, after the meaning), then right on retry. Then a first review, and a stage-5 item
  // answered wrong in the same session as a control that ordinary reviews are untouched.
  const { db } = freshDb();
  db.prepare("INSERT INTO subject_ref (id, characters, type, level) VALUES (22560, '倒れる', 'vocabulary', 44)").run();
  let n = 0;
  const answer = (ts, subject, axis, context, correct, stage) => JSON.stringify({
    id: `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`, v: 1, ts, device: 'd',
    producer: 'tsurukame', kind: 'answer', subject_id: subject, axis, context,
    is_correct: correct, marked: true, assignment: { srs_stage: stage, level: 22 },
  });
  load(db, [
    answer('2026-09-26T00:19:02.000Z', 22560, 'meaning', 'normal', false, 0),
    answer('2026-09-26T00:19:12.000Z', 22560, 'meaning', 'retry', true, 0),
    answer('2026-09-26T00:19:24.000Z', 22560, 'reading', 'primed', false, 0),
    answer('2026-09-26T00:20:10.000Z', 22560, 'reading', 'retry', true, 0),
    answer('2026-09-26T00:21:00.000Z', 22730, 'reading', 'normal', false, 5),
    answer('2026-09-26T05:00:00.000Z', 22560, 'meaning', 'normal', true, 1),
    answer('2026-09-26T05:00:10.000Z', 22560, 'reading', 'normal', false, 1),
  ].join('\n'));

  const contexts = db.prepare('SELECT DISTINCT context FROM answer_day ORDER BY context').pluck().all();
  assert.deepEqual(contexts, ['lesson_quiz', 'lesson_quiz:primed', 'lesson_quiz:retry', 'normal']);
  // Clean recall: the stage-5 item and the first review, never the quiz.
  const wrong = wrongMost(db, { since: '2026-09-01' }).map((r) => `${r.subject_id}/${r.axis}:${r.wrong}/${r.answered}`);
  assert.deepEqual(wrong.sort(), ['22560/reading:1/1', '22730/reading:1/1']);

  const [item, ...rest] = lessons(db);
  assert.equal(rest.length, 0);
  assert.equal(item.characters, '倒れる');
  assert.equal(item.day, '2026-09-26');
  assert.deepEqual(item.quiz, {
    meaning: { first: { correct: 0, incorrect: 1, skipped: 0 }, retries: 1 },
    reading: { first: { correct: 0, incorrect: 1, skipped: 0 }, retries: 1 },
  });
  assert.deepEqual(item.after, [{ day: '2026-09-26', axes: {
    meaning: { correct: 1, incorrect: 0, skipped: 0 },
    reading: { correct: 0, incorrect: 1, skipped: 0 },
  } }]);

  // An answer from before the fork recorded `assignment` stays as the producer said.
  const { db: old } = freshDb();
  load(old, JSON.stringify({ id: '00000000-0000-4000-8000-000000000099', v: 1, ts: '2026-09-21T02:00:00.000Z',
    device: 'd', producer: 'tsurukame', kind: 'answer', subject_id: 1, axis: 'meaning',
    context: 'normal', is_correct: false, marked: true }));
  assert.deepEqual(old.prepare('SELECT DISTINCT context FROM answer_day').pluck().all(), ['normal']);
});

test('the receiver rebuilds Layer 1 at start only when it was built for an older schema', () => {
  const { db } = freshDb();
  load(db, FIXTURE);
  const built = rollups(db);
  assert.equal(rebuildIfStale(db), null, 'current: nothing replayed');
  // As a database from before this schema: the counts are wrong and the version says so.
  db.exec('DELETE FROM answer_day');
  db.prepare("UPDATE meta SET value = '1' WHERE key = 'rollups_schema'").run();
  const lines = [];
  assert.equal(rebuildIfStale(db, (l) => lines.push(l)), fixtureLines.length);
  assert.deepEqual(rollups(db), built);
  assert.match(lines[0], /schema 1/);
  assert.equal(rebuildIfStale(db), null);
});

test('schema 5: every annotation that recorded its tiles is a tile screen, and every override is kept', () => {
  const { db } = freshDb();
  load(db, FIXTURE);
  const events = fixtureLines.map((l) => JSON.parse(l));
  // The screens `report tiles` and `report replay` read from Layer 0: annotations with tiles.
  const screens = events.filter((e) => e.kind === 'annotation' && Array.isArray(e.offered));
  const rows = db.prepare('SELECT * FROM tile_screen ORDER BY ts, event_id').all();
  assert.deepEqual(rows.map((r) => r.event_id).sort(), screens.map((e) => e.id).sort());
  for (const r of rows) {
    const e = screens.find((x) => x.id === r.event_id);
    assert.equal(r.attempt_id, e.attempt_id);
    assert.equal(r.candidate_source, e.candidate_source);
    assert.deepEqual(JSON.parse(r.offered), e.offered.map((t) => ({ subject_id: t.subject_id, sources: t.sources ?? [] })));
    assert.deepEqual(JSON.parse(r.chosen), e.chosen);
    assert.equal(r.chosen_via, e.chosen_via?.[0] ?? null);
    assert.deepEqual(r.chosen_sources === null ? null : JSON.parse(r.chosen_sources), e.chosen_sources?.[0] ?? null);
    // The fixture predates 2026-09-28: no order, no position.
    assert.equal(r.tile_order, null);
    assert.equal(r.chosen_position, null);
  }
  const overrides = events.filter((e) => e.kind === 'override');
  assert.deepEqual(db.prepare('SELECT event_id, attempt_id, subject_id, axis, how FROM override').all(),
    overrides.map((e) => ({ event_id: e.id, attempt_id: e.attempt_id, subject_id: e.subject_id, axis: e.axis, how: e.how })));
});

test('schema 5: a shuffled screen keeps its order and where the chosen tile sat', () => {
  const { db } = freshDb();
  const ann = {
    id: '00000000-0000-4000-8000-00000000a001', v: 1, ts: '2026-09-28T10:03:10.359Z', device: 'd', producer: 'tsurukame',
    kind: 'annotation', attempt_id: 'b519c42e-46da-4dcb-9955-c7e36d9ac251', candidate_source: 'rung1_local_v5',
    tile_order: 'shuffled', chosen: [21440], chosen_positions: [7], chosen_via: ['offered'],
    chosen_sources: [['reading_exact', 'shares_kanji']], offered: [{ subject_id: 21090, sources: ['reading_exact'] }],
  };
  const ov = {
    id: '00000000-0000-4000-8000-00000000a002', v: 1, ts: '2026-09-28T10:04:00Z', device: 'd', producer: 'tsurukame',
    kind: 'override', how: 'typo_retyped', subject_id: 22130, axis: 'reading',
  };
  load(db, [ann, ov].map((e) => JSON.stringify(e)).join('\n'));
  const r = db.prepare('SELECT * FROM tile_screen').get();
  assert.deepEqual([r.tile_order, r.chosen_position, r.day], ['shuffled', 7, '2026-09-28']);
  // An override with no attempt (the phone leaves it out when there was none) is kept all the same.
  assert.deepEqual(db.prepare('SELECT attempt_id, how FROM override').get(), { attempt_id: null, how: 'typo_retyped' });
});

test('schema 9: an account says whether the answer was on screen, and the verdict per change', () => {
  const { db } = freshDb();
  const base = { v: 1, device: 'd', producer: 'tsurukame', encounter_id: 'e9', session_id: 's9' };
  const lines = [
    // Before the review-flow prototype: no answer_seen, so blind.
    { ...base, id: '00000000-0000-4000-8000-00000000b001', ts: '2026-11-20T10:00:00Z', kind: 'annotation',
      attempt_id: 'a1', route: ['near_miss'], chosen: [] },
    // After the eye: seen, with the label shown and a verdict on each change.
    { ...base, id: '00000000-0000-4000-8000-00000000b002', ts: '2026-11-21T10:00:00Z', kind: 'annotation',
      attempt_id: 'a2', route: ['near_miss'], chosen: [], answer_seen: true, label_text: 'Vowel shortened · Voicing',
      change_verdicts: [{ index: 0, verdict: 'agree' }, { index: 1, verdict: 'disagree' }, { index: 'x', verdict: 'agree' }] },
    // A Forgot that revealed the answer after it was chosen: answer_seen absent, so blind.
    { ...base, id: '00000000-0000-4000-8000-00000000b003', ts: '2026-11-21T10:01:00Z', kind: 'annotation',
      attempt_id: 'a3', route: ['drew_a_blank'], chosen: [] },
    // After the review: always with the answer on screen.
    { ...base, id: '00000000-0000-4000-8000-00000000b004', ts: '2026-11-21T10:05:00Z', kind: 'reflection',
      attempt_id: 'a2', route: ['near_miss'], chosen: [], change_verdicts: [{ index: 1, verdict: 'agree' }] },
    { ...base, id: '00000000-0000-4000-8000-00000000b005', ts: '2026-11-21T10:06:00Z', kind: 'annotation-amend',
      amends: '00000000-0000-4000-8000-00000000b003', attempt_id: 'a3', route: ['drew_a_blank'], chosen: [] },
  ];
  load(db, lines.map((l) => JSON.stringify(l)).join('\n'));
  const rows = db.prepare('SELECT event_id, kind, answer_seen, change_verdicts FROM account ORDER BY ts').all();
  assert.deepEqual(rows.map((r) => [r.kind, r.answer_seen, r.change_verdicts === null ? null : JSON.parse(r.change_verdicts)]), [
    ['annotation', 0, null],
    ['annotation', 1, [{ index: 0, verdict: 'agree' }, { index: 1, verdict: 'disagree' }]],
    ['annotation', 0, null],
    ['reflection', 1, [{ index: 1, verdict: 'agree' }]],
    ['annotation-amend', 1, null],
  ]);
});

test('schema 9: a schema 8 store gains the account columns, and the rebuild at start fills them', () => {
  const { db, file } = freshDb();
  const seen = {
    id: '00000000-0000-4000-8000-00000000b011', v: 1, ts: '2026-11-21T10:00:00Z', device: 'd', producer: 'tsurukame',
    kind: 'annotation', attempt_id: 'a1', route: ['near_miss'], chosen: [], answer_seen: true,
  };
  load(db, JSON.stringify(seen));
  // As the store was before: the account table without the two columns, built for schema 8.
  db.exec(`DROP TABLE account;
    CREATE TABLE account (event_id TEXT PRIMARY KEY, kind TEXT NOT NULL, attempt_id TEXT NOT NULL, ts TEXT NOT NULL,
      day TEXT NOT NULL, producer TEXT NOT NULL, chosen TEXT NOT NULL, route TEXT, label_source TEXT,
      label_version TEXT, label_text TEXT, verdict TEXT) STRICT;
    INSERT INTO account (event_id, kind, attempt_id, ts, day, producer, chosen, route)
      VALUES ('${seen.id}', 'annotation', 'a1', '${seen.ts}', '2026-11-21', 'tsurukame', '[]', 'near_miss');`);
  db.prepare("UPDATE meta SET value = '8' WHERE key = 'rollups_schema'").run();
  db.pragma('user_version = 8');
  db.close();

  const reopened = openDatabase(file, { tz: TZ });
  const cols = reopened.prepare('PRAGMA table_info(account)').all().map((c) => c.name);
  assert.ok(cols.includes('answer_seen') && cols.includes('change_verdicts'));
  assert.equal(reopened.prepare('SELECT answer_seen FROM account').pluck().get(), null, 'added empty');
  assert.equal(rebuildIfStale(reopened), 1);
  assert.equal(reopened.prepare('SELECT answer_seen FROM account').pluck().get(), 1);
});

test('schema 10: an account says why its card had no label, and only in the phone\'s words', () => {
  const { db } = freshDb();
  const base = { v: 1, device: 'd', producer: 'tsurukame', encounter_id: 'e10', session_id: 's10' };
  const lines = [
    // In the unlabelled sample: withheld, during the review and after it.
    { ...base, id: '00000000-0000-4000-8000-00000000c001', ts: '2026-11-30T10:00:00Z', kind: 'annotation',
      attempt_id: 'a1', route: ['near_miss'], chosen: [], label_absent: 'label_withheld' },
    { ...base, id: '00000000-0000-4000-8000-00000000c002', ts: '2026-11-30T10:05:00Z', kind: 'reflection',
      attempt_id: 'a1', route: ['near_miss'], chosen: [], labels_shown: false, label_absent: 'label_withheld' },
    // The labels service did not answer.
    { ...base, id: '00000000-0000-4000-8000-00000000c003', ts: '2026-11-30T10:06:00Z', kind: 'reflection',
      attempt_id: 'a2', route: ['typo'], chosen: [], labels_shown: false, label_absent: 'label_unavailable' },
    // One tap kana with nothing behind it: no marker on the card, the reason still recorded.
    { ...base, id: '00000000-0000-4000-8000-00000000c004', ts: '2026-11-30T10:01:00Z', kind: 'annotation',
      attempt_id: 'a3', route: ['drew_a_blank'], chosen: [], label_absent: 'no_candidate' },
    // A word the sink doesn't know is kept on the line, never in the column.
    { ...base, id: '00000000-0000-4000-8000-00000000c005', ts: '2026-11-30T10:07:00Z', kind: 'reflection',
      attempt_id: 'a4', route: ['typo'], chosen: [], labels_shown: false, label_absent: 'shy' },
    // Before schema 10, and a labelled card: nothing.
    { ...base, id: '00000000-0000-4000-8000-00000000c006', ts: '2026-11-30T10:08:00Z', kind: 'annotation',
      attempt_id: 'a5', route: ['typo'], chosen: [] },
  ];
  load(db, lines.map((l) => JSON.stringify(l)).join('\n'));
  const rows = db.prepare('SELECT attempt_id, kind, label_absent FROM account ORDER BY ts').all();
  assert.deepEqual(rows.map((r) => [r.attempt_id, r.kind, r.label_absent]), [
    ['a1', 'annotation', 'label_withheld'],
    ['a3', 'annotation', 'no_candidate'],
    ['a1', 'reflection', 'label_withheld'],
    ['a2', 'reflection', 'label_unavailable'],
    ['a4', 'reflection', null],
    ['a5', 'annotation', null],
  ]);
  assert.match(db.prepare("SELECT line FROM events WHERE id = '00000000-0000-4000-8000-00000000c005'").pluck().get(), /"shy"/);
});

test('schema 10: a schema 9 store gains label_absent, and the rebuild at start fills it', () => {
  const { db, file } = freshDb();
  const withheld = {
    id: '00000000-0000-4000-8000-00000000c011', v: 1, ts: '2026-11-30T10:00:00Z', device: 'd', producer: 'tsurukame',
    kind: 'annotation', attempt_id: 'a1', route: ['near_miss'], chosen: [], label_absent: 'label_withheld',
  };
  load(db, JSON.stringify(withheld));
  // As the store was before: the account table without the column, built for schema 9.
  db.exec(`DROP TABLE account;
    CREATE TABLE account (event_id TEXT PRIMARY KEY, kind TEXT NOT NULL, attempt_id TEXT NOT NULL, ts TEXT NOT NULL,
      day TEXT NOT NULL, producer TEXT NOT NULL, chosen TEXT NOT NULL, route TEXT, label_source TEXT,
      label_version TEXT, label_text TEXT, verdict TEXT, answer_seen INTEGER, change_verdicts TEXT) STRICT;
    INSERT INTO account (event_id, kind, attempt_id, ts, day, producer, chosen, route, answer_seen)
      VALUES ('${withheld.id}', 'annotation', 'a1', '${withheld.ts}', '2026-11-30', 'tsurukame', '[]', 'near_miss', 0);`);
  db.prepare("UPDATE meta SET value = '9' WHERE key = 'rollups_schema'").run();
  db.pragma('user_version = 9');
  db.close();

  const reopened = openDatabase(file, { tz: TZ });
  const cols = reopened.prepare('PRAGMA table_info(account)').all().map((c) => c.name);
  assert.ok(cols.includes('label_absent'));
  assert.equal(reopened.prepare('SELECT label_absent FROM account').pluck().get(), null, 'added empty');
  assert.equal(rebuildIfStale(reopened), 1);
  assert.equal(reopened.prepare('SELECT label_absent FROM account').pluck().get(), 'label_withheld');
});
