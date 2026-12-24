// The pacing rules against their hand-written vectors (docs/specifications/PACING-RULES.md §9).
// The fork's PacingRulesTest runs a byte-for-byte copy of the same file.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  PARAMETERS, RULES_VERSION, fixedToday, pacingForecast, pacingHeadline, pacingRates, pacingSolve,
} from '../src/pacingrules.js';

const vectors = JSON.parse(readFileSync(new URL('./fixtures/pacing-rules.json', import.meta.url)));
const EPS = 1e-9;

function close(actual, expected, where) {
  if (typeof expected === 'number') {
    assert.equal(typeof actual, 'number', `${where}: not a number`);
    assert.ok(Math.abs(actual - expected) <= EPS, `${where}: ${actual} != ${expected}`);
  } else if (Array.isArray(expected)) {
    assert.equal(actual.length, expected.length, `${where}: length`);
    expected.forEach((e, i) => close(actual[i], e, `${where}[${i}]`));
  } else if (expected && typeof expected === 'object') {
    assert.deepEqual(Object.keys(actual).sort(), Object.keys(expected).sort(), `${where}: keys`);
    for (const k of Object.keys(expected)) close(actual[k], expected[k], `${where}.${k}`);
  } else {
    assert.equal(actual, expected, where);
  }
}

test('the vectors are for this rules version, with these constants', () => {
  assert.equal(vectors.rules_version, RULES_VERSION);
  assert.deepEqual(JSON.parse(JSON.stringify(PARAMETERS)), vectors.parameters);
});

for (const c of vectors.rates) test(`rates: ${c.name}`, () => close(pacingRates(c.input), c.expected, 'rates'));
for (const c of vectors.forecast) test(`forecast: ${c.name}`, () => close(pacingForecast(c.input), c.expected, 'forecast'));
for (const c of vectors.solve) test(`solve: ${c.name}`, () => close(pacingSolve(c.input), c.expected, 'solve'));
for (const c of vectors.fixed) test(`fixed: ${c.name}`, () => assert.equal(fixedToday(c.stored, c.day, c.computed), c.expected));
for (const c of vectors.headline) test(`headline: ${c.name}`, () => assert.deepEqual(pacingHeadline(c.input), c.expected));

test('the pace is linear: a forecast at the solved pace keeps the binding limit', () => {
  const c = vectors.solve.find((s) => s.name === 'both limits, 12 weeks');
  const { n } = pacingSolve(c.input);
  const at = pacingForecast({ ...c.input, lessons_now: n, lessons_per_day: n });
  assert.ok(Math.max(...at.apprentice) <= c.input.apprentice_limit + EPS);
  const over = pacingForecast({ ...c.input, lessons_now: n + 1, lessons_per_day: n + 1 });
  assert.ok(Math.max(...over.apprentice) > c.input.apprentice_limit);
});
