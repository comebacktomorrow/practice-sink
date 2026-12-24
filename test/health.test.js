import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { healthCase, ratesCase } from '../src/healthvectors.js';
import { GRADES, UNGRADED } from '../web/landscape/lib/health.js';

// The item health vectors (bin/health-vectors), which the fork's ItemHealthTest runs too. If this
// fails, health.js has changed: a new rules_version and the fork's copy, not just a new file.
const file = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'item-health.json');
const vectors = JSON.parse(fs.readFileSync(file, 'utf8'));

test('health.js grades every shared vector as the file says', () => {
  assert.equal(vectors.rules_version, 'item_health_v2');
  for (const c of vectors.cases) assert.deepEqual(healthCase(c), c.expect, c.name);
});

test('the vectors reach every grade and too early, and hold the three items the design shows', () => {
  assert.deepEqual([...new Set(vectors.cases.map((c) => c.expect.grade))].sort(), [...Object.keys(GRADES), ...Object.keys(UNGRADED)].sort());
  const real = Object.fromEntries(vectors.cases.filter((c) => c.real).map((c) => [c.name, c.expect.grade]));
  assert.equal(real['資本 (vocabulary)'], 'healthy');
  assert.equal(real['域 (kanji)'], 'recovering');
  assert.equal(real['罪 (kanji)'], 'recovering');
});

test('the average wrong rates match their shared vectors', () => {
  const v = JSON.parse(fs.readFileSync(path.join(path.dirname(file), 'wrong-rates.json'), 'utf8'));
  assert.equal(v.rules_version, 'wrong_rates_v1');
  const got = ratesCase(v.items);
  assert.deepEqual(got.rates, v.rates);
  assert.deepEqual(got.expected, v.expected);
  // By hand: 4 of 30 meanings wrong in kanji's first band, so 10 answers predict 1.33.
  assert.deepEqual(v.rates[1], { type: 'kanji', band: 0, axis: 'meaning', wrong: 4, total: 30 });
  assert.equal(v.expected[0].meaning, 1.33);
});
