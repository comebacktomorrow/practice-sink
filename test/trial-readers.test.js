// The readers of Layer 0 read an answer the same whether it is stored as an `answer` or as a
// `trial` (src/answers.js; japanese-apps docs/MIGRATION-PLAN.md §2.4 ruling 5 and §6). Each reader
// gets the same events twice, once as the fork writes them today and once converted by
// legacyToTrial, and must say the same thing about both; and each must find something, so that a
// reader that stopped seeing answers fails here rather than returning nothing.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import { asAnswer } from '../src/answers.js';
import { batchReport } from '../src/batchreport.js';
import { openDatabase } from '../src/db.js';
import { importLines } from '../src/ingest.js';
import { learnerPayload, levelsGranted } from '../src/landscape.js';
import { readingReport } from '../src/readingreport.js';
import { openTerrain, Terrain } from '../src/readingsplit.js';
import { replay } from '../src/replay.js';
import { tileReport } from '../src/tilereport.js';
import { legacyToTrial } from '../src/trial.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const TZ = 'Australia/Brisbane';
let n = 0;
const id = () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
const ev = (kind, ts, body) => ({ id: id(), v: 1, ts, device: 'd', producer: 'tsurukame', kind, ...body });

/** The events as the fork writes them, and the same converted: answers become trials. */
function both(events, setup = () => {}) {
  const make = (lines) => {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'sink-trial-readers-')), 'sink.sqlite');
    const db = openDatabase(file, { tz: TZ });
    setup(db);
    const c = importLines(db, lines.join('\n'), { source: 't', name: 't' });
    assert.equal(c.rejected + c.conflicts, 0);
    return { db, file };
  };
  const legacy = events.map((e) => JSON.stringify(e));
  const trials = events.map((e) => (e.kind === 'answer' ? JSON.stringify(legacyToTrial(JSON.stringify(e))) : JSON.stringify(e)));
  const old = make(legacy);
  const neu = make(trials);
  assert.ok(neu.db.prepare("SELECT COUNT(*) AS n FROM events WHERE kind = 'trial'").get().n > 0, 'nothing was converted');
  assert.equal(neu.db.prepare("SELECT COUNT(*) AS n FROM events WHERE kind = 'answer'").get().n, 0);
  return { old, neu };
}

test('asAnswer: an answer as it is, a converted answer as the answer it was, anything else null', () => {
  const a = ev('answer', '2026-09-26T01:00:00Z', { subject_id: 7, axis: 'reading', context: 'skipped', is_correct: false });
  assert.equal(asAnswer(a), a);
  const t = asAnswer(legacyToTrial(JSON.stringify(a)));
  assert.deepEqual([t.kind, t.subject_id, t.axis, t.is_correct, t.id], ['answer', 7, 'reading', false, a.id]);
  const writing = legacyToTrial(JSON.stringify(ev('writing', '2026-09-26T01:00:00Z', { char: '木', pass: true })));
  assert.equal(asAnswer(writing), null, 'a writing is not an answer');
  assert.equal(asAnswer({ ...t, kind: 'trial', mode: 'guessed' }), null, 'a trial that breaks the contract');
  assert.equal(asAnswer(ev('annotation', '2026-09-26T01:00:00Z', {})), null);
});

test('report readings reads converted answers the same', () => {
  const answer = (subject, typed, context = 'normal') => ev('answer', `2026-09-25T00:${String(n % 60).padStart(2, '0')}:00.000Z`, {
    accepted_answers_snapshot: { alternate: [], primary: ['x'] }, axis: 'reading', checker_result: 'incorrect', context,
    is_correct: false, marked: true, session_id: 's', subject_id: subject, submitted_text: typed, raw_text: typed,
  });
  const { old, neu } = both([
    answer(22750, 'げんおそう'), answer(22410, 'とさん'), answer(21460, 'りょう'), answer(21460, 'あ'), answer(0, 'わ', 'practice'),
  ]);
  const t = new Database(':memory:');
  t.exec(fs.readFileSync(path.join(here, 'fixtures', 'reading-split-terrain.sql'), 'utf8'));
  const terrain = new Terrain(t);
  const want = readingReport(old.db, terrain, { tz: TZ });
  assert.ok(want.wrong > 0 && want.labelled.length > 0, 'the fixture should give labels');
  assert.deepEqual(readingReport(neu.db, terrain, { tz: TZ }), want);
});

test('report tiles and report replay read converted answers the same', () => {
  const events = [];
  const tiles = { offered: [{ subject_id: 30, sources: ['meaning_exact'] }], chosen_sources: [['visually_similar']] };
  for (const [ts, encounter] of [['2026-09-25T01:00:00Z', 'e1'], ['2026-09-26T01:00:00Z', 'e2'], ['2026-09-27T01:00:00Z', 'e3']]) {
    const a = ev('answer', ts, { subject_id: 10, axis: 'reading', context: 'normal', encounter_id: encounter, checker_result: 'incorrect', is_correct: false });
    events.push(a, ev('annotation', ts, { attempt_id: a.id, candidate_source: 'rung1_local_v5', chosen: [20], chosen_via: ['offered'], ...tiles }));
  }
  const a4 = ev('answer', '2026-09-28T01:00:00Z', { subject_id: 555, axis: 'meaning', context: 'normal', is_correct: false });
  events.push(a4, ev('reflection', '2026-09-28T02:00:00Z', { attempt_id: a4.id, chosen: [20610], chosen_via: ['searched'] }));
  const { old, neu } = both(events);
  const t = new Database(':memory:');
  t.exec('CREATE TABLE neighbour (subject INTEGER, other INTEGER, type TEXT, dimension TEXT, direction TEXT, evidence TEXT, sources TEXT)');
  const tilesWant = tileReport(old.db, { db: t });
  assert.ok(tilesWant.annotations > 0 && tilesWant.searchedPairs.length > 0);
  assert.equal(tilesWant.searchedPairs[0].asked, 555, 'the asked item is read from the answer');
  assert.deepEqual(tileReport(neu.db, { db: t }), tilesWant);
  const replayWant = replay(old.db, null);
  assert.ok(replayWant.scored > 0 && replayWant.withHistory > 0);
  assert.deepEqual(replay(neu.db, null), replayWant);
});

test('report batch reads converted answers the same; its census counts what was stored', () => {
  const start = (session, ts) => ev('capture-state', ts, { session_id: session, trigger: 'session_start', review_kind: 'srs', fork_revision: 'bbbbbbbbbbbb', practice_session: false });
  const wrong = ev('answer', '2026-09-27T09:11:00Z', { session_id: 's1', encounter_id: 'e1', subject_id: 21400, axis: 'reading',
    checker_result: 'incorrect', is_correct: false, submitted_text: 'ひ', context: 'normal', marked: true });
  const events = [
    start('s1', '2026-09-27T09:10:00Z'), wrong,
    ev('answer', '2026-09-27T09:11:10Z', { session_id: 's1', subject_id: 21040, axis: 'meaning', context: 'normal', skipped_via: 'button', is_correct: false }),
    ev('answer', '2026-09-27T09:11:15Z', { session_id: 's1', subject_id: 21040, axis: 'meaning', context: 'normal', checker_result: 'precise', is_correct: true }),
    ev('reflection', '2026-09-27T09:20:00Z', { session_id: 's1', attempt_id: wrong.id, chosen: [21040], chosen_via: ['offered'] }),
  ];
  const { old, neu } = both(events, (db) => {
    db.prepare('INSERT INTO subject_ref (id, characters, type, level) VALUES (?, ?, ?, ?)').run(21400, '罪', 'kanji', 32);
    db.prepare('INSERT INTO subject_ref (id, characters, type, level) VALUES (?, ?, ?, ?)').run(21040, '非', 'kanji', 31);
  });
  const want = batchReport(old.db, { since: '2026-09-27T09:00:00Z', terrain: null });
  const got = batchReport(neu.db, { since: '2026-09-27T09:00:00Z', terrain: null });
  assert.equal(want.sessions[0].answers, 3);
  assert.ok(want.wrong.length > 0 && want.deferred.length > 0);
  assert.deepEqual({ ...got, kinds: null }, { ...want, kinds: null });
  assert.deepEqual(got.kinds, { 'capture-state': 1, reflection: 1, trial: 3 });
  assert.deepEqual(want.kinds, { 'capture-state': 1, reflection: 1, answer: 3 });
});

// bin/ scripts run on the Mac against snapshots; the image holds none of them, so its test run
// skips this one (as serve.test.js skips without openssl).
const CUSTODY = path.join(here, '..', 'bin', 'custody-triggers');
test('bin/custody-triggers reads converted answers the same', { skip: !fs.existsSync(CUSTODY) && 'no bin/custody-triggers here' }, () => {
  const answer = (ts, session, correct, stage) => ev('answer', ts, {
    session_id: session, subject_id: 20410, axis: 'meaning', context: 'normal', is_correct: correct,
    assignment: { srs_stage: stage }, subject_ref: { characters: '下', type: 'kanji', level: 1 },
  });
  const { old, neu } = both([
    answer('2026-10-01T01:00:00Z', 's1', false, 6), answer('2026-10-02T01:00:00Z', 's2', false, 4),
    answer('2026-10-03T01:00:00Z', 's3', false, 2), answer('2026-10-04T01:00:00Z', 's4', false, 1),
  ]);
  const run = (file) => execFileSync(process.execPath, [CUSTODY, file], { encoding: 'utf8' });
  old.db.close();
  neu.db.close();
  const want = run(old.file);
  assert.match(want, /4 reviews/, 'the reviews should be found');
  assert.equal(run(neu.file), want);
});

test('bin/leech-test\'s input, the learner payload, reads converted answers the same', () => {
  // leech-test reads no answer line itself: it reads learnerPayload (answer_day and wrong_answer,
  // which a trial fills as an answer does), so this is the whole of what it sees.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sink-trial-leech-'));
  const tfile = path.join(dir, 'terrain.sqlite');
  const t = new Database(tfile);
  t.exec(fs.readFileSync(path.join(here, 'fixtures', 'terrain-format-fixture.sql'), 'utf8'));
  t.close();
  const terrain = openTerrain(tfile);
  const answer = (ts, subject, axis, correct, text) => ev('answer', ts, {
    session_id: 's', encounter_id: id(), subject_id: subject, axis, context: 'normal', is_correct: correct, marked: true,
    checker_result: correct ? 'precise' : 'incorrect', submitted_text: text,
  });
  const { old, neu } = both([
    answer('2026-10-01T01:00:00Z', 20410, 'meaning', false, 'end'), answer('2026-10-02T01:00:00Z', 20410, 'meaning', true, 'below'),
    answer('2026-10-03T01:00:00Z', 20770, 'reading', false, 'すえ'),
  ]);
  // Without the times the payload was made at, which differ between any two runs.
  const payload = (db) => {
    db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('wk_levels_granted', '60')").run();
    const p = learnerPayload(db, terrain, { levels: levelsGranted(db, terrain) });
    const { lastImport, computed, stamp, ...meta } = p.meta;
    return { ...p, meta };
  };
  const want = payload(old.db);
  assert.ok(want.answers.length > 0, 'the payload should hold answers');
  assert.deepEqual(payload(neu.db), want);
});
