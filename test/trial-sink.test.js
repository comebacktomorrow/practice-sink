// The sink learns `trial` (japanese-apps docs/MIGRATION-PLAN.md, step S1).
//
// The oracle is the legacy path: the same events imported once as `answer` and `writing` and
// once converted by legacyToTrial must leave the tables today's readers read identical, and
// trial_day projected back to answer_day's key must equal answer_day (the plan's §5.2). The
// legacy path itself is unchanged and keeps its own tests (ingest, sumi-events).
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import { openDatabase, ROLLUP_TABLES, rollupsStale, SCHEMA_VERSION } from '../src/db.js';
import { importLines, rebuildIfStale, rebuildRollups } from '../src/ingest.js';
import { status } from '../src/reports.js';
import { legacyToTrial } from '../src/trial.js';

const TZ = 'Australia/Brisbane';
const here = dirname(fileURLToPath(import.meta.url));
const read = (name) => readFileSync(join(here, 'fixtures', name), 'utf8');
const vectors = JSON.parse(read('trial-vectors.json')).cases;
const synthetic = read('tsurukame-synthetic.jsonl').trim().split('\n');

function freshDb(tz = TZ) {
  const file = join(mkdtempSync(join(tmpdir(), 'sink-trial-')), 'sink.sqlite');
  return { db: openDatabase(file, { tz }), file };
}
const load = (db, lines, source = 'fixture') => importLines(db, lines.join('\n'), { source, name: source });
/** Every line converted, as `bin/convert` will: the two legacy kinds rewritten, the rest as they are. */
const converted = (lines) => lines.map((l) => {
  const t = legacyToTrial(l);
  return t.kind === 'trial' && JSON.parse(l).kind !== 'trial' ? JSON.stringify(t) : l;
});
const rows = (db, table) => {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
  return db.prepare(`SELECT * FROM ${table} ORDER BY ${cols.join(', ')}`).all();
};
const READERS_READ = ['answer_day', 'wrong_answer', 'reading_label', 'writing_day', 'writing_stroke_day',
  'annotation_day', 'account', 'shown_label', 'tile_screen', 'override'];

/** §5.2: trial_day back to answer_day's key, over the answers as answer_day counts them. */
const ANSWER_PROJECTION = `
  SELECT day, producer, subject_id, link AS axis, context, outcome, marked, SUM(n) AS n
    FROM trial_day
   WHERE direction = 'from-form' AND mode IN ('typed', 'reported') AND link IN ('meaning', 'reading')
     AND outcome IN ('correct', 'incorrect', 'skipped')
   GROUP BY day, producer, subject_id, link, context, outcome, marked
   ORDER BY day, producer, subject_id, axis, context, outcome, marked`;

function parity(legacyLines, name) {
  const old = freshDb().db;
  const neu = freshDb().db;
  const a = load(old, legacyLines);
  const b = load(neu, converted(legacyLines));
  assert.equal(b.inserted, a.inserted, `${name}: inserted`);
  assert.equal(b.unrolled, a.unrolled, `${name}: unrolled`);
  assert.deepEqual(b.labels, a.labels, `${name}: label checks`);
  for (const table of READERS_READ) assert.deepEqual(rows(neu, table), rows(old, table), `${name}: ${table}`);
  assert.deepEqual(neu.prepare(ANSWER_PROJECTION).all(), rows(old, 'answer_day'), `${name}: trial_day projected to answer_day`);
  // trial_wrong is wrong_answer with the link, direction and mode in place of the axis.
  const wrong = rows(neu, 'trial_wrong').map(({ link, direction, mode, ...r }) => ({ ...r, axis: link }));
  const want = rows(old, 'wrong_answer');
  assert.deepEqual(wrong.map((r) => r.attempt_id), want.map((r) => r.attempt_id), `${name}: trial_wrong`);
  for (const r of wrong) assert.deepEqual(r, want.find((w) => w.attempt_id === r.attempt_id));
  // Before the swap a legacy line is rolled as it always was, and never into the trial tables:
  // there is no conversion on arrival.
  assert.equal(rows(old, 'trial_day').length, 0);
  assert.equal(rows(old, 'trial_wrong').length, 0);
  return { old, neu };
}

test('schema 8 or later', () => {
  assert.ok(SCHEMA_VERSION >= 8, 'the tables came with schema 8');
  for (const t of ['trial_day', 'trial_wrong']) assert.ok(ROLLUP_TABLES.includes(t), t);
});

test('the fork\'s fixture, converted, reads the same in every table today\'s readers read', () => {
  const { neu } = parity(synthetic, 'tsurukame-synthetic');
  assert.ok(rows(neu, 'answer_day').length > 0);
  assert.ok(rows(neu, 'wrong_answer').length > 0, 'the fixture should hold a wrong answer');
  assert.ok(rows(neu, 'reading_label').length > 0, 'the fixture should hold a labelled wrong reading');
});

test('the trial vectors, converted, read the same in every table today\'s readers read', () => {
  const legacy = vectors.filter((c) => !c.unchanged).map((c) => c.legacy_line);
  const { old, neu } = parity(legacy, 'trial-vectors');
  assert.ok(rows(old, 'writing_day').length > 0);
  // The vector that names no subject, axis or time is unrolled on both sides.
  assert.equal(load(freshDb().db, converted(legacy)).unrolled, 1);
  assert.ok(rows(neu, 'trial_day').length > 0);
});

test('a kana practised on its own (subject 0), converted, reads the same: counted and labelled', () => {
  // As the fork sent them in September (the 2026-10-04 snapshot holds 77): no subject, a reading.
  const kana = (i, correct) => JSON.stringify({
    v: 1, id: `0a000000-0000-4000-8000-00000000000${i}`, ts: '2026-09-21T03:28:46.000Z', device: 'phone',
    producer: 'tsurukame', kind: 'answer', subject_id: 0, axis: 'reading', context: 'practice', is_correct: correct,
    checker_result: correct ? 'precise' : 'incorrect', marked: true, session_id: 's0',
    accepted_answers_snapshot: { alternate: ['そ'], primary: [] }, submitted_text: correct ? 'そ' : 'し',
    raw_text: correct ? 'そ' : 'し',
  });
  const { neu } = parity([kana(1, true), kana(2, false)], 'kana practice');
  assert.equal(rows(neu, 'reading_label').length, 1);
  assert.equal(rows(neu, 'trial_day').length, 2);
});

const SUMI = process.env.SUMI_EVENT_VECTORS
  || join(here, '../../sumi-kanji/test/fixtures/writing-events.json');
const sumiAbsent = !existsSync(SUMI);
if (sumiAbsent) console.log(`# SKIP Sumi's writing events: ${SUMI} not found (set SUMI_EVENT_VECTORS)`);

test('Sumi\'s own writing vectors, converted, give the same writing rollups', { skip: sumiAbsent }, () => {
  const { tz, events } = JSON.parse(readFileSync(SUMI, 'utf8'));
  const lines = events.map((e) => JSON.stringify(e));
  const old = freshDb(tz).db;
  const neu = freshDb(tz).db;
  load(old, lines);
  const c = load(neu, converted(lines));
  assert.equal(c.unrolled, 0);
  for (const t of ['writing_day', 'writing_stroke_day']) assert.deepEqual(rows(neu, t), rows(old, t), t);
});

test('trial_day keeps what strength needs to set apart', () => {
  const { db } = freshDb();
  load(db, converted(vectors.map((c) => c.legacy_line)));
  const byName = (name) => JSON.parse(vectors.find((c) => c.name.startsWith(name)).legacy_line);
  const dayOf = (name) => {
    const e = byName(name);
    return db.prepare(
      `SELECT link, direction, mode, context, outcome, marked, help, subject_id, char FROM trial_day
        WHERE producer = ? AND (subject_id = ? OR char = ?)`,
    ).all(e.producer, e.subject_id ?? -1, e.char ?? '');
  };
  const one = (name, want) => {
    const got = dayOf(name);
    assert.ok(got.some((r) => Object.entries(want).every(([k, v]) => r[k] === v)), `${name}: ${JSON.stringify(got)}`);
  };
  one('answer anki', { mode: 'reported', context: 'anki', direction: 'from-form' });
  one('answer skipped', { outcome: 'skipped' });
  one('answer lesson_quiz:retry', { context: 'lesson_quiz:retry' });
  one('answer marked', { marked: 1 });
  one('writing recall, passed, unaided', { direction: 'to-form', mode: 'drawn', link: '', help: 'none', outcome: 'correct' });
  one('writing recall, failed, hint band', { help: 'hint', outcome: 'incorrect' });
  one('writing recall, abandoned', { outcome: 'incomplete' });
  one('writing trace, copy over a ghost', { direction: '', help: 'led' });
  one('writing recall with no subject id', { subject_id: 0, direction: 'to-form' });
  // A recall that drew the right shape in the wrong order: the shape verdict is the outcome, and
  // writing_day keeps the judge's stored fail, as it counted it before.
  const order = byName('writing recall, right shape, wrong order, order fails');
  one('writing recall, right shape, wrong order, order fails', { outcome: 'correct' });
  assert.equal(db.prepare('SELECT pass FROM writing_day WHERE char = ? AND help = ? AND pass = 0').all(order.char, 'none').length, 1);
});

test('a trial that breaks the contract, or names nothing, is stored and counted unrolled', () => {
  const { db } = freshDb();
  const base = JSON.parse(vectors.find((c) => c.name === 'a trial already in the new shape').legacy_line);
  const broken = { ...base, id: '5c8e00f1-1a2b-4c3d-8e4f-0123456789ab', mode: 'guessed' };
  const nothing = { ...base, id: '5c8e00f2-1a2b-4c3d-8e4f-0123456789ab', target: { subject_id: null, facet: null } };
  const c = load(db, [JSON.stringify(broken), JSON.stringify(nothing)]);
  assert.equal(c.inserted, 2);
  assert.equal(c.unrolled, 2);
  assert.equal(db.prepare("SELECT SUM(n) AS n FROM event_day WHERE kind = 'trial'").get().n, 2);
  assert.equal(rows(db, 'trial_day').length, 0);
});

test('a trial already in the new shape rolls up', () => {
  const { db } = freshDb();
  const native = vectors.find((c) => c.name === 'a trial already in the new shape').legacy_line;
  const c = load(db, [native]);
  assert.equal(c.unrolled, 0);
  assert.equal(rows(db, 'trial_day').length, 1);
});

test('a trial fills subject_ref from the fork\'s subject_ref, by its target', () => {
  const { db } = freshDb();
  const answer = JSON.parse(vectors.find((c) => c.name.startsWith('answer normal, meaning')).legacy_line);
  answer.subject_ref = { characters: '傘', type: 'kanji', level: 5 };
  load(db, [JSON.stringify(legacyToTrial(JSON.stringify(answer)))]);
  assert.deepEqual(db.prepare('SELECT * FROM subject_ref').all(),
    [{ id: answer.subject_id, characters: '傘', type: 'kanji', level: 5 }]);
});

test('after the swap an old-shaped line is stored, counted legacy_shape, and rolled into nothing else', () => {
  const { db } = freshDb();
  db.prepare("INSERT INTO meta (key, value) VALUES ('trial_swap', '2026-11-02T00:00:00.000Z')").run();
  const answer = vectors.find((c) => c.name.startsWith('answer normal, reading, incorrect')).legacy_line;
  const writing = vectors.find((c) => c.name.startsWith('writing recall, passed')).legacy_line;
  const trial = JSON.stringify(legacyToTrial(vectors.find((c) => c.name.startsWith('answer anki')).legacy_line));
  const c = load(db, [answer, writing, trial]);
  assert.equal(c.inserted, 3);
  assert.equal(c.legacy_shape, 2);
  assert.equal(c.unrolled, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM events').get().n, 3);
  for (const t of ['wrong_answer', 'reading_label', 'writing_day', 'writing_stroke_day']) assert.equal(rows(db, t).length, 0, t);
  // The trial alone reaches the readers' tables.
  assert.equal(rows(db, 'answer_day').length, 1);
  assert.equal(rows(db, 'trial_day').length, 1);
  assert.equal(status(db).legacyShape, 2);
  // A rebuild follows the same rule.
  const before = Object.fromEntries(ROLLUP_TABLES.map((t) => [t, rows(db, t)]));
  rebuildRollups(db, { tables: ROLLUP_TABLES });
  assert.deepEqual(Object.fromEntries(ROLLUP_TABLES.map((t) => [t, rows(db, t)])), before);
});

test('before the swap status says nothing of legacy_shape', () => {
  const { db } = freshDb();
  load(db, synthetic);
  assert.equal(status(db).trialSwap, null);
  assert.equal(status(db).legacyShape, null);
});

test('incremental and rebuilt rollups agree on trials', () => {
  const { db } = freshDb();
  load(db, converted([...synthetic, ...vectors.map((c) => c.legacy_line)]));
  const before = Object.fromEntries(ROLLUP_TABLES.map((t) => [t, rows(db, t)]));
  rebuildRollups(db, { tables: ROLLUP_TABLES });
  assert.deepEqual(Object.fromEntries(ROLLUP_TABLES.map((t) => [t, rows(db, t)])), before);
});

test('a schema 6 store is rebuilt once, and is then marked current, which the previous code refuses', () => {
  const { db, file } = freshDb();
  load(db, converted(synthetic));
  const want = rows(db, 'trial_day');
  // As a schema 6 store holding trials would be: no trial rows, Layer 1 built for 6.
  db.exec('DELETE FROM trial_day; DELETE FROM trial_wrong');
  db.prepare("UPDATE meta SET value = '6' WHERE key = 'rollups_schema'").run();
  db.close();
  const reopened = openDatabase(file, { tz: TZ });
  assert.match(rollupsStale(reopened), /schema 6/);
  assert.ok(rebuildIfStale(reopened) > 0);
  assert.deepEqual(rows(reopened, 'trial_day'), want);
  reopened.close();
  // The previous image's check (db.js openDatabase): a file newer than the code is refused.
  const raw = new Database(file);
  assert.equal(raw.pragma('user_version', { simple: true }), SCHEMA_VERSION);
  raw.close();
});
