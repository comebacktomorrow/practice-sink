import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import Database from 'better-sqlite3';
import { fetchModel } from '../src/model.js';

const sha = (text) => createHash('sha256').update(text).digest('hex');

function terrainWith(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sink-model-'));
  const file = path.join(dir, 'terrain.sqlite');
  const db = new Database(file);
  db.exec('CREATE TABLE embedding_model (key TEXT, recipe TEXT)');
  db.prepare('INSERT INTO embedding_model VALUES (?, ?)').run('m', JSON.stringify({
    repo: 'org/model-ONNX', revision: 'c25a394dd583836952667c12f008335071b3f43d', files,
  }));
  db.close();
  return { dir, file };
}

test('the model is fetched from the pinned revision, and a file whose hash differs is never kept', async () => {
  const body = { 'onnx/model.onnx': 'graph bytes', 'tokenizer.json': '{"tok":1}' };
  const { dir, file } = terrainWith({ 'onnx/model.onnx': sha(body['onnx/model.onnx']), 'tokenizer.json': sha('something else') });
  const urls = [];
  const fetchImpl = async (url) => {
    urls.push(url);
    const rel = url.split('/resolve/c25a394dd583836952667c12f008335071b3f43d/')[1];
    return new Response(body[rel]);
  };
  const model = path.join(dir, 'model');
  await assert.rejects(fetchModel(file, model, { fetchImpl, log: () => {} }), /tokenizer.json: sha256 .* not kept/);
  assert.equal(urls[0], 'https://huggingface.co/org/model-ONNX/resolve/c25a394dd583836952667c12f008335071b3f43d/onnx/model.onnx');
  assert.equal(fs.readFileSync(path.join(model, 'onnx/model.onnx'), 'utf8'), 'graph bytes');
  assert.equal(fs.existsSync(path.join(model, 'tokenizer.json')), false);
  assert.equal(fs.existsSync(path.join(model, 'tokenizer.json.part')), false);

  // Run again once the recipe matches: the file already in place is not fetched again.
  const good = terrainWith({ 'onnx/model.onnx': sha(body['onnx/model.onnx']) });
  urls.length = 0;
  fs.mkdirSync(path.join(good.dir, 'model/onnx'), { recursive: true });
  fs.copyFileSync(path.join(model, 'onnx/model.onnx'), path.join(good.dir, 'model/onnx/model.onnx'));
  const r = await fetchModel(good.file, path.join(good.dir, 'model'), { fetchImpl, log: () => {} });
  assert.equal(r.fetched, 0);
  assert.equal(urls.length, 0);
});
