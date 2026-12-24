import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { RULES_VERSION, mistakeType, mistakeTypes } from '../src/itemmistakes.js';
import { itemPairs } from '../web/landscape/lib/model.js';

// The History page's step 3 vectors (bin/item-vectors), which the fork's ItemMistakesTest runs too.
// If this fails, the rules have changed: a new rules_version and the fork's copy, not just a new file.
const file = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'item-mistakes.json');
const vectors = JSON.parse(fs.readFileSync(file, 'utf8'));

test('itemPairs and mistakeTypes work out every shared vector as the file says', () => {
  assert.equal(vectors.rules_version, RULES_VERSION);
  for (const c of vectors.pairs) assert.deepEqual(itemPairs(c.list, c.id).map(({ typed, ...p }) => p), c.expect, c.name);
  for (const c of vectors.types) assert.deepEqual(mistakeTypes(c.wrongs, c.context), c.expect, c.name);
});

test('the vectors hold the cases by hand', () => {
  const pairs = Object.fromEntries(vectors.pairs.map((c) => [c.name, c.expect]));
  assert.deepEqual(pairs['both ways, most first'].map((p) => [p.other, p.asked, p.taken]), [[2, 2, 1], [3, 0, 1]]);
  assert.equal(pairs['a retry in the same encounter counts once'][0].asked, 1);
  assert.deepEqual(pairs['a tie goes to more days, then the lower id'].map((p) => p.other), [4, 2, 3]);
  const types = Object.fromEntries(vectors.types.map((c) => [c.name, c.expect]));
  assert.deepEqual(types['a slip on the right reading'].reading.map((t) => [t.name, t.n]),
    [['Voicing', 2], ['Consonant', 1], ['Length', 1], ['Vowel', 1]], 'katakana is read as hiragana');
  assert.deepEqual(types['once per encounter and type'].reading.map((t) => [t.name, t.n]), [['Voicing', 2], ['Length', 1]]);
  assert.equal(types['a reading of its own kanji'].reading[0].name, 'Its own kanji');
  assert.ok(vectors.pairs.filter((c) => c.real).length >= 6 && vectors.types.filter((c) => c.real).length >= 6, 'the real items');
  const iki = vectors.pairs.find((c) => c.name === '域 (kanji)').expect[0];
  assert.ok(iki.asked > 0 && iki.taken > 0, '域 and 領, both ways');
});

test('an item named beats the route, and an exact reading beats a slip', () => {
  assert.deepEqual(mistakeType({ ax: 'reading', typed: 'ざい', accepted: ['さい'], tgt: 9, route: 'typo' }), { item: 9 });
  assert.deepEqual(mistakeType({ ax: 'reading', typed: 'さい', accepted: ['ざい'] }, { readings: ['ざい', 'さい'] }), { name: 'Other reading' });
  assert.deepEqual(mistakeType({ ax: 'reading', typed: 'さい', accepted: ['ざい'] }), { name: 'Voicing' });
});
