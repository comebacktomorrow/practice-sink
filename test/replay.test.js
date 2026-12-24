import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { openDatabase } from '../src/db.js';
import { importLines } from '../src/ingest.js';
import Database from 'better-sqlite3';
import { MEANING_RANKS, RANKED_VERSIONS, replay, ruleOrder, withMainMeaning } from '../src/replay.js';

let n = 0;
const id = () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
const ev = (kind, ts, body) => ({ id: id(), v: 1, ts, device: 'd', producer: 'tsurukame', kind, ...body });

test('the rule order is the fork\'s: exact first, then more sources, look-alikes, shared kanji, id', () => {
  const tiles = [
    { id: 5, sources: ['shares_kanji'] },
    { id: 4, sources: ['visually_similar'] },
    { id: 3, sources: ['meaning_near_miss', 'shares_kanji'] },
    { id: 2, sources: ['meaning_exact'] },
    { id: 1, sources: ['reading_near_miss'] },
  ];
  assert.deepEqual(ruleOrder(tiles).map((t) => t.id), [2, 3, 4, 5, 1]);
  // Affinity sits between the source count and the look-alike rule.
  assert.deepEqual(ruleOrder(tiles, (i) => (i === 1 ? 1 : 0)).map((t) => t.id), [2, 3, 1, 4, 5]);
});

test('replay: history from earlier encounters reorders the tiles; the same encounter does not count', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sink-replay-'));
  const db = openDatabase(path.join(dir, 'sink.sqlite'), { tz: 'Australia/Brisbane' });
  // 域 (10) answered wrong, 領 (20) on the tiles but ranked second behind 地 (30), which is exact.
  const tiles = { offered: [{ subject_id: 30, sources: ['meaning_exact'] }], chosen_sources: [['visually_similar']] };
  const events = [];
  const round = (ts, encounter, via = 'offered', chosen = 20) => {
    const a = ev('answer', ts, { subject_id: 10, axis: 'reading', encounter_id: encounter, checker_result: 'incorrect', is_correct: false });
    events.push(a, ev('annotation', ts, { attempt_id: a.id, candidate_source: 'rung1_local_v5', chosen: [chosen],
      chosen_via: [via], ...tiles }));
  };
  round('2026-09-25T01:00:00Z', 'e1');
  round('2026-09-25T01:00:30Z', 'e1'); // the same encounter: not history for this one
  round('2026-09-26T01:00:00Z', 'e2'); // history now: e1 named 20
  round('2026-09-27T01:00:00Z', 'e3', 'searched', 40); // found by search, never named before
  importLines(db, events.map((e) => JSON.stringify(e)).join('\n'), { source: 't', name: 't' });

  const r = replay(db, null);
  assert.equal(r.scored, 3);
  assert.deepEqual(r.fidelity, { checked: 3, agree: 3 });
  assert.equal(r.withHistory, 1, 'only e2 has an earlier encounter behind it');
  assert.deepEqual([r.all.rule.first, r.all.history.first], [0, 1]);
  assert.deepEqual(r.changes.map((c) => [c.rule, c.history]), [[1, 0]]);
  assert.deepEqual(r.searched, { n: 1, historyNamed: 0 });
});

test('replay with a terrain: meaning links, and a shared part counts only in the same slot', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sink-replay-t-'));
  const db = openDatabase(path.join(dir, 'sink.sqlite'), { tz: 'Australia/Brisbane' });
  // 敵 (10) answered まい. Two tiles read まい exactly and share a radical with 敵: 毎 (11, lower id,
  // 攵-less: the shared radical sits elsewhere) and 枚 (12, 攵 on the right of both). A third, 領-like
  // 13, is a meaning neighbour of 敵 with only a near-miss reading.
  const ins = db.prepare('INSERT INTO subject_ref (id, characters, type, level) VALUES (?, ?, ?, ?)');
  for (const [id, c] of [[10, '敵', 'kanji'], [11, '毎', 'kanji'], [12, '枚', 'kanji'], [13, '仇', 'kanji']]) ins.run(id, c, 'kanji', 20);
  const a = ev('answer', '2026-09-26T01:00:00Z', { subject_id: 10, axis: 'reading', encounter_id: 'e', checker_result: 'incorrect', is_correct: false });
  const ann = ev('annotation', '2026-09-26T01:00:10Z', { attempt_id: a.id, candidate_source: 'rung1_local_v5', chosen: [12],
    chosen_via: ['offered'], chosen_sources: [['reading_exact', 'shares_kanji']],
    offered: [{ subject_id: 11, sources: ['reading_exact', 'shares_kanji'] }, { subject_id: 13, sources: ['reading_near_miss'] }] });
  importLines(db, [a, ann].map((e) => JSON.stringify(e)).join('\n'), { source: 't', name: 't' });

  const t = new Database(':memory:');
  t.exec(`CREATE TABLE subject (id INTEGER, type TEXT, characters TEXT, component_of_count INTEGER);
    CREATE TABLE relation (a INTEGER, b INTEGER, type TEXT, dimension TEXT, directed INTEGER, evidence TEXT, sources TEXT);
    CREATE TABLE part_of_speech (subject INTEGER, position INTEGER, part_of_speech TEXT);
    CREATE VIEW neighbour AS SELECT a AS subject, b AS other, type, evidence FROM relation
      UNION ALL SELECT b AS subject, a AS other, type, evidence FROM relation WHERE directed = 0;`);
  const rel = t.prepare('INSERT INTO relation VALUES (?, ?, ?, ?, 0, ?, ?)');
  rel.run(10, 12, 'same_slot_part', 'visual', JSON.stringify({ via: [{ element: '攵', path: 'right', kanji_at_path: 19 }] }), '["kanjivg"]');
  rel.run(10, 13, 'close_meaning', 'answer_list', '{}', '[]');
  const r = replay(db, { db: t });
  // The rule: 毎 and 枚 tie on two sources; 毎 wins on id. Same slot keeps 枚's part and drops 毎's.
  assert.equal(r.all.rule.first, 0);
  assert.equal(r.all.rule_meaning_same_slot.first, 1);
  assert.equal(r.all.rule_with_meaning.first, 0, 'a meaning link on an unchosen tile moves nothing here');

  // A second encounter where the meaning link decides: 毎 and 仇 both read exactly, one source each,
  // 毎 first on id; 仇 is 敵's meaning neighbour, so with meaning links it has two and comes first.
  const b = ev('answer', '2026-09-27T01:00:00Z', { subject_id: 10, axis: 'reading', encounter_id: 'e2', checker_result: 'incorrect', is_correct: false });
  const ann2 = ev('annotation', '2026-09-27T01:00:10Z', { attempt_id: b.id, candidate_source: 'rung1_local_v5', chosen: [13],
    chosen_via: ['offered'], chosen_sources: [['reading_exact']], offered: [{ subject_id: 11, sources: ['reading_exact'] }] });
  importLines(db, [b, ann2].map((e) => JSON.stringify(e)).join('\n'), { source: 't2', name: 't2' });
  const r2 = replay(db, { db: t });
  assert.deepEqual([r2.all.rule.first, r2.all.rule_with_meaning.first], [0, 1]);
});

test('v6: an exact-English tie goes to the item whose main meaning it is, before the id', () => {
  // 訓 answered "lesson" (2026-10-05): 勉強 (22150) accepts Lesson, 教訓 (22360) has it as its primary.
  const terrain = { db: new Database(':memory:') };
  terrain.db.exec(`CREATE TABLE subject_meaning (subject INTEGER, position INTEGER, meaning TEXT,
    meaning_type TEXT, accepted INTEGER, normalized TEXT);
    INSERT INTO subject_meaning VALUES
      (22150, 0, 'Studies', 'primary', 1, 'studies'), (22150, 1, 'Lesson', 'auxiliary_whitelist', 1, 'lesson'),
      (22360, 0, 'Lesson', 'primary', 1, 'lesson'), (22360, 1, 'Moral', 'secondary', 1, 'moral');`);
  const tiles = [{ id: 22150, sources: ['meaning_exact'] }, { id: 22360, sources: ['meaning_exact'] },
    { id: 9, sources: ['meaning_near_miss'] }];
  assert.deepEqual(ruleOrder(tiles).map((t) => t.id), [22150, 22360, 9], 'v5: by id');
  const v6 = withMainMeaning(tiles, ' Lesson', terrain);
  assert.deepEqual(v6.map((t) => t.main), [0, 2, undefined]);
  assert.deepEqual(ruleOrder(v6).map((t) => t.id), [22360, 22150, 9], 'v6: the main meaning first');
  // It only breaks ties: one more source still wins.
  const more = [{ ...v6[0], sources: ['meaning_exact', 'shares_kanji'] }, v6[1]];
  assert.deepEqual(ruleOrder(more).map((t) => t.id), [22150, 22360]);
  assert.ok(RANKED_VERSIONS.has('rung1_local_v5') && RANKED_VERSIONS.has('rung1_local_v6'));
});

test('v7: an exact match as typed comes first among exact matches, before the source count', () => {
  // 運 answered "carry" (2026-09-26): 運ぶ is "To Carry" and matched only by dropping its "to", with a
  // shared kanji besides; 運 (kanji) is "Carry" as typed. David named 運.
  const terrain = { db: new Database(':memory:') };
  terrain.db.exec(`CREATE TABLE subject_meaning (subject INTEGER, position INTEGER, meaning TEXT,
    meaning_type TEXT, accepted INTEGER, normalized TEXT);
    INSERT INTO subject_meaning VALUES (22090, 0, 'To Carry', 'primary', 1, 'to carry'),
      (21250, 0, 'Carry', 'primary', 1, 'carry'), (21250, 1, 'Luck', 'primary', 1, 'luck');`);
  const tiles = [{ id: 22090, sources: ['meaning_exact', 'shares_kanji'] }, { id: 21250, sources: ['meaning_exact'] }];
  const v6 = withMainMeaning(tiles, 'carry', terrain);
  assert.deepEqual(ruleOrder(v6).map((t) => t.id), [22090, 21250], 'v6: the verb, on its extra source');
  const v7 = withMainMeaning(tiles, 'carry', terrain, MEANING_RANKS.rung1_local_v7);
  assert.deepEqual(v7.map((t) => t.asTyped), [0, 1]);
  assert.deepEqual(ruleOrder(v7).map((t) => t.id), [21250, 22090], 'v7: the kanji, as typed');
  // Typed with its "to", the verb is the one as typed.
  assert.deepEqual(ruleOrder(withMainMeaning(tiles, 'to carry', terrain, MEANING_RANKS.rung1_local_v7)).map((t) => t.id)[0], 22090);
  assert.ok(RANKED_VERSIONS.has('rung1_local_v7'));
});
