// Leech scores, the standard and the enhanced (docs/proposals/LEECH-SCORE.md), and the statistics
// of their pre-registered comparison (bin/leech-test).
//
// - **standard**: the fork's rule (tsurukame LocalCachingClient.getAllLeechAssignments, from the
//   WaniKani community's leech formula): the worse axis's incorrect count over the worse axis's
//   current streak to the power 1.5, the two "worse" axes chosen separately.
// - **enhanced**: each axis scored on its own (its incorrect over its own streak^1.5), the item's
//   score the worse axis's; and a single slip after a long run softened: the streak used is the
//   current one or a quarter of the axis's best, whichever is longer.
// Both over the axes the item has been asked on (a radical has no reading), from WaniKani's
// review statistics (the sink's lifetime_ref rows).

export const DAMP = 0.25;
const AXES = ['meaning', 'reading'];
const askedOn = (r) => AXES.filter((a) => r[`${a}_correct`] + r[`${a}_incorrect`] > 0);

/** The fork's score, or null where it has none (no axis asked, or a streak of 0). */
export function standardLeech(r) {
  const asked = askedOn(r);
  if (!asked.length) return null;
  const incorrect = Math.max(...asked.map((a) => r[`${a}_incorrect`]));
  const streak = Math.min(...asked.map((a) => r[`${a}_current_streak`]));
  return streak > 0 ? incorrect / streak ** 1.5 : null;
}

/** The enhanced score: per axis, the streak softened by the axis's best run; the worse axis. */
export function enhancedLeech(r, { damp = DAMP } = {}) {
  const asked = askedOn(r);
  const scores = asked.map((a) => {
    const streak = Math.max(r[`${a}_current_streak`], damp * r[`${a}_max_streak`]);
    return streak > 0 ? r[`${a}_incorrect`] / streak ** 1.5 : null;
  }).filter((x) => x !== null);
  return scores.length ? Math.max(...scores) : null;
}

/** The area under the ROC curve of `scores` for `outcomes` (booleans); ties count half. */
export function auc(scores, outcomes) {
  const pos = []; const neg = [];
  scores.forEach((s, i) => (outcomes[i] ? pos : neg).push(s));
  if (!pos.length || !neg.length) return null;
  // Rank-sum (Mann-Whitney), with mid-ranks for ties.
  const all = scores.map((s, i) => [s, outcomes[i]]).sort((x, y) => x[0] - y[0]);
  let rankSum = 0;
  for (let i = 0; i < all.length;) {
    let j = i;
    while (j < all.length && all[j][0] === all[i][0]) j += 1;
    const mid = (i + j + 1) / 2;
    for (let k = i; k < j; k += 1) if (all[k][1]) rankSum += mid;
    i = j;
  }
  return (rankSum - (pos.length * (pos.length + 1)) / 2) / (pos.length * neg.length);
}

/** A seeded generator (mulberry32), so the bootstrap is the same every run. */
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * The paired bootstrap of AUC(b) − AUC(a) over items: the difference, and its 2.5th and 97.5th
 * percentiles over `draws` resamples.
 */
export function aucDifference(a, b, outcomes, { draws = 2000, seed = 20261004 } = {}) {
  const diff = auc(b, outcomes) - auc(a, outcomes);
  const rand = rng(seed);
  const n = outcomes.length;
  const out = [];
  for (let d = 0; d < draws; d += 1) {
    const idx = Array.from({ length: n }, () => Math.floor(rand() * n));
    const ra = auc(idx.map((i) => a[i]), idx.map((i) => outcomes[i]));
    const rb = auc(idx.map((i) => b[i]), idx.map((i) => outcomes[i]));
    if (ra !== null && rb !== null) out.push(rb - ra);
  }
  out.sort((x, y) => x - y);
  return { diff, lo: out[Math.floor(out.length * 0.025)], hi: out[Math.floor(out.length * 0.975)], draws: out.length };
}
