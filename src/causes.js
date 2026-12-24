// `report causes`: what history alone says caused each wrong answer, so the phone need ask nothing
// more (japanese-apps mistake-model review, 2026-11-21; TAXONOMY.md §6a). Two signals, both from
// Layer 1 (`wrong_answer`, `account`) and the terrain, never `events`:
//
// - **held** (TAXONOMY.md I2): the same wrong answer to the same item and axis in two or more
//   encounters. A wrong answer given twice was believed, not slipped: in the 2026-11-20 snapshot,
//   69% of reading Near Misses were held, against 12% of Typos.
// - **habit** (TAXONOMY.md T1–T5): one kind of change, as the reading split names it (rendaku added,
//   voicing dropped, another reading of the kanji ...), on three or more different words. A habit
//   is a pattern across items, where a held answer is one item's.
//
// Neither is shown on the phone, and neither counts towards strength: they are mechanism evidence
// (EVIDENCE-AND-FEEDBACK-SPEC.md §2.3), for the reports and for choosing what to practise.

import { parse } from './kanadiff.js';
import { splitLabel } from './readingsplit.js';

/** One-character answers are usually a give-up (TAXONOMY.md §5), as in patterns.js. */
const MIN_LENGTH = 2;
/** A habit needs this many different words: two can share a kind by chance. */
export const HABIT_MIN_WORDS = 3;

const VOICED = new Set([...'がぎぐげござじずぜぞだぢづでどばびぶべぼぱぴぷぺぽゔ']);
const countOf = (s, set) => [...(s ?? '')].filter((c) => set.has(c)).length;
const voicedCount = (s) => countOf(s, VOICED);
// The reading split's sound changes (READING-SPLIT.md §3.2), by the kana that mark them.
const SOUND_CHANGE_MARKS = { rendaku: VOICED, handakuten: new Set([...'ぱぴぷぺぽ']), sokuon: new Set(['っ']) };
const SOUND_CHANGE_NAME = { rendaku: 'rendaku', handakuten: 'handakuten', sokuon: 'small っ' };

/**
 * The kinds of change one reading split label names, piece by piece: what a habit is counted over.
 * Whole-answer matches (another item's reading, R15) are about one pair of items, not a kind of
 * change, so they name none.
 */
export function changeKinds(label) {
  if (!label) return [];
  if (label.class === 'R12') return ['read kanji by kanji (R12)'];
  const kinds = [];
  for (const p of label.pieces ?? []) {
    if (p.source === 'sound_change') {
      // Missed when the typed kana has fewer of the change's marks than the word's (誕生 たんしょう:
      // rendaku missed), added when it has more (倒産 とざん: rendaku added).
      for (const c of p.changes ?? []) {
        const marks = SOUND_CHANGE_MARKS[c];
        if (!marks) continue;
        const d = countOf(p.typed, marks) - countOf(p.kana, marks);
        kinds.push(`${SOUND_CHANGE_NAME[c]} ${d < 0 ? 'missed' : 'added'}`);
      }
    } else if (p.source === 'other_reading') {
      kinds.push(p.class === 'R9' ? 'on and kun swapped (R9)' : 'another reading of the kanji (R10)');
    } else if (p.source === 'partner') {
      kinds.push("a partner's reading (R19)");
    } else if (p.source === 'blend') {
      kinds.push('two readings blended (R17)');
    } else if (p.source === 'shape') {
      for (const l of new Set(p.labels ?? [])) {
        if (l === 'voicing') {
          const d = voicedCount(p.typed) - voicedCount(p.kana);
          kinds.push(d > 0 ? 'voicing added' : d < 0 ? 'voicing dropped' : 'voicing swapped');
        } else if (l === 'vowel_length') {
          kinds.push(parse(p.typed).length < parse(p.kana).length ? 'vowel shortened' : 'vowel lengthened');
        } else if (l !== 'dropped_mora' && l !== 'added_mora' && l !== 'different') {
          kinds.push(l.replace('_', ' '));
        }
      }
    }
  }
  return [...new Set(kinds)];
}

/** The latest account of an attempt that says something, in the words the reports use. */
function accountOf(stmt, attemptId) {
  for (const a of stmt.all(attemptId)) {
    const chosen = JSON.parse(a.chosen);
    if (chosen.length > 0) return 'another item';
    const route = a.route ? a.route.split(',') : [];
    if (route.includes('typo')) return 'Typo';
    if (route.includes('near_miss')) return 'Near Miss';
    if (route.includes('drew_a_blank')) return 'Forgot';
    if (route.includes('something_else')) return 'Note';
    if (route.length > 0) return route.join(',');
  }
  return 'no account';
}

/**
 * Every wrong answer since `since` (and before `until`), with its account and its causes, plus the
 * held share by account and the habits. `terrain` may be null: then readings get no kinds and no
 * habit is found, and held still is. `labelOf` (tests) replaces the reading split.
 */
export function causes(db, terrain, { since = '0000-00-00', until = '9999', labelOf = null } = {}) {
  const answers = db
    .prepare(
      `SELECT attempt_id, day, subject_id, axis, text, encounter_id FROM wrong_answer
        WHERE length(text) >= ? AND day >= ? AND day < ? ORDER BY day, attempt_id`,
    )
    .all(MIN_LENGTH, since, until);
  // Held is judged over the whole history: a wrong answer first given before `since` and given
  // again after it is held.
  const encountersOf = db.prepare(
    `SELECT COUNT(DISTINCT encounter_id) FROM wrong_answer
      WHERE subject_id = ? AND axis = ? AND text = ? AND encounter_id IS NOT NULL`,
  ).pluck();
  const accounts = db.prepare('SELECT chosen, route FROM account WHERE attempt_id = ? ORDER BY ts DESC, event_id');
  const names = db.prepare('SELECT characters FROM subject_ref WHERE id = ?').pluck();
  const name = (id) => names.get(id) ?? `#${id}`;
  // Learnt, as `report x1` takes it: what the cache recorded, or anything answered by that day.
  const learntRef = db.prepare('SELECT subject_id FROM learnt_ref').pluck().all();
  const learnt = learntRef.length > 0 ? learntRef : null;

  const rows = answers.map((a) => {
    const held = encountersOf.get(a.subject_id, a.axis, a.text) >= 2;
    let kinds = [];
    if ((terrain || labelOf) && a.axis === 'reading') {
      try {
        kinds = changeKinds(labelOf ? labelOf(a) : splitLabel(terrain, { asked: a.subject_id, typed: a.text, learnt }));
      } catch {
        kinds = [];
      }
    }
    return { ...a, characters: name(a.subject_id), account: accountOf(accounts, a.attempt_id), held, kinds };
  });

  const byKind = new Map();
  for (const r of rows) {
    for (const k of r.kinds) {
      const h = byKind.get(k) ?? { kind: k, words: new Set(), answers: [], accounts: {} };
      h.words.add(r.subject_id);
      h.answers.push(r);
      h.accounts[r.account] = (h.accounts[r.account] ?? 0) + 1;
      byKind.set(k, h);
    }
  }
  const habits = [...byKind.values()]
    .filter((h) => h.words.size >= HABIT_MIN_WORDS)
    .sort((x, y) => y.words.size - x.words.size || y.answers.length - x.answers.length || (x.kind < y.kind ? -1 : 1))
    .map((h) => ({
      kind: h.kind, words: h.words.size, answers: h.answers.length, accounts: h.accounts,
      examples: [...new Map(h.answers.map((r) => [r.subject_id, `${r.characters} ${r.text}`])).values()].slice(0, 6),
    }));
  const habitKinds = new Set(habits.map((h) => h.kind));
  for (const r of rows) r.habits = r.kinds.filter((k) => habitKinds.has(k));

  const byAccount = {};
  for (const r of rows) {
    const b = (byAccount[r.account] ??= { answers: 0, held: 0, habit: 0 });
    b.answers++;
    if (r.held) b.held++;
    if (r.habits.length > 0) b.habit++;
  }
  return { since, until, terrain: terrain ? terrain.version : null, rows, byAccount, habits };
}
