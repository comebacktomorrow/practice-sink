import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { lensCase } from '../src/lensvectors.js';

// The lens vectors (bin/lens-vectors), which the fork's ItemLensTest runs too. If this fails,
// lensLayout has changed: a new rules_version and the fork's copy, not just a new file.
const file = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'item-lens.json');
const vectors = JSON.parse(fs.readFileSync(file, 'utf8'));
// The same with real items, which hold WaniKani's data: outside this repository, where there is one.
const PRIVATE = process.env.SINK_PRIVATE_FIXTURES ? path.join(process.env.SINK_PRIVATE_FIXTURES, 'item-lens.json') : null;

test('lensLayout lays out every shared vector as the file says', () => {
  assert.equal(vectors.rules_version, 'item_lens_v1');
  for (const c of vectors.cases) assert.deepEqual(lensCase(c), c.expect, c.name);
});

test('the real items too, where they are kept', { skip: !PRIVATE || !fs.existsSync(PRIVATE) }, () => {
  const real = JSON.parse(fs.readFileSync(PRIVATE, 'utf8')).cases.filter((c) => c.real);
  assert.ok(real.length >= 8);
  for (const c of real) assert.deepEqual(lensCase(c), c.expect, c.name);
});

test('the close filter keeps the mix-ups and the twice-linked, and every kind its full count', () => {
  const by = Object.fromEntries(vectors.cases.map((c) => [c.name, c.expect]));
  const full = by['two hundred parts, a few look-alikes, mix-ups both ways and one with no link'];
  const close = by['the same, close-filtered'];
  assert.ok(full.more.some((m) => m.sector === 'parts'), 'two hundred parts do not all fit');
  assert.deepEqual(close.nodes.filter((n) => n.sector !== 'silent').map((n) => n.id).sort((a, b) => a - b), [2, 3, 5, 6, 7]);
  assert.equal(close.sectors.find((s) => s.key === 'parts').total, 205);
  assert.equal(close.more.length, 0);
  assert.ok(full.sectors.every((s) => s.total === undefined), 'no totals without the filter');
  assert.ok(!vectors.cases.some((c) => c.real), 'no real item in the shared file');
});
