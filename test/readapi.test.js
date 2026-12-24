// The read API's Sumi feed (src/readapi.js; docs/proposals/SUMI-FEED.md): what it carries, what it
// never carries, its golden vectors, and its route behind a read token. The terrain is kanji-terrain's
// format fixture (as landscape.test.js), which holds no WaniKani prose.
//
// The golden vectors are test/fixtures/sumi-feed.json: Sumi's side reads the same file. They were
// checked by hand against the sink below when written (2026-10-07); never regenerate them from code.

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
import { createSumiFeed, SUMI_FEED, sumiFeed } from '../src/readapi.js';
import { createReceiver } from '../src/serve.js';
import { TokenStore } from '../src/tokens.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const TERRAIN_SQL = fs.readFileSync(path.join(here, 'fixtures', 'terrain-format-fixture.sql'), 'utf8');
const GOLDEN = path.join(here, 'fixtures', 'sumi-feed.json');
const NOW = new Date('2026-10-07T00:00:00Z');

let n = 0;
const uuid = () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
const ev = (kind, ts, body) => ({ id: uuid(), v: 1, ts, device: 'd', producer: 'tsurukame', kind, ...body });

/**
 * A sink, over the fixture's subjects:
 * - 未 (20760) answered "end" (meaning) on 26 Sep: exactly 末's English, and the account names 末;
 * - 上 (20440) answered "below" (meaning) on 26 Sep: 下 the kanji (20450) and 下 the word (21780) both
 *   answer it; the account names 下 the kanji;
 * - 上 answered wrong on its reading in its lesson quiz on 1 Oct (assignment stage 0);
 * - 出る (21830, a word) answered wrong and forgiven: in no pair;
 * - 手 (20500) answered wrong on 1 Jun: outside the 90-day horizon;
 * - 三 (20430) a leech by the fork's score (5 wrong over a streak of 1), passed.
 */
function sink(dir) {
  const db = openDatabase(path.join(dir, 'sink.sqlite'), { tz: 'Australia/Brisbane' });
  const learnt = [20410, 20420, 20430, 20440, 20450, 20460, 20500, 20760, 20770, 21780, 21830];
  const ins = db.prepare('INSERT INTO learnt_ref (subject_id, started_at, srs_stage, passed_at, burned_at) VALUES (?, ?, ?, ?, ?)');
  learnt.forEach((id, i) => ins.run(id, `2026-0${1 + (i % 8)}-10T00:00:00.000Z`, 1 + (i % 9),
    id === 20430 ? '2026-04-01T00:00:00.000Z' : null, id === 20410 ? '2026-08-01T00:00:00.000Z' : null));
  db.prepare(`INSERT INTO lifetime_ref (subject_id, meaning_correct, meaning_incorrect, meaning_current_streak,
    meaning_max_streak, reading_correct, reading_incorrect, reading_current_streak, reading_max_streak, percentage_correct, hidden)
    VALUES (20430, 10, 5, 1, 4, 12, 2, 3, 5, NULL, 0)`).run();
  const wrong = (subject, axis, text, ts, extra = {}) => ev('answer', ts, {
    subject_id: subject, axis, context: 'normal', is_correct: false, checker_result: 'incorrect', submitted_text: text,
    encounter_id: uuid(), session_id: 's1', assignment: { srs_stage: 3 }, ...extra,
  });
  const a1 = wrong(20760, 'meaning', 'end', '2026-09-26T01:00:00Z');
  const a2 = wrong(20440, 'meaning', 'below', '2026-09-26T01:05:00Z');
  const a3 = wrong(21830, 'reading', 'だす', '2026-09-27T01:00:00Z');
  const a4 = wrong(20440, 'reading', 'した', '2026-10-01T01:00:00Z', { assignment: { srs_stage: 0 } });
  const a5 = wrong(20500, 'meaning', 'foot', '2026-06-01T01:00:00Z');
  const events = [a1, a2, a3, a4, a5,
    ev('annotation', a1.ts, { attempt_id: a1.id, candidate_source: 'rung1_local_v5', chosen: [20770], chosen_via: ['offered'],
      chosen_sources: [['meaning_exact']], offered: [] }),
    ev('annotation', a2.ts, { attempt_id: a2.id, candidate_source: 'rung1_local_v5', chosen: [20450], chosen_via: ['offered'],
      chosen_sources: [['meaning_exact']], offered: [] }),
    ev('override', '2026-09-27T01:00:05Z', { attempt_id: a3.id, how: 'mark_correct', subject_id: 21830, axis: 'reading' }),
  ];
  importLines(db, events.map((e) => JSON.stringify(e)).join('\n'), { source: 'fixture', name: 'fixture' });
  return db;
}

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sink-readapi-'));
  const file = path.join(dir, 'terrain.sqlite');
  const t = new Database(file);
  t.exec(TERRAIN_SQL);
  t.close();
  return { dir, db: sink(dir), terrain: openTerrain(file) };
}

test('the feed: per kanji, dated evidence and the pairs with their axis', () => {
  const { db, terrain } = setup();
  const feed = sumiFeed(db, terrain, { now: NOW });
  assert.equal(feed.api, 'sumi-feed');
  assert.equal(feed.version, 1);
  assert.equal(feed.today, '2026-10-07');
  assert.equal(feed.horizon, 90);

  // Kanji only, keyed by character: the words and the radical sharing 未's character are not keys.
  assert.deepEqual(Object.keys(feed.kanji).sort(), ['三', '上', '下', '二', '人', '大', '手', '未', '末'].sort());
  assert.equal(feed.kanji['未'].id, 20760);

  // 未: one wrong meaning answer, a review; 末 named by the account and matched exactly.
  assert.deepEqual(feed.kanji['未'].wrong, [['2026-09-26', 'meaning', 'review', 1]]);
  assert.deepEqual(feed.kanji['未'].pairs, [
    { id: 20770, c: '末', t: 'k', ax: 'meaning', dir: 'as', by: ['acc', 'match'], days: ['2026-09-26'] },
  ]);
  // ...and 末 carries the same pair from the other side.
  assert.deepEqual(feed.kanji['末'].pairs, [
    { id: 20760, c: '未', t: 'k', ax: 'meaning', dir: 'for', by: ['acc', 'match'], days: ['2026-09-26'] },
  ]);
  assert.deepEqual(feed.kanji['末'].wrong, []);

  // 上: a lesson-quiz reading mistake and a review meaning mistake, newest first. Its pairs are on
  // each axis apart: した is exactly a reading of 下 (the kanji and the word), "below" exactly an
  // English of both; only the account names the kanji. 下 the word says it is a word.
  assert.deepEqual(feed.kanji['上'].wrong, [['2026-10-01', 'reading', 'lesson', 1], ['2026-09-26', 'meaning', 'review', 1]]);
  assert.deepEqual(feed.kanji['上'].pairs.map((p) => [p.id, p.t, p.ax, p.by]), [
    [20450, 'k', 'reading', ['match']], [21780, 'w', 'reading', ['match']],
    [20450, 'k', 'meaning', ['acc', 'match']], [21780, 'w', 'meaning', ['match']],
  ]);

  // Outside the horizon: nothing. Forgiven: nothing.
  assert.deepEqual(feed.kanji['手'].wrong, []);
  assert.ok(!JSON.stringify(feed).includes('"2026-06-01"'));

  // The leech score is the fork's: 5 over 1^1.5; passed and burned are flags.
  assert.equal(feed.kanji['三'].leech, 5);
  assert.equal(feed.kanji['三'].passed, '2026-04-01');
  assert.equal(feed.kanji['二'].burned, true);
  assert.equal(feed.kanji['二'].leech, undefined);
});

test('a Forgot or a Near Miss with nothing chosen makes no match pairs; a named item still does', () => {
  const { db, terrain } = setup();
  const attempt = (subject, axis) => db.prepare(`SELECT id FROM events WHERE kind = 'answer'
    AND json_extract(line, '$.subject_id') = ? AND json_extract(line, '$.axis') = ?`).pluck().get(subject, axis);
  const add = (kind, ts, body) => importLines(db, JSON.stringify(ev(kind, ts, body)), { source: 'fixture', name: 'more' });
  const pairsOf = () => sumiFeed(db, terrain, { now: NOW }).kanji['上'].pairs.map((p) => [p.id, p.ax, p.by]);

  // 上 read した in its lesson quiz: Forgot in review. Its exact matches with 下 go.
  add('annotation', '2026-10-01T01:00:01Z', { attempt_id: attempt(20440, 'reading'), chosen: [], chosen_via: [],
    route: ['drew_a_blank'], weak_part: [] });
  // 上 meant "below": a later Near Miss replaces the account that named 下, so its pairs go too.
  add('reflection', '2026-09-26T02:00:00Z', { attempt_id: attempt(20440, 'meaning'), chosen: [], chosen_via: [],
    route: ['near_miss'], labels_shown: false, review_answer: 'changed' });
  assert.deepEqual(pairsOf(), []);

  // Named afterwards on the pair screen: the account is a confusion again, and the text's matches count.
  add('reflection', '2026-10-01T02:00:00Z', { attempt_id: attempt(20440, 'reading'), chosen: [20450], chosen_via: ['offered'],
    route: ['another_character'], labels_shown: false, review_answer: 'changed', weak_part: [] });
  assert.deepEqual(pairsOf(), [[20450, 'reading', ['acc', 'match']], [21780, 'reading', ['match']]]);
});

test('the feed never carries typed text, accounts, sessions or lifetime counts', () => {
  const { db, terrain } = setup();
  const text = JSON.stringify(sumiFeed(db, terrain, { now: NOW }));
  for (const typed of ['"end"', '"below"', 'した', 'だす', '"foot"']) assert.ok(!text.includes(typed), typed);
  assert.ok(!/"(tx|ses|enc|life|lx|lk|text|session_id|encounter_id|attempt_id|chosen|route)"/.test(text));
  assert.ok(!/correct|streak/.test(text));
});

test('without a terrain: no match provenance, the characters from the reference list', () => {
  const { db } = setup();
  const ref = db.prepare('INSERT INTO subject_ref (id, characters, type, level) VALUES (?, ?, ?, ?)');
  ref.run(20760, '未', 'kanji', 7);
  ref.run(20770, '末', 'kanji', 7);
  ref.run(20440, '上', 'kanji', 1);
  ref.run(20450, '下', 'kanji', 1);
  const feed = sumiFeed(db, null, { now: NOW });
  assert.equal(feed.terrain, null);
  assert.deepEqual(Object.keys(feed.kanji).sort(), ['上', '下', '未', '末'].sort());
  assert.deepEqual(feed.kanji['未'].pairs.map((p) => p.by), [['acc']]);
  assert.deepEqual(feed.kanji['上'].pairs.map((p) => [p.id, p.by]), [[20450, ['acc']]]);
});

test('the golden vectors: the feed for the sink above, as Sumi reads it', () => {
  const { db, terrain } = setup();
  const feed = sumiFeed(db, terrain, { now: NOW });
  assert.deepEqual(JSON.parse(JSON.stringify(feed)), JSON.parse(fs.readFileSync(GOLDEN, 'utf8')));
});

test('the served feed: only for a read token, cached by its inputs, with an ETag', async () => {
  const { dir, db, terrain } = setup();
  const tokens = new TokenStore(dir);
  const phone = tokens.create('phone').token;
  const reader = tokens.create('Sumi', { scope: 'read' }).token;
  const feed = createSumiFeed({ db, terrain, now: () => NOW });
  const server = createReceiver({ db, dataDir: dir, tokens, sumiFeed: feed });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = (method, url, auth, headers = {}) =>
    fetch(base + url, { method, headers: { authorization: `Bearer ${auth}`, ...headers }, body: method === 'POST' ? '' : undefined });
  try {
    assert.equal((await call('GET', '/v1/feed/sumi', phone)).status, 401);
    assert.equal((await call('POST', '/v1/events', reader)).status, 401);
    assert.equal((await call('POST', '/v1/labels', reader)).status, 401);
    assert.equal((await call('GET', '/v1/ping', reader)).status, 200);
    assert.equal((await call('GET', '/v1/ping', phone)).status, 200);

    const first = await call('GET', '/v1/feed/sumi', reader);
    assert.equal(first.status, 200);
    const body = await first.json();
    assert.equal(body.api, SUMI_FEED.api);
    const etag = first.headers.get('etag');
    assert.ok(etag);
    const again = await call('GET', '/v1/feed/sumi', reader, { 'if-none-match': etag });
    assert.equal(again.status, 304);
    // Nothing moved, so the same feed (its `computed` time would differ if it were made again).
    assert.equal(feed().etag, etag);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
  assert.deepEqual(tokens.list().map((t) => t.scope), ['push', 'read']);
});

test('a token made before scopes is a push token', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sink-scope-'));
  fs.writeFileSync(path.join(dir, 'push-tokens.json'), JSON.stringify({ tokens: [] }));
  const store = new TokenStore(dir);
  const { token } = store.create('old phone');
  const raw = JSON.parse(fs.readFileSync(path.join(dir, 'push-tokens.json'), 'utf8'));
  assert.equal(raw.tokens[0].scope, undefined);
  assert.equal(store.check(token), true);
  assert.equal(store.check(token, ['read']), false);
  assert.throws(() => store.create('x', { scope: 'admin' }), /no such scope/);
});
