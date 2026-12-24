// The post-review flag rule, and `report postreview` (spec: "Post-review that asks only when it
// should", 2026-11-22, the japanese-apps docs thread; follows "When can reviews ask less?").
//
// After a review the summary marks each wrong answer: `warn` (no account was given), `look` (the
// account given in the review is worth a second look), or `none`. A Capture setting decides which
// rows the summary walks through. The phone works the mark out itself, offline, so the rule reads
// only what the phone already holds; this file is the same rule in JavaScript, and both copies are
// held to the hand-written vectors in test/fixtures/postreview-flag.json (the fork's
// ios/Capture/PostReviewFlag.swift and PostReviewFlagTest). Change the rule only as a new version
// (`postreview_flag_v2`) with new vectors: the phone never retunes itself.
//
// The rule, v1 (the spec's table):
//   - no account                                   -> warn, never look
//   - an item named (tile or search)               -> none
//   - the same account as the last time this same wrong answer was typed (a repeat) -> none
//   - Near Miss: a give-up, or a first-time wrong answer that was hesitant or far   -> look
//   - Forgot: a give-up, or close to the right answer                            -> look
//   - Ask again (stored `typo`): far from every accepted answer                  -> look
// A look whose account and answer disagree carries a gap line: Forgot but close is `closer`; Near
// Miss or Ask again but far is `further`.

import { normalise } from './kanadiff.js';
import { meaningKey } from './rollups.js';

export const FLAG_VERSION = 'postreview_flag_v1';
/** Similarity at or above this is close; under FAR is far (spec, first cut). */
export const CLOSE = 0.7;
export const FAR = 0.5;
/** First key later than this, in ms from the question appearing, is hesitant. */
export const HESITANT_MS = 6000;

/** The typed text as compared: kana folded to hiragana for a reading, the checker's key for a meaning. */
export function compareKey(axis, text) {
  return axis === 'reading' ? normalise(text ?? '') : meaningKey(text ?? '');
}

/** Edit distance over code points (insert, delete, substitute, each 1). */
export function editDistance(a, b) {
  const x = [...a];
  const y = [...b];
  let prev = Array.from({ length: y.length + 1 }, (_, j) => j);
  for (let i = 1; i <= x.length; i += 1) {
    const row = [i];
    for (let j = 1; j <= y.length; j += 1) {
      row.push(Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (x[i - 1] === y[j - 1] ? 0 : 1)));
    }
    prev = row;
  }
  return prev[y.length];
}

/** 1 - distance / longer length, against the nearest accepted answer, rounded to 3 places. */
export function nearest(axis, typed, accepted) {
  const key = compareKey(axis, typed);
  let best = null;
  for (const a of accepted ?? []) {
    const target = compareKey(axis, a);
    if (!target) continue;
    const distance = editDistance(key, target);
    const longer = Math.max([...key].length, [...target].length);
    const similarity = longer === 0 ? 1 : 1 - distance / longer;
    if (!best || similarity > best.similarity) best = { similarity, distance, against: target };
  }
  if (!best) return { similarity: 0, distance: [...key].length, against: null };
  return { ...best, similarity: Math.round(best.similarity * 1000) / 1000 };
}

const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

/**
 * The mark for one wrong answer.
 *
 * input: {
 *   axis: 'reading' | 'meaning',
 *   typed: the text as checked (`submitted_text`); the rule takes its compare key,
 *   accepted: the accepted answers (a reading's primary and alternate readings; a meaning's
 *             meanings and synonyms),
 *   first_input_ms: ms from the question appearing to the first key, or null,
 *   trail: the edit trail's texts, in order,
 *   route: the in-review account's route ([] or null for none),
 *   repeat: null when this wrong answer was never typed before in another encounter; otherwise
 *           { route } of the last time it was (route [] when that time had no account),
 *   overridden: marked correct afterwards (optional),
 * }
 * returns { mark: 'none' | 'warn' | 'look', gap: 'closer' | 'further' | null, similarity, why: [] }
 */
export function flag(input) {
  const route = Array.isArray(input.route) ? input.route : [];
  const near = nearest(input.axis, input.typed, input.accepted);
  const out = (mark, why, gap = null) => ({ mark, gap: mark === 'look' ? gap : null, similarity: near.similarity, why });
  if (input.overridden) return out('none', ['overridden']);
  if (route.length === 0) return out('warn', ['no_account']);
  if (route.includes('another_character')) return out('none', ['item_named']);
  if (input.repeat && Array.isArray(input.repeat.route) && same(input.repeat.route, route)) {
    return out('none', ['same_as_last_time']);
  }
  const giveUp = [...compareKey(input.axis, input.typed)].length <= 1;
  const close = near.similarity >= CLOSE;
  const far = near.similarity < FAR;
  const trail = Array.isArray(input.trail) ? input.trail : [];
  // Erasing: a step that is the step before with its end taken off. A step that is merely shorter
  // is not: the kana keyboard turns "とts" into "とつ".
  const erased = trail.some((t, i) => i > 0 && [...t].length < [...trail[i - 1]].length && trail[i - 1].startsWith(t));
  const slow = Number.isFinite(input.first_input_ms) && input.first_input_ms > HESITANT_MS;
  switch (route[0]) {
    case 'near_miss': {
      if (giveUp) return out('look', ['give_up'], 'further');
      if (input.repeat) return out('none', ['repeat']);
      const why = [slow && 'slow_start', erased && 'erased', far && 'far'].filter(Boolean);
      return why.length ? out('look', ['first_time', ...why], far ? 'further' : null) : out('none', ['first_time']);
    }
    case 'drew_a_blank':
      if (giveUp) return out('look', ['give_up']);
      return close ? out('look', ['close'], 'closer') : out('none', []);
    case 'typo':
      return far ? out('look', ['far'], 'further') : out('none', []);
    default:
      return out('none', []);
  }
}

// ── the report ───────────────────────────────────────────────────────────────

const parse = (rows) => rows.map((r) => JSON.parse(r.line));

/** The rule's input for one wrong answer, from the sink's events. */
export function inputFor(answer, account, repeat, overridden = false) {
  const axis = answer.axis;
  const snap = answer.accepted_answers_snapshot ?? {};
  const accepted = axis === 'reading'
    ? [...(snap.primary ?? []), ...(snap.alternate ?? [])]
    : [...(snap.meanings ?? []), ...(snap.synonyms ?? [])];
  const t0 = Date.parse(answer.presented_at ?? '');
  const t1 = Date.parse(answer.first_input_at ?? '');
  return {
    axis,
    typed: answer.submitted_text ?? answer.raw_text ?? '',
    accepted,
    first_input_ms: Number.isFinite(t0) && Number.isFinite(t1) ? Math.round(t1 - t0) : null,
    trail: Array.isArray(answer.edit_trail) ? answer.edit_trail.map((e) => e.text ?? '') : [],
    route: account?.route ?? [],
    repeat,
    overridden,
  };
}

/** Wilson score interval's lower bound at 95%. */
export function wilsonLower(k, n) {
  if (n === 0) return 0;
  const z = 1.96;
  const p = k / n;
  const centre = p + (z * z) / (2 * n);
  const margin = z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n));
  return Math.max(0, (centre - margin) / (1 + (z * z) / n));
}

/**
 * `report postreview`: every summary the phone showed since `since`, its marks recomputed here and
 * compared, and on the rows walked for the audit share (and under All) how often the account was
 * changed afterwards, by mark and by account.
 */
export function postreviewReport(db, { since = '0000-00-00' } = {}) {
  const summaries = parse(db.prepare("SELECT line FROM events WHERE kind = 'summary-shown' AND ts >= ? ORDER BY ts, id").all(since));
  const lineById = db.prepare('SELECT kind, line FROM events WHERE id = ?');
  const accountsOf = db.prepare(
    "SELECT kind, ts, line FROM events WHERE kind IN ('annotation', 'reflection', 'override') AND json_extract(line, '$.attempt_id') = ? ORDER BY ts, id");
  const wrongBefore = db.prepare(
    `SELECT w.attempt_id, w.encounter_id FROM wrong_answer w JOIN events e ON e.id = w.attempt_id
      WHERE w.subject_id = ? AND w.axis = ? AND w.text = ? AND e.ts < ? AND w.attempt_id != ?
      ORDER BY e.ts DESC`);
  const keyOf = db.prepare(
    'SELECT w.subject_id, w.axis, w.text, w.encounter_id, e.ts FROM wrong_answer w JOIN events e ON e.id = w.attempt_id WHERE w.attempt_id = ?');

  const answerOf = (id) => {
    const row = lineById.get(id);
    if (!row) return null;
    const e = JSON.parse(row.line);
    return e.kind === 'trial' || e.kind === 'answer' ? e : null;
  };
  const out = { summaries: summaries.length, rows: 0, matched: 0, differ: [], missing: 0, walks: {}, byAccount: {} };
  const bucket = (o, k) => (o[k] ??= { walked: 0, changed: 0 });

  for (const s of summaries) {
    for (const row of Array.isArray(s.rows) ? s.rows : []) {
      out.rows += 1;
      const answer = answerOf(row.attempt_id);
      const key = keyOf.get(row.attempt_id);
      if (!answer || !key) {
        out.missing += 1;
        continue;
      }
      const events = accountsOf.all(row.attempt_id).map((r) => ({ kind: r.kind, ts: r.ts, ...JSON.parse(r.line) }));
      const annotation = events.filter((e) => e.kind === 'annotation' && e.ts <= s.ts).pop() ?? null;
      const overridden = events.some((e) => e.kind === 'override' && e.ts <= s.ts);
      let repeat = null;
      for (const earlier of wrongBefore.all(key.subject_id, key.axis, key.text, key.ts, row.attempt_id)) {
        if (earlier.encounter_id && earlier.encounter_id === key.encounter_id) continue;
        const last = accountsOf.all(earlier.attempt_id).filter((r) => r.kind === 'annotation').pop();
        repeat = { route: last ? JSON.parse(last.line).route ?? [] : [] };
        break;
      }
      const ours = flag(inputFor(answer, annotation, repeat, overridden));
      if (ours.mark === row.mark && (ours.gap ?? null) === (row.gap ?? null)) out.matched += 1;
      else out.differ.push({ attempt_id: row.attempt_id, phone: { mark: row.mark, gap: row.gap ?? null }, sink: ours });

      if (!row.walk_reason) continue;
      const after = events.filter((e) => e.kind === 'reflection' && e.ts > s.ts).pop();
      if (!after) continue; // walked past without a word: nothing to count
      const changed = after.review_answer === 'changed';
      const route = annotation?.route?.[0] ?? 'none';
      const reason = row.walk_reason === 'audit' || row.walk_reason === 'all' ? `${row.walk_reason}:${row.mark}` : row.walk_reason;
      const w = bucket(out.walks, reason);
      w.walked += 1;
      if (changed) w.changed += 1;
      const a = bucket(out.byAccount, `${route}:${row.mark}`);
      a.walked += 1;
      if (changed) a.changed += 1;
    }
  }
  for (const o of [out.walks, out.byAccount]) {
    for (const v of Object.values(o)) v.lower95 = Math.round(wilsonLower(v.changed, v.walked) * 1000) / 1000;
  }
  // The flag's miss rate is the change rate on unflagged rows the audit share walked. Worth a new
  // version when its lower bound clears a tenth, or when flagged rows change no more than those.
  const missed = out.walks['audit:none'];
  const caught = out.walks.look;
  out.proposals = [];
  if (missed && missed.lower95 > 0.1) {
    out.proposals.push(`unflagged rows were changed ${missed.changed} of ${missed.walked} times (lower bound ${missed.lower95}): flag more (loosen ${HESITANT_MS} ms or FAR ${FAR})`);
  }
  if (missed && caught && caught.walked >= 10 && caught.changed / caught.walked <= missed.changed / Math.max(missed.walked, 1)) {
    out.proposals.push('flagged rows were changed no more often than unflagged ones: the rule is not separating them');
  }
  return out;
}

export function printPostreview(r) {
  console.log(`${r.summaries} summaries, ${r.rows} rows; marks recomputed here: ${r.matched} match, ${r.differ.length} differ, ${r.missing} without their answer`);
  for (const d of r.differ.slice(0, 20)) {
    console.log(`  ${d.attempt_id}: phone ${d.phone.mark}${d.phone.gap ? `/${d.phone.gap}` : ''}, sink ${d.sink.mark}${d.sink.gap ? `/${d.sink.gap}` : ''} (${d.sink.why.join(', ')})`);
  }
  const table = (title, o) => {
    const keys = Object.keys(o).sort();
    if (!keys.length) return;
    console.log(title);
    for (const k of keys) {
      const v = o[k];
      console.log(`  ${k.padEnd(24)} changed ${v.changed} of ${v.walked} (lower 95% ${v.lower95})`);
    }
  };
  table('walked, by why the walk included it:', r.walks);
  table('walked, by in-review account and mark:', r.byAccount);
  for (const p of r.proposals) console.log(`proposal: ${p}`);
}
