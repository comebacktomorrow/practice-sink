// Writes tsurukame-synthetic.jsonl: the M0 contract fixture (PLAN.md).
//
// Every kind and every context the fork writes, in the fork's own shape: payload flattened beside
// the envelope, snake_case keys, keys sorted, UTC timestamps with milliseconds, lowercase UUIDs.
// Synthetic on purpose. Real exports are personal study data and are never committed
// (BRIEF.md §8), and the subject ids and answers below belong to no real review.
//
// The fixture is checked from both ends: the fork's `ios/Capture/Tools/verify-export.py`
// states the format's rules, and this repository's tests import it. Regenerate with
//   node test/fixtures/make-tsurukame-fixture.mjs
// and re-run both.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { LABEL_VERSION, labelFor } from '../../src/kanadiff.js';

const here = path.dirname(fileURLToPath(import.meta.url));
let serial = 0;
const uuid = () => `00000000-0000-4000-8000-${String(++serial).padStart(12, '0')}`;
const at = (minutes, seconds = 0) =>
  new Date(Date.UTC(2026, 8, 23, 0, minutes, seconds)).toISOString();

function sorted(value) {
  if (Array.isArray(value)) return value.map(sorted);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((k) => [k, sorted(value[k])]),
    );
  }
  return value;
}

const lines = [];
function emit(kind, ts, payload, id = uuid()) {
  lines.push(JSON.stringify(sorted({ v: 1, id, ts, device: 'fixture-device', producer: 'tsurukame', kind, ...payload })));
  return id;
}

const settings = {
  allow_skipping_reviews: true,
  anki_mode: false,
  enable_cheats: true,
  exact_match: false,
  group_meaning_reading: false,
  minimize_review_penalty: true,
  show_answer_immediately: false,
  show_full_answer: false,
};
const assignment = {
  srs_stage: 3,
  level: 5,
  available_at: at(0),
  started_at: '2026-09-01T02:00:00.000Z',
};
const readingSnapshot = (primary, alternate = []) => ({ primary, alternate });
const meaningSnapshot = (meanings, blacklist = []) => ({ meanings, synonyms: [], blacklist });

function answer(ts, fields) {
  const { raw, trail = [[0, fields.raw]], presentedAt, ...rest } = fields;
  const presented = presentedAt ?? new Date(Date.parse(ts) - 5000).toISOString();
  const trailStart = Date.parse(presented) + 1000;
  return emit('answer', ts, {
    raw_text: raw,
    submitted_text: raw,
    presented_at: presented,
    first_input_at: trail.length ? new Date(trailStart).toISOString() : undefined,
    edit_trail: trail.map(([ms, text]) => ({ ms, text })),
    practice_session: false,
    attempt_index: 0,
    ...rest,
  });
}

// Session 1: an ordinary SRS review, with every thing that can happen in one.
const s1 = uuid();
emit('capture-state', at(0), {
  trigger: 'session_start',
  session_id: s1,
  capture_enabled: true,
  annotation_ui_enabled: true,
  practice_session: false,
  review_kind: 'srs',
  settings,
  app_version: '1.0',
  app_build: '1',
  fork_revision: '0123456789ab',
  show_system_labels: false,
});

const e101 = uuid();
answer(at(1), {
  subject_id: 101, axis: 'reading', raw: 'かさ', trail: [[0, 'k'], [90, 'か'], [200, 'かs'], [300, 'かさ']],
  checker_result: 'precise', is_correct: true, marked: true, context: 'normal',
  accepted_answers_snapshot: readingSnapshot(['かさ']), encounter_id: e101, session_id: s1, assignment,
});
const a1 = answer(at(2), {
  subject_id: 101, axis: 'meaning', raw: 'umbrela',
  checker_result: 'incorrect', is_correct: false, marked: true, context: 'normal',
  accepted_answers_snapshot: meaningSnapshot(['Umbrella']), encounter_id: e101, session_id: s1, assignment,
});
emit('annotation', at(2, 20), {
  attempt_id: a1, encounter_id: e101, session_id: s1,
  route: ['another_character'], chosen: [102], chosen_via: ['offered'],
  chosen_sources: [['meaning_exact', 'shares_kanji']],
  offered: [{ subject_id: 103, sources: ['meaning_exact'] }],
  candidate_source: 'rung1_local', collapsed: true,
  chosen_part: { meant: 102, given: 102, position: 0, via: 'own_kanji', source: 'inferred' },
  near_miss_ask: 'which_part',
});
const a2 = answer(at(3), {
  subject_id: 101, axis: 'meaning', raw: 'parasol', presentedAt: at(2, 20),
  checker_result: 'incorrect', is_correct: false, marked: false, context: 'retry', attempt_index: 1,
  accepted_answers_snapshot: meaningSnapshot(['Umbrella']), encounter_id: e101, session_id: s1, assignment,
});
const n2 = emit('annotation', at(3, 20), {
  attempt_id: a2, encounter_id: e101, session_id: s1,
  route: ['misremembered'], chosen: [], chosen_via: [], offered: [],
  candidate_source: 'none', collapsed: false, note: 'synthetic note',
});
answer(at(4), {
  subject_id: 101, axis: 'meaning', raw: 'umbrella', presentedAt: at(3, 20),
  checker_result: 'precise', is_correct: true, marked: false, context: 'retry', attempt_index: 2,
  accepted_answers_snapshot: meaningSnapshot(['Umbrella']), encounter_id: e101, session_id: s1, assignment,
});

const e104 = uuid();
answer(at(5), {
  subject_id: 104, axis: 'reading', raw: 'そと',
  checker_result: 'other_kanji_reading', is_correct: false, marked: false, context: 'normal',
  accepted_answers_snapshot: readingSnapshot(['がい'], ['そと']), encounter_id: e104, session_id: s1, assignment,
});
const a3 = answer(at(6), {
  subject_id: 104, axis: 'reading', raw: 'がお', attempt_index: 1,
  checker_result: 'incorrect', is_correct: false, marked: true, context: 'normal',
  accepted_answers_snapshot: readingSnapshot(['がい'], ['そと']), encounter_id: e104, session_id: s1, assignment,
});
emit('annotation', at(6, 30), {
  attempt_id: a3, encounter_id: e104, session_id: s1,
  route: ['something_else'], chosen: [], chosen_via: [],
  offered: [{ subject_id: 108, sources: ['reading_near_miss'] }],
  candidate_source: 'rung1_local', collapsed: true, note: 'synthetic note',
});
const reveal = emit('reveal', at(7), {
  subject_id: 104, axis_asked: 'reading', axes_shown: ['reading'], hidden_until_expanded: true,
  show_full_answer: false, attempt_index: 2, encounter_id: e104, session_id: s1,
  related_shown: [{ id: 101, via: 'component', axes: ['meaning'] }, { id: 109, via: 'used_in', axes: ['meaning', 'reading'] }],
});
emit('reveal-expand', at(7, 10), { reveal_id: reveal, subject_id: 104, encounter_id: e104, session_id: s1 });
answer(at(9), {
  subject_id: 104, axis: 'reading', raw: 'がい',
  checker_result: 'precise', is_correct: true, marked: true, context: 'primed',
  accepted_answers_snapshot: readingSnapshot(['がい'], ['そと']), encounter_id: e104, session_id: s1, assignment,
});

const e105 = uuid();
const a4 = answer(at(10), {
  subject_id: 105, axis: 'meaning', raw: 'tree trunk',
  checker_result: 'incorrect', is_correct: false, marked: true, context: 'normal',
  accepted_answers_snapshot: meaningSnapshot(['Trunk']), encounter_id: e105, session_id: s1, assignment,
});
emit('override', at(10, 5), { attempt_id: a4, how: 'mark_correct', subject_id: 105, axis: 'meaning', encounter_id: e105, session_id: s1 });

const e106 = uuid();
answer(at(11), {
  subject_id: 106, axis: 'reading', raw: '', trail: [], context: 'skipped', skipped_via: 'menu', marked: false,
  accepted_answers_snapshot: readingSnapshot(['みず']), encounter_id: e106, session_id: s1, assignment,
});
emit('exclude', at(11, 30), { subject_id: 106, axis: 'reading', attempt_index: 1, encounter_id: e106, session_id: s1 });

const e107 = uuid();
const a5 = answer(at(12), {
  subject_id: 107, axis: 'meaning', raw: 'to mix',
  checker_result: 'incorrect', is_correct: false, marked: true, context: 'normal',
  accepted_answers_snapshot: meaningSnapshot(['To Be Mixed'], ['To Mix Something']), encounter_id: e107, session_id: s1, assignment,
});
emit('annotation', at(12, 15), {
  attempt_id: a5, encounter_id: e107, session_id: s1,
  route: ['another_character'], chosen: [110], chosen_via: ['searched'],
  chosen_sources: [[]],
  offered: [{ subject_id: 111, sources: ['shares_kanji', 'blacklist_match'] }],
  candidate_source: 'rung1_local', collapsed: true,
});
const a6 = answer(at(13), {
  subject_id: 107, axis: 'meaning', raw: 'to be mixd', presentedAt: at(12, 15), attempt_index: 1,
  checker_result: 'incorrect', is_correct: false, marked: false, context: 'retry',
  accepted_answers_snapshot: meaningSnapshot(['To Be Mixed'], ['To Mix Something']), encounter_id: e107, session_id: s1, assignment,
});
emit('annotation', at(13, 10), {
  attempt_id: a6, encounter_id: e107, session_id: s1,
  route: ['typo'], chosen: [], chosen_via: [], offered: [], candidate_source: 'none', collapsed: false,
});
answer(at(14), {
  subject_id: 107, axis: 'meaning', raw: 'to be mixed', presentedAt: at(13, 10),
  checker_result: 'imprecise', is_correct: true, marked: true, context: 'normal', attempt_index: 2,
  accepted_answers_snapshot: meaningSnapshot(['To Be Mixed'], ['To Mix Something']), encounter_id: e107, session_id: s1, assignment,
});
const e112 = uuid();
const a7 = answer(at(15), {
  subject_id: 112, axis: 'reading', raw: 'う',
  checker_result: 'incorrect', is_correct: false, marked: true, context: 'normal',
  accepted_answers_snapshot: readingSnapshot(['うみ']), encounter_id: e112, session_id: s1, assignment,
});
emit('annotation', at(15, 10), {
  attempt_id: a7, encounter_id: e112, session_id: s1,
  route: ['drew_a_blank'], chosen: [], chosen_via: [], offered: [], candidate_source: 'none', collapsed: false,
});
// 101 finished: queued for WaniKani, then WaniKani's answer with the real stage after.
emit('encounter', at(15, 30), {
  subject_id: 101, assignment_id: 9101, encounter_id: e101, session_id: s1, status: 'queued',
  is_lesson: false, srs_stage_before: 3, meaning_wrong: true, reading_wrong: false,
  meaning_wrong_count: 1, reading_wrong_count: 0, created_at: at(15, 30),
});
emit('encounter-result', at(15, 31), {
  subject_id: 101, assignment_id: 9101, status: 'submitted', created_at: at(15, 30),
  meaning_wrong_count: 1, reading_wrong_count: 0,
  after: { srs_stage: 2, level: 5, available_at: '2026-09-23T08:00:00.000Z', started_at: '2026-09-01T02:00:00.000Z' },
});
// After the review (CAPTURE.md §2.8): the 1-5, a reflection with no label shown, the label switch
// turned on, a reflection that saw the label and gave a verdict, and an amendment.
emit('observation', at(15, 40), {
  session_id: s1, scope: 'session', scale: 3, scale_of: 'self_rated_sharpness', max: 5,
});
emit('reflection', at(15, 45), {
  attempt_id: a7, encounter_id: e112, session_id: s1,
  route: ['misremembered'], chosen: [], chosen_via: [], labels_shown: false,
  label_absent: 'label_withheld',
});
emit('capture-state', at(15, 46), {
  trigger: 'changed', capture_enabled: true, annotation_ui_enabled: true, show_system_labels: true,
});
emit('reflection', at(15, 50), {
  attempt_id: a7, encounter_id: e112, session_id: s1,
  route: ['another_character'], chosen: [114], chosen_via: ['searched'], note: 'synthetic note',
  labels_shown: true, system_label: labelFor(lines.map((l) => JSON.parse(l)).find((r) => r.id === a7)),
  label_version: LABEL_VERSION, label_verdict: 'agree',
  chosen_part: { meant: 113, given: 114, position: 1, via: 'swap', source: 'inferred' },
  near_miss_ask: 'name_it',
});
emit('annotation-amend', at(15, 55), {
  amends: n2, attempt_id: a2, session_id: s1,
  route: ['typo'], chosen: [], chosen_via: [], labels_shown: true,
});
emit('capture-state', at(16), { trigger: 'changed', capture_enabled: false, annotation_ui_enabled: true });
emit('capture-state', at(17), { trigger: 'changed', capture_enabled: true, annotation_ui_enabled: true });

// Session 2: a practice session and an Anki self-grade, after 14:00Z, so the local day in
// Brisbane (UTC+10) is the next one. That exercises the time zone in the day buckets.
const s2 = uuid();
const later = (minutes) => new Date(Date.UTC(2026, 8, 23, 15, minutes)).toISOString();
emit('capture-state', later(0), {
  trigger: 'session_start', session_id: s2, capture_enabled: true, annotation_ui_enabled: true,
  practice_session: true, review_kind: 'practice', settings: { ...settings, anki_mode: true },
  app_version: '1.0', app_build: '1', post_review: 'flagged',
});
answer(later(1), {
  subject_id: 101, axis: 'reading', raw: 'かさ', practice_session: true,
  checker_result: 'precise', is_correct: true, marked: true, context: 'practice',
  accepted_answers_snapshot: readingSnapshot(['かさ']), encounter_id: uuid(), session_id: s2,
});
answer(later(2), {
  subject_id: 113, axis: 'reading', raw: '', trail: [], is_correct: true, marked: true, context: 'anki',
  anki_combined: true, practice_session: true, encounter_id: uuid(), session_id: s2, assignment,
});

// The summary as shown (postreview flags, 2026-11-22): the setting, the rule's version, and per
// wrong attempt its mark, the gap line shown and why the walk includes it.
emit('summary-shown', later(3), {
  session_id: s1, setting: 'flagged', flag_version: 'postreview_flag_v1',
  rows: [
    { attempt_id: a1, mark: 'look', gap: 'closer', walk_reason: 'look' },
    { attempt_id: a2, mark: 'none', walk_reason: 'audit' },
  ],
});

const out = path.join(here, 'tsurukame-synthetic.jsonl');
fs.writeFileSync(out, lines.join('\n') + '\n');
console.log(`${lines.length} lines -> ${out}`);
