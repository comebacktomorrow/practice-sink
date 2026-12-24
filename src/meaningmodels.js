// On-device meaning models for paired phones (Japanese Apps "Meaning labels on the phone: snap
// first (plan)"): the language model a phone may run, when the sink can't be reached, for the few
// wrong meanings that need one. Each model is a directory under $SINK_DATA/models/<name>/ with a
// manifest.json listing its files (path, size, sha256) and a self-test, written on the Mac by
// kanji-terrain's neural/distil/package_model.py and sent here with bin/send-model.
//
//   GET /v1/meaning-models                    {models: [{name, kind, bytes, etag, ...}]}
//   GET /v1/meaning-models/<name>/manifest.json
//   GET /v1/meaning-models/<name>/<path>      one file the manifest lists, and nothing else
//
// The distilled student was trained on WaniKani-derived strings: like the meaning bundle, it goes
// only to the learner's own paired phones (kanji-terrain issue #1). Push token only.

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const NAME = /^[a-z0-9][a-z0-9._-]{0,63}$/;

function readManifest(dir, name) {
  if (!NAME.test(name)) return null;
  try {
    const text = fs.readFileSync(path.join(dir, name, 'manifest.json'), 'utf8');
    const manifest = JSON.parse(text);
    if (!Array.isArray(manifest.files)) return null;
    const etag = `"${createHash('sha256').update(text).digest('hex').slice(0, 32)}"`;
    return { manifest, text, etag };
  } catch {
    return null;
  }
}

/** The models under `dir`, as the phone's list shows them. */
export function listModels(dir) {
  let names = [];
  try {
    names = fs.readdirSync(dir).filter((n) => NAME.test(n)).sort();
  } catch {
    return [];
  }
  const out = [];
  for (const name of names) {
    const m = readManifest(dir, name);
    if (!m) continue;
    const { kind, format, label_version: labelVersion, space, bytes } = m.manifest;
    out.push({ name, kind, format, label_version: labelVersion, space, bytes, etag: m.etag });
  }
  return out;
}

/**
 * Answers GET /v1/meaning-models[/...] from `dir`. Returns false when the URL is not one of these,
 * so the caller can 404. `reply(status, body)` sends JSON.
 */
export function serveMeaningModels({ dir, url, req, res, reply, log = () => {} }) {
  if (url === '/v1/meaning-models') {
    reply(200, { models: listModels(dir) });
    return true;
  }
  const m = url.match(/^\/v1\/meaning-models\/([^/]+)\/(.+)$/);
  if (!m) return false;
  const [, name, rel] = m.map((x) => decodeURIComponent(x));
  const found = readManifest(dir, name);
  if (!found) {
    reply(404, { error: 'no such model' });
    return true;
  }
  if (rel === 'manifest.json') {
    if (req.headers['if-none-match'] === found.etag) {
      res.writeHead(304, { etag: found.etag, 'cache-control': 'no-cache' });
      res.end();
      return true;
    }
    res.writeHead(200, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(found.text),
      etag: found.etag, 'cache-control': 'no-cache' });
    res.end(found.text);
    return true;
  }
  // Only a file the manifest lists: nothing else under the directory, and never outside it.
  const entry = found.manifest.files.find((f) => f.path === rel);
  if (!entry) {
    reply(404, { error: 'no such file' });
    return true;
  }
  const file = path.join(dir, name, entry.path);
  let size;
  try {
    size = fs.statSync(file).size;
  } catch {
    reply(404, { error: 'file missing on the sink' });
    return true;
  }
  // Resumable (2026-11-29): a phone that lost a download part-way asks for the rest with
  // `Range: bytes=N-`, guarded by `If-Range` with this file's ETag (from its manifest sha256).
  const etag = `"${String(entry.sha256).slice(0, 32)}"`;
  const headers = { 'content-type': 'application/octet-stream', 'cache-control': 'no-cache',
    'accept-ranges': 'bytes', etag };
  const range = rangeOf(req.headers.range, size);
  const ifRange = req.headers['if-range'];
  if (range && (!ifRange || ifRange === etag)) {
    if (range === 'unsatisfiable') {
      res.writeHead(416, { ...headers, 'content-range': `bytes */${size}` });
      res.end();
      return true;
    }
    const [start, end] = range;
    res.writeHead(206, { ...headers, 'content-length': end - start + 1,
      'content-range': `bytes ${start}-${end}/${size}` });
    log(`206 GET /v1/meaning-models/${name}/${entry.path}: bytes ${start}-${end} of ${size}`);
    fs.createReadStream(file, { start, end }).pipe(res);
    return true;
  }
  res.writeHead(200, { ...headers, 'content-length': size });
  log(`200 GET /v1/meaning-models/${name}/${entry.path}: ${size} bytes`);
  fs.createReadStream(file).pipe(res);
  return true;
}

/** One `bytes=` range of a file of `size` bytes: [start, end] inclusive, 'unsatisfiable', or
 * null to send the whole file (no header, or one this does not serve, such as several ranges). */
export function rangeOf(header, size) {
  const m = /^bytes=(\d*)-(\d*)$/.exec(String(header ?? '').trim());
  if (!m || (m[1] === '' && m[2] === '')) return null;
  let start;
  let end;
  if (m[1] === '') {
    start = Math.max(0, size - Number(m[2]));
    end = size - 1;
  } else {
    start = Number(m[1]);
    end = m[2] === '' ? size - 1 : Math.min(Number(m[2]), size - 1);
  }
  if (start >= size || start > end) return 'unsatisfiable';
  return [start, end];
}
