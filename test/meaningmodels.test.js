import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { openDatabase } from '../src/db.js';
import { listModels, rangeOf } from '../src/meaningmodels.js';
import { createReceiver } from '../src/serve.js';
import { TokenStore } from '../src/tokens.js';

// On-device meaning models (meaningmodels.js): listed, and their files served, to a push token.
function modelDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sink-models-'));
  const m = path.join(dir, 'tiny-model');
  fs.mkdirSync(path.join(m, 'Tiny.mlpackage'), { recursive: true });
  fs.writeFileSync(path.join(m, 'Tiny.mlpackage', 'weights.bin'), Buffer.alloc(1000, 7));
  fs.writeFileSync(path.join(m, 'tokenizer.json'), '{}');
  fs.writeFileSync(path.join(m, 'secret.txt'), 'not listed');
  fs.writeFileSync(path.join(m, 'manifest.json'), JSON.stringify({
    kind: 'student', format: 'meaning_model_v1', label_version: 'meaning_labels_v5', bytes: 1002,
    files: [{ path: 'Tiny.mlpackage/weights.bin', size: 1000, sha256: 'x' }, { path: 'tokenizer.json', size: 2, sha256: 'y' }],
  }));
  fs.mkdirSync(path.join(dir, 'no-manifest'));
  return dir;
}

test('the list has every model with a manifest', () => {
  const dir = modelDir();
  const models = listModels(dir);
  assert.deepEqual(models.map((m) => [m.name, m.kind, m.bytes]), [['tiny-model', 'student', 1002]]);
  assert.match(models[0].etag, /^"[0-9a-f]{32}"$/);
  assert.deepEqual(listModels('/nowhere'), []);
});

test('a phone fetches a model\'s manifest and listed files with its push token, and nothing else', async () => {
  const dir = modelDir();
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sink-serve-'));
  const tokens = new TokenStore(dataDir);
  const { token } = tokens.create('test phone');
  const db = openDatabase(path.join(dataDir, 'sink.sqlite'), { tz: 'Australia/Brisbane' });
  const server = createReceiver({ db, dataDir, tokens, meaningModelsDir: dir });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}/v1/meaning-models`;
  const get = (u, headers = {}) => fetch(base + u, { headers: { authorization: `Bearer ${token}`, ...headers } });
  try {
    assert.equal((await fetch(base)).status, 401);
    const list = await (await get('')).json();
    assert.equal(list.models.length, 1);
    const manifest = await get('/tiny-model/manifest.json');
    assert.equal(manifest.status, 200);
    assert.equal(manifest.headers.get('etag'), list.models[0].etag);
    assert.equal((await get('/tiny-model/manifest.json', { 'if-none-match': list.models[0].etag })).status, 304);
    const file = await get('/tiny-model/Tiny.mlpackage/weights.bin');
    assert.equal(file.status, 200);
    assert.equal(Buffer.from(await file.arrayBuffer()).length, 1000);
    assert.equal(file.headers.get('accept-ranges'), 'bytes');
    const etag = file.headers.get('etag');
    assert.equal(etag, '"x"');
    const rest = await get('/tiny-model/Tiny.mlpackage/weights.bin', { range: 'bytes=600-', 'if-range': etag });
    assert.equal(rest.status, 206);
    assert.equal(rest.headers.get('content-range'), 'bytes 600-999/1000');
    assert.equal(Buffer.from(await rest.arrayBuffer()).length, 400);
    const changed = await get('/tiny-model/Tiny.mlpackage/weights.bin', { range: 'bytes=600-', 'if-range': '"old"' });
    assert.equal(changed.status, 200, 'a changed file is sent whole');
    assert.equal(Buffer.from(await changed.arrayBuffer()).length, 1000);
    assert.equal((await get('/tiny-model/Tiny.mlpackage/weights.bin', { range: 'bytes=5000-' })).status, 416);
    assert.equal((await get('/tiny-model/secret.txt')).status, 404, 'only files the manifest lists');
    assert.equal((await get('/tiny-model/..%2F..%2Fsink.sqlite')).status, 404);
    assert.equal((await get('/no-manifest/manifest.json')).status, 404);
    assert.equal((await get('/../tiny-model/manifest.json')).status, 404);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('a byte range is read the way HTTP means it', () => {
  assert.deepEqual(rangeOf('bytes=0-99', 1000), [0, 99]);
  assert.deepEqual(rangeOf('bytes=600-', 1000), [600, 999]);
  assert.deepEqual(rangeOf('bytes=-100', 1000), [900, 999]);
  assert.deepEqual(rangeOf('bytes=900-5000', 1000), [900, 999]);
  assert.equal(rangeOf('bytes=1000-', 1000), 'unsatisfiable');
  assert.equal(rangeOf(undefined, 1000), null);
  assert.equal(rangeOf('bytes=0-1,5-9', 1000), null, 'several ranges: the whole file');
});
