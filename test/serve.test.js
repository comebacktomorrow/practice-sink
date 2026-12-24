import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { openDatabase, SCHEMA_VERSION } from '../src/db.js';
import Database from 'better-sqlite3';
import { Terrain, readingLabeller } from '../src/readingsplit.js';
import { createReceiver } from '../src/serve.js';
import { TokenStore } from '../src/tokens.js';

// Stage 7's receiver: the same import as a file, behind the sink's own token.
const here = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE = fs.readFileSync(path.join(here, 'fixtures', 'tsurukame-synthetic.jsonl'), 'utf8');

async function receiver(options = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sink-serve-'));
  const tokens = new TokenStore(dataDir);
  const { token } = tokens.create('test phone');
  const db = openDatabase(path.join(dataDir, 'sink.sqlite'), { tz: 'Australia/Brisbane' });
  const server = createReceiver({ db, dataDir, tokens, ...options });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = (method, url, { body, auth = token } = {}) =>
    fetch(base + url, {
      method,
      body,
      headers: { ...(auth ? { authorization: `Bearer ${auth}` } : {}), 'content-type': 'application/x-ndjson' },
    });
  const close = () => new Promise((resolve) => server.close(resolve));
  return { dataDir, db, token, call, close };
}

test('no receiver without a token store', () => {
  assert.throws(() => createReceiver({ db: null, dataDir: '/tmp' }), /token store/);
});

test('without the right token, nothing is read or written', async () => {
  const r = await receiver();
  try {
    for (const auth of [null, 'wrong', r.token.slice(0, -1)]) {
      assert.equal((await r.call('GET', '/v1/ping', { auth })).status, 401);
      assert.equal((await r.call('POST', '/v1/events', { auth, body: FIXTURE })).status, 401);
    }
    assert.equal(r.db.prepare('SELECT COUNT(*) AS n FROM events').get().n, 0);
    assert.equal(fs.existsSync(path.join(r.dataDir, 'exports')), false);
  } finally {
    await r.close();
  }
});

test('ping says what the sink holds', async () => {
  const r = await receiver();
  try {
    const res = await r.call('GET', '/v1/ping');
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { ok: true, schema: SCHEMA_VERSION, events: 0, restore: false });
  } finally {
    await r.close();
  }
});

test('a push imports exactly as a file does, is archived, and a repeat changes nothing', async () => {
  const r = await receiver();
  try {
    const first = await r.call('POST', '/v1/events', { body: FIXTURE });
    assert.equal(first.status, 200);
    const counts = await first.json();
    assert.equal(counts.inserted, 40);
    assert.deepEqual(counts.labels, { agree: 1, disagree: 0, waiting: 0, other_version: 0 });
    assert.equal(fs.readdirSync(path.join(r.dataDir, 'exports')).length, 1);

    const again = await (await r.call('POST', '/v1/events', { body: FIXTURE })).json();
    assert.equal(again.inserted, 0);
    assert.equal(again.duplicates, 40);
    assert.equal(r.db.prepare('SELECT COUNT(*) AS n FROM events').get().n, 40);
  } finally {
    await r.close();
  }
});

test('a line that looks like it holds a credential is refused over the wire too', async () => {
  const r = await receiver();
  try {
    const line = JSON.parse(FIXTURE.split('\n')[1]);
    const body = JSON.stringify({ ...line, api_token: 'x' });
    const counts = await (await r.call('POST', '/v1/events', { body })).json();
    assert.equal(counts.rejected, 1);
    assert.equal(r.db.prepare('SELECT line FROM rejects').get().line, null, 'its content stored nowhere');
  } finally {
    await r.close();
  }
});

test('an oversized body is refused, and anything else is not found', async () => {
  const r = await receiver({ maxBytes: 1024 });
  try {
    const big = await r.call('POST', '/v1/events', { body: FIXTURE });
    assert.equal(big.status, 413);
    assert.equal(r.db.prepare('SELECT COUNT(*) AS n FROM events').get().n, 0);
    assert.equal((await r.call('PUT', '/v1/events')).status, 404);
    assert.equal((await r.call('GET', '/')).status, 404);
  } finally {
    await r.close();
  }
});

test('over TLS, with the certificate\'s fingerprint as the phone will show it', async (t) => {
  const { execFileSync } = await import('node:child_process');
  const { fingerprint, readTls } = await import('../src/serve.js');
  const https = await import('node:https');
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sink-tls-'));
  fs.mkdirSync(path.join(dataDir, 'tls'));
  try {
    execFileSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:P-256',
      '-nodes', '-days', '1', '-subj', '/CN=test', '-keyout', path.join(dataDir, 'tls', 'key.pem'),
      '-out', path.join(dataDir, 'tls', 'cert.pem')], { stdio: 'ignore' });
  } catch {
    t.skip('no openssl here');
    return;
  }
  const tls = readTls(dataDir);
  assert.match(fingerprint(tls.cert), /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/);
  const tokens = new TokenStore(dataDir);
  const { token } = tokens.create('test phone');
  const db = openDatabase(path.join(dataDir, 'sink.sqlite'), { tz: 'Australia/Brisbane' });
  const server = createReceiver({ db, dataDir, tokens, tls });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const status = await new Promise((resolve, reject) => {
      https
        .get({ host: '127.0.0.1', port: server.address().port, path: '/v1/ping', ca: tls.cert,
          checkServerIdentity: () => undefined, headers: { authorization: `Bearer ${token}` } },
        (res) => { res.resume(); resolve(res.statusCode); })
        .on('error', reject);
    });
    assert.equal(status, 200);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

// POST /v1/labels: forwarded to the labels service (embedder/labels.py), never stored.
import http from 'node:http';

async function stubLabels(reply) {
  const seen = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      seen.push({ url: req.url, body: JSON.parse(body) });
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(reply));
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { url: `http://127.0.0.1:${server.address().port}`, seen, close: () => new Promise((r) => server.close(r)) };
}

test('labels are asked of the labels service, behind the token, and nothing is stored', async () => {
  const stub = await stubLabels({ labels: { a1: { text: 'Near meaning (Territory)', class: 'M9' } } });
  const r = await receiver({ labelsUrl: stub.url });
  try {
    const body = JSON.stringify({ items: [{ id: 'a1', subject_id: 21490, typed: 'region' }] });
    assert.equal((await r.call('POST', '/v1/labels', { body, auth: 'wrong' })).status, 401);
    assert.equal(stub.seen.length, 0);
    const res = await r.call('POST', '/v1/labels', { body });
    assert.equal(res.status, 200);
    assert.equal((await res.json()).labels.a1.text, 'Near meaning (Territory)');
    assert.equal(stub.seen[0].url, '/labels');
    assert.equal(stub.seen[0].body.items[0].typed, 'region');
    assert.equal(r.db.prepare('SELECT COUNT(*) AS n FROM events').get().n, 0);
    assert.equal(fs.existsSync(path.join(r.dataDir, 'exports')), false);
  } finally {
    await r.close();
    await stub.close();
  }
});

test('labels: no service is a 503, and a credential-looking body is refused unforwarded', async () => {
  const none = await receiver();
  try {
    assert.equal((await none.call('POST', '/v1/labels', { body: '{"items":[]}' })).status, 503);
  } finally {
    await none.close();
  }
  const stub = await stubLabels({ labels: {} });
  const r = await receiver({ labelsUrl: stub.url });
  try {
    const body = JSON.stringify({ items: [{ id: 'x', subject_id: 1, typed: 'Authorization: Bearer abc' }] });
    assert.equal((await r.call('POST', '/v1/labels', { body })).status, 400);
    assert.equal(stub.seen.length, 0);
  } finally {
    await r.close();
    await stub.close();
  }
});

// Reading items are answered by the receiver itself, from the terrain (READING-SPLIT.md); meaning
// items still go to the labels service. An item with no axis is a meaning item.
function fixtureLabeller() {
  const db = new Database(':memory:');
  db.exec(fs.readFileSync(path.join(here, 'fixtures', 'reading-split-terrain.sql'), 'utf8'));
  return readingLabeller(new Terrain(db));
}
const CONTRACT = JSON.parse(fs.readFileSync(path.join(here, 'fixtures', 'labels-contract.json'), 'utf8'));

test('labels: reading items from the terrain, meaning items from the service, in one answer', async () => {
  const [readingItem, meaningItem] = CONTRACT.request.items;
  const stub = await stubLabels({ labels: { [meaningItem.id]: { text: 'Near meaning (Territory)', class: 'M9', version: 'meaning_labels_v1' } } });
  const r = await receiver({ labelsUrl: stub.url, readingLabels: fixtureLabeller() });
  try {
    const res = await r.call('POST', '/v1/labels', { body: JSON.stringify(CONTRACT.request) });
    assert.equal(res.status, 200);
    const { labels } = await res.json();
    const reading = labels[readingItem.id];
    assert.equal(reading.text, "嫌's other reading, as in 機嫌, or voicing · 感 → 想 (感想)");
    assert.equal(reading.class, 'split');
    assert.equal(reading.sourced, true);
    assert.equal(reading.version, 'reading_split_v3');
    for (const key of CONTRACT.label_keys) assert.ok(key in reading, `the reading label has no ${key}`);
    assert.equal(labels[meaningItem.id].text, 'Near meaning (Territory)');
    // Only the meaning item was forwarded, with the learnt set.
    assert.deepEqual(stub.seen[0].body, { learnt: CONTRACT.request.learnt, items: [meaningItem] });
    assert.equal(r.db.prepare('SELECT COUNT(*) AS n FROM events').get().n, 0);
  } finally {
    await r.close();
    await stub.close();
  }
});

test('labels: an item with no axis is a meaning item, as older phones send', async () => {
  const stub = await stubLabels({ labels: { old: { text: 'Different meaning', class: 'M10' } } });
  const r = await receiver({ labelsUrl: stub.url, readingLabels: fixtureLabeller() });
  try {
    const body = JSON.stringify({ items: [{ id: 'old', subject_id: 21490, typed: 'banana' }] });
    const res = await r.call('POST', '/v1/labels', { body });
    assert.equal(res.status, 200);
    assert.equal((await res.json()).labels.old.text, 'Different meaning');
    assert.equal(stub.seen[0].body.items[0].id, 'old');
  } finally {
    await r.close();
    await stub.close();
  }
});

test('labels: reading items need no labels service, and one with nothing to say is null', async () => {
  const r = await receiver({ readingLabels: fixtureLabeller() });
  try {
    const body = JSON.stringify({ learnt: null, items: [
      { id: 'a', subject_id: 22730, typed: 'こまる', axis: 'reading' },
      { id: 'b', subject_id: 22410, typed: 'ぬぬぬぬ', axis: 'reading' },
      { id: 'c', subject_id: 22750, typed: 'げんおそう', axis: 'meaning' },
    ] });
    const res = await r.call('POST', '/v1/labels', { body });
    assert.equal(res.status, 200);
    const answer = await res.json();
    const { labels } = answer;
    assert.equal(labels.a.text, 'Looks like 困 (困る)');
    assert.equal(labels.b, null, 'no known source is no label');
    assert.equal('c' in labels, false, 'a meaning item with no service is left out');
    // ... and said so, so the phone can mark its card label_unavailable.
    assert.deepEqual(answer.unavailable, ['c']);
  } finally {
    await r.close();
  }
});

test('labels: without a terrain, reading items are null, not an error', async () => {
  const r = await receiver();
  try {
    const body = JSON.stringify({ items: [{ id: 'a', subject_id: 22730, typed: 'こまる', axis: 'reading' }] });
    const res = await r.call('POST', '/v1/labels', { body });
    assert.equal(res.status, 200);
    // Null as before, and listed: no terrain is no answer, not "nothing to say".
    assert.deepEqual(await res.json(), { labels: { a: null }, unavailable: ['a'] });
    assert.equal((await r.call('POST', '/v1/labels', { body: 'not json' })).status, 400);
  } finally {
    await r.close();
  }
});

test('labels: a labels service that fails beside reading items is reported, not dropped silently', async () => {
  const [readingItem, meaningItem] = CONTRACT.request.items;
  // A service that answers 500: the reading item is still answered, the meaning item is listed.
  const failing = http.createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      res.writeHead(500, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'model not loaded' }));
    });
  });
  await new Promise((resolve) => failing.listen(0, '127.0.0.1', resolve));
  const logged = [];
  const r = await receiver({
    labelsUrl: `http://127.0.0.1:${failing.address().port}`, readingLabels: fixtureLabeller(),
    log: (line) => logged.push(line),
  });
  try {
    const res = await r.call('POST', '/v1/labels', { body: JSON.stringify(CONTRACT.request) });
    assert.equal(res.status, 200);
    const answer = await res.json();
    assert.ok(answer.labels[readingItem.id].text);
    assert.equal(meaningItem.id in answer.labels, false);
    assert.deepEqual(answer.unavailable, [meaningItem.id]);
    for (const key of Object.keys(answer)) assert.ok(CONTRACT.answer_keys.includes(key), `answer key ${key} not in the contract`);
    assert.ok(logged.some((l) => l === '200 POST /v1/labels: 1 meaning, 1 reading, 1 unavailable'), logged.join('\n'));
  } finally {
    await r.close();
    await new Promise((resolve) => failing.close(resolve));
  }
  // A service that cannot be reached at all: the same.
  const down = await receiver({ labelsUrl: 'http://127.0.0.1:9', readingLabels: fixtureLabeller(), log: () => {} });
  try {
    const answer = await (await down.call('POST', '/v1/labels', { body: JSON.stringify(CONTRACT.request) })).json();
    assert.deepEqual(answer.unavailable, [meaningItem.id]);
  } finally {
    await down.close();
  }
});

test('labels: an answer with every item answered has no unavailable key', async () => {
  const [, meaningItem] = CONTRACT.request.items;
  const stub = await stubLabels({ labels: { [meaningItem.id]: null } });
  const r = await receiver({ labelsUrl: stub.url, readingLabels: fixtureLabeller() });
  try {
    const answer = await (await r.call('POST', '/v1/labels', { body: JSON.stringify(CONTRACT.request) })).json();
    assert.equal('unavailable' in answer, false);
    assert.equal(answer.labels[meaningItem.id], null, 'asked, and nothing to say');
  } finally {
    await r.close();
    await stub.close();
  }
});
