// The writing page (src/writing.js, src/writingpage.js; japanese-apps docs/SUMI-KANJI-LIFE.md). Built from Sumi's own
// trial and sheet fixtures, given ink, rejected strokes and form as Sumi writes them since sumi-kanji#62, so what the
// page reads is what Sumi sends. Every expectation is written by hand from the events made here.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { openDatabase } from '../src/db.js';
import { importLines } from '../src/ingest.js';
import { FORM_TUNING, labelsFor, setAside, setLabel, washedLessons, writingDetail, writingKanji, writingLife } from '../src/writing.js';
import { createWritingPage } from '../src/writingpage.js';
import { site } from './admin-site.js';

const here = dirname(fileURLToPath(import.meta.url));
const read = (name) => JSON.parse(readFileSync(join(here, 'fixtures', name), 'utf8'));
const trials = read('trial-events.json');
const sheets = read('sheet-events.json');
const clone = (o) => JSON.parse(JSON.stringify(o));
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const INK = [[[0.2, 0.4], [0.8, 0.4]], [[0.5, 0.15], [0.5, 0.85]]];
const FORM = (size) => ({ n: 2, fit: { ax: 1 / size, bx: 0, ay: 1 / size, by: 0 }, resid: 0.02 });

// 十's life: a lesson of three writings in session L (the last with a stroke rejected), the sheet that taught it, then
// two checks (one missed) and the teaching after the miss, and one writing from before ink was kept.
function events() {
  const trace = trials.events.find((e) => e.judge === 'trace' && e.char === '上');
  const check = trials.events.find((e) => e.function === 'check' && e.judge === 'recall');
  const at = (m) => `2026-10-19T0${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}:00.000Z`;
  const t = (n, base, over) => ({ ...clone(base), id: uuid(n), char: '十', subject_id: null, target: { subject_id: null, facet: base.target?.facet ?? null, char: '十' }, cue: null, ...over });
  const lesson = [0, 1, 2].map((k) => t(10 + k, trace, {
    ts: at(10 + k), session: 'L', function: 'introduce', judge: k ? 'context' : 'trace', repetition: k, rewrite: false, complete: true,
    ink: INK, form: FORM(1 - 0.05 * k), miss_ink: k === 2 ? [{ i: 1, ink: [[0.4, 0.1], [0.42, 0.6]] }] : null,
    strokes: k === 2 ? [{ i: 0, n: 0, pass: true }, { i: 1, n: 1, pass: false, reasons: ['too short'] }, { i: 1, n: 2, pass: true }] : [{ i: 0, n: 0, pass: true }, { i: 1, n: 1, pass: true }],
  }));
  const sheet = { ...clone(sheets.events.find((e) => e.taught === true)), id: uuid(20), ts: at(14), chars: ['十'], subject_ids: [null], session: 'L',
    started_at: at(9), ended_at: at(14), sheet_id: null };
  // the second check names its review sheet, as Sumi's trials do since 2026-10-19
  const review = { ...clone(sheets.events.find((e) => e.function === 'check')), id: uuid(21), ts: at(122), chars: ['十'], subject_ids: [null],
    session: 'D', started_at: at(119), ended_at: at(122), sheet_id: 'S-review', end: 'finished' };
  const checks = [
    t(30, check, { ts: at(60), session: 'C', function: 'check', rewrite: false, correct: true, complete: true, ink: INK, form: FORM(0.9), miss_ink: null,
      strokes: [{ i: 0, n: 0, status: 'ok' }, { i: 1, n: 1, status: 'ok' }] }),
    t(31, check, { ts: at(120), session: 'D', sheet_id: 'S-review', function: 'check', rewrite: false, correct: false, complete: true, ink: INK, form: FORM(0.85), miss_ink: null,
      strokes: [{ i: 0, n: 0, status: 'ok' }, { i: 1, n: 1, status: 'wrong', reasons: ['shape'] }] }),
    t(32, trace, { ts: at(121), session: 'D', function: 'check', judge: 'trace', rewrite: true, complete: true, ink: INK, form: FORM(1), miss_ink: null,
      strokes: [{ i: 0, n: 0, pass: true }, { i: 1, n: 1, pass: true }] }),
  ];
  const old = t(5, check, { ts: '2026-10-18T09:00:00.000Z', session: 'O', function: 'practise', complete: true,
    strokes: [{ i: 0, n: 0, status: 'ok' }, { i: 1, n: 1, status: 'ok' }] });
  for (const e of [...lesson, ...checks, old]) if (e.ink === undefined) { delete e.ink; delete e.form; delete e.miss_ink; }
  return [old, ...lesson, sheet, ...checks, review];
}

function freshDb() {
  const db = openDatabase(join(mkdtempSync(join(tmpdir(), 'sink-writing-')), 'sink.sqlite'), { tz: sheets.tz });
  const r = importLines(db, events().map((e) => JSON.stringify(e)).join('\n'), { source: 'writing', name: 'writing' });
  assert.equal(r.inserted, 9, JSON.stringify(r));
  return db;
}

test('the list: each kanji Sumi has written, how much, with ink, checks passed of taken, strokes rejected and at what rate', () => {
  const db = freshDb();
  const k = writingKanji(db).find((r) => r.char === '十');
  assert.deepEqual({ ...k, first: undefined, last: undefined },
    { char: '十', writings: 7, inked: 6, checks: 2, missed: 1, rejected: 2, judged: 15, warned: 0, practised: 0, first: undefined, last: undefined,
      // the only kanji written: its rate is every kanji's, so drawing it towards that changes nothing; no practice, no warn rate
      rejectRate: 2 / 15, warnRate: null });
  assert.equal(k.first, '2026-10-18T09:00:00.000Z');
  assert.equal(k.last, '2026-10-19T02:01:00.000Z');
});

test('one kanji\'s life: the milestones are the first writing, the lesson\'s last writing, and each check', () => {
  const L = writingLife(freshDb(), '十');
  assert.equal(L.writings.length, 7);
  const marked = L.writings.filter((w) => w.marks.length).map((w) => [w.id.slice(-2), w.marks.join('+')]);
  // the first writing (from before ink was kept), the lesson's third writing, the two checks; not the teaching
  assert.deepEqual(marked, [['05', 'first'], ['12', 'taught'], ['30', 'check'], ['31', 'check']]);
  const old = L.writings[0];
  assert.equal(old.ink, null);
  assert.equal(old.form, null);
  const taught = L.writings.find((w) => w.marks.includes('taught'));
  assert.deepEqual(taught.ink, INK);
  assert.deepEqual(taught.missInk, [{ i: 1, ink: [[0.4, 0.1], [0.42, 0.6]] }]);
  assert.equal(taught.rejected, 1);
  assert.equal(taught.form.fit.ax, 1 / 0.9);
});

test('batches: the lesson by its time, the review by the sheet it names, the rest by session; every writing in one', () => {
  const L = writingLife(freshDb(), '十');
  const of = (suffix) => L.writings.find((w) => w.id.endsWith(suffix)).batch;
  const lesson = L.batches.find((b) => b.function === 'introduce');
  assert.equal(lesson.writings, 3);
  assert.equal(lesson.taught, true);
  assert.deepEqual(['10', '11', '12'].map(of), [lesson.id, lesson.id, lesson.id]);
  assert.equal(of('31'), 'S-review');
  assert.equal(of('32'), 'session:D:', 'the teaching after the miss names no sheet here, so it is the session\'s');
  assert.equal(L.batches.find((b) => b.id === 'S-review').writings, 1);
  assert.ok(L.batches.find((b) => b.id === 'session:C:').sheetless);
  assert.equal(L.batches.reduce((a, b) => a + b.writings, 0), L.writings.length);
  // each writing's every judged stroke, for counting over any choice of writings
  assert.deepEqual(L.writings.find((w) => w.id.endsWith('12')).tries, [{ i: 0, ok: true }, { i: 1, ok: false, why: ['too short'] }, { i: 1, ok: true }]);
});

test('where the strokes were rejected: by reference stroke, how often and why', () => {
  const L = writingLife(freshDb(), '十');
  assert.deepEqual(L.strokes, [{ i: 1, rejected: 2, reasons: { 'too short': 1, shape: 1 } }]);
});

test('writings of the wrong kanji are set aside: shape far beyond the kanji\'s own, or more strokes than it has', () => {
  const db = freshDb();
  const base = events().find((e) => e.id === uuid(30));
  const at = (m) => `2026-10-19T05:${String(m).padStart(2, '0')}:00.000Z`;
  const extra = [
    // another kanji written in its cell: the shape left over ten times the kanji's (0.02)
    { ...clone(base), id: uuid(40), ts: at(1), session: 'P', function: 'practise', form: { ...FORM(1), resid: 0.2 } },
    // four strokes where 十 has two
    { ...clone(base), id: uuid(41), ts: at(2), session: 'P', function: 'practise', strokes_expected: 2, ink: [...INK, ...INK] },
    // a little looser than usual, and kept
    { ...clone(base), id: uuid(42), ts: at(3), session: 'P', function: 'practise', form: { ...FORM(1), resid: 0.05 } },
  ];
  assert.equal(importLines(db, extra.map((e) => JSON.stringify(e)).join('\n'), { source: 'x', name: 'x' }).inserted, 3);
  const L = writingLife(db, '十');
  const aside = Object.fromEntries(L.writings.map((w) => [w.id, w.setAside]));
  assert.equal(aside[uuid(40)], 'shape');
  assert.equal(aside[uuid(41)], 'strokes');
  assert.equal(aside[uuid(42)], null);
  assert.equal(aside[uuid(5)], null, 'a writing without ink is never set aside');
  assert.ok(L.writings.filter((w) => ![uuid(40), uuid(41)].includes(w.id)).every((w) => w.setAside === null));
});

test('a writing that was another kanji is set aside as that kanji; what you set aside or put back is saved and wins', () => {
  const db = freshDb();
  const base = events().find((e) => e.id === uuid(30));
  const at = (m) => `2026-10-19T06:${String(m).padStart(2, '0')}:00.000Z`;
  const extra = [
    // Sumi said what was written instead (log.js `wrote`)
    { ...clone(base), id: uuid(50), ts: at(1), session: 'Q', function: 'check', correct: false, pass: false, wrote: '三' },
    // the sink set it aside for its shape; put back here
    { ...clone(base), id: uuid(51), ts: at(2), session: 'Q', function: 'practise', form: { ...FORM(1), resid: 0.2 } },
    // nothing wrong the sink could see; set aside here
    { ...clone(base), id: uuid(52), ts: at(3), session: 'Q', function: 'practise' },
  ];
  assert.equal(importLines(db, extra.map((e) => JSON.stringify(e)).join('\n'), { source: 'x', name: 'x' }).inserted, 3);
  assert.deepEqual(setAside(db, { trial: uuid(51), aside: '0', now: () => new Date('2026-10-24T00:00:00Z') }), { aside: 0, at: '2026-10-24T00:00:00.000Z' });
  setAside(db, { trial: uuid(52), aside: '1' });
  const w = Object.fromEntries(writingLife(db, '十').writings.map((x) => [x.id, x]));
  assert.equal(w[uuid(50)].setAside, 'other');
  assert.equal(w[uuid(50)].wrote, '三');
  assert.equal(w[uuid(51)].setAside, null);
  assert.equal(w[uuid(51)].putBack, true);
  assert.equal(w[uuid(52)].setAside, 'marked');
  // back to the sink's own call
  assert.equal(setAside(db, { trial: uuid(51), aside: '' }), null);
  assert.equal(writingLife(db, '十').writings.find((x) => x.id === uuid(51)).setAside, 'shape');
  assert.throws(() => setAside(db, { trial: 'nope', aside: '1' }), /no such trial/);
  assert.throws(() => setAside(db, { trial: uuid(52), aside: 'yes' }), /aside must be/);
});

test('a kanji never written has an empty life, not an error', () => {
  assert.deepEqual(writingLife(freshDb(), '木'), { char: '木', writings: [], batches: [], strokes: [], formTuning: FORM_TUNING, model: null, types: {}, parts: [], related: {}, alignments: [] });
});

test('the page: its routes, and nothing else', async () => {
  const handle = createWritingPage({ db: freshDb() });
  const call = (url) => new Promise((resolve) => {
    const res = { code: 0, headers: {}, writeHead(c, h) { this.code = c; this.headers = h; }, end(b) { resolve({ code: this.code, headers: this.headers, body: b ? String(b) : '' }); } };
    const u = new URL(url, 'http://sink');
    handle({ headers: {} }, res, u.pathname, u.searchParams);
  });
  const page = await call('/admin/writing');
  assert.equal(page.code, 200);
  assert.match(page.headers['content-security-policy'], /script-src 'self'/);
  assert.equal((await call('/admin/writing/app/app.js')).code, 200);
  assert.equal((await call('/admin/writing/app/../../src/db.js')).code, 404);
  const list = await call('/admin/writing/data/kanji');
  assert.equal(JSON.parse(list.body)[0].char, '十');
  const life = await call(`/admin/writing/data/life?char=${encodeURIComponent('十')}`);
  assert.equal(JSON.parse(life.body).writings.length, 7);
  assert.equal((await call('/admin/writing/data/life?char=ab')).code, 400);
  assert.equal((await call('/admin/writing/data/nothing')).code, 404);
});

test('one writing up close: its attempts in the order the judge saw them, each with its own ink', () => {
  const db = freshDb();
  const id = (n) => uuid(n);
  // the lesson's third writing: stroke 1 accepted, stroke 2 rejected (too short), then stroke 2 accepted
  const d = writingDetail(db, id(12));
  assert.deepEqual(d.attempts.map((a) => [a.k, a.i, a.ok, a.reasons]), [[0, 0, true, []], [1, 1, false, ['too short']], [2, 1, true, []]]);
  assert.deepEqual(d.attempts.map((a) => a.ink), [INK[0], [[0.4, 0.1], [0.42, 0.6]], INK[1]]);
  assert.equal(d.judge, 'context');
  assert.deepEqual(d.extras, []);
  // a check from memory: one attempt per reference stroke, with the stroke of yours the judge matched to it
  const r = writingDetail(db, id(31));
  assert.deepEqual(r.attempts.map((a) => [a.i, a.ok, a.status]), [[0, true, 'ok'], [1, false, 'wrong']]);
  assert.equal(writingDetail(db, 'no-such-trial'), null);
});

test('verdicts on the judge: set, changed, cleared, and refused where they cannot be', () => {
  const db = freshDb();
  const at = () => new Date('2026-10-19T05:00:00Z');
  const t = uuid(12), check = uuid(31);
  assert.deepEqual(setLabel(db, { trial: t, attempt: 1, label: 'wrong', note: '  it was fine ', now: at }), { label: 'wrong', note: 'it was fine', at: '2026-10-19T05:00:00.000Z' });
  setLabel(db, { trial: t, attempt: 1, label: 'right', now: at });
  assert.deepEqual(labelsFor(db, [t])[t], { 1: { label: 'right', note: null, at: '2026-10-19T05:00:00.000Z' } });
  setLabel(db, { trial: check, attempt: -1, label: 'right', now: at });   // a writing from memory, as a whole
  assert.equal(writingLife(db, '十').writings.find((w) => w.id === t).labelled, 1);
  assert.equal(setLabel(db, { trial: t, attempt: 1, label: '' }), null);
  assert.deepEqual(labelsFor(db, [t]), {});
  for (const [args, why] of [[{ trial: t, attempt: 3, label: 'right' }, /no such attempt/], [{ trial: t, attempt: -1, label: 'right' }, /only a writing from memory/],
    [{ trial: 'nope', attempt: 0, label: 'right' }, /no such trial/], [{ trial: t, attempt: 0, label: 'maybe' }, /right or wrong/], [{ trial: t, attempt: 'x', label: 'right' }, /no such attempt/]]) {
    assert.throws(() => setLabel(db, args), why);
  }
});

test('a verdict is posted only from the page, signed in', async () => {
  const db = freshDb();
  const s = await site({ extra: { writing: createWritingPage({ db }) } });
  try {
    const post = (opts) => s.request('POST', '/admin/writing/label', { trial: uuid(12), attempt: '0', label: 'right' }, opts);
    assert.equal((await post()).status, 401, 'signed out');
    await s.request('POST', '/admin/setup', { password: 'correct horse battery', confirm: 'correct horse battery' });
    assert.equal((await post({ origin: 'http://evil.test' })).status, 403, 'from elsewhere');
    const ok = await post();
    assert.equal(ok.status, 200, ok.text);
    assert.equal(JSON.parse(ok.text).label.label, 'right');
    assert.equal(labelsFor(db, [uuid(12)])[uuid(12)][0].label, 'right');
    const bad = await s.request('POST', '/admin/writing/label', { trial: uuid(12), attempt: '9', label: 'right' });
    assert.equal(bad.status, 400);
    const aside = await s.request('POST', '/admin/writing/aside', { trial: uuid(12), aside: '1' });
    assert.equal(aside.status, 200, aside.text);
    assert.equal(writingLife(db, '十').writings.find((w) => w.id === uuid(12)).setAside, 'marked');
    assert.equal((await s.request('POST', '/admin/writing/aside', { trial: uuid(12), aside: '1' }, { origin: 'http://evil.test' })).status, 403, 'set aside from elsewhere');
    assert.equal((await s.request('POST', '/admin/writing/other', {})).status, 405, 'no other POST');
    assert.equal((await s.request('GET', `/admin/writing/data/writing?id=${uuid(12)}`)).status, 200);
  } finally {
    await s.close();
  }
});

test('D30: the washed lesson strokes, for labelling: lesson traces only, washed on a tolerance with ink, in a pinned order', () => {
  const db = freshDb();
  const trace = trials.events.find((e) => e.judge === 'trace' && e.char === '上');
  const at = (m) => `2026-10-20T0${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}:00.000Z`;
  const t = (n, over) => ({ ...clone(trace), id: uuid(n), char: '十', subject_id: null, target: { subject_id: null, facet: trace.target?.facet ?? null, char: '十' },
    cue: null, session: 'W', function: 'introduce', judge: 'trace', rewrite: false, complete: true, ink: INK, form: FORM(1), ...over });
  const miss = [{ i: 1, ink: [[0.4, 0.1], [0.42, 0.6]] }];
  const more = [
    // washed off the line, with its ink: in the queue
    t(40, { ts: at(1), miss_ink: miss, strokes: [{ i: 0, n: 0, pass: true }, { i: 1, n: 1, pass: false, reasons: ['off the line'] }, { i: 1, n: 2, pass: true }] }),
    // another stroke written: structural, not a tolerance
    t(41, { ts: at(2), miss_ink: miss, strokes: [{ i: 0, n: 0, pass: true }, { i: 1, n: 1, pass: false, reasons: ['another stroke'] }, { i: 1, n: 2, pass: true }] }),
    // washed, but from before ink was kept
    t(42, { ts: at(3), miss_ink: null, strokes: [{ i: 0, n: 0, pass: true }, { i: 1, n: 1, pass: false, reasons: ['angle'] }, { i: 1, n: 2, pass: true }] }),
    // a rewrite after a miss, and a practice trace: neither is a lesson's own writing
    t(43, { ts: at(4), rewrite: true, miss_ink: miss, strokes: [{ i: 0, n: 0, pass: true }, { i: 1, n: 1, pass: false, reasons: ['off the line'] }, { i: 1, n: 2, pass: true }] }),
    t(44, { ts: at(5), function: 'practise', miss_ink: miss, strokes: [{ i: 0, n: 0, pass: true }, { i: 1, n: 1, pass: false, reasons: ['off the line'] }, { i: 1, n: 2, pass: true }] }),
  ];
  for (const e of more) if (e.miss_ink === null) delete e.miss_ink;
  importLines(db, more.map((e) => JSON.stringify(e)).join('\n'), { source: 'washed', name: 'washed' });
  const q = washedLessons(db);
  // the fixture's own lesson: its trace writing passed every stroke; the context writings are not traces
  assert.deepEqual(q.items.map((x) => [x.trial.slice(-2), x.attempt, x.stroke, x.reasons.join()]), [['40', 1, 2, 'off the line']]);
  assert.equal(q.washed, 3, 'three lesson trace strokes were washed, whatever the reason');
  assert.equal(q.items[0].label, null);
  setLabel(db, { trial: uuid(40), attempt: 1, label: 'wrong' });
  assert.equal(washedLessons(db).items[0].label, 'wrong');
  assert.equal(q.seed, 'd30-lesson-trace-2026-11-16');
});
