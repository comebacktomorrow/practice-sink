// `report tiles`: how well the phone's candidate tiles served the accounts (PLAN.md M6: rung-1
// precision and recall per candidate source; proposal §7a), and the T4b gate (ML addendum §28.5:
// of the items found by searching past the tiles, how many have no relation in the terrain).
//
// A deliberate job over Layer 0 ("a new detector run over old data", BRIEF.md §4), like
// `report readings`: nothing user-facing calls it, and it keeps nothing.
//
// What the phone stores bounds what can be measured. An annotation keeps the tiles it offered
// *except* the one chosen (whose sources are `chosen_sources`), so the chosen tile's position in
// the list is not recorded; what is measurable is which sources the chosen tile carried, how many
// tiles each source put on screen, and how often the account had to leave the tiles for search.

import { withAnswers } from './answers.js';
import { RANKED_VERSIONS } from './replay.js';

const byId = (rows) => new Map(rows.map((r) => [r.id, r]));

// One step further, for a pair with no direct relation (2026-09-27: 低 → 短 was reported unrelated,
// but 低 shares "Low" with 低い, which also takes "Short", 短's English). Only relations that tie
// two items closely are followed: a shared part, reading or kanji joins almost anything to
// anything in two steps, so those are not.
const HOP_TYPES = ['has_component', 'shared_meaning', 'twin', 'transitivity_pair', 'visually_similar', 'close_meaning'];

// Containment, followed to the bottom (LABELS-V4.md §3.6): a word contains its kanji, a kanji its
// radicals, and a radical that is also a kanji (its twin) contains that kanji's parts. 資金 ⊃ 資 ⊃ 次
// (radical) = 次 (kanji) ⊃ 欠 is four steps, past the two-step look above, and is not a guess.
const CONTAINS_DEPTH = 6;

/** The path from `whole` down to `part` ([whole, ..., part], each step 'has' or 'twin'), or null. */
function containsPath(db, whole, part) {
  const down = db.prepare(
    `SELECT other AS next, CASE type WHEN 'twin' THEN 'twin' ELSE 'has' END AS how FROM neighbour
      WHERE subject = ? AND (type = 'twin' OR (type = 'has_component' AND direction = 'to'))`);
  const seen = new Map([[whole, null]]);
  let frontier = [whole];
  for (let depth = 0; depth < CONTAINS_DEPTH && frontier.length; depth += 1) {
    const next = [];
    for (const id of frontier) {
      for (const r of down.all(id)) {
        if (seen.has(r.next)) continue;
        seen.set(r.next, { from: id, how: r.how });
        if (r.next === part) {
          const path = [{ id: part, how: r.how }];
          for (let at = seen.get(part).from; at !== whole; at = seen.get(at).from) path.unshift({ id: at, how: seen.get(at).how });
          return [{ id: whole, how: null }, ...path];
        }
        next.push(r.next);
      }
    }
    frontier = next;
  }
  return null;
}

export function tileReport(db, terrain, { since = '0000-00-00', version = RANKED_VERSIONS } = {}) {
  const versions = version instanceof Set ? version : new Set([version]);
  const stored = db
    .prepare("SELECT kind, ts, line FROM events WHERE kind IN ('answer', 'trial', 'annotation', 'reflection') AND ts >= ? ORDER BY ts, id")
    .all(since)
    .map((r) => JSON.parse(r.line));
  // A trial is read as the answer it is (answers.js); one that is not an answer drops out.
  const events = withAnswers(stored).filter((e) => e.kind !== 'trial');
  const answers = byId(events.filter((e) => e.kind === 'answer'));
  const annotations = events.filter((e) => e.kind === 'annotation' && versions.has(e.candidate_source));

  const out = {
    version: [...versions].join(' + '), annotations: annotations.length, categories: 0, offered: 0, searched: 0, typed: 0, itself: 0,
    tiles: [], sources: {}, searchedPairs: [],
    // Where the chosen tile sat, by the order shown (fork 2026-09-28, PLAN.md M7): `ranked`, or
    // `shuffled` for the one attempt in five whose order carries no information. `chance` sums
    // 1 / tiles shown, the first-position picks expected if position did not matter.
    positions: {},
  };
  const source = (s) => (out.sources[s] ??= { shown: 0, chosen: 0 });

  for (const a of annotations) {
    const asked = answers.get(a.attempt_id)?.subject_id ?? null;
    const chosen = Array.isArray(a.chosen) ? a.chosen : [];
    const via = Array.isArray(a.chosen_via) ? a.chosen_via[0] : null;
    if (chosen.length === 0) {
      out.categories += 1;
      continue;
    }
    if (chosen.includes(asked)) {
      // The search once let the asked item itself be chosen (TAXONOMY.md §11c); not a candidate.
      out.itself += 1;
      continue;
    }
    if (via === 'searched' || via === 'typed') {
      out[via] += 1;
      out.searchedPairs.push({ kind: 'annotation', asked, chosen: chosen[0], ts: a.ts });
      continue;
    }
    out.offered += 1;
    const offered = Array.isArray(a.offered) ? a.offered : [];
    const chosenSources = Array.isArray(a.chosen_sources?.[0]) ? a.chosen_sources[0] : [];
    out.tiles.push(offered.length + chosen.length);
    const at = Array.isArray(a.chosen_positions) ? a.chosen_positions[0] : null;
    if (typeof a.tile_order === 'string' && Number.isInteger(at)) {
      const p = (out.positions[a.tile_order] ??= { n: 0, first: 0, chance: 0, at: {} });
      p.n += 1;
      if (at === 0) p.first += 1;
      p.chance += 1 / (offered.length + chosen.length);
      p.at[at] = (p.at[at] ?? 0) + 1;
    }
    for (const t of offered) for (const s of t.sources ?? []) source(s).shown += 1;
    for (const s of chosenSources) {
      source(s).shown += 1;
      source(s).chosen += 1;
    }
  }
  // Accounts after the review that were found by search are gate evidence too.
  for (const r of events.filter((e) => e.kind === 'reflection')) {
    const via = Array.isArray(r.chosen_via) ? r.chosen_via[0] : null;
    const asked = answers.get(r.attempt_id)?.subject_id ?? null;
    if (via === 'searched' && Array.isArray(r.chosen) && r.chosen[0] && r.chosen[0] !== asked) {
      out.searchedPairs.push({ kind: 'reflection', asked, chosen: r.chosen[0], ts: r.ts });
    }
  }

  // The gate: does the terrain relate each searched pair at all, and how?
  const relations = terrain
    ? terrain.db.prepare('SELECT type, evidence FROM neighbour WHERE subject = ? AND other = ?')
    : null;
  const hops = terrain
    ? terrain.db.prepare(
      `SELECT n.other AS via, n.type AS first, m.type AS second FROM neighbour n
         JOIN neighbour m ON m.subject = n.other AND m.other = ?
        WHERE n.subject = ? AND n.other NOT IN (?, ?)
          AND n.type IN (${HOP_TYPES.map(() => '?').join(', ')}) AND m.type IN (${HOP_TYPES.map(() => '?').join(', ')})
        ORDER BY n.other, n.type, m.type`)
    : null;
  for (const p of out.searchedPairs) {
    const rows = relations ? relations.all(p.asked, p.chosen) : [];
    p.relations = [...new Set(rows.map((r) => r.type))].sort();
    const close = rows.find((r) => r.type === 'close_meaning');
    if (close) {
      const e = JSON.parse(close.evidence);
      p.closeMeaning = { cosine: e.cosine, mutualTop10: e.a_ranks_b <= 10 && e.b_ranks_a <= 10 };
    }
    if (terrain && p.relations.length === 0) {
      const path = containsPath(terrain.db, p.asked, p.chosen) ?? containsPath(terrain.db, p.chosen, p.asked);
      if (path) p.contains = path;
    }
    if (hops && p.relations.length === 0) {
      const found = hops.all(p.chosen, p.asked, p.asked, p.chosen, ...HOP_TYPES, ...HOP_TYPES);
      const byVia = new Map();
      for (const h of found) {
        const v = byVia.get(h.via) ?? { via: h.via, first: new Set(), second: new Set() };
        v.first.add(h.first);
        v.second.add(h.second);
        byVia.set(h.via, v);
      }
      p.twoSteps = [...byVia.values()].map((v) => ({ via: v.via, first: [...v.first], second: [...v.second] }));
    }
  }
  return out;
}
