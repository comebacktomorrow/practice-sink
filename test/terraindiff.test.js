import assert from 'node:assert/strict';
import { test } from 'node:test';
import Database from 'better-sqlite3';
import { compareWithTerrain } from '../src/terraindiff.js';

// A terrain holding two subjects, as FORMAT.md lays them out, and API subjects as WaniKani sends them.
function terrain() {
  const db = new Database(':memory:');
  db.exec(`CREATE TABLE subject (id INTEGER PRIMARY KEY, type TEXT, level INTEGER, characters TEXT, component_of_count INTEGER);
    CREATE TABLE subject_meaning (subject INTEGER, position INTEGER, meaning TEXT, meaning_type TEXT);
    CREATE TABLE subject_reading (subject INTEGER, position INTEGER, reading TEXT, is_primary INTEGER);
    CREATE TABLE relation (a INTEGER, b INTEGER, type TEXT)`);
  db.exec(`INSERT INTO subject VALUES (2467, 'vocabulary', 5, '全然', 0), (20400, 'kanji', 3, '全', 1);
    INSERT INTO subject_meaning VALUES (2467, 0, 'Not At All', 'primary'), (2467, 1, 'Entirely', 'auxiliary_whitelist'),
      (20400, 0, 'All', 'primary'), (20400, 1, 'Whole', 'secondary');
    INSERT INTO subject_reading VALUES (2467, 0, 'ぜんぜん', 1), (20400, 0, 'ぜん', 1);
    INSERT INTO relation VALUES (2467, 20400, 'has_component'), (20400, 16, 'has_component')`);
  return db;
}

const api = (id, data) => ({ id, object: 'x', data });
const zenzen = (extra = {}) => api(2467, {
  characters: '全然', level: 5, component_subject_ids: [20400],
  meanings: [{ meaning: 'Not At All', primary: true }], auxiliary_meanings: [{ meaning: 'Entirely', type: 'whitelist' }],
  readings: [{ reading: 'ぜんぜん', primary: true }], ...extra,
});
const zen = (extra = {}) => api(20400, {
  characters: '全', level: 3, component_subject_ids: [16],
  meanings: [{ meaning: 'All', primary: true }, { meaning: 'Whole', primary: false }],
  readings: [{ reading: 'ぜん', primary: true }], ...extra,
});

test('an update to nothing the terrain reads is not a change', () => {
  // A new mnemonic or audio bumps data_updated_at; the fields the terrain reads are the same.
  const r = compareWithTerrain(terrain(), [zenzen({ meaning_mnemonic: 'new text' }), zen()]);
  assert.deepEqual([r.updated, r.relevant], [2, 0]);
});

test('answers, readings, components, level and new or hidden subjects are changes', () => {
  const r = compareWithTerrain(terrain(), [
    // WaniKani's 2026-09-24 update to 全然 was a change to its accepted English.
    zenzen({ auxiliary_meanings: [{ meaning: 'Entirely', type: 'whitelist' }, { meaning: 'At All', type: 'blacklist' }] }),
    zen({ readings: [{ reading: 'ぜん', primary: true }, { reading: 'すべ', primary: false }], level: 4 }),
    api(22990, { characters: '塩素', level: 21, meanings: [] }),
    api(9999, { characters: '隠', hidden_at: '2026-01-01T00:00:00Z' }),
  ]);
  assert.equal(r.relevant, 3);
  assert.deepEqual(r.changed.map((c) => [c.characters, c.what]), [
    ['全然', ['meanings']], ['全', ['readings', 'level']], ['塩素', ['new']],
  ]);
  assert.deepEqual(r.kinds, { new: 1, meanings: 1, readings: 1, components: 0, level: 1, characters: 0, removed: 0 });
});

test('a subject WaniKani hides is a removal; a changed component is a change', () => {
  const r = compareWithTerrain(terrain(), [zenzen({ hidden_at: '2026-09-25T00:00:00Z' }), zen({ component_subject_ids: [16, 17] })]);
  assert.deepEqual(r.changed.map((c) => c.what), [['removed'], ['components']]);
});
