import assert from 'node:assert/strict';
import { test } from 'node:test';
import { auc, aucDifference, enhancedLeech, standardLeech } from '../src/leech.js';

const row = (m, r) => ({
  meaning_correct: m[0], meaning_incorrect: m[1], meaning_current_streak: m[2], meaning_max_streak: m[3],
  reading_correct: r[0], reading_incorrect: r[1], reading_current_streak: r[2], reading_max_streak: r[3],
});

test("the standard score is the fork's: the worse axes chosen separately", () => {
  // Meaning missed 9 times, streak 4; reading missed once, just slipped (streak 1).
  const r = row([30, 9, 4, 6], [40, 1, 1, 20]);
  assert.equal(standardLeech(r), 9); // 9 (meaning's) over 1^1.5 (reading's)
  assert.equal(standardLeech(row([0, 0, 0, 0], [0, 0, 0, 0])), null);
  // A radical: never asked a reading, so its reading streak (0) is left out.
  assert.equal(standardLeech(row([10, 2, 2, 5], [0, 0, 0, 0])), 2 / 2 ** 1.5);
});

test('the enhanced score scores each axis on its own, and softens a slip after a long run', () => {
  const r = row([30, 9, 4, 6], [40, 1, 1, 20]);
  // Meaning: 9 / max(4, 1.5)^1.5 = 1.125; reading: 1 / max(1, 5)^1.5 = 0.089. The worse: meaning.
  assert.ok(Math.abs(enhancedLeech(r) - 9 / 4 ** 1.5) < 1e-9);
  // One slip after a run of 20: the standard score is the whole lifetime count, the enhanced a fifth of it.
  const slip = row([60, 12, 1, 20], [0, 0, 0, 0]);
  assert.equal(standardLeech(slip), 12);
  assert.ok(Math.abs(enhancedLeech(slip) - 12 / 5 ** 1.5) < 1e-9);
  // No long run: the same as the standard on one axis.
  assert.equal(enhancedLeech(row([10, 6, 1, 2], [0, 0, 0, 0])), 6);
});

test('AUC: perfect, inverted, ties and the paired bootstrap', () => {
  assert.equal(auc([1, 2, 3, 4], [false, false, true, true]), 1);
  assert.equal(auc([4, 3, 2, 1], [false, false, true, true]), 0);
  assert.equal(auc([1, 1, 1, 1], [false, true, false, true]), 0.5);
  assert.equal(auc([1, 2], [true, true]), null);
  const outcomes = [false, false, false, true, true, true, false, true];
  const good = [1, 2, 1, 5, 6, 4, 2, 7];
  const poor = [5, 1, 3, 2, 6, 1, 4, 3];
  const d = aucDifference(poor, good, outcomes, { draws: 300 });
  assert.ok(d.diff > 0.4 && d.lo <= d.diff && d.diff <= d.hi);
  // Same seed, same interval.
  assert.deepEqual(aucDifference(poor, good, outcomes, { draws: 300 }), d);
});
