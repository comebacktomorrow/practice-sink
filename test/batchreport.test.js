import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { openDatabase } from '../src/db.js';
import { importLines } from '../src/ingest.js';
import { batchReport, latestBatch } from '../src/batchreport.js';

let n = 0;
const id = () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
const ev = (kind, ts, body) => ({ id: id(), v: 1, ts, device: 'd', producer: 'tsurukame', kind, ...body });
const start = (session, ts, revision) =>
  ev('capture-state', ts, { session_id: session, trigger: 'session_start', review_kind: 'srs', fork_revision: revision, practice_session: false });

test('batch: the latest run of sessions, refused and missing results, and what each wrong answer was given', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sink-batch-'));
  const db = openDatabase(path.join(dir, 'sink.sqlite'), { tz: 'Australia/Brisbane' });
  db.prepare('INSERT INTO subject_ref (id, characters, type, level) VALUES (?, ?, ?, ?)').run(21400, '罪', 'kanji', 32);
  db.prepare('INSERT INTO subject_ref (id, characters, type, level) VALUES (?, ?, ?, ?)').run(22380, '罪', 'vocabulary', 32);
  db.prepare('INSERT INTO subject_ref (id, characters, type, level) VALUES (?, ?, ?, ?)').run(21040, '非', 'kanji', 31);

  // An earlier batch on another build, five hours before: not part of the latest.
  const early = [start('s0', '2026-09-27T01:00:00Z', 'aaaaaaaaaaaa')];
  // The latest batch: two sessions 40 minutes apart.
  const wrong = ev('answer', '2026-09-27T09:11:00Z', {
    session_id: 's1', encounter_id: 'e1', subject_id: 21400, axis: 'reading', checker_result: 'incorrect',
    is_correct: false, submitted_text: 'ひ', context: 'normal', marked: true,
  });
  const retry = ev('answer', '2026-09-27T09:11:20Z', {
    session_id: 's1', encounter_id: 'e1', subject_id: 21400, axis: 'reading', checker_result: 'incorrect',
    is_correct: false, submitted_text: 'さい', context: 'retry', marked: false,
  });
  const batch = [
    start('s1', '2026-09-27T09:10:00Z', 'bbbbbbbbbbbb'),
    wrong, retry,
    ev('annotation', '2026-09-27T09:11:30Z', { session_id: 's1', attempt_id: retry.id, chosen: [22380], chosen_via: ['searched'], note: 'the word' }),
    ev('reflection', '2026-09-27T09:20:00Z', { session_id: 's1', attempt_id: wrong.id, chosen: [21040], chosen_via: ['offered'] }),
    ev('encounter', '2026-09-27T09:11:40Z', { session_id: 's1', assignment_id: 1, created_at: '2026-09-27T09:11:40.000Z', subject_id: 21400 }),
    ev('encounter-result', '2026-09-27T09:11:41Z', { session_id: 's1', assignment_id: 1, created_at: '2026-09-27T09:11:40.000Z', subject_id: 21400, status: 'rejected' }),
    ev('encounter', '2026-09-27T09:12:00Z', { session_id: 's1', assignment_id: 2, created_at: '2026-09-27T09:12:00.000Z', subject_id: 21040 }),
    start('s2', '2026-09-27T10:00:00Z', 'bbbbbbbbbbbb'),
  ];
  importLines(db, [...early, ...batch].map((e) => JSON.stringify(e)).join('\n'), { source: 't', name: 't' });

  const bounds = latestBatch(db);
  assert.deepEqual(bounds, { since: '2026-09-27T09:10:00Z', until: '2026-09-27T10:00:00Z' });
  const r = batchReport(db, { ...bounds, terrain: null });

  assert.deepEqual(r.sessions.map((s) => s.session_id), ['s1', 's2']);
  assert.deepEqual(r.revisions, { before: 'aaaaaaaaaaaa', now: ['bbbbbbbbbbbb'] });
  assert.deepEqual(r.results, { rejected: 1 });
  const flags = r.flags.map((f) => f.what);
  assert.ok(flags.includes('new build'));
  assert.ok(flags.includes('review rejected'));
  assert.ok(flags.includes('no result'), 'the encounter for 非 has no result');
  assert.ok(flags.includes('one character'));
  // The word 罪 chosen for the kanji 罪 is another subject, not the asked item itself.
  assert.ok(!flags.includes('chose itself'));

  assert.equal(r.wrong.length, 2);
  assert.deepEqual(r.wrong.map((w) => [w.characters, w.typed, w.counted]), [['罪 (kanji)', 'ひ', true], ['罪 (kanji)', 'さい', false]]);
  assert.deepEqual(r.wrong[0].accounts.map((a) => [a.kind, a.said]), [['reflection', '非']]);
  assert.deepEqual(r.wrong[1].accounts.map((a) => [a.kind, a.said, a.note]), [['annotation', '罪 (word)', 'the word']]);
  assert.deepEqual(r.notes, ['the word']);
  assert.equal(r.x1, null, 'no terrain: not checked');

  // A Typo forgiven by a correct retype: the wrong answer is shown forgiven, not counted.
  const forgiven = ev('override', '2026-09-27T09:11:25Z', { session_id: 's1', attempt_id: wrong.id, how: 'typo_retyped', subject_id: 21400, axis: 'reading' });
  importLines(db, JSON.stringify(forgiven), { source: 't1', name: 't1' });
  const rf = batchReport(db, { ...bounds, terrain: null });
  assert.deepEqual([rf.wrong[0].overridden, rf.wrong[0].counted], ['typo_retyped', false]);
  assert.ok(!rf.flags.some((f) => f.what === 'marked correct'), 'a forgiven typo is not the marked-correct check');

  // A result sent twice: taken, then refused. Not a lost review.
  const twice = [
    ev('encounter', '2026-09-27T09:13:00Z', { session_id: 's1', assignment_id: 3, created_at: '2026-09-27T09:13:00.000Z', subject_id: 21040 }),
    ev('encounter-result', '2026-09-27T09:13:01Z', { session_id: 's1', assignment_id: 3, created_at: '2026-09-27T09:13:00.000Z', subject_id: 21040, status: 'lesson_started' }),
    ev('encounter-result', '2026-09-27T09:13:01.2Z', { session_id: 's1', assignment_id: 3, created_at: '2026-09-27T09:13:00.000Z', subject_id: 21040, status: 'rejected' }),
  ];
  importLines(db, twice.map((e) => JSON.stringify(e)).join('\n'), { source: 't3', name: 't3' });
  const rt = batchReport(db, { ...bounds, terrain: null });
  assert.equal(rt.flags.filter((f) => f.what === 'review rejected').length, 1, 'only the real refusal (assignment 1)');
  assert.ok(rt.flags.some((f) => f.what === 'sent twice' && f.detail.startsWith('非')));

  // The control: choosing the asked item itself is flagged.
  const again = ev('answer', '2026-09-27T10:00:05Z', {
    session_id: 's2', subject_id: 21040, axis: 'meaning', checker_result: 'incorrect', is_correct: false,
    submitted_text: 'guilt', context: 'normal', marked: true,
  });
  const itself = ev('annotation', '2026-09-27T10:00:06Z', { session_id: 's2', attempt_id: again.id, chosen: [21040], chosen_via: ['searched'] });
  importLines(db, [again, itself].map((e) => JSON.stringify(e)).join('\n'), { source: 't2', name: 't2' });
  const r2 = batchReport(db, { ...latestBatch(db), terrain: null });
  assert.ok(r2.flags.some((f) => f.what === 'chose itself' && f.detail.startsWith('非')));
});

test('batch: a run of skips is one deferral, with how it ended', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sink-batch-defer-'));
  const db = openDatabase(path.join(dir, 'sink.sqlite'), { tz: 'Australia/Brisbane' });
  const skip = (ts, subject, axis) => ev('answer', ts, { session_id: 'd', subject_id: subject, axis, context: 'skipped', skipped_via: 'empty_submit' });
  const right = (ts, subject, axis) => ev('answer', ts, { session_id: 'd', subject_id: subject, axis, context: 'normal', checker_result: 'precise', is_correct: true, marked: true });
  const events = [
    start('d', '2026-09-28T10:00:00Z', 'cccccccccccc'),
    // 設定する (4000): three skips in two seconds, then both halves right.
    skip('2026-09-28T10:00:44Z', 4000, 'reading'), skip('2026-09-28T10:00:45Z', 4000, 'meaning'), skip('2026-09-28T10:00:46Z', 4000, 'reading'),
    right('2026-09-28T10:01:05Z', 4000, 'reading'), right('2026-09-28T10:01:09Z', 4000, 'meaning'),
    // 果実 (4001): skipped, and the session ended before it was answered.
    skip('2026-09-28T10:02:00Z', 4001, 'meaning'), skip('2026-09-28T10:02:01Z', 4001, 'reading'),
  ];
  importLines(db, events.map((e) => JSON.stringify(e)).join('\n'), { source: 't', name: 't' });
  const r = batchReport(db, { ...latestBatch(db), terrain: null });
  const deferred = r.flags.filter((f) => f.what === 'deferred').map((f) => f.detail);
  assert.deepEqual(deferred, ['#4000 skipped 3× over 2 s, then right', '#4001 skipped 2× over 1 s, then not answered']);
  assert.ok(!r.flags.some((f) => f.what === 'skipped'), 'no line per skip any more');
});

test('batch: Near Miss shows the weak kanji, which is not an item chosen', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sink-batch-weak-'));
  const db = openDatabase(path.join(dir, 'sink.sqlite'), { tz: 'Australia/Brisbane' });
  db.prepare('INSERT INTO subject_ref (id, characters, type, level) VALUES (?, ?, ?, ?)').run(23010, '岩塩', 'vocabulary', 20);
  db.prepare('INSERT INTO subject_ref (id, characters, type, level) VALUES (?, ?, ?, ?)').run(21160, '岩', 'kanji', 10);
  const answer = (ts, text) => ev('answer', ts, { session_id: 's1', encounter_id: id(), subject_id: 23010, axis: 'reading',
    checker_result: 'incorrect', is_correct: false, submitted_text: text, context: 'normal', marked: true });
  const a1 = answer('2026-10-04T01:00:00Z', 'かんえん');
  const a2 = answer('2026-10-04T01:01:00Z', 'がんいん');
  importLines(db, [start('s1', '2026-10-04T00:59:00Z', 'cccccccccccc'), a1, a2,
    ev('annotation', a1.ts, { session_id: 's1', attempt_id: a1.id, chosen: [], route: ['near_miss'], weak_part: [21160] }),
    ev('annotation', a2.ts, { session_id: 's1', attempt_id: a2.id, chosen: [], route: ['near_miss'], weak_part: [] }),
  ].map((e) => JSON.stringify(e)).join('\n'), { source: 't', name: 't' });
  const r = batchReport(db, { since: '2026-10-04T00:00:00Z', until: '2026-10-05', terrain: null });
  assert.deepEqual(r.wrong.map((w) => w.accounts[0].said), ['near_miss (weak: 岩)', 'near_miss (weak: whole word)']);
});
