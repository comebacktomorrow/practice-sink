// One item's health vector (bin/health-vectors, test/fixtures/item-health.json) run through the
// page's own health.js: the smallest model that `healthOf` reads, built from the case.
// The average wrong rates' vector (test/fixtures/wrong-rates.json) is here too.

import { healthOf } from '../web/landscape/lib/health.js';
import { enhancedLeech, standardLeech } from './leech.js';
import { bandOf, expectedWrong, wrongRates } from './wrongrates.js';

const ID = 1;
const places = (x, d) => (x === null ? null : Math.round(x * 10 ** d) / 10 ** d);

/** What health.js makes of a case's inputs: {grade, enhanced, standard, active}. */
export function healthCase({ item, answers, stages, last_day: lastDay }) {
  // The scores to three places, as the payload carries them (landscape.js `lk`, `lx`).
  const score = (f) => (item.statistics ? places(f(item.statistics), 3) : null);
  // The lifetime counts as the payload carries them (`life`: [wrong, total] per side answered);
  // none for hidden statistics or none at all.
  const s = item.statistics;
  const life = s && !s.hidden ? Object.fromEntries(['meaning', 'reading']
    .filter((ax) => !(ax === 'reading' && ['radical', 'kana_vocabulary'].includes(item.type)))
    .map((ax) => [ax, [s[`${ax}_incorrect`], s[`${ax}_incorrect`] + s[`${ax}_correct`]]])
    .filter(([, [, n]]) => n > 0)) : undefined;
  const it = {
    t: item.type ?? 'kanji', st: item.srs_stage, pa: item.passed ? 'passed' : undefined, bu: item.burned ? 'burned' : undefined,
    lk: score(standardLeech) ?? undefined, lx: score(enhancedLeech) ?? undefined, life,
  };
  const M = {
    days: [lastDay], learnt: new Set([ID]), item: (id) => (id === ID ? it : null), stages: { [ID]: stages }, encStage: {},
    answers: answers.map((a) => ({ day: a.day, s: ID, ax: a.axis, ctx: a.context, o: a.outcome, n: a.n })),
  };
  const h = healthOf(M, ID);
  return { grade: h.grade, enhanced: h.enhanced, standard: h.standard, active: places(h.active, 6) };
}

/** The rates of a list of items ({id, type, level, learnt, hidden, meaning, reading: [wrong, right]}), and each item's own average. */
export function ratesCase(items) {
  const subject = new Map(items.map((i) => [i.id, { type: i.type, level: i.level }]));
  const learnt = new Set(items.filter((i) => i.learnt).map((i) => i.id));
  const lifetime = items.map((i) => ({
    subject_id: i.id, hidden: i.hidden ? 1 : 0,
    meaning_incorrect: i.meaning[0], meaning_correct: i.meaning[1], reading_incorrect: i.reading[0], reading_correct: i.reading[1],
  }));
  const rates = wrongRates(lifetime, { subject, has: (id) => learnt.has(id) });
  const expected = items.map((i) => ({ id: i.id, ...Object.fromEntries(['meaning', 'reading'].map((axis) => {
    const g = rates.find((r) => r.axis === axis && r.type === i.type && r.band === bandOf(i.level));
    const total = i[axis][0] + i[axis][1];
    return [axis, g && total > 0 ? expectedWrong(total, g) : null];
  })) }));
  return { rates, expected };
}
