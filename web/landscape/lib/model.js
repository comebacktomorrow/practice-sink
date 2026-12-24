// The landscape's model: one set of data every part of the page draws from, the shuffled twin, and
// the statistics (docs/proposals/LANDSCAPE-BUILD-BRIEF.md). Pure: no DOM and no Node, so the page
// and the sink (src/landscape.js, in its worker) run the same code, as the prototypes did
// (viz/web/lib/model.js, which this is ported from).

/** Relation types grouped into the kinds the page shows, in a fixed order. */
export const KINDS = [
  { key: 'look', label: 'looks alike', types: ['visually_similar', 'shape_neighbour', 'similar_slot_part', 'same_slot_part'] },
  { key: 'parts', label: 'shares a part', types: ['shared_component', 'has_component'] },
  { key: 'sound', label: 'sounds alike', types: ['shared_reading', 'phonetic_series', 'sounds_alike'] },
  { key: 'meaning', label: 'means alike', types: ['shared_meaning', 'close_meaning', 'anticipated_confusion', 'near_synonym', 'antonym'] },
  { key: 'words', label: 'same word family', types: ['kanji_in_word', 'shared_kanji', 'transitivity_pair', 'part_of_speech_pair', 'same_word', 'alternative_kanji', 'see_also'] },
  { key: 'twin', label: 'same characters', types: ['twin'] },
];
export const KIND_OF = Object.fromEntries(KINDS.flatMap((k) => k.types.map((t) => [t, k.key])));

/** Short names for relation types, as a person would say them. */
export const TYPE_LABEL = {
  visually_similar: 'WaniKani look-alike', shape_neighbour: 'similar shape', similar_slot_part: 'look-alike part, same place',
  same_slot_part: 'same part, same place', shared_component: 'shares a part', has_component: 'is a part of',
  kanji_in_word: 'a kanji and its word',
  shared_reading: 'same reading', phonetic_series: 'same sound part', sounds_alike: 'readings one kana apart', shared_meaning: 'same English',
  close_meaning: 'close English', anticipated_confusion: "WaniKani's warning", near_synonym: 'dictionary synonym',
  antonym: 'opposite', shared_kanji: 'shares a kanji', transitivity_pair: 'transitivity pair',
  part_of_speech_pair: 'same word, other ending', same_word: 'same word', alternative_kanji: 'other spelling',
  see_also: 'dictionary cross-reference', twin: 'same characters',
};

const SHORT_TYPE = { kanji: 'kanji', vocabulary: 'word', kana_vocabulary: 'word', radical: 'radical' };
export const pairKey = (a, b) => (a < b ? a * 16384 + b : b * 16384 + a);

/**
 * The model, from the two payloads: the atlas (per terrain version: every granted subject, its
 * place on each map and the regions) and the learner's (per change: learnt items, answers,
 * confusions, tile screens, and the relations among learnt items).
 */
export function prepare(atlas, learner) {
  const S = atlas.subjects;
  const items = new Map();
  const index = new Map();
  S.id.forEach((id, i) => {
    index.set(id, i);
    // g, j, f: Jōyō grade, old-JLPT level, frequency rank (0 beyond the 2,500), for the range filter.
    items.set(id, { c: S.c[i] ?? `#${id}`, t: S.t[i], l: S.l[i], m: S.m[i], r: S.r[i], g: S.g?.[i] ?? null, j: S.j?.[i] ?? null, f: S.f?.[i] ?? null });
  });
  for (const [k, v] of Object.entries(learner.items)) {
    const it = items.get(Number(k));
    if (it) Object.assign(it, v);
  }
  const learnt = new Set([...items].filter(([, v]) => v.s).map(([k]) => k));
  // Every relation among learnt items, by pair and by item.
  const pairs = new Map();
  const around = new Map();
  for (const [type, flat] of Object.entries(learner.relations)) {
    for (let i = 0; i < flat.length; i += 2) {
      const a = flat[i];
      const b = flat[i + 1];
      const k = pairKey(a, b);
      let set = pairs.get(k);
      if (!set) {
        set = new Set();
        pairs.set(k, set);
        (around.get(a) ?? around.set(a, []).get(a)).push(b);
        (around.get(b) ?? around.set(b, []).get(b)).push(a);
      }
      set.add(type);
    }
  }
  const seenChars = new Map();
  for (const [, v] of items) if (v.s) seenChars.set(v.c, (seenChars.get(v.c) ?? 0) + 1);
  const shared = new Set([...seenChars].filter(([, n]) => n > 1).map(([c]) => c));
  // A kanji inside a word is family, not a shared part: has_component between a word and its
  // kanji belongs with the word family; between kanji and radicals, with the parts.
  const isWord = (id) => { const t = items.get(id)?.t; return t === 'vocabulary' || t === 'kana_vocabulary'; };
  const kindOf = (t, a, b) => (t === 'has_component' && (isWord(a) || isWord(b)) ? 'words' : KIND_OF[t]);
  const answers = learner.answers.map(([day, s, ax, ctx, o, n]) => ({ day, s, ax, ctx, o, n }));
  const answersBy = new Map();
  for (const a of answers) (answersBy.get(a.s) ?? answersBy.set(a.s, []).get(a.s)).push(a);
  const days = [...new Set(answers.map((a) => a.day))].sort();

  // Region membership at every published level, per map: the finest from the atlas, the coarser
  // ones by following `parent`.
  const maps = {};
  for (const [name, m] of Object.entries(atlas.maps)) {
    const regions = new Map(m.regions.map((r) => [r.id, r]));
    const at = new Map(m.levels.map((lv) => [lv.level, new Map()]));
    S.id.forEach((id, i) => {
      let r = regions.get(m.region[i]);
      while (r) {
        at.get(r.level)?.set(id, r.id);
        r = r.parent === null ? null : regions.get(r.parent);
      }
    });
    const children = new Map();
    for (const r of m.regions) if (r.parent !== null) (children.get(r.parent) ?? children.set(r.parent, []).get(r.parent)).push(r.id);
    maps[name] = { ...m, regionById: regions, regionAt: at, children, pos: (id) => { const i = index.get(id); return i === undefined ? null : [m.x[i], m.y[i]]; } };
  }

  return {
    meta: learner.meta, atlasMeta: { terrain: atlas.terrain, atlas: atlas.atlas }, items, learnt, pairs, around, answers, answersBy, days,
    maps, index,
    crowdAll: learner.crowdAll ?? {},
    stages: learner.stages ?? {},
    encStage: learner.encStage ?? {},
    screens: learner.screens,
    confusions: learner.confusions,
    item: (id) => items.get(id) ?? null,
    // Characters, with the type when another learnt item has the same ones (得 the kanji and the word).
    name: (id) => {
      const it = items.get(id);
      if (!it) return `#${id}`;
      return shared.has(it.c) ? `${it.c} (${SHORT_TYPE[it.t] ?? it.t})` : it.c;
    },
    glyph: (id) => items.get(id)?.c ?? `#${id}`,
    tag: (id) => { const it = items.get(id); return it && shared.has(it.c) ? SHORT_TYPE[it.t] ?? it.t : ''; },
    typesBetween: (a, b) => [...(pairs.get(pairKey(a, b)) ?? [])],
    kindsBetween: (a, b) => [...new Set([...(pairs.get(pairKey(a, b)) ?? [])].map((t) => kindOf(t, a, b)).filter(Boolean))],
    neighbours: (id) => (around.get(id) ?? []).map((o) => ({ id: o, types: [...pairs.get(pairKey(id, o))] })),
    kindOf: (t, a, b) => kindOf(t, a, b),
    hasRelation: (t) => Boolean(learner.relations[t]),
  };
}

// ---------------------------------------------------------------------------------------------
// Which item a wrong answer was taken for, by how far the evidence is to be trusted.

/** Provenance levels, strongest first. `level` includes everything up to it. */
export const PROVENANCE = ['acc', 'match', 'lab'];
export const PROVENANCE_LABEL = { acc: 'accounted', match: 'exact match', lab: 'reading label' };

/**
 * The confusions under the current switches, each with `tgt` (the item it was taken for, or null)
 * and `prov`. An account always wins: an account naming a category (a slip, a blank) means no other
 * item, even if the text happens to match one. Forgiven answers (B7) and one-character answers are
 * left out.
 */
export function resolve(M, f) {
  const allowed = new Set(PROVENANCE.slice(0, PROVENANCE.indexOf(f.prov ?? 'match') + 1));
  const out = [];
  for (const c of M.confusions) {
    if (c.one || c.fx) continue;
    if (f.axis && f.axis !== 'both' && c.ax !== f.axis) continue;
    if (f.clean && c.ctx !== 'normal' && !c.ctx.startsWith('lesson_quiz')) continue;
    if (!M.items.has(c.s)) continue;
    let tgt = null;
    let prov = null;
    let cands;
    if (c.acc) {
      tgt = c.acc[0];
      prov = 'acc';
    } else if (c.rt || c.self) {
      prov = 'route';
    } else if (allowed.has('match') && c.match?.length === 1) {
      tgt = c.match[0];
      prov = 'match';
    } else if (allowed.has('match') && c.match?.length > 1) {
      prov = 'ambiguous';
      cands = c.match;
    } else if (allowed.has('lab') && c.lab?.sourced && c.lab.ids.length) {
      tgt = c.lab.ids[0];
      prov = 'lab';
    }
    out.push({ ...c, tgt, prov, cands });
  }
  if (f.dropTop) {
    const top = biggestPair(out);
    if (top) return out.filter((c) => !(c.tgt && pairKey(c.s, c.tgt) === top.key));
  }
  return out;
}

/** The pair (either direction) carrying the most confusions: 領 ↔ 域 when this was written. */
export function biggestPair(list) {
  const counts = new Map();
  for (const c of list) {
    if (!c.tgt) continue;
    const k = pairKey(c.s, c.tgt);
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  let best = null;
  for (const [k, n] of counts) if (!best || n > best.n) best = { key: k, n, a: Math.floor(k / 16384), b: k % 16384 };
  return best;
}

// ---------------------------------------------------------------------------------------------
// The shuffled twin (VISUALISATION-REPORT.md §2.2): targets permuted within kinds of confusion.

export function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const typeGroup = (t) => (t === 'kana_vocabulary' ? 'vocabulary' : t);

/**
 * The same confusions with `tgt` reassigned: a random permutation of the targets among confusions
 * of the same axis, asked-item type and target type, so every item keeps how often it went wrong
 * and how often it was taken for another. A target landing on its own asked item is swapped with
 * another in its group. Seeded, so a twin can be named and drawn again.
 */
export function twin(M, list, seed) {
  const random = rng(seed);
  const groups = new Map();
  list.forEach((c, i) => {
    if (!c.tgt) return;
    const k = `${c.ax}|${typeGroup(M.item(c.s)?.t)}|${typeGroup(M.item(c.tgt)?.t)}`;
    (groups.get(k) ?? groups.set(k, []).get(k)).push(i);
  });
  const out = list.map((c) => ({ ...c }));
  for (const idx of groups.values()) {
    const targets = idx.map((i) => list[i].tgt);
    for (let i = targets.length - 1; i > 0; i -= 1) {
      const j = Math.floor(random() * (i + 1));
      [targets[i], targets[j]] = [targets[j], targets[i]];
    }
    // Repair self-targets by swapping with a place where both ends stay valid.
    for (let i = 0; i < idx.length; i += 1) {
      if (targets[i] !== list[idx[i]].s) continue;
      for (let j = 0; j < idx.length; j += 1) {
        if (j !== i && targets[j] !== list[idx[i]].s && targets[i] !== list[idx[j]].s) {
          [targets[i], targets[j]] = [targets[j], targets[i]];
          break;
        }
      }
    }
    idx.forEach((i, k) => { out[i].tgt = targets[k]; out[i].twin = true; });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Edges: confusions grouped by who was taken for whom.

/**
 * A → B edges with their confusions, counted by encounter (a retry in the same encounter is the
 * same moment, as `report replay` counts history) and by attempt.
 */
export function edges(list) {
  const map = new Map();
  for (const c of list) {
    if (!c.tgt) continue;
    const k = `${c.s}>${c.tgt}`;
    let e = map.get(k);
    if (!e) {
      e = { a: c.s, b: c.tgt, list: [], encounters: new Set(), days: new Set(), axes: new Set(), provs: new Set() };
      map.set(k, e);
    }
    e.list.push(c);
    e.encounters.add(c.enc ?? c.at);
    e.days.add(c.day);
    e.axes.add(c.ax);
    e.provs.add(c.prov);
  }
  return [...map.values()].map((e) => ({ ...e, n: e.encounters.size, attempts: e.list.length }));
}

/**
 * One item's mix-ups both ways, as the fork's History page shows them ("Mixed up with"): for each
 * other item, the encounters in which the item was taken for it (`asked`) and it for the item
 * (`taken`), with the days, the sides, how each was known and what was typed. Most encounters
 * first, then most days, then the other item's id. From `edges`, so an encounter counts once.
 */
export function itemPairs(list, id) {
  const by = new Map();
  for (const e of edges(list)) {
    if (e.a !== id && e.b !== id) continue;
    const other = e.a === id ? e.b : e.a;
    const p = by.get(other) ?? { other, asked: 0, taken: 0, days: new Set(), axes: new Set(), provs: new Set(), typed: [] };
    by.set(other, p);
    if (e.a === id) p.asked += e.n;
    else p.taken += e.n;
    for (const d of e.days) p.days.add(d);
    for (const x of e.axes) p.axes.add(x);
    for (const x of e.provs) p.provs.add(x);
    for (const c of e.list) {
      const t = `${e.a === id ? '→' : '←'} ${c.ax === 'meaning' ? 'M' : 'R'} ${c.tx}`;
      if (!p.typed.includes(t)) p.typed.push(t);
    }
  }
  return [...by.values()]
    .map((p) => ({ ...p, days: [...p.days].sort(), axes: [...p.axes].sort(), provs: [...p.provs].sort() }))
    .sort((x, y) => y.asked + y.taken - (x.asked + x.taken) || y.days.length - x.days.length || x.other - y.other);
}

/** Stable (seen on two or more days) versus one-off, the way T1 asks it. */
export function stability(e) {
  return e.days.size >= 2 ? 'stable' : e.n >= 2 ? 'repeated in a day' : 'once';
}

// ---------------------------------------------------------------------------------------------
// The statistics (VISUALISATION-REPORT.md §2.2; the build brief §5), shared by the page and the
// sink's worker. Each counts a confusion once per encounter.

const encounterKey = (c) => `${c.enc ?? c.at}|${c.s}|${c.ax}|${c.tgt}`;

/** Share of confusions whose pair has at least one terrain relation. */
export function relatedShare(M, list) {
  const seen = new Set();
  let n = 0;
  let related = 0;
  for (const c of list) {
    if (!c.tgt) continue;
    const k = encounterKey(c);
    if (seen.has(k)) continue;
    seen.add(k);
    n += 1;
    if (M.typesBetween(c.s, c.tgt).length) related += 1;
  }
  return { n, related, share: n ? related / n : null };
}

/** By relation type: how many confusions run along it (a word and its kanji apart from parts). */
export function byType(M, list) {
  const seen = new Set();
  const counts = new Map();
  let n = 0;
  let none = 0;
  for (const c of list) {
    if (!c.tgt) continue;
    const k = encounterKey(c);
    if (seen.has(k)) continue;
    seen.add(k);
    n += 1;
    const types = M.typesBetween(c.s, c.tgt)
      .map((t) => (t === 'has_component' && M.kindOf(t, c.s, c.tgt) === 'words' ? 'kanji_in_word' : t));
    if (!types.length) none += 1;
    for (const t of types) counts.set(t, (counts.get(t) ?? 0) + 1);
  }
  return { n, none, counts };
}

/** Share of confusions whose two items share a region, given each item's region (`at`). */
export function sameRegion(list, at) {
  const seen = new Set();
  let n = 0;
  let same = 0;
  for (const c of list) {
    if (!c.tgt) continue;
    const k = encounterKey(c);
    if (seen.has(k)) continue;
    seen.add(k);
    const a = at.get(c.s);
    const b = at.get(c.tgt);
    if (a === undefined || b === undefined) continue;
    n += 1;
    if (a === b) same += 1;
  }
  return { n, same, share: n ? same / n : null };
}

/**
 * The map's statistic: for each confusion, the rank-percentile of the distance from A to B among
 * A's distances to every placed item (0 = the nearest). The median over confusions.
 */
export function medianPercentile(list, positions) {
  const pts = [...positions.values()];
  const ps = [];
  const seen = new Set();
  for (const c of list) {
    if (!c.tgt) continue;
    const k = encounterKey(c);
    if (seen.has(k)) continue;
    seen.add(k);
    const a = positions.get(c.s);
    const b = positions.get(c.tgt);
    if (!a || !b) continue;
    const d = (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2;
    let closer = 0;
    for (const p of pts) if ((a[0] - p[0]) ** 2 + (a[1] - p[1]) ** 2 < d) closer += 1;
    ps.push(closer / (pts.length - 1));
  }
  ps.sort((x, y) => x - y);
  return { n: ps.length, median: ps.length ? ps[Math.floor((ps.length - 1) / 2)] : null, all: ps };
}

/** The share of `values` at least as extreme as `real` (in the direction `better`). */
export function twinShare(real, values, better = 'higher') {
  if (real === null) return null;
  const k = values.filter((v) => v !== null && (better === 'higher' ? v >= real : v <= real)).length;
  return { k, n: values.length };
}

/** Holm's step-down adjustment of p-values, in their original order. */
export function holm(ps) {
  const order = ps.map((p, i) => [p, i]).sort((x, y) => x[0] - y[0]);
  const out = new Array(ps.length);
  let running = 0;
  order.forEach(([p, i], rank) => { running = Math.max(running, Math.min(1, p * (ps.length - rank))); out[i] = running; });
  return out;
}
