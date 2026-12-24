import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

// The export contract (PLAN.md M0). tsurukame-contract.json lists, per kind, every key the fork's
// encoder writes; the fork's own test (CaptureSessionTest.testEveryKindMatchesTheSinksContract)
// fails when the encoder and the contract disagree. This test holds the fixture to the same
// contract, so a change on either side is caught on one side or the other.
const here = path.dirname(fileURLToPath(import.meta.url));
const contract = JSON.parse(fs.readFileSync(path.join(here, 'fixtures', 'tsurukame-contract.json'), 'utf8'));
const rows = fs
  .readFileSync(path.join(here, 'fixtures', 'tsurukame-synthetic.jsonl'), 'utf8')
  .trim()
  .split('\n')
  .map((l) => JSON.parse(l));

test('every fixture row uses only keys the contract lists for its kind', () => {
  for (const row of rows) {
    const allowed = contract[row.kind];
    assert.ok(allowed, `kind ${row.kind} is not in the contract`);
    const extra = Object.keys(row).filter((k) => !allowed.includes(k));
    assert.deepEqual(extra, [], `${row.kind} row has keys the fork does not write`);
  }
});

test('the fixture covers every kind in the contract', () => {
  const kinds = new Set(rows.map((r) => r.kind));
  const missing = Object.keys(contract).filter((k) => !kinds.has(k));
  assert.deepEqual(missing, []);
});
