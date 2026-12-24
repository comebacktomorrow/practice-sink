// The receiver: stage 7 push (the fork's PLAN.md, stage 7). A device posts the same JSON lines its
// export file holds, and they go through exactly the import a file does, so the two paths cannot
// drift apart. File import stays the durable path; this is a convenience on top (BRIEF.md §5).
//
//   GET  /v1/ping     the token is right, and what the sink holds
//   POST /v1/events   a body of JSON lines, archived under exports/ and imported
//   GET  /v1/events?after=  the phone's history back, a page at a time (history.js; READ-API.md): a push token
//                     the token page has allowed to restore
//   POST /v1/labels   labels for the phone's summary: reading items answered here, from the terrain
//                     (readingsplit.js); meaning items forwarded to the labels service (embedder/)
//   GET  /v1/feed/sumi  the read API's Sumi feed (readapi.js; docs/proposals/SUMI-FEED.md)
//   GET  /v1/tuning/sumi  the judge's tuning made current on the writing page (writing.js; READ-API.md)
//   GET  /v1/writing/sumi?char=  one kanji's writing for Sumi's library (writing.js `writingSummary`; READ-API.md)
//   GET  /v1/meaning-bundle  the terrain data the phone's own meaning labels read (meaningbundle.js), push token
//   GET  /v1/meaning-models[/<name>/<file>]  on-device meaning models for offline labels (meaningmodels.js), push token
//   GET  /v1/plan     the open custody plans for the phone (custody.js `custodyPlans`; D61), push token
//   /admin            the token page (admin.js)
//
// Every /v1 request needs `Authorization: Bearer <token>`: one of the sink's own tokens (tokens.js),
// never WaniKani's. Pushing and labels take a push token; the feed takes a read token; ping takes
// either. Anything else is 404.

import { createHash, X509Certificate } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { SCHEMA_VERSION } from './db.js';
import { historyPage, parseCursor } from './history.js';
import { importLines } from './ingest.js';
import { rangeOf, serveMeaningModels } from './meaningmodels.js';

export const MAX_BODY_BYTES = 8 * 1024 * 1024;
const MAX_LABELS_BYTES = 256 * 1024;
// As the labels service does: at most this many items are answered from one request.
const MAX_LABEL_ITEMS = 50;

// The same test the import applies to every line (ingest.js).
const CREDENTIAL_TEXT = /token\s+token=|authorization\s*:/i;

/**
 * Forwards a labels request to the labels service, which only the receiver can reach. Nothing
 * in it is stored: the typed answers in it arrive in the events anyway.
 */
function forwardLabels(labelsUrl, body) {
  return new Promise((resolve, reject) => {
    const req = http.request(`${labelsUrl}/labels`, {
      method: 'POST', timeout: 20_000,
      headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) },
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, text: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('timeout', () => req.destroy(new Error('timed out')));
    req.on('error', reject);
    req.end(body);
  });
}

/**
 * Answers one labels request: reading items with `readingLabels` (items -> {id: label or null}),
 * meaning items (an item with no `axis` is one, as older phones send them) from the labels
 * service. Returns {status, body}. A service that cannot answer fails the request only when there
 * is nothing else to give. Otherwise its items are left out of `labels` and listed by id in
 * `unavailable` (2026-11-30), as are reading items when there is no terrain: the phone marks those
 * cards `label_unavailable` rather than reading the gap as "nothing to say". A null label is
 * still "asked, and nothing to say". `unavailable` is absent when every item was answered.
 */
async function answerLabels({ text, labelsUrl, readingLabels, log }) {
  let request;
  try {
    request = JSON.parse(text);
  } catch {
    return { status: 400, body: { error: 'bad request' } };
  }
  if (!request || !Array.isArray(request.items)) return { status: 400, body: { error: 'bad request' } };
  const items = request.items.slice(0, MAX_LABEL_ITEMS);
  const reading = items.filter((i) => i && i.axis === 'reading');
  const meaning = items.filter((i) => i && i.axis !== 'reading');
  const learnt = Array.isArray(request.learnt) ? request.learnt : null;

  const labels = {};
  const unavailable = [];
  if (reading.length > 0) {
    if (readingLabels) {
      Object.assign(labels, readingLabels(reading, learnt));
    } else {
      for (const i of reading) {
        labels[String(i.id)] = null;
        unavailable.push(String(i.id));
      }
    }
  }
  if (meaning.length > 0 || reading.length === 0) {
    let failure = null;
    if (!labelsUrl) {
      failure = { status: 503, body: { error: 'no labels service' } };
    } else {
      try {
        const answer = await forwardLabels(labelsUrl, JSON.stringify({ learnt, items: meaning }));
        if (answer.status === 200) Object.assign(labels, JSON.parse(answer.text).labels ?? {});
        else failure = { status: answer.status, body: JSON.parse(answer.text) };
      } catch (err) {
        log(`labels service: ${err.message}`);
        failure = { status: 503, body: { error: 'labels service unavailable' } };
      }
    }
    if (failure && reading.length === 0) return failure;
    if (failure) for (const i of meaning) unavailable.push(String(i.id));
  }
  const body = unavailable.length > 0 ? { labels, unavailable } : { labels };
  return {
    status: 200, body,
    counts: { meaning: meaning.length, reading: reading.length, unavailable: unavailable.length },
  };
}

/**
 * The TLS certificate and key, from `tls/cert.pem` and `tls/key.pem` under the data directory, or
 * null when there are none. Made on the server, where the key stays (README.md, "Push").
 */
export function readTls(dataDir) {
  try {
    const cert = fs.readFileSync(path.join(dataDir, 'tls', 'cert.pem'));
    const key = fs.readFileSync(path.join(dataDir, 'tls', 'key.pem'));
    return { cert, key };
  } catch {
    return null;
  }
}

/**
 * The certificate's SHA-256 fingerprint, as the phone shows it when asked to accept it:
 * upper-case hex pairs joined by colons.
 */
export function fingerprint(certPem) {
  return new X509Certificate(certPem).fingerprint256;
}


function reply(res, status, body) {
  const text = JSON.stringify(body);
  res.writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(text) });
  res.end(text);
}

/** Keeps a pushed body exactly as it arrived, like an imported file. Returns its hash. */
function archive(dataDir, bytes, now) {
  const sha = createHash('sha256').update(bytes).digest('hex');
  const dir = path.join(dataDir, 'exports');
  fs.mkdirSync(dir, { recursive: true });
  const stamp = now.toISOString().replace(/[:.]/g, '-');
  const target = path.join(dir, `${sha.slice(0, 16)}-push-${stamp}.jsonl`);
  if (!fs.existsSync(target)) fs.writeFileSync(target, bytes, { flag: 'wx' });
  return sha;
}

/**
 * The receiver, not yet listening. `db` stays open for its lifetime; SQLite's busy timeout lets
 * the one-off `sink` commands share the file with it.
 */
export function createReceiver({ db, dataDir, tokens, admin, tls, labelsUrl = null, readingLabels = null,
  sumiFeed = null, sumiTuning = null, sumiWriting = null, meaningBundle = null, kanjiSwaps = null, pacing = null, plans = null, meaningModelsDir = null, maxBytes = MAX_BODY_BYTES, onImport = () => {}, log = () => {} }) {
  if (!tokens) throw new Error('no token store');
  const handler = async (req, res) => {
    if (admin && (await admin(req, res))) return;
    const auth = req.headers.authorization ?? '';
    const sent = auth.startsWith('Bearer ') ? auth.slice(7) : '';
    const url = req.url.split('?')[0];
    const known = (req.method === 'GET' && (url === '/v1/ping' || url === '/v1/feed/sumi' || url === '/v1/tuning/sumi' || url === '/v1/writing/sumi' || url === '/v1/meaning-bundle'
      || url === '/v1/events' || url === '/v1/kanji-swaps' || url === '/v1/pacing' || url === '/v1/plan'
      || url === '/v1/meaning-models' || url.startsWith('/v1/meaning-models/')))
      || (req.method === 'POST' && (url === '/v1/events' || url === '/v1/labels'));
    if (!known) {
      req.resume();
      return reply(res, 404, { error: 'not found' });
    }
    const scopes = url === '/v1/ping' ? ['push', 'read'] : url === '/v1/feed/sumi' || url === '/v1/tuning/sumi' || url === '/v1/writing/sumi' ? ['read'] : ['push'];
    if (!tokens.check(sent, scopes)) {
      req.resume();
      log(`401 ${req.method} ${url} from ${req.socket.remoteAddress}`);
      return reply(res, 401, { error: 'unauthorised' });
    }
    // The phone's own history back (history.js), for a new phone. A push token alone is not enough:
    // the token page must have allowed this phone to restore: Allow restore, for a day, or Import history,
    // for one download within an hour of its first ping.
    if (req.method === 'GET' && url === '/v1/events') {
      if (!tokens.mayRestore(sent)) {
        log('403 GET /v1/events: restore not allowed on the token page');
        return reply(res, 403, { error: 'restore not allowed' });
      }
      const asked = new URL(req.url, 'http://sink').searchParams.get('after');
      const after = asked === null ? null : parseCursor(asked);
      if (asked !== null && !after) return reply(res, 400, { error: 'after is not a cursor' });
      try {
        const page = historyPage(db, after);
        const text = JSON.stringify(page);
        const gzip = /\bgzip\b/.test(req.headers['accept-encoding'] ?? '');
        const body = gzip ? gzipSync(text) : Buffer.from(text);
        // Once it has gone out, not before: a dropped download can start again.
        if (page.next === null) res.on('finish', () => tokens.finishImport(sent));
        res.writeHead(200, { 'content-type': 'application/json', 'content-length': body.length,
          vary: 'accept-encoding', 'cache-control': 'no-store', ...(gzip ? { 'content-encoding': 'gzip' } : {}) });
        log(`200 GET /v1/events: ${page.lines.length} of ${page.total} lines${page.next ? '' : ', the last'}`);
        return res.end(body);
      } catch (err) {
        log(`500 GET /v1/events: ${err.message.split('\n')[0]}`);
        return reply(res, 500, { error: 'history failed' });
      }
    }
    if (url === '/v1/meaning-models' || url.startsWith('/v1/meaning-models/')) {
      if (!meaningModelsDir) return reply(res, 503, { error: 'no meaning models' });
      try {
        if (serveMeaningModels({ dir: meaningModelsDir, url, req, res, reply: (st, body) => reply(res, st, body), log })) return;
      } catch (err) {
        log(`500 GET ${url}: ${err.message.split('\n')[0]}`);
        return reply(res, 500, { error: 'meaning models failed' });
      }
      return reply(res, 404, { error: 'not found' });
    }
    if (url === '/v1/meaning-bundle') {
      if (!meaningBundle) return reply(res, 503, { error: 'no meaning bundle' });
      try {
        const { etag, path: file } = meaningBundle();
        if (req.headers['if-none-match'] === etag) { res.writeHead(304, { etag, 'cache-control': 'no-cache' }); return res.end(); }
        const size = fs.statSync(file).size;
        // Resumable, as the model files are (meaningmodels.js `rangeOf`): the rest of a cut-off
        // download, while the bundle is still the one it started on (If-Range).
        const range = rangeOf(req.headers.range, size);
        const ifRange = req.headers['if-range'];
        if (range && (!ifRange || ifRange === etag)) {
          if (range === 'unsatisfiable') {
            res.writeHead(416, { 'content-range': `bytes */${size}`, 'accept-ranges': 'bytes', etag });
            return res.end();
          }
          const [start, end] = range;
          res.writeHead(206, { 'content-type': 'application/vnd.sqlite3', 'content-length': end - start + 1,
            'content-range': `bytes ${start}-${end}/${size}`, 'accept-ranges': 'bytes', etag, 'cache-control': 'no-cache' });
          log(`206 GET /v1/meaning-bundle: bytes ${start}-${end} of ${size}`);
          return fs.createReadStream(file, { start, end }).pipe(res);
        }
        res.writeHead(200, { 'content-type': 'application/vnd.sqlite3', 'content-length': size, etag, 'accept-ranges': 'bytes', 'cache-control': 'no-cache' });
        log(`200 GET /v1/meaning-bundle: ${size} bytes`);
        return fs.createReadStream(file).pipe(res);
      } catch (err) {
        log(`500 GET /v1/meaning-bundle: ${err.message.split('\n')[0]}`);
        return reply(res, 500, { error: 'meaning bundle failed' });
      }
    }
    if (url === '/v1/writing/sumi') {
      const char = new URL(req.url, 'http://sink').searchParams.get('char') ?? '';
      if (!char || [...char].length !== 1) return reply(res, 400, { error: 'char must be one character' });
      if (!sumiWriting) return reply(res, 503, { error: 'no writing' });
      try {
        const { etag, text } = sumiWriting(char);
        if (req.headers['if-none-match'] === etag) { res.writeHead(304, { etag, 'cache-control': 'no-cache' }); return res.end(); }
        res.writeHead(200, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(text), etag, 'cache-control': 'no-cache' });
        return res.end(text);
      } catch (err) {
        log(`500 GET /v1/writing/sumi: ${err.message.split('\n')[0]}`);
        return reply(res, 500, { error: 'writing failed' });
      }
    }
    // The open custody plans (custody.js): what the phone holds and when its sessions are due. Push
    // tokens (D61). Control items are never in it (D35 A8).
    if (url === '/v1/plan') {
      if (!plans) return reply(res, 503, { error: 'no plans' });
      try {
        return reply(res, 200, plans());
      } catch (err) {
        log(`500 GET /v1/plan: ${err.message.split('\n')[0]}`);
        return reply(res, 500, { error: 'plans failed' });
      }
    }
    // The learner's kanji swaps (swaps.js), the phone's "swapped before" tile source: push tokens.
    if (url === '/v1/kanji-swaps') {
      if (!kanjiSwaps) return reply(res, 503, { error: 'no swaps' });
      try {
        const { etag, text } = kanjiSwaps();
        if (req.headers['if-none-match'] === etag) {
          res.writeHead(304, { etag, 'cache-control': 'no-cache' });
          return res.end();
        }
        res.writeHead(200, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(text),
          etag, 'cache-control': 'no-cache' });
        return res.end(text);
      } catch (err) {
        log(`500 GET /v1/kanji-swaps: ${err.message.split('\n')[0]}`);
        return reply(res, 500, { error: 'swaps failed' });
      }
    }
    // The phone's fallback pacing rates (pacing.js), for a capture log too thin to trust: push tokens.
    if (url === '/v1/pacing') {
      if (!pacing) return reply(res, 503, { error: 'no pacing' });
      try {
        const { etag, text } = pacing();
        if (req.headers['if-none-match'] === etag) {
          res.writeHead(304, { etag, 'cache-control': 'no-cache' });
          return res.end();
        }
        res.writeHead(200, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(text),
          etag, 'cache-control': 'no-cache' });
        return res.end(text);
      } catch (err) {
        log(`500 GET /v1/pacing: ${err.message.split('\n')[0]}`);
        return reply(res, 500, { error: 'pacing failed' });
      }
    }
    if (url === '/v1/feed/sumi' || url === '/v1/tuning/sumi') {
      const make = url === '/v1/feed/sumi' ? sumiFeed : sumiTuning;
      if (!make) return reply(res, 503, { error: url === '/v1/feed/sumi' ? 'no feed' : 'no tuning' });
      try {
        const { etag, text } = make();
        if (req.headers['if-none-match'] === etag) {
          res.writeHead(304, { etag, 'cache-control': 'no-cache' });
          return res.end();
        }
        res.writeHead(200, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(text),
          etag, 'cache-control': 'no-cache' });
        return res.end(text);
      } catch (err) {
        log(`500 GET ${url}: ${err.message.split('\n')[0]}`);
        return reply(res, 500, { error: url === '/v1/feed/sumi' ? 'feed failed' : 'tuning failed' });
      }
    }
    if (req.method === 'GET') {
      const events = db.prepare('SELECT COUNT(*) AS n FROM events').get().n;
      tokens.startImport(sent);
      // Whether this phone may download its history now (`capture-history`).
      return reply(res, 200, { ok: true, schema: SCHEMA_VERSION, events, restore: tokens.mayRestore(sent) });
    }

    const limit = url === '/v1/labels' ? MAX_LABELS_BYTES : maxBytes;
    const chunks = [];
    let size = 0;
    let refused = false;
    req.on('data', (chunk) => {
      if (refused) return;
      size += chunk.length;
      if (size > limit) {
        refused = true;
        reply(res, 413, { error: `larger than ${limit} bytes; send smaller batches` });
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', async () => {
      if (refused) return;
      const bytes = Buffer.concat(chunks);
      if (url === '/v1/labels') {
        const text = bytes.toString('utf8');
        if (CREDENTIAL_TEXT.test(text)) return reply(res, 400, { error: 'refused' });
        const answer = await answerLabels({ text, labelsUrl, readingLabels, log });
        // Counts only: nothing typed is ever logged.
        const asked = answer.counts
          ? `: ${answer.counts.meaning} meaning, ${answer.counts.reading} reading`
            + (answer.counts.unavailable ? `, ${answer.counts.unavailable} unavailable` : '')
          : '';
        log(`${answer.status} POST /v1/labels${asked}`);
        return reply(res, answer.status, answer.body);
      }
      const now = new Date();
      try {
        const sha = archive(dataDir, bytes, now);
        const counts = importLines(db, bytes.toString('utf8'), { source: sha, name: `push ${now.toISOString()}`, now });
        log(`200 POST /v1/events: ${counts.lines} lines, ${counts.inserted} new, ${counts.duplicates} held`);
        reply(res, 200, counts);
        // After the reply: whatever follows an import (the landscape's statistics) never delays it,
        // and cannot turn a stored push into an error.
        try {
          onImport(counts);
        } catch (err) {
          log(`after the import: ${err.message}`);
        }
      } catch (err) {
        log(`500 POST /v1/events: ${err.message}`);
        reply(res, 500, { error: 'import failed' });
      }
    });
  };
  // HTTPS unless the caller passes no certificate, which only local tests do.
  return tls ? https.createServer({ ...tls, minVersion: 'TLSv1.2' }, handler) : http.createServer(handler);
}
