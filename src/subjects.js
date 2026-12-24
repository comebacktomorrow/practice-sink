// A writing's subject, named from its character where the producer could not name it.
//
// Sumi takes a kanji's WaniKani id from the WaniKani data the iPad keeps, which needs the token
// entered at that address. From 2026-10-20 to 2026-11-15 the address David wrote at had none, so
// about 2,000 trials and their sheets arrived with `target.subject_id` null and only `char`
// (japanese-apps docs/SUMI-ONE-SINK-PLAN.md). Layer 0 is never edited, so the id is filled where
// Layer 1 is built, by the rule MIGRATION-PLAN.md §3 set for converted writings: a character is
// shared across types (the kanji 罪 and the word 罪), so it is resolved only against kanji, and only
// when exactly one matches. A producer's own id is never replaced.

/** `char` to the ids of the kanji with that character (zero, one, or in principle more). */
export function kanjiResolver(db) {
  const byChar = new Map();
  for (const { id, characters } of db.prepare(
    "SELECT id, characters FROM subject_ref WHERE type = 'kanji' AND characters IS NOT NULL",
  ).all()) {
    byChar.set(characters, [...(byChar.get(characters) ?? []), id]);
  }
  return (char) => byChar.get(char) ?? [];
}

const named = (s) => Number.isInteger(s) && s > 0;
const one = (resolve, char) => {
  if (typeof char !== 'string' || char.length === 0) return null;
  const ids = resolve(char);
  return ids.length === 1 ? ids[0] : null;
};

/**
 * Whether an event could gain a subject from its characters: a trial whose target names a
 * character and no subject, or a sheet with a character but no subject in some position.
 */
export function lacksSubject(event) {
  if (event?.kind === 'trial') {
    const t = event.target;
    return t !== null && typeof t === 'object' && !named(t.subject_id) && typeof t.char === 'string' && t.char.length > 0;
  }
  if (event?.kind === 'sheet') {
    return Array.isArray(event.subject_ids) && Array.isArray(event.chars)
      && event.subject_ids.length === event.chars.length && event.subject_ids.some((s) => !named(s));
  }
  return false;
}

/**
 * The event as Layer 1 should read it: the same object when nothing can be named, otherwise a copy
 * with the target's subject (a trial) or the missing positions of `subject_ids` (a sheet) filled.
 * The stored line is not touched.
 */
export function withSubjects(event, resolve) {
  if (!lacksSubject(event)) return event;
  if (event.kind === 'trial') {
    const id = one(resolve, event.target.char);
    return id === null ? event : { ...event, target: { ...event.target, subject_id: id } };
  }
  let changed = false;
  const ids = event.subject_ids.map((s, i) => {
    if (named(s)) return s;
    const id = one(resolve, event.chars[i]);
    if (id === null) return s;
    changed = true;
    return id;
  });
  return changed ? { ...event, subject_ids: ids } : event;
}
