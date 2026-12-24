// A writing named from its character where the producer left the id out (src/subjects.js;
// japanese-apps docs/SUMI-ONE-SINK-PLAN.md). Layer 0 keeps the line as it came; Layer 1 reads the
// subject the character names, among kanji only, and only when exactly one kanji has it.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { openDatabase, ROLLUP_TABLES } from '../src/db.js';
import { importLines, rebuildRollups } from '../src/ingest.js';
import { kanjiResolver, lacksSubject, withSubjects } from '../src/subjects.js';

const here = dirname(fileURLToPath(import.meta.url));
const read = (name) => JSON.parse(readFileSync(join(here, 'fixtures', name), 'utf8'));
const fixtureTrial = read('trial-events.json').events
  .find((e) => e.kind === 'trial' && e.target?.char === '木' && e.target.subject_id === 476);
const sheetsFile = read('sheet-events.json');
const fixtureSheet = (Array.isArray(sheetsFile) ? sheetsFile : sheetsFile.events).find((e) => e?.kind === 'sheet');

function freshDb() {
  const db = openDatabase(join(mkdtempSync(join(tmpdir(), 'sink-subjects-')), 'sink.sqlite'), { tz: 'Australia/Brisbane' });
  const add = db.prepare('INSERT INTO subject_ref (id, characters, type, level) VALUES (?, ?, ?, ?)');
  add.run(476, '木', 'kanji', 1);
  add.run(2500, '木', 'vocabulary', 1);   // the word 木: the same character, never the one meant
  add.run(480, '水', 'kanji', 1);
  return db;
}
const unnamed = (overrides = {}) => ({
  ...structuredClone(fixtureTrial), id: '0b7c2f0e-5d2a-4e6b-9a51-1f3c9d000001',
  target: { ...fixtureTrial.target, subject_id: null }, ...overrides,
});

test('the fixture trial and sheet are there to work from', () => {
  assert.ok(fixtureTrial, 'a Sumi trial of 木 with subject 476');
  assert.ok(fixtureSheet, 'a Sumi sheet');
});

test('a character names the one kanji that has it, never the word of the same character', () => {
  const resolve = kanjiResolver(freshDb());
  assert.deepEqual(resolve('木'), [476]);
  assert.deepEqual(resolve('火'), []);
});

test('only a trial with a character and no subject, or a sheet with a gap, is one to name', () => {
  assert.equal(lacksSubject(fixtureTrial), false);
  assert.equal(lacksSubject(unnamed()), true);
  assert.equal(lacksSubject(unnamed({ target: { subject_id: null, facet: 'form', char: '' } })), false);
  assert.equal(lacksSubject({ kind: 'answer', subject_id: null }), false);
  assert.equal(lacksSubject({ ...fixtureSheet, chars: ['木'], subject_ids: [null] }), true);
  assert.equal(lacksSubject({ ...fixtureSheet, chars: ['木', '水'], subject_ids: [null] }), false, 'lengths differ: positions mean nothing');
});

test('withSubjects fills the target, keeps a producer\'s own id, and leaves an unknown character alone', () => {
  const resolve = kanjiResolver(freshDb());
  const t = unnamed();
  const named = withSubjects(t, resolve);
  assert.equal(named.target.subject_id, 476);
  assert.equal(t.target.subject_id, null, 'the event it was given is not changed');
  assert.equal(withSubjects(fixtureTrial, resolve), fixtureTrial);
  const fire = unnamed({ target: { subject_id: null, facet: 'form', char: '火' } });
  assert.equal(withSubjects(fire, resolve), fire);
  const sheet = withSubjects({ ...fixtureSheet, chars: ['木', '火', '水'], subject_ids: [null, null, 999] }, resolve);
  assert.deepEqual(sheet.subject_ids, [476, null, 999]);
});

test('an import keeps the line as it came and rolls it up under the subject its character names', () => {
  const db = freshDb();
  const line = JSON.stringify(unnamed());
  const counts = importLines(db, line, { source: 'subjects', name: 'subjects' });
  assert.equal(counts.inserted, 1);
  assert.equal(counts.unrolled, 0);
  assert.equal(db.prepare('SELECT line FROM events').pluck().get(), line, 'Layer 0 untouched');
  assert.deepEqual(db.prepare("SELECT subject_id, char FROM trial_day WHERE producer = 'sumi'").all(), [{ subject_id: 476, char: '木' }]);
  const context = db.prepare('SELECT subject_id FROM trial_context').pluck().all();
  assert.deepEqual(context, [476]);
});

test('a rebuild names what was stored before the rule, and a sheet\'s gaps with it', () => {
  const db = freshDb();
  const sheet = { ...structuredClone(fixtureSheet), id: '0b7c2f0e-5d2a-4e6b-9a51-1f3c9d000002', chars: ['木'], subject_ids: [null] };
  // Stored as an older sink would have rolled them: the rule is applied by hand in reverse, so the
  // rebuild is what puts the subject in.
  importLines(db, [JSON.stringify(unnamed()), JSON.stringify(sheet)].join('\n'), { source: 'old', name: 'old' });
  db.exec("UPDATE trial_day SET subject_id = 0; UPDATE trial_context SET subject_id = 0; UPDATE sheet_event SET subject_ids = '[null]'");
  rebuildRollups(db, { tables: ROLLUP_TABLES });
  assert.deepEqual(db.prepare("SELECT DISTINCT subject_id FROM trial_day WHERE producer = 'sumi'").pluck().all(), [476]);
  const ids = db.prepare('SELECT subject_ids FROM sheet_event').pluck().all();
  assert.deepEqual(ids, ['[476]']);
});
