import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import { causes, changeKinds, HABIT_MIN_WORDS } from '../src/causes.js';
import { openDatabase } from '../src/db.js';
import { importLines } from '../src/ingest.js';
import { Terrain, splitLabel } from '../src/readingsplit.js';

// David's cases from the 2026-11-20 snapshot: rendaku put where none belongs on 市町村, 強制 and 倒産
// (a habit: three different words), and 登山 answered とさん in two encounters (held).
const WORDS = { 22410: '倒産', 5001: '市町村', 5002: '強制', 5003: '登山' };

function sink() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sink-causes-'));
  const db = openDatabase(path.join(dir, 'sink.sqlite'), { tz: 'Australia/Brisbane' });
  const ref = db.prepare('INSERT INTO subject_ref (id, characters, type, level) VALUES (?, ?, ?, ?)');
  for (const [id, ch] of Object.entries(WORDS)) ref.run(Number(id), ch, 'vocabulary', 20);
  return db;
}

let n = 0;
const id = () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
const base = (kind, ts) => ({ id: id(), v: 1, ts, device: 'd', producer: 'tsurukame', kind });
const answer = (ts, subject, encounter, text) => ({
  ...base('answer', ts), subject_id: subject, axis: 'reading', context: 'normal', encounter_id: encounter,
  session_id: 's', checker_result: 'incorrect', is_correct: false, marked: true, submitted_text: text, raw_text: text,
  assignment: { srs_stage: 3 },
});
const account = (ts, attempt, route) => ({
  ...base('annotation', ts), attempt_id: attempt.id, chosen: [], chosen_via: [], route: [route],
});
const load = (db, events) => importLines(db, events.map((e) => JSON.stringify(e)).join('\n'), { source: 't', name: 't' });

// A reading split label with one sound-change piece, as the receiver would make it.
const rendaku = (how) => ({ class: 'split', pieces: [{ source: 'sound_change', class: 'R4', changes: ['rendaku'],
  kana: how === 'added' ? 'さん' : 'ざん', typed: how === 'added' ? 'ざん' : 'さん' }] });

test('changeKinds: one kind per change the split names; whole matches name none', () => {
  assert.deepEqual(changeKinds(null), []);
  assert.deepEqual(changeKinds({ class: 'R15', pieces: null }), []);
  assert.deepEqual(changeKinds({ class: 'R12', pieces: [] }), ['read kanji by kanji (R12)']);
  assert.deepEqual(changeKinds(rendaku('added')), ['rendaku added']);
  assert.deepEqual(changeKinds({ class: 'split', pieces: [
    { source: 'right' },
    { source: 'shape', labels: ['voicing'], kana: 'じ', typed: 'し' },
    { source: 'shape', labels: ['vowel_length', 'dropped_mora'], kana: 'とう', typed: 'と' },
    { source: 'other_reading', class: 'R9' },
    { source: 'partner', class: 'R19' },
  ] }), ['voicing dropped', 'vowel shortened', 'on and kun swapped (R9)', "a partner's reading (R19)"]);
});

test('changeKinds reads the real split: 手紙 てかみ is rendaku missed', () => {
  const db = new Database(':memory:');
  db.exec(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'reading-split-terrain.sql'), 'utf8'));
  const label = splitLabel(new Terrain(db), { asked: 22060, typed: 'てかみ' });
  assert.equal(label.text, '紙: rendaku missed, or voicing');
  assert.deepEqual(changeKinds(label), ['rendaku missed']);
});

test('causes: held across encounters, a habit on three words, counted by account', () => {
  const db = sink();
  const a = answer('2026-11-01T01:00:00.000Z', 5001, 'e1', 'しちょうぞん');
  const b = answer('2026-11-02T01:00:00.000Z', 5002, 'e2', 'きょうぜい');
  const c = answer('2026-11-03T01:00:00.000Z', 22410, 'e3', 'とざん');
  const d1 = answer('2026-11-04T01:00:00.000Z', 5003, 'e4', 'とさん');
  const d2 = answer('2026-11-05T01:00:00.000Z', 5003, 'e5', 'とさん');
  const giveUp = answer('2026-11-05T02:00:00.000Z', 5003, 'e6', 'あ');
  load(db, [a, b, c, d1, d2, giveUp,
    account('2026-11-01T01:00:10.000Z', a, 'near_miss'),
    account('2026-11-02T01:00:10.000Z', b, 'near_miss'),
    account('2026-11-03T01:00:10.000Z', c, 'drew_a_blank'),
    account('2026-11-04T01:00:10.000Z', d1, 'near_miss'),
    account('2026-11-05T01:00:10.000Z', d2, 'typo'),
  ]);
  const labelOf = (row) => (row.subject_id === 5003 ? rendaku('missed') : rendaku('added'));
  const r = causes(db, null, { labelOf });

  assert.equal(r.rows.length, 5, 'the one-character give-up is left out');
  const held = r.rows.filter((x) => x.held).map((x) => x.text);
  assert.deepEqual(held, ['とさん', 'とさん']);

  assert.equal(HABIT_MIN_WORDS, 3);
  assert.deepEqual(r.habits.map((h) => [h.kind, h.words, h.answers]), [['rendaku added', 3, 3]],
    'rendaku missed is on one word only, so it is no habit');
  assert.deepEqual(r.habits[0].accounts, { 'Near Miss': 2, Forgot: 1 });
  assert.deepEqual(r.habits[0].examples, ['市町村 しちょうぞん', '強制 きょうぜい', '倒産 とざん']);

  assert.deepEqual(r.byAccount['Near Miss'], { answers: 3, held: 1, habit: 2 });
  assert.deepEqual(r.byAccount.Typo, { answers: 1, held: 1, habit: 0 });

  // A window still judges held over the whole history.
  const late = causes(db, null, { since: '2026-11-05', labelOf });
  assert.equal(late.rows.length, 1);
  assert.equal(late.rows[0].held, true);
  assert.deepEqual(late.habits, []);
});

test('causes without a terrain: held only, no kinds', () => {
  const db = sink();
  load(db, [answer('2026-11-04T01:00:00.000Z', 5003, 'e1', 'とさん')]);
  const r = causes(db, null);
  assert.equal(r.terrain, null);
  assert.deepEqual(r.rows[0].kinds, []);
  assert.deepEqual(r.habits, []);
});
