// The conversion of a store to the `trial` shape (japanese-apps docs/MIGRATION-PLAN.md, step S3),
// and the checks that it worked (§5).
//
// Layer 0 is never edited, so the conversion is a copy (§1): every table that is not Layer 1 is
// copied as it is, `events` is copied with its `answer` and `writing` lines rewritten by
// legacyToTrial (and nothing else rewritten), the `meta.trial_swap` marker is written, and Layer 1
// is rebuilt from the new events. Ids, timestamps, `imported_at` and `source` are kept, so every
// `attempt_id` still points at its answer, no event changes day bucket, and each converted line's
// `from_legacy.line_sha256` is the SHA-256 of the line kept in the old file.
//
// Idempotent by id, as an import is: running it again into the same target, or into one that
// already holds some of the events, adds only what is missing. An id the target already holds with
// different content is never overwritten; it is recorded in `conflicts` and reported.
//
// The new invariant for Layer 0: it holds what the producer wrote, or its conversion with
// `from_legacy.line_sha256` pointing at the line in the archived original.

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import { bucketZone, openDatabase, ROLLUP_TABLES, SCHEMA_VERSION, trialSwap } from './db.js';
import { rebuildRollups } from './ingest.js';
import { kanjiResolver } from './subjects.js';
import { batchReport } from './batchreport.js';
import { learnerPayload, levelsGranted } from './landscape.js';
import { sumiFeed } from './readapi.js';
import { openTerrain } from './readingsplit.js';
import { labelCheck } from './reports.js';
import { legacyToTrial, sha256, trialProblem } from './trial.js';

/** The kinds the conversion rewrites. Every other kind is copied as it is. */
export const CONVERTED_KINDS = new Set(['answer', 'writing']);

// Meta keys the conversion owns: the marker it writes, and the schema Layer 1 was built for, which
// the rebuild writes. `tz` is not copied either: the target is opened with the source's zone.
const OWN_META = new Set(['trial_swap', 'rollups_schema', 'tz']);

const tablesOf = (db) => db.prepare(
  "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
).pluck().all();
const columnsOf = (db, table) => db.prepare(`PRAGMA table_info(${table})`).all();

/** The tables copied as they are: everything but Layer 0's `events` and Layer 1. */
export function copiedTables(db) {
  return tablesOf(db).filter((t) => t !== 'events' && !ROLLUP_TABLES.includes(t));
}


/**
 * One stored line in the new shape. A line of another kind, or a `trial` already, is returned as
 * it is (the same string). Throws as legacyToTrial does.
 */
export function convertLine(line, resolve, counts) {
  const parsed = JSON.parse(line);
  if (!CONVERTED_KINDS.has(parsed.kind)) return line;
  // The text exactly as Layer 0 holds it, so the hash is of the archived line (§2.3 ruling 1).
  const t = legacyToTrial(line);
  if (parsed.kind === 'writing') {
    const char = t.target?.char;
    if (Number.isInteger(t.target?.subject_id)) counts.named += 1;
    else if (typeof char !== 'string' || char.length === 0) counts.no_char += 1;
    else {
      const ids = resolve(char);
      if (ids.length === 1) {
        t.target = { ...t.target, subject_id: ids[0] };
        counts.resolved += 1;
      } else if (ids.length === 0) counts.not_a_kanji += 1;
      else counts.ambiguous += 1;
    }
  }
  return JSON.stringify(t);
}

/** Copies one table's rows into the same table of `to`, the source's row winning on its key. */
function copyTable(from, to, table) {
  const source = columnsOf(from, table);
  const target = new Set(columnsOf(to, table).map((c) => c.name));
  if (target.size === 0) {
    // A table this code does not know: carried over as the source defines it.
    to.exec(from.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?").pluck().get(table));
    for (const c of source) target.add(c.name);
  }
  const missing = source.filter((c) => !target.has(c.name)).map((c) => c.name);
  if (missing.length > 0) throw new Error(`${table}: the target has no column ${missing.join(', ')}`);
  const names = source.map((c) => c.name);
  const cols = names.map((n) => `"${n}"`).join(', ');
  const marks = names.map(() => '?').join(', ');
  const keyed = columnsOf(to, table).some((c) => c.pk > 0);
  // A keyed row replaces the target's row with the same key. A table without a key (`imports`) has
  // a row added only when no identical row is already there, so a second run adds nothing.
  const insert = keyed
    ? to.prepare(`INSERT OR REPLACE INTO ${table} (${cols}) VALUES (${marks})`)
    : to.prepare(`INSERT INTO ${table} (${cols}) SELECT ${marks} WHERE NOT EXISTS (
        SELECT 1 FROM ${table} WHERE ${names.map((n) => `"${n}" IS ?`).join(' AND ')})`);
  let n = 0;
  for (const row of from.prepare(`SELECT ${cols} FROM ${table} ORDER BY rowid`).raw().all()) {
    if (table === 'meta' && OWN_META.has(row[0])) continue;
    insert.run(...(keyed ? row : [...row, ...row]));
    n += 1;
  }
  return n;
}

/**
 * Converts the store at `oldPath` into `newPath` (created if missing; may already hold events).
 * Never writes to `oldPath`. All or nothing: one transaction on the target. Returns the counts.
 */
export function convertStore(oldPath, newPath, { now = new Date() } = {}) {
  if (!fs.existsSync(oldPath)) throw new Error(`${oldPath} does not exist`);
  if (fs.existsSync(newPath) && fs.realpathSync(newPath) === fs.realpathSync(oldPath)) {
    throw new Error('the target is the source: the old store is kept as it is, so convert into a new file');
  }
  const old = new Database(oldPath, { readonly: true, fileMustExist: true });
  try {
    const version = old.pragma('user_version', { simple: true });
    if (version > SCHEMA_VERSION) throw new Error(`${oldPath} is schema ${version}; this code knows up to ${SCHEMA_VERSION}`);
    const tz = old.prepare("SELECT value FROM meta WHERE key = 'tz'").pluck().get();
    if (!tz) throw new Error(`${oldPath} has no zone in meta: not a sink store`);
    // The target is opened with the source's zone, and refused if it was built in another.
    const db = openDatabase(newPath, { tz });
    try {
      const counts = {
        tables: {}, events: 0, converted: { answer: 0, writing: 0 }, copied: 0, inserted: 0, already: 0, clashes: [],
        failed: [], chars: { named: 0, resolved: 0, not_a_kanji: 0, ambiguous: 0, no_char: 0 },
        trial_swap: null, rebuilt: 0, legacy_left: 0,
      };
      const nowIso = now.toISOString();
      db.transaction(() => {
        // The reference and bookkeeping tables first: `subject_ref` is what a char resolves against.
        for (const table of copiedTables(old)) counts.tables[table] = copyTable(old, db, table);
        // A learnt_ref older than the code's has no stage columns; the next WaniKani sync fills
        // them if its watermark is forgotten (db.js migrateReference).
        const learnt = new Set(columnsOf(old, 'learnt_ref').map((c) => c.name));
        if (learnt.size > 0 && !learnt.has('srs_stage')) {
          db.prepare("DELETE FROM meta WHERE key = 'wk_assignments_updated_after'").run();
        }

        const resolve = kanjiResolver(db);
        const insert = db.prepare(
          `INSERT INTO events (id, v, ts, device, producer, kind, line, imported_at, source)
           VALUES (@id, @v, @ts, @device, @producer, @kind, @line, @imported_at, @source)
           ON CONFLICT (id) DO NOTHING`,
        );
        const held = db.prepare('SELECT line FROM events WHERE id = ?').pluck();
        const conflict = db.prepare('INSERT OR IGNORE INTO conflicts (id, line, seen_at, source) VALUES (?, ?, ?, ?)');
        for (const row of old.prepare('SELECT * FROM events ORDER BY rowid').all()) {
          counts.events += 1;
          let line;
          try {
            line = convertLine(row.line, resolve, counts.chars);
          } catch (err) {
            counts.failed.push({ id: row.id, error: err.message });
            continue;
          }
          const kind = line === row.line ? row.kind : 'trial';
          if (kind === 'trial' && row.kind !== 'trial') counts.converted[row.kind] += 1;
          else counts.copied += 1;
          if (insert.run({ ...row, kind, line }).changes === 1) counts.inserted += 1;
          else if (held.get(row.id) === line) counts.already += 1;
          else {
            // Never overwrite a stored event. Kept beside it, as an import keeps a conflict.
            conflict.run(row.id, line, nowIso, 'bin/convert');
            counts.clashes.push(row.id);
          }
        }
        if (counts.failed.length > 0) {
          const first = counts.failed.slice(0, 5).map((f) => `${f.id}: ${f.error}`).join('; ');
          throw new Error(`${counts.failed.length} lines would not convert (nothing was written): ${first}`);
        }

        // The marker: from now on an old-shaped line arriving is counted `legacy_shape`. A second
        // run keeps the first run's time; a source already converted gives its own.
        const marker = trialSwap(db) ?? old.prepare("SELECT value FROM meta WHERE key = 'trial_swap'").pluck().get() ?? nowIso;
        db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('trial_swap', ?)").run(marker);
        counts.trial_swap = marker;
        // Layer 1 from the new events, after the marker, so the trials are what is rolled up.
        counts.rebuilt = rebuildRollups(db, { tables: ROLLUP_TABLES });
        counts.legacy_left = db.prepare("SELECT COUNT(*) FROM events WHERE kind IN ('answer', 'writing')").pluck().get();
      })();
      return counts;
    } finally {
      db.pragma('wal_checkpoint(TRUNCATE)');
      db.close();
    }
  } finally {
    old.close();
  }
}

// ── §5: how we know it worked ────────────────────────────────────────────────────────────────

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

const rowsOf = (db, table, cols = columnsOf(db, table).map((c) => c.name)) =>
  db.prepare(`SELECT ${cols.map((c) => `"${c}"`).join(', ')} FROM ${table} ORDER BY ${cols.map((c) => `"${c}"`).join(', ')}`).all();

/** The rows only one side has, as JSON, up to `limit` of each. */
function difference(a, b, limit = 5) {
  const count = (rows) => {
    const m = new Map();
    for (const r of rows) { const k = JSON.stringify(r); m.set(k, (m.get(k) ?? 0) + 1); }
    return m;
  };
  const ca = count(a);
  const cb = count(b);
  const only = (x, y) => [...x].filter(([k, n]) => (y.get(k) ?? 0) < n).map(([k]) => k);
  const onlyA = only(ca, cb);
  const onlyB = only(cb, ca);
  return onlyA.length + onlyB.length === 0 ? null
    : { only_old: onlyA.length, only_new: onlyB.length, examples_old: onlyA.slice(0, limit), examples_new: onlyB.slice(0, limit) };
}

// §5.2's projection of trial_day back to answer_day's key: from-form, typed or reported (ruling 2.4.4).
const ANSWER_PROJECTION = `
  SELECT day, producer, subject_id, link AS axis, context, outcome, marked, SUM(n) AS n
    FROM trial_day
   WHERE direction = 'from-form' AND mode IN ('typed', 'reported') AND link IN ('meaning', 'reading')
     AND outcome IN ('correct', 'incorrect', 'skipped')
   GROUP BY day, producer, subject_id, link, context, outcome, marked`;
// And to writing_day's, less `pass`, which is the legacy value kept in the line (writing_day itself
// is compared directly, ruling 2.4.4).
const WRITING_PROJECTION = `
  SELECT day, producer, char, help, SUM(n) AS n FROM trial_day
   WHERE mode = 'drawn' AND char != '' GROUP BY day, producer, char, help`;
const WRITING_BY_HELP = 'SELECT day, producer, char, help, SUM(n) AS n FROM writing_day GROUP BY day, producer, char, help';

// The Layer 1 tables today's readers read (rollups.js; until S5 a trial is rolled into them too).
const READERS_READ = ['answer_day', 'wrong_answer', 'reading_label', 'writing_day', 'writing_stroke_day',
  'annotation_day', 'account', 'shown_label', 'tile_screen', 'override'];

const strip = (cut) => { const { made, snapshot, ...rest } = cut; return rest; };

/**
 * Where two cuts differ, item by item: how many values, the largest relative difference among the
 * numbers, and how many differences are not numbers. A cut made on another machine can differ in a
 * score's last bits (Math.pow and Math.exp are not the same everywhere), which this tells apart
 * from a real change.
 */
function cutDifference(a, b) {
  let values = 0;
  let relative = 0;
  let other = 0;
  const top = Object.keys(strip(a)).filter((k) => k !== 'items' && JSON.stringify(a[k]) !== JSON.stringify(b[k]));
  for (const id of new Set([...Object.keys(a.items), ...Object.keys(b.items)])) {
    const x = a.items[id] ?? {};
    const y = b.items[id] ?? {};
    for (const f of new Set([...Object.keys(x), ...Object.keys(y)])) {
      if (x[f] === y[f]) continue;
      values += 1;
      if (typeof x[f] === 'number' && typeof y[f] === 'number') {
        relative = Math.max(relative, Math.abs(x[f] - y[f]) / Math.max(Math.abs(x[f]), Number.MIN_VALUE));
      } else other += 1;
    }
  }
  return { differing_values: values, max_relative: relative, non_numeric: other, differing_fields: top };
}

/**
 * The old store as the oracle: a copy of it, its schema brought up to this code's and Layer 1
 * rebuilt from its own (legacy) events, so the two sides are rolled up by the same code. The source
 * file is never opened for writing.
 */
async function oracleOf(oldPath, dir) {
  const file = path.join(dir, `oracle-${path.basename(oldPath)}`);
  const src = new Database(oldPath, { readonly: true, fileMustExist: true });
  await src.backup(file);
  const tz = src.prepare("SELECT value FROM meta WHERE key = 'tz'").pluck().get();
  src.close();
  const db = openDatabase(file, { tz });
  rebuildRollups(db, { tables: ROLLUP_TABLES });
  db.pragma('wal_checkpoint(TRUNCATE)');
  db.pragma('journal_mode = DELETE');
  db.close();
  return file;
}

/**
 * Runs §5's checks of a converted store against the store it was converted from. `terrain` (a
 * terrain .sqlite) enables the feed, the cut and the landscape's answers; `cut` (a registered cut
 * file) is compared with the cut made on the converted store. Returns `[{ check, ok, detail }]`,
 * with `ok` null for a check that could not run.
 */
export async function verifyConversion(oldPath, newPath, { terrain = null, cut = null, now = new Date() } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sink-convert-'));
  const results = [];
  const check = (name, ok, detail = null) => results.push({ check: name, ok, detail });
  try {
    const oracleFile = await oracleOf(oldPath, dir);
    const src = new Database(oldPath, { readonly: true, fileMustExist: true });
    const old = new Database(oracleFile, { readonly: true });
    const neu = new Database(newPath, { readonly: true, fileMustExist: true });
    try {
      // ── 1. Conservation ──
      const kinds = (db) => Object.fromEntries(db.prepare('SELECT kind, COUNT(*) AS n FROM events GROUP BY kind').raw().all());
      const ko = kinds(src);
      const kn = kinds(neu);
      const want = { ...ko };
      want.trial = (ko.answer ?? 0) + (ko.writing ?? 0) + (ko.trial ?? 0);
      delete want.answer;
      delete want.writing;
      if (want.trial === 0) delete want.trial;
      check('1. events per kind: answer + writing in OLD = trial in NEW, every other kind equal',
        JSON.stringify(Object.entries(want).sort()) === JSON.stringify(Object.entries(kn).sort()), { old: ko, new: kn });
      const bookkeeping = Object.fromEntries(['imports', 'rejects', 'conflicts'].map((t) => {
        const a = src.prepare(`SELECT COUNT(*) FROM ${t}`).pluck().get();
        const b = neu.prepare(`SELECT COUNT(*) FROM ${t}`).pluck().get();
        return [t, { old: a, new: b }];
      }));
      check('1. imports, rejects and conflicts row counts equal',
        Object.values(bookkeeping).every((x) => x.old === x.new), bookkeeping);
      // Every event by id: the envelope and the bookkeeping kept; a converted line pointing at its
      // original by hash and keeping the contract; every other line byte for byte.
      const byId = neu.prepare('SELECT * FROM events WHERE id = ?');
      const bad = [];
      let hashed = 0;
      for (const o of src.prepare('SELECT * FROM events ORDER BY rowid').iterate()) {
        const n = byId.get(o.id);
        const problem = !n ? 'missing'
          : ['v', 'ts', 'device', 'producer', 'imported_at', 'source'].find((k) => o[k] !== n[k])
          ?? (CONVERTED_KINDS.has(o.kind)
            ? (n.kind !== 'trial' ? 'not converted'
              : (() => {
                const t = JSON.parse(n.line);
                if (t.from_legacy?.line_sha256 !== sha256(o.line)) return 'line_sha256';
                if (t.from_legacy.kind !== o.kind) return 'from_legacy.kind';
                hashed += 1;
                return trialProblem(t);
              })())
            : (n.line !== o.line || n.kind !== o.kind ? 'line changed' : null));
        if (problem) bad.push(`${o.id}: ${problem}`);
      }
      check('1. every event kept by id (envelope, ts, imported_at, source); converted lines hash to their original and keep the contract; others byte-identical',
        bad.length === 0, { converted: hashed, problems: bad.length, examples: bad.slice(0, 5) });
      check('1. same zone', bucketZone(old) === bucketZone(neu), { old: bucketZone(old), new: bucketZone(neu) });
      const dayKinds = (db) => db.prepare(`SELECT day, producer, CASE WHEN kind IN ('answer', 'writing') THEN 'trial' ELSE kind END AS kind,
        SUM(n) AS n FROM event_day GROUP BY 1, 2, 3`).all();
      const days = difference(dayKinds(old), dayKinds(neu));
      check('1. no event changed day bucket (event_day, answer and writing read as trial)', days === null, days);

      // ── 2. Day by day ──
      const answers = difference(rowsOf(old, 'answer_day'), neu.prepare(ANSWER_PROJECTION).all());
      check('2. trial_day projected to answer_day equals OLD answer_day (typed and reported)', answers === null, answers);
      const writings = difference(old.prepare(WRITING_BY_HELP).all(), neu.prepare(WRITING_PROJECTION).all());
      check('2. trial_day projected to writing_day (less pass) equals OLD writing_day', writings === null, writings);
      for (const table of READERS_READ) {
        const d = difference(rowsOf(old, table), rowsOf(neu, table));
        check(`2. ${table} equal`, d === null, d ?? { rows: old.prepare(`SELECT COUNT(*) FROM ${table}`).pluck().get() });
      }
      // trial_wrong, for the answers, is wrong_answer with the link in place of the axis.
      const wrong = difference(rowsOf(old, 'wrong_answer'), neu.prepare(`
        SELECT attempt_id, day, producer, session_id, encounter_id, subject_id, link AS axis, context, marked, text
          FROM trial_wrong WHERE direction = 'from-form' AND mode IN ('typed', 'reported')`).all());
      check('2. trial_wrong (answers) equals OLD wrong_answer', wrong === null, wrong);
      const status = (db) => db.prepare("SELECT COUNT(*) FROM events WHERE kind IN ('answer', 'writing')").pluck().get();
      check('2. NEW holds no old-shaped answer or writing, and is marked', status(neu) === 0 && trialSwap(neu) !== null,
        { legacy_lines: status(neu), trial_swap: trialSwap(neu) });

      // ── 3. Feed, 4. the cut, 5. readers that need the terrain ──
      const t = terrain ? openTerrain(terrain) : null;
      if (t) {
        const a = JSON.stringify(sumiFeed(old, t, { now }));
        const b = JSON.stringify(sumiFeed(neu, t, { now }));
        check('3. sumiFeed byte-identical', a === b, { bytes: a.length, now: now.toISOString() });

        const levels = levelsGranted(old, t);
        const pa = learnerPayload(old, t, { levels, now });
        const pb = learnerPayload(neu, t, { levels: levelsGranted(neu, t), now });
        check('5. learnerPayload(...).answers equal', JSON.stringify(pa.answers) === JSON.stringify(pb.answers),
          { answers: pa.answers.length });
        check('5. learnerPayload whole payload equal (beyond the plan)', JSON.stringify(pa) === JSON.stringify(pb));

        const cuts = [];
        for (const [side, file] of [['old', oracleFile], ['new', newPath]]) {
          const out = path.join(dir, `cut-${side}`);
          execFileSync(process.execPath, [path.join(root, 'bin', 'leech-test'), 'freeze', file, terrain],
            { env: { ...process.env, LEECH_TEST_OUT: out }, stdio: 'pipe' });
          const [name] = fs.readdirSync(out);
          cuts.push(JSON.parse(fs.readFileSync(path.join(out, name), 'utf8')));
        }
        check('4. leech-test freeze: the cut from NEW equals the cut from OLD, apart from made and snapshot',
          JSON.stringify(strip(cuts[0])) === JSON.stringify(strip(cuts[1])), { cut: cuts[1].cut, items: Object.keys(cuts[1].items).length });
        if (cut) {
          const registered = JSON.parse(fs.readFileSync(cut, 'utf8'));
          check(`4. the cut from NEW equals ${path.basename(cut)}, apart from made and snapshot`,
            JSON.stringify(strip(registered)) === JSON.stringify(strip(cuts[1])),
            { registered_sha256: sha256(fs.readFileSync(cut, 'utf8')), ...cutDifference(registered, cuts[1]) });
        }
      } else {
        for (const name of ['3. sumiFeed byte-identical', '4. leech-test freeze', '5. learnerPayload(...).answers equal']) {
          check(name, null, 'skipped: no --terrain');
        }
      }

      // ── 5. Readers that need no terrain ──
      const triggers = (file) => execFileSync(process.execPath, [path.join(root, 'bin', 'custody-triggers'), file], { stdio: 'pipe' }).toString();
      check('5. bin/custody-triggers output equal', triggers(oracleFile) === triggers(newPath));
      const sessions = (db) => JSON.stringify(batchReport(db, { since: '0000', terrain: t, tz: bucketZone(db) }).sessions);
      check('5. batch report session list equal', sessions(old) === sessions(neu));
      const la = labelCheck(old);
      const lb = labelCheck(neu);
      check('5. labelCheck agree, disagree, waiting counts equal',
        JSON.stringify([la.counts, la.verdicts]) === JSON.stringify([lb.counts, lb.verdicts]), { old: la.counts, new: lb.counts });

      // ── 6. Reference tables ──
      for (const table of copiedTables(src)) {
        const cols = columnsOf(src, table).map((c) => c.name);
        const own = (rows) => (table === 'meta' ? rows.filter((r) => !OWN_META.has(r.key)) : rows);
        const d = difference(own(rowsOf(src, table, cols)), own(rowsOf(neu, table, cols)));
        check(`6. ${table} equal`, d === null, d ?? { rows: src.prepare(`SELECT COUNT(*) FROM ${table}`).pluck().get() });
      }
      if (t) t.db.close();
    } finally {
      src.close();
      old.close();
      neu.close();
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  return results;
}
