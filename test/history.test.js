import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import http from 'node:http';
import { openDatabase } from '../src/db.js';
import { historyPage, parseCursor } from '../src/history.js';
import { importLines } from '../src/ingest.js';
import { createReceiver } from '../src/serve.js';
import { IMPORT_MS, PAIRING_MS, RESTORE_MS, TokenStore } from '../src/tokens.js';
import { site, tmp } from './admin-site.js';

// The phone's history back (READ-API.md, `capture-history`).
const here = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE = JSON.parse(fs.readFileSync(path.join(here, 'fixtures', 'capture-history.json'), 'utf8'));
const SUMI = JSON.stringify({ v: 1, id: '00000000-0000-4000-8000-0000000000ff', ts: '2026-12-05T00:00:00.000Z',
  device: 'ipad', producer: 'sumi', kind: 'session' });

function filled(dir = tmp()) {
  const db = openDatabase(path.join(dir, 'sink.sqlite'), { tz: 'Australia/Brisbane' });
  // Out of order, as a late push from a second phone would be, and with one of Sumi's.
  const lines = [...FIXTURE.lines.slice(5), SUMI, ...FIXTURE.lines.slice(0, 5)];
  importLines(db, lines.join('\n'), { source: 's', name: 'test' });
  return db;
}

test('the pages are the fork\'s lines as stored, oldest first, whatever order they arrived in', () => {
  const db = filled();
  const first = historyPage(db, null, FIXTURE.limit);
  assert.deepEqual(first, FIXTURE.pages[0]);
  assert.deepEqual(historyPage(db, parseCursor(first.next), FIXTURE.limit), FIXTURE.pages[1]);
});

test('events at the same instant are neither skipped nor repeated across a page', () => {
  const db = filled();
  const seen = [];
  for (let after = null, more = true; more;) {
    const page = historyPage(db, after, 1);
    seen.push(...page.lines);
    more = page.next !== null;
    after = parseCursor(page.next);
  }
  assert.deepEqual(seen, FIXTURE.lines);
});

test('an empty sink gives an empty last page', () => {
  const db = openDatabase(path.join(tmp(), 'sink.sqlite'), { tz: 'Australia/Brisbane' });
  assert.deepEqual(historyPage(db), { api: 'capture-history', version: 1, total: 0, next: null, lines: [] });
});

test('the phone\'s Leeches stack comes back with its history (LEECH-RULES.md §8)', () => {
  const event = (n, fields) => JSON.stringify({ v: 1, id: `00000000-0000-4000-8000-0000000000e${n}`,
    ts: `2026-12-24T00:0${n}:00.000Z`, device: 'old-phone', producer: 'tsurukame', threshold: 1,
    rules_version: 'leech_rules_v1', ...fields });
  const lines = [
    event(1, { kind: 'leech-seed', members: [101, 102] }),
    event(2, { kind: 'leech-change', subject_id: 103, member: true, stage: 5 }),
    event(3, { kind: 'leech-change', subject_id: 101, member: false, stage: 4 }),
  ];
  const db = openDatabase(path.join(tmp(), 'sink.sqlite'), { tz: 'Australia/Brisbane' });
  const counts = importLines(db, lines.join('\n'), { source: 's', name: 'test' });
  assert.equal(counts.inserted, 3);
  assert.equal(counts.unrolled, 0, 'not an answer the reports missed');
  assert.deepEqual(historyPage(db).lines, lines);
});

test('only a cursor a page gave is one', () => {
  for (const bad of ['', '5', '2026-12-05', "2026-12-05T00:00:00.000Z~' OR 1=1", undefined]) assert.equal(parseCursor(bad), null);
});

test('a push token reads nothing back until the token page allows it, for a day, that token only', async () => {
  const dataDir = tmp();
  let clock = new Date('2026-12-23T00:00:00Z');
  const tokens = new TokenStore(dataDir, { now: () => clock });
  const phone = tokens.create('new phone');
  const other = tokens.create('other phone');
  const reader = tokens.create('reader', { scope: 'read' });
  const logged = [];
  const server = createReceiver({ db: filled(dataDir), dataDir, tokens, log: (l) => logged.push(l) });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const get = (token, query = '') => fetch(`http://127.0.0.1:${server.address().port}/v1/events${query}`,
    { headers: token ? { authorization: `Bearer ${token}` } : {} });
  try {
    assert.equal((await get(null)).status, 401);
    assert.equal((await get(reader.token)).status, 401);
    assert.equal((await get(phone.token)).status, 403);

    assert.equal(tokens.allowRestore(reader.id), false, 'never a reader');
    assert.equal(tokens.allowRestore(phone.id), true);
    assert.equal(new TokenStore(dataDir, { now: () => clock }).mayRestore(phone.token), true, 'survives a restart');
    assert.equal((await get(other.token)).status, 403);
    const res = await get(phone.token);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.deepEqual((await res.json()).lines, FIXTURE.lines);
    const rest = await get(phone.token, `?after=${encodeURIComponent(FIXTURE.pages[0].next)}`);
    assert.deepEqual((await rest.json()).lines, FIXTURE.pages[1].lines);
    assert.equal((await get(phone.token, '?after=nonsense')).status, 400);
    assert.ok(!logged.join('\n').includes('subject_id'), 'counts only in the log');

    clock = new Date(clock.getTime() + RESTORE_MS);
    assert.equal((await get(phone.token)).status, 403);
    assert.equal((await get(phone.token, '?after=nonsense')).status, 403);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('a page is gzipped only when asked', async () => {
  const dataDir = tmp();
  const tokens = new TokenStore(dataDir);
  const { id, token } = tokens.create('phone');
  tokens.allowRestore(id);
  const server = createReceiver({ db: filled(dataDir), dataDir, tokens });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const get = (headers) => new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port: server.address().port, path: '/v1/events',
      headers: { authorization: `Bearer ${token}`, ...headers } }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ encoding: res.headers['content-encoding'], body: Buffer.concat(chunks) }));
    }).on('error', reject);
  });
  try {
    const plain = await get({});
    const zipped = await get({ 'accept-encoding': 'gzip' });
    assert.equal(plain.encoding, undefined);
    assert.equal(zipped.encoding, 'gzip');
    assert.deepEqual(gunzipSync(zipped.body), plain.body);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('Allow restore on the token page, signed in only', async () => {
  const s = await site();
  try {
    const PASSWORD = 'correct horse battery';
    const { id, token } = s.tokens.create('New phone');
    await s.request('POST', '/admin/setup', { password: PASSWORD, confirm: PASSWORD });
    const cookie = s.cookie();
    s.forgetCookie();
    await s.request('POST', '/admin/tokens/restore', { id });
    assert.equal(s.tokens.mayRestore(token), false);
    s.setCookie(cookie);
    assert.match((await s.request('GET', '/admin')).text, /Allow restore<\/button>/);
    await s.request('POST', '/admin/tokens/restore', { id });
    assert.equal(s.tokens.mayRestore(token), true);
    const text = (await s.request('GET', '/admin')).text;
    assert.match(text, /May restore until/);
    assert.doesNotMatch(text, /Allow restore<\/button>/);
  } finally {
    await s.close();
  }
});

test('Import history: nothing until the first ping, then one download within the hour', async () => {
  const dataDir = tmp();
  let clock = new Date('2026-12-23T00:00:00Z');
  const tokens = new TokenStore(dataDir, { now: () => clock });
  const server = createReceiver({ db: filled(dataDir), dataDir, tokens });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const get = (token, where) => fetch(`http://127.0.0.1:${server.address().port}${where}`, { headers: { authorization: `Bearer ${token}` } });
  const mayRestore = async (token) => (await (await get(token, '/v1/ping')).json()).restore;
  const add = (importHistory = true) => tokens.create('new phone', { importHistory }).token;
  try {
    const plain = add(false);
    assert.equal(await mayRestore(plain), false);
    assert.equal((await get(plain, '/v1/events')).status, 403);

    const phone = add();
    assert.equal((await get(phone, '/v1/events')).status, 403, 'not before the ping');
    assert.equal(await mayRestore(phone), true);
    // A page that is not the last does not end it, so a dropped download can start again.
    const query = `/v1/events?after=${encodeURIComponent(FIXTURE.pages[0].next)}`;
    assert.equal(tokens.mayRestore(phone), true);
    assert.equal((await get(phone, query)).status, 200);
    for (let i = 0; i < 50 && tokens.mayRestore(phone); i++) await new Promise((r) => setTimeout(r, 5));
    assert.equal((await get(phone, '/v1/events')).status, 403, 'once');
    assert.equal(await mayRestore(phone), false, 'a second ping does not start it again');

    const slow = add();
    assert.equal(await mayRestore(slow), true);
    clock = new Date(clock.getTime() + IMPORT_MS);
    assert.equal(await mayRestore(slow), false, 'an hour');

    const late = add();
    clock = new Date(clock.getTime() + PAIRING_MS);
    assert.equal(await mayRestore(late), false, 'the code had expired');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('Allow restore keeps its day after a download', () => {
  const tokens = new TokenStore(tmp());
  const { id, token } = tokens.create('phone', { importHistory: true });
  tokens.startImport(token);
  tokens.allowRestore(id);
  tokens.finishImport(token);
  assert.equal(tokens.mayRestore(token), true);
});

test('a reader never imports', () => {
  const tokens = new TokenStore(tmp());
  const { token } = tokens.create('reader', { scope: 'read', importHistory: true });
  tokens.startImport(token);
  assert.equal(tokens.mayRestore(token), false);
});

test('the Import history tick reaches the token and the code', async () => {
  const s = await site();
  try {
    const PASSWORD = 'correct horse battery';
    await s.request('POST', '/admin/setup', { password: PASSWORD, confirm: PASSWORD });
    assert.match((await s.request('GET', '/admin')).text, /name="history" value="1" checked/);
    const add = async (form) => {
      const page = await s.request('GET', (await s.request('POST', '/admin/tokens', form)).headers.location);
      return page.text;
    };
    assert.match(await add({ name: 'Ticked', history: '1' }), /download your history/);
    assert.doesNotMatch(await add({ name: 'Not ticked' }), /download your history/);
    const kept = s.tokens.tokens;
    assert.ok(kept.find((t) => t.name === 'Ticked').importUntil);
    assert.equal(kept.find((t) => t.name === 'Not ticked').importUntil, undefined);
  } finally {
    await s.close();
  }
});
