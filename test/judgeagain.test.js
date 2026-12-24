// Judging kept writings again (src/judgeagain.js; japanese-apps docs/SUMI-JUDGE-ON-THE-SINK.md §2.1–2.2). The judge
// is Sumi's, pinned in vendor/sumi-judge: held here to Sumi's own file, and to the verdicts a writing logged.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import { openDatabase } from '../src/db.js';
import { importLines } from '../src/ingest.js';
import { benchFor, keepTuning, sumiWriting, tuningsIn, writingDetail, writingSummary } from '../src/writing.js';
import { createReceiver } from '../src/serve.js';
import { TokenStore } from '../src/tokens.js';
import { createWritingPage } from '../src/writingpage.js';
import { site } from './admin-site.js';
import { JUDGE_VERSION, judgeWritingAgain, referenceFor } from '../src/judgeagain.js';
import { traceStroke, contextStroke, recallWriting, tolerancesFor } from '../vendor/sumi-judge/assess.js';

const here = dirname(fileURLToPath(import.meta.url));
const pinned = join(here, '../vendor/sumi-judge/assess.js');
const source = JSON.parse(readFileSync(join(here, '../vendor/sumi-judge/SOURCE.json'), 'utf8'));
const SUMI = process.env.SUMI_REPO || join(here, '../../sumi-kanji');
const theirs = join(SUMI, 'public/js/assess.js');

test('the pinned judge is Sumi\'s, byte for byte, at the version it names', { skip: !existsSync(theirs) && `${theirs} not found (set SUMI_REPO)` }, () => {
  assert.equal(readFileSync(pinned, 'utf8'), readFileSync(theirs, 'utf8'), 'vendor/sumi-judge/assess.js differs from Sumi\'s: copy it across and update SOURCE.json');
});
const theirsForm = join(SUMI, 'public/js/form.js');
test('the pinned form module is Sumi\'s, byte for byte', { skip: !existsSync(theirsForm) && `${theirsForm} not found (set SUMI_REPO)` }, () => {
  assert.equal(readFileSync(join(here, '../vendor/sumi-judge/form.js'), 'utf8'), readFileSync(theirsForm, 'utf8'), 'vendor/sumi-judge/form.js differs from Sumi\'s: copy it across and update SOURCE.json');
});
const theirsAlike = join(SUMI, 'public/js/lookalike.js');
test('the pinned lookalike module is Sumi\'s, byte for byte', { skip: !existsSync(theirsAlike) && `${theirsAlike} not found (set SUMI_REPO)` }, () => {
  assert.equal(readFileSync(join(here, '../vendor/sumi-judge/lookalike.js'), 'utf8'), readFileSync(theirsAlike, 'utf8'), 'vendor/sumi-judge/lookalike.js differs from Sumi\'s: copy it across and update SOURCE.json');
});
const theirsTells = join(SUMI, 'public/js/tells.js');
test('the pinned look-alike module is Sumi\'s, byte for byte', { skip: !existsSync(theirsTells) && `${theirsTells} not found (set SUMI_REPO)` }, () => {
  assert.equal(readFileSync(join(here, '../vendor/sumi-judge/tells.js'), 'utf8'), readFileSync(theirsTells, 'utf8'), 'vendor/sumi-judge/tells.js differs from Sumi\'s: copy it across and update SOURCE.json');
});
const theirsTable = join(SUMI, 'public/data/tells.json');
test('the pinned look-alike table is Sumi\'s, byte for byte', { skip: !existsSync(theirsTable) && `${theirsTable} not found (set SUMI_REPO)` }, () => {
  assert.equal(readFileSync(join(here, '../vendor/sumi-judge/tells.json'), 'utf8'), readFileSync(theirsTable, 'utf8'), 'vendor/sumi-judge/tells.json differs from Sumi\'s: copy it across and update SOURCE.json');
});
test('SOURCE.json lists every pinned file, and each one\'s hash is the file\'s', () => {
  const pinnedFiles = readdirSync(join(here, '../vendor/sumi-judge')).filter((f) => f !== 'SOURCE.json' && f !== 'README.md').sort();
  assert.deepEqual(source.files.map((f) => basename(f)).sort(), pinnedFiles, 'a file pinned here that SOURCE.json does not name, or the other way round');
  assert.deepEqual(Object.keys(source.sha256).sort(), pinnedFiles);
  for (const f of pinnedFiles) {
    assert.equal(createHash('sha256').update(readFileSync(join(here, '../vendor/sumi-judge', f))).digest('hex'), source.sha256[f], `vendor/sumi-judge/${f} is not the file SOURCE.json hashed`);
  }
});
test('SOURCE.json names the judge version the pinned file is', () => {
  assert.equal(source.judgeVersion, JUDGE_VERSION);
});

// 十 in a terrain of its own: two strokes in KanjiVG's 109 box, as path data.
function terrain() {
  const db = new Database(':memory:');
  db.exec(`CREATE TABLE subject (id INTEGER PRIMARY KEY, type TEXT, characters TEXT);
    CREATE TABLE stroke (subject INTEGER, stroke INTEGER, type TEXT, path TEXT, points TEXT);
    INSERT INTO subject VALUES (1, 'kanji', '十');
    INSERT INTO stroke VALUES (1, 1, '㇐', 'M14,54 C40,53 70,53 95,54', '[[14,54],[95,54]]'), (1, 2, '㇑', 'M54,12 C54,40 54,70 54,98', '[[54,12],[54,98]]');`);
  return { db };
}

const trials = JSON.parse(readFileSync(join(here, 'fixtures', 'trial-events.json'), 'utf8'));
const clone = (o) => JSON.parse(JSON.stringify(o));
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const cells = (st) => st.map((p) => ({ x: p.x, y: p.y }));
const log = (st) => st.map((p) => [+p.x.toFixed(3), +p.y.toFixed(3)]);

/** A writing as Sumi logs it: each stroke judged as it lands, the verdicts and ink kept as log.js keeps them. */
function written(judge, strokes, { id, cellPx = 600, db: into = null }) {
  const T = terrain();
  const ref = referenceFor(T, '十');
  const tol = tolerancesFor(judge, {}, cellPx);
  const base = trials.events.find((e) => e.judge === (judge === 'recall' ? 'recall' : 'trace'));
  const ev = { ...clone(base), id, char: '十', subject_id: null, target: { subject_id: null, facet: base.target?.facet ?? null, char: '十' }, cue: null,
    judge, cell_px: cellPx, tuning: tol, judge_version: JUDGE_VERSION, complete: true, rewrite: false, form: null };
  if (judge === 'recall') {
    const r = recallWriting(strokes.map(cells), ref, tol);
    ev.strokes = r.strokes.map((s) => ({ i: s.ref, n: s.ref, user: s.user, status: s.status, score: s.score, reasons: s.reasons }));
    ev.ink = strokes.map(log); ev.miss_ink = null;
  } else {
    const facts = [], ink = [], miss = [], standing = [];
    strokes.forEach(({ i, pts }) => {
      const r = judge === 'trace' ? traceStroke(pts, ref, i, tol) : contextStroke(pts, standing, ref, i, tol);
      // the measures, as Sumi logs them with each attempt
      const m = Object.fromEntries(['offset', 'reach', 'shape', 'angle', 'place', 'len'].filter((k) => Number.isFinite(r[k])).map((k) => [k, +r[k].toFixed(4)]));
      facts.push({ i, n: facts.length, pass: r.pass, score: r.score, reasons: r.reasons, ...m });
      if (r.pass) { ink.push(log(pts)); standing.push(pts); } else miss.push({ i, ink: log(pts) });
    });
    ev.strokes = facts; ev.ink = ink; ev.miss_ink = miss.length ? miss : null;
  }
  const db = into ?? openDatabase(join(mkdtempSync(join(tmpdir(), 'sink-again-')), 'sink.sqlite'), { tz: 'Australia/Brisbane' });
  assert.equal(importLines(db, JSON.stringify(ev), { source: 'again', name: `again-${id}` }).inserted, 1);
  return writingDetail(db, id, T);
}
const line = (x0, y0, x1, y1, n = 12) => Array.from({ length: n }, (_, k) => ({ x: x0 + ((x1 - x0) * k) / (n - 1), y: y0 + ((y1 - y0) * k) / (n - 1) }));
// In the cell: KanjiVG's 109 box with a 12% margin, so 十's strokes run about 0.22–0.81 across and 0.18–0.88 down.
const across = line(0.22, 0.497, 0.78, 0.497), down = line(0.5, 0.2, 0.5, 0.86);
const crooked = line(0.22, 0.42, 0.78, 0.58);

for (const judge of ['trace', 'context']) {
  test(`a ${judge} writing judged again: every verdict it logged, rejected stroke and all`, () => {
    const d = written(judge, [{ i: 0, pts: crooked }, { i: 0, pts: across }, { i: 1, pts: down }], { id: uuid(judge === 'trace' ? 1 : 2) });
    assert.deepEqual(d.attempts.map((a) => a.ok), [false, true, true], 'the crooked stroke was rejected, then both passed');
    assert.ok(d.again, 'judged again');
    assert.equal(d.again.of, 3);
    assert.equal(d.again.agree, 3, JSON.stringify(d.again.attempts));
  });
}

test('a recall judged again: each reference stroke\'s verdict', () => {
  const d = written('recall', [across, line(0.5, 0.2, 0.62, 0.86)], { id: uuid(3) });
  assert.ok(d.again);
  assert.equal(d.again.agree, d.again.of);
  assert.equal(d.again.of, 2);
});

test('under other tolerances the verdicts that would move are told apart', () => {
  const d = written('trace', [{ i: 0, pts: across }, { i: 1, pts: line(0.515, 0.2, 0.515, 0.86) }], { id: uuid(4) });
  assert.equal(d.again.agree, 2);
  const strict = judgeWritingAgain(d, referenceFor(terrain(), '十'), { ...d.tuning, offset: 0.005 });
  assert.equal(strict.attempts[1].now.pass, false, 'a stroke 0.015 off the line fails at 0.005');
  assert.equal(strict.agree, 1);
});

test('a teaching after a miss: its ink is the kanji as it stands, and the strokes it judged are the last of it', () => {
  const T = terrain();
  const ref = referenceFor(T, '十');
  const tol = tolerancesFor('trace', {}, 600);
  const base = trials.events.find((e) => e.judge === 'trace');
  const r = traceStroke(down, ref, 1, tol);
  const ev = { ...clone(base), id: uuid(5), char: '十', subject_id: null, target: { subject_id: null, facet: base.target?.facet ?? null, char: '十' }, cue: null,
    judge: 'trace', rewrite: true, complete: true, cell_px: 600, tuning: tol, judge_version: JUDGE_VERSION, form: null, miss_ink: null,
    ink: [log(across), log(down)], strokes: [{ i: 1, n: 0, pass: r.pass, score: r.score, reasons: r.reasons }] };
  const db = openDatabase(join(mkdtempSync(join(tmpdir(), 'sink-again-')), 'sink.sqlite'), { tz: 'Australia/Brisbane' });
  importLines(db, JSON.stringify(ev), { source: 'again', name: 'again' });
  const d = writingDetail(db, uuid(5), T);
  assert.deepEqual(d.attempts[0].ink, log(down));
  assert.equal(d.again.agree, 1);
});

test('nothing to judge with: no terrain, or no ink', () => {
  const d = written('trace', [{ i: 0, pts: across }, { i: 1, pts: down }], { id: uuid(6) });
  assert.equal(judgeWritingAgain(d, null), null);
  assert.equal(judgeWritingAgain({ ...d, hasInk: false }, referenceFor(terrain(), '十')), null);
  assert.equal(referenceFor(null, '十'), null);
  assert.equal(referenceFor(terrain(), '木'), null);
});

test('the tuning view\'s bench: each writing with ink as it was judged, and the kanji\'s stroke paths', () => {
  const db = openDatabase(join(mkdtempSync(join(tmpdir(), 'sink-bench-')), 'sink.sqlite'), { tz: 'Australia/Brisbane' });
  written('trace', [{ i: 0, pts: crooked }, { i: 0, pts: across }, { i: 1, pts: down }], { id: uuid(10), db });
  written('recall', [across, down], { id: uuid(11), db });
  const b = benchFor(db, terrain(), '十');
  assert.equal(b.judgeVersion, JUDGE_VERSION);
  assert.deepEqual(Object.keys(b.refs), ['十']);
  assert.equal(b.refs['十'].length, 2);
  assert.deepEqual(b.writings.map((w) => [w.id, w.judge, w.attempts.length]).sort(), [[uuid(10), 'trace', 3], [uuid(11), 'recall', 2]]);
  const tr = b.writings.find((w) => w.judge === 'trace');
  assert.deepEqual(tr.attempts.map((a) => a.ok), [false, true, true]);
  assert.ok(tr.then.offset > 0, 'the tolerances it ran with');
  assert.equal(benchFor(db, null, '十').writings.length, 0, 'no terrain, nothing to lay the reference from');
  assert.ok(b.shipped.form && b.shipped.form.turn > 0, 'the form layer\'s limits as shipped');
  assert.deepEqual([b.shipped.form.turnDot, b.shipped.form.hookLong], [0, 0], 'D28: a dot\'s turn and a long hook are off as shipped');
  assert.deepEqual(Object.keys(b.models['十']).sort(), ['alignments', 'parts', 'types']);
  assert.deepEqual(b.models['十'].types, { 1: '㇐', 2: '㇑' });
  assert.ok(tr.tries.every((t) => t.m && Number.isFinite(t.m.offset)), 'the judge\'s measures, for the form layer');
  assert.equal(benchFor(db, terrain(), null).writings.length, 2, 'every kanji');
});

test('a tuning is kept: only the judge\'s own knobs, in range', () => {
  const db = openDatabase(join(mkdtempSync(join(tmpdir(), 'sink-tune-')), 'sink.sqlite'), { tz: 'Australia/Brisbane' });
  const t = keepTuning(db, { name: ' tighter place ', note: 'recall too loose', knobs: JSON.stringify({ recall: { place: 0.08 }, floor: 0.8 }), now: () => new Date('2026-10-19T10:00:00Z') });
  assert.equal(t.name, 'tighter place');
  assert.deepEqual(tuningsIn(db).map((x) => [x.name, x.knobs, x.judgeVersion]), [['tighter place', { recall: { place: 0.08 }, floor: 0.8 }, JUDGE_VERSION]]);
  assert.throws(() => keepTuning(db, { name: '', knobs: '{}' }), /name/);
  assert.throws(() => keepTuning(db, { name: 'x', knobs: '{"recall":{"nope":1}}' }), /no knob/);
  assert.throws(() => keepTuning(db, { name: 'x', knobs: '{"recall":{"place":-1}}' }), /range/);
  assert.throws(() => keepTuning(db, { name: 'x', knobs: '{"settleMs":"soon"}' }), /range/);
  assert.throws(() => keepTuning(db, { name: 'x', knobs: 'not json' }), /JSON/);
  const f = keepTuning(db, { name: 'form', knobs: JSON.stringify({ form: { turnDot: 25, wide: 0.25 } }) });
  assert.deepEqual(f.knobs, { form: { turnDot: 25, wide: 0.25 } });
  assert.throws(() => keepTuning(db, { name: 'x', knobs: '{"form":{"nope":1}}' }), /no knob form/);
});

test('the page serves the pinned judge, and keeps a tuning only from itself, signed in', async () => {
  const db = openDatabase(join(mkdtempSync(join(tmpdir(), 'sink-tune-')), 'sink.sqlite'), { tz: 'Australia/Brisbane' });
  const s = await site({ extra: { writing: createWritingPage({ db, terrain: terrain() }) } });
  try {
    const post = (opts) => s.request('POST', '/admin/writing/tuning', { name: 'a', knobs: '{"trace":{"offset":0.03}}' }, opts);
    assert.equal((await post()).status, 401, 'signed out');
    await s.request('POST', '/admin/setup', { password: 'correct horse battery', confirm: 'correct horse battery' });
    assert.equal((await post({ origin: 'http://evil.test' })).status, 403, 'from elsewhere');
    const ok = await post();
    assert.equal(ok.status, 200, ok.text);
    assert.equal(JSON.parse(ok.text).tuning.knobs.trace.offset, 0.03);
    const judge = await s.request('GET', '/admin/writing/app/judge.js');
    assert.equal(judge.status, 200);
    assert.equal(judge.text, readFileSync(pinned, 'utf8'));
    const bench = await s.request('GET', `/admin/writing/data/bench?char=${encodeURIComponent('十')}`);
    assert.equal(bench.status, 200);
    assert.equal(JSON.parse(bench.text).tunings.length, 1);
  } finally {
    await s.close();
  }
});

test('a kanji\'s writing for Sumi\'s library: its last batch to stack, how it went, and the reader\'s route', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sink-summary-'));
  const db = openDatabase(join(dir, 'sink.sqlite'), { tz: 'Australia/Brisbane' });
  written('trace', [{ i: 0, pts: across }, { i: 1, pts: down }], { id: uuid(20), db });
  written('recall', [across, down], { id: uuid(21), db });
  const s = writingSummary(db, terrain(), '十');
  assert.equal(s.api, 'sumi-writing');
  assert.ok(s.batch, 'a batch with ink');
  assert.ok(s.batch.writings.length >= 1 && s.batch.writings.every((w) => Array.isArray(w.ink)));
  assert.ok(['close', 'fair', 'loose', null].includes(s.batch.grade));
  assert.equal(s.strength.writings, 2);
  assert.deepEqual(s.work, [], 'two writings show no habit');
  assert.equal(writingSummary(db, terrain(), '木').batch, null);
  const tokens = new TokenStore(dir);
  const reader = tokens.create('Sumi', { scope: 'read' }).token;
  const server = createReceiver({ db, dataDir: dir, tokens, sumiWriting: (c) => sumiWriting(db, terrain(), c) });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const get = (q, headers = {}) => fetch(`${base}/v1/writing/sumi${q}`, { headers: { authorization: `Bearer ${reader}`, ...headers } });
  try {
    const r = await get(`?char=${encodeURIComponent('十')}`);
    assert.equal(r.status, 200);
    assert.equal((await r.json()).char, '十');
    assert.equal((await get(`?char=${encodeURIComponent('十')}`, { 'if-none-match': r.headers.get('etag') })).status, 304);
    assert.equal((await get('?char=')).status, 400);
    assert.equal((await fetch(`${base}/v1/writing/sumi?char=x`)).status, 401);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
