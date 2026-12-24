import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import Database from 'better-sqlite3';
import { openDatabase, ROLLUP_TABLES } from '../src/db.js';
import { importLines, rebuildRollups } from '../src/ingest.js';
import { repeats, verdicts, x1 } from '../src/patterns.js';
import { meaningKey } from '../src/rollups.js';

// The cases are David's: 非 answered "guilt" day after day and accounted as 罪 (TAXONOMY.md §11c),
// and 非 answered ざい and "crime" in one encounter, both 罪's (X1).
const HI = 21260;
const TSUMI = 21400;
const KANASHII = 21040;

function sink() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sink-patterns-'));
  const db = openDatabase(path.join(dir, 'sink.sqlite'), { tz: 'Australia/Brisbane' });
  const ref = db.prepare('INSERT INTO subject_ref (id, characters, type, level) VALUES (?, ?, ?, ?)');
  ref.run(HI, '非', 'kanji', 31);
  ref.run(TSUMI, '罪', 'kanji', 32);
  ref.run(KANASHII, '悲', 'kanji', 33);
  ref.run(22440, '罪', 'vocabulary', 32);
  return db;
}

let n = 0;
const id = () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
const base = (kind, ts) => ({ id: id(), v: 1, ts, device: 'd', producer: 'tsurukame', kind });
const answer = (ts, encounter, axis, text, extra = {}) => ({
  ...base('answer', ts), subject_id: HI, axis, context: 'normal', encounter_id: encounter, session_id: 's',
  checker_result: 'incorrect', is_correct: false, marked: true, submitted_text: text, raw_text: text,
  assignment: { srs_stage: 3 }, ...extra,
});
const account = (kind, ts, attempt, chosen, extra = {}) => ({
  ...base(kind, ts), attempt_id: attempt.id, chosen, chosen_via: chosen.map(() => 'offered'),
  route: chosen.length ? ['another_character'] : [], ...extra,
});
const load = (db, events) =>
  importLines(db, events.map((e) => JSON.stringify(e)).join('\n'), { source: 't', name: 't' });

test('the meaning key is the checker\'s rule', () => {
  assert.equal(meaningKey('\tTo  Knock-Over. '), 'to  knock over');
  assert.equal(meaningKey("Driver's/Licence"), 'driverslicence');
});

test('repeats: separate encounters, the latest account of each attempt, agreement', () => {
  const db = sink();
  const a1 = answer('2026-09-23T01:00:00.000Z', 'e1', 'meaning', 'Guilt');
  const a2 = answer('2026-09-24T01:00:00.000Z', 'e2', 'meaning', 'guilt ');
  const a2again = answer('2026-09-24T01:01:00.000Z', 'e2', 'meaning', 'guilt', { context: 'retry' });
  const a3 = answer('2026-09-25T01:00:00.000Z', 'e3', 'meaning', 'guilt');
  const giveUp1 = answer('2026-09-23T02:00:00.000Z', 'e4', 'meaning', 'a');
  const giveUp2 = answer('2026-09-24T02:00:00.000Z', 'e5', 'meaning', 'a');
  load(db, [
    a1, a2, a2again, a3, giveUp1, giveUp2,
    account('annotation', '2026-09-23T01:00:10.000Z', a1, [TSUMI]),
    // In review 悲, then 罪 after the review: the later account is the one that counts.
    account('annotation', '2026-09-24T01:00:10.000Z', a2, [KANASHII]),
    account('reflection', '2026-09-24T01:10:00.000Z', a2, [TSUMI], { labels_shown: false }),
    // A verdict alone says nothing about the cause, so the annotation stands.
    account('annotation', '2026-09-25T01:00:10.000Z', a3, [TSUMI]),
    account('reflection', '2026-09-25T01:10:00.000Z', a3, [], { labels_shown: true, label_verdict: 'agree' }),
  ]);
  const [g, ...rest] = repeats(db);
  assert.equal(rest.length, 0, 'one-character give-ups are not repeats');
  assert.equal(g.characters, '非');
  assert.deepEqual([g.axis, g.text, g.encounters, g.first, g.last], ['meaning', 'guilt', 3, '2026-09-23', '2026-09-25']);
  assert.deepEqual(g.accounts.map((a) => a.said), ['罪 (kanji)', '罪 (kanji)', '罪 (kanji)']);
  assert.equal(g.agree, true);
});

test('repeats: an account naming the asked item itself never counts as agreement', () => {
  const db = sink();
  const a1 = answer('2026-09-22T01:00:00.000Z', 'e1', 'meaning', 'attain');
  const a2 = answer('2026-09-23T01:00:00.000Z', 'e2', 'meaning', 'attain');
  load(db, [
    a1, a2,
    account('annotation', '2026-09-22T01:00:10.000Z', a1, [HI]),
    account('annotation', '2026-09-23T01:00:10.000Z', a2, [HI]),
  ]);
  const [g] = repeats(db);
  assert.deepEqual(g.accounts.map((a) => a.said), ['非 (itself)', '非 (itself)']);
  assert.equal(g.agree, null);
});

function terrain() {
  const t = new Database(':memory:');
  t.exec(`CREATE TABLE subject_meaning (subject INTEGER, normalized TEXT, accepted INTEGER);
          CREATE TABLE subject_reading (subject INTEGER, hiragana TEXT)`);
  const m = t.prepare('INSERT INTO subject_meaning VALUES (?, ?, ?)');
  const r = t.prepare('INSERT INTO subject_reading VALUES (?, ?)');
  m.run(TSUMI, 'crime', 1);
  r.run(TSUMI, 'ざい');
  m.run(HI, 'injustice', 1);
  r.run(HI, 'ひ');
  // 犯 takes "crime" too, but is read はん: one axis only, so not X1.
  m.run(21390, 'crime', 1);
  r.run(21390, 'はん');
  // An item that is both, but not learnt.
  m.run(9999, 'crime', 1);
  r.run(9999, 'ざい');
  // A blacklisted meaning is not the other item's answer.
  m.run(KANASHII, 'crime', 0);
  r.run(KANASHII, 'ざい');
  return { db: t };
}

test('x1: both axes of one encounter answered as the same learnt item', () => {
  const db = sink();
  db.prepare('INSERT INTO learnt_ref (subject_id, started_at) VALUES (?, ?)').run(TSUMI, '2025-01-01');
  db.prepare('INSERT INTO learnt_ref (subject_id, started_at) VALUES (?, ?)').run(21390, '2025-01-01');
  db.prepare('INSERT INTO learnt_ref (subject_id, started_at) VALUES (?, ?)').run(KANASHII, '2025-01-01');
  const reading = answer('2026-09-24T04:49:00.000Z', 'e1', 'reading', 'ザイ');
  const meaning = answer('2026-09-24T04:49:10.000Z', 'e1', 'meaning', 'Crime');
  // One axis wrong in another encounter: never X1.
  const alone = answer('2026-09-25T04:49:10.000Z', 'e2', 'meaning', 'crime');
  // Both wrong, but pointing at different items.
  const split1 = answer('2026-09-26T04:49:00.000Z', 'e3', 'reading', 'はん');
  const split2 = answer('2026-09-26T04:49:10.000Z', 'e3', 'meaning', 'injustices');
  load(db, [reading, meaning, alone, split1, split2,
    account('annotation', '2026-09-24T04:49:20.000Z', meaning, [TSUMI])]);
  const r = x1(db, terrain());
  assert.equal(r.encounters, 2);
  assert.equal(r.found.length, 1);
  const [f] = r.found;
  assert.deepEqual([f.encounter_id, f.characters], ['e1', '非']);
  assert.deepEqual(f.as, [{ subject_id: TSUMI, characters: '罪 (kanji)', meanings: ['crime'], readings: ['ざい'] }]);
  assert.deepEqual(f.accounts, ['罪 (kanji)']);
});

test('verdicts: by where the label came from, including reflections from before sources were named', () => {
  const db = sink();
  const a1 = answer('2026-09-25T01:00:00.000Z', 'e1', 'reading', 'じょう');
  const a2 = answer('2026-09-26T01:00:00.000Z', 'e2', 'reading', 'げんおそう');
  const a3 = answer('2026-09-26T02:00:00.000Z', 'e3', 'meaning', 'guilt');
  load(db, [
    a1, a2, a3,
    account('reflection', '2026-09-25T01:10:00.000Z', a1, [], {
      labels_shown: true, label_verdict: 'disagree', label_version: 'kana_diff_v1', system_label: { near: false },
    }),
    account('reflection', '2026-09-26T01:10:00.000Z', a2, [], {
      labels_shown: true, label_verdict: 'agree', label_source: 'sink', label_source_version: 'reading_split_v1',
      label_text: '嫌 as in 機嫌 · 感 → 想 (感想)',
    }),
    // A second reflection on the same attempt replaces the first: one verdict per attempt.
    account('reflection', '2026-09-26T01:10:05.000Z', a2, [], {
      labels_shown: true, label_verdict: 'agree', label_source: 'sink', label_source_version: 'reading_split_v1',
      label_text: '嫌 as in 機嫌 · 感 → 想 (感想)',
    }),
    // No verdict given: not counted.
    account('reflection', '2026-09-26T02:10:00.000Z', a3, [TSUMI], { labels_shown: true, label_source: 'device' }),
  ]);
  const r = verdicts(db);
  assert.deepEqual(r.counts, [
    ['device reading', { agree: 0, disagree: 1 }],
    ['sink reading', { agree: 1, disagree: 0 }],
  ]);
  assert.equal(r.rows[1].label_text, '嫌 as in 機嫌 · 感 → 想 (感想)');
  assert.equal(r.rows[0].label_version, 'kana_diff_v1');
});

test('the new records rebuild exactly as they were written', () => {
  const db = sink();
  const a = answer('2026-09-24T01:00:00.000Z', 'e1', 'meaning', 'guilt');
  load(db, [a, account('annotation', '2026-09-24T01:00:10.000Z', a, [TSUMI])]);
  const dump = () => ['wrong_answer', 'account'].map((t) => db.prepare(`SELECT * FROM ${t} ORDER BY 1`).all());
  const before = dump();
  assert.equal(before[0].length, 1);
  assert.equal(before[1].length, 1);
  rebuildRollups(db, { tables: ROLLUP_TABLES });
  assert.deepEqual(dump(), before);
});
