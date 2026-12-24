import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import { openDatabase, ROLLUP_TABLES, rollupsStale } from '../src/db.js';
import { importLines, rebuildRollups } from '../src/ingest.js';
import { LABEL_VERSION } from '../src/kanadiff.js';
import { labelCheck } from '../src/reports.js';

// The cross-language label check (TAXONOMY.md §10.1a): a reflection says which label the phone
// showed; the sink computes its own from the answer row; the two are compared, whichever arrived
// first.
const TZ = 'Australia/Brisbane';
const here = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE = fs.readFileSync(path.join(here, 'fixtures', 'tsurukame-synthetic.jsonl'), 'utf8');
const rows = FIXTURE.trim()
  .split('\n')
  .map((l) => JSON.parse(l));
const byId = new Map(rows.map((r) => [r.id, r]));
const anchored = rows.find((r) => r.kind === 'reflection' && r.labels_shown === true);
const itsAnswer = byId.get(anchored.attempt_id);

function freshDb() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sink-labels-'));
  return openDatabase(path.join(dir, 'sink.sqlite'), { tz: TZ });
}

const load = (db, lines, source = 'test') =>
  importLines(db, [].concat(lines).map((l) => (typeof l === 'string' ? l : JSON.stringify(l))).join('\n'), {
    source,
    name: source,
  });

/** A copy of the anchored reflection, with its own id and whatever else is changed. */
function reflection(overrides) {
  return { ...anchored, id: '00000000-0000-4000-8000-00000000f001', ...overrides };
}

test('every wrong reading answer gets the sink\'s own label, and nothing else does', () => {
  const db = freshDb();
  load(db, FIXTURE, 'fixture');
  const labelled = db.prepare('SELECT attempt_id, label_version, label FROM reading_label ORDER BY attempt_id').all();
  // がお for がい and う for うみ. Not the correct ones, not the checker's other-reading shake, not a
  // skip or a self-grade, and never a meaning.
  assert.deepEqual(
    labelled.map((r) => byId.get(r.attempt_id).submitted_text),
    ['がお', 'う'],
  );
  assert.ok(labelled.every((r) => r.label_version === LABEL_VERSION));
  assert.deepEqual(JSON.parse(labelled[0].label), {
    against: 'がい',
    near: true,
    edits: [{ op: 'sub', t: 1, y: 1, target: 'い', typed: 'お', labels: ['vowel_quality'] }],
  });
});

test('only a reflection made with a label on screen is a shown label', () => {
  const db = freshDb();
  load(db, FIXTURE, 'fixture');
  const shown = db.prepare('SELECT * FROM shown_label').all();
  assert.equal(shown.length, 1, 'the unanchored reflection is not one');
  assert.equal(shown[0].reflection_id, anchored.id);
  assert.equal(shown[0].attempt_id, itsAnswer.id);
  assert.equal(shown[0].verdict, 'agree');
});

test('the fixture\'s shown label agrees with the sink\'s, and the verdict is tallied', () => {
  const db = freshDb();
  load(db, FIXTURE, 'fixture');
  const check = labelCheck(db);
  assert.equal(check.total, 1);
  assert.deepEqual(check.counts, { agree: 1, disagree: 0, waiting: 0, other_version: 0 });
  assert.deepEqual(check.verdicts, { agree: 1, disagree: 0, none: 0 });
  assert.deepEqual(check.disagreements, []);
  assert.equal(check.stale, null);
});

test('a reflection that arrives first waits, and is checked when its answer is imported', () => {
  const db = freshDb();
  assert.deepEqual(load(db, anchored, 'reflection first').labels, {
    agree: 0, disagree: 0, waiting: 1, other_version: 0,
  });
  assert.deepEqual(labelCheck(db).counts, { agree: 0, disagree: 0, waiting: 1, other_version: 0 });
  // The later import reports the check its answer completed.
  assert.deepEqual(load(db, itsAnswer, 'answer later').labels, {
    agree: 1, disagree: 0, waiting: 0, other_version: 0,
  });
  assert.deepEqual(labelCheck(db).counts, { agree: 1, disagree: 0, waiting: 0, other_version: 0 });
});

test('a label the sink would not have computed is a disagreement, reported with both sides', () => {
  const db = freshDb();
  load(db, FIXTURE, 'fixture');
  const wrong = reflection({
    system_label: { ...anchored.system_label, near: !anchored.system_label.near },
  });
  const c = load(db, wrong, 'disagreeing');
  assert.deepEqual(c.labels, { agree: 0, disagree: 1, waiting: 0, other_version: 0 });
  const check = labelCheck(db);
  assert.deepEqual(check.counts, { agree: 1, disagree: 1, waiting: 0, other_version: 0 });
  assert.equal(check.disagreements.length, 1);
  const d = check.disagreements[0];
  assert.equal(d.reflection_id, wrong.id);
  assert.notEqual(d.shown, d.computed);
  assert.equal(JSON.parse(d.shown).near, !JSON.parse(d.computed).near);
});

test('a label from another version of the diff is not compared', () => {
  const db = freshDb();
  load(db, FIXTURE, 'fixture');
  const c = load(db, reflection({ label_version: 'kana_diff_v0' }), 'old phone');
  assert.deepEqual(c.labels, { agree: 0, disagree: 0, waiting: 0, other_version: 1 });
});

test('key order in the phone\'s JSON does not matter', () => {
  const db = freshDb();
  load(db, FIXTURE, 'fixture');
  const reversed = (o) =>
    Array.isArray(o)
      ? o.map(reversed)
      : o && typeof o === 'object'
        ? Object.fromEntries(Object.entries(o).reverse().map(([k, v]) => [k, reversed(v)]))
        : o;
  const c = load(db, reflection({ system_label: reversed(anchored.system_label) }), 'reordered');
  assert.deepEqual(c.labels, { agree: 1, disagree: 0, waiting: 0, other_version: 0 });
});

test('an upgraded database says its label records need a rebuild, until they have one', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sink-upgrade-'));
  const file = path.join(dir, 'sink.sqlite');
  // A schema-1 database: the events are there, the label tables are not.
  const current = openDatabase(file, { tz: TZ });
  importLines(current, FIXTURE, { source: 'fixture', name: 'fixture' });
  current.close();
  const old = new Database(file);
  old.exec('DROP TABLE reading_label; DROP TABLE shown_label');
  old.prepare("DELETE FROM meta WHERE key = 'rollups_schema'").run();
  old.pragma('user_version = 1');
  old.close();

  const upgraded = openDatabase(file, { tz: TZ });
  assert.match(rollupsStale(upgraded), /run rebuild-rollups once/);
  assert.equal(labelCheck(upgraded).total, 0, 'nothing to check until the backfill');
  rebuildRollups(upgraded, { tables: ROLLUP_TABLES });
  assert.equal(rollupsStale(upgraded), null);
  assert.deepEqual(labelCheck(upgraded).counts, { agree: 1, disagree: 0, waiting: 0, other_version: 0 });
});
