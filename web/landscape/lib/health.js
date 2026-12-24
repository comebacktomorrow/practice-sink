// An item's health (docs/proposals/LEECH-SCORE.md §2): the enhanced leech score says whether the
// item fails chronically over its whole history (established), the active score whether it fails
// now (its recent mistakes, each worn down by the correct reviews since, as the arrows' SRS pace
// wears them). Between them, four grades:
//
//   established and active    leech
//   established, quiet now    dormant
//   active only               slipping
//   neither                   healthy
//
// The names are D70's (2026-12-22; they were chronic leech, recovering leech and new trouble).
// The keys stay as they were: the shared vectors and the fork's ItemHealth.swift use them.
//
// "Established" is the enhanced score at 1 or more with the item passed and not burned (the fork's
// leech list, by the enhanced score); "active" is 0.5 or more (a display threshold, not tested).
// The standard score (the fork's own) is carried beside it, so the two lists can be compared.
//
// Too early (item_health_v2, Dave 2026-12-22): a passed item with fewer than 10 answers on any side
// it has, by WaniKani's lifetime counts (the ones the card's bars and the phone's split bar use), is
// not graded: `too_early`, outside the four grades and with no colour. Meaning and reading count
// for kanji and words; meaning only for radicals and kana-only words. An item with no lifetime
// counts at all (hidden statistics) is graded as before.

import { weigher } from './weather.js';

export const ACTIVE = 0.5;
export const MIN_ANSWERS = 10;
export const TOO_EARLY = 'too_early';
export const GRADES = {
  chronic: { label: 'Leech', short: 'leech', rank: 3 },
  recovering: { label: 'Dormant', short: 'dormant', rank: 2 },
  trouble: { label: 'Slipping', short: 'slipping', rank: 1 },
  healthy: { label: 'Healthy', short: 'healthy', rank: 0 },
};
/** Not a grade: below healthy in any order, and never coloured. */
export const UNGRADED = { [TOO_EARLY]: { label: 'Too early', short: 'too early', rank: -1 } };
/** A grade's or `too_early`'s label, short name and rank. */
export const gradeInfo = (g) => GRADES[g] ?? UNGRADED[g];
/** One of the four grades, as against too early. */
export const isGraded = (g) => g in GRADES;

const NO_READING = ['radical', 'kana_vocabulary'];

/** Too few answers on a side the item has to grade it from; false with no lifetime counts. */
export function tooEarly(it) {
  if (!it.pa || it.bu || !it.life) return false;
  const sides = NO_READING.includes(it.t) ? ['meaning'] : ['meaning', 'reading'];
  return sides.some((ax) => (it.life[ax]?.[1] ?? 0) < MIN_ANSWERS);
}

const cache = new WeakMap();

/** Every learnt item's health, at the last day of the capture; computed once per model. */
function all(M) {
  if (cache.has(M)) return cache.get(M);
  const w = weigher(M, { win: 'srs', playhead: M.days.at(-1) ?? '', fall: 'leech', fade: '1' });
  const active = new Map();
  for (const a of M.answers) {
    if (a.ctx !== 'normal' || a.o !== 'wrong') continue;
    active.set(a.s, (active.get(a.s) ?? 0) + w.wrong(a.day, a.s, a.ax) * a.n);
  }
  const out = new Map();
  for (const id of M.learnt) {
    const it = M.item(id);
    if (!it) continue;
    const listed = (x) => Number.isFinite(x) && x >= 1 && Boolean(it.pa) && !it.bu;
    const act = active.get(id) ?? 0;
    const established = listed(it.lx);
    const grade = tooEarly(it) ? TOO_EARLY
      : established && act >= ACTIVE ? 'chronic' : established ? 'recovering' : act >= ACTIVE ? 'trouble' : 'healthy';
    out.set(id, {
      grade, active: act, standard: it.lk ?? null, enhanced: it.lx ?? null,
      standardListed: listed(it.lk), enhancedListed: established,
    });
  }
  cache.set(M, out);
  return out;
}

/** One item's health, or null for an item not learnt. */
export const healthOf = (M, id) => all(M).get(id) ?? null;

/** Every learnt item's health, as [id, health]. */
export const healthAll = (M) => [...all(M)];
