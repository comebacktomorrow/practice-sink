// Layer 2: patterns across attempts. They read Layer 1's per-event records (`wrong_answer`,
// `account`) and reference data only, never `events` (BRIEF.md §4).
//
// - `repeats`: the same wrong answer to the same item in separate encounters, and whether the
//   accounts given for it agree. Accounts made on different days without being shown the earlier
//   one are the first measure of how reliable an account is (David, 2026-09-26: "not yet, we need
//   to validate more first", so nothing is shown on the phone).
// - `x1`: TAXONOMY.md X1, both axes of one encounter answered as the same other item. The item
//   itself was misread (非 answered ざい and "guilt": both are 罪's).
// - `verdicts`: the learner's Right/Wrong on the labels the summary showed, by where the label
//   came from. What the reading report's §7 and every threshold are to be checked against.

/** Answers of one character are usually a give-up (TAXONOMY.md §11b), so patterns skip them. */
const MIN_LENGTH = 2;

/** Characters for a subject id, with its type when another subject shares them (得 the kanji). */
function names(db) {
  const stmt = db.prepare(
    `SELECT s.characters, s.type,
            (SELECT COUNT(*) FROM subject_ref o WHERE o.characters = s.characters) > 1 AS shared
       FROM subject_ref s WHERE s.id = ?`,
  );
  const short = { kanji: 'kanji', vocabulary: 'word', kana_vocabulary: 'word', radical: 'radical' };
  const memo = new Map();
  return (id) => {
    if (!memo.has(id)) {
      const s = stmt.get(id);
      memo.set(id, !s || !s.characters ? `#${id}` : s.shared ? `${s.characters} (${short[s.type] ?? s.type})` : s.characters);
    }
    return memo.get(id);
  };
}

/**
 * One account in words: the chosen items, or the category, or null for a verdict alone. Choosing
 * the asked item itself was a search mistake the phone has prevented since 2026-09-24 (TAXONOMY.md
 * §11c), so it is marked, and such an account never counts towards agreement.
 */
function describe(account, name, asked) {
  const chosen = JSON.parse(account.chosen);
  if (chosen.length > 0) return chosen.map((id) => (id === asked ? `${name(id)} (itself)` : name(id))).join(', ');
  return account.route;
}

export function repeats(db, { since = '0000-00-00', minEncounters = 2 } = {}) {
  const name = names(db);
  const groups = db
    .prepare(
      `SELECT subject_id, axis, text, COUNT(DISTINCT encounter_id) AS encounters,
              MIN(day) AS first, MAX(day) AS last, GROUP_CONCAT(attempt_id) AS attempts
         FROM wrong_answer
        WHERE encounter_id IS NOT NULL AND length(text) >= ? AND day >= ?
        GROUP BY subject_id, axis, text
       HAVING encounters >= ?
        ORDER BY encounters DESC, last DESC, subject_id, axis, text`,
    )
    .all(MIN_LENGTH, since, minEncounters);
  // One account per attempt, the latest that says something: a reflection or an amendment made
  // after the review supersedes the in-review annotation of the same attempt, and the two are not
  // independent.
  const accountsOf = db.prepare(
    'SELECT kind, chosen, route FROM account WHERE attempt_id = ? ORDER BY ts DESC, event_id',
  );
  return groups.map((g) => {
    const accounts = g.attempts
      .split(',')
      .map((id) => accountsOf.all(id)
        .map((a) => ({ kind: a.kind, said: describe(a, name, g.subject_id) }))
        .find((a) => a.said))
      .filter(Boolean);
    const counted = accounts.filter((a) => !a.said.includes('(itself)'));
    const said = new Set(counted.map((a) => a.said));
    return {
      subject_id: g.subject_id, characters: name(g.subject_id), axis: g.axis, text: g.text,
      encounters: g.encounters, first: g.first, last: g.last, accounts,
      // Only meaningful with two or more: the same account each time, or not.
      agree: counted.length < 2 ? null : said.size === 1,
    };
  });
}

export function x1(db, terrain, { since = '0000-00-00' } = {}) {
  const name = names(db);
  const encounters = db
    .prepare(
      `SELECT encounter_id, subject_id, MIN(day) AS day FROM wrong_answer
        WHERE encounter_id IS NOT NULL AND day >= ? AND length(text) >= ?
        GROUP BY encounter_id, subject_id
       HAVING COUNT(DISTINCT axis) = 2
        ORDER BY day, encounter_id`,
    )
    .all(since, MIN_LENGTH);
  const texts = db.prepare(
    'SELECT DISTINCT axis, text FROM wrong_answer WHERE encounter_id = ? AND length(text) >= ?',
  );
  const byMeaning = terrain.db.prepare(
    'SELECT DISTINCT subject FROM subject_meaning WHERE normalized = ? AND accepted = 1',
  ).pluck();
  // Any reading the other item has, accepted or not: typing it is the sign that item was read.
  const byReading = terrain.db.prepare('SELECT DISTINCT subject FROM subject_reading WHERE hiragana = ?').pluck();
  const learntRef = new Set(db.prepare('SELECT subject_id FROM learnt_ref').pluck().all());
  const answeredBy = db.prepare('SELECT 1 FROM answer_day WHERE subject_id = ? AND day <= ? LIMIT 1').pluck();
  const learnt = (id, day) => learntRef.has(id) || answeredBy.get(id, day) === 1;
  const accountsOf = db.prepare(
    `SELECT a.kind, a.chosen, a.route FROM account a JOIN wrong_answer w ON w.attempt_id = a.attempt_id
      WHERE w.encounter_id = ? ORDER BY a.ts, a.event_id`,
  );

  const found = [];
  for (const e of encounters) {
    const rows = texts.all(e.encounter_id, MIN_LENGTH);
    const meanings = rows.filter((r) => r.axis === 'meaning').map((r) => r.text);
    const readings = rows.filter((r) => r.axis === 'reading').map((r) => r.text);
    const items = new Map();
    for (const m of meanings) {
      const takes = new Set(byMeaning.all(m));
      for (const r of readings) {
        for (const id of byReading.all(r)) {
          if (id === e.subject_id || !takes.has(id) || !learnt(id, e.day)) continue;
          const hit = items.get(id) ?? { meanings: new Set(), readings: new Set() };
          hit.meanings.add(m);
          hit.readings.add(r);
          items.set(id, hit);
        }
      }
    }
    if (items.size === 0) continue;
    found.push({
      day: e.day, encounter_id: e.encounter_id, subject_id: e.subject_id, characters: name(e.subject_id),
      as: [...items].map(([id, h]) => ({
        subject_id: id, characters: name(id), meanings: [...h.meanings], readings: [...h.readings],
      })),
      accounts: accountsOf.all(e.encounter_id).map((a) => describe(a, name, e.subject_id)).filter(Boolean),
    });
  }
  return { encounters: encounters.length, found };
}

export function verdicts(db, { since = '0000-00-00' } = {}) {
  const name = names(db);
  const rows = db
    .prepare(
      `SELECT a.day, a.label_source, a.label_version, a.label_text, a.verdict,
              w.subject_id, w.axis, w.text
         FROM account a LEFT JOIN wrong_answer w ON w.attempt_id = a.attempt_id
        WHERE a.kind = 'reflection' AND a.verdict IS NOT NULL AND a.day >= ?
          -- One verdict per attempt, the latest: a second reflection on the same attempt
          -- (2026-09-27: 混ざる, twice in five seconds) replaces the first, it does not add to it.
          AND NOT EXISTS (SELECT 1 FROM account b WHERE b.attempt_id = a.attempt_id
                            AND b.kind = 'reflection' AND b.verdict IS NOT NULL
                            AND (b.ts > a.ts OR (b.ts = a.ts AND b.event_id > a.event_id)))
        ORDER BY a.ts, a.event_id`,
    )
    .all(since)
    .map((r) => ({ ...r, characters: r.subject_id ? name(r.subject_id) : null }));
  const counts = new Map();
  for (const r of rows) {
    const key = `${r.label_source ?? 'unknown'} ${r.axis ?? '?'}`;
    const c = counts.get(key) ?? { agree: 0, disagree: 0 };
    c[r.verdict] += 1;
    counts.set(key, c);
  }
  return { rows, counts: [...counts].sort(([a], [b]) => a.localeCompare(b)) };
}
