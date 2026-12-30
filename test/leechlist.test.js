// The leech list (src/leechlist.js): what goes on it, that it is taken once, its halves, and what the feed sends.
// Every number here is made up.

import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';
import { openDatabase, ROLLUP_TABLES } from '../src/db.js';
import { importLines, rebuildRollups } from '../src/ingest.js';
import { copyLeechList, halfHash, halfOf, leechListStatus, makeLeechList, releaseLeechList } from '../src/leechlist.js';
import { createSumiFeed, sumiFeed } from '../src/readapi.js';
import { tempDir } from './tmp.js';

const NOW = new Date('2026-10-07T00:00:00Z');

/** One, two and four are leeches; three is burned, five scores too little, six has no streak, seven never passed. */
function sink() {
  const db = openDatabase(path.join(tempDir('sink-leechlist-'), 'sink.sqlite'), { tz: 'Australia/Brisbane' });
  const passed = '2026-04-01T00:00:00.000Z';
  const rows = [
    ['一', 6, passed, null, 5, 1], ['二', 2, passed, null, 6, 2], ['三', 9, passed, passed, 9, 1], ['四', 7, passed, null, 4, 1],
    ['五', 5, passed, null, 1, 4], ['六', 3, passed, null, 8, 0], ['七', 3, null, null, 8, 1],
  ];
  rows.forEach(([c, stage, pass, burn, wrong, streak], i) => {
    const id = 900001 + i;
    db.prepare("INSERT INTO subject_ref (id, type, level, characters) VALUES (?, 'kanji', 1, ?)").run(id, c);
    db.prepare('INSERT INTO learnt_ref (subject_id, started_at, srs_stage, passed_at, burned_at) VALUES (?, ?, ?, ?, ?)').run(id, '2026-01-10T00:00:00.000Z', stage, pass, burn);
    db.prepare(`INSERT INTO lifetime_ref (subject_id, meaning_correct, meaning_incorrect, meaning_current_streak, meaning_max_streak,
      reading_correct, reading_incorrect, reading_current_streak, reading_max_streak, percentage_correct, hidden)
      VALUES (?, 10, ?, ?, 9, 10, 0, 9, 9, NULL, 0)`).run(id, wrong, streak);
  });
  db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('wk_reference_synced_at', '2026-10-06T20:00:00.000Z')").run();
  return db;
}
let n = 0;
const send = (db, kind, body) => importLines(db, JSON.stringify({ id: `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`, v: 1,
  ts: '2026-10-06T01:00:00.000Z', device: 'd', producer: 'sumi', kind, ...body }), { source: 'fixture', name: `f${n}` });
const sheet = (chars, taught) => ({ function: 'introduce', chars, taught, end: taught ? 'finished' : 'left',
  started_at: '2026-10-06T00:58:00.000Z', ended_at: '2026-10-06T01:00:00.000Z', planned: 9, written: 9, added_repeats: 0, rewrites: 0, strays: 0, abandoned: 0 });

test("the halves are Sumi's: the same hash, the same vectors", () => {
  assert.equal(halfHash(''), 2872998923);
  assert.equal(halfHash('a'), 444641715);
  assert.equal(halfOf('検'), 'held');
  assert.equal(halfOf('提'), 'lead');
});

test('the list holds passed, unburned leeches at any stage, with the score they had', () => {
  const db = sink();
  assert.deepEqual(leechListStatus(db), { made: null, released: null });
  assert.equal(sumiFeed(db, null, { now: NOW }).leeches, null);
  makeLeechList(db, { now: NOW });
  const { leeches } = sumiFeed(db, null, { now: NOW });
  assert.deepEqual(leeches, { made: '2026-10-07', released: null, kanji: {
    一: { score: 5, half: halfOf('一') }, 二: { score: 2.121, half: halfOf('二') }, 四: { score: 4, half: halfOf('四') } } });
});

test('it is taken once, and nothing WaniKani says later changes it', () => {
  const db = sink();
  makeLeechList(db, { now: NOW });
  const before = sumiFeed(db, null, { now: NOW }).leeches;
  assert.throws(() => makeLeechList(db, { now: NOW }), /already made/);
  db.prepare('UPDATE lifetime_ref SET meaning_current_streak = 1, meaning_incorrect = 9').run();
  db.prepare("UPDATE learnt_ref SET burned_at = '2026-10-07T00:00:00.000Z' WHERE subject_id = 900001").run();
  rebuildRollups(db, { tables: ROLLUP_TABLES });
  assert.deepEqual(sumiFeed(db, null, { now: NOW }).leeches, before);
});

test('it is not taken from an old WaniKani copy, or an empty one', () => {
  const db = sink();
  assert.throws(() => makeLeechList(db, { now: new Date('2026-10-08T00:00:00Z') }), /sync it first/);
  db.prepare('DELETE FROM lifetime_ref').run();
  assert.throws(() => makeLeechList(db, { now: NOW }), /no leeches/);
  db.prepare("DELETE FROM meta WHERE key = 'wk_reference_synced_at'").run();
  assert.throws(() => makeLeechList(db, { now: NOW }), /never/);
  assert.equal(leechListStatus(db).made, null);
});

test('it counts what Sumi had taught when it was made, and has since', () => {
  const db = sink();
  send(db, 'sheet', sheet(['一'], true));
  send(db, 'sheet', sheet(['二'], false));   // a lesson left part-way teaches nothing
  makeLeechList(db, { now: NOW });
  const sum = (k) => { const s = leechListStatus(db); return s.lead[k] + s.held[k]; };
  assert.deepEqual([sum('kanji'), sum('taught_before'), sum('taught_now')], [3, 1, 1]);
  send(db, 'sheet', sheet(['四', '七'], true));
  assert.deepEqual([sum('kanji'), sum('taught_before'), sum('taught_now')], [3, 1, 2]);
});

test('a test store: what was taught there counts, and it can take the same list', () => {
  const live = sink(), other = sink();
  send(other, 'sheet', sheet(['四'], true));
  assert.throws(() => copyLeechList(other, live), /no leech list/);
  makeLeechList(live, { now: NOW, other });
  assert.equal(live.prepare("SELECT taught_before FROM leech_list WHERE char = '四'").pluck().get(), 1);
  other.prepare('UPDATE lifetime_ref SET meaning_incorrect = 20').run();
  makeLeechList(other, { now: NOW });
  releaseLeechList(other, { now: NOW });
  copyLeechList(other, live);
  assert.deepEqual(sumiFeed(other, null, { now: NOW }).leeches, sumiFeed(live, null, { now: NOW }).leeches);
});

test('the feed is made again when the list is made and when it is released', () => {
  const db = sink();
  const feed = createSumiFeed({ db, terrain: null, now: () => NOW });
  const first = feed().etag;
  assert.throws(() => releaseLeechList(db, { now: NOW }), /no leech list/);
  makeLeechList(db, { now: NOW });
  const made = feed();
  assert.notEqual(made.etag, first);
  releaseLeechList(db, { now: NOW });
  const released = JSON.parse(feed().text).leeches;
  assert.equal(released.released, '2026-10-07');
  assert.deepEqual(released.kanji, JSON.parse(made.text).leeches.kanji);
  assert.throws(() => releaseLeechList(db, { now: NOW }), /already released/);
});
