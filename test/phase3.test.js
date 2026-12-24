// Sumi's Phase 3 (japanese-apps docs/SUMI-PHASES-3-4-SPEC.md, B3.6 and B5): the new trial fields
// and the `sheet` event. The fixtures are Sumi's own (sheet-events.json, trial-events.json), and
// every expectation below is written by hand from the spec and the fixture, not read back out of
// the code. What must not move is checked as strictly as what must appear: the tables a reader
// reads are the same with the Phase 3 fields as without them.
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createReceiver } from '../src/serve.js';
import { TokenStore } from '../src/tokens.js';
import { openDatabase, ROLLUP_TABLES, rollupsStale, SCHEMA_VERSION } from '../src/db.js';
import { importLines, rebuildIfStale, rebuildRollups } from '../src/ingest.js';
import { sheetProblem } from '../src/phase3.js';
import { status } from '../src/reports.js';
import { legacyToTrial, trialProblem } from '../src/trial.js';

const here = dirname(fileURLToPath(import.meta.url));
const read = (name) => readFileSync(join(here, 'fixtures', name), 'utf8');
const sheets = JSON.parse(read('sheet-events.json'));
const trials = JSON.parse(read('trial-events.json'));
const synthetic = read('tsurukame-synthetic.jsonl').trim().split('\n');
const TZ = sheets.tz;
const id = (prefix) => trials.events.find((e) => e.id.startsWith(prefix)).id;

function freshDb(tz = TZ) {
  const file = join(mkdtempSync(join(tmpdir(), 'sink-phase3-')), 'sink.sqlite');
  return { db: openDatabase(file, { tz }), file };
}
const load = (db, events) =>
  importLines(db, events.map((e) => (typeof e === 'string' ? e : JSON.stringify(e))).join('\n'), { source: 'phase3', name: 'phase3' });
const rows = (db, table) => {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
  return db.prepare(`SELECT * FROM ${table} ORDER BY ${cols.join(', ')}`).all();
};
const PHASE3_TABLES = ['trial_context', 'sheet_day', 'sheet_event'];
const OLD_TABLES = ROLLUP_TABLES.filter((t) => !PHASE3_TABLES.includes(t));
const snapshot = (db, tables) => Object.fromEntries(tables.map((t) => [t, rows(db, t)]));
const clone = (o) => JSON.parse(JSON.stringify(o));

/** A trial with Phase 3's context taken off, as Sumi wrote it before. */
const PHASE3_KEYS = ['function', 'rewrite', 'hints', 'band', 'cell', 'cell_mm', 'visible_earlier', 'added_repeat',
  'recipe', 'recipe_version', 'prompt', 'purpose', 'probe', 'extra_exposure'];
const bare = (t) => {
  const e = clone(t);
  for (const k of PHASE3_KEYS) delete e[k];
  return e;
};

// ── the fixtures themselves ──────────────────────────────────────────────────

test('the fixtures meet the trial contract and the sheet shape', () => {
  assert.equal(trials.events.length, 14);
  for (const e of trials.events) assert.equal(trialProblem(e), null, `${e.id}: ${trialProblem(e)}`);
  assert.equal(sheets.events.length, 4);
  for (const e of sheets.events) assert.equal(sheetProblem(e), null, `${e.id}: ${sheetProblem(e)}`);
});

test('this repo holds the same Phase 3 fixtures as Sumi', () => {
  const sumi = process.env.SUMI_REPO || join(here, '../../sumi-kanji');
  for (const name of ['sheet-events.json', 'trial-events.json']) {
    const there = join(sumi, 'test/fixtures', name);
    if (!existsSync(there)) { console.log(`# SKIP ${name}: ${there} not found (set SUMI_REPO)`); continue; }
    assert.equal(readFileSync(there, 'utf8'), read(name), name);
  }
});

// ── the sheet event ──────────────────────────────────────────────────────────

test('sheets are stored raw, counted by day, and reach sheet_event', () => {
  const { db } = freshDb();
  const c = load(db, sheets.events);
  assert.equal(c.inserted, 4);
  assert.equal(c.unrolled, 0);
  assert.equal(c.rejected, 0);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM events WHERE kind = 'sheet'").get().n, 4);
  assert.deepEqual(rows(db, 'event_day'), [{ day: '2026-10-07', producer: 'sumi', kind: 'sheet', n: 4 }]);
  // Brisbane is UTC+10: 04:34Z is 14:34 on the 7th, all four on one day.
  assert.deepEqual(rows(db, 'sheet_day').map(({ n, ...k }) => [k.function, k.recipe, k.end, k.taught, n]), [
    ['check', 'review', 'left', 0, 1],
    ['introduce', 'guided', 'finished', 1, 1],
    ['introduce', 'guided', 'left', 0, 1],
    ['practise', 'worksheet', 'finished', 0, 1],
  ]);
});

test('a finished introduce sheet is the one that taught; a sheet left, or a check, never does', () => {
  const { db } = freshDb();
  load(db, sheets.events);
  const taught = db.prepare('SELECT function, end FROM sheet_event WHERE taught = 1').all();
  assert.deepEqual(taught, [{ function: 'introduce', end: 'finished' }]);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM sheet_event WHERE end = 'left' AND taught = 1").get().n, 0);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM sheet_event WHERE function = 'check' AND taught = 1").get().n, 0);
});

test('sheet_event holds the sheet as Sumi wrote it', () => {
  const { db } = freshDb();
  load(db, sheets.events);
  const worksheet = db.prepare("SELECT * FROM sheet_event WHERE recipe = 'worksheet'").get();
  assert.deepEqual(worksheet, {
    event_id: '2c51cbd2-e3f4-4f06-b712-8d9eafb0c1d3', day: '2026-10-07', producer: 'sumi', session: 'session-1',
    function: 'practise', recipe: 'worksheet', recipe_version: 1,
    source_kind: 'deck', source_group: null, source_seed: null,
    layout_cols: 8, layout_rows: 6, chars: '["月","木"]', subject_ids: '[478,null]',
    started_at: '2026-10-07T04:40:00.000Z', ended_at: '2026-10-07T04:48:30.000Z',
    planned: 16, written: 16, added_repeats: 1, rewrites: 1, strays: 3, abandoned: 0,
    wash: null, end: 'finished', taught: 0,
  });
  const lesson = db.prepare("SELECT source_kind, source_group, written, planned FROM sheet_event WHERE chars = '[\"水\"]'").get();
  assert.deepEqual(lesson, { source_kind: 'current', source_group: 'leech', written: 9, planned: 9 });
  const left = db.prepare("SELECT end, written, abandoned FROM sheet_event WHERE chars = '[\"火\"]'").get();
  assert.deepEqual(left, { end: 'left', written: 4, abandoned: 1 });
});

test('a sheet is not an answer or a writing: it adds to no table a reader reads', () => {
  const { db } = freshDb();
  load(db, sheets.events);
  const empty = ROLLUP_TABLES.filter((t) => !['event_day', 'sheet_day', 'sheet_event'].includes(t));
  for (const t of empty) assert.equal(rows(db, t).length, 0, t);
});

test('a sheet that cannot be read is stored and counted as unrolled, never dropped', () => {
  const { db } = freshDb();
  const good = sheets.events[0];
  const odd = [
    { ...good, id: '10000000-0000-4000-8000-000000000001', end: 'paused' },
    { ...good, id: '10000000-0000-4000-8000-000000000002', taught: 'yes' },
    { ...good, id: '10000000-0000-4000-8000-000000000003', written: -1 },
    { ...good, id: '10000000-0000-4000-8000-000000000004', ended_at: 'yesterday' },
  ];
  const c = load(db, odd);
  assert.equal(c.inserted, 4);
  assert.equal(c.unrolled, 4);
  assert.equal(rows(db, 'sheet_day').length, 0);
  assert.equal(rows(db, 'sheet_event').length, 0);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM events WHERE kind = 'sheet'").get().n, 4);
});

test('the same sheet twice is one sheet', () => {
  const { db } = freshDb();
  load(db, sheets.events);
  const c = load(db, sheets.events);
  assert.equal(c.inserted, 0);
  assert.equal(c.duplicates, 4);
  assert.equal(rows(db, 'sheet_event').length, 4);
  assert.equal(rows(db, 'sheet_day').reduce((a, r) => a + r.n, 0), 4);
});

test('a sheet with a seed, a wash and an unknown function keeps them', () => {
  const { db } = freshDb();
  const e = {
    ...sheets.events[0], id: '10000000-0000-4000-8000-000000000005', function: 'contrast',
    source: { kind: 'probe', group: 'g', seed: { b: 2, a: 1 } }, wash: { every: 30, a: 1 },
  };
  const odd = { ...e, id: '10000000-0000-4000-8000-000000000006', function: 'invented' };
  assert.equal(load(db, [e, odd]).unrolled, 0);
  const r = db.prepare('SELECT function, source_kind, source_seed, wash FROM sheet_event ORDER BY event_id').all();
  assert.deepEqual(r, [
    { function: 'contrast', source_kind: 'probe', source_seed: '{"a":1,"b":2}', wash: '{"a":1,"every":30}' },
    { function: 'other', source_kind: 'probe', source_seed: '{"a":1,"b":2}', wash: '{"a":1,"every":30}' },
  ]);
});

// ── the trial fields ─────────────────────────────────────────────────────────

test('every Phase 3 trial is rolled up as before, and gets a trial_context row', () => {
  const { db } = freshDb();
  const c = load(db, trials.events);
  assert.equal(c.inserted, 14);
  assert.equal(c.unrolled, 0);
  assert.equal(rows(db, 'trial_context').length, 14);
});

test('a check with a peeled tape: function, the tape and when, and the assisted help', () => {
  const { db } = freshDb();
  load(db, trials.events);
  const r = db.prepare('SELECT * FROM trial_context WHERE event_id = ?').get(id('d07c6b8d'));
  assert.deepEqual(r, {
    event_id: id('d07c6b8d'), day: '2026-10-07', producer: 'sumi', subject_id: 476, char: '木',
    function: 'check', recipe: 'review', recipe_version: 1, session: 'session-1', prompt: 'meaning',
    link: 'meaning', direction: 'to-form', source_kind: 'auto', source_group: 'problem', source_seed: '20261013',
    band: null, cell: 0, cell_mm: 65.6, rewrite: 0, added_repeat: 0,
    hints: '[{"tape":"reading","at":2310}]', hint_count: 1, visible_earlier: '[]', visible_count: 0,
    correct: 1, order_ok: 0, help: 0.1,
  });
});

test('a rewrite is its own flag, and a check that peeled nothing is not one that was not a check', () => {
  const { db } = freshDb();
  load(db, trials.events);
  const r = db.prepare('SELECT function, rewrite, hints, hint_count, correct FROM trial_context WHERE event_id = ?').get(id('e18d7c9e'));
  assert.deepEqual(r, { function: 'check', rewrite: 1, hints: '[]', hint_count: 0, correct: 1 });
  // A trial that is no check has no hints at all, which is not an empty list.
  const old = db.prepare('SELECT function, hints, hint_count FROM trial_context WHERE event_id = ?').get(id('7a1c0b2d'));
  assert.deepEqual(old, { function: null, hints: null, hint_count: null });
  // A practice writing from memory keeps its hints too (Sumi's drill from memory, recipe version 2, decision 55):
  // the Hint pressed and the next stroke shown after a pause, a tenth of help each.
  const drill = db.prepare('SELECT function, recipe, recipe_version, link, hints, hint_count, correct, help FROM trial_context WHERE event_id = ?').get(id('47e3d2f4'));
  assert.deepEqual(drill, { function: 'practise', recipe: 'drill', recipe_version: 2, link: 'meaning',
    hints: '[{"tape":"stroke","at":4100},{"tape":"stroke","at":10400}]', hint_count: 2, correct: 1, help: 0.2 });
  // Three rewrites: the check written again with the answer on screen, a drill cell's next writing after a miss,
  // and the teaching after a check's miss (Sumi decision 47: traced over the answer, so no cue and no link).
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM trial_context WHERE rewrite = 1').get().n, 3);
  const taught = db.prepare('SELECT function, recipe, rewrite, link, direction, hints, hint_count, correct, help FROM trial_context WHERE event_id = ?').get(id('36d2c1e3'));
  assert.deepEqual(taught, { function: 'check', recipe: 'review', rewrite: 1, link: null, direction: null, hints: '[]', hint_count: 0, correct: 1, help: 0.802 });
});

test('a practise writing in a band: its place, its size, what was in view, an earned repeat', () => {
  const { db } = freshDb();
  load(db, trials.events);
  const r = db.prepare('SELECT function, recipe, band, cell, cell_mm, added_repeat, visible_earlier, visible_count, link, source_kind FROM trial_context WHERE event_id = ?').get(id('f29e8daf'));
  assert.deepEqual(r, {
    function: 'practise', recipe: 'worksheet', band: 2, cell: 19, cell_mm: 10, added_repeat: 1,
    visible_earlier: '[{"rep":1,"fade":0.5},{"rep":2,"fade":0.25}]', visible_count: 2, link: null, source_kind: 'deck',
  });
});

test('the cue rule: only a meaning-only recall has a link; a trace or a prompt of none has none', () => {
  const { db } = freshDb();
  load(db, trials.events);
  const byLink = db.prepare('SELECT link, COUNT(*) AS n FROM trial_context GROUP BY link ORDER BY link').all();
  assert.deepEqual(byLink, [{ link: null, n: 6 }, { link: 'meaning', n: 8 }]);
  // The six with none: the guided trace, a recall-shaped drill and a drill cell with a prompt of none, the two worksheet
  // cells, and the teaching after a check's miss, whose prompt is the meaning but which is traced over the answer.
  const none = db.prepare("SELECT recipe, prompt FROM trial_context WHERE link IS NULL ORDER BY recipe, event_id").all();
  assert.deepEqual(none.map((r) => `${r.recipe}:${r.prompt}`),
    ['drill:none', 'drill:none', 'guided:none', 'review:meaning', 'worksheet:none', 'worksheet:none']);
});

test('trial_day and every table a reader reads are the same with the Phase 3 fields as without', () => {
  const withFields = freshDb().db;
  const without = freshDb().db;
  load(withFields, trials.events);
  load(without, trials.events.map(bare));
  assert.deepEqual(snapshot(withFields, OLD_TABLES), snapshot(without, OLD_TABLES));
  assert.equal(rows(without, 'trial_context').length, 0);
  assert.ok(rows(withFields, 'trial_day').length > 0);
});

test('adding sheets changes nothing outside event_day, sheet_day and sheet_event', () => {
  const alone = freshDb().db;
  const mixed = freshDb().db;
  load(alone, [...trials.events, ...synthetic]);
  load(mixed, [...trials.events, ...synthetic, ...sheets.events]);
  const same = ROLLUP_TABLES.filter((t) => !['event_day', 'sheet_day', 'sheet_event'].includes(t));
  assert.deepEqual(snapshot(mixed, same), snapshot(alone, same));
});

test('old events make no Phase 3 rows: the fork\'s answers and Sumi\'s earlier trials', () => {
  const { db } = freshDb();
  const converted = synthetic.map((l) => {
    const t = legacyToTrial(l);
    return t.kind === 'trial' && JSON.parse(l).kind !== 'trial' ? JSON.stringify(t) : l;
  });
  load(db, synthetic);
  load(db, converted.map((l) => { const e = JSON.parse(l); return { ...e, id: e.id.replace(/^./, 'f') }; }));
  for (const t of PHASE3_TABLES) assert.equal(rows(db, t).length, 0, t);
});

test('a malformed value is stored as null, an unknown function as other, and nothing is refused', () => {
  const { db } = freshDb();
  const base = trials.events.find((e) => e.id === id('d07c6b8d'));
  const e = {
    ...clone(base), id: '20000000-0000-4000-8000-000000000001', function: 'invented',
    hints: [{ tape: 'reading', at: 2310 }, { tape: 'parts' }, 'gutter', { at: 5 }],
    cell: 'x', cell_mm: null, visible_earlier: [{ rep: 1 }, { rep: 2, fade: 0.5 }], rewrite: 'yes', added_repeat: 1,
  };
  const c = load(db, [e]);
  assert.equal(c.unrolled, 0);
  assert.equal(c.rejected, 0);
  const r = db.prepare('SELECT function, hints, hint_count, cell, cell_mm, visible_earlier, rewrite, added_repeat FROM trial_context').get();
  assert.deepEqual(r, {
    function: 'other', hints: '[{"tape":"reading","at":2310}]', hint_count: 1, cell: null, cell_mm: null,
    visible_earlier: '[{"rep":2,"fade":0.5}]', rewrite: 0, added_repeat: 0,
  });
});

test('a trial that breaks the trial contract makes no context row, as it makes no trial_day row', () => {
  const { db } = freshDb();
  const e = { ...clone(trials.events[6]), id: '20000000-0000-4000-8000-000000000002', mode: 'scribbled' };
  const c = load(db, [e]);
  assert.equal(c.unrolled, 1);
  assert.equal(rows(db, 'trial_context').length, 0);
});

// ── schema 8 ─────────────────────────────────────────────────────────────────

test('schema 8 or later, and the new tables are Layer 1', () => {
  assert.ok(SCHEMA_VERSION >= 8, 'the tables came with schema 8');
  for (const t of PHASE3_TABLES) assert.ok(ROLLUP_TABLES.includes(t), t);
});

test('incremental and rebuilt rollups agree on trials and sheets', () => {
  const { db } = freshDb();
  load(db, [...trials.events, ...sheets.events, ...synthetic]);
  const before = snapshot(db, ROLLUP_TABLES);
  rebuildRollups(db, { tables: ROLLUP_TABLES });
  assert.deepEqual(snapshot(db, ROLLUP_TABLES), before);
});

test('a schema 7 store holding Sumi\'s trials and sheets is rebuilt once at start and then has them', () => {
  const { db, file } = freshDb();
  load(db, [...trials.events, ...sheets.events]);
  const want = snapshot(db, PHASE3_TABLES);
  assert.ok(want.trial_context.length > 0 && want.sheet_event.length > 0);
  // As a schema 7 store would be: events there, nothing in the new tables, Layer 1 built for 7.
  db.exec('DELETE FROM trial_context; DELETE FROM sheet_day; DELETE FROM sheet_event');
  db.prepare("UPDATE meta SET value = '7' WHERE key = 'rollups_schema'").run();
  db.close();
  const reopened = openDatabase(file, { tz: TZ });
  assert.match(rollupsStale(reopened), /schema 7/);
  assert.ok(rebuildIfStale(reopened) > 0);
  assert.deepEqual(snapshot(reopened, PHASE3_TABLES), want);
  assert.equal(rollupsStale(reopened), null);
  reopened.close();
});

test('status counts sheets in its tally by kind', () => {
  const { db } = freshDb();
  load(db, sheets.events);
  assert.deepEqual(status(db).byKind.map((r) => [r.kind, r.n]), [['sheet', 4]]);
});

// ── the push path ────────────────────────────────────────────────────────────

test('Sumi\'s pushed trials and sheets, through the receiver, land the same as through a file', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'sink-phase3-push-'));
  const tokens = new TokenStore(dataDir);
  const { token } = tokens.create('sumi');
  const db = openDatabase(join(dataDir, 'sink.sqlite'), { tz: TZ });
  const server = createReceiver({ db, dataDir, tokens });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const body = [...trials.events, ...sheets.events].map((e) => JSON.stringify(e)).join('\n');
    const res = await fetch(`http://127.0.0.1:${server.address().port}/v1/events`, {
      method: 'POST', body, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/x-ndjson' },
    });
    assert.equal(res.status, 200);
    const counts = await res.json();
    assert.equal(counts.inserted, 18);
    assert.equal(counts.unrolled, 0);
    const viaFile = freshDb().db;
    load(viaFile, [...trials.events, ...sheets.events]);
    assert.deepEqual(snapshot(db, PHASE3_TABLES), snapshot(viaFile, PHASE3_TABLES));
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
