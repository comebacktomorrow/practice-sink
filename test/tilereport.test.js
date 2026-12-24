import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import Database from 'better-sqlite3';
import { openDatabase } from '../src/db.js';
import { importLines } from '../src/ingest.js';
import { tileReport } from '../src/tilereport.js';

let n = 0;
const id = () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
const ev = (kind, ts, body) => ({ id: id(), v: 1, ts, device: 'd', producer: 'tsurukame', kind, ...body });

test('tiles: sources credited on the chosen tile, searches and the asked item kept apart, and the gate', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sink-tiles-'));
  const db = openDatabase(path.join(dir, 'sink.sqlite'), { tz: 'Australia/Brisbane' });
  const a1 = ev('answer', '2026-09-26T01:00:00Z', { subject_id: 21260, axis: 'meaning', context: 'normal', is_correct: false });
  const a2 = ev('answer', '2026-09-26T01:01:00Z', { subject_id: 21490, axis: 'meaning', context: 'normal', is_correct: false });
  const a3 = ev('answer', '2026-09-26T01:02:00Z', { subject_id: 21510, axis: 'reading', context: 'normal', is_correct: false });
  const a4 = ev('answer', '2026-09-26T01:03:00Z', { subject_id: 555, axis: 'meaning', context: 'normal', is_correct: false });
  const ann = (a, extra) => ev('annotation', a.ts, { attempt_id: a.id, candidate_source: 'rung1_local_v5', ...extra });
  const events = [a1, a2, a3, a4,
    // 非 "guilt": 罪 chosen from the tiles, carrying two sources; two other tiles shown.
    ann(a1, { chosen: [21400], chosen_via: ['offered'], chosen_sources: [['meaning_exact', 'visually_similar']],
      offered: [{ subject_id: 21040, sources: ['visually_similar'] }, { subject_id: 21390, sources: ['meaning_exact'] }] }),
    // The asked item chosen by search: the old slip, not a candidate.
    ann(a2, { chosen: [21490], chosen_via: ['searched'], offered: [] }),
    // A category: no item.
    ann(a3, { chosen: [], chosen_via: [], route: ['drew_a_blank'], offered: [] }),
    // After the review, an item found by search: gate evidence. 555 -> 20610 has no relation.
    ev('reflection', '2026-09-26T02:00:00Z', { attempt_id: a4.id, chosen: [20610], chosen_via: ['searched'] }),
  ];
  importLines(db, events.map((e) => JSON.stringify(e)).join('\n'), { source: 't', name: 't' });
  const t = new Database(':memory:');
  t.exec('CREATE TABLE neighbour (subject INTEGER, other INTEGER, type TEXT, dimension TEXT, direction TEXT, evidence TEXT, sources TEXT)');
  const r0 = tileReport(db, { db: t });
  assert.deepEqual([r0.searchedPairs[0].relations, r0.searchedPairs[0].twoSteps], [[], []]);
  assert.deepEqual(r0.positions, {}, 'rows from before 2026-09-28 carry no position');
  // 555 and 20610 are joined through 700 (as 低 and 短 through 低い): shared meaning both ways. A
  // shared component through 701 is not followed: it joins almost anything to anything.
  const n = t.prepare('INSERT INTO neighbour (subject, other, type, evidence) VALUES (?, ?, ?, ?)');
  for (const [a, b, type] of [[555, 700, 'shared_meaning'], [700, 20610, 'shared_meaning'],
    [555, 701, 'shared_component'], [701, 20610, 'shared_component']]) {
    n.run(a, b, type, '{}');
    n.run(b, a, type, '{}');
  }
  const r = tileReport(db, { db: t });
  assert.deepEqual(r.searchedPairs[0].twoSteps, [{ via: 700, first: ['shared_meaning'], second: ['shared_meaning'] }]);
  assert.deepEqual([r.annotations, r.categories, r.itself, r.offered, r.searched], [3, 1, 1, 1, 0]);
  assert.deepEqual(r.tiles, [3]);
  assert.deepEqual(r.sources, {
    meaning_exact: { shown: 2, chosen: 1 }, visually_similar: { shown: 2, chosen: 1 },
  });
  assert.equal(r.searchedPairs.length, 1);
  assert.deepEqual([r.searchedPairs[0].asked, r.searchedPairs[0].chosen, r.searchedPairs[0].relations], [555, 20610, []]);
});

test('tiles: containment is followed to the bottom, through a radical that is also a kanji', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sink-tiles-contains-'));
  const db = openDatabase(path.join(dir, 'sink.sqlite'), { tz: 'Australia/Brisbane' });
  // 資金 (22490) "free", accounted 欠 (23210) afterwards: 資金 ⊃ 資 (21450) ⊃ 次 (radical 23220) = 次 (kanji
  // 23230) ⊃ 欠. Four steps; no direct relation and nothing two steps away.
  const a = ev('answer', '2026-10-03T12:52:31Z', { subject_id: 22490, axis: 'meaning', context: 'normal', is_correct: false });
  importLines(db, [a, ev('reflection', a.ts, { attempt_id: a.id, chosen: [23210], chosen_via: ['searched'] })]
    .map((e) => JSON.stringify(e)).join('\n'), { source: 't', name: 't' });
  const t = new Database(':memory:');
  t.exec('CREATE TABLE neighbour (subject INTEGER, other INTEGER, type TEXT, dimension TEXT, direction TEXT, evidence TEXT, sources TEXT)');
  const n = t.prepare("INSERT INTO neighbour (subject, other, type, direction, evidence) VALUES (?, ?, ?, ?, '{}')");
  for (const [whole, part] of [[22490, 21450], [21450, 23220], [23230, 23210]]) {
    n.run(whole, part, 'has_component', 'to');
    n.run(part, whole, 'has_component', 'from');
  }
  n.run(23220, 23230, 'twin', null);
  n.run(23230, 23220, 'twin', null);
  const r0 = tileReport(db, { db: t });
  assert.deepEqual(r0.searchedPairs[0].contains.map((c) => [c.id, c.how]),
    [[22490, null], [21450, 'has'], [23220, 'has'], [23230, 'twin'], [23210, 'has']]);
  // Containment goes down only: from 欠 up to 資金 is not a path, but the pair is checked both ways.
  t.exec("DELETE FROM neighbour WHERE type = 'twin'");
  assert.equal(tileReport(db, { db: t }).searchedPairs[0].contains, undefined, 'no twin, no path');
});

test('tiles: where the chosen tile sat, by the order shown', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sink-tiles-pos-'));
  const db = openDatabase(path.join(dir, 'sink.sqlite'), { tz: 'Australia/Brisbane' });
  const events = [];
  const pick = (ts, order, position, others) => {
    const a = ev('answer', ts, { subject_id: 21260, axis: 'meaning', context: 'normal', is_correct: false });
    events.push(a, ev('annotation', ts, {
      attempt_id: a.id, candidate_source: 'rung1_local_v5', chosen: [21400], chosen_via: ['offered'],
      chosen_sources: [['meaning_exact']], chosen_positions: [position], tile_order: order,
      offered: Array.from({ length: others }, (_, i) => ({ subject_id: 2000 + i, sources: ['shares_kanji'] })),
    }));
  };
  pick('2026-09-28T01:00:00Z', 'ranked', 0, 3);
  pick('2026-09-28T01:01:00Z', 'ranked', 2, 3);
  pick('2026-09-28T01:02:00Z', 'shuffled', 1, 1);
  importLines(db, events.map((e) => JSON.stringify(e)).join('\n'), { source: 't', name: 't' });
  const r = tileReport(db, null);
  assert.deepEqual(r.positions.ranked, { n: 2, first: 1, chance: 0.5, at: { 0: 1, 2: 1 } });
  assert.deepEqual(r.positions.shuffled, { n: 1, first: 0, chance: 0.5, at: { 1: 1 } });
});
