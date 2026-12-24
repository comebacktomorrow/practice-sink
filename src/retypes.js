// `report retypes`: what the next try did after a wrong one, across the whole history
// (David, 2026-11-23: "the overall history is probably far more interesting than what any one
// session can tell us").
//
// A wrong answer the review lets you try again leaves two answers in one encounter, on one axis.
// Until now the sink read a retype one way only: a Typo forgiven by a correct retype
// (`typo_retyped`). This compares every wrong try with the try after it, against the accepted
// answers, and says what the retype did:
//   fixed     the next try was right
//   same      the same text again
//   closer    nearer the nearest accepted answer (similarity up)
//   sideways  as near as before, but different (another part changed)
//   further   further from it (similarity down): more like a guess than a slip
//   gave_up   one character or nothing (typing "a" to get past it)
// by the account given in the review for the wrong try, and by whether the answer had been shown
// in between (a reveal in the encounter before the next try). It then asks the question that
// decides whether this earns a place in the flag rule: when the try was walked after the review,
// was its account changed more often after a retype that went sideways or further?
//
// A deliberate job over Layer 0, like `report postreview`: nothing user-facing calls it.

import { withAnswers } from './answers.js';
import { compareKey, nearest, wilsonLower } from './postreview.js';

const OUTCOMES = ['fixed', 'same', 'closer', 'sideways', 'further', 'gave_up'];

const accountOf = (route) => {
  if (!Array.isArray(route) || route.length === 0) return 'none';
  if (route.includes('another_character')) return 'item';
  return route[0];
};

const acceptedOf = (a) => {
  const snap = a.accepted_answers_snapshot ?? {};
  return a.axis === 'reading'
    ? [...(snap.primary ?? []), ...(snap.alternate ?? [])]
    : [...(snap.meanings ?? []), ...(snap.synonyms ?? [])];
};

/** What the next try did after a wrong one. */
export function outcome(axis, wrong, next, accepted) {
  if (next.is_correct === true) return 'fixed';
  const a = compareKey(axis, wrong);
  const b = compareKey(axis, next.text);
  if (a === b) return 'same';
  if ([...b].length <= 1) return 'gave_up';
  const before = nearest(axis, wrong, accepted).similarity;
  const after = nearest(axis, next.text, accepted).similarity;
  if (after > before + 0.0005) return 'closer';
  if (after < before - 0.0005) return 'further';
  return 'sideways';
}

const blank = () => Object.fromEntries(OUTCOMES.map((o) => [o, 0]));

export function retypeReport(db, { since = '0000-00-00' } = {}) {
  const stored = db
    .prepare("SELECT line FROM events WHERE kind IN ('answer', 'trial', 'annotation', 'reflection', 'reveal') AND ts >= ? ORDER BY ts, id")
    .all(since)
    .map((r) => JSON.parse(r.line));
  const events = withAnswers(stored);
  const answers = events.filter((e) => e.kind === 'answer' && e.producer === 'tsurukame'
    && typeof e.encounter_id === 'string' && (e.axis === 'reading' || e.axis === 'meaning'));
  const annotation = new Map();
  const reflections = new Map();
  for (const e of events) {
    if (e.kind === 'annotation') annotation.set(e.attempt_id, e); // the latest wins (ts order)
    if (e.kind === 'reflection') {
      const list = reflections.get(e.attempt_id) ?? [];
      list.push(e);
      reflections.set(e.attempt_id, list);
    }
  }
  const reveals = new Map();
  for (const e of events.filter((x) => x.kind === 'reveal' && typeof x.encounter_id === 'string')) {
    const list = reveals.get(e.encounter_id) ?? [];
    list.push(e.ts);
    reveals.set(e.encounter_id, list);
  }

  const groups = new Map();
  for (const a of answers) {
    const key = `${a.encounter_id}|${a.axis}`;
    const list = groups.get(key) ?? [];
    list.push(a);
    groups.set(key, list);
  }

  const out = {
    encounters: 0, pairs: 0,
    byAccount: { unseen: {}, seen: {} },
    walked: Object.fromEntries(OUTCOMES.map((o) => [o, { walked: 0, changed: 0 }])),
    items: new Map(),
  };
  for (const list of groups.values()) {
    if (list.length < 2) continue;
    let counted = false;
    for (let i = 0; i + 1 < list.length; i += 1) {
      const wrong = list[i];
      if (wrong.is_correct !== false) continue;
      const next = list[i + 1];
      counted = true;
      out.pairs += 1;
      const text = (a) => a.submitted_text ?? a.raw_text ?? '';
      const result = outcome(wrong.axis, text(wrong), { text: text(next), is_correct: next.is_correct },
        acceptedOf(wrong));
      const seen = (reveals.get(wrong.encounter_id) ?? []).some((t) => t > wrong.ts && t < next.ts);
      const account = accountOf(annotation.get(wrong.id)?.route);
      const table = out.byAccount[seen ? 'seen' : 'unseen'];
      (table[account] ??= blank())[result] += 1;

      // Walked after the review: was the account changed?
      // Only reflections that say kept or changed (pair screen v2, 2026-11-17, onwards).
      const after = (reflections.get(wrong.id) ?? []).filter((x) => typeof x.review_answer === 'string').at(-1);
      if (after) {
        out.walked[result].walked += 1;
        if (after.review_answer === 'changed') out.walked[result].changed += 1;
      }

      if (result === 'sideways' || result === 'further' || result === 'gave_up') {
        const key = `${wrong.subject_id}|${wrong.axis}`;
        const item = out.items.get(key) ?? { subject_id: wrong.subject_id, axis: wrong.axis, away: 0, examples: [] };
        item.away += 1;
        if (item.examples.length < 3) item.examples.push(`${text(wrong)} → ${text(next)}`);
        out.items.set(key, item);
      }
    }
    if (counted) out.encounters += 1;
  }
  for (const v of Object.values(out.walked)) v.lower95 = Math.round(wilsonLower(v.changed, v.walked) * 1000) / 1000;
  out.items = [...out.items.values()].sort((a, b) => b.away - a.away).slice(0, 15);
  return out;
}

export function printRetypes(r, name = (id) => `#${id}`) {
  console.log(`${r.pairs} retypes after a wrong try, in ${r.encounters} encounter-sides`);
  for (const side of ['unseen', 'seen']) {
    const rows = Object.entries(r.byAccount[side]);
    if (!rows.length) continue;
    console.log(side === 'unseen' ? 'before the answer was shown:' : 'after the answer was shown:');
    console.log(`  ${'account'.padEnd(14)}${OUTCOMES.map((o) => o.padStart(10)).join('')}`);
    for (const [account, counts] of rows.sort((a, b) => a[0].localeCompare(b[0]))) {
      console.log(`  ${account.padEnd(14)}${OUTCOMES.map((o) => String(counts[o]).padStart(10)).join('')}`);
    }
  }
  console.log('walked after the review, by what the retype did: changed of walked (lower 95%)');
  for (const o of OUTCOMES) {
    const v = r.walked[o];
    if (v.walked) console.log(`  ${o.padEnd(10)} ${v.changed} of ${v.walked} (${v.lower95})`);
  }
  if (r.items.length) {
    console.log('items whose retypes most often went sideways, further or gave up:');
    for (const i of r.items) console.log(`  ${name(i.subject_id)} ${i.axis}: ${i.away}  ${i.examples.join(', ')}`);
  }
}
