// bin/convert (japanese-apps docs/MIGRATION-PLAN.md, step S3): a store copied into the `trial`
// shape, and §5's checks of it against the old store as the oracle.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import { convertStore, verifyConversion } from '../src/convert.js';
import { openDatabase, ROLLUP_TABLES } from '../src/db.js';
import { importLines } from '../src/ingest.js';

const TZ = 'Australia/Brisbane';
const here = dirname(fileURLToPath(import.meta.url));
const read = (name) => readFileSync(join(here, 'fixtures', name), 'utf8');
const vectors = JSON.parse(read('trial-vectors.json')).cases.map((c) => c.legacy_line);
const synthetic = read('tsurukame-synthetic.jsonl').trim().split('\n');
// Sumi's own writings join the store when they can be found, as in trial-sink.test.js.
const SUMI = process.env.SUMI_EVENT_VECTORS
  || join(process.env.SUMI_REPO || join(here, '../../sumi-kanji'), 'test/fixtures/writing-events.json');
const sumiFile = existsSync(SUMI) ? JSON.parse(readFileSync(SUMI, 'utf8')) : null;
const sumi = sumiFile?.tz === TZ ? sumiFile.events.map((e) => JSON.stringify(e)) : [];
if (sumi.length === 0) console.log(`# SKIP Sumi's writing events in the converted store: ${SUMI} not found or not in ${TZ} (set SUMI_EVENT_VECTORS or SUMI_REPO)`);

let n = 0;
const id = () => `c0000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
const writing = (char, body = {}) => JSON.stringify({
  v: 1, id: id(), ts: '2026-10-03T01:00:00.000Z', device: 'ipad', producer: 'sumi', kind: 'writing',
  char, subject_id: null, pass: true, help: 0, ...body,
});
// A kana practised on its own: the fork sends subject 0 (seen in the 2026-10-04 snapshot).
const kanaPractice = (correct) => JSON.stringify({
  v: 1, id: id(), ts: '2026-09-21T03:28:46.000Z', device: 'phone', producer: 'tsurukame', kind: 'answer',
  subject_id: 0, axis: 'reading', context: 'practice', is_correct: correct,
  checker_result: correct ? 'precise' : 'incorrect', marked: true, session_id: 's0',
  accepted_answers_snapshot: { alternate: ['そ'], primary: [] }, submitted_text: correct ? 'そ' : 'し', raw_text: correct ? 'そ' : 'し',
  presented_at: '2026-09-21T03:28:44.000Z', first_input_at: '2026-09-21T03:28:45.500Z',
});
const extra = [
  writing('罪'), writing('〇'), writing('亜'), kanaPractice(true), kanaPractice(false),
];

// The §5 checks and bin/convert run on the Mac against snapshots, where bin/ sits beside the code;
// the image holds no bin/, so its test run skips the tests that need it (as trial-readers.test.js does).
const BIN = join(here, '..', 'bin');
const noBin = !existsSync(join(BIN, 'custody-triggers')) && 'no bin/ here: the checks run on the Mac';

const dir = () => mkdtempSync(join(tmpdir(), 'sink-convert-'));
const sha = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');

/** An old-shaped store: the fixtures imported as producers wrote them, with reference data. */
function oldStore(lines = [...synthetic, ...vectors, ...sumi, ...extra]) {
  const file = join(dir(), 'old.sqlite');
  const db = openDatabase(file, { tz: TZ });
  const ref = db.prepare('INSERT OR REPLACE INTO subject_ref (id, characters, type, level) VALUES (?, ?, ?, ?)');
  for (const row of [[472, '上', 'kanji', 1], [8001, '上', 'vocabulary', 1], [476, '木', 'kanji', 1],
    [900, '罪', 'kanji', 32], [901, '罪', 'vocabulary', 32], [21140, '亜', 'kanji', 30], [21150, '亜', 'kanji', 31]]) ref.run(...row);
  db.prepare("INSERT INTO learnt_ref (subject_id, started_at, srs_stage) VALUES (472, '2026-09-01T00:00:00Z', 5)").run();
  db.prepare("INSERT INTO lifetime_day (day, subject_id, meaning_correct, meaning_incorrect, reading_correct, reading_incorrect) VALUES ('2026-10-01', 472, 3, 1, 2, 0)").run();
  db.prepare("INSERT INTO judge_label (trial_id, attempt, label, at) VALUES ('x', -1, 'right', '2026-10-20T00:00:00Z')").run();
  db.prepare("INSERT INTO meta (key, value) VALUES ('wk_levels_granted', '60')").run();
  const now = new Date('2026-10-04T06:00:00Z');
  const c = importLines(db, lines.join('\n'), { source: 'fixtures', name: 'fixtures', now });
  importLines(db, 'not json', { source: 'bad', name: 'bad', now });
  assert.equal(c.conflicts, 0);
  db.pragma('wal_checkpoint(TRUNCATE)');
  db.close();
  return file;
}

const dump = (file) => {
  const db = new Database(file, { readonly: true });
  const out = {};
  for (const t of db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").pluck().all()) {
    out[t] = db.prepare(`SELECT * FROM ${t}`).all().map((r) => JSON.stringify(r)).sort();
  }
  db.close();
  return out;
};
const failures = (results) => results.filter((r) => r.ok === false);

test('a store converts: answers and writings become trials, ids kept, every §5 check passes', { skip: noBin }, async () => {
  const old = oldStore();
  const before = sha(old);
  const neu = join(dir(), 'new.sqlite');
  const c = convertStore(old, neu, { now: new Date('2026-11-02T00:00:00Z') });
  assert.ok(c.converted.answer > 0 && c.converted.writing > 0);
  assert.equal(c.inserted, c.events);
  assert.equal(c.legacy_left, 0);
  assert.deepEqual(c.clashes, []);
  assert.equal(c.trial_swap, '2026-11-02T00:00:00.000Z');
  assert.equal(sha(old), before, 'the old store is only read');

  const results = await verifyConversion(old, neu, { now: new Date('2026-11-02T00:00:00Z') });
  assert.deepEqual(failures(results), []);
  assert.ok(results.filter((r) => r.ok).length >= 25);

  const db = new Database(neu, { readonly: true });
  assert.equal(db.prepare("SELECT value FROM meta WHERE key = 'trial_swap'").pluck().get(), '2026-11-02T00:00:00.000Z');
  assert.equal(db.prepare("SELECT COUNT(*) FROM events WHERE kind IN ('answer', 'writing')").pluck().get(), 0);
  // The sink's own data and the reference tables came across.
  assert.equal(db.prepare('SELECT COUNT(*) FROM judge_label').pluck().get(), 1);
  assert.equal(db.prepare('SELECT COUNT(*) FROM rejects').pluck().get(), 1);
  // The kana practised on its own is counted in trial_day and labelled, as an answer was.
  assert.equal(db.prepare("SELECT SUM(n) FROM trial_day WHERE subject_id = 0 AND link = 'reading' AND context = 'practice'").pluck().get(), 2);
  db.close();
});

test('a writing\'s char resolves to a subject only against kanji, and only when exactly one matches', () => {
  const neu = join(dir(), 'new.sqlite');
  const c = convertStore(oldStore([...vectors, ...extra]), neu);
  // 上 (the vector with no subject id; the word 上 is not a kanji) and 罪 (likewise) resolve;
  // 〇 is no kanji; 亜 is two.
  assert.equal(c.chars.resolved, 2);
  assert.equal(c.chars.not_a_kanji, 1);
  assert.equal(c.chars.ambiguous, 1);
  const db = new Database(neu, { readonly: true });
  const target = (char) => db.prepare(
    "SELECT json_extract(line, '$.target.subject_id') FROM events WHERE kind = 'trial' AND json_extract(line, '$.target.char') = ? AND json_extract(line, '$.subject_id') IS NULL",
  ).pluck().all(char);
  assert.deepEqual(target('罪'), [900]);
  assert.deepEqual(target('〇'), [null]);
  assert.deepEqual(target('亜'), [null]);
  assert.deepEqual([...new Set(target('上'))], [472]);
  db.close();
});

test('idempotent: a second run into the same target changes nothing', () => {
  const old = oldStore();
  const neu = join(dir(), 'new.sqlite');
  convertStore(old, neu, { now: new Date('2026-11-02T00:00:00Z') });
  const first = dump(neu);
  const c = convertStore(old, neu, { now: new Date('2026-11-09T00:00:00Z') });
  assert.equal(c.inserted, 0);
  assert.equal(c.already, c.events);
  assert.equal(c.trial_swap, '2026-11-02T00:00:00.000Z', 'the first run\'s marker stands');
  assert.deepEqual(dump(neu), first);
});

test('a non-empty target gets only what it lacks, and the checks pass', { skip: noBin }, async () => {
  const lines = [...synthetic, ...vectors, ...extra];
  const early = oldStore(lines.slice(0, 20));
  const neu = join(dir(), 'new.sqlite');
  convertStore(early, neu);
  const later = oldStore(lines);
  const c = convertStore(later, neu);
  assert.equal(c.already, 20);
  assert.equal(c.inserted, c.events - 20);
  assert.deepEqual(failures(await verifyConversion(later, neu)).filter((r) => !r.check.includes('imports')), []);
});

test('an id the target holds with other content is not overwritten: it is kept in conflicts and reported', () => {
  const old = oldStore();
  const neu = join(dir(), 'new.sqlite');
  const first = JSON.parse(synthetic.find((l) => JSON.parse(l).kind === 'answer'));
  const db = openDatabase(neu, { tz: TZ });
  const other = JSON.stringify({ ...first, kind: 'mark' });
  importLines(db, other, { source: 'x', name: 'x' });
  db.close();
  const c = convertStore(old, neu);
  assert.deepEqual(c.clashes, [first.id]);
  const after = new Database(neu, { readonly: true });
  assert.equal(after.prepare('SELECT line FROM events WHERE id = ?').pluck().get(first.id), other);
  assert.equal(after.prepare("SELECT COUNT(*) FROM conflicts WHERE id = ? AND source = 'bin/convert'").pluck().get(first.id), 1);
  after.close();
});

test('a line that will not convert stops the run before anything is written', () => {
  const nested = JSON.stringify({ v: 1, id: id(), ts: '2026-10-01T00:00:00Z', device: 'd', producer: 'tsurukame', kind: 'answer', payload: { subject_id: 1 } });
  const old = oldStore([...synthetic, nested]);
  const neu = join(dir(), 'new.sqlite');
  assert.throws(() => convertStore(old, neu), /1 lines would not convert \(nothing was written\).*payload/);
  const db = new Database(neu, { readonly: true });
  assert.equal(db.prepare('SELECT COUNT(*) FROM events').pluck().get(), 0);
  assert.equal(db.prepare("SELECT COUNT(*) FROM meta WHERE key = 'trial_swap'").pluck().get(), 0);
  db.close();
});

test('refuses to convert a store into itself, or into one built in another zone', () => {
  const old = oldStore();
  assert.throws(() => convertStore(old, old), /the target is the source/);
  const other = join(dir(), 'other.sqlite');
  openDatabase(other, { tz: 'UTC' }).close();
  assert.throws(() => convertStore(old, other), /rollups were built in UTC/);
});

test('the checks catch a conversion that went wrong', { skip: noBin }, async () => {
  const old = oldStore();
  const neu = join(dir(), 'new.sqlite');
  convertStore(old, neu);
  const db = new Database(neu);
  // A converted answer moved a day, and trial_day's meaning rows lost.
  db.prepare("UPDATE events SET ts = '2026-01-01T00:00:00.000Z' WHERE rowid = (SELECT MIN(rowid) FROM events WHERE kind = 'trial')").run();
  db.prepare("DELETE FROM trial_day WHERE link = 'meaning'").run();
  db.close();
  const failed = failures(await verifyConversion(old, neu)).map((r) => r.check);
  assert.ok(failed.some((c) => c.startsWith('1. every event kept')), failed.join('\n'));
  assert.ok(failed.some((c) => c.includes('projected to answer_day')), failed.join('\n'));
});

test('bin/convert runs end to end and exits 0', { skip: noBin }, () => {
  const old = oldStore();
  const neu = join(dir(), 'new.sqlite');
  const out = execFileSync(process.execPath, [join(BIN, 'convert'), old, neu, '--now', '2026-11-02T00:00:00Z']).toString();
  assert.match(out, /converted: \d+ answers, \d+ writings/);
  assert.match(out, /0 failed, 3 skipped/);
  for (const t of ROLLUP_TABLES) assert.ok(dump(neu)[t] !== undefined, t);
});
