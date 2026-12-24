// The writing page on the receiver (japanese-apps docs/SUMI-KANJI-LIFE.md): /admin/writing, its files and its two
// payloads. Signed in only, as the landscape is (admin.js); GET only. The payloads are small reads of Layer 0
// (writing.js), so unlike the landscape they need no worker.
//
//   /admin/writing                 the page
//   /admin/writing/app/<file>      its script and style
//   /admin/writing/data/kanji      every kanji Sumi has written, most recent first
//   /admin/writing/data/life?char= one kanji's writings, with their ink, milestones and rejections
//   /admin/writing/data/writing?id= one writing up close: its attempts in order, measures, tolerances, labels
//   /admin/writing/data/bench?char=  the writings with ink as the tuning view re-judges them (no char: every kanji)
//   /admin/writing/app/judge.js    Sumi's judge, pinned (vendor/sumi-judge), for the tuning view to run
//   /admin/writing/app/form.js     Sumi's form module, pinned, for the page to read form notes under the limits
//   POST /admin/writing/label     a verdict on the judge (trial, attempt, label, note), from this page only
//   POST /admin/writing/tuning    a tuning kept (name, note, knobs as JSON), from this page only
//   POST /admin/writing/tuning/current  a kept tuning made current for Sumi (id; empty: the shipped one)
//   POST /admin/writing/tuning/checks   a kept tuning applied to Sumi's checks (id; empty: the shipped one), D29
//   POST /admin/writing/aside     a writing set aside or put back (trial, aside 1 or 0; empty: the sink's call again)
//   /admin/writing/data/tells     every kept recall read against its look-alikes (tells.js): per kanji and look-alike
//   /admin/writing/data/washed    the lesson strokes the trace judge washed, in a pinned random order, for labelling (D30)
//   POST /admin/writing/tell-label  a label on how a writing read against one look-alike (trial, other, label, note)

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { LANDSCAPE_CSP } from './landscapeservice.js';
import { benchFor, keepTuning, setAside, setChecksTuning, setCurrentTuning, setLabel, tellsSummary, washedLessons, writingDetail, writingKanji, writingLife } from './writing.js';
import { setTellLabel } from './tells.js';

const WEB = fileURLToPath(new URL('../web/writing/', import.meta.url));
const JUDGE = fileURLToPath(new URL('../vendor/sumi-judge/assess.js', import.meta.url));
const FORM = fileURLToPath(new URL('../vendor/sumi-judge/form.js', import.meta.url));
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };
const COMMON = { 'x-frame-options': 'DENY', 'referrer-policy': 'same-origin', 'x-content-type-options': 'nosniff' };

export function createWritingPage({ db, terrain = null, log = () => {} }) {
  const send = (res, code, body, headers) => {
    res.writeHead(code, { ...COMMON, ...headers });
    res.end(body);
  };
  const problem = (res, code, text) => send(res, code, JSON.stringify({ error: text }), { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  const json = (req, res, value) => {
    const text = JSON.stringify(value);
    const etag = `"${createHash('sha256').update(text).digest('hex').slice(0, 24)}"`;
    if (req.headers['if-none-match'] === etag) return send(res, 304, undefined, { etag, 'cache-control': 'private, no-cache' });
    const gzip = /\bgzip\b/.test(req.headers['accept-encoding'] ?? '');
    return send(res, 200, gzip ? gzipSync(text) : text, {
      'content-type': 'application/json; charset=utf-8', 'cache-control': 'private, no-cache', etag,
      vary: 'accept-encoding', ...(gzip ? { 'content-encoding': 'gzip' } : {}),
    });
  };
  function asset(res, rel) {
    const file = path.normalize(path.join(WEB, rel));
    if (!file.startsWith(WEB) || !TYPES[path.extname(file)] || !fs.existsSync(file)) return problem(res, 404, 'not found');
    return send(res, 200, fs.readFileSync(file), { 'content-type': TYPES[path.extname(file)], 'cache-control': 'no-cache' });
  }

  /** Handles /admin/writing and below, for a signed-in session: GET, and the label POST (`form` its body, read and
   *  checked as same-origin by admin.js). */
  return function handle(req, res, url, query, form = null) {
    if (req.method === 'POST') {
      if (url === '/admin/writing/tuning/current' && form) {
        try {
          const out = setCurrentTuning(db, { id: form.get('id') ?? '' });
          log(`writing page: the current tuning is now ${out ? `${out.id} (${out.name})` : 'the shipped one'}`);
          return send(res, 200, JSON.stringify({ ok: true, current: out }), { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
        } catch (err) {
          return problem(res, 400, err.message);
        }
      }
      if (url === '/admin/writing/tuning/checks' && form) {
        try {
          const out = setChecksTuning(db, { id: form.get('id') ?? '' });
          log(`writing page: checks are now judged under ${out ? `${out.id} (${out.name})` : 'the shipped tuning'}`);
          return send(res, 200, JSON.stringify({ ok: true, checks: out }), { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
        } catch (err) {
          return problem(res, 400, err.message);
        }
      }
      if (url === '/admin/writing/tuning' && form) {
        try {
          const out = keepTuning(db, { name: form.get('name') ?? '', note: form.get('note'), knobs: form.get('knobs') ?? '' });
          return send(res, 200, JSON.stringify({ ok: true, tuning: out }), { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
        } catch (err) {
          return problem(res, 400, err.message);
        }
      }
      if (url === '/admin/writing/aside' && form) {
        try {
          const out = setAside(db, { trial: form.get('trial') ?? '', aside: form.get('aside') ?? '' });
          return send(res, 200, JSON.stringify({ ok: true, aside: out }), { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
        } catch (err) {
          return problem(res, 400, err.message);
        }
      }
      if (url === '/admin/writing/tell-label' && form) {
        try {
          const out = setTellLabel(db, { trial: form.get('trial') ?? '', other: form.get('other') ?? '', label: form.get('label') ?? '', note: form.get('note') });
          return send(res, 200, JSON.stringify({ ok: true, label: out }), { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
        } catch (err) {
          return problem(res, 400, err.message);
        }
      }
      if (url !== '/admin/writing/label' || !form) return problem(res, 404, 'not found');
      try {
        const out = setLabel(db, { trial: form.get('trial') ?? '', attempt: form.get('attempt'), label: form.get('label') ?? '', note: form.get('note') });
        return send(res, 200, JSON.stringify({ ok: true, label: out }), { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      } catch (err) {
        return problem(res, 400, err.message);
      }
    }
    if (url === '/admin/writing') {
      return send(res, 200, fs.readFileSync(path.join(WEB, 'index.html')),
        { 'content-type': TYPES['.html'], 'cache-control': 'no-store', 'content-security-policy': LANDSCAPE_CSP });
    }
    if (url === '/admin/writing/app/judge.js') return send(res, 200, fs.readFileSync(JUDGE), { 'content-type': TYPES['.js'], 'cache-control': 'no-cache' });
    if (url === '/admin/writing/app/form.js') return send(res, 200, fs.readFileSync(FORM), { 'content-type': TYPES['.js'], 'cache-control': 'no-cache' });
    if (url.startsWith('/admin/writing/app/')) return asset(res, url.slice('/admin/writing/app/'.length));
    try {
      if (url === '/admin/writing/data/kanji') return json(req, res, writingKanji(db));
      if (url === '/admin/writing/data/tells') return json(req, res, tellsSummary(db, terrain));
      if (url === '/admin/writing/data/washed') return json(req, res, washedLessons(db));
      if (url === '/admin/writing/data/writing') {
        const d = writingDetail(db, query.get('id') ?? '', terrain);
        return d ? json(req, res, d) : problem(res, 404, 'no such writing');
      }
      if (url === '/admin/writing/data/bench') {
        const char = query.get('char') ?? '';
        if (char && [...char].length !== 1) return problem(res, 400, 'char must be one character');
        return json(req, res, benchFor(db, terrain, char || null));
      }
      if (url === '/admin/writing/data/life') {
        const char = query.get('char') ?? '';
        if (!char || [...char].length !== 1) return problem(res, 400, 'char must be one character');
        return json(req, res, writingLife(db, char, terrain));
      }
    } catch (err) {
      log(`writing page ${url} failed: ${err.message.split('\n')[0]}`);
      return problem(res, 500, 'failed; the receiver log says why');
    }
    return problem(res, 404, 'not found');
  };
}
