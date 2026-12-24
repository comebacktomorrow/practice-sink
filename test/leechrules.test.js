import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  CUSTODY, HOLDOUT_SALT, RULES_VERSION, WINDOW_CLOSE, WINDOW_SHARE,
  custodyClock, custodyLapse, custodyTrigger, holdoutArm, landingStage, leechSeed, leechStep, missTrack,
  reinforcementWindow, stackOf, troughStep,
} from '../src/leechrules.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const golden = JSON.parse(fs.readFileSync(path.join(here, 'fixtures', 'leech-rules.json'), 'utf8'));

test('the vectors are for this version and these parameters', () => {
  assert.equal(golden.rules_version, RULES_VERSION);
  const p = golden.parameters;
  assert.deepEqual(Object.fromEntries(Object.entries(p.window_share).map(([k, v]) => [Number(k), v])), { ...WINDOW_SHARE });
  assert.equal(p.window_close, WINDOW_CLOSE);
  assert.equal(p.holdout_salt, HOLDOUT_SALT);
  assert.deepEqual(p.custody, { ...CUSTODY });
});

for (const c of golden.landing) {
  test(`landing: ${c.why}`, () => assert.equal(landingStage(c.stage_before, c.wrong), c.landed));
}

for (const c of golden.trough) {
  test(`trough: ${c.why}`, () => {
    let state = { in_trough: false, failures: 0 };
    const failures = c.reviews.map((r) => {
      const step = troughStep(state, r);
      state = step.state;
      return step.failure;
    });
    assert.deepEqual(failures, c.failures);
    assert.deepEqual(state, c.final);
  });
}

for (const c of golden.window) {
  test(`window: ${c.why}`, () => {
    const got = reinforcementWindow(c.input);
    if ('window' in c) assert.equal(got, c.window);
    else assert.deepEqual(got, { share: c.share, opens_at: c.opens_at, closes_at: c.closes_at });
  });
}

for (const c of golden.holdout) {
  test(`holdout: ${c.why}`, () => assert.deepEqual(holdoutArm(c.input), { day: c.day, byte: c.byte, arm: c.arm }));
}

test('the holdout vectors include both arms', () => {
  assert.deepEqual(new Set(golden.holdout.map((c) => c.arm)), new Set(['reinforce', 'none']));
});

for (const c of golden.custody_trigger) {
  test(`custody trigger: ${c.why}`, () => assert.equal(custodyTrigger(c.input), c.trigger));
}

for (const c of golden.custody_clock) {
  test(`custody clock: ${c.why}`, () => {
    assert.deepEqual(custodyClock(c.input), { next_session_from: c.next_session_from, release_at: c.release_at });
  });
}

for (const c of golden.custody_lapse) {
  test(`custody lapse: ${c.why}`, () => {
    assert.deepEqual(custodyLapse(c.input), { idle_session_days: c.idle_session_days, lapsed: c.lapsed });
  });
}

for (const c of golden.miss_track) {
  test(`miss track: ${c.why}`, () => {
    let state = { in_trough: false, failures: 0 };
    const tracks = [];
    const failures = [];
    for (const r of c.reviews) {
      const step = missTrack(state, r);
      state = step.state;
      tracks.push(step.track);
      failures.push(step.failure);
    }
    assert.deepEqual(tracks, c.tracks);
    assert.deepEqual(failures, c.failures);
  });
}

for (const c of golden.leech_membership) {
  test(`leech membership: ${c.why}`, () => {
    let member = false;
    const got = c.reviews.map((r) => (member = leechStep(member, r)));
    assert.deepEqual(got, c.member);
  });
}

for (const c of golden.leech_seed) {
  test(`leech seed: ${c.why}`, () => assert.equal(leechSeed(c.input), c.member));
}

for (const c of golden.stack) {
  test(`stack: ${c.why}`, () => assert.equal(stackOf(c.input), c.stack));
}

// Mutation checks: each of these, if the rule drifted, must fail a vector above.
test('the window closes by about 43% of the interval at its widest share', () => {
  const w = reinforcementWindow({ miss_at: '2026-01-01T00:00:00.000Z', next_review_at: '2026-01-01T04:00:00.000Z', landed: 1 });
  const share = (Date.parse(w.closes_at) - Date.parse('2026-01-01T00:00:00.000Z')) / (4 * 3600e3);
  assert.ok(share > 0.42 && share < 0.44, String(share));
});
