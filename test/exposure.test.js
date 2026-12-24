// The contamination join (src/exposure.js; japanese-apps A3, D27): each phone answer joined to
// Sumi's last writing of its kanji before it, on the character.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { openDatabase } from '../src/db.js';
import { importLines } from '../src/ingest.js';
import { band, exposureSummary, kanjiIn, sumiExposure } from '../src/exposure.js';

const here = path.dirname(fileURLToPath(import.meta.url));

let n = 0;
const uuid = () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
const answer = (ts, subject, correct, context = 'normal') => ({ id: uuid(), v: 1, ts, device: 'p', producer: 'tsurukame',
  kind: 'answer', session_id: 's', encounter_id: uuid(), subject_id: subject, axis: 'meaning', context, is_correct: correct,
  checker_result: correct ? 'correct' : 'incorrect', submitted_text: 'x' });

test('exposure: kanjiIn takes the kanji of a word once each, and not 々 or kana', () => {
  assert.deepEqual(kanjiIn('上げる'), ['上']);
  assert.deepEqual(kanjiIn('早々'), ['早']);
  assert.deepEqual(kanjiIn('学校学'), ['学', '校']);
  assert.deepEqual(kanjiIn('アメリカ'), []);
  assert.deepEqual([band(null), band(3), band(24), band(25), band(169)], ['never written', 'within 24 h', 'within 24 h', 'within 7 d', 'over 7 d']);
});

test('exposure: each phone answer has the hours since Sumi last wrote its kanji, joined on the character', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sink-exposure-'));
  const db = openDatabase(path.join(dir, 'sink.sqlite'), { tz: 'Australia/Brisbane' });
  const ref = db.prepare('INSERT INTO subject_ref (id, characters, type, level) VALUES (?, ?, ?, 1)');
  ref.run(20650, '学', 'kanji');
  ref.run(20780, '校', 'kanji');
  ref.run(22050, '学校', 'vocabulary');
  ref.run(20310, '未', 'radical');
  ref.run(20760, '未', 'kanji');
  // Sumi's writings, as the trial vectors carry them, with no subject id (the moved writing has none).
  const sumi = JSON.parse(fs.readFileSync(path.join(here, 'fixtures', 'trial-events.json'), 'utf8'));
  const base = (Array.isArray(sumi) ? sumi : sumi.events ?? sumi.valid ?? []).find((e) => e.producer === 'sumi' && e.kind === 'trial');
  assert.ok(base, 'a Sumi trial in the fixture to copy');
  const writing = (ts, char, fn = 'check') => {
    const e = JSON.parse(JSON.stringify(base));
    Object.assign(e, { id: uuid(), ts, char, function: fn });
    if (e.target) e.target = { ...e.target, subject_id: null };
    if ('subject_id' in e) e.subject_id = null;
    return e;
  };
  const events = [
    writing('2026-11-01T00:00:00Z', '学', 'introduce'),
    writing('2026-11-02T00:00:00Z', '校', 'practise'),
    writing('2026-11-03T12:00:00Z', '未'),
    answer('2026-10-31T00:00:00Z', 20650, true), // before any writing: never written
    answer('2026-11-01T06:00:00Z', 20650, false), // 学, 6 h after
    answer('2026-11-02T03:00:00Z', 22050, true), // 学校: 校 at 3 h is the nearest
    answer('2026-11-10T00:00:00Z', 20650, true, 'lesson_quiz'), // 学, 9 days after, not an ordinary review
    answer('2026-11-04T00:00:00Z', 20310, true), // the radical 未: not joined
    answer('2026-11-04T00:00:00Z', 20760, false), // the kanji 未, 12 h after
  ];
  const result = importLines(db, events.map((e) => JSON.stringify(e)).join('\n'), { source: 't', name: 't' });
  assert.equal(db.prepare("SELECT COUNT(*) FROM events WHERE producer = 'sumi'").pluck().get(), 3, JSON.stringify(result));

  const rows = sumiExposure(db);
  const by = (subject, ts) => rows.find((r) => r.subject_id === subject && r.ts === ts);
  assert.equal(by(20650, '2026-10-31T00:00:00Z').hours, null);
  assert.deepEqual([by(20650, '2026-11-01T06:00:00Z').hours, by(20650, '2026-11-01T06:00:00Z').sumi_function], [6, 'introduce']);
  const word = by(22050, '2026-11-02T03:00:00Z');
  assert.deepEqual([word.kanji, word.sumi_char, word.hours, word.writings], [['学', '校'], '校', 3, 2]);
  assert.equal(by(20650, '2026-11-10T00:00:00Z').hours, 216);
  const radical = by(20310, '2026-11-04T00:00:00Z');
  assert.deepEqual([radical.kanji, radical.hours], [[], null]);
  assert.equal(by(20760, '2026-11-04T00:00:00Z').hours, 12);

  const g = exposureSummary(rows, { firstWriting: '2026-11-01T00:00:00Z' });
  assert.deepEqual(g.kanji, { 'within 24 h': { answers: 2, wrong: 2 } });
  assert.deepEqual(g.word, { 'within 24 h': { answers: 1, wrong: 0 } });
  assert.equal(sumiExposure(db, { since: '2026-11-03' }).length, 3);
});
