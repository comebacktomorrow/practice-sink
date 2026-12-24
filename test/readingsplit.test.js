import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import { SPLIT_VERSION, Terrain, blamedPart, readingLabeller, splitLabel } from '../src/readingsplit.js';

// READING-SPLIT.md's vectors, edited by hand, against a hand-cut terrain. A failure is either the
// code or a vector being wrong; the specification decides which. Never regenerate the vectors from
// the code.
const here = path.dirname(fileURLToPath(import.meta.url));
const golden = JSON.parse(fs.readFileSync(path.join(here, 'fixtures', 'reading-split-golden.json'), 'utf8'));

function fixtureTerrain() {
  const db = new Database(':memory:');
  db.exec(fs.readFileSync(path.join(here, 'fixtures', 'reading-split-terrain.sql'), 'utf8'));
  return new Terrain(db);
}
const terrain = fixtureTerrain();

/** What a vector compares: every key but a piece's `kanji`, which the vectors leave out. */
function comparable(label) {
  if (label === null) return null;
  const { version, terrain: t, pieces, ...rest } = label;
  return {
    ...rest,
    pieces: pieces && pieces.map(({ kanji, ...p }) => p),
  };
}

test('the vectors are for this version and this terrain', () => {
  assert.equal(golden.version, SPLIT_VERSION);
  assert.equal(terrain.version, golden.terrain);
});

for (const v of golden.vectors) {
  test(`vector: ${v.name}`, () => {
    const label = splitLabel(terrain, { asked: v.asked, typed: v.typed, learnt: v.learnt });
    if (label !== null) {
      assert.equal(label.version, SPLIT_VERSION);
      assert.equal(label.terrain, golden.terrain);
    }
    assert.deepEqual(comparable(label), v.expect);
  });
}

test('every source and class a piece can have fires in some vector (the positive control)', () => {
  const sources = new Set();
  const classes = new Set();
  const relations = new Set();
  const keyboard = new Set();
  const near = new Set();
  const alternatives = new Set();
  for (const v of golden.vectors) {
    if (!v.expect) continue;
    classes.add(v.expect.class);
    if (v.expect.whole) relations.add(v.expect.whole.relation);
    for (const p of v.expect.pieces ?? []) {
      sources.add(p.source);
      if (p.class) classes.add(p.class);
      if (p.alternative?.class) classes.add(p.alternative.class);
      if (p.keyboard) keyboard.add(p.keyboard);
      if (p.alternative?.keyboard) keyboard.add(p.alternative.keyboard);
      if (p.source === 'near') near.add(p.relation);
      if (p.alternative) alternatives.add(p.source);
    }
  }
  assert.deepEqual([...sources].sort(), ['blend', 'close_meaning', 'kanji_reading', 'looks_alike', 'missing', 'near',
    'none', 'other_reading', 'partner', 'right', 'same_meaning', 'shape', 'slip', 'sound_change']);
  // v2 (§3.2, §3.4): each keyboard slip, both kinds of near miss, and alternatives on retrieval pieces.
  // v3: and on a voicing sound change (rendaku, handakuten); 発表's small っ keeps none.
  assert.deepEqual([...keyboard].sort(), ['flick', 'modifier', 'next_key']);
  assert.deepEqual([...near].sort(), ['looks_alike', 'partner']);
  assert.deepEqual([...alternatives].sort(), ['blend', 'other_reading', 'sound_change']);
  assert.deepEqual([...relations].sort(), ['close_meaning', 'looks_alike', 'none', 'partner', 'same_meaning',
    'shares_component', 'shares_kanji', 'transitivity_pair', 'twin']);
  for (const c of ['R1', 'R2', 'R3', 'R4', 'R5', 'R7', 'R8', 'R9', 'R10', 'R12', 'R15', 'R16', 'R17', 'R18', 'R19',
    'B3', 'split', 'none']) {
    assert.ok(classes.has(c), `no vector has class ${c}`);
  }
});

// The pair screen's "which part went wrong" (PAIR-SCREEN-SPEC.md §2, step 2): the one kanji a word's
// reading went wrong on, else null.
test('blamedPart: one kanji wrong in a word names it; anything else is null', () => {
  const part = (asked, typed) => blamedPart(splitLabel(terrain, { asked, typed }));
  assert.equal(part(22410, 'とさん'), '倒', '倒産: only 倒 changed');
  assert.equal(part(22750, 'けんおそん'), '感', '嫌悪感: only 感 changed');
  assert.equal(part(22750, 'げんおそう'), null, '嫌悪感: two kanji changed');
  assert.equal(part(21460, 'たば'), null, '派: one kanji, nothing to choose between');
  assert.equal(part(22730, 'こまる'), null, 'one kanji and its okurigana');
  assert.equal(blamedPart(null), null);
});

test('readingLabeller: every reading label carries part, null when nothing is blamed alone', () => {
  const labels = readingLabeller(terrain)([
    { id: 'a', subject_id: 22410, typed: 'とさん' },
    { id: 'b', subject_id: 22750, typed: 'げんおそう' },
  ], null);
  assert.equal(labels.a.part, '倒');
  assert.ok('part' in labels.b);
  assert.equal(labels.b.part, null);
});
