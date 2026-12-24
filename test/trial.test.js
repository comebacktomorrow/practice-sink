// legacyToTrial, held to the hand-written vectors (MIGRATION-PLAN.md step S0).
//
// The same conversion, vectors and contract live in sumi-kanji (public/js/trial.js,
// test/fixtures/trial-vectors.json, trial-contract.json). Nothing calls the function yet: this
// step adds a pure function and the tests that pin it, so the ingest and rollups tests are
// untouched on purpose.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  COMMON, DIRECTIONS, legacyToTrial, LINKS, MODES, SOURCE_KINDS, sha256, trialProblem, TRIAL_V,
} from '../src/trial.js';

const here = dirname(fileURLToPath(import.meta.url));
const read = (name) => readFileSync(join(here, 'fixtures', name), 'utf8');
const vectors = JSON.parse(read('trial-vectors.json'));
const contract = JSON.parse(read('trial-contract.json'));
const legacyCases = vectors.cases.filter((c) => !c.unchanged);

// Parsed, not text: key order is not part of the contract.
const parsed = (v) => JSON.parse(JSON.stringify(v));

test('the function agrees with the contract file', () => {
  assert.equal(TRIAL_V, contract.trial_v);
  assert.deepEqual(LINKS, contract.enums.link);
  assert.deepEqual(DIRECTIONS, contract.enums.direction);
  assert.deepEqual(MODES, contract.enums.mode);
  assert.deepEqual(SOURCE_KINDS, contract.enums.source_kind);
  assert.deepEqual(COMMON, contract.reserved);
});

test('sha256 is SHA-256, of the UTF-8 bytes', () => {
  for (const s of ['', 'abc', 'a'.repeat(55), 'a'.repeat(56), 'a'.repeat(64), 'a'.repeat(1000), '木 ünï ざい', '{"k":"木"}']) {
    assert.equal(sha256(s), createHash('sha256').update(s, 'utf8').digest('hex'), JSON.stringify(s));
  }
});

test('the vectors cover what the plan lists', () => {
  const names = vectors.cases.map((c) => c.name).join('\n');
  for (const want of [
    'answer normal', 'lesson_quiz\n', 'lesson_quiz:retry', 'lesson_quiz:primed', 'answer retry', 'answer primed',
    'answer practice', 'answer anki', 'answer skipped', 'answer marked', 'help 0.2', 'help 0.6', 'help 0.9',
    'writing recall, passed, unaided', 'writing trace', 'abandoned', 'already in the new shape',
  ]) {
    assert.ok(`${names}\n`.includes(want), `no vector for "${want}"`);
  }
  assert.ok(vectors.cases.length >= 25);
});

for (const c of legacyCases) {
  test(`vector: ${c.name}`, () => {
    assert.deepEqual(parsed(legacyToTrial(c.legacy_line)), c.expected);
  });
}

test('vectors: every expected line is a trial that meets the contract', () => {
  for (const c of legacyCases) assert.equal(trialProblem(c.expected), null, `${c.name}: ${trialProblem(c.expected)}`);
});

test('a trial, and any other kind, passes through unchanged', () => {
  for (const c of vectors.cases.filter((x) => x.unchanged)) {
    assert.deepEqual(legacyToTrial(c.legacy_line), JSON.parse(c.legacy_line), c.name);
  }
  // A line converted once is already a trial, so converting it again is a no-op.
  for (const c of legacyCases) assert.deepEqual(legacyToTrial(JSON.stringify(c.expected)), c.expected, c.name);
});

test('conversion removes nothing the producer wrote, and keeps the id', () => {
  for (const c of legacyCases) {
    const legacy = JSON.parse(c.legacy_line);
    const trial = legacyToTrial(c.legacy_line);
    assert.equal(trial.id, legacy.id, c.name);
    assert.equal(trial.kind, 'trial');
    for (const [k, v] of Object.entries(legacy)) {
      if (k === 'kind') continue;
      assert.ok(k in trial, `${c.name}: lost ${k}`);
      assert.deepEqual(trial[k], v, `${c.name}: changed ${k}`);
    }
  }
});

test('from_legacy hashes the text it was given, not a re-serialisation', () => {
  const text = '{"id":"5c8e0001-1a2b-4c3d-8e4f-0123456789ab",  "kind":"answer","axis":"meaning","v":1,"ts":"2026-10-05T01:00:05.000Z","device":"d","producer":"tsurukame","subject_id":9}';
  assert.equal(legacyToTrial(text).from_legacy.line_sha256, createHash('sha256').update(text).digest('hex'));
  // A parsed object has no original text; it is hashed as key-sorted JSON.
  const obj = JSON.parse(text);
  assert.equal(legacyToTrial(obj).from_legacy.line_sha256,
    createHash('sha256').update(JSON.stringify(Object.fromEntries(Object.entries(obj).sort(([a], [b]) => (a < b ? -1 : 1))))).digest('hex'));
});

test('the function is pure: its input is not changed', () => {
  for (const c of legacyCases) {
    const o = JSON.parse(c.legacy_line);
    const before = JSON.stringify(o);
    legacyToTrial(o);
    assert.equal(JSON.stringify(o), before, c.name);
  }
});

test('refuses what it could only convert wrongly', () => {
  const line = JSON.parse(legacyCases[0].legacy_line);
  assert.throws(() => legacyToTrial('not json'), /not JSON/);
  assert.throws(() => legacyToTrial('[1]'), /not a JSON object/);
  assert.throws(() => legacyToTrial({ ...line, link: 'meaning' }), /collides/, 'a producer field named like a trial field');
  assert.throws(() => legacyToTrial({ ...line, payload: { subject_id: 1 } }), /payload/, 'a nested payload');
  // `help` is the shared name: a writing's own help is the trial's help.
  const w = JSON.parse(legacyCases.find((c) => c.name.startsWith('writing recall, passed')).legacy_line);
  assert.equal(legacyToTrial({ ...w, help: 0.2 }).help, 0.2);
});

test('trialProblem names what breaks the contract', () => {
  const good = legacyCases[0].expected;
  assert.equal(trialProblem(good), null);
  assert.match(trialProblem({ ...good, kind: 'answer' }), /kind/);
  assert.match(trialProblem({ ...good, link: 'writing' }), /link/);
  assert.match(trialProblem({ ...good, mode: null }), /mode/);
  assert.match(trialProblem({ ...good, correct: 'yes' }), /correct/);
  assert.match(trialProblem({ ...good, timing: { first_input: 3 } }), /t0/);
  assert.match(trialProblem({ ...good, from_legacy: { kind: 'answer', line_sha256: 'x' } }), /from_legacy/);
  const { cue, ...noCue } = good;
  assert.match(trialProblem(noCue), /cue/);
});

// ── against real producer output, so the vectors are not the only shapes tried ──

test('every answer the fork contract fixture holds converts, and all 34 contract keys survive', () => {
  const contractKeys = JSON.parse(read('tsurukame-contract.json')).answer;
  assert.equal(contractKeys.length, 34);
  const rows = read('tsurukame-synthetic.jsonl').trim().split('\n').filter((l) => JSON.parse(l).kind === 'answer');
  assert.ok(rows.length >= 5);
  for (const text of rows) {
    const legacy = JSON.parse(text);
    const trial = legacyToTrial(text);
    assert.equal(trialProblem(trial), null, `${legacy.id}: ${trialProblem(trial)}`);
    assert.equal(trial.id, legacy.id);
    for (const k of Object.keys(legacy)) if (k !== 'kind') assert.deepEqual(trial[k], legacy[k], `${legacy.id}: ${k}`);
  }
  // The fixture does not use every optional key; the ones it does not use are checked by name,
  // so a key the contract lists cannot be dropped for want of a row that carries it.
  const row = Object.fromEntries(contractKeys.map((k) => [k, k === 'kind' ? 'answer' : k === 'ts' || k.endsWith('_at') ? '2026-10-05T01:00:00.000Z' : `<${k}>`]));
  row.id = '5c8e0099-1a2b-4c3d-8e4f-0123456789ab';
  row.v = 1;
  row.subject_id = 7;
  row.axis = 'reading';
  row.context = 'normal';
  row.is_correct = true;
  const trial = legacyToTrial(row);
  for (const k of contractKeys) if (k !== 'kind') assert.ok(k in trial, `answer key ${k} was dropped`);
});

test('the answers in the fixture keep the sink\'s own reading of them: outcome, axis, subject', async () => {
  // What answer_day counts (rollups.js) is recoverable from the trial: same subject, axis as
  // link, and an outcome from correct (or skipped from a null correct on a skip).
  const { rollupsFor } = await import('../src/rollups.js');
  const rows = read('tsurukame-synthetic.jsonl').trim().split('\n').filter((l) => JSON.parse(l).kind === 'answer');
  for (const text of rows) {
    const legacy = JSON.parse(text);
    const trial = legacyToTrial(text);
    const day = rollupsFor(legacy, 'UTC').find(([t]) => t === 'answer_day');
    if (!day) continue;
    const key = day[1];
    assert.equal(trial.target.subject_id, key.subject_id);
    assert.equal(trial.link, key.axis);
    const outcome = trial.context === 'skipped' ? 'skipped' : trial.correct === true ? 'correct' : trial.correct === false ? 'incorrect' : null;
    assert.equal(outcome, key.outcome, legacy.id);
  }
});

// Sumi is a sibling checkout, not a dependency: skip rather than fail where it is absent, but
// never skip silently.
const SUMI = process.env.SUMI_REPO || join(here, '../../sumi-kanji');
const sumiWriting = join(SUMI, 'test/fixtures/writing-events.json');
const sumiAbsent = !existsSync(sumiWriting);
if (sumiAbsent) console.log(`# SKIP Sumi's writing events: ${sumiWriting} not found (set SUMI_REPO)`);

test('every writing in Sumi\'s own vectors converts', { skip: sumiAbsent }, () => {
  const writings = JSON.parse(readFileSync(sumiWriting, 'utf8')).events.filter((e) => e.kind === 'writing');
  assert.ok(writings.length >= 4);
  for (const w of writings) {
    const trial = legacyToTrial(JSON.stringify(w));
    assert.equal(trialProblem(trial), null, `${w.id}: ${trialProblem(trial)}`);
    assert.equal(trial.id, w.id);
    for (const [k, v] of Object.entries(w)) if (k !== 'kind') assert.deepEqual(trial[k], v, `${w.id}: ${k}`);
    // Those vectors are traces and a context writing, none of them a recall.
    assert.equal(trial.direction, w.dials?.expect === 'recall' ? 'to-form' : null);
  }
});

const SUMI_FILES = [
  ['public/js/trial.js', '../src/trial.js'],
  ['test/fixtures/trial-vectors.json', 'fixtures/trial-vectors.json'],
  ['test/fixtures/trial-contract.json', 'fixtures/trial-contract.json'],
];
for (const [theirs, ours] of SUMI_FILES) {
  const there = join(SUMI, theirs);
  test(`Sumi holds the same ${theirs.split('/').pop()}`, { skip: !existsSync(there) }, () => {
    assert.equal(readFileSync(there, 'utf8'), readFileSync(join(here, ours), 'utf8'));
  });
}
