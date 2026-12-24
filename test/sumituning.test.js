// The judge's tuning for Sumi (writing.js `sumiTuning`, served as GET /v1/tuning/sumi; docs/specifications/READ-API.md
// `sumi-tuning`): a kept tuning made current on the writing page, read by Sumi's server at its next fetch.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { openDatabase } from '../src/db.js';
import { createReceiver } from '../src/serve.js';
import { TokenStore } from '../src/tokens.js';
import { checksTuning, currentTuning, keepTuning, setChecksTuning, setCurrentTuning, sumiTuning, tuningsIn } from '../src/writing.js';

const here = dirname(fileURLToPath(import.meta.url));
const GOLDEN = join(here, 'fixtures', 'sumi-tuning.json');
const fresh = () => {
  const dir = mkdtempSync(join(tmpdir(), 'sink-tuning-'));
  return { dir, db: openDatabase(join(dir, 'sink.sqlite'), { tz: 'Australia/Brisbane' }) };
};
const at = (s) => () => new Date(s);

test('a kept tuning made current, and back to the shipped one; the history kept', () => {
  const { db } = fresh();
  assert.equal(currentTuning(db), null, 'nothing current: Sumi\'s shipped tuning');
  const a = keepTuning(db, { name: 'working draft', knobs: JSON.stringify({ recall: { shape: 0.028 } }), now: at('2026-10-19T10:00:00Z') });
  const b = keepTuning(db, { name: 'form draft', knobs: JSON.stringify({ form: { align: 6 } }), now: at('2026-10-19T11:00:00Z') });
  assert.equal(setCurrentTuning(db, { id: String(b.id), now: at('2026-10-19T12:00:00Z') }).name, 'form draft');
  assert.deepEqual(tuningsIn(db).map((t) => [t.name, t.current, t.checks]), [['form draft', true, false], ['working draft', false, false]]);
  assert.equal(setCurrentTuning(db, { id: a.id, now: at('2026-10-19T13:00:00Z') }).name, 'working draft');
  assert.equal(setCurrentTuning(db, { id: '' }), null);
  assert.equal(currentTuning(db), null);
  assert.throws(() => setCurrentTuning(db, { id: 99 }), /no such tuning/);
  assert.equal(db.prepare('SELECT COUNT(*) FROM judge_tuning_current').pluck().get(), 3, 'every change kept');
});

test('the golden vectors: the payload Sumi reads, with none, one current for both, and a new one current apart from checks', () => {
  const { db } = fresh();
  const golden = JSON.parse(fs.readFileSync(GOLDEN, 'utf8'));
  assert.deepEqual(JSON.parse(sumiTuning(db).text), golden.none);
  const t = keepTuning(db, { name: 'working draft \\ recall', note: 'shape, turn, short', knobs: JSON.stringify({ recall: { angle: 15, shape: 0.028, short: 0.68 }, form: { align: 6 } }), now: at('2026-10-19T10:00:00Z') });
  setCurrentTuning(db, { id: t.id, now: at('2026-10-19T12:00:00Z') });
  setChecksTuning(db, { id: t.id, now: at('2026-10-19T12:00:00Z') });
  assert.deepEqual(JSON.parse(sumiTuning(db).text), golden.current);
  // D29: a new tuning made current reaches practice; checks keep theirs until it is applied to them
  const u = keepTuning(db, { name: 'looser recall', knobs: JSON.stringify({ recall: { angle: 18, shape: 0.032, short: 0.6 } }), now: at('2026-11-16T09:00:00Z') });
  setCurrentTuning(db, { id: u.id, now: at('2026-11-16T09:05:00Z') });
  assert.deepEqual(JSON.parse(sumiTuning(db).text), golden.apart);
  // the vector for a sink from before D29 is the current one without `checks`
  const { checks, ...before } = golden.current;
  assert.deepEqual(golden.beforeChecks, before);
});

test('D29: checks are judged under their own tuning, changed only when applied to them, and kept as a history', () => {
  const { db } = fresh();
  const a = keepTuning(db, { name: 'a', knobs: '{"recall":{"shape":0.03}}', now: at('2026-11-01T00:00:00Z') });
  const b = keepTuning(db, { name: 'b', knobs: '{"recall":{"shape":0.04}}', now: at('2026-11-02T00:00:00Z') });
  setCurrentTuning(db, { id: a.id });
  assert.equal(checksTuning(db), null, 'making one current does not touch checks');
  assert.equal(setChecksTuning(db, { id: String(a.id), now: at('2026-11-03T00:00:00Z') }).madeCurrentAt, '2026-11-03T00:00:00.000Z');
  setCurrentTuning(db, { id: b.id });
  assert.deepEqual([currentTuning(db).name, checksTuning(db).name], ['b', 'a']);
  assert.deepEqual(tuningsIn(db).map((t) => [t.name, t.current, t.checks]), [['b', true, false], ['a', false, true]]);
  assert.equal(setChecksTuning(db, { id: '' }), null, 'checks back to the shipped knobs');
  assert.throws(() => setChecksTuning(db, { id: 99 }), /no such tuning/);
  assert.equal(db.prepare('SELECT COUNT(*) FROM judge_tuning_checks').pluck().get(), 2);
});

test('D29: a store from before checks had their own tuning starts them under the current one, once', () => {
  const { dir, db } = fresh();
  // as a store from before: the checks history empty and never seeded, a tuning current
  const a = keepTuning(db, { name: 'live', knobs: '{"form":{"align":0}}', now: at('2026-10-24T04:03:16Z') });
  setCurrentTuning(db, { id: a.id, now: at('2026-10-24T04:03:18Z') });
  db.prepare('DELETE FROM judge_tuning_checks').run();
  db.prepare("DELETE FROM meta WHERE key = 'checks_tuning_seeded'").run();
  db.close();
  const again = openDatabase(join(dir, 'sink.sqlite'), { tz: 'Australia/Brisbane' });
  assert.deepEqual([checksTuning(again).name, checksTuning(again).madeCurrentAt], ['live', '2026-10-24T04:03:18.000Z']);
  // and never again: a later current tuning is not copied to checks by opening the store
  const b = keepTuning(again, { name: 'later', knobs: '{"form":{"align":5}}' });
  setCurrentTuning(again, { id: b.id });
  again.close();
  const third = openDatabase(join(dir, 'sink.sqlite'), { tz: 'Australia/Brisbane' });
  assert.equal(checksTuning(third).name, 'live');
  third.close();
});

test('D29: a fresh store with nothing current seeds nothing, and a tuning made current later stays off checks', () => {
  const { dir, db } = fresh();
  const a = keepTuning(db, { name: 'first', knobs: '{"form":{"align":5}}' });
  setCurrentTuning(db, { id: a.id });
  db.close();
  const again = openDatabase(join(dir, 'sink.sqlite'), { tz: 'Australia/Brisbane' });
  assert.equal(checksTuning(again), null);
  again.close();
});

test('served only to a read token, with an ETag', async () => {
  const { dir, db } = fresh();
  const tokens = new TokenStore(dir);
  const phone = tokens.create('phone').token;
  const reader = tokens.create('Sumi', { scope: 'read' }).token;
  const server = createReceiver({ db, dataDir: dir, tokens, sumiTuning: () => sumiTuning(db) });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = (auth, headers = {}) => fetch(`${base}/v1/tuning/sumi`, { headers: { authorization: `Bearer ${auth}`, ...headers } });
  try {
    assert.equal((await call(phone)).status, 401);
    const first = await call(reader);
    assert.equal(first.status, 200);
    assert.deepEqual(await first.json(), { api: 'sumi-tuning', version: 1, tuning: null, checks: null });
    const etag = first.headers.get('etag');
    assert.equal((await call(reader, { 'if-none-match': etag })).status, 304);
    const t = keepTuning(db, { name: 'x', knobs: '{"trace":{"offset":0.03}}' });
    setCurrentTuning(db, { id: t.id });
    const moved = await call(reader, { 'if-none-match': etag });
    assert.equal(moved.status, 200, 'a new current tuning is a new ETag');
    assert.equal((await moved.json()).tuning.knobs.trace.offset, 0.03);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
