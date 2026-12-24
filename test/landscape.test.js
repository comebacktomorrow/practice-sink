// The landscape (docs/proposals/LANDSCAPE-BUILD-BRIEF.md): its payloads, its statistics, and its
// routes on the receiver. The terrain is kanji-terrain's format fixture (fixtures/
// terrain-format-fixture.sql, copied from kanji-terrain b2610e5, terrain v1-26dcad04ba1a): 114
// hand-built subjects and a stand-in atlas in the real one's shape (three maps, `shape` without a
// broad level, two placed subjects). It holds no WaniKani prose.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import { openDatabase } from '../src/db.js';
import { importLines } from '../src/ingest.js';
import { openTerrain } from '../src/readingsplit.js';
import {
  atlasPayload, beliefStatistics, confusionStatistics, hasAtlas, learnerPayload, levelsGranted, lifetimeStatistics,
} from '../src/landscape.js';
import { createLandscape, LANDSCAPE_CSP } from '../src/landscapeservice.js';
import { createAdmin } from '../src/admin.js';
import { createReceiver } from '../src/serve.js';
import { AdminPassword, TokenStore } from '../src/tokens.js';
import { holm, prepare, resolve, twin } from '../web/landscape/lib/model.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const TERRAIN_SQL = fs.readFileSync(path.join(here, 'fixtures', 'terrain-format-fixture.sql'), 'utf8');
const PASSWORD = 'correct horse battery';

function terrainFile(dir) {
  const file = path.join(dir, 'terrain.sqlite');
  const t = new Database(file);
  t.exec(TERRAIN_SQL);
  t.close();
  return file;
}

let n = 0;
const uuid = () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
const ev = (kind, ts, body) => ({ id: uuid(), v: 1, ts, device: 'd', producer: 'tsurukame', kind, ...body });

/**
 * A sink holding a few days of answers over the fixture's subjects:
 * - 未 "end" (meaning): exactly 末's English, and David's account names 末 from the tiles;
 * - 上 "below" (meaning): 下 the kanji and 下 the word both answer it, so only the account decides;
 * - 出る だす (reading): exactly 出す's reading, but forgiven (marked correct), so no confusion;
 * - right answers, and lifetime counts, for everything learnt.
 */
function sink(dir) {
  const db = openDatabase(path.join(dir, 'sink.sqlite'), { tz: 'Australia/Brisbane' });
  const learnt = [20410, 20420, 20430, 20440, 20450, 20460, 20500, 20560, 20570, 20580, 20600, 20620, 20650, 20760, 20770, 20780, 20800,
    21730, 21740, 21750, 21780, 21800, 21820, 21830, 21850, 21900, 22050, 22060];
  const ins = db.prepare('INSERT INTO learnt_ref (subject_id, started_at, srs_stage) VALUES (?, ?, ?)');
  const life = db.prepare(`INSERT INTO lifetime_ref (subject_id, meaning_correct, meaning_incorrect, meaning_current_streak,
    meaning_max_streak, reading_correct, reading_incorrect, reading_current_streak, reading_max_streak, percentage_correct, hidden)
    VALUES (?, ?, ?, 0, 0, ?, ?, 0, 0, NULL, 0)`);
  learnt.forEach((id, i) => {
    ins.run(id, `2026-0${1 + (i % 8)}-10T00:00:00.000Z`, 1 + (i % 9));
    life.run(id, 20 + i, i % 5, 20 + i, (i * 3) % 7);
  });
  db.prepare("INSERT INTO meta (key, value) VALUES ('wk_levels_granted', '60')").run();
  const wrong = (subject, axis, text, ts) => ev('answer', ts, {
    subject_id: subject, axis, context: 'normal', is_correct: false, checker_result: 'incorrect', submitted_text: text,
    encounter_id: uuid(), session_id: 's1', assignment: { srs_stage: 3 },
  });
  const right = (subject, axis, ts) => ev('answer', ts, { subject_id: subject, axis, context: 'normal', is_correct: true, checker_result: 'correct', submitted_text: 'x' });
  const a1 = wrong(20760, 'meaning', 'end', '2026-09-26T01:00:00Z');
  const a2 = wrong(20440, 'meaning', 'below', '2026-09-26T01:05:00Z');
  const a3 = wrong(21830, 'reading', 'だす', '2026-09-27T01:00:00Z');
  const events = [a1, a2, a3,
    right(20760, 'reading', '2026-09-26T01:01:00Z'), right(20770, 'meaning', '2026-09-27T02:00:00Z'),
    ev('annotation', a1.ts, { attempt_id: a1.id, candidate_source: 'rung1_local_v5', chosen: [20770], chosen_via: ['offered'],
      chosen_sources: [['meaning_exact', 'visually_similar']], offered: [{ subject_id: 20310, sources: ['shares_kanji'] }, { subject_id: 21010, sources: ['reading_exact'] }] }),
    ev('annotation', a2.ts, { attempt_id: a2.id, candidate_source: 'rung1_local_v5', chosen: [20450], chosen_via: ['offered'],
      chosen_sources: [['meaning_exact']], offered: [{ subject_id: 21780, sources: ['meaning_exact'] }] }),
    ev('override', '2026-09-27T01:00:05Z', { attempt_id: a3.id, how: 'mark_correct', subject_id: 21830, axis: 'reading' }),
  ];
  importLines(db, events.map((e) => JSON.stringify(e)).join('\n'), { source: 'fixture', name: 'fixture' });
  return { db, a1, a2, a3 };
}

test('the atlas payload: every granted subject placed on each map, regions that nest, and no prose', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sink-landscape-'));
  const terrain = openTerrain(terrainFile(dir));
  assert.equal(hasAtlas(terrain), true);
  const A = atlasPayload(terrain, { levels: 60 });
  assert.equal(A.subjects.id.length, 114);
  assert.deepEqual(Object.keys(A.maps).sort(), ['graph', 'meaning', 'shape']);
  assert.deepEqual(A.maps.shape.levels.map((l) => l.name), ['middle', 'fine'], 'shape has no broad level');
  for (const m of Object.values(A.maps)) {
    assert.ok(m.x.every((x) => typeof x === 'number') && m.y.every((y) => typeof y === 'number'), 'every subject has a place');
    const byId = new Map(m.regions.map((r) => [r.id, r]));
    const finest = Math.max(...m.levels.map((l) => l.level));
    assert.ok(m.region.every((r) => byId.get(r)?.level === finest), 'members are at the finest level');
    for (const r of m.regions) if (r.parent !== null) assert.ok(byId.get(r.parent).level < r.level, 'a parent is coarser');
  }
  // Only what the page needs: characters, primary English and reading, type and level, and the
  // range filter's grade, JLPT and frequency (numbers; none for a radical). No prose.
  assert.deepEqual(Object.keys(A.subjects).sort(), ['c', 'f', 'g', 'id', 'j', 'l', 'm', 'r', 't']);
  for (const k of ['g', 'j', 'f']) {
    assert.ok(A.subjects[k].every((v) => v === null || Number.isInteger(v)), k);
    assert.ok(A.subjects[k].every((v, i) => A.subjects.t[i] !== 'radical' || v === null), `${k}: none for a radical`);
  }
  const k20410 = A.subjects.id.indexOf(20410);
  assert.deepEqual([A.subjects.g[k20410], A.subjects.j[k20410], A.subjects.f[k20410]], [1, 4, 9], "a kanji's own, from kanji_info");
  assert.equal(A.subjects.m[A.subjects.id.indexOf(20770)], 'End');
  // Nothing above the levels the subscription grants.
  const free = atlasPayload(terrain, { levels: 3 });
  assert.ok(free.subjects.l.every((l) => l <= 3));
  assert.ok(Object.values(free.maps).every((m) => m.x.length === free.subjects.id.length));
});

test('the learner payload: confusions by provenance, forgiven answers kept apart, the tile screens', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sink-landscape-'));
  const terrain = openTerrain(terrainFile(dir));
  const { db, a1, a2, a3 } = sink(dir);
  const levels = levelsGranted(db, terrain);
  assert.equal(levels, 60);
  const L = learnerPayload(db, terrain, { levels });
  const byAt = new Map(L.confusions.map((c) => [c.at, c]));
  assert.deepEqual([byAt.get(a1.id).acc, byAt.get(a1.id).match], [[20770], [20770]], '未 "end": accounted and exact');
  assert.deepEqual(byAt.get(a2.id).acc, [20450]);
  assert.deepEqual(byAt.get(a2.id).match.sort((x, y) => x - y), [20450, 21780], '上 "below": both 下 answer it');
  assert.equal(byAt.get(a3.id).fx, 1, 'a forgiven answer is marked');
  assert.equal(byAt.get(a3.id).lab, undefined, 'and gets no reading label');
  // Under the switches: 上's exact match is ambiguous, but the account decides.
  const M = prepare(atlasPayload(terrain, { levels }), L);
  const real = resolve(M, { prov: 'match', axis: 'both' });
  assert.deepEqual(real.map((c) => [c.s, c.tgt, c.prov]).sort(), [[20440, 20450, 'acc'], [20760, 20770, 'acc']]);
  assert.ok(!real.some((c) => c.at === a3.id), 'the forgiven answer is left out');
  // The tile screens, with the orders `report replay` scores.
  assert.equal(L.screens.length, 2);
  const s1 = L.screens.find((s) => s.at === a1.id);
  assert.equal(s1.target, 20770);
  assert.equal(s1.orders.rule[0], 20770, "the exact match leads the phone's order");
  // Learnt items carry their stage and lifetime counts against what type and level predict.
  assert.equal(L.items[20770].st, 6, 'the stage learnt_ref holds (fifteenth in the list: 1 + 14 mod 9)');
  assert.equal(L.items[20770].life.meaning.length, 4);
  assert.ok(Object.keys(L.relations).length > 0);
  // Answers by day, with counts.
  assert.ok(L.answers.some(([day, s, ax, , o, k]) => day === '2026-09-26' && s === 20760 && ax === 'reading' && o === 'ok' && k === 1));
});

test('answers from a plan\'s session (typed Recovery) are in no day\'s counts and no mix-up; other practice is', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sink-landscape-'));
  const terrain = openTerrain(terrainFile(dir));
  const { db } = sink(dir);
  const levels = levelsGranted(db, terrain);
  const payload = () => {
    const { answers, confusions, screens, stages, items, meta } = learnerPayload(db, terrain, { levels });
    return { answers, confusions, screens, stages, items, counted: [meta.answers, meta.wrong, meta.first, meta.last] };
  };
  const practice = (ts, correct, planId) => ev('trial', ts, {
    trial_v: 1, link: 'meaning', direction: 'from-form', mode: 'typed', cue: { subject_id: 20760, facet: 'form' },
    target: { subject_id: 20760, facet: 'meaning' }, correct, help: null, source: null, timing: null, subject_id: 20760, axis: 'meaning',
    is_correct: correct, marked: false, checker_result: correct ? 'precise' : 'incorrect', submitted_text: 'end', raw_text: 'end',
    context: 'practice', practice_session: true, encounter_id: uuid(), session_id: 's2', attempt_index: 0,
    question_type: 'typed_recall', step: 1, options: null, plan_id: planId,
  });
  const push = (...events) => {
    const c = importLines(db, events.map((e) => JSON.stringify(e)).join('\n'), { source: 'fixture', name: 'fixture' });
    assert.deepEqual([c.inserted, c.unrolled], [events.length, 0]);
  };
  const before = payload();
  // On a day of its own, and on a day with other answers.
  push(...['2026-09-26T03:00:00Z', '2026-09-29T03:00:00Z'].flatMap((ts) => [practice(ts, false, uuid()), practice(ts, true, uuid())]));
  assert.equal(db.prepare("SELECT SUM(n) FROM answer_day WHERE context = 'practice'").pluck().get(), 4, 'Layer 1 still counts them');
  assert.deepEqual(payload(), before);
  // Practice with no plan, the same day, side and outcomes: only it is counted.
  const own = practice('2026-09-29T04:00:00Z', false, null);
  push(own, practice('2026-09-29T04:01:00Z', true, null));
  const after = payload();
  assert.deepEqual(after.answers.filter((a) => a[3] === 'practice'), [
    ['2026-09-29', 20760, 'meaning', 'practice', 'ok', 1], ['2026-09-29', 20760, 'meaning', 'practice', 'wrong', 1]]);
  assert.deepEqual(after.confusions.filter((c) => c.ctx === 'practice').map((c) => c.at), [own.id]);
});

test('the statistics: twins keep every item\'s counts, levels are corrected, and chance bands are drawn', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sink-landscape-'));
  const terrain = openTerrain(terrainFile(dir));
  const { db } = sink(dir);
  const levels = levelsGranted(db, terrain);
  const M = prepare(atlasPayload(terrain, { levels }), learnerPayload(db, terrain, { levels }));
  const real = resolve(M, { prov: 'match', axis: 'both' });
  const t = twin(M, real, 7);
  const count = (list, key) => list.filter((c) => c.tgt).map(key).sort().join(',');
  assert.equal(count(t, (c) => c.s), count(real, (c) => c.s), 'every item keeps how often it went wrong');
  assert.equal(count(t, (c) => c.tgt), count(real, (c) => c.tgt), 'and how often it was taken for another');
  assert.deepEqual(holm([0.01, 0.04, 0.03]), [0.03, 0.06, 0.06]);

  const C = confusionStatistics(M, { twins: 50, mapTwins: 10 });
  assert.equal(C.cases.length, 12);
  const row = C.cases.find((c) => c.prov === 'match' && c.axis === 'both' && !c.dropTop);
  assert.equal(row.levels.length, 8, 'three maps, eight published levels');
  for (const l of row.levels) {
    assert.ok(l.p >= 1 / 51 && l.p <= 1);
    assert.ok(l.holmMap >= l.p && l.holmAll >= l.holmMap);
  }
  const life = lifetimeStatistics(M, { draws: 40 });
  for (const A of Object.values(life.axes)) {
    for (const m of Object.values(A.maps)) {
      for (const lv of m.levels) {
        for (const r of Object.values(lv.regions)) {
          if (r.beyond === 'hard') assert.ok(r.oe > lv.hi);
          else if (r.beyond === 'easy') assert.ok(r.oe < lv.lo);
          else assert.ok(r.oe === null || (r.oe >= lv.lo && r.oe <= lv.hi), 'nothing within chance is marked');
        }
      }
    }
  }
  assert.equal(beliefStatistics(M, { twins: 20 }).screens, 2);
});

/** A receiver with the admin page and the landscape, on the fixture, driven like a browser. */
async function site(options = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sink-landscape-'));
  const terrainPath = terrainFile(dir);
  const { db } = sink(dir);
  const terrain = openTerrain(terrainPath);
  const tokens = new TokenStore(dir);
  const { token } = tokens.create('phone');
  const password = new AdminPassword(dir);
  password.set(PASSWORD);
  const lines = [];
  const landscape = createLandscape({
    db, terrain, dbPath: path.join(dir, 'sink.sqlite'), terrainPath, dataDir: dir, log: (l) => lines.push(l),
    quietMs: 50, syncMs: 50, checkMs: 60_000, ...options,
  });
  const admin = createAdmin({ tokens, password, landscape, pairing: { address: 'https://x', certificate: null }, status: () => ({ events: 0 }) });
  const server = createReceiver({ db, dataDir: dir, tokens, admin, onImport: (c) => landscape.imported(c) });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  let cookie = '';
  const request = (method, url, { body = '', headers = {} } = {}) => new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: url, method,
      headers: { origin: `http://127.0.0.1:${port}`, ...(cookie ? { cookie } : {}), 'content-length': Buffer.byteLength(body), ...headers } }, (res) => {
      const set = res.headers['set-cookie']?.[0];
      if (set) cookie = set.split(';')[0];
      let text = '';
      res.on('data', (c) => { text += c; });
      res.on('end', () => resolve({ status: res.statusCode, text, headers: res.headers }));
    });
    req.on('error', reject);
    req.end(body);
  });
  const signIn = () => request('POST', '/admin/login', { body: `password=${encodeURIComponent(PASSWORD)}`,
    headers: { 'content-type': 'application/x-www-form-urlencoded' } });
  const close = async () => { await landscape.close(); await new Promise((r) => server.close(r)); };
  return { dir, db, token, port, request, signIn, landscape, lines, close };
}

const waitFor = async (check, ms = 20_000) => {
  const until = Date.now() + ms;
  while (!(await check())) {
    if (Date.now() > until) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 50));
  }
};

test('the landscape is behind the session: the page goes to sign-in, data answers 401, and only GET', async () => {
  const s = await site();
  try {
    const page = await s.request('GET', '/admin/landscape');
    assert.equal(page.status, 303);
    assert.equal(page.headers.location, '/admin');
    for (const url of ['/admin/landscape/data/atlas', '/admin/landscape/data/learner', '/admin/landscape/data/status', '/admin/landscape/app/app.js']) {
      assert.equal((await s.request('GET', url)).status, 401, url);
    }
    await s.signIn();
    assert.equal((await s.request('POST', '/admin/landscape')).status, 405);
    assert.equal((await s.request('GET', '/admin/landscape/data/nothing')).status, 404);
    assert.equal((await s.request('GET', '/admin/landscape/app/../../src/admin.js')).status, 404, 'nothing outside web/landscape');
  } finally {
    await s.close();
  }
});

test('the page and its data: the policy, ETags the browser keeps, and statistics that follow the pushes', async () => {
  // The receiver syncs with WaniKani here; it must come before the new answers' statistics only.
  let before = () => {};
  const s = await site({ beforeNewAnswers: async () => before() });
  before = () => s.lines.push('before the new answers');
  try {
    s.landscape.start();
    await s.signIn();
    const page = await s.request('GET', '/admin/landscape');
    assert.equal(page.status, 200);
    assert.equal(page.headers['content-security-policy'], LANDSCAPE_CSP);
    assert.equal(page.headers['cache-control'], 'no-store');
    assert.equal(page.headers['x-frame-options'], 'DENY');
    assert.doesNotMatch(page.text, /<script>|style=/, 'no inline script or style: the policy would refuse them');
    const app = await s.request('GET', '/admin/landscape/app/app.js');
    assert.equal(app.status, 200);
    assert.match(app.headers['content-type'], /javascript/);

    const atlas = await s.request('GET', '/admin/landscape/data/atlas');
    assert.equal(atlas.status, 200);
    assert.equal(atlas.headers['cache-control'], 'private, no-cache');
    assert.equal((await s.request('GET', '/admin/landscape/data/atlas', { headers: { 'if-none-match': atlas.headers.etag } })).status, 304);
    const learner = JSON.parse((await s.request('GET', '/admin/landscape/data/learner')).text);
    assert.equal(learner.confusions.length, 3);
    const pair = JSON.parse((await s.request('GET', '/admin/landscape/data/pair?a=20440&b=20450')).text);
    assert.ok(pair.some((r) => r.type === 'antonym'));

    // At start the inputs have never been counted, so the statistics run; then they are current.
    await waitFor(async () => JSON.parse((await s.request('GET', '/admin/landscape/data/status')).text).stats.current);
    const stats = JSON.parse((await s.request('GET', '/admin/landscape/data/stats')).text);
    assert.equal(stats.confusions.cases.length, 12);
    assert.ok(fs.existsSync(path.join(s.dir, 'landscape', 'stats.json')));
    assert.equal(fs.readdirSync(path.join(s.dir, 'landscape', 'history')).length, 1, "the day's result is kept");

    // A push with a new wrong answer: the learner payload moves at once, the statistics after the quiet.
    const push = ev('answer', '2026-09-28T01:00:00Z', { subject_id: 20450, axis: 'meaning', context: 'normal', is_correct: false,
      checker_result: 'incorrect', submitted_text: 'above', encounter_id: uuid() });
    const res = await new Promise((resolve, reject) => {
      const req = http.request({ host: '127.0.0.1', port: s.port, path: '/v1/events', method: 'POST',
        headers: { authorization: `Bearer ${s.token}`, 'content-type': 'application/x-ndjson' } }, (r) => { r.resume(); r.on('end', () => resolve(r.statusCode)); });
      req.on('error', reject);
      req.end(JSON.stringify(push));
    });
    assert.equal(res, 200);
    const after = JSON.parse((await s.request('GET', '/admin/landscape/data/learner')).text);
    assert.equal(after.confusions.length, 4);
    await waitFor(async () => {
      const st = JSON.parse((await s.request('GET', '/admin/landscape/data/stats')).text);
      return st && st.inputs.wrong === 4;
    });
    const done = s.lines.findIndex((l) => /landscape statistics: 4 wrong answers/.test(l));
    assert.ok(done >= 0);
    assert.equal(s.lines.filter((l) => l === 'before the new answers').length, 1, 'not for the run at start');
    assert.ok(s.lines.indexOf('before the new answers') < done, 'before the statistics that take the push in');
  } finally {
    await s.close();
  }
});

test('a push is answered at once while the statistics are being computed', async () => {
  // The worker holds its thread for 3 s, as a long computation on the NAS would.
  const s = await site({ testDelayMs: 3000 });
  try {
    s.landscape.start();
    await waitFor(() => s.landscape.status().stats.state === 'running');
    const started = Date.now();
    const push = ev('answer', '2026-09-28T02:00:00Z', { subject_id: 20410, axis: 'meaning', context: 'normal', is_correct: true, checker_result: 'correct', submitted_text: 'two' });
    const code = await new Promise((resolve, reject) => {
      const req = http.request({ host: '127.0.0.1', port: s.port, path: '/v1/events', method: 'POST',
        headers: { authorization: `Bearer ${s.token}`, 'content-type': 'application/x-ndjson' } }, (r) => { r.resume(); r.on('end', () => resolve(r.statusCode)); });
      req.on('error', reject);
      req.end(JSON.stringify(push));
    });
    assert.equal(code, 200);
    assert.ok(Date.now() - started < 1000, `answered in ${Date.now() - started} ms`);
    assert.equal(s.landscape.status().stats.state, 'running', 'while the statistics were still running');
  } finally {
    await s.close();
  }
});

test('once closed, a push that was waiting for its statistics does not start them again', async () => {
  // It used to: the new run started a worker that nothing would stop, and the process never ended.
  const s = await site({ testDelayMs: 3000 });
  try {
    s.landscape.start();
    await waitFor(() => s.landscape.status().stats.state === 'running');
    s.landscape.imported({ inserted: 1 });
  } finally {
    await s.close();
  }
  await new Promise((r) => setTimeout(r, 150));   // three times quietMs
  assert.equal(s.landscape.status().stats.state, 'failed', 'the run cut short, and none after it');
});

test('closed while syncing before the statistics: no worker starts afterwards', async () => {
  let synced;
  const s = await site({ beforeNewAnswers: () => new Promise((r) => { synced = r; }) });
  try {
    s.landscape.imported({ inserted: 1 });
    await waitFor(() => synced);
  } finally {
    await s.close();
  }
  synced();
  await waitFor(() => s.landscape.status().stats.state !== 'running');
  assert.match(s.landscape.status().stats.error, /closed/);
});

test('a terrain without an atlas: no landscape, and the dashboard does not offer one', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sink-landscape-'));
  const file = path.join(dir, 'terrain.sqlite');
  const t = new Database(file);
  t.exec(TERRAIN_SQL);
  for (const table of ['atlas_border', 'atlas_member', 'atlas_position', 'atlas_region', 'atlas_level', 'atlas_map']) t.exec(`DROP TABLE ${table}`);
  t.close();
  const terrain = openTerrain(file);
  const db = openDatabase(path.join(dir, 'sink.sqlite'), { tz: 'Australia/Brisbane' });
  const landscape = createLandscape({ db, terrain, dbPath: path.join(dir, 'sink.sqlite'), terrainPath: file, dataDir: dir });
  assert.equal(landscape.available, false);
  assert.equal(landscape.status().available, false);
});
