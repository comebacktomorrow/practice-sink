// The landscape page's data (docs/proposals/LANDSCAPE-BUILD-BRIEF.md §3 to §5): what the page
// draws, from Layer 1, the reference data and the terrain file's atlas, and the statistics beside
// it. Pure over its inputs: the same database and terrain give the same payloads, and every random
// draw is seeded. It runs in the landscape's worker (landscapeworker.js), never on the receiver's
// own thread, and `report landscape` runs it on the command line.
//
// Ported from the prototypes (viz/build.mjs, viz/stats.mjs, viz/analyses/levels.mjs), which read
// the event log; this reads Layer 1 only (BRIEF.md §4): `wrong_answer`, `account`, `answer_day`,
// and schema 5's `tile_screen` and `override`. Two differences follow from that, both by a day at
// most: "learnt by then" compares local days, not timestamps, and the reading split counts as
// learnt what was answered on or before the answer's day.
//
// Three payloads:
// - `atlasPayload`: per terrain version. Every subject the subscription grants, its primary
//   English and reading, its place on each map, and the regions.
// - `learnerPayload`: per change. Learnt items (stage, lifetime counts against what their type and
//   level predict, crowding), answers by day, the confusions with their provenance, the tile
//   screens with the orders `report replay` scores, and the relations among learnt items.
// - `statistics`: the figures of §5, against shuffled twins and chance draws.

import { trialSwap } from './db.js';
import { enhancedLeech, standardLeech } from './leech.js';
import { splitLabel } from './readingsplit.js';
import { localDay, rollupsFor } from './rollups.js';
import { MEANING_RANKS, RANKED_VERSIONS, ruleOrder, withMainMeaning } from './replay.js';
import { expectedWrong, lifetimeCounts } from './wrongrates.js';
import {
  biggestPair, byType, holm, medianPercentile, relatedShare, resolve, rng, sameRegion, twin, twinShare,
} from '../web/landscape/lib/model.js';

const round = (x, d) => Math.round(x * 10 ** d) / 10 ** d;

/** The levels the subscription grants: the sink's own record, else the terrain's, else free. */
export function levelsGranted(db, terrain) {
  const sink = db.prepare("SELECT value FROM meta WHERE key = 'wk_levels_granted'").pluck().get();
  const built = terrain.db.prepare("SELECT value FROM meta WHERE key = 'wanikani_levels_granted'").pluck().get();
  return Number(sink ?? built ?? 3);
}

/** Whether this terrain file carries an atlas (kanji-terrain T7). */
export function hasAtlas(terrain) {
  return Boolean(terrain.db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'atlas_position'").get());
}

// ---------------------------------------------------------------------------------------------
// The atlas payload

export function atlasPayload(terrain, { levels }) {
  const t = terrain.db;
  const subjects = t.prepare('SELECT id, type, level, characters FROM subject WHERE level <= ? ORDER BY id').all(levels);
  const firstBy = (sql) => {
    const out = new Map();
    for (const r of t.prepare(sql).iterate()) if (!out.has(r.subject)) out.set(r.subject, r.value);
    return out;
  };
  const meaning = firstBy("SELECT subject, meaning AS value FROM subject_meaning WHERE meaning_type = 'primary' ORDER BY subject, position");
  const reading = firstBy('SELECT subject, reading AS value FROM subject_reading WHERE is_primary = 1 ORDER BY subject, position');
  // For the page's range filter (David, 2026-10-05): a kanji's Jōyō grade, old-JLPT level and
  // newspaper frequency rank (KANJIDIC2's, in kanji_info); a word takes the hardest of its kanji's
  // (the highest grade, the lowest JLPT level, the rarest rank); radicals have none.
  const info = new Map();
  if (t.prepare("SELECT 1 FROM sqlite_master WHERE name = 'kanji_info'").get()) {
    for (const k of t.prepare('SELECT subject, grade, jlpt, frequency FROM kanji_info').iterate()) info.set(k.subject, k);
  }
  const hardest = new Map();
  for (const h of t.prepare("SELECT a, b FROM relation WHERE type = 'has_component'").iterate()) {
    const k = info.get(h.b);
    if (!k) continue;
    const w = hardest.get(h.a) ?? { grade: null, jlpt: null, frequency: null };
    if (k.grade !== null) w.grade = Math.max(w.grade ?? 0, k.grade);
    if (k.jlpt !== null) w.jlpt = Math.min(w.jlpt ?? 9, k.jlpt);
    // 0: beyond the 2,500 ranked, and a word with any such kanji is beyond them too.
    w.frequency = k.frequency === null || w.frequency === 0 ? 0 : Math.max(w.frequency ?? 0, k.frequency);
    hardest.set(h.a, w);
  }
  const S = { id: [], c: [], t: [], l: [], m: [], r: [], g: [], j: [], f: [] };
  const index = new Map();
  for (const s of subjects) {
    index.set(s.id, S.id.length);
    S.id.push(s.id);
    S.c.push(s.characters ?? `#${s.id}`);
    S.t.push(s.type);
    S.l.push(s.level);
    S.m.push(meaning.get(s.id) ?? null);
    S.r.push(reading.get(s.id) ?? null);
    const k = s.type === 'kanji' ? info.get(s.id) : s.type === 'radical' ? null : hardest.get(s.id);
    S.g.push(k?.grade ?? null);
    S.j.push(k?.jlpt ?? null);
    S.f.push(k ? (k.frequency ?? 0) : null);
  }
  const maps = {};
  for (const { map, recipe } of t.prepare('SELECT map, recipe FROM atlas_map ORDER BY map').all()) {
    let gap = null;
    try {
      gap = JSON.parse(recipe)?.layout?.separation?.gap ?? null;
    } catch {
      gap = null;
    }
    const x = new Array(S.id.length).fill(null);
    const y = new Array(S.id.length).fill(null);
    const region = new Array(S.id.length).fill(null);
    for (const p of t.prepare('SELECT subject, x, y FROM atlas_position WHERE map = ?').iterate(map)) {
      const i = index.get(p.subject);
      if (i !== undefined) { x[i] = round(p.x, 5); y[i] = round(p.y, 5); }
    }
    for (const m of t.prepare('SELECT subject, region FROM atlas_member WHERE map = ?').iterate(map)) {
      const i = index.get(m.subject);
      if (i !== undefined) region[i] = m.region;
    }
    maps[map] = {
      gap,
      levels: t.prepare('SELECT level, name, regions, description FROM atlas_level WHERE map = ? ORDER BY level').all(map),
      regions: t.prepare('SELECT region AS id, level, parent, name, x, y, radius, linked, members FROM atlas_region WHERE map = ? ORDER BY region').all(map)
        .map((r) => ({ ...r, x: round(r.x, 5), y: round(r.y, 5), radius: round(r.radius, 5) })),
      x, y, region,
    };
  }
  return {
    terrain: terrain.version,
    atlas: t.prepare("SELECT value FROM meta WHERE key = 'atlas_version'").pluck().get() ?? null,
    levels,
    subjects: S,
    maps,
  };
}

// ---------------------------------------------------------------------------------------------
// Crowding: which subjects' primary English is within cosine 0.8 of each subject's (terrain-fit
// REPORT-3's exploratory "crowded English"; viz/regions.py). Per terrain version, and the costly
// part of the atlas (tens of seconds): a card then counts the learnt ones.

export function crowdLists(terrain, { levels, threshold = 0.8 } = {}) {
  const t = terrain.db;
  const model = t.prepare('SELECT key FROM embedding_model ORDER BY key').pluck().get();
  if (!model) return null;
  const textOf = new Map();
  const vectors = new Map();
  for (const r of t.prepare(
    `SELECT m.subject, m.normalized, v.vector FROM subject_meaning m
       JOIN meaning_vector v ON v.text = m.normalized AND v.model = ?
       JOIN subject s ON s.id = m.subject AND s.level <= ?
      WHERE m.meaning_type = 'primary' ORDER BY m.subject, m.position`).iterate(model, levels)) {
    if (textOf.has(r.subject)) continue;
    textOf.set(r.subject, r.normalized);
    if (!vectors.has(r.normalized)) {
      vectors.set(r.normalized, new Float32Array(r.vector.buffer.slice(r.vector.byteOffset, r.vector.byteOffset + r.vector.byteLength)));
    }
  }
  const texts = [...vectors.keys()];
  const V = texts.map((x) => vectors.get(x));
  const dim = V[0]?.length ?? 0;
  const near = texts.map(() => []);
  for (let i = 0; i < V.length; i += 1) {
    const a = V[i];
    for (let j = i + 1; j < V.length; j += 1) {
      const b = V[j];
      let s = 0;
      for (let k = 0; k < dim; k += 1) s += a[k] * b[k];
      if (s >= threshold) { near[i].push(j); near[j].push(i); }
    }
  }
  const byText = new Map();
  for (const [id, text] of textOf) (byText.get(text) ?? byText.set(text, []).get(text)).push(id);
  const lists = {};
  texts.forEach((text, i) => {
    const same = byText.get(text);
    const others = near[i].flatMap((j) => byText.get(texts[j]));
    for (const id of same) {
      const list = [...same.filter((x) => x !== id), ...others];
      if (list.length) lists[id] = list.sort((x, y) => x - y);
    }
  });
  return { terrain: terrain.version, model, threshold, lists };
}

// ---------------------------------------------------------------------------------------------
// The learner payload

const OUTCOME = { correct: 'ok', incorrect: 'wrong', skipped: 'skip' };
const EXACT_MEANING = 'SELECT DISTINCT subject FROM subject_meaning WHERE normalized = ? AND accepted = 1';
const EXACT_READING = 'SELECT DISTINCT subject FROM subject_reading WHERE hiragana = ?';
const MEANING_LINKS = ['close_meaning', 'shared_meaning', 'transitivity_pair'];
const VERB = new Set(['intransitive_verb', 'transitive_verb', 'ichidan_verb', 'godan_verb', 'suru_verb']);
const ADJECTIVE = new Set(['na_adjective', 'i_adjective', 'no_adjective', 'adjective']);
// Parts of speech the fork does not know (as `report replay`): its affinity never sees them.
const UNKNOWN_TO_FORK = new Set(['verbal_noun', 'independent_noun', 'こそあど_word', 'オノマトペ']);

// ---- The confusion rules, shared with the read API (readapi.js) so the two cannot drift ------

/**
 * The learnt subjects: WaniKani's started ones (`started`, by id), the first local day each
 * subject was answered (`firstDay`), and the local day each counts as learnt from (`learntDay`):
 * its start, or else its first answer.
 */
export function learntOf(db, tz) {
  const started = new Map(db.prepare('SELECT subject_id, started_at, srs_stage, passed_at, burned_at FROM learnt_ref').all()
    .map((r) => [r.subject_id, r]));
  const firstDay = new Map(db.prepare('SELECT subject_id, MIN(day) AS day FROM answer_day GROUP BY subject_id').all()
    .map((r) => [r.subject_id, r.day]));
  const learntDay = new Map();
  for (const [id, r] of started) learntDay.set(id, localDay(r.started_at, tz));
  for (const [id, day] of firstDay) if (!learntDay.has(id)) learntDay.set(id, day);
  return { started, firstDay, learntDay };
}

/** Every account in order, and the latest per attempt that names something, as `report repeats` reads them. */
export function accountsOf(db) {
  const accountRows = db.prepare('SELECT event_id, kind, attempt_id, ts, chosen, route FROM account ORDER BY ts, event_id').all()
    .map((r) => ({ ...r, chosen: JSON.parse(r.chosen) }));
  const latestAccount = new Map();
  for (const r of accountRows) {
    if (r.chosen.length === 0 && !r.route) continue;
    latestAccount.set(r.attempt_id, r);
  }
  return { accountRows, latestAccount };
}

/** The answers undone or forgiven (TAXONOMY B7): left out of every confusion. */
export function forgivenOf(db) {
  return new Set(db.prepare("SELECT attempt_id FROM override WHERE attempt_id IS NOT NULL AND how IN ('mark_correct', 'typo_retyped')").pluck().all());
}

/**
 * The answers a plan's session gave (a trial or answer naming its `plan_id`: typed Recovery, and
 * practice through the Fallen stack), which the timeline, the mix-ups and the statistics leave out,
 * as the phone does (`CaptureStore.timelineAnswers` and `timelineWrongs` in the fork). `ids`: their
 * events. `counted`: how many `answer_day` counted, by [day, subject, axis, context, outcome].
 */
export function planAnswersOf(db, tz) {
  const ids = new Set();
  const counted = new Map();
  const legacy = trialSwap(db) === null;
  for (const { line } of db.prepare(
    "SELECT line FROM events WHERE kind IN ('trial', 'answer') AND json_extract(line, '$.plan_id') IS NOT NULL").iterate()) {
    const e = JSON.parse(line);
    ids.add(e.id);
    // Counted by the code that counted them, so what is taken away is what was added.
    for (const [table, r] of rollupsFor(e, tz, { legacy })) {
      if (table !== 'answer_day') continue;
      const k = answerKey(r);
      counted.set(k, (counted.get(k) ?? 0) + 1);
    }
  }
  return { ids, counted };
}
const answerKey = (r) => JSON.stringify([r.day, r.subject_id, r.axis, r.context, r.outcome]);

/**
 * The `match` provenance: for a wrong answer, the other subjects whose answer is exactly the typed
 * text (meaning: an accepted English; reading: any reading, as `report x1` takes it), learnt by
 * that day and wanted.
 */
export function exactMatcher(terrain, { learntDay, want }) {
  const byMeaning = terrain.db.prepare(EXACT_MEANING).pluck();
  const byReading = terrain.db.prepare(EXACT_READING).pluck();
  return (w) => {
    const before = (id) => learntDay.has(id) && learntDay.get(id) <= w.day;
    return (w.axis === 'meaning' ? byMeaning.all(w.text) : byReading.all(w.text))
      .filter((id) => id !== w.subject_id && before(id) && want(id));
  };
}

/** The Layer 1 and reference state a payload was computed from: when any part moves, it is stale. */
export function inputsOf(db, terrain) {
  const one = (sql) => db.prepare(sql).pluck().get() ?? null;
  return {
    terrain: terrain.version,
    lastImport: one('SELECT MAX(run_at) FROM imports'),
    lastSync: one("SELECT value FROM meta WHERE key = 'wk_reference_synced_at'"),
    rollups: one("SELECT value FROM meta WHERE key = 'rollups_schema'"),
    learnt: one('SELECT COUNT(*) FROM learnt_ref'),
    lifetime: one('SELECT COUNT(*) FROM lifetime_ref'),
  };
}
export const stampOf = (inputs) => [inputs.terrain, inputs.lastImport, inputs.lastSync, inputs.rollups, inputs.learnt, inputs.lifetime].join('|');

export function learnerPayload(db, terrain, { levels, crowd = null, now = new Date() } = {}) {
  const t = terrain.db;
  const tz = db.prepare("SELECT value FROM meta WHERE key = 'tz'").pluck().get();
  const granted = new Set(t.prepare('SELECT id FROM subject WHERE level <= ?').pluck().all(levels));
  const subject = new Map(t.prepare('SELECT id, type, level FROM subject').all().map((r) => [r.id, r]));
  const want = (id) => granted.has(id);

  // ---- Learnt items: WaniKani's started subjects, plus anything answered ----------------------
  const { started, firstDay, learntDay } = learntOf(db, tz);
  const items = {};
  for (const id of new Set([...started.keys(), ...firstDay.keys()])) {
    if (!want(id)) continue;
    const r = started.get(id);
    items[id] = {
      s: r?.started_at ?? firstDay.get(id),
      ...(Number.isInteger(r?.srs_stage) ? { st: r.srs_stage } : {}),
      ...(r?.passed_at ? { pa: r.passed_at } : {}),
      ...(r?.burned_at ? { bu: r.burned_at } : {}),
    };
  }
  const learntIds = Object.keys(items).map(Number);
  const learntSet = new Set(learntIds);

  // ---- Lifetime counts against what type and 5-level band predict ------------------------------
  // As viz/analyses/levels.mjs selects them: started, not hidden, in the terrain, answered at least
  // once on the axis; no reading axis for radicals and kana-only words (wrongrates.js, whose rule
  // the phone's own averages share).
  const lifetime = db.prepare('SELECT * FROM lifetime_ref ORDER BY subject_id').all();
  for (const axis of ['meaning', 'reading']) {
    const rows = lifetimeCounts(lifetime, { axis, subject, has: (id) => started.has(id) && Boolean(items[id]) })
      .map((x) => ({ ...x, st: `${x.type}|${x.band}`, lo: Math.log((x.w + 0.5) / (x.n - x.w + 0.5)) }));
    const strata = new Map();
    for (const x of rows) {
      const g = strata.get(x.st) ?? { w: 0, n: 0, lo: 0, k: 0 };
      g.w += x.w;
      g.n += x.n;
      g.lo += x.lo;
      g.k += 1;
      strata.set(x.st, g);
    }
    for (const x of rows) {
      const g = strata.get(x.st);
      items[x.id].life = { ...(items[x.id].life ?? {}), [axis]: [x.w, x.n, expectedWrong(x.n, { wrong: g.w, total: g.n }), round(x.lo - g.lo / g.k, 3)] };
    }
  }
  // ---- Leech scores, and the stage each review left an item at --------------------------------
  // The leech score is the fork's rule (LocalCachingClient.getAllLeechAssignments, from the
  // WaniKani community's leech formula): the worse axis's incorrect count over the worse axis's
  // current streak to the power 1.5, where that streak is above 0. An axis the item has never been
  // asked on (a radical's reading) is left out of both; the fork reads its streak as 0 and so never
  // scores radicals. The fork's leech list also needs the item passed and not burned; the score
  // here does not, and the card says which.
  // lx: the enhanced score beside it (src/leech.js; docs/proposals/LEECH-SCORE.md), under test.
  for (const r of lifetime) {
    if (!items[r.subject_id]) continue;
    const standard = standardLeech(r);
    const enhanced = enhancedLeech(r);
    if (standard !== null) items[r.subject_id].lk = round(standard, 3);
    if (enhanced !== null) items[r.subject_id].lx = round(enhanced, 3);
  }
  // The SRS stage each review WaniKani took left the item at (encounter-result's `after`): after a
  // mistake, the stage it dropped to, which sets when the item comes back. Per encounter (a result
  // is its encounter's: the same assignment, the first result at or after the encounter began),
  // for the confusions, which know their encounter; and per subject and local day, the lowest of
  // the day, for wrong answers, which know only their day (a mistake drops the stage, so the day's
  // lowest is the stage after it; the first of the day could be an earlier, correct review).
  const results = new Map();
  for (const { line } of db.prepare("SELECT line FROM events WHERE kind = 'encounter-result' ORDER BY ts").iterate()) {
    const e = JSON.parse(line);
    if (!want(e.subject_id)) continue;
    // Every result, taken or not, so an encounter is matched to its own; only a taken one has a stage.
    const taken = ['submitted', 'lesson_started'].includes(e.status) && Number.isInteger(e.after?.srs_stage);
    (results.get(e.assignment_id) ?? results.set(e.assignment_id, []).get(e.assignment_id)).push({ ts: e.ts, subject: e.subject_id, stage: taken ? e.after.srs_stage : null });
  }
  const stages = {};
  const byDay = new Map();
  for (const list of results.values()) {
    for (const r of list) {
      if (r.stage === null) continue;
      const k = `${r.subject}|${localDay(r.ts, tz)}`;
      byDay.set(k, Math.min(byDay.get(k) ?? Infinity, r.stage));
    }
  }
  for (const [k, stage] of [...byDay].sort()) {
    const [subject, day] = k.split('|');
    (stages[subject] ??= []).push([day, stage]);
  }
  const encStage = {};
  for (const { line } of db.prepare("SELECT line FROM events WHERE kind = 'encounter' ORDER BY ts").iterate()) {
    const e = JSON.parse(line);
    const r = (results.get(e.assignment_id) ?? []).find((x) => x.ts >= e.ts);
    if (r && r.stage !== null && e.encounter_id) encStage[e.encounter_id] = r.stage;
  }

  // Crowding among every subject (not only the learnt): the landscape's land, which only
  // WaniKani's own updates move (David, 2026-10-04).
  const crowdAll = {};
  if (crowd) {
    for (const [id, list] of Object.entries(crowd.lists)) if (want(Number(id))) crowdAll[id] = list.length;
    for (const id of learntIds) {
      const list = crowd.lists[id];
      items[id].cr = list ? list.filter((o) => learntSet.has(o)).length : 0;
    }
  }

  // ---- Answers, by day (answer_day), less the ones a plan's session gave -------------------------
  const plan = planAnswersOf(db, tz);
  const answers = db.prepare(
    `SELECT day, subject_id, axis, context, outcome, SUM(n) AS n FROM answer_day
      GROUP BY day, subject_id, axis, context, outcome ORDER BY day, subject_id, axis, context, outcome`).all()
    .map((r) => ({ ...r, n: r.n - (plan.counted.get(answerKey(r)) ?? 0) }))
    .filter((r) => r.n > 0 && want(r.subject_id))
    .map((r) => [r.day, r.subject_id, r.axis, r.context, OUTCOME[r.outcome] ?? r.outcome, r.n]);

  // ---- Accounts: the latest per attempt wins, as `report repeats` reads them ----------------------
  const { accountRows, latestAccount } = accountsOf(db);
  const forgiven = forgivenOf(db);

  // ---- Confusions: every wrong answer, with what it was taken for, by provenance ---------------
  //   acc: the chosen items of the latest account (David named them)
  //   match: learnt items whose answer is exactly the typed text (meaning: an accepted English;
  //          reading: any reading, as `report x1` takes it), learnt by that day
  //   lab: the reading split's named items (reading axis only)
  const matchesOf = exactMatcher(terrain, { learntDay, want });
  const wrongs = db.prepare(
    `SELECT attempt_id, day, subject_id, axis, context, marked, text, encounter_id, session_id FROM wrong_answer
      ORDER BY day, attempt_id`).all().filter((w) => !plan.ids.has(w.attempt_id));
  const answeredBy = new Map();
  for (const [day, s] of answers) (answeredBy.get(day) ?? answeredBy.set(day, new Set()).get(day)).add(s);
  const confusions = [];
  const wrongById = new Map();
  for (const w of wrongs) {
    wrongById.set(w.attempt_id, w);
    if (!want(w.subject_id)) continue;
    const matched = matchesOf(w);
    const fx = forgiven.has(w.attempt_id);
    let lab = null;
    if (w.axis === 'reading' && !fx) {
      const learnt = new Set(started.keys());
      for (const [day, set] of answeredBy) if (day <= w.day) for (const s of set) learnt.add(s);
      const l = splitLabel(terrain, { asked: w.subject_id, typed: w.text, learnt: [...learnt] });
      if (l && l.text) {
        const ids = [...new Set([...(l.subjects ?? []), ...(l.whole?.first ? [l.whole.first.subject] : [])])]
          .filter((id) => Number.isInteger(id) && id !== w.subject_id && want(id));
        lab = { text: l.text, cls: l.class, sourced: l.sourced, ids };
      }
    }
    const acc = latestAccount.get(w.attempt_id) ?? null;
    // Choosing the asked item itself was a search slip the phone has prevented since 2026-09-24
    // (TAXONOMY §11c): such an account names no other item, as `report repeats` reads it.
    const accChosen = acc ? acc.chosen.filter((id) => id !== w.subject_id && want(id)) : [];
    confusions.push(strip({
      at: w.attempt_id, day: w.day, s: w.subject_id, ax: w.axis, tx: w.text,
      ctx: w.context, mk: w.marked, enc: w.encounter_id, ses: w.session_id,
      one: [...w.text].length < 2 ? 1 : undefined, fx: fx ? 1 : undefined,
      acc: accChosen.length ? accChosen : undefined, self: acc && acc.chosen.includes(w.subject_id) ? 1 : undefined,
      rt: acc && !accChosen.length ? acc.route : undefined, ak: acc ? acc.kind : undefined,
      match: matched.length ? matched : undefined, lab: lab ?? undefined,
    }));
  }

  // ---- Tile screens: every in-review account made from the tiles, with the orders `report replay`
  // scores and each tile's evidence as separate marks (the lists' "where the guess is weakest") ---
  const screens = tileScreens(db, terrain, { wrongById, accountRows, subject, want });

  // ---- The relations among learnt items: each type as a flat list [a, b, a, b, ...] -----------
  t.exec('DROP TABLE IF EXISTS temp.landscape_learnt');
  t.exec('CREATE TEMP TABLE landscape_learnt (id INTEGER PRIMARY KEY)');
  const ins = t.prepare('INSERT INTO temp.landscape_learnt (id) VALUES (?)');
  t.transaction(() => { for (const id of learntIds) ins.run(id); })();
  const relations = {};
  for (const r of t.prepare(`SELECT r.type, r.a, r.b FROM relation r
      JOIN temp.landscape_learnt x ON x.id = r.a JOIN temp.landscape_learnt y ON y.id = r.b ORDER BY r.type, r.a, r.b`).iterate()) {
    (relations[r.type] ??= []).push(r.a, r.b);
  }
  t.exec('DROP TABLE temp.landscape_learnt');

  // The learner's level: the highest with ten or more learnt items (WaniKani moves the odd item to a
  // later level after it is learnt, as 履 went to 26, so the highest learnt level is not it).
  const perLevel = new Map();
  for (const id of learntIds) perLevel.set(subject.get(id)?.level, (perLevel.get(subject.get(id)?.level) ?? 0) + 1);
  const level = Math.max(0, ...[...perLevel].filter(([l, n]) => l && n >= 10).map(([l]) => l));
  const inputs = inputsOf(db, terrain);
  return {
    meta: {
      ...inputs, stamp: stampOf(inputs), computed: now.toISOString(), tz, levels, level,
      learnt: learntIds.length, answers: answers.reduce((n, a) => n + a[5], 0), wrong: confusions.length,
      first: answers[0]?.[0] ?? null, last: answers.at(-1)?.[0] ?? null, crowding: crowd ? crowd.threshold : null,
    },
    items, answers, confusions, screens, relations, crowdAll, stages, encStage,
  };
}

/** Leaves out the keys whose value is undefined, so the payload stays small. */
function strip(o) {
  for (const k of Object.keys(o)) if (o[k] === undefined) delete o[k];
  return o;
}

function tileScreens(db, terrain, { wrongById, accountRows, subject, want }) {
  const t = terrain.db;
  const linkStmt = t.prepare(`SELECT type FROM neighbour WHERE subject = ? AND other = ? AND type IN (${MEANING_LINKS.map(() => '?').join(', ')})`).pluck();
  const slotStmt = t.prepare("SELECT evidence FROM neighbour WHERE subject = ? AND other = ? AND type = 'same_slot_part'").pluck();
  const posStmt = t.prepare('SELECT part_of_speech FROM part_of_speech WHERE subject = ?').pluck();
  const typeOf = (id) => subject.get(id)?.type ?? null;
  const classesOf = (id) => new Set(posStmt.all(id).filter((p) => !UNKNOWN_TO_FORK.has(p))
    .map((p) => (VERB.has(p) ? 'verb' : ADJECTIVE.has(p) ? 'adjective' : p)));
  const affinityFor = (asked) => (id) => {
    const at = typeOf(asked);
    if (!at || typeOf(id) !== at) return 0;
    if (at !== 'vocabulary') return 1;
    const a = classesOf(asked);
    const b = classesOf(id);
    return [...a].some((c) => b.has(c)) ? 2 : 1;
  };
  // History as `report replay` counts it: earlier accounts from other encounters, both ways.
  const accountsInOrder = accountRows
    .filter((r) => r.chosen.length)
    .map((r) => {
      const ans = wrongById.get(r.attempt_id);
      return ans ? { ts: r.ts, attempt: r.attempt_id, encounter: ans.encounter_id ?? r.attempt_id, asked: ans.subject_id,
        chosen: r.chosen.filter((c) => c !== ans.subject_id) } : null;
    })
    .filter(Boolean);
  const historyFor = (asked, before, encounter) => {
    const latest = new Map();
    for (const a of accountsInOrder) {
      if (a.ts >= before) break;
      if (a.encounter === encounter) continue;
      if (a.asked === asked || a.chosen.includes(asked)) latest.set(a.attempt, a);
    }
    const out = new Map();
    for (const a of latest.values()) {
      for (const c of a.asked === asked ? a.chosen : [a.asked]) {
        const h = out.get(c) ?? { n: 0, last: null };
        h.n += 1;
        h.last = a.ts;
        out.set(c, h);
      }
    }
    return out;
  };

  const screens = [];
  for (const r of db.prepare('SELECT * FROM tile_screen ORDER BY ts, event_id').all()) {
    const ans = wrongById.get(r.attempt_id);
    const chosen = JSON.parse(r.chosen);
    if (!ans || chosen.length === 0 || chosen[0] === ans.subject_id) continue;
    const target = chosen[0];
    const asked = ans.subject_id;
    if (!want(asked) || !want(target)) continue;
    const hist = historyFor(asked, r.ts, ans.encounter_id ?? r.attempt_id);
    const base = {
      at: r.attempt_id, ts: r.ts, day: r.day, s: asked, ax: ans.axis, tx: ans.text,
      target, via: r.chosen_via, cs: r.candidate_source, order: r.tile_order, pos: r.chosen_position,
    };
    if (r.chosen_via !== 'offered' || !RANKED_VERSIONS.has(r.candidate_source)) {
      screens.push(strip({ ...base, tiles: null, hist: hist.get(target) }));
      continue;
    }
    const offered = JSON.parse(r.offered).map((o) => ({ id: o.subject_id, sources: o.sources }));
    const shown = [...offered, { id: target, sources: r.chosen_sources ? JSON.parse(r.chosen_sources) : [] }]
      .filter((x) => want(x.id));
    // v6 lists break exact-English ties by the main meaning, as the phone did (replay.js).
    const ranks = MEANING_RANKS[r.candidate_source];
    const tiles = ranks && ans.axis === 'meaning' ? withMainMeaning(shown, ans.text, terrain, ranks) : shown;
    const affinity = affinityFor(asked);
    const withMeaning = tiles.map((x) => (linkStmt.all(asked, x.id, ...MEANING_LINKS).length
      ? { ...x, sources: [...x.sources, 'terrain_meaning'] } : x));
    const sameSlot = typeOf(asked) !== 'kanji' ? withMeaning : withMeaning.map((x) => (
      x.sources.includes('shares_kanji') && !slotStmt.get(asked, x.id)
        ? { ...x, sources: x.sources.filter((s) => s !== 'shares_kanji') } : x));
    const rule = ruleOrder(tiles, affinity);
    const ruleMeaning = ruleOrder(withMeaning, affinity);
    const model = ruleOrder(sameSlot, affinity);
    const byHistory = (list, ruleList) => {
      const rank = new Map(ruleList.map((x, i) => [x.id, i]));
      return [...list].sort((a, b) => (hist.get(b.id)?.n ?? 0) - (hist.get(a.id)?.n ?? 0) || rank.get(a.id) - rank.get(b.id));
    };
    const keys = (list) => list.map((x) => ({ id: x.id, src: x.sources, aff: affinity(x.id) }));
    screens.push({
      ...strip(base),
      tiles: tiles.map((x) => {
        const slot = slotStmt.get(asked, x.id);
        return strip({
          id: x.id, src: x.sources,
          mean: linkStmt.all(asked, x.id, ...MEANING_LINKS),
          slot: slot ? JSON.parse(slot).via.map((v) => `${v.element}@${v.path}`) : undefined,
          aff: affinity(x.id), hist: hist.get(x.id),
        });
      }),
      orders: {
        rule: rule.map((x) => x.id),
        rule_with_meaning: ruleMeaning.map((x) => x.id),
        rule_meaning_same_slot: model.map((x) => x.id),
        history_with_meaning: byHistory(ruleMeaning, ruleMeaning).map((x) => x.id),
      },
      // What each order's first place was decided on, against its second.
      keys: { rule: keys(rule), rule_with_meaning: keys(ruleMeaning), rule_meaning_same_slot: keys(model) },
    });
  }
  return screens;
}

// ---------------------------------------------------------------------------------------------
// The statistics (§5)

export const CASES = ['acc', 'match'].flatMap((prov) => ['both', 'meaning', 'reading']
  .flatMap((axis) => [false, true].map((dropTop) => ({ prov, axis, dropTop }))));

const mean = (xs) => { const v = xs.filter((x) => x !== null); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
const median = (xs) => { const v = xs.filter((x) => x !== null).sort((a, b) => a - b); return v.length ? v[Math.floor((v.length - 1) / 2)] : null; };
const quantile = (sorted, p) => (sorted.length ? sorted[Math.floor(p * (sorted.length - 1))] : null);
const distinctPairs = (list) => { const seen = new Set(); return list.filter((c) => c.tgt && !seen.has(`${c.s}>${c.tgt}`) && seen.add(`${c.s}>${c.tgt}`)); };

/**
 * The confusions' part: for each of the 12 switch combinations (provenance, axis, the biggest pair
 * kept or dropped), against 1,000 twins (seeds 1 to 1,000, as the prototypes): the share with any
 * terrain link; the links by type per axis; the share within one region at every map and level,
 * with Holm's correction over the map's levels and over all of them (§5.1); and how near the two
 * items sit on each map (200 twins: a distance to every learnt item per confusion is costly).
 */
export function confusionStatistics(M, { twins = 1000, mapTwins = 200 } = {}) {
  const levels = Object.entries(M.maps).flatMap(([map, m]) => m.levels.map((lv) => ({ map, ...lv })));
  const positions = Object.fromEntries(Object.entries(M.maps).map(([map, m]) => [map,
    new Map([...M.learnt].map((id) => [id, m.pos(id)]).filter(([, p]) => p && p[0] !== null))]));
  const cases = [];
  for (const f of CASES) {
    const real = resolve(M, f);
    const T = Array.from({ length: twins }, (_, i) => twin(M, real, 1 + i));
    const row = { ...f, withTarget: real.filter((c) => c.tgt).length, top: f.dropTop ? null : biggestPair(real) };
    const rs = relatedShare(M, real);
    const rsT = T.map((x) => relatedShare(M, x).share);
    row.related = { ...rs, twinMean: mean(rsT), twins: twinShare(rs.share, rsT, 'higher') };
    row.byType = {};
    for (const ax of f.axis === 'both' ? ['meaning', 'reading'] : [f.axis]) {
      const r = byType(M, real.filter((c) => c.ax === ax));
      const sums = new Map();
      let none = 0;
      for (const x of T) {
        const b = byType(M, x.filter((c) => c.ax === ax));
        for (const [k, v] of b.counts) sums.set(k, (sums.get(k) ?? 0) + v / Math.max(1, b.n));
        none += b.none / Math.max(1, b.n);
      }
      row.byType[ax] = {
        n: r.n, none: r.none, counts: Object.fromEntries(r.counts),
        twinShare: Object.fromEntries([...sums].map(([k, v]) => [k, v / T.length])), twinNone: none / T.length,
      };
    }
    row.levels = levels.map((lv) => {
      const at = M.maps[lv.map].regionAt.get(lv.level);
      const r = sameRegion(real, at);
      const tw = T.map((x) => sameRegion(x, at).share ?? 0);
      const k = r.share === null ? null : tw.filter((v) => v >= r.share).length;
      return { map: lv.map, level: lv.level, name: lv.name, regions: lv.regions, n: r.n, same: r.same,
        twinMean: mean(tw), k, p: k === null ? null : (k + 1) / (T.length + 1) };
    });
    const pAll = holm(row.levels.map((r) => r.p ?? 1));
    row.levels.forEach((r, i) => { r.holmAll = pAll[i]; });
    for (const map of Object.keys(M.maps)) {
      const idx = row.levels.map((r, i) => [r, i]).filter(([r]) => r.map === map).map(([, i]) => i);
      holm(idx.map((i) => row.levels[i].p ?? 1)).forEach((p, j) => { row.levels[idx[j]].holmMap = p; });
    }
    row.maps = {};
    for (const [map, pos] of Object.entries(positions)) {
      const mp = medianPercentile(real, pos);
      const mpT = T.slice(0, mapTwins).map((x) => medianPercentile(x, pos).median);
      const pp = medianPercentile(distinctPairs(real), pos);
      const ppT = T.slice(0, mapTwins).map((x) => medianPercentile(distinctPairs(x), pos).median);
      row.maps[map] = {
        n: mp.n, median: mp.median, twinMedian: median(mpT), twins: twinShare(mp.median, mpT, 'lower'),
        pairs: { n: pp.n, median: pp.median, q1: quantile(pp.all, 0.25), q3: quantile(pp.all, 0.75), twinMedian: median(ppT), twins: twinShare(pp.median, ppT, 'lower') },
      };
    }
    cases.push(row);
  }
  return { twins, mapTwins, cases };
}

/**
 * The lifetime part (§5.2), from the learnt items' lifetime counts (`life` on each item). Per axis:
 * each region's errors against what its items' type and 5-level band predict (O/E), and how far
 * chance goes: 1,000 draws of every item's errors at its expected rate. (The brief's 300 left the
 * band's edge to the sixth-largest of 300 maxima: across seeds it moved by ±0.02 and flipped the
 * regions nearest it; 1,000 hold it to about ±0.004, measured 2026-09-29.) A region is hard or easy only
 * beyond the draws' largest or smallest O/E at the 1 − 0.05/L quantile, L the map's published
 * levels (Bonferroni over levels; the maximum already covers the regions within one). One set of
 * draws serves every level. And whether difficulty is regional at all: the correlation of an item's
 * residual with its 10 nearest learnt items' on each map, against 300 permutations within type and
 * band.
 */
export function lifetimeStatistics(M, { draws = 1000, seed = 20260929 } = {}) {
  const random = rng(seed);
  const binom = (n, p) => { let k = 0; for (let i = 0; i < n; i += 1) if (random() < p) k += 1; return k; };
  const out = { draws, axes: {} };
  for (const axis of ['meaning', 'reading']) {
    const items = [...M.learnt]
      .map((id) => ({ id, it: M.item(id), rec: M.item(id)?.life?.[axis] }))
      .filter((x) => x.rec)
      .map((x) => ({ id: x.id, w: x.rec[0], n: x.rec[1], res: x.rec[3], st: `${x.it.t}|${Math.floor((x.it.l - 1) / 5)}` }));
    const strata = new Map();
    for (const x of items) { const g = strata.get(x.st) ?? { w: 0, n: 0 }; g.w += x.w; g.n += x.n; strata.set(x.st, g); }
    for (const x of items) { const g = strata.get(x.st); x.rate = g.w / g.n; x.exp = x.n * x.rate; }
    const drawn = Array.from({ length: draws }, () => items.map((x) => binom(x.n, x.rate)));
    const A = { items: items.length, maps: {} };
    for (const [map, m] of Object.entries(M.maps)) {
      const L = m.levels.length;
      const levelsOut = m.levels.map((lv) => {
        const at = m.regionAt.get(lv.level);
        const oe = (errs) => {
          const o = new Map();
          const e = new Map();
          items.forEach((x, i) => { const r = at.get(x.id); if (r === undefined) return; o.set(r, (o.get(r) ?? 0) + errs[i]); e.set(r, (e.get(r) ?? 0) + x.exp); });
          return new Map([...o].map(([r, v]) => [r, { o: v, e: e.get(r), oe: e.get(r) > 0 ? v / e.get(r) : null }]));
        };
        const real = oe(items.map((x) => x.w));
        const maxes = [];
        const mins = [];
        for (const d of drawn) {
          const vals = [...oe(d).values()].map((v) => v.oe).filter((v) => v !== null);
          maxes.push(Math.max(...vals));
          mins.push(Math.min(...vals));
        }
        maxes.sort((a, b) => a - b);
        mins.sort((a, b) => a - b);
        const hi = maxes[Math.floor((1 - 0.05 / L) * (draws - 1))];
        const lo = mins[Math.floor((0.05 / L) * (draws - 1))];
        const regions = {};
        for (const [r, v] of real) {
          regions[r] = { o: v.o, e: round(v.e, 2), oe: v.oe === null ? null : round(v.oe, 3),
            beyond: v.oe === null ? null : v.oe > hi ? 'hard' : v.oe < lo ? 'easy' : null };
        }
        return { level: lv.level, name: lv.name, lo: round(lo, 3), hi: round(hi, 3), regions };
      });
      A.maps[map] = { levels: levelsOut, ...neighbourCorrelation(items, m, random) };
    }
    out.axes[axis] = A;
  }
  return out;
}

/** An item's residual against the mean of its 10 nearest learnt items on the map, and 300 permutations. */
function neighbourCorrelation(items, m, random, perms = 300) {
  const placed = items.map((x) => ({ ...x, p: m.pos(x.id) })).filter((x) => x.p && x.p[0] !== null);
  const P = placed.map((x) => x.p);
  const K = 10;
  const nn = P.map((p, i) => {
    const best = [];
    for (let j = 0; j < P.length; j += 1) {
      if (j === i) continue;
      const d = (p[0] - P[j][0]) ** 2 + (p[1] - P[j][1]) ** 2;
      if (best.length === K && d >= best[K - 1][1]) continue;
      let at = best.length;
      while (at > 0 && best[at - 1][1] > d) at -= 1;
      best.splice(at, 0, [j, d]);
      if (best.length > K) best.pop();
    }
    return best.map(([j]) => j);
  });
  const corr = (v) => {
    const m2 = v.map((_, i) => nn[i].reduce((a, j) => a + v[j], 0) / nn[i].length);
    const avg = (a) => a.reduce((x, y) => x + y, 0) / a.length;
    const ma = avg(v);
    const mb = avg(m2);
    let sab = 0; let saa = 0; let sbb = 0;
    v.forEach((x, i) => { sab += (x - ma) * (m2[i] - mb); saa += (x - ma) ** 2; sbb += (m2[i] - mb) ** 2; });
    return sab / Math.sqrt(saa * sbb);
  };
  const res = placed.map((x) => x.res);
  const groups = new Map();
  placed.forEach((x, i) => (groups.get(x.st) ?? groups.set(x.st, []).get(x.st)).push(i));
  const r = corr(res);
  const nulls = [];
  for (let d = 0; d < perms; d += 1) {
    const v = [...res];
    for (const idx of groups.values()) {
      const sh = [...idx];
      for (let i = sh.length - 1; i > 0; i -= 1) { const j = Math.floor(random() * (i + 1)); [sh[i], sh[j]] = [sh[j], sh[i]]; }
      idx.forEach((i, k) => { v[i] = res[sh[k]]; });
    }
    nulls.push(corr(v));
  }
  nulls.sort((a, b) => a - b);
  return { r: round(r, 4), rNull: round(mean(nulls), 4), rNull95: round(quantile(nulls, 0.95), 4), rAsHigh: nulls.filter((x) => x >= r).length, perms };
}

/**
 * The tile orders (the lists' "where the guess is weakest"): first place per order, against a
 * chosen tile drawn at random from the same screen, 1,000 times (as viz/stats.mjs).
 */
export function beliefStatistics(M, { twins = 1000 } = {}) {
  const screens = M.screens.filter((b) => b.tiles);
  const orders = Object.keys(screens[0]?.orders ?? {});
  const out = { screens: screens.length, shuffled: screens.filter((b) => b.order === 'shuffled').length, orders: {} };
  const random = (s0) => { let s = s0; return () => ((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648); };
  for (const o of orders) {
    const first = screens.filter((b) => b.orders[o][0] === b.target).length;
    const r = random(7);
    const twinFirst = Array.from({ length: twins }, () => screens.filter((b) => b.orders[o][Math.floor(r() * b.tiles.length)] === b.orders[o][0]).length);
    out.orders[o] = { first, n: screens.length, twinMean: mean(twinFirst), twins: twinShare(first, twinFirst, 'higher') };
  }
  return out;
}
