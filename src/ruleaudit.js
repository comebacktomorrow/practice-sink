// The rule audit of item accounts (japanese-apps docs/DECISIONS-AND-OPEN-QUESTIONS.md D32, from
// the second-opinion review of 2026-11-15, finding 3 and recommendation 1). An account is flagged
// when what David typed is exactly an accepted answer of another learnt item and the item his
// account names is not one of those items. Every correction the model's second opinion had found
// with thinking off had that shape; the rule needs no model, so it runs in the batch report on the
// NAS. For the next three batches both run, and BATCHES.md records which produced a correction; if
// every correction was also a flag, the model stops running after every batch (D32).
//
// - Both axes. Meaning: the accepted English, case and spacing ignored, and a leading "to" ignored
//   on both sides (挙がる "to raise" accounted 挙 "raise" is not flagged). Reading: an accepted
//   reading, katakana folded to hiragana, and only when the answer is three morae or more: shorter
//   ones collide with some learnt item by chance (TAXONOMY §10.1: じょう, だん, さい).
// - The account read is the one the second opinion reads (opinion.js): the in-review account if
//   there is one, otherwise the first; only accounts that name an item, and not one-character
//   answers (a give-up).
// - Items are compared by characters, as the second opinion compares them: the kanji 罪 and the
//   word 罪 are the same answer here.
// - Learnt as the confusion rules take it (landscape.js `learntOf`): started on WaniKani, or
//   answered, by that local day; never the asked item itself.

import { learntOf } from './landscape.js';
import { normalise, parse } from './kanadiff.js';

/** Fewer morae than this and a reading is not audited. */
export const READING_FLOOR = 3;

/** A meaning as the rule compares it: lower case, single spaces, without a leading "to". */
export const meaningKey = (text) => String(text).trim().toLowerCase().replace(/\s+/g, ' ').replace(/^to /, '');

/** Whether a reading answer is long enough to audit. */
export const longEnough = (typed) => parse(typed).length >= READING_FLOOR;

/**
 * The flagged item accounts among the wrong answers in [since, until]. `terrain` is the Terrain
 * from readingsplit.js (its `db` is read). Returns `{ checked, flags }`: `checked` counts the item
 * accounts the rule looked at (those with an exact owner or not), and each flag names the attempt,
 * what was typed, the items the account named and the learnt items that own the answer.
 */
export function ruleAudit(db, terrain, { since, until = '9999', tz = 'Australia/Brisbane' }) {
  const t = terrain.db;
  const { learntDay } = learntOf(db, tz);
  const characters = new Map(t.prepare('SELECT id, characters FROM subject').all().map((r) => [r.id, r.characters]));
  const byMeaning = new Map();
  for (const r of t.prepare('SELECT subject, meaning FROM subject_meaning WHERE accepted = 1').all()) {
    const k = meaningKey(r.meaning);
    byMeaning.set(k, [...(byMeaning.get(k) ?? []), r.subject]);
  }
  const byReading = new Map();
  for (const r of t.prepare('SELECT subject, hiragana FROM subject_reading WHERE accepted = 1').all()) {
    byReading.set(r.hiragana, [...(byReading.get(r.hiragana) ?? []), r.subject]);
  }

  const rows = db.prepare(
    `SELECT w.attempt_id, w.day, w.subject_id, w.axis, w.text, e.ts
       FROM wrong_answer w JOIN events e ON e.id = w.attempt_id
      WHERE e.ts >= ? AND e.ts <= ? ORDER BY e.ts`,
  ).all(since, until);
  const accountsOf = db.prepare('SELECT kind, chosen FROM account WHERE attempt_id = ? ORDER BY ts, event_id');

  let checked = 0;
  const flags = [];
  for (const w of rows) {
    const all = accountsOf.all(w.attempt_id);
    const first = all.find((a) => a.kind === 'annotation') ?? all[0];
    const named = first ? JSON.parse(first.chosen) : [];
    if (named.length === 0 || [...w.text].length <= 1) continue;
    checked += 1;
    let owners;
    if (w.axis === 'reading') {
      const typed = normalise(w.text);
      owners = longEnough(typed) ? byReading.get(typed) ?? [] : [];
    } else {
      owners = byMeaning.get(meaningKey(w.text)) ?? [];
    }
    owners = [...new Set(owners)].filter((id) => id !== w.subject_id && learntDay.has(id) && learntDay.get(id) <= w.day);
    if (owners.length === 0) continue;
    const ownerCharacters = new Set(owners.map((id) => characters.get(id)));
    if (named.some((id) => ownerCharacters.has(characters.get(id)))) continue;
    flags.push({ attempt_id: w.attempt_id, ts: w.ts, subject_id: w.subject_id, axis: w.axis, typed: w.text,
      named, owners: owners.sort((a, b) => a - b) });
  }
  return { checked, flags };
}
