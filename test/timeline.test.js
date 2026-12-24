import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { timelineCase } from '../src/timelinevectors.js';

// The item timeline vectors (bin/timeline-vectors), which the fork's ItemTimelineTest runs too. If
// this fails, timeLayout has changed: a new rules_version and the fork's copy, not just a new file.
const file = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'item-timeline.json');
const vectors = JSON.parse(fs.readFileSync(file, 'utf8'));

test('timeLayout lays out every shared vector as the file says', () => {
  assert.equal(vectors.rules_version, 'item_timeline_v1');
  for (const c of vectors.cases) assert.deepEqual(timelineCase(c), c.expect, c.name);
});

test('the vectors hold the cases by hand', () => {
  const by = Object.fromEntries(vectors.cases.map((c) => [c.name, c.expect]));
  const first = by['coarse columns before the capture, then one per captured day'];
  assert.deepEqual(first.cols.map((c) => [c.day, c.stage, c.coarse]), [
    ['2024-03-01', 1, true], ['2024-03-20', 5, true], ['2026-09-21', 5, false], ['2026-09-22', 5, false], ['2026-09-24', 5, false]]);
  assert.deepEqual(first.cols[2].meaning, { ok: 2, wrong: 1, wrongClean: 1, skip: 0 });
  assert.deepEqual(first.cols[3].reading, { ok: 0, wrong: 2, wrongClean: 0, skip: 0 }, 'a retry is wrong, not clean');
  const every = by['every outcome and context is counted'].cols.at(-1);
  assert.deepEqual([every.meaning.wrong, every.meaning.wrongClean, every.reading.skip, every.reading.wrong], [3, 2, 1, 1]);
  const conf = by['what it was taken for, on its day'].cols.at(-1).conf;
  assert.deepEqual(conf.map((c) => c.tgt), [7, 8], 'the one on a day with no column is left out');
  assert.equal(by['taken for another item'].cols.at(-1).taken, 2);
  assert.equal(by['never started'].cols.length, 0);
  assert.ok(vectors.cases.filter((c) => c.real).length >= 4, 'the real items');
});
