// `report replay`: would the learner's history have ranked the in-review tiles better than the
// phone's rule does? The first offline step of PLAN.md M7 (a model of the likely cause, scored by
// the learner's accounts). A deliberate job over Layer 0, like `report tiles`: the tiles shown and
// their sources are in the annotation events and nowhere else. It keeps nothing.
//
// For each in-review account that named an item from the tiles, three orders of the same tiles:
// - `rule`: the phone's own order, rebuilt from the sources each tile carried (the fork's
//   CandidateProvider.rank, rung1_local_v5). Rows from before 2026-09-28 do not say where the
//   chosen tile sat, so it is rebuilt; the rebuilt order of the other tiles is checked against
//   the order they were recorded in (`fidelity`), which says how far to trust it.
// - `history`: tiles the learner chose for this same asked item in earlier encounters first, by
//   how often; the rule breaks ties.
// - `history_both_ways`: the same, also counting accounts in the other direction (域 chosen for
//   領 counts for 領 chosen for 域).
// - `rule_with_meaning`: no history; the rule with one more piece of evidence on any tile the
//   terrain links to the asked item by meaning (close_meaning, shared_meaning, transitivity_pair:
//   the relations terrain-fit found predict meaning errors). The phone cannot do this today: the
//   terrain is not on it. David (2026-09-28): 域 and 領 share a concept; is that not evidence?
// - `history_with_meaning`: history first, `rule_with_meaning` breaking ties.
// - `rule_meaning_rare_parts`: `rule_with_meaning`, but a shared part is evidence only when it is
//   rare (David, 2026-09-28: 両 outranked 領 for 域 on the radical 一, which 68 subjects use).
//   Rare = not in the most-used tenth of parts of its kind (radicals, or kanji used as parts),
//   fixed before looking at the result and computed from the terrain.
// - `history_meaning_rare_parts`: history first, `rule_meaning_rare_parts` breaking ties.
// - `rule_meaning_same_slot` (terrain T6, 2026-09-28; fixed before running): `rule_with_meaning`,
//   but for an asked kanji a shared part is evidence only when both kanji have it in the same slot
//   (`same_slot_part`). Words keep "shares a kanji": layout does not apply to them.
// - `rule_meaning_slot_parts`: that, plus one more piece of evidence for a look-alike part in the
//   same slot (`similar_slot_part`), counting only look-alikes from the reviewed list or WaniKani's
//   own list (`curated_parts`, `visually_similar`), not the weak whole-character ones.
// terrain-fit round 4 found neither predicts error *rates*; whether they name the cause of a given
// answer is this report's question (REPORT-4.md §7.4: keep one only if it beats "shares any radical").
// Only accounts from *earlier encounters* count as history: a retry's account a minute later in the
// same encounter is the same moment, not history.
//
// Accounts found by search are scored apart: the tiles missed them, so an order cannot help, but
// history could have added them.

import { withAnswers } from './answers.js';
import { meaningKey } from './rollups.js';

const EXACT = new Set(['reading_exact', 'meaning_exact']);
const MEANING_LINKS = ['close_meaning', 'shared_meaning', 'transitivity_pair'];
const VERB = new Set(['intransitive_verb', 'transitive_verb', 'ichidan_verb', 'godan_verb', 'suru_verb']);
const ADJECTIVE = new Set(['na_adjective', 'i_adjective', 'no_adjective', 'adjective']);
// Parts of speech the fork does not know (kanji-terrain T5.1 keeps them; the phone drops them), so
// its affinity never sees them.
const UNKNOWN_TO_FORK = new Set(['verbal_noun', 'independent_noun', 'こそあど_word', 'オノマトペ']);

/**
 * The phone's candidate lists whose order `ruleOrder` rebuilds. v6 (fork, 2026-10-07) adds one
 * tie-break, the main meaning (`withMainMeaning`); v7 (2026-10-09) puts an exact match *as typed*
 * first among exact matches (`asTyped`). v5 tiles carry neither and rank as before.
 */
export const RANKED_VERSIONS = new Set(['rung1_local_v5', 'rung1_local_v6', 'rung1_local_v7']);
/** What each version's tiles need from `withMainMeaning` before `ruleOrder`. */
export const MEANING_RANKS = { rung1_local_v6: {}, rung1_local_v7: { asTyped: true } };
const versionsOf = (v) => (v instanceof Set ? v : new Set([v]));

const verbCore = (s) => (s.startsWith('to ') ? s.slice(3) : s);
/**
 * v6: each exact-English tile gets `main`, how main the English that matched is to it (2 primary,
 * 1 secondary, 0 another accepted meaning), as the fork's CandidateProvider computes it: the typed
 * text through the checker's normaliser, compared whole or (unless a verb was typed) without "to ".
 * v7 (`asTyped`): also `asTyped`, 1 when one of its accepted meanings is the typed text itself, with
 * no "to" dropped from either side ("carry" is 運 as typed; 運ぶ only without its "to").
 */
export function withMainMeaning(tiles, typed, terrain, { asTyped = false } = {}) {
  if (!terrain || typeof typed !== 'string') return tiles;
  const key = meaningKey(typed);
  const typedIsVerb = verbCore(key) !== key;
  const stmt = terrain.db.prepare('SELECT normalized, meaning_type FROM subject_meaning WHERE subject = ? AND accepted = 1');
  return tiles.map((t) => {
    if (!t.sources.includes('meaning_exact')) return t;
    const ranks = stmt.all(t.id)
      .filter((m) => m.normalized === key || (!typedIsVerb && verbCore(m.normalized) === verbCore(key)))
      .map((m) => (m.meaning_type === 'primary' ? 2 : m.meaning_type === 'secondary' ? 1 : 0));
    if (!ranks.length) return t;
    const out = { ...t, main: Math.max(...ranks) };
    if (asTyped) out.asTyped = stmt.all(t.id).some((m) => m.normalized === key) ? 1 : 0;
    return out;
  });
}

/** The fork's CandidateProvider.rank, over tiles `{ id, sources, main?, asTyped? }`, with `affinity(id)`. */
export function ruleOrder(tiles, affinity = () => 0) {
  const exact = (t) => t.sources.some((s) => EXACT.has(s));
  return [...tiles].sort((a, b) => {
    if (exact(a) !== exact(b)) return exact(a) ? -1 : 1;
    // v7: among exact matches, one as typed before one that needed a verb's "to" dropped.
    if (exact(a) && exact(b) && (a.asTyped ?? 0) !== (b.asTyped ?? 0)) return (b.asTyped ?? 0) - (a.asTyped ?? 0);
    if (a.sources.length !== b.sources.length) return b.sources.length - a.sources.length;
    const fa = affinity(a.id);
    const fb = affinity(b.id);
    if (fa !== fb) return fb - fa;
    const la = a.sources.includes('visually_similar');
    const lb = b.sources.includes('visually_similar');
    if (la !== lb) return la ? -1 : 1;
    const sa = a.sources.includes('shares_kanji');
    const sb = b.sources.includes('shares_kanji');
    if (sa !== sb) return sa ? -1 : 1;
    const ma = a.main ?? -1;
    const mb = b.main ?? -1;
    if (ma !== mb) return mb - ma;
    return a.id - b.id;
  });
}

/** The fork's affinity: 2 same type and (vocabulary) a shared broad part of speech, 1 same type. */
function affinityFor(asked, typeOf, classesOf) {
  const askedType = typeOf(asked);
  return (id) => {
    if (!askedType || typeOf(id) !== askedType) return 0;
    if (askedType !== 'vocabulary') return 1;
    const a = classesOf(asked);
    const b = classesOf(id);
    return [...a].some((c) => b.has(c)) ? 2 : 1;
  };
}

function rankOf(order, id) {
  const i = order.findIndex((t) => t.id === id);
  return i === -1 ? null : i;
}

export function replay(db, terrain, { since = '0000-00-00', version = RANKED_VERSIONS } = {}) {
  const versions = versionsOf(version);
  const stored = db
    .prepare("SELECT kind, ts, line FROM events WHERE kind IN ('answer', 'trial', 'annotation', 'annotation-amend', 'reflection') ORDER BY ts, id")
    .all()
    .map((r) => ({ ...JSON.parse(r.line), kind: r.kind, ts: r.ts }));
  // A trial is read as the answer it is (answers.js); one that is not an answer drops out.
  const rows = withAnswers(stored).filter((r) => r.kind !== 'trial');
  const answers = new Map(rows.filter((r) => r.kind === 'answer').map((r) => [r.id, r]));

  const typeStmt = db.prepare('SELECT type FROM subject_ref WHERE id = ?').pluck();
  const typeOf = (id) => {
    const t = typeStmt.get(id);
    return t === 'kana_vocabulary' ? 'kana_vocabulary' : t ?? null;
  };
  const posStmt = terrain ? terrain.db.prepare('SELECT part_of_speech FROM part_of_speech WHERE subject = ?').pluck() : null;
  const classesOf = (id) => new Set((posStmt ? posStmt.all(id) : [])
    .filter((p) => !UNKNOWN_TO_FORK.has(p))
    .map((p) => (VERB.has(p) ? 'verb' : ADJECTIVE.has(p) ? 'adjective' : p)));

  // Every account, in time order: which item was asked, which was chosen, in which encounter. An
  // amendment replaces its attempt's earlier account from its own time on.
  const accounts = [];
  for (const r of rows.filter((x) => x.kind !== 'answer')) {
    const answer = answers.get(r.attempt_id);
    const chosen = Array.isArray(r.chosen) ? r.chosen : [];
    if (!answer || chosen.length === 0) continue;
    accounts.push({ ts: r.ts, attempt: r.attempt_id, encounter: answer.encounter_id ?? r.attempt_id,
      asked: answer.subject_id, chosen: chosen.filter((c) => c !== answer.subject_id) });
  }
  /** Earlier accounts from other encounters: chosen item → how many times, for `asked`. */
  const historyFor = (asked, before, encounter, bothWays) => {
    const latest = new Map();
    for (const a of accounts) {
      if (a.ts >= before) break;
      if (a.encounter === encounter) continue;
      if (a.asked === asked || (bothWays && a.chosen.includes(asked))) latest.set(a.attempt, a);
    }
    const counts = new Map();
    for (const a of latest.values()) {
      const named = a.asked === asked ? a.chosen : [a.asked];
      for (const c of named) counts.set(c, (counts.get(c) ?? 0) + 1);
    }
    return counts;
  };
  const linked = terrain
    ? terrain.db.prepare(`SELECT 1 FROM neighbour WHERE subject = ? AND other = ? AND type IN (${MEANING_LINKS.map(() => '?').join(', ')}) LIMIT 1`).pluck()
    : null;
  // Parts, and which are too common to be evidence (the most-used tenth of each kind).
  const partsStmt = terrain
    ? terrain.db.prepare(`SELECT r.b AS id, s.type, s.component_of_count AS uses FROM relation r
         JOIN subject s ON s.id = r.b WHERE r.type = 'has_component' AND r.a = ?`)
    : null;
  const tenth = new Map();
  if (terrain) {
    for (const type of ['radical', 'kanji']) {
      const uses = terrain.db.prepare('SELECT component_of_count FROM subject WHERE type = ? AND component_of_count > 0 ORDER BY 1').pluck().all(type);
      tenth.set(type, uses[Math.floor(0.9 * (uses.length - 1))]);
    }
  }
  const rareShared = (asked, other) => {
    if (!partsStmt) return false;
    const mine = new Set(partsStmt.all(asked).map((p) => p.id));
    return partsStmt.all(other).some((p) => mine.has(p.id) && p.uses <= (tenth.get(p.type) ?? Infinity));
  };
  const rareParts = (tiles, asked) => tiles.map((t) => (t.sources.includes('shares_kanji') && !rareShared(asked, t.id)
    ? { ...t, sources: t.sources.filter((s) => s !== 'shares_kanji') } : t));
  const relationOf = terrain
    ? terrain.db.prepare('SELECT evidence FROM neighbour WHERE subject = ? AND other = ? AND type = ?').pluck()
    : null;
  const hasT6 = relationOf ? terrain.db.prepare("SELECT 1 FROM relation WHERE type = 'same_slot_part' LIMIT 1").pluck().get() === 1 : false;
  const sameSlot = (tiles, asked) => (typeOf(asked) !== 'kanji' || !hasT6 ? tiles : tiles.map((t) => (
    t.sources.includes('shares_kanji') && !relationOf.get(asked, t.id, 'same_slot_part')
      ? { ...t, sources: t.sources.filter((s) => s !== 'shares_kanji') } : t)));
  const closeLookAlike = (asked, other) => {
    const e = hasT6 ? relationOf.get(asked, other, 'similar_slot_part') : null;
    if (!e) return false;
    return JSON.parse(e).via.some((v) => (v.found_by ?? []).some((f) => f === 'curated_parts' || f === 'visually_similar'));
  };
  const slotLookAlikes = (tiles, asked) => tiles.map((t) => (closeLookAlike(asked, t.id)
    ? { ...t, sources: [...t.sources, 'slot_look_alike'] } : t));
  const withMeaning = (tiles, asked) => tiles.map((t) => (linked && linked.get(asked, t.id, ...MEANING_LINKS)
    ? { ...t, sources: [...t.sources, 'terrain_meaning'] } : t));
  const byHistory = (tiles, counts, rule) => {
    const ruleRank = new Map(rule.map((t, i) => [t.id, i]));
    return [...tiles].sort((a, b) => (counts.get(b.id) ?? 0) - (counts.get(a.id) ?? 0) || ruleRank.get(a.id) - ruleRank.get(b.id));
  };

  const score = () => ({ n: 0, first: 0, rankSum: 0, reciprocal: 0 });
  const out = {
    version: [...versions].join(' + '), scored: 0, withHistory: 0, fidelity: { checked: 0, agree: 0 }, recorded: { checked: 0, agree: 0 },
    all: {}, whereHistory: {}, commonParts: Object.fromEntries(tenth),
    searched: { n: 0, historyNamed: 0 }, changes: [],
  };
  const add = (s, rank) => {
    s.n += 1;
    if (rank === 0) s.first += 1;
    s.rankSum += rank;
    s.reciprocal += 1 / (rank + 1);
  };

  for (const r of rows.filter((x) => x.kind === 'annotation' && x.ts >= since)) {
    const answer = answers.get(r.attempt_id);
    const chosen = Array.isArray(r.chosen) ? r.chosen : [];
    if (!answer || chosen.length === 0 || chosen[0] === answer.subject_id) continue;
    const via = Array.isArray(r.chosen_via) ? r.chosen_via[0] : null;
    const target = chosen[0];
    const encounter = answer.encounter_id ?? r.attempt_id;
    if (via === 'searched' || via === 'typed') {
      out.searched.n += 1;
      if (historyFor(answer.subject_id, r.ts, encounter, true).has(target)) out.searched.historyNamed += 1;
      continue;
    }
    if (!versions.has(r.candidate_source)) continue;
    const offered = (Array.isArray(r.offered) ? r.offered : []).map((o) => ({ id: o.subject_id, sources: o.sources ?? [] }));
    const shown = [...offered, { id: target, sources: Array.isArray(r.chosen_sources?.[0]) ? r.chosen_sources[0] : [] }];
    const ranks = MEANING_RANKS[r.candidate_source];
    const tiles = ranks && answer.axis === 'meaning'
      ? withMainMeaning(shown, answer.raw_text ?? answer.submitted_text, terrain, ranks) : shown;
    const rule = ruleOrder(tiles, affinityFor(answer.subject_id, typeOf, classesOf));

    // How far to trust the rebuilt order: the other tiles, in the order the phone showed them.
    if (r.tile_order !== 'shuffled') {
      out.fidelity.checked += 1;
      const rebuilt = rule.filter((t) => t.id !== target).map((t) => t.id);
      if (rebuilt.join() === offered.map((t) => t.id).join()) out.fidelity.agree += 1;
    }
    // Where the phone recorded the chosen tile's place (fork 2026-09-28), check the rebuild on it.
    const recordedAt = Array.isArray(r.chosen_positions) ? r.chosen_positions[0] : null;
    if (r.tile_order === 'ranked' && Number.isInteger(recordedAt)) {
      out.recorded.checked += 1;
      if (rankOf(rule, target) === recordedAt) out.recorded.agree += 1;
    }

    const counts = historyFor(answer.subject_id, r.ts, encounter, false);
    const both = historyFor(answer.subject_id, r.ts, encounter, true);
    const affinity = affinityFor(answer.subject_id, typeOf, classesOf);
    const ruleMeaning = ruleOrder(withMeaning(tiles, answer.subject_id), affinity);
    const orders = {
      rule, history: byHistory(tiles, counts, rule), history_both_ways: byHistory(tiles, both, rule),
      rule_with_meaning: ruleMeaning, history_with_meaning: byHistory(ruleMeaning, both, ruleMeaning),
    };
    const ruleRare = ruleOrder(rareParts(withMeaning(tiles, answer.subject_id), answer.subject_id), affinity);
    orders.rule_meaning_rare_parts = ruleRare;
    orders.history_meaning_rare_parts = byHistory(ruleRare, both, ruleRare);
    if (hasT6) {
      const meaningTiles = withMeaning(tiles, answer.subject_id);
      orders.rule_meaning_same_slot = ruleOrder(sameSlot(meaningTiles, answer.subject_id), affinity);
      orders.rule_meaning_slot_parts = ruleOrder(slotLookAlikes(sameSlot(meaningTiles, answer.subject_id), answer.subject_id), affinity);
    }
    out.scored += 1;
    const hasHistory = [...both.keys()].some((id) => tiles.some((t) => t.id === id));
    if (hasHistory) out.withHistory += 1;
    for (const [name, order] of Object.entries(orders)) {
      const rank = rankOf(order, target);
      add(out.all[name] ??= score(), rank);
      if (hasHistory) add(out.whereHistory[name] ??= score(), rank);
    }
    const before = rankOf(rule, target);
    const after = rankOf(orders.history_both_ways, target);
    if (before !== after) {
      out.changes.push({ ts: r.ts, asked: answer.subject_id, chosen: target, rule: before, history: after,
        historyTop: orders.history_both_ways[0].id });
    }
  }
  return out;
}
