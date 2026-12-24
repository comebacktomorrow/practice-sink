// Telling look-alikes apart on the sink (src/tells.js; japanese-apps docs/SUMI-TELLING-LOOK-ALIKES.md, stage 1, and its
// handover's §5): a kept recall read against its look-alikes with the pinned module and table, the writing page's
// payloads, and David's labels. 午 and 牛 in a terrain of their own, with KanjiVG's paths, as the terrain carries them.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import { openDatabase } from '../src/db.js';
import { importLines } from '../src/ingest.js';
import { referenceFor } from '../src/judgeagain.js';
import { readKept, setTellLabel, tellLabelsFor, TELLS_TABLE, tellsFor, worstOf } from '../src/tells.js';
import { tellsSummary, writingDetail, writingLife } from '../src/writing.js';
import { createWritingPage } from '../src/writingpage.js';
import { flattenPath, recallVerdicts, recallWriting, tolerancesFor, JUDGE_VERSION } from '../vendor/sumi-judge/assess.js';
import { tellsOf } from '../vendor/sumi-judge/tells.js';
import { site } from './admin-site.js';

const here = dirname(fileURLToPath(import.meta.url));
const trials = JSON.parse(readFileSync(join(here, 'fixtures', 'trial-events.json'), 'utf8'));
const clone = (o) => JSON.parse(JSON.stringify(o));
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

// KanjiVG r20250816's strokes of 午 and 牛 (copyright © 2009–2013 Ulrich Apel, CC BY-SA 3.0), as the terrain's `stroke.path`.
const PATHS = {
  午: ['M37.5,9.14c0.06,0.7,0.22,1.85-0.11,2.83C35.25,18.25,27,29.62,17.5,39', 'M32.13,27.28c2.75,0.09,4.3-0.07,5.82-0.21c12.92-1.2,20.78-2.82,33.1-4.68c2.49-0.38,4.69-0.24,5.95,0.03',
    'M13.88,54.53c3,0.72,7.23,0.71,9.74,0.46c19.64-1.99,42.64-4.99,63-6.16c4.22-0.24,6.77,0.22,8.89,0.45', 'M53.06,28.13c1.03,1.03,1.79,2.37,1.79,4.33c0,0.88-0.02,44.17-0.13,61.04c-0.02,2.88-0.03,4.96-0.05,5.88'],
  牛: ['M35.12,21.88c0.09,1.35-0.18,2.63-0.72,3.89c-2.43,5.73-7.64,15.99-14.16,21.99', 'M31.13,38.67c2.08,0.21,3.96,0.02,5.35-0.12c12.02-1.17,27.02-3.67,38.51-5.88c2.27-0.44,4.72-0.57,5.88-0.38',
    'M13.63,63.23c2.39,0.54,5.96,0.92,9.18,0.54c21.66-2.52,36.43-5.39,62.93-6.73c3.98-0.2,6.39,0.01,8.38,0.28', 'M53.31,11.88c1.19,1.12,2.01,2.87,2.01,4.75c0,0.78-0.07,56.95-0.19,76.12c-0.02,3.09-0.04,5.22-0.06,6'],
};
function terrain() {
  const db = new Database(':memory:');
  db.exec('CREATE TABLE subject (id INTEGER PRIMARY KEY, type TEXT, characters TEXT); CREATE TABLE stroke (subject INTEGER, stroke INTEGER, type TEXT, path TEXT, points TEXT);');
  Object.entries(PATHS).forEach(([c, ps], k) => {
    db.prepare("INSERT INTO subject VALUES (?, 'kanji', ?)").run(k + 1, c);
    ps.forEach((d, n) => db.prepare('INSERT INTO stroke VALUES (?, ?, NULL, ?, ?)').run(k + 1, n + 1, d, JSON.stringify(flattenPath(d).map((p) => [p.x, p.y]))));
  });
  return { db };
}
const T = terrain();
const tol = tolerancesFor('recall', {}, 624);
// a hand: a little smaller, off to the right, each stroke wobbled; then rounded as Sumi logs ink
const hand = (ref) => ref.map((st, i) => st.map((p, j) => [+(0.04 + p.x * 0.9 + 0.004 * Math.sin(i + j)).toFixed(3), +(0.02 + p.y * 0.92 + 0.004 * Math.cos(i * 2 + j)).toFixed(3)]));
const pts = (ink) => ink.map((st) => st.map(([x, y]) => ({ x, y })));

/** A writing from memory of `char` as Sumi logs it, its ink `ink`, judged with the pinned judge. */
function recallOf(n, char, ink, over = {}) {
  const base = trials.events.find((e) => e.judge === 'recall');
  const r = recallWriting(pts(ink), referenceFor(T, char), tol);
  const shape = recallVerdicts(r).shape;
  return { ...clone(base), id: uuid(n), ts: `2026-11-16T0${Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')}:00.000Z`, char, subject_id: null,
    target: { subject_id: null, facet: 'form', char }, cue: null, judge: 'recall', tuning: tol, judge_version: JUDGE_VERSION, cell_px: 624, cell_mm: 97.5,
    complete: true, rewrite: false, correct: shape, pass: shape, function: 'practise', form: null, form_notes: null, form_limits: null, miss_ink: null, wrote: null, tells: null,
    strokes: r.strokes.map((s) => ({ i: s.ref, n: s.ref, user: s.user, status: s.status, score: s.score, reasons: s.reasons })), ink, ...over };
}
function storeWith(events) {
  const db = openDatabase(join(mkdtempSync(join(tmpdir(), 'sink-tells-')), 'sink.sqlite'), { tz: 'Australia/Brisbane' });
  const r = importLines(db, events.map((e) => JSON.stringify(e)).join('\n'), { source: 'tells', name: 'tells' });
  assert.equal(r.inserted, events.length, JSON.stringify(r));
  return db;
}
const GO = referenceFor(T, '午'), USHI = referenceFor(T, '牛');
const goInk = hand(GO), ushiInk = hand(USHI);
// 午 right; 牛 written for 午 (the judge passes it: the hole); a 午 wrong in shape (its upright missing); a 牛 asked for
const LOGGED = { v: 1, limits: { stop: 0.25, poke: 0.5, even: 1.1, longer: 1.15, mm: 1.5 }, against: [{ c: '牛', verdict: 'own', by: [] }] };
const EVENTS = () => [recallOf(1, '午', goInk, { tells: LOGGED }), recallOf(2, '午', ushiInk), recallOf(3, '午', goInk.slice(0, 3)), recallOf(4, '牛', ushiInk)];

test('the table\'s stroke numbers are the terrain\'s: tellsOf on the terrain\'s models gives the table\'s tells', () => {
  for (const [a, b] of [['午', '牛'], ['牛', '午']]) {
    const now = tellsOf(referenceFor(T, a), referenceFor(T, b));
    const kept = tellsFor(a).find((o) => o.c === b).tells;
    assert.equal(now.length, kept.length, `${a} from ${b}`);
    now.forEach((t, k) => {
      const want = kept[k];
      assert.deepEqual([t.kind, t.i, t.j, !!t.atStart], [want.kind, want.i, want.j, !!want.atStart], `${a} from ${b}, tell ${k + 1}`);
      assert.ok(Math.abs(t.a - want.a) < 0.01 && Math.abs(t.b - want.b) < 0.01, `${a} from ${b}, tell ${k + 1}: ${t.a}, ${t.b} against ${want.a}, ${want.b}`);
    });
  }
});

test('a kept recall read against each look-alike the table holds: this kanji, and the look-alike that the judge passes', () => {
  const [right, alike, wrong] = EVENTS();
  assert.equal(alike.correct, true, 'the hole: 牛 written for 午 passes the recall judge');
  const w = (e) => ({ judge: e.judge, complete: e.complete, correct: e.correct, ink: e.ink, tuning: e.tuning, cellMm: e.cell_mm, cellPx: e.cell_px });
  const a = readKept(w(right), GO, '午');
  assert.deepEqual(a.map((x) => x.c), tellsFor('午').map((o) => o.c), 'one reading per look-alike in the table, in its order');
  assert.equal(a.find((x) => x.c === '牛').verdict, 'own');
  const ushi = readKept(w(alike), GO, '午').find((x) => x.c === '牛');
  assert.equal(ushi.verdict, 'other');
  assert.ok(ushi.by.length && ushi.by.every((b) => b.kind === 'poke'), 'only the surest kind votes');
  assert.deepEqual(Object.keys(ushi.by[0]).sort(), ['a', 'b', 'i', 'j', 'kind', 'side', 'start', 'v']);
  assert.equal(ushi.by[0].v, +ushi.by[0].v.toFixed(3), 'to three places');
  assert.equal(readKept(w(wrong), GO, '午'), null, 'wrong in shape: not read');
  assert.equal(readKept({ ...w(right), correct: false }, GO, '午'), null, 'Sumi did not judge it right: not read');
  assert.equal(readKept({ ...w(right), tuning: { ...tol, shape: 0.0001, place: 0.0001 } }, GO, '午'), null, 'judged again it is not right in shape: not read');
  assert.equal(readKept({ ...w(right), cellMm: null }, GO, '午').length, 2, 'the cell from its pixels');
  assert.equal(readKept({ ...w(right), cellMm: null, cellPx: null }, GO, '午'), null, 'no size, nothing to read in');
  assert.equal(readKept(w(right), GO, '木'), null, 'no look-alike in the table');
  assert.equal(readKept(w(right), null, '午'), null, 'no reference');
  assert.deepEqual(worstOf([{ c: 'x', verdict: 'own' }, { c: 'y', verdict: 'unclear' }, { c: 'z', verdict: 'none' }]), { c: 'y', verdict: 'unclear' });
  assert.equal(worstOf(null), null);
});

test('one writing up close: what Sumi logged and what the sink reads now; the worst reading on each drawing', () => {
  const db = storeWith(EVENTS());
  const d1 = writingDetail(db, uuid(1), T), d2 = writingDetail(db, uuid(2), T), d3 = writingDetail(db, uuid(3), T);
  assert.deepEqual(d1.tells.logged, LOGGED);
  assert.equal(d1.tells.now.find((x) => x.c === '牛').verdict, 'own');
  assert.deepEqual(d1.tells.labels, {});
  assert.equal(d2.tells.logged, null);
  assert.equal(d2.tells.now.find((x) => x.c === '牛').verdict, 'other');
  assert.equal(d3.tells, null, 'wrong in shape and nothing logged');
  assert.equal(writingDetail(db, uuid(1), null).tells.now, null, 'no terrain: logged only');
  const life = writingLife(db, '午', T);
  const by = Object.fromEntries(life.writings.map((w) => [w.id, w.tells]));
  assert.equal(by[uuid(2)].verdict, 'other', 'the worst: it reads as a look-alike (牛, and 手 too, at a grid\'s size)');
  assert.notEqual(by[uuid(1)]?.verdict, 'other');
  assert.equal(by[uuid(3)], null);
  // a reading moves nothing: the writing is not set aside, and names no other kanji
  const w2 = life.writings.find((w) => w.id === uuid(2));
  assert.equal(w2.setAside, null);
  assert.equal(w2.wrote, null);
});

test('every kept recall in one place: per kanji and look-alike, the look-alike readings first, with their ids', () => {
  const db = storeWith(EVENTS());
  const s = tellsSummary(db, T);
  assert.equal(s.kept, 3, 'three kept recalls right in shape');
  assert.equal(s.withAlike, 3);
  assert.equal(s.read, 3);
  assert.equal(s.notReproduced, 0);
  assert.equal(s.table.kanji, Object.keys(TELLS_TABLE.pairs).length);
  assert.ok(s.rows[0].other > 0, 'a look-alike reading leads');
  const ushi = s.rows.find((r) => r.char === '午' && r.alike === '牛');
  assert.deepEqual([ushi.read, ushi.own, ushi.other], [2, 1, 1]);
  assert.deepEqual(ushi.notOwn.map((x) => [x.id, x.verdict]), [[uuid(2), 'other']]);
  assert.ok(s.rows.indexOf(ushi) < s.rows.findIndex((r) => !r.other && !r.unclear), 'before every row read as this kanji throughout');
  assert.ok(s.rows.some((r) => r.char === '牛' && r.alike === '午' && r.own === 1));
  assert.deepEqual([s.logged.compared, s.logged.agree], [1, 1], 'what Sumi logged agrees with the sink');
  assert.equal(tellsSummary(db, null).noReference, 3, 'no terrain: nothing read');
});

test('a label on a reading: one a writing and look-alike, refused where there is nothing to label', () => {
  const db = storeWith(EVENTS());
  const at = () => new Date('2026-11-16T10:00:00Z');
  assert.deepEqual(setTellLabel(db, { trial: uuid(2), other: '牛', label: 'right', note: ' that is 牛 ', now: at }), { label: 'right', note: 'that is 牛', at: '2026-11-16T10:00:00.000Z' });
  assert.equal(setTellLabel(db, { trial: uuid(2), other: '牛', label: 'wrong', now: at }).label, 'wrong', 'changed, not added');
  assert.deepEqual(Object.keys(tellLabelsFor(db, [uuid(2)])[uuid(2)]), ['牛']);
  assert.equal(writingDetail(db, uuid(2), T).tells.labels['牛'].label, 'wrong');
  assert.equal(tellsSummary(db, T).rows.find((r) => r.alike === '牛' && r.char === '午').notOwn[0].label.label, 'wrong');
  assert.equal(setTellLabel(db, { trial: uuid(2), other: '牛', label: '' }), null);
  assert.deepEqual(tellLabelsFor(db, [uuid(2)]), {});
  assert.throws(() => setTellLabel(db, { trial: uuid(99), other: '牛', label: 'right' }), /no such trial/);
  assert.throws(() => setTellLabel(db, { trial: uuid(2), other: '木', label: 'right' }), /no such look-alike/);
  assert.throws(() => setTellLabel(db, { trial: uuid(2), other: '牛', label: 'maybe' }), /right or wrong/);
});

test('the page: the readings\' table and a label, signed in and from itself only', async () => {
  const db = storeWith(EVENTS());
  const s = await site({ extra: { writing: createWritingPage({ db, terrain: T }) } });
  try {
    const post = (opts) => s.request('POST', '/admin/writing/tell-label', { trial: uuid(2), other: '牛', label: 'right' }, opts);
    assert.equal((await post()).status, 401, 'signed out');
    assert.equal((await s.request('GET', '/admin/writing/data/tells')).status, 401, 'signed out');
    await s.request('POST', '/admin/setup', { password: 'correct horse battery', confirm: 'correct horse battery' });
    assert.equal((await post({ origin: 'http://evil.test' })).status, 403, 'from elsewhere');
    const ok = await post();
    assert.equal(ok.status, 200, ok.text);
    assert.equal(JSON.parse(ok.text).label.label, 'right');
    const bad = await s.request('POST', '/admin/writing/tell-label', { trial: uuid(2), other: '木', label: 'right' });
    assert.equal(bad.status, 400);
    const t = await s.request('GET', '/admin/writing/data/tells');
    assert.equal(t.status, 200);
    assert.equal(JSON.parse(t.text).rows.find((r) => r.alike === '牛' && r.char === '午').notOwn[0].label.label, 'right');
    const d = await s.request('GET', `/admin/writing/data/writing?id=${uuid(2)}`);
    assert.equal(JSON.parse(d.text).tells.now.find((x) => x.c === '牛').verdict, 'other');
  } finally {
    await s.close();
  }
});
