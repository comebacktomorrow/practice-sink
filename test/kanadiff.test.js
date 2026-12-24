import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { LABEL_VERSION, diff, diffAgainst, labelFor } from '../src/kanadiff.js';

// The golden vectors both copies of the kana diff run (KANA-DIFF.md). The fork's KanaDiffTest reads
// this same file; a case that passes here and fails there is a cross-language bug.
const here = path.dirname(fileURLToPath(import.meta.url));
const golden = JSON.parse(fs.readFileSync(path.join(here, 'fixtures', 'kana-diff-golden.json'), 'utf8'));

const shape = (d) => ({
  target_morae: d.targetMorae,
  typed_morae: d.typedMorae,
  edits: d.edits,
  cost: d.cost,
  near: d.near,
});

test('the golden vectors are for this version of the diff', () => {
  assert.equal(golden.label_version, LABEL_VERSION);
});

for (const c of golden.cases) {
  test(`${c.target} typed ${c.typed || '(nothing)'}: ${c.why}`, () => {
    const { why, target, typed, ...expected } = c;
    assert.deepEqual(shape(diff(target, typed)), expected);
  });
}

for (const c of golden.against) {
  test(`[${c.accepted.join(', ')}] typed ${c.typed}: ${c.why}`, () => {
    const { why, accepted, typed, against, ...expected } = c;
    const d = diffAgainst(accepted, typed);
    assert.equal(d.against, against);
    assert.deepEqual(shape(d), expected);
  });
}

test('labels within an edit are sorted, so both languages list them alike', () => {
  for (const c of golden.cases) {
    for (const e of c.edits) assert.deepEqual(e.labels, [...e.labels].sort());
  }
});

test('a reflection that showed a label showed what this copy computes from its answer row', () => {
  // The free cross-language check (TAXONOMY.md §10.1a), on the fixture. On a real export the
  // label in the reflection came from the Swift copy, so a difference there is a real bug.
  const rows = fs
    .readFileSync(path.join(here, 'fixtures', 'tsurukame-synthetic.jsonl'), 'utf8')
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l));
  const byId = new Map(rows.map((r) => [r.id, r]));
  const shown = rows.filter((r) => r.kind === 'reflection' && r.labels_shown);
  assert.ok(shown.length > 0);
  for (const r of shown) {
    assert.equal(r.label_version, LABEL_VERSION);
    assert.deepEqual(r.system_label, labelFor(byId.get(r.attempt_id)));
  }
});

test('meanings have no device label', () => {
  assert.equal(labelFor({ axis: 'meaning', submitted_text: 'end' }), null);
});
