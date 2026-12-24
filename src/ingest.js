// Ingest: JSON lines in, Layer 0 rows and Layer 1 increments out, in one transaction per file.
//
// Idempotent by the producer's event id (BRIEF.md §5). The same event arriving twice is stored
// once, which is what makes re-importing a file, or two overlapping exports, harmless. The same
// id with different content is a producer bug: it is recorded, and the stored row is never
// changed.
//
// Producer-agnostic. Only the envelope (v, id, ts, device, producer, kind) is required, and the
// rest of the line is kept exactly as it arrived. Nothing here knows either app's private schema.

import { bucketZone, ROLLUP_TABLES, rollupsStale, SCHEMA_VERSION, trialSwap } from './db.js';
import { labelCheck } from './reports.js';
import { recordsFor, recordWriter, rollupsFor, rollupWriter } from './rollups.js';
import { kanjiResolver, lacksSubject, withSubjects } from './subjects.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
// ISO-8601 with an explicit zone: `Z` or an offset. A timestamp without one is ambiguous, and a
// day bucket built on it would be wrong by up to a day.
const ISO_WITH_ZONE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;

// The kinds whose rollup a reader depends on, and the table each must reach. One that does not is
// still stored, and counted as unrolled: a producer's format changing shows up as a number, not as
// a report quietly thinning. A trial must reach its own table (MIGRATION-PLAN.md S1): one that
// breaks the contract (src/trial.js `trialProblem`), or names no subject and no character, does not.
// A sheet reaches `sheet_day` the same way (src/phase3.js `sheetProblem`).
const UNROLLED_UNLESS = { answer: 'answer_day', writing: 'writing_day', trial: 'trial_day', sheet: 'sheet_day' };
// The two kinds `trial` replaces. In a store already converted (db.js `trialSwap`), one arriving
// is stored and counted as `legacy_shape`, never rolled up: it should not happen (the cutover is
// controlled), so when it does it is a number to look at, and `bin/convert` folds it in.
const LEGACY_SHAPES = new Set(['answer', 'writing']);

// A line that looks as though it carries a credential is refused, and its content is not stored
// anywhere (BRIEF.md §8). No producer ever writes one; this is the belt to that braces.
const CREDENTIAL_TEXT = /token\s+token=|authorization\s*:/i;
const CREDENTIAL_KEY = /token|password|secret|authorization|api[_-]?key/i;

function hasCredentialKey(value) {
  if (Array.isArray(value)) return value.some(hasCredentialKey);
  if (value && typeof value === 'object') {
    return Object.entries(value).some(([k, v]) => CREDENTIAL_KEY.test(k) || hasCredentialKey(v));
  }
  return false;
}

/** Why an envelope is unusable, or null if it is fine. */
export function envelopeProblem(e) {
  if (!e || typeof e !== 'object' || Array.isArray(e)) return 'not a JSON object';
  if (!Number.isInteger(e.v) || e.v < 1) return 'v missing or not a positive integer';
  if (typeof e.id !== 'string' || !UUID.test(e.id)) return 'id missing or not a lowercase UUID';
  if (typeof e.ts !== 'string' || !ISO_WITH_ZONE.test(e.ts) || Number.isNaN(Date.parse(e.ts))) {
    return 'ts missing or not ISO-8601 with a zone';
  }
  for (const key of ['device', 'producer', 'kind']) {
    if (typeof e[key] !== 'string' || e[key].length === 0) return `${key} missing or empty`;
  }
  return null;
}

/** Key order must not make two equal events look different. */
function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((k) => [k, canonical(value[k])]),
    );
  }
  return value;
}

function sameEvent(a, b) {
  return JSON.stringify(canonical(JSON.parse(a))) === JSON.stringify(canonical(JSON.parse(b)));
}

/**
 * Imports the lines of one file. `source` identifies the file (its sha256); `name` is for people.
 * Returns the counts. All or nothing: the whole file is one transaction.
 */
export function importLines(db, text, { source, name, now = new Date() }) {
  const nowIso = now.toISOString();
  const tz = bucketZone(db);
  const insertEvent = db.prepare(
    `INSERT INTO events (id, v, ts, device, producer, kind, line, imported_at, source)
     VALUES (@id, @v, @ts, @device, @producer, @kind, @line, @imported_at, @source)
     ON CONFLICT (id) DO NOTHING`,
  );
  const existing = db.prepare('SELECT line FROM events WHERE id = ?');
  const insertConflict = db.prepare(
    'INSERT OR IGNORE INTO conflicts (id, line, seen_at, source) VALUES (?, ?, ?, ?)',
  );
  const insertReject = db.prepare(
    `INSERT INTO rejects (source, line_no, reason, line, seen_at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT (source, line_no) DO UPDATE SET reason = excluded.reason, seen_at = excluded.seen_at`,
  );
  const insertImport = db.prepare(
    `INSERT INTO imports (run_at, source, name, lines, inserted, duplicates, conflicts, rejected)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  // An answer names its subject (the fork's `subject_ref`, 2026-09-25), so an item WaniKani added
  // after the last cache import still has a name. Only fills a gap: the cache import stays the
  // authority for subjects it knows.
  const addSubject = db.prepare(
    `INSERT INTO subject_ref (id, characters, type, level) VALUES (?, ?, ?, ?)
     ON CONFLICT (id) DO NOTHING`,
  );
  const bump = rollupWriter(db);
  const record = recordWriter(db);
  const legacy = trialSwap(db) === null;
  // The events of this file that take part in a label check, so it can say how they came out.
  const reflectionIds = [];
  const attemptIds = [];

  const counts = { lines: 0, inserted: 0, duplicates: 0, conflicts: 0, rejected: 0, unrolled: 0, legacy_shape: 0 };
  let resolve = null;   // built on the first event that needs it, inside the transaction

  const run = db.transaction(() => {
    const lines = text.split('\n');
    lines.forEach((raw, index) => {
      const line = raw.replace(/\r$/, '').trim();
      if (line.length === 0) return;
      counts.lines += 1;
      const lineNo = index + 1;

      if (CREDENTIAL_TEXT.test(line)) {
        insertReject.run(source, lineNo, 'looks like it holds a credential; not stored', null, nowIso);
        counts.rejected += 1;
        return;
      }
      let event;
      try {
        event = JSON.parse(line);
      } catch {
        insertReject.run(source, lineNo, 'not valid JSON', line, nowIso);
        counts.rejected += 1;
        return;
      }
      if (hasCredentialKey(event)) {
        insertReject.run(source, lineNo, 'has a credential-like key; not stored', null, nowIso);
        counts.rejected += 1;
        return;
      }
      const problem = envelopeProblem(event);
      if (problem) {
        insertReject.run(source, lineNo, problem, line, nowIso);
        counts.rejected += 1;
        return;
      }

      const result = insertEvent.run({
        id: event.id,
        v: event.v,
        ts: event.ts,
        device: event.device,
        producer: event.producer,
        kind: event.kind,
        line,
        imported_at: nowIso,
        source,
      });
      if (result.changes === 1) {
        counts.inserted += 1;
        // Layer 1 reads a writing named from its character where the producer left the id out
        // (subjects.js); the line just stored stays as it came.
        if (lacksSubject(event)) event = withSubjects(event, resolve ??= kanjiResolver(db));
        const increments = rollupsFor(event, tz, { legacy });
        for (const [table, key] of increments) bump(table, key);
        for (const [table, row] of recordsFor(event, tz, { legacy })) {
          record(table, row);
          if (table === 'shown_label') reflectionIds.push(event.id);
          if (table === 'reading_label') attemptIds.push(event.id);
        }
        // An answer the rollups could not read is stored all the same (Layer 0 keeps everything),
        // but it is counted: it is how a change in a producer's format becomes visible here
        // instead of silently thinning the reports.
        const expected = UNROLLED_UNLESS[event.kind];
        if (!legacy && LEGACY_SHAPES.has(event.kind)) counts.legacy_shape += 1;
        else if (expected && !increments.some(([table]) => table === expected)) counts.unrolled += 1;
        // A trial names its subject as its target; the fork keeps `subject_ref` on the line.
        const ref = event.kind === 'answer' || event.kind === 'trial' ? event.subject_ref : null;
        const subjectId = event.kind === 'trial' ? event.target?.subject_id : event.subject_id;
        if (ref && Number.isInteger(subjectId) && subjectId > 0
            && typeof ref.characters === 'string' && typeof ref.type === 'string') {
          addSubject.run(subjectId, ref.characters || null, ref.type,
            Number.isInteger(ref.level) ? ref.level : null);
        }
      } else if (sameEvent(existing.get(event.id).line, line)) {
        counts.duplicates += 1;
      } else {
        insertConflict.run(event.id, line, nowIso, source);
        counts.conflicts += 1;
      }
    });
    // Checked inside the transaction, after every line, so a reflection and its answer in the
    // same file meet here whichever came first.
    counts.labels =
      reflectionIds.length + attemptIds.length > 0
        ? labelCheck(db, { reflectionIds, attemptIds }).counts
        : { agree: 0, disagree: 0, waiting: 0, other_version: 0 };
    insertImport.run(
      nowIso,
      source,
      name,
      counts.lines,
      counts.inserted,
      counts.duplicates,
      counts.conflicts,
      counts.rejected,
    );
  });
  run();
  return counts;
}

/**
 * Empties Layer 1 and replays Layer 0 into it. A deliberate job, never a routine path: the one
 * sanctioned full read of the event log (BRIEF.md §4).
 */
export function rebuildRollups(db, { tables }) {
  const tz = bucketZone(db);
  const bump = rollupWriter(db);
  const record = recordWriter(db);
  const legacy = trialSwap(db) === null;
  const resolve = kanjiResolver(db);   // subject_ref is not a Layer 1 table, so it stands through this
  const run = db.transaction(() => {
    for (const table of tables) db.exec(`DELETE FROM ${table}`);
    // In batches: better-sqlite3 cannot write on a connection while an iterator is open on it.
    const batch = db.prepare('SELECT rowid, line FROM events WHERE rowid > ? ORDER BY rowid LIMIT 5000');
    let n = 0;
    let last = 0;
    for (;;) {
      const rows = batch.all(last);
      if (rows.length === 0) break;
      for (const row of rows) {
        const event = withSubjects(JSON.parse(row.line), resolve);
        for (const [table, key] of rollupsFor(event, tz, { legacy })) bump(table, key);
        for (const [table, record_] of recordsFor(event, tz, { legacy })) {
          if (tables.includes(table)) record(table, record_);
        }
      }
      n += rows.length;
      last = rows[rows.length - 1].rowid;
    }
    db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('rollups_schema', ?)").run(
      String(SCHEMA_VERSION),
    );
    return n;
  });
  return run();
}

/**
 * The receiver's start: Layer 1 built for an older schema is rebuilt before anything is received,
 * so no push is counted under one rule while older events sit under another. Returns the number of
 * events replayed, or null when Layer 1 was current. The replay is in one transaction and changes
 * nothing in Layer 0, so running it again gives the same answer (BRIEF.md §4).
 */
export function rebuildIfStale(db, log = () => {}) {
  const stale = rollupsStale(db);
  if (!stale) return null;
  log(`${stale}: rebuilding before receiving`);
  const n = rebuildRollups(db, { tables: ROLLUP_TABLES });
  log(`rebuilt rollups from ${n} events`);
  return n;
}
