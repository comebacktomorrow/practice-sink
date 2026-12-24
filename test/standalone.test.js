import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import { custodyOnFrom, hasAllocation, setCustodyOn } from '../src/custody.js';
import { openDatabase } from '../src/db.js';
import { buildMeaningBundle } from '../src/meaningbundle.js';

// What a copy of the sink does without this learner's own files: custody can't start without its
// allocation list, and the phone's data can be made with no store and no running sink.
const here = path.dirname(fileURLToPath(import.meta.url));
const CLI = path.join(here, '..', 'src', 'cli.js');
const tempDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'sink-standalone-'));

test('custody cannot be switched on without its allocation list, or with an altered one', () => {
  const dir = tempDir();
  const db = openDatabase(path.join(dir, 'sink.sqlite'), { tz: 'UTC' });
  const missing = path.join(dir, 'allocation.json');
  assert.equal(hasAllocation(missing), false);
  assert.throws(() => setCustodyOn(db, '2027-01-11', { allocationFile: missing }), /no custody allocation list/);
  fs.writeFileSync(missing, '{}');
  assert.throws(() => setCustodyOn(db, '2027-01-11', { allocationFile: missing }), /not the pinned/);
  assert.equal(custodyOnFrom(db), null);
  db.close();
});

test('phone-data writes the same data as the receiver, and makes no store', () => {
  const dir = tempDir();
  const terrain = path.join(dir, 'terrain.sqlite');
  const t = new Database(terrain);
  t.exec(fs.readFileSync(path.join(here, 'fixtures', 'terrain-format-fixture.sql'), 'utf8'));
  t.close();
  const data = path.join(dir, 'data');
  const run = (...args) => spawnSync(process.execPath, [CLI, 'phone-data', ...args], {
    encoding: 'utf8', env: { ...process.env, SINK_DATA: data, SINK_DB: path.join(data, 'sink.sqlite') },
  });
  const out = path.join(dir, 'packed', 'meaning-bundle.sqlite');
  const made = run(terrain, out);
  assert.equal(made.status, 0, made.stderr);
  const served = path.join(dir, 'served.sqlite');
  buildMeaningBundle(terrain, served);
  assert.deepEqual(fs.readFileSync(out), fs.readFileSync(served));
  assert.equal(fs.existsSync(data), false);

  const before = fs.readFileSync(terrain);
  assert.equal(run(terrain, terrain).status, 1);
  assert.deepEqual(fs.readFileSync(terrain), before);
  assert.equal(run(terrain).status, 1);
});
