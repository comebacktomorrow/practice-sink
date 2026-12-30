// The read API (docs/ARCHITECTURE.md, "Addresses for other programs"; docs/proposals/SUMI-FEED.md): the payloads that leave the
// sink for another reader. Pure functions over Layer 1, the reference tables and, where a payload
// needs it, the terrain. A new reader is a new payload here, never a query of its own.
//
// Versioned payloads (a change to one is a new version, with golden vectors in test/fixtures/):
// - `sumiFeed`: `sumi-feed` version 2, for Sumi's library (SUMI-FEED.md §2).
//
// The landscape's own payloads (landscape.js: atlas, learner, statistics) are internal and
// unversioned: the landscape ships with the sink, so they change in the same commit.

import { createHash } from 'node:crypto';
import { accountsOf, exactMatcher, forgivenOf, learntOf } from './landscape.js';
import { standardLeech } from './leech.js';
import { leechListKey, leechListPayload } from './leechlist.js';
import { localDay } from './rollups.js';

export const SUMI_FEED = { api: 'sumi-feed', version: 2 };
export const SUMI_FEED_HORIZON = 90;

const round = (x, d) => Math.round(x * 10 ** d) / 10 ** d;

/** A local day, `days` before `day` (both YYYY-MM-DD). */
function daysBefore(day, days) {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}

/** Accounts that say no other item was involved: their answers make no `match` pairs. */
const NAMES_NO_ITEM = new Set(['drew_a_blank', 'near_miss']);

/** An answer's context as the feed names it: a lesson quiz (first answer, retry or primed) or a review. */
const contextOf = (context) => (context.startsWith('lesson_quiz') ? 'lesson' : 'review');

/**
 * The Sumi feed: per kanji, what selection needs and nothing that scores (practice-data.md §1a).
 * Sumi derives its lists (leeches, recent mistakes, recently learnt) from it, under its own
 * settings, so the feed carries dated evidence rather than finished lists. The one exception is `leeches`, the
 * list of leeches Sumi teaches from (leechlist.js): taken once and fixed, null until it is made.
 *
 * Per kanji (keyed by its character), when learnt or answered wrong within the horizon:
 * - `id`, `lv`: WaniKani subject id and level;
 * - `st`, `learnt`, `passed`, `burned`: SRS stage, the local days it was started and first passed,
 *   whether it is burned (learnt_ref);
 * - `leech`: the fork's score (leech.js standardLeech), where there is one;
 * - `wrong`: [day, axis, context, count] for each local day in the horizon with a wrong answer,
 *   newest first; forgiven answers left out;
 * - `pairs`: [{ id, c, t, ax, dir, by, days }]: each subject it was answered as (`dir: "as"`) or
 *   that was answered as it (`"for"`), with the axis, provenance (`acc` named in an account,
 *   `match` the typed text is exactly its answer, unless the latest account is Forgot or Near Miss
 *   with nothing chosen) and the days, newest first.
 *
 * Never in it: typed text, accounts, sessions, lifetime counts, residuals, terrain neighbours.
 * `terrain` may be null: then there is no `match` provenance.
 */
export function sumiFeed(db, terrain, { now = new Date(), horizon = SUMI_FEED_HORIZON } = {}) {
  const one = (sql) => db.prepare(sql).pluck().get() ?? null;
  const tz = one("SELECT value FROM meta WHERE key = 'tz'");
  const today = localDay(now.toISOString(), tz);
  const since = daysBefore(today, horizon - 1);

  // Characters, type and level: WaniKani's reference list, else the terrain's.
  const subject = new Map();
  if (terrain) for (const r of terrain.db.prepare('SELECT id, type, level, characters FROM subject').all()) subject.set(r.id, r);
  for (const r of db.prepare('SELECT id, type, level, characters FROM subject_ref').all()) {
    subject.set(r.id, { ...subject.get(r.id), ...Object.fromEntries(Object.entries(r).filter(([, v]) => v !== null)) });
  }
  const isKanji = (id) => subject.get(id)?.type === 'kanji' && Boolean(subject.get(id)?.characters);
  const known = (id) => subject.has(id);
  const typeLetter = (id) => ({ radical: 'r', kanji: 'k', vocabulary: 'w', kana_vocabulary: 'w' })[subject.get(id)?.type] ?? null;

  const { started, learntDay } = learntOf(db, tz);
  const lifetime = new Map(db.prepare('SELECT * FROM lifetime_ref').all().map((r) => [r.subject_id, r]));

  const kanji = new Map();
  const entry = (id) => {
    if (!kanji.has(id)) {
      const s = subject.get(id);
      const r = started.get(id);
      const life = lifetime.get(id);
      const leech = life ? standardLeech(life) : null;
      kanji.set(id, {
        id, lv: s.level,
        ...(Number.isInteger(r?.srs_stage) ? { st: r.srs_stage } : {}),
        ...(learntDay.has(id) && r ? { learnt: learntDay.get(id) } : {}),
        ...(r?.passed_at ? { passed: localDay(r.passed_at, tz) } : {}),
        ...(r?.burned_at ? { burned: true } : {}),
        ...(leech !== null ? { leech: round(leech, 3) } : {}),
        wrong: new Map(),
        pairs: new Map(),
      });
    }
    return kanji.get(id);
  };
  for (const id of started.keys()) if (isKanji(id)) entry(id);

  // ---- Wrong answers in the horizon, and the pairs they make -------------------------------------
  const forgiven = forgivenOf(db);
  const { latestAccount } = accountsOf(db);
  const matchesOf = terrain ? exactMatcher(terrain, { learntDay, want: known }) : () => [];
  const pair = (owner, other, ax, dir, by, day) => {
    if (!isKanji(owner)) return;
    const k = `${other}|${ax}|${dir}`;
    const p = entry(owner).pairs.get(k) ?? { id: other, c: subject.get(other)?.characters ?? null, t: typeLetter(other),
      ax, dir, by: new Set(), days: new Set() };
    p.by.add(by);
    p.days.add(day);
    entry(owner).pairs.set(k, p);
  };
  const wrongs = db.prepare(`SELECT attempt_id, day, subject_id, axis, context, text FROM wrong_answer
    WHERE day >= ? AND day <= ? ORDER BY day, attempt_id`).all(since, today);
  for (const w of wrongs) {
    if (forgiven.has(w.attempt_id) || !known(w.subject_id)) continue;
    if (isKanji(w.subject_id)) {
      const k = `${w.day}|${w.axis}|${contextOf(w.context)}`;
      const map = entry(w.subject_id).wrong;
      map.set(k, (map.get(k) ?? 0) + 1);
    }
    const acc = latestAccount.get(w.attempt_id);
    const named = acc ? acc.chosen.filter((id) => id !== w.subject_id && known(id)) : [];
    // A Forgot's typed text is a guess and a Near Miss had the right item (pair screen v2.2,
    // japanese-apps PAIR-SCREEN-SPEC §9): an item their text happens to match is not a pair.
    const guessed = acc && acc.chosen.length === 0 && NAMES_NO_ITEM.has(acc.route);
    for (const [by, ids] of [['acc', named], ['match', guessed ? [] : matchesOf(w)]]) {
      for (const other of ids) {
        pair(w.subject_id, other, w.axis, 'as', by, w.day);
        pair(other, w.subject_id, w.axis, 'for', by, w.day);
      }
    }
  }

  // ---- Out: plain JSON, in a stable order --------------------------------------------------------
  const newestFirst = (a, b) => (a < b ? 1 : a > b ? -1 : 0);
  const out = {};
  for (const id of [...kanji.keys()].sort((a, b) => a - b)) {
    const e = kanji.get(id);
    const wrong = [...e.wrong].map(([k, n]) => [...k.split('|'), n])
      .sort((a, b) => newestFirst(a[0], b[0]) || a[1].localeCompare(b[1]) || a[2].localeCompare(b[2]));
    const pairs = [...e.pairs.values()]
      .map((p) => ({ ...p, by: [...p.by].sort(), days: [...p.days].sort(newestFirst) }))
      .sort((a, b) => newestFirst(a.days[0], b.days[0]) || a.id - b.id || a.ax.localeCompare(b.ax) || a.dir.localeCompare(b.dir));
    out[subject.get(id).characters] = { ...e, wrong, pairs };
  }
  return {
    ...SUMI_FEED,
    computed: now.toISOString(), tz, today, horizon,
    terrain: terrain?.version ?? null,
    leeches: leechListPayload(db, tz),
    kanji: out,
  };
}

/**
 * The feed as the receiver serves it: `() => { etag, text }`, computed again only when the inputs
 * (the last import, the last WaniKani sync, the rollups' schema, the reference counts, the leech list, the terrain)
 * or the local day move. It runs on the receiver's thread: it reads only the horizon's wrong
 * answers and the reference rows, which is small beside the landscape's work.
 */
export function createSumiFeed({ db, terrain, now = () => new Date() }) {
  let cache = null;
  return () => {
    const at = now();
    const one = (sql) => db.prepare(sql).pluck().get() ?? null;
    const tz = one("SELECT value FROM meta WHERE key = 'tz'");
    const key = [
      SUMI_FEED.version, terrain?.version ?? '', localDay(at.toISOString(), tz),
      one('SELECT MAX(run_at) FROM imports'), one("SELECT value FROM meta WHERE key = 'wk_reference_synced_at'"),
      one("SELECT value FROM meta WHERE key = 'rollups_schema'"),
      one('SELECT COUNT(*) FROM learnt_ref'), one('SELECT COUNT(*) FROM lifetime_ref'),
      leechListKey(db),
    ].join('|');
    if (cache?.key !== key) {
      const text = JSON.stringify(sumiFeed(db, terrain, { now: at }));
      cache = { key, text, etag: `"${createHash('sha256').update(text).digest('hex').slice(0, 32)}"` };
    }
    return { etag: cache.etag, text: cache.text };
  };
}
