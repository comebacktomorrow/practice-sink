// The leech list (`sink leech-list`): the leeches Sumi teaches from, taken once and then fixed. It is a decision
// table, never a rollup: made by hand on a day, kept as it was that day whatever WaniKani says later, and sent in
// the `sumi-feed` payload (readapi.js). A list that followed WaniKani would let the phone's own tests choose what
// Sumi offers, and Sumi's writing would then differ between their groups.
//
// Half of it (`lead`) is offered in Lessons first; the other half (`held`) waits until the list is released, so the
// two can be compared. Which half a kanji is in is a hash of the character with a pinned salt: Sumi's own rule since
// 2026-11-16 (sumi-kanji public/js/engine.js `leechArm`), copied here and held to the same vectors.

import { standardLeech } from './leech.js';
import { localDay } from './rollups.js';

export const HALF_SALT = 'sumi-leech-lead-2026-11-16';
const STALE_HOURS = 24;

/** FNV-1a over the UTF-8 bytes, then MurmurHash3's 32-bit finish. The same as Sumi's `armHash`. */
export function halfHash(text) {
  let h = 2166136261;
  for (const b of new TextEncoder().encode(text)) h = Math.imul(h ^ b, 16777619) >>> 0;
  h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b) >>> 0;
  h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35) >>> 0;
  return (h ^ (h >>> 16)) >>> 0;
}
export const halfOf = (char) => ((halfHash(`${HALF_SALT}:${char}`) & 1) === 1 ? 'lead' : 'held');

const meta = (db, key) => db.prepare('SELECT value FROM meta WHERE key = ?').pluck().get(key) ?? null;
const setMeta = (db, key, value) => db.prepare('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)').run(key, String(value));

/**
 * The kanji Sumi has taught, by its own rule read from its events: named by a sheet that finished teaching, or written
 * right in a check (the shape, first attempt). A kanji taught without either reaching the sink is not seen here.
 */
export function taughtInSumi(db) {
  const out = new Set();
  const lines = (kind) => db.prepare("SELECT line FROM events WHERE producer = 'sumi' AND kind = ?").pluck().iterate(kind);
  const each = (kind, fn) => {
    for (const line of lines(kind)) {
      let e;
      try { e = JSON.parse(line); } catch { continue; }
      if (e) fn(e);
    }
  };
  each('sheet', (e) => { if (e.taught === true && Array.isArray(e.chars)) for (const c of e.chars) out.add(c); });
  each('trial', (e) => { if (e.function === 'check' && e.correct === true && e.rewrite !== true && typeof e.char === 'string') out.add(e.char); });
  return out;
}

/**
 * Takes the list: every kanji passed, not burned and scoring 1 or more on the fork's leech score, at any stage.
 * Refused a second time, and refused on a WaniKani copy older than a day, since it cannot be taken again.
 * `other` is a second store Sumi has been writing to (a test sink's): a kanji taught there is marked as taught too.
 */
export function makeLeechList(db, { now = new Date(), other = null } = {}) {
  if (meta(db, 'leech_list_made_at')) throw new Error('the leech list is already made; it does not change');
  const synced = meta(db, 'wk_reference_synced_at');
  if (!synced || now.getTime() - Date.parse(synced) > STALE_HOURS * 36e5) {
    throw new Error(`WaniKani was last copied ${synced ?? 'never'}: sync it first, because the list is taken once`);
  }
  const rows = db.prepare(`SELECT s.characters, r.srs_stage, l.* FROM lifetime_ref l
    JOIN subject_ref s ON s.id = l.subject_id JOIN learnt_ref r ON r.subject_id = l.subject_id
    WHERE s.type = 'kanji' AND s.characters IS NOT NULL AND r.passed_at IS NOT NULL AND r.burned_at IS NULL`).all()
    .map((r) => ({ ...r, score: standardLeech(r) })).filter((r) => r.score >= 1);
  if (!rows.length) throw new Error('no leeches found, so no list was made');
  const taught = new Set([...taughtInSumi(db), ...(other ? taughtInSumi(other) : [])]);
  const put = db.prepare('INSERT INTO leech_list (char, subject_id, stage, score, half, taught_before) VALUES (?, ?, ?, ?, ?, ?)');
  db.transaction(() => {
    for (const r of rows) put.run(r.characters, r.subject_id, r.srs_stage, r.score, halfOf(r.characters), taught.has(r.characters) ? 1 : 0);
    setMeta(db, 'leech_list_made_at', now.toISOString());
  }).immediate();
  return leechListStatus(db);
}

/**
 * Takes another store's list as it stands (the live sink's, for a test sink), in place of any this one had, so that a
 * Sumi reading either is offered the same kanji.
 */
export function copyLeechList(db, from) {
  const made = meta(from, 'leech_list_made_at');
  if (!made) throw new Error('that store has no leech list to copy');
  const released = meta(from, 'leech_list_released_at');
  const put = db.prepare(`INSERT INTO leech_list (char, subject_id, stage, score, half, taught_before)
    VALUES (@char, @subject_id, @stage, @score, @half, @taught_before)`);
  db.transaction(() => {
    db.prepare('DELETE FROM leech_list').run();
    for (const r of from.prepare('SELECT * FROM leech_list').all()) put.run(r);
    setMeta(db, 'leech_list_made_at', made);
    if (released) setMeta(db, 'leech_list_released_at', released);
    else db.prepare("DELETE FROM meta WHERE key = 'leech_list_released_at'").run();
  }).immediate();
  return leechListStatus(db);
}

/** Ends the wait: from here the `held` half is offered like the other. The halves stay recorded. */
export function releaseLeechList(db, { now = new Date() } = {}) {
  if (!meta(db, 'leech_list_made_at')) throw new Error('there is no leech list to release');
  if (meta(db, 'leech_list_released_at')) throw new Error('the leech list is already released');
  setMeta(db, 'leech_list_released_at', now.toISOString());
  return leechListStatus(db);
}

/** Counts only: how many are in each half, and how many of each Sumi had taught when it was made and has now. */
export function leechListStatus(db) {
  const made = meta(db, 'leech_list_made_at');
  if (!made) return { made: null, released: null };
  const taught = taughtInSumi(db);
  const halves = { lead: { kanji: 0, taught_before: 0, taught_now: 0 }, held: { kanji: 0, taught_before: 0, taught_now: 0 } };
  for (const r of db.prepare('SELECT char, half, taught_before FROM leech_list').all()) {
    const h = halves[r.half];
    h.kanji += 1;
    h.taught_before += r.taught_before;
    if (r.taught_before || taught.has(r.char)) h.taught_now += 1;
  }
  return { made, released: meta(db, 'leech_list_released_at'), ...halves };
}

/** What the feed carries: null until the list is made. */
export function leechListPayload(db, tz) {
  const made = meta(db, 'leech_list_made_at');
  if (!made) return null;
  const released = meta(db, 'leech_list_released_at');
  const kanji = {};
  for (const r of db.prepare('SELECT char, score, half FROM leech_list ORDER BY subject_id').all()) {
    kanji[r.char] = { score: Math.round(r.score * 1000) / 1000, half: r.half };
  }
  return { made: localDay(made, tz), released: released ? localDay(released, tz) : null, kanji };
}

/** Moves whenever the payload can: the feed's cache key holds it. */
export const leechListKey = (db) => `${meta(db, 'leech_list_made_at') ?? ''}/${meta(db, 'leech_list_released_at') ?? ''}`;
