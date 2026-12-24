import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { openDatabase } from '../src/db.js';
import { importLines } from '../src/ingest.js';
import { outcome, retypeReport } from '../src/retypes.js';

test('what a retype did', () => {
  const acc = ['ゆうやけ'];
  assert.equal(outcome('reading', 'ゆやけ', { text: 'ゆうやけ', is_correct: true }, acc), 'fixed');
  assert.equal(outcome('reading', 'ゆやけ', { text: 'ゆやけ', is_correct: false }, acc), 'same');
  assert.equal(outcome('reading', 'よやけ', { text: 'ゆやけ', is_correct: false }, acc), 'closer');
  assert.equal(outcome('reading', 'ゆやけ', { text: 'よやけ', is_correct: false }, acc), 'further');
  assert.equal(outcome('reading', 'ゆやけ', { text: 'ゆうやき', is_correct: false }, acc), 'sideways');
  assert.equal(outcome('meaning', 'sunrise', { text: 'a', is_correct: false }, ['Sunset']), 'gave_up');
});

let n = 0;
const uid = () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
const base = (kind, ts) => ({ id: uid(), v: 1, ts, device: 'd', producer: 'tsurukame', kind });
const answer = (ts, enc, text, correct) => ({
  ...base('answer', ts), subject_id: 4000, axis: 'reading', context: 'normal', encounter_id: enc, session_id: 's',
  checker_result: correct ? 'precise' : 'incorrect', is_correct: correct, marked: true, submitted_text: text, raw_text: text,
  accepted_answers_snapshot: { primary: ['ゆうやけ'], alternate: [] }, assignment: { srs_stage: 3 },
});

test('report retypes: by account, seen or not, and changed after the review', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sink-retypes-'));
  const db = openDatabase(path.join(dir, 'sink.sqlite'), { tz: 'Australia/Brisbane' });
  const a1 = answer('2026-11-22T01:00:00.000Z', 'e1', 'ゆやけ', false);
  const a2 = answer('2026-11-22T01:00:10.000Z', 'e1', 'よやけ', false); // further, before any reveal
  const a3 = answer('2026-11-22T01:00:20.000Z', 'e1', 'ゆうやけ', true); // fixed, after a reveal
  const reveal = { ...base('reveal', '2026-11-22T01:00:15.000Z'), subject_id: 4000, encounter_id: 'e1', session_id: 's', axis_asked: 'reading', axes_shown: ['reading'] };
  const lines = [
    a1, { ...base('annotation', '2026-11-22T01:00:05.000Z'), attempt_id: a1.id, session_id: 's', route: ['typo'], chosen: [], chosen_via: [] },
    a2, { ...base('annotation', '2026-11-22T01:00:12.000Z'), attempt_id: a2.id, session_id: 's', route: ['near_miss'], chosen: [], chosen_via: [] },
    reveal, a3,
    { ...base('reflection', '2026-11-22T01:10:00.000Z'), attempt_id: a1.id, route: ['drew_a_blank'], chosen: [], review_answer: 'changed' },
  ].map((e) => JSON.stringify(e)).join('\n');
  importLines(db, lines, { source: 't', name: 't' });
  const r = retypeReport(db);
  assert.equal(r.pairs, 2);
  assert.equal(r.encounters, 1);
  assert.equal(r.byAccount.unseen.typo.further, 1);
  assert.equal(r.byAccount.seen.near_miss.fixed, 1);
  assert.deepEqual(r.walked.further, { walked: 1, changed: 1, lower95: 0.207 });
  assert.equal(r.items[0].away, 1);
});
