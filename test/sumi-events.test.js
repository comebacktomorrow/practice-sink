// Sumi's events, against this side's ingest.
//
// THE OTHER HALF OF THE GOLDEN VECTORS. test/fixtures/sumi-feed.json pins what the sink sends
// Sumi; nothing pinned what Sumi sends the sink, so the two ran in one direction only — and
// when Sumi's envelope called the instant `at` while `envelopeProblem` required `ts`, two
// documents both saying "the shared envelope" drifted for a month and neither side noticed.
//
// The fixture is Sumi's own, read from its repo rather than copied, so a change there shows up
// here as a failing test instead of as a stale copy that still agrees with itself.
// (sumi-kanji/test/fixtures/writing-events.json, written by its tools/log-check.mjs; and, from
// step S2, trial-events.json beside it.)
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDatabase } from '../src/db.js';
import { envelopeProblem, importLines } from '../src/ingest.js';
import { trialProblem } from '../src/trial.js';

const VECTORS = process.env.SUMI_EVENT_VECTORS
  || join(dirname(fileURLToPath(import.meta.url)), '../../sumi-kanji/test/fixtures/writing-events.json');

const load = () => JSON.parse(readFileSync(VECTORS, 'utf8'));

// Sumi is a sibling checkout, not a dependency: skip rather than fail where it is absent, but
// never skip silently — a contract nobody can check is worth saying out loud.
const missing = !existsSync(VECTORS);
if (missing) console.log(`# SKIP sumi event vectors: ${VECTORS} not found (set SUMI_EVENT_VECTORS)`);

test('every event Sumi publishes is accepted by this side\'s envelope', { skip: missing }, () => {
  const { events } = load();
  assert.ok(events.length >= 4, 'the vector file should carry a few events');
  for (const e of events) {
    assert.equal(envelopeProblem(e), null, `${e.kind} ${e.id}: ${envelopeProblem(e)}`);
  }
});

test('the kinds Sumi produces are the ones practice-data.md §2 names', { skip: missing }, () => {
  const kinds = [...new Set(load().events.map((e) => e.kind))].sort();
  for (const k of kinds) assert.ok(['writing', 'mark', 'wk-snapshot'].includes(k), `unexpected kind ${k}`);
  // `writing` is the one that matters: it is the only evidence on the production axis, and the
  // only kind no other producer can supply.
  assert.ok(kinds.includes('writing'), 'no writing events in the vectors');
});

test('a writing event is on the writing axis, and carries no ink', { skip: missing }, () => {
  for (const e of load().events.filter((x) => x.kind === 'writing')) {
    assert.equal(e.axis, 'writing', `${e.id} is on axis ${e.axis}`);
    // practice-data.md §4 splits facts from ink: the ink is 1.5 KB a writing against 0.7 KB of
    // facts, and the log is the thing that is kept forever.
    assert.ok(!JSON.stringify(e).includes('"pts"'), `${e.id} carries stroke points`);
  }
});

test('a wk-snapshot has no single axis', { skip: missing }, () => {
  // It carries meaning AND reading counts, so one value could only be wrong and `both` invites
  // reading a meaning count as reading evidence (practice-data.md §1a). The axis is in the
  // shape: separate `meaning` and `reading` objects, so a consumer has to name the one it means.
  for (const e of load().events.filter((x) => x.kind === 'wk-snapshot')) {
    assert.ok(!('axis' in e), `${e.id} has an axis field`);
    assert.ok(e.meaning && e.reading, `${e.id} is missing a per-axis object`);
  }
});

test('the same event twice is one event, by its id', { skip: missing }, () => {
  // Idempotence is the producer's id on both sides: Sumi keys its store by it and refuses a
  // second write, and ingest.js stores one row for it. Two sync paths delivering one writing
  // must not make it two.
  const ids = load().events.map((e) => e.id);
  assert.equal(new Set(ids).size, ids.length, 'the vectors themselves contain a duplicate id');
});

/**
 * Imports a vector file's events and reads writing_day and writing_stroke_day back into Sumi's
 * bucket shape, so the comparison with Sumi's own buckets is whole rather than a few fields.
 */
function bucketsFrom({ tz, events }, expectTable) {
  const db = openDatabase(join(mkdtempSync(join(tmpdir(), 'sink-sumi-')), 'sink.sqlite'), { tz });
  const c = importLines(db, events.map((e) => JSON.stringify(e)).join('\n'), { source: 'sumi-vectors', name: 'sumi-vectors' });
  assert.equal(c.rejected, 0);
  assert.equal(c.unrolled, 0, `an event in the vectors reached no ${expectTable} row`);

  const BANDS = ['none', 'hint', 'copy', 'led'];
  const ours = {};
  const bucket = (day, char) => {
    const key = `${day}|${char}|writing`;
    return (ours[key] ??= {
      key, day, char, axis: 'writing', attempts: 0, passes: 0,
      byHelp: Object.fromEntries(BANDS.map((b) => [b, { attempts: 0, passes: 0 }])),
      strokeFails: {}, reasons: {},
    });
  };
  for (const r of db.prepare("SELECT * FROM writing_day WHERE producer = 'sumi'").all()) {
    const b = bucket(r.day, r.char);
    b.attempts += r.n; b.byHelp[r.help].attempts += r.n;
    if (r.pass) { b.passes += r.n; b.byHelp[r.help].passes += r.n; }
  }
  for (const r of db.prepare("SELECT * FROM writing_stroke_day WHERE producer = 'sumi'").all()) {
    const b = bucket(r.day, r.char);
    if (r.reason === '') b.strokeFails[r.stroke] = (b.strokeFails[r.stroke] ?? 0) + r.n;
    else b.reasons[r.reason] = (b.reasons[r.reason] ?? 0) + r.n;
  }
  return { db, ours };
}

test('the writing rollups reproduce Sumi\'s own day buckets', { skip: missing }, () => {
  // The vector file carries Sumi's buckets for its events, folded by log.js `fold`. Imported
  // here, in the zone they were made in, writing_day and writing_stroke_day must say the same.
  const vectors = load();
  assert.deepEqual(bucketsFrom(vectors, 'writing_day').ours, vectors.buckets);
});

// Sumi's trials (japanese-apps docs/MIGRATION-PLAN.md S2): a writing logged as a `trial`, with
// Sumi's buckets for them, folded the same way (sumi-kanji test/fixtures/trial-events.json, from
// its tools/log-check.mjs). Read from Sumi's repo, as the writings are.
const TRIALS = process.env.SUMI_TRIAL_VECTORS
  || join(dirname(fileURLToPath(import.meta.url)), '../../sumi-kanji/test/fixtures/trial-events.json');
const trialsMissing = !existsSync(TRIALS);
if (trialsMissing) console.log(`# SKIP sumi trial vectors: ${TRIALS} not found (set SUMI_TRIAL_VECTORS)`);
const loadTrials = () => JSON.parse(readFileSync(TRIALS, 'utf8'));

test('every trial Sumi publishes meets the envelope and the trial contract, and carries no ink', { skip: trialsMissing }, () => {
  const { events } = loadTrials();
  assert.ok(events.length >= 4, 'the vector file should carry a few trials');
  for (const e of events) {
    assert.equal(envelopeProblem(e), null, `${e.kind} ${e.id}: ${envelopeProblem(e)}`);
    assert.equal(e.kind, 'trial');
    assert.equal(trialProblem(e), null, `${e.id}: ${trialProblem(e)}`);
    assert.equal(e.mode, 'drawn');
    assert.ok(!JSON.stringify(e).includes('"pts"'), `${e.id} carries stroke points`);
  }
});

test('Sumi\'s trials reach trial_day, and the writing rollups reproduce Sumi\'s day buckets for them', { skip: trialsMissing }, () => {
  const vectors = loadTrials();
  const { db, ours } = bucketsFrom(vectors, 'trial_day');
  assert.deepEqual(ours, vectors.buckets);
  assert.equal(db.prepare("SELECT SUM(n) AS n FROM trial_day WHERE producer = 'sumi'").get().n, vectors.events.length);
  // trial_day keeps the shape verdict, which a wrong-order recall passes and its `pass` does not.
  const shape = vectors.events.filter((e) => e.correct === true).length;
  assert.equal(db.prepare("SELECT COALESCE(SUM(n), 0) AS n FROM trial_day WHERE producer = 'sumi' AND outcome = 'correct'").get().n, shape);
});
