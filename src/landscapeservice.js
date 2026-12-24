// The landscape on the receiver (docs/proposals/LANDSCAPE-BUILD-BRIEF.md §4 and §6): its routes
// under /admin/landscape, the payloads it serves, and when its statistics are computed.
//
// - **Two workers, never the receiver's own thread.** A quick one for the payloads the page asks
//   for (a second or so), a heavy one for the statistics and the crowding lists (a minute or two on
//   the NAS). Apart, so a page never waits behind the statistics, and a push never waits at all.
// - **The statistics follow the data, not the visits** (David, 2026-09-29). After a push, once the
//   pushes have stopped for `quietMs` (a review session sends several within minutes); after a
//   WaniKani sync, at once. Before the statistics for new answers, `beforeNewAnswers` runs (the
//   receiver syncs with WaniKani there, David 2026-10-05: the phone has just submitted those reviews,
//   so the lifetime counts and stages have moved too), and one run takes in both. A check every `checkMs` catches anything else that moved Layer 1 or the
//   reference lists (an import from another process, a rebuild). The result is one file,
//   landscape/stats.json, stamped with its inputs; deleting it loses nothing. The day's last result
//   is kept, summarised, in landscape/history/, so the page can show when a level began or stopped
//   passing.
// - **Payloads** are cached in memory by what they were computed from, gzipped once, and served
//   with an ETag and `cache-control: private, no-cache`, so the browser keeps the atlas until the
//   terrain changes. The page itself is `no-store`.
//
// The session check is the admin page's (admin.js): nothing here is reached without one.

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import { gzipSync } from 'node:zlib';
import { hasAtlas, inputsOf, levelsGranted, stampOf } from './landscape.js';
import { localDay } from './rollups.js';

export const LANDSCAPE_CSP = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; " +
  "connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
const WEB = fileURLToPath(new URL('../web/landscape/', import.meta.url));
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };
const COMMON = { 'x-frame-options': 'DENY', 'referrer-policy': 'same-origin', 'x-content-type-options': 'nosniff' };

/** A small pool of one worker, answering one job at a time, started when first needed. */
function workerPool(workerData, log) {
  let worker = null;
  let seq = 0;
  let closed = false;
  const pending = new Map();
  const spawn = () => {
    worker = new Worker(new URL('./landscapeworker.js', import.meta.url), { workerData });
    worker.unref();
    worker.on('message', ({ id, ok, json, error }) => {
      const p = pending.get(id);
      pending.delete(id);
      if (!p) return;
      if (ok) p.resolve(json);
      else p.reject(new Error(error));
    });
    const fail = (err) => {
      for (const p of pending.values()) p.reject(err);
      pending.clear();
      worker = null;
    };
    worker.on('error', (err) => { log(`landscape worker failed: ${err.message}`); fail(err); });
    worker.on('exit', (code) => { if (code !== 0) fail(new Error(`landscape worker exited with ${code}`)); worker = null; });
  };
  return {
    call(job, args) {
      if (closed) return Promise.reject(new Error('the landscape is closed'));
      if (!worker) spawn();
      return new Promise((resolve, reject) => {
        const id = ++seq;
        pending.set(id, { resolve, reject });
        worker.postMessage({ id, job, args });
      });
    },
    async close() {
      closed = true;
      if (worker) await worker.terminate();
      worker = null;
    },
  };
}

// The ETag covers the payload itself, not only what it was computed from: a new release can change
// a payload from the same inputs (a new field), and a browser holding the old one must not be told
// it is current.
const entryOf = (json, tag) => ({ json, gz: gzipSync(json), etag: `"${createHash('sha256').update(tag).update('\0').update(json).digest('hex').slice(0, 24)}"` });

export function createLandscape({
  db, terrain, dbPath, terrainPath, dataDir, log = () => {},
  quietMs = 3 * 60_000, syncMs = 10_000, checkMs = 2 * 60_000, now = () => new Date(), testDelayMs = 0,
  beforeNewAnswers = null,
}) {
  const available = Boolean(terrain && hasAtlas(terrain));
  const dir = path.join(dataDir, 'landscape');
  const statsFile = path.join(dir, 'stats.json');
  const crowdFile = available ? path.join(dir, `crowd-${terrain.version}.json`) : null;
  const quick = workerPool({ dbPath, terrainPath }, log);
  const heavy = workerPool({ dbPath, terrainPath, testDelayMs }, log);
  const cache = { atlas: null, learner: null, stats: null, statsObj: null };
  const inflight = new Map();
  const status = { state: 'idle', reason: null, since: null, due: null, error: null };
  let timer = null;
  let running = false;
  let again = null;
  let checker = null;
  let closed = false;

  const current = () => inputsOf(db, terrain);
  const crowdReady = () => Boolean(crowdFile && fs.existsSync(crowdFile));

  /** One computation per key at a time: a second request waits for the first. */
  const once = (key, make) => {
    if (!inflight.has(key)) inflight.set(key, make().finally(() => inflight.delete(key)));
    return inflight.get(key);
  };

  async function atlas() {
    const key = `${terrain.version}|${levelsGranted(db, terrain)}`;
    if (cache.atlas?.key !== key) {
      const json = await once(`atlas|${key}`, () => quick.call('atlas'));
      cache.atlas = { key, ...entryOf(json, key) };
    }
    return cache.atlas;
  }

  async function learner() {
    const key = `${stampOf(current())}|${crowdReady() ? 'crowd' : ''}`;
    if (cache.learner?.key !== key) {
      const json = await once(`learner|${key}`, () => quick.call('learner', { crowd: crowdReady() ? crowdFile : null }));
      cache.learner = { key, ...entryOf(json, key) };
    }
    return cache.learner;
  }

  // ---- The statistics ------------------------------------------------------------------------

  function loadStats() {
    try {
      const json = fs.readFileSync(statsFile, 'utf8');
      const obj = JSON.parse(json);
      cache.stats = entryOf(json, `${obj.stamp}|${obj.computed}`);
      cache.statsObj = obj;
    } catch {
      cache.stats = null;
      cache.statsObj = null;
    }
  }

  function writeAtomically(file, text) {
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, text);
    fs.renameSync(tmp, file);
  }

  /** What a day keeps: enough to say when a level began or stopped passing, and which regions stood out. */
  function summary(s) {
    return {
      computed: s.computed, stamp: s.stamp, wrong: s.inputs.wrong, learnt: s.inputs.learnt,
      cases: s.confusions.cases.map((c) => ({
        prov: c.prov, axis: c.axis, dropTop: c.dropTop, related: [c.related.related, c.related.n, c.related.twinMean],
        levels: c.levels.map((r) => [r.map, r.level, r.same, r.n, r.twinMean, r.holmMap]),
      })),
      lifetime: Object.fromEntries(Object.entries(s.lifetime.axes).map(([axis, A]) => [axis, Object.fromEntries(Object.entries(A.maps)
        .map(([map, m]) => [map, { r: m.r, rAsHigh: m.rAsHigh, levels: m.levels.map((lv) => ({
          level: lv.level, lo: lv.lo, hi: lv.hi,
          hard: Object.entries(lv.regions).filter(([, v]) => v.beyond === 'hard').map(([r]) => Number(r)),
          easy: Object.entries(lv.regions).filter(([, v]) => v.beyond === 'easy').map(([r]) => Number(r)),
        })) }]))])),
    };
  }

  function schedule(reason, delay) {
    if (!available || closed) return;
    if (running) {
      again = reason;
      return;
    }
    clearTimeout(timer);
    status.state = 'waiting';
    status.reason = reason;
    status.due = new Date(now().getTime() + delay).toISOString();
    timer = setTimeout(run, delay);
    timer.unref?.();
  }

  async function run() {
    timer = null;
    running = true;
    Object.assign(status, { state: 'running', since: now().toISOString(), due: null, error: null });
    try {
      if (status.reason === 'new answers' && beforeNewAnswers) {
        try {
          await beforeNewAnswers();
        } catch (err) {
          log(`landscape: before the new answers' statistics: ${err.message.split('\n')[0]}`);
        }
      }
      const keep = cache.statsObj?.lifetime ?? null;
      const json = await heavy.call('stats', { crowd: crowdReady() ? crowdFile : null, keep });
      const s = JSON.parse(json);
      writeAtomically(statsFile, json);
      const day = localDay(s.computed, s.inputs.tz);
      writeAtomically(path.join(dir, 'history', `${day}.json`), JSON.stringify(summary(s)));
      cache.stats = entryOf(json, `${s.stamp}|${s.computed}`);
      cache.statsObj = s;
      Object.assign(status, { state: 'idle', reason: null, since: null });
      log(`landscape statistics: ${s.inputs.wrong} wrong answers, ${s.inputs.learnt} learnt items, in ${(s.took.total / 1000).toFixed(1)} s` +
        `${s.took.reusedLifetime ? ' (lifetime part reused)' : ''}`);
    } catch (err) {
      Object.assign(status, { state: 'failed', error: err.message.split('\n')[0], since: null });
      log(`landscape statistics failed: ${err.message.split('\n')[0]}`);
    } finally {
      running = false;
      if (again) {
        const reason = again;
        again = null;
        schedule(reason, quietMs);
      }
    }
  }

  /** Have the inputs moved since the statistics were computed? Then compute them again. */
  function check() {
    if (!available || running || timer) return;
    const inputs = current();
    const s = cache.statsObj;
    if (s?.stamp === stampOf(inputs)) return;
    const prev = s?.inputs;
    if (!prev) schedule('no statistics yet', syncMs);
    else if (prev.terrain !== inputs.terrain || prev.lastSync !== inputs.lastSync || prev.rollups !== inputs.rollups) schedule('new lifetime counts', syncMs);
    else schedule('new answers', quietMs);
  }

  async function ensureCrowd() {
    if (!available || crowdReady()) return;
    try {
      const json = await heavy.call('crowd');
      writeAtomically(crowdFile, json);
      cache.learner = null;
      log(`landscape crowding lists for terrain ${terrain.version} written`);
    } catch (err) {
      log(`landscape crowding lists failed: ${err.message.split('\n')[0]}`);
    }
  }

  // ---- Routes ----------------------------------------------------------------------------------

  const send = (res, code, body, headers) => {
    res.writeHead(code, { ...COMMON, ...headers });
    res.end(body);
  };
  const json = (req, res, entry, extra = {}) => {
    if (req.headers['if-none-match'] === entry.etag) return send(res, 304, undefined, { etag: entry.etag, 'cache-control': 'private, no-cache' });
    const gzip = /\bgzip\b/.test(req.headers['accept-encoding'] ?? '');
    return send(res, 200, gzip ? entry.gz : entry.json, {
      'content-type': 'application/json; charset=utf-8', 'cache-control': 'private, no-cache', etag: entry.etag,
      vary: 'accept-encoding', ...(gzip ? { 'content-encoding': 'gzip' } : {}), ...extra,
    });
  };
  const problem = (res, code, text) => send(res, code, JSON.stringify({ error: text }), { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });

  const files = new Map();
  function asset(req, res, rel) {
    const file = path.normalize(path.join(WEB, rel));
    if (!file.startsWith(WEB) || !TYPES[path.extname(file)]) return problem(res, 404, 'not found');
    let stat;
    try {
      stat = fs.statSync(file);
    } catch {
      return problem(res, 404, 'not found');
    }
    let f = files.get(file);
    if (!f || f.mtime !== stat.mtimeMs) {
      const body = fs.readFileSync(file);
      f = { mtime: stat.mtimeMs, body, etag: `"${createHash('sha256').update(body).digest('hex').slice(0, 24)}"` };
      files.set(file, f);
    }
    if (req.headers['if-none-match'] === f.etag) return send(res, 304, undefined, { etag: f.etag, 'cache-control': 'no-cache' });
    return send(res, 200, f.body, { 'content-type': TYPES[path.extname(file)], 'cache-control': 'no-cache', etag: f.etag });
  }

  function page(res) {
    const html = fs.readFileSync(path.join(WEB, 'index.html'));
    send(res, 200, html, { 'content-type': TYPES['.html'], 'cache-control': 'no-store', 'content-security-policy': LANDSCAPE_CSP });
  }

  function statusOf() {
    const inputs = available ? current() : null;
    return {
      available, terrain: terrain?.version ?? null, stamp: inputs ? stampOf(inputs) : null,
      stats: { ...status, stamp: cache.statsObj?.stamp ?? null, computed: cache.statsObj?.computed ?? null,
        current: Boolean(inputs && cache.statsObj?.stamp === stampOf(inputs)) },
      crowding: crowdReady(),
    };
  }

  /** Handles GET /admin/landscape and below, for a signed-in session. */
  async function handle(req, res, url, query) {
    if (url === '/admin/landscape') return page(res);
    if (url.startsWith('/admin/landscape/app/')) return asset(req, res, url.slice('/admin/landscape/app/'.length));
    if (!url.startsWith('/admin/landscape/data/')) return problem(res, 404, 'not found');
    const what = url.slice('/admin/landscape/data/'.length);
    if (what === 'status') {
      return send(res, 200, JSON.stringify(statusOf()), { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
    }
    if (!available) return problem(res, 503, terrain ? `terrain ${terrain.version} has no atlas` : 'no terrain file');
    try {
      if (what === 'atlas') return json(req, res, await atlas());
      if (what === 'learner') return json(req, res, await learner());
      if (what === 'stats') {
        // Not yet computed is a state, not an error: the page says so (status tells it when).
        if (!cache.stats) return send(res, 200, 'null', { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
        return json(req, res, cache.stats);
      }
      if (what === 'pair') {
        const a = Number(query.get('a'));
        const b = Number(query.get('b'));
        const levels = levelsGranted(db, terrain);
        const ok = (id) => Number.isInteger(id) && (terrain.db.prepare('SELECT level FROM subject WHERE id = ?').pluck().get(id) ?? Infinity) <= levels;
        if (!ok(a) || !ok(b)) return problem(res, 400, 'a and b must be subjects');
        const rows = terrain.db.prepare('SELECT type, direction, evidence FROM neighbour WHERE subject = ? AND other = ? ORDER BY type')
          .all(a, b).map((r) => ({ ...r, evidence: JSON.parse(r.evidence) }));
        return send(res, 200, JSON.stringify(rows), { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'private, no-cache' });
      }
    } catch (err) {
      log(`landscape ${what} failed: ${err.message.split('\n')[0]}`);
      return problem(res, 500, 'failed; the receiver log says why');
    }
    return problem(res, 404, 'not found');
  }

  return {
    available,
    handle,
    status: statusOf,
    /** The receiver's start: the statistics' file, the crowding lists, and the periodic check. */
    start() {
      if (!available) return;
      fs.mkdirSync(path.join(dir, 'history'), { recursive: true });
      loadStats();
      ensureCrowd();
      check();
      checker = setInterval(check, checkMs);
      checker.unref?.();
    },
    /** After a push that stored something: wait for the pushes to stop. */
    imported(counts) {
      if (counts?.inserted > 0) schedule('new answers', quietMs);
    },
    /** After a WaniKani sync: the lifetime counts and the learnt set may have moved. */
    synced() {
      check();
    },
    /** Ends the workers for good: a run waiting its turn, or cut short here, never starts another. */
    async close() {
      closed = true;
      clearTimeout(timer);
      clearInterval(checker);
      await Promise.all([quick.close(), heavy.close()]);
    },
  };
}
