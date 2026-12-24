import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import { openDatabase } from '../src/db.js';
import { BUNDLE_FORMAT, LABEL_VERSION, LINK_TYPES, LINKS_VERSION, RELATION_ORDER, buildMeaningBundle,
  bundleEtag, fromHalf, meaningBundleSource, toHalf, typesOf } from '../src/meaningbundle.js';
import { KIND_OF, TYPE_LABEL } from '../web/landscape/lib/model.js';
import { createReceiver } from '../src/serve.js';
import { TokenStore } from '../src/tokens.js';

// The meaning bundle (meaningbundle.js): the terrain data the phone's own meaning labels read.
const here = path.dirname(fileURLToPath(import.meta.url));
const TERRAIN_SQL = fs.readFileSync(path.join(here, 'fixtures', 'terrain-format-fixture.sql'), 'utf8');

function fixtureTerrain() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sink-bundle-'));
  const file = path.join(dir, 'terrain.sqlite');
  const t = new Database(file);
  t.exec(TERRAIN_SQL);
  t.close();
  return { dir, file };
}

test('half precision: exact where it can be, nearest otherwise, ties to even', () => {
  for (const [v, h] of [[0, 0x0000], [1, 0x3c00], [-1, 0xbc00], [0.5, 0x3800], [65504, 0x7bff],
    [2 ** -24, 0x0001], [2 ** -14, 0x0400], [1 + 2 ** -11, 0x3c00], [1 + 3 * 2 ** -11, 0x3c02]]) {
    assert.equal(toHalf(v), h, `toHalf(${v})`);
  }
  for (const v of [0.123456, -0.0421, 0.9, 1e-5]) assert.ok(Math.abs(fromHalf(toHalf(v)) - v) <= Math.abs(v) * 2 ** -11 + 2 ** -25);
});

// The image holds src/ and test/ but not embedder/: there the check is the repository's.
const LABELS_PY = path.join(here, '..', 'embedder', 'labels.py');
test('the rules version and relation order are the labels service\'s own',
  { skip: !fs.existsSync(LABELS_PY) && 'embedder/labels.py is not in this image' }, () => {
  const py = fs.readFileSync(LABELS_PY, 'utf8');
  assert.equal(py.match(/^VERSION = "([^"]+)"/m)[1], LABEL_VERSION);
  const order = py.match(/^RELATION_ORDER = \[([^\]]+)\]/m)[1].match(/"([^"]+)"/g).map((s) => s.slice(1, -1));
  assert.deepEqual(order, RELATION_ORDER);
});

test('the bundle holds the terrain\'s English, its vectors in half precision, and its relations', () => {
  const { dir, file } = fixtureTerrain();
  const out = path.join(dir, 'bundle.sqlite');
  const info = buildMeaningBundle(file, out);
  const t = new Database(file, { readonly: true });
  const b = new Database(out, { readonly: true });
  try {
    const meta = Object.fromEntries(b.prepare('SELECT key, value FROM meta').all().map((r) => [r.key, r.value]));
    assert.equal(meta.format, BUNDLE_FORMAT);
    assert.equal(meta.label_version, LABEL_VERSION);
    assert.equal(meta.dtype, 'float16le');
    assert.equal(meta.terrain, t.prepare("SELECT value FROM meta WHERE key = 'version'").get().value);
    const stored = t.prepare('SELECT text, vector FROM meaning_vector ORDER BY text').all();
    assert.equal(Number(meta.count), stored.length);
    assert.equal(info.count, stored.length);
    const dims = Number(meta.dims);
    assert.equal(dims * 4, stored[0].vector.length);

    // Rows in text order, each the stored vector to within half precision: the cosine with the
    // original is 0.9999 or better.
    const texts = b.prepare('SELECT row, text FROM text ORDER BY row').all();
    assert.deepEqual(texts.map((r) => r.text), stored.map((r) => r.text));
    const matrix = b.prepare('SELECT data FROM matrix WHERE id = 1').get().data;
    assert.equal(matrix.length, stored.length * dims * 2);
    let worst = 1;
    stored.forEach((r, i) => {
      const v = new Float32Array(r.vector.buffer, r.vector.byteOffset, dims);
      let dot = 0;
      let norm = 0;
      for (let j = 0; j < dims; j += 1) {
        const h = fromHalf(matrix.readUInt16LE((i * dims + j) * 2));
        dot += h * v[j];
        norm += h * h;
      }
      worst = Math.min(worst, dot / Math.sqrt(norm));
    });
    assert.ok(worst >= 0.9999, `lowest cosine ${worst}`);

    // Accepted English only, and only English with a vector (labels.py's Terrain).
    const meanings = b.prepare('SELECT subject, position, normalized FROM meaning').all();
    const want = t.prepare(`SELECT subject, position, normalized FROM subject_meaning
                            WHERE meaning_type != 'blacklist' ORDER BY subject, position`).all()
      .filter((m) => stored.some((s) => s.text === m.normalized));
    assert.deepEqual(meanings, want);
    assert.ok(t.prepare("SELECT COUNT(*) AS n FROM subject_meaning WHERE meaning_type = 'blacklist'").get().n > 0,
      'the fixture has blacklisted English to leave out');

    // The strongest relation per pair, smaller id first.
    for (const r of b.prepare('SELECT a, b, rank FROM related').all()) {
      assert.ok(r.a < r.b);
      const types = t.prepare('SELECT type FROM relation WHERE (a = ? AND b = ?) OR (a = ? AND b = ?)')
        .all(r.a, r.b, r.b, r.a).map((x) => RELATION_ORDER.indexOf(x.type)).filter((x) => x >= 0);
      assert.equal(r.rank, Math.min(...types));
    }
    const pairs = t.prepare("SELECT COUNT(*) AS n FROM relation WHERE type = 'transitivity_pair'").get().n;
    assert.equal(b.prepare('SELECT COUNT(*) AS n FROM partner').get().n, pairs);
    for (const v of b.prepare('SELECT valency FROM valency').all()) assert.ok(Array.isArray(JSON.parse(v.valency)));
  } finally {
    t.close();
    b.close();
  }
});

test('the phone fetches the bundle with its push token, and again only when it changed', async () => {
  const { dir, file } = fixtureTerrain();
  const t = new Database(file, { readonly: true });
  const version = t.prepare("SELECT value FROM meta WHERE key = 'version'").get().value;
  t.close();
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sink-serve-'));
  const tokens = new TokenStore(dataDir);
  const { token } = tokens.create('test phone');
  const db = openDatabase(path.join(dataDir, 'sink.sqlite'), { tz: 'Australia/Brisbane' });
  const meaningBundle = meaningBundleSource({ terrainPath: file, terrainVersion: version, dir: path.join(dir, 'bundles') });
  const server = createReceiver({ db, dataDir, tokens, meaningBundle });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}/v1/meaning-bundle`;
  try {
    assert.equal((await fetch(url)).status, 401);
    const res = await fetch(url, { headers: { authorization: `Bearer ${token}` } });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('etag'), bundleEtag(version));
    assert.equal(res.headers.get('content-type'), 'application/vnd.sqlite3');
    const bytes = Buffer.from(await res.arrayBuffer());
    assert.equal(bytes.subarray(0, 15).toString('latin1'), 'SQLite format 3');
    const again = await fetch(url, { headers: { authorization: `Bearer ${token}`, 'if-none-match': bundleEtag(version) } });
    assert.equal(again.status, 304);
    assert.equal(res.headers.get('accept-ranges'), 'bytes');
    const auth = { authorization: `Bearer ${token}` };
    const rest = await fetch(url, { headers: { ...auth, range: 'bytes=100-', 'if-range': bundleEtag(version) } });
    assert.equal(rest.status, 206, 'the rest of a cut-off download');
    assert.deepEqual(Buffer.from(await rest.arrayBuffer()), bytes.subarray(100));
    const stale = await fetch(url, { headers: { ...auth, range: 'bytes=100-', 'if-range': '"older"' } });
    assert.equal(stale.status, 200, 'a newer bundle comes whole');
    assert.equal(Buffer.from(await stale.arrayBuffer()).length, bytes.length);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('no terrain, no bundle', () => {
  assert.equal(meaningBundleSource({ terrainPath: '/nowhere/terrain.sqlite', terrainVersion: 'v1', dir: '/tmp' }), null);
});

test('link_types holds every relation type of every pair, for the lens, beside an unchanged related', () => {
  const { dir, file } = fixtureTerrain();
  const out = path.join(dir, 'bundle.sqlite');
  buildMeaningBundle(file, out);
  const t = new Database(file, { readonly: true });
  const b = new Database(out, { readonly: true });
  try {
    const meta = Object.fromEntries(b.prepare('SELECT key, value FROM meta').all().map((r) => [r.key, r.value]));
    assert.equal(meta.format, 'meaning_bundle_v1', 'the phones in use accept only this format');
    assert.equal(meta.links_version, LINKS_VERSION);
    assert.deepEqual(JSON.parse(meta.link_types), LINK_TYPES);
    const want = new Map();
    for (const r of t.prepare('SELECT a, b, type FROM relation').all()) {
      const key = `${Math.min(r.a, r.b)}:${Math.max(r.a, r.b)}`;
      (want.get(key) ?? want.set(key, new Set()).get(key)).add(r.type);
    }
    const got = new Map(b.prepare('SELECT a, b, mask FROM link_types').all().map((r) => [`${r.a}:${r.b}`, new Set(typesOf(r.mask))]));
    assert.equal(got.size, want.size);
    for (const [key, types] of want) assert.deepEqual([...got.get(key)].sort(), [...types].sort(), key);
    // related is as it was: each pair's strongest relation by RELATION_ORDER, and only those.
    for (const r of b.prepare('SELECT a, b, rank FROM related').all()) {
      const types = want.get(`${r.a}:${r.b}`);
      assert.equal(RELATION_ORDER.findIndex((x) => types.has(x)), r.rank, `${r.a}:${r.b}`);
    }
    assert.ok(bundleEtag('v').includes(LINKS_VERSION), 'phones fetch the new file once');
    assert.ok(LINK_TYPES.length <= 31, 'the mask fits a signed 32-bit int');
  } finally {
    t.close();
    b.close();
  }
});

test('nothing on the sink but the bundle builder knows link_types: labels, custody and the rest read related', () => {
  const dirs = [['src', '.js'], ['embedder', '.py']];
  const seen = [];
  for (const [d, ext] of dirs) {
    const full = path.join(here, '..', d);
    if (!fs.existsSync(full)) continue;
    for (const f of fs.readdirSync(full).filter((x) => x.endsWith(ext))) {
      if (fs.readFileSync(path.join(full, f), 'utf8').includes('link_types')) seen.push(`${d}/${f}`);
    }
  }
  assert.deepEqual(seen, ['src/meaningbundle.js']);
});

test('every relation type in the terrain has a bit, and a kind and a name on the landscape page', () => {
  const t = new Database(':memory:');
  t.exec(TERRAIN_SQL);
  const types = t.prepare('SELECT DISTINCT type FROM relation').pluck().all();
  t.close();
  assert.ok(types.includes('sounds_alike'));
  for (const type of new Set([...types, ...LINK_TYPES])) {
    assert.ok(LINK_TYPES.includes(type), `${type} has a bit`);
    assert.ok(KIND_OF[type], `${type} has a kind`);
    assert.ok(TYPE_LABEL[type], `${type} has a name`);
  }
  assert.equal(KIND_OF.sounds_alike, 'sound');
  assert.equal(LINK_TYPES.indexOf('sounds_alike'), 21, 'appended, so masks already on phones still read the same');
});

test('the shared link vectors decode to the lens\'s kinds and rings', () => {
  const v = JSON.parse(fs.readFileSync(path.join(here, 'fixtures', 'bundle-links.json'), 'utf8'));
  assert.equal(v.links_version, LINKS_VERSION);
  assert.deepEqual(v.link_types, LINK_TYPES);
  for (const c of v.cases) {
    const byId = new Map(c.pairs);
    for (const e of c.expect) assert.ok(byId.has(e.id), `${c.name}: ${e.id} has a mask`);
    assert.ok(c.expect.some((e) => e.ring >= 2), `${c.name}: some neighbours are linked two ways`);
  }
});
