import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import Database from 'better-sqlite3';

import { CLOSE, FAR, FLAG_VERSION, HESITANT_MS, editDistance, flag, postreviewReport, wilsonLower } from '../src/postreview.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const golden = JSON.parse(fs.readFileSync(path.join(here, 'fixtures', 'postreview-flag.json'), 'utf8'));

test('the vectors are for this version and these thresholds', () => {
  assert.equal(golden.flag_version, FLAG_VERSION);
  assert.deepEqual(golden.thresholds, { close: CLOSE, far: FAR, hesitant_ms: HESITANT_MS });
});

for (const c of golden.cases) {
  test(`vector: ${c.why}`, () => {
    const got = flag(c.input);
    assert.deepEqual({ mark: got.mark, gap: got.gap, similarity: got.similarity }, { mark: c.mark, gap: c.gap, similarity: c.similarity });
  });
}

test('edit distance counts code points', () => {
  assert.equal(editDistance('ゆやけ', 'ゆうやけ'), 1);
  assert.equal(editDistance('', 'abc'), 3);
  assert.equal(editDistance('kitten', 'sitting'), 3);
});

test('Wilson lower bound', () => {
  assert.equal(wilsonLower(0, 0), 0);
  assert.ok(Math.abs(wilsonLower(5, 10) - 0.2366) < 0.001);
});

// ── the report, over a sink ──────────────────────────────────────────────────

import os from 'node:os';
import { openDatabase } from '../src/db.js';
import { importLines } from '../src/ingest.js';

let n = 0;
const uid = () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
const base = (kind, ts) => ({ id: uid(), v: 1, ts, device: 'd', producer: 'tsurukame', kind });
const answer = (ts, encounter, text, extra = {}) => ({
  ...base('answer', ts), subject_id: 4000, axis: 'reading', context: 'normal', encounter_id: encounter, session_id: 's',
  checker_result: 'incorrect', is_correct: false, marked: true, submitted_text: text, raw_text: text,
  accepted_answers_snapshot: { primary: ['とうさん'], alternate: [] },
  presented_at: ts, first_input_at: ts, edit_trail: [{ ms: 0, text }], assignment: { srs_stage: 3 }, ...extra,
});
const annotation = (ts, a, route) => ({ ...base('annotation', ts), attempt_id: a.id, session_id: 's', route, chosen: [], chosen_via: [] });

test('report postreview recomputes the marks and counts what the walk changed', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sink-postreview-'));
  const db = openDatabase(path.join(dir, 'sink.sqlite'), { tz: 'Australia/Brisbane' });
  // Earlier: とおさん as a Near Miss. Today: とおさん again as a Near Miss (a repeat, none), and
  // かさ with no account (warn), and とうさ as a Forgot, one kana short (close: look).
  const old = answer('2026-11-20T01:00:00.000Z', 'e0', 'とおさん');
  const a1 = answer('2026-11-22T01:00:00.000Z', 'e1', 'とおさん');
  const a2 = answer('2026-11-22T01:01:00.000Z', 'e2', 'かさ');
  const a3 = answer('2026-11-22T01:02:00.000Z', 'e3', 'とうさ');
  const summary = {
    ...base('summary-shown', '2026-11-22T01:10:00.000Z'), session_id: 's', setting: 'flagged', flag_version: FLAG_VERSION,
    rows: [
      { attempt_id: a1.id, mark: 'none', walk_reason: 'audit' },
      { attempt_id: a2.id, mark: 'warn', walk_reason: 'warn' },
      // The phone said look; the sink, with the same input, says look too (Forgot, close).
      { attempt_id: a3.id, mark: 'look', gap: 'closer', walk_reason: 'look' },
    ],
  };
  const lines = [
    old, annotation('2026-11-20T01:00:05.000Z', old, ['near_miss']),
    a1, annotation('2026-11-22T01:00:05.000Z', a1, ['near_miss']),
    a2,
    a3, annotation('2026-11-22T01:02:05.000Z', a3, ['drew_a_blank']),
    summary,
    { ...base('reflection', '2026-11-22T01:11:00.000Z'), attempt_id: a1.id, route: ['typo'], chosen: [], review_answer: 'changed' },
    { ...base('reflection', '2026-11-22T01:12:00.000Z'), attempt_id: a3.id, route: ['drew_a_blank'], chosen: [], review_answer: 'kept' },
  ].map((e) => JSON.stringify(e)).join('\n');
  importLines(db, lines, { source: 't', name: 't' });
  const r = postreviewReport(db);
  assert.equal(r.summaries, 1);
  assert.equal(r.rows, 3);
  assert.equal(r.matched, 3, JSON.stringify(r.differ));
  assert.deepEqual(r.walks['audit:none'], { walked: 1, changed: 1, lower95: 0.207 });
  assert.deepEqual(r.walks.look, { walked: 1, changed: 0, lower95: 0 });
  assert.equal(r.walks.warn, undefined); // no reflection after it: nothing to count
});
