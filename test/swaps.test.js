import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import { openDatabase } from '../src/db.js';
import { importLines } from '../src/ingest.js';
import { openTerrain } from '../src/readingsplit.js';
import { createReceiver } from '../src/serve.js';
import { createKanjiSwapsFeed, kanjiSwaps, SWAPS_VERSION } from '../src/swaps.js';
import { TokenStore } from '../src/tokens.js';

// Kanji swaps (batch 3, C), against the reading split's hand-cut terrain.
const here = path.dirname(fileURLToPath(import.meta.url));
const TERRAIN_SQL = fs.readFileSync(path.join(here, 'fixtures', 'reading-split-terrain.sql'), 'utf8');

let n = 0;
const uuid = () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
const ev = (kind, ts, body) => ({ id: uuid(), v: 1, ts, device: 'd', producer: 'tsurukame', kind, ...body });
const wrong = (subject, text, ts) => ev('answer', ts, {
  subject_id: subject, axis: 'reading', context: 'normal', is_correct: false, checker_result: 'incorrect',
  submitted_text: text, encounter_id: uuid(), session_id: 's1', assignment: { srs_stage: 3 },
});

// Fixture ids: 嫌悪感 22750, 感 21100, 想 21090, 感想 22220; 岩塩 23010, 岩 21160, 岸 20980; 固まる 22730, 固 21120,
// 困 21320, 困る 22370.
function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sink-swaps-'));
  const file = path.join(dir, 'terrain.sqlite');
  const t = new Database(file);
  t.exec(TERRAIN_SQL);
  const subjects = t.prepare('SELECT id, type, level, characters FROM subject').all();
  t.close();
  const db = openDatabase(path.join(dir, 'sink.sqlite'), { tz: 'Australia/Brisbane' });
  const ref = db.prepare('INSERT INTO subject_ref (id, characters, type, level) VALUES (?, ?, ?, ?)');
  const learnt = db.prepare('INSERT INTO learnt_ref (subject_id, started_at) VALUES (?, ?)');
  for (const s of subjects) {
    ref.run(s.id, s.characters, s.type, s.level);
    learnt.run(s.id, '2026-01-01T00:00:00.000Z');
  }
  const a1 = wrong(22750, 'げんおそう', '2026-10-01T01:00:00Z'); // 感 read 想's そう, via 感想
  const a2 = wrong(23010, 'きしいん', '2026-10-02T01:00:00Z'); // 岩 read 岸's きし (looks alike)
  const a3 = wrong(23010, 'きしいん', '2026-10-03T01:00:00Z'); // the same, but 困 was named
  const a4 = wrong(22730, 'こまる', '2026-10-04T01:00:00Z'); // 困る: 固 → 困, and named so
  const events = [a1, a2, a3, a4,
    ev('annotation', '2026-10-02T01:00:05Z', { attempt_id: a2.id, chosen: [20980], chosen_via: ['offered'] }),
    ev('annotation', '2026-10-03T01:00:05Z', { attempt_id: a3.id, chosen: [21320], chosen_via: ['searched'] }),
    ev('reflection', '2026-10-04T01:00:05Z', { attempt_id: a4.id, chosen: [21320], chosen_via: ['offered'],
      chosen_part: { meant: 21120, given: 21320, position: 0, via: 'look_alike', source: 'inferred' } }),
  ];
  importLines(db, events.map((e) => JSON.stringify(e)).join('\n'), { source: 'fixture', name: 'fixture' });
  return { dir, db, terrain: openTerrain(file), ids: { a1: a1.id, a2: a2.id, a3: a3.id, a4: a4.id } };
}

test('a wrong word reading gives the kanji it went wrong on and the kanji given', () => {
  const { db, terrain, ids } = setup();
  const rows = kanjiSwaps(db, terrain);
  const pick = (attempt, source) => rows.filter((r) => r.attempt === attempt && r.source === source)
    .map(({ meant, given, position, via, through, overruled }) => ({ meant, given, position, via, through, overruled }));
  // 嫌悪感 げんおそう: 嫌 is its own other reading (a slip, no swap); 感 → 想, by way of 感想.
  assert.deepEqual(pick(ids.a1, 'split'), [
    { meant: 21100, given: 21090, position: 2, via: 'partner', through: 22220, overruled: false },
  ]);
  // 岩塩 きしいん: 岩 → 岸; 塩's vowel is a slip. The pick (岸) agrees.
  assert.deepEqual(pick(ids.a2, 'split'), [
    { meant: 21160, given: 20980, position: 0, via: 'looks_alike', through: null, overruled: false },
  ]);
  // The same answer where 困 was named: the pick wins, and the split's row is kept, overruled.
  assert.deepEqual(pick(ids.a3, 'split').map((r) => r.overruled), [true]);
  // 固まる こまる: the whole answer is 困る, whose kanji differ in one place.
  assert.deepEqual(pick(ids.a4, 'split'), [
    { meant: 21120, given: 21320, position: 0, via: 'whole_word', through: 22370, overruled: false },
  ]);
  // The inferred part of the pick is its own row, named.
  assert.deepEqual(pick(ids.a4, 'named'), [
    { meant: 21120, given: 21320, position: 0, via: 'look_alike', through: null, overruled: false },
  ]);
  assert.ok(rows.every((r) => r.axis === 'reading'));
});

test('without a terrain only the named swaps are there', () => {
  const { db } = setup();
  const rows = kanjiSwaps(db, null);
  assert.deepEqual(rows.map((r) => [r.source, r.meant, r.given]), [['named', 21120, 21320]]);
});

test('the phone reads the standing swaps, with an ETag, on its push token', async () => {
  const { dir, db, terrain } = setup();
  const feed = createKanjiSwapsFeed({ db, terrain });
  const body = JSON.parse(feed().text);
  assert.equal(body.version, SWAPS_VERSION);
  assert.equal(body.terrain, terrain.version);
  // Overruled rows and slips are left out; every row is a swap to another kanji.
  assert.deepEqual(body.swaps.map((s) => [s.meant, s.given, s.source]),
    [[21100, 21090, 'split'], [21160, 20980, 'split'], [21120, 21320, 'split'], [21120, 21320, 'named']]);
  assert.equal(feed().etag, feed().etag);

  const tokens = new TokenStore(dir);
  const push = tokens.create('phone').token;
  const read = tokens.create('sumi', { scope: 'read' }).token;
  const server = createReceiver({ db, dataDir: dir, tokens, kanjiSwaps: feed });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}/v1/kanji-swaps`;
  try {
    const ok = await fetch(url, { headers: { authorization: `Bearer ${push}` } });
    assert.equal(ok.status, 200);
    assert.deepEqual((await ok.json()).swaps.length, 4);
    const again = await fetch(url, { headers: { authorization: `Bearer ${push}`, 'if-none-match': ok.headers.get('etag') } });
    assert.equal(again.status, 304);
    assert.equal((await fetch(url, { headers: { authorization: `Bearer ${read}` } })).status, 401);
  } finally {
    server.close();
  }
});
