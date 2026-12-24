import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import { openDatabase } from '../src/db.js';
import { importLines } from '../src/ingest.js';
import { importLearnt, protoInt } from '../src/learnt.js';
import { readingReport } from '../src/readingreport.js';
import { Terrain } from '../src/readingsplit.js';

// `report readings` and what it reads: the reading split over the sink's wrong reading answers,
// with learnt taken from `import-learnt` plus what the sink saw answered.
const here = path.dirname(fileURLToPath(import.meta.url));
const TZ = 'Australia/Brisbane';

function fixtureTerrain() {
  const db = new Database(':memory:');
  db.exec(fs.readFileSync(path.join(here, 'fixtures', 'reading-split-terrain.sql'), 'utf8'));
  return new Terrain(db);
}

function freshDb() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sink-readings-'));
  return openDatabase(path.join(dir, 'sink.sqlite'), { tz: TZ });
}

let n = 0;
/** A reading answer, in the fork's shape, for `subject` typed `typed`. */
function answer(subject, typed, { correct = false, context = 'normal', axis = 'reading', minute = n } = {}) {
  n += 1;
  const id = `00000000-0000-4000-8000-${String(900000000000 + n)}`;
  return {
    accepted_answers_snapshot: { alternate: [], primary: ['x'] }, attempt_index: 0, axis,
    checker_result: correct ? 'precise' : 'incorrect', context, device: 'test-device',
    edit_trail: [{ ms: 0, text: typed }], encounter_id: id, first_input_at: '2026-09-25T00:00:00.000Z', id,
    is_correct: correct, kind: 'answer', marked: true, practice_session: false,
    presented_at: '2026-09-25T00:00:00.000Z', producer: 'tsurukame', raw_text: typed,
    session_id: '00000000-0000-4000-8000-000000000001', subject_id: subject, submitted_text: typed,
    ts: `2026-09-25T00:${String(minute).padStart(2, '0')}:00.000Z`, v: 1,
  };
}

const load = (db, rows) =>
  importLines(db, rows.map((r) => JSON.stringify(r)).join('\n'), { source: 'test', name: 'test' });

test('protoInt reads one varint field and steps over the others', () => {
  // field 1 varint 150; field 2 bytes "ab"; field 5 fixed32; field 6 varint 1758326400.
  const started = 1758326400;
  const varint = (v) => {
    const out = [];
    let x = BigInt(v);
    do {
      let b = Number(x & 0x7fn);
      x >>= 7n;
      if (x) b |= 0x80;
      out.push(b);
    } while (x);
    return out;
  };
  const bytes = Uint8Array.from([0x08, ...varint(150), 0x12, 2, 0x61, 0x62, 0x2d, 1, 2, 3, 4, 0x30, ...varint(started)]);
  assert.equal(protoInt(bytes, 6), started);
  assert.equal(protoInt(bytes, 1), 150);
  assert.equal(protoInt(bytes, 7), null);
  assert.throws(() => protoInt(Uint8Array.from([0x30, 0x80]), 6), /truncated/);
});

test('import-learnt keeps started assignments only, and replaces what was there', () => {
  const db = freshDb();
  const cache = new Database(':memory:');
  cache.exec('CREATE TABLE assignments (id INTEGER PRIMARY KEY, subject_id INTEGER, pb BLOB)');
  const insert = cache.prepare('INSERT INTO assignments (subject_id, pb) VALUES (?, ?)');
  insert.run(22430, Buffer.from([0x18, 0x85, 0x21, 0x30, 0x80, 0xe8, 0xea, 0xc4, 0x06])); // started
  insert.run(22220, Buffer.from([0x18, 0x85, 0x1c])); // not started
  insert.run(21090, null);
  db.prepare("INSERT INTO learnt_ref (subject_id, started_at) VALUES (1, '2020-01-01T00:00:00.000Z')").run();
  assert.deepEqual(importLearnt(db, cache), { started: 1, assignments: 3 });
  assert.deepEqual(db.prepare('SELECT subject_id FROM learnt_ref').pluck().all(), [22430]);
});

test('report readings counts each wrong reading answer by what the split found', () => {
  const db = freshDb();
  const terrain = fixtureTerrain();
  // Learnt: everything in the test terrain except 機嫌, so 嫌 falls back on its own list.
  const learnt = db.prepare('INSERT INTO learnt_ref (subject_id, started_at) VALUES (?, ?)');
  for (const id of terrain.db.prepare('SELECT id FROM subject WHERE id != 22430').pluck().all()) {
    learnt.run(id, '2026-09-01T00:00:00.000Z');
  }
  const overridden = answer(22410, 'とさん');
  load(db, [
    answer(22750, 'げんおそう'), // a source named: 嫌's other reading, 感 → 想 (感想)
    answer(22410, 'とさん'), // shapes only: 倒, vowel shortened
    answer(21460, 'りょう'), // an unrelated item's reading: 両 (たば is now near 旅's たび: v2)
    answer(22410, 'ぬぬぬぬ', { context: 'primed' }), // nothing known (けんおそん is now near 想's そう: v2)
    answer(21460, 'あ'), // one kana, counted apart
    answer(0, 'わ', { context: 'practice' }), // katakana practice
    overridden,
    { attempt_id: overridden.id, axis: 'reading', device: 'test-device', encounter_id: overridden.id, how: 'mark_correct',
      id: '00000000-0000-4000-8000-999999999999', kind: 'override', producer: 'tsurukame',
      session_id: overridden.session_id, subject_id: 22410, ts: '2026-09-25T00:59:00.000Z', v: 1 },
    answer(22410, 'とうさん', { correct: true }), // right: not counted
    answer(22410, 'bankruptcy', { axis: 'meaning' }), // a meaning: not counted
  ]);
  const r = readingReport(db, terrain, { tz: TZ });
  assert.equal(r.wrong, 7);
  assert.equal(r.practiceKana, 1);
  assert.equal(r.markedCorrect, 1);
  assert.equal(r.oneKana.length, 1);
  assert.equal(r.labelled.length, 4);
  assert.equal(r.clean, 3);
  assert.deepEqual(r.tiers, { sourced: 1, shape: 1, unrelated: 1, nothing: 1 });
  assert.equal(r.labelled[0].label.text, "嫌's other reading, or voicing · 感 → 想 (感想)");
  assert.deepEqual(Object.fromEntries(r.kinds),
    { 'R15 none': 1, none: 1, 'split, a source named': 1, 'split, shapes only': 1 });
  // Pieces: 嫌 (other reading), 感 (partner), 倒 (shape), 派 (none), and ぬぬぬぬ's 倒 (missing), 産 (none).
  assert.equal(r.piecesWrong, 6);
  assert.equal(r.piecesNone, 2);
  assert.equal(readingReport(db, terrain, { tz: TZ, since: '2026-09-26' }).wrong, 0);
});

test('an item answered earlier counts as learnt from then on', () => {
  const db = freshDb();
  const terrain = fixtureTerrain();
  // Nothing imported from a cache: 困る is learnt only once the sink has seen it answered.
  load(db, [
    answer(22730, 'こまる', { minute: 1 }),
    answer(22370, 'こまる', { correct: true, minute: 2 }),
    answer(22730, 'こまる', { minute: 3 }),
  ]);
  const r = readingReport(db, terrain, { tz: TZ });
  assert.equal(r.learntFromCache, 0);
  assert.deepEqual(r.labelled.map((x) => x.label.text), ["固's other reading", 'Looks like 困 (困る)']);
});
