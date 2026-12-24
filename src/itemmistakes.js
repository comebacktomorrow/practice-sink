// One item's wrong answers by type, as the fork's History page shows them ("Mistakes by type";
// the fork's docs/ITEM-HISTORY.md, step 3, from Dave's decisions of 4 December). Each wrong answer
// has one type, on its side, the first of these that applies:
//
//   1. the item it was taken for (an account's item, else a single exact match, else the first item
//      the reading split names: model.js `resolve` with prov 'lab');
//   2. the account's route, when one was given (Typo, Forgot, Misremembered ...), as the fork words
//      it; but "Near miss" and "As labelled" defer to the kana diff in 5, which names the slip;
//   3. a reading of the item that this answer doesn't accept ("Other reading": a kanji's kun-yomi
//      typed for its on-yomi);
//   4. a reading of one of the item's own kanji, on its own ("Its own kanji");
//   5. a slip on the right reading, by the kana diff's first change (kanadiff.js; the fork's
//      KanaDiff and SystemLabel.shortName): Voicing, Length, Vowel, Consonant ...;
//   6. what the reading split says, when it names a source (readingsplit.js `splitName`: Looks alike,
//      Shares a kanji, Mixed readings ...). Only for an answer with no account: David's own word wins;
//   7. else "Near miss" when the account said so, else Unlabelled.
// 3 and 4 are exact matches, so they come before a slip, which is only near.
//
// A type counts once per encounter on its side (a retry with the same mistake is one), as `edges`
// counts mix-ups. Forgiven answers (an override) are not wrong and are left out by the caller, and so
// is the split of a one-character answer, usually a give-up. Shared with the fork through
// bin/item-vectors. v2 (2026-12-23): the reading split, in 1 and 6. A phone whose bundle has no split
// data sends none, which is v1.

import { diffAgainst, normalise } from './kanadiff.js';

export const RULES_VERSION = 'item_mistakes_v2';

/** The fork's names for an account's route (PostReviewSummary.swift `AccountWording.category`). */
export const ROUTE_NAMES = {
  misremembered: 'Misremembered it', typo: 'Typo', near_miss: 'Near miss', drew_a_blank: 'Forgot',
  something_else: 'Note', another_character: 'Another item',
};

/** Routes that defer to the kana diff: it says more than they do. */
const FALL_THROUGH = new Set(['as_labelled', 'near_miss']);

/** A slip's name from its first change, in SystemLabel.shortName's order. */
const SLIPS = [
  ['vowel_length', 'Length'], ['voicing', 'Voicing'], ['small_kana', 'Small kana'], ['yoon', 'Contraction'],
  ['same_sound', 'Spelling'], ['gemination', 'Small っ'], ['nasal', 'ん'], ['transposed', 'Swapped'],
  ['vowel_quality', 'Vowel'], ['consonant', 'Consonant'],
];

/**
 * The type of one wrong answer: `{ item }` for an item it was taken for, else `{ name }`.
 * w: { ax, typed, accepted: [readings], tgt, route, split }, `split` being `splitName`'s or null. readings: every reading of the item;
 * own: every reading of its own kanji (none for a kanji or a radical).
 */
export function mistakeType(w, { readings = [], own = [] } = {}) {
  if (w.tgt) return { item: w.tgt };
  // "As labelled" agrees with the label shown: the kana diff below says what it was.
  // "Near miss" says only that it was close: the kana diff below names the slip when it can.
  if (w.route && !FALL_THROUGH.has(w.route)) return { name: ROUTE_NAMES[w.route] ?? w.route };
  const left = { name: w.route === 'near_miss' ? ROUTE_NAMES.near_miss : 'Unlabelled' };
  if (w.ax !== 'reading') return left;
  const typed = normalise(w.typed ?? '');
  const accepted = (w.accepted ?? []).map(normalise);
  if (!accepted.includes(typed) && readings.map(normalise).includes(typed)) return { name: 'Other reading' };
  if (own.map(normalise).includes(typed)) return { name: 'Its own kanji' };
  const d = accepted.length ? diffAgainst(accepted, typed) : null;
  if (d?.near && d.edits.length) {
    if (d.edits.length > 2) return { name: 'Several sounds' };
    const labels = new Set(d.edits[0].labels ?? []);
    return { name: SLIPS.find(([l]) => labels.has(l))?.[1] ?? 'Other slip' };
  }
  if (w.split && !w.route) return { name: w.split };
  return left;
}

/**
 * Each side's types with their counts: most first, then items before names, then by id or name.
 * wrongs: [{ enc, ax, typed, accepted, tgt, route, split }]; context as `mistakeType`.
 */
export function mistakeTypes(wrongs, context) {
  const out = {};
  for (const ax of ['meaning', 'reading']) {
    const counts = new Map();
    const seen = new Set();
    for (const w of wrongs) {
      if (w.ax !== ax) continue;
      const t = mistakeType(w, context);
      const k = t.item ? `i${t.item}` : `n${t.name}`;
      if (w.enc) {
        if (seen.has(`${w.enc}|${k}`)) continue;
        seen.add(`${w.enc}|${k}`);
      }
      const c = counts.get(k) ?? { ...t, n: 0 };
      c.n += 1;
      counts.set(k, c);
    }
    out[ax] = [...counts.values()].sort((a, b) => b.n - a.n || (a.item ? 0 : 1) - (b.item ? 0 : 1)
      || (a.item ?? 0) - (b.item ?? 0) || ((a.name ?? '') < (b.name ?? '') ? -1 : (a.name ?? '') > (b.name ?? '') ? 1 : 0));
  }
  return out;
}
