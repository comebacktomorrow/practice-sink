// The sink's reference lists, from WaniKani with the sink's own read-only token (David,
// 2026-09-27: the app-export path is deprecated). They were loaded once from a scrubbed cache
// (`import-subjects`, `import-learnt`); now they follow WaniKani:
// - `subject_ref`: every subject's characters, type and level, so reports can name items;
// - `learnt_ref`: the subjects the learner has started, and when, which `report readings` takes as
//   learnt (the phone sends its own set with each labels request, so the receiver never reads it),
//   with each one's current SRS stage and its passed and burned dates;
// - `lifetime_ref`: the learner's lifetime right and wrong counts and streaks per subject and axis
//   (WaniKani's review statistics, 2026-09-28), and `lifetime_day`, each day's counts for the
//   subjects that changed that day. Review statistics cannot be filtered by level, so a free
//   account's line is applied here, by the subject's level in `subject_ref`.
//
// Incremental by WaniKani's `updated_after`, with the watermark of each collection kept in `meta`.
// The first run, or any change in the levels the subscription grants, fetches everything and
// replaces the list. Only the fields above are kept: no WaniKani prose is written.

import { bucketZone } from './db.js';
import { levelsGranted } from './wanikani.js';

const TYPES = new Set(['radical', 'kanji', 'vocabulary', 'kana_vocabulary']);
const META = {
  subjects: 'wk_subjects_updated_after',
  assignments: 'wk_assignments_updated_after',
  reviewStatistics: 'wk_review_statistics_updated_after',
  levels: 'wk_levels_granted',
  synced: 'wk_reference_synced_at',
};

function meta(db, key) {
  return db.prepare('SELECT value FROM meta WHERE key = ?').pluck().get(key) ?? null;
}

function setMeta(db, key, value) {
  if (value === null || value === undefined) db.prepare('DELETE FROM meta WHERE key = ?').run(key);
  else db.prepare('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)').run(key, String(value));
}

/** Brings `subject_ref` and `learnt_ref` up to date with WaniKani. `api` is a waniKaniClient. */
export async function syncReference(db, api, { now = () => new Date() } = {}) {
  const account = await api.user();
  const levels = levelsGranted(account.subscription);
  const full = String(levels) !== meta(db, META.levels);
  const since = (key) => (full ? null : meta(db, key));
  // A free account never asks for more than it may read (WaniKani's subscription guidance).
  const levelFilter = levels < 60 ? `levels=${Array.from({ length: levels }, (_, i) => i + 1).join(',')}` : '';

  const subjects = await api.changed('subjects', since(META.subjects), levelFilter);
  const assignments = await api.changed('assignments', since(META.assignments), levelFilter);
  const statistics = await api.changed('review_statistics', since(META.reviewStatistics), '');

  const out = { full, levels, subjects: 0, started: 0, removed: 0, lifetime: 0 };
  db.transaction(() => {
    // Each passed item's stage before this sync, so a drop to Apprentice 1 or 2 that no captured
    // review explains can reach custody (CUSTODY-RELEASE-TEST §2: a drop seen only in the sync
    // still triggers entry). custody.js decides; this only records the drop.
    const before = new Map(db.prepare('SELECT subject_id, srs_stage FROM learnt_ref WHERE passed_at IS NOT NULL').all()
      .map((r) => [r.subject_id, r.srs_stage]));
    // And its wrong-answer counts, so custody can tell from the statistics which side the fall was on.
    const wrongBefore = new Map(db.prepare('SELECT subject_id, meaning_incorrect, reading_incorrect FROM lifetime_ref').all()
      .map((r) => [r.subject_id, r]));
    const drop = db.prepare(
      `INSERT INTO stage_drop (subject_id, from_stage, to_stage, seen_at, meaning_incorrect_before, reading_incorrect_before)
       VALUES (?, ?, ?, ?, ?, ?)`);
    if (full) {
      db.prepare('DELETE FROM learnt_ref').run();
      db.prepare('DELETE FROM lifetime_ref').run();
    }
    const subject = db.prepare(
      `INSERT INTO subject_ref (id, characters, type, level) VALUES (?, ?, ?, ?)
       ON CONFLICT (id) DO UPDATE SET characters = excluded.characters, type = excluded.type, level = excluded.level`,
    );
    for (const s of subjects.records) {
      if (!Number.isInteger(s.id) || !TYPES.has(s.object)) continue;
      const d = s.data ?? {};
      // A subject WaniKani hides stays named: old answers still point at it.
      subject.run(s.id, typeof d.characters === 'string' ? d.characters : null, s.object,
        Number.isInteger(d.level) ? d.level : null);
      out.subjects += 1;
    }
    const start = db.prepare(
      'INSERT OR REPLACE INTO learnt_ref (subject_id, started_at, srs_stage, passed_at, burned_at) VALUES (?, ?, ?, ?, ?)',
    );
    const date = (v) => (typeof v === 'string' ? v : null);
    const unstart = db.prepare('DELETE FROM learnt_ref WHERE subject_id = ?');
    for (const a of assignments.records) {
      const d = a.data ?? {};
      if (!Number.isInteger(d.subject_id)) continue;
      // A reset clears started_at: that subject is no longer learnt.
      if (typeof d.started_at === 'string') {
        const was = before.get(d.subject_id);
        // A burned item brought back (resurrected) is not a fall.
        if (Number.isInteger(was) && was < 9 && Number.isInteger(d.srs_stage) && d.srs_stage < was && d.srs_stage <= 2
            && typeof d.passed_at === 'string') {
          const w = wrongBefore.get(d.subject_id);
          drop.run(d.subject_id, was, d.srs_stage, now().toISOString(), w?.meaning_incorrect ?? null, w?.reading_incorrect ?? null);
        }
        start.run(d.subject_id, d.started_at, Number.isInteger(d.srs_stage) ? d.srs_stage : null,
          date(d.passed_at), date(d.burned_at));
        out.started += 1;
      } else {
        out.removed += unstart.run(d.subject_id).changes;
      }
    }
    const levelOf = db.prepare('SELECT level FROM subject_ref WHERE id = ?').pluck();
    const day = new Intl.DateTimeFormat('en-CA', { timeZone: bucketZone(db), year: 'numeric', month: '2-digit', day: '2-digit' })
      .format(now());
    const lifetime = db.prepare(
      `INSERT OR REPLACE INTO lifetime_ref (subject_id, meaning_correct, meaning_incorrect, meaning_current_streak,
         meaning_max_streak, reading_correct, reading_incorrect, reading_current_streak, reading_max_streak,
         percentage_correct, hidden, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const daily = db.prepare(
      `INSERT OR REPLACE INTO lifetime_day (day, subject_id, meaning_correct, meaning_incorrect, reading_correct,
         reading_incorrect, meaning_current_streak, meaning_max_streak, reading_current_streak, reading_max_streak)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const n = (v) => (Number.isInteger(v) ? v : 0);
    for (const r of statistics.records) {
      const d = r.data ?? {};
      if (!Number.isInteger(d.subject_id)) continue;
      const level = levelOf.get(d.subject_id);
      if (levels < 60 && !(Number.isInteger(level) && level <= levels)) continue;
      lifetime.run(d.subject_id, n(d.meaning_correct), n(d.meaning_incorrect), n(d.meaning_current_streak),
        n(d.meaning_max_streak), n(d.reading_correct), n(d.reading_incorrect), n(d.reading_current_streak),
        n(d.reading_max_streak), Number.isInteger(d.percentage_correct) ? d.percentage_correct : null,
        d.hidden === true ? 1 : 0, typeof r.data_updated_at === 'string' ? r.data_updated_at : null);
      daily.run(day, d.subject_id, n(d.meaning_correct), n(d.meaning_incorrect), n(d.reading_correct), n(d.reading_incorrect),
        n(d.meaning_current_streak), n(d.meaning_max_streak), n(d.reading_current_streak), n(d.reading_max_streak));
      out.lifetime += 1;
    }
    if (statistics.updatedAt) setMeta(db, META.reviewStatistics, statistics.updatedAt);
    setMeta(db, META.levels, levels);
    if (subjects.updatedAt) setMeta(db, META.subjects, subjects.updatedAt);
    if (assignments.updatedAt) setMeta(db, META.assignments, assignments.updatedAt);
    setMeta(db, META.synced, now().toISOString());
  })();
  return out;
}

/** What the token page says about the lists. */
export function referenceStatus(db) {
  return {
    subjects: db.prepare('SELECT COUNT(*) FROM subject_ref').pluck().get(),
    started: db.prepare('SELECT COUNT(*) FROM learnt_ref').pluck().get(),
    lifetime: db.prepare('SELECT COUNT(*) FROM lifetime_ref').pluck().get(),
    synced: meta(db, META.synced),
  };
}
