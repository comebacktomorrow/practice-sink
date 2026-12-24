import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import { Terrain, splitLabel, splitName } from '../src/readingsplit.js';
import { BundleTerrain, SPLIT_DATA_VERSION, addSplitTables } from '../src/splitbundle.js';

// The split read from the bundle's tables, as the phone reads it, must say what it says from the
// terrain itself.
const fixtures = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');
const read = (name) => fs.readFileSync(path.join(fixtures, name), 'utf8');
const golden = JSON.parse(read('reading-split-golden.json'));

const terrainDb = new Database(':memory:');
terrainDb.exec(read('reading-split-terrain.sql'));
const terrain = new Terrain(terrainDb);
const bundleDb = new Database(':memory:');
bundleDb.exec(read('reading-split-bundle.sql'));
const bundle = new BundleTerrain(bundleDb);

test('the shared bundle fixture is what addSplitTables writes now (else run bin/split-bundle)', () => {
  const made = new Database(':memory:');
  addSplitTables(terrainDb, made);
  for (const table of ['split_subject', 'split_reading', 'split_segment', 'split_kanji', 'split_link']) {
    assert.deepEqual(bundleDb.prepare(`SELECT * FROM ${table}`).all(), made.prepare(`SELECT * FROM ${table}`).all(), table);
    assert.ok(made.prepare(`SELECT COUNT(*) FROM ${table}`).pluck().get() > 0, `${table} has rows`);
  }
});

test('every vector gives the same label from the bundle as from the terrain', () => {
  assert.equal(bundle.version, golden.terrain);
  for (const v of golden.vectors) {
    const ask = { asked: v.asked, typed: v.typed, learnt: v.learnt };
    assert.deepEqual(splitLabel(bundle, ask), splitLabel(terrain, ask), v.name);
  }
});

test('every pair of the fixture\'s words, each typed for the other, agrees too', () => {
  const ids = terrainDb.prepare('SELECT DISTINCT subject FROM subject_reading').pluck().all();
  const readings = [...new Set(terrainDb.prepare('SELECT hiragana FROM subject_reading').pluck().all())];
  for (const asked of ids) {
    for (const typed of readings) {
      assert.deepEqual(splitLabel(bundle, { asked, typed }), splitLabel(terrain, { asked, typed }), `${asked} ${typed}`);
    }
  }
});

test('a sourced label has a name, and no other does', () => {
  const names = new Set();
  for (const v of golden.vectors) {
    const name = splitName(v.expect);
    assert.equal(name !== null, Boolean(v.expect?.sourced), v.name);
    if (name) names.add(name);
  }
  for (const n of ['Looks alike', 'Paired kanji', 'Other reading', 'Mixed readings', 'Voicing', 'Kanji by kanji', 'Shares a kanji']) {
    assert.ok(names.has(n), n);
  }
});

test('a bundle with other split data is refused', () => {
  const db = new Database(':memory:');
  db.exec("CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL); INSERT INTO meta VALUES ('split_data', 'split_data_v0')");
  assert.throws(() => new BundleTerrain(db), new RegExp(SPLIT_DATA_VERSION));
});
