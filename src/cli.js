#!/usr/bin/env node
// The sink's command line. In the container this is the entrypoint; on the Mac it runs under Node
// directly against a copied snapshot.
//
//   import <file.jsonl>...        import files, keeping a copy of each under exports/
//   import-inbox                  import and archive everything in inbox/ (the container default)
//   import-subjects <cache.db>    reference data: subject ids to characters, from a tsurukame cache
//   import-learnt <cache.db>      reference data: the subjects the cache says were started
//                                 (both deprecated since 2026-09-27: sync-wanikani replaces them)
//   sync-wanikani                 reference data from WaniKani with the sink's own token: subjects'
//                                 names, the subjects started and lifetime counts (needs a network:
//                                 the receiver's)
//   rebuild-rollups [--tz Zone]   replay Layer 0 into Layer 1 (a deliberate job)
//   report wrong [--since YYYY-MM-DD] [--all-contexts] [--limit N]
//   report residual [--since YYYY-MM-DD]
//   report labels                 labels the phone showed, against this sink's own (exit 1 if any
//                                 disagree)
//   report readings [--since YYYY-MM-DD] [--list]
//   report lessons [--since YYYY-MM-DD]   each item since its lesson quiz: the quiz, then its reviews
//   report repeats [--since YYYY-MM-DD]   the same wrong answer in separate encounters, and its accounts
//   report causes [--since YYYY-MM-DD] [--until YYYY-MM-DD]  what history alone says caused the wrong
//                                 answers: held (given in two encounters) and habits (one kind of change
//                                 on three or more words), by account (src/causes.js)
//   report x1 [--since YYYY-MM-DD]        both axes of one encounter answered as the same other item
//   report verdicts [--since YYYY-MM-DD]  Right/Wrong on the summary's labels, by where they came from
//   report tiles [--since YYYY-MM-DD]     how the phone's candidate tiles served the accounts, and the T4b gate
//   report postreview [--since YYYY-MM-DD]  the summary's flags recomputed, and how often walked rows changed
//   report retypes [--since YYYY-MM-DD]  what the next try did after a wrong one, by account
//   report replay [--since YYYY-MM-DD]  would history have ordered the tiles better than the rule? (PLAN.md M7)
//   report landscape                  the landscape's statistics (LANDSCAPE-BUILD-BRIEF.md §5), as the page
//                                 shows them: confusions within regions per level, hard and easy regions
//   report batch [--since TS] [--until TS] everything to check after a review batch (CHECKING.md);
//                                 by default the latest batch, timestamps in UTC as the events have them
//                                 the reading split (READING-SPLIT.md) over every wrong reading answer
//   report opinion-packets [--since TS] [--until TS]  JSON evidence for bin/second-opinion (src/opinion.js)
//   report exposure [--since TS] [--until TS] [--json]  each phone answer joined to Sumi's last writing of its
//                                 kanji, on the character (A3, src/exposure.js): a summary, or every row as JSON
//   report custody [--json]       is the custody test running as registered? sessions done and missed, lapses,
//                                 holds, days with Recovery off, pace; never by arm (src/custodyreport.js)
//   report custody --by-arm       the readout's counts per arm; refused before the analysis date (D35 A8)
//   report stacks [--since YYYY-MM-DD] [--json]  reviews by the stack that showed them, and reinforcement
//   status
//   custody status                custody's counts, never by arm (custody.js; D35 A8)
//   custody on <YYYY-MM-DD>       set the custody switch: triggers from that local day enter the test
//                                 (never before 2027-01-11, D55; refused once the test has bound)
//   custody pass                  work through the events the custody pass has not yet seen
//   leech-list status             the leeches Sumi teaches from: counts per half (leechlist.js)
//   leech-list make [--taught-in <store.sqlite>]  take the list from today's WaniKani copy: once, and it never
//                                 changes; a kanji taught in the other store counts as taught
//   leech-list copy <store.sqlite>  a test sink only: take another store's list in place of this one's
//   leech-list release            let the waiting half be offered too
//   pacing [--days N] [--apprentice-limit N|none] [--review-target N|none] [--json]
//                                 lessons recommended today, the sink's answer beside the phone's
//                                 (src/pacing.js; limits default to the phone's latest for the day)
//   pacing backtest <snapshot.sqlite> [--at <ISO time>] [--days N] [--json]
//                                 the forecast from an old snapshot against what then happened
//   snapshot <path>               a consistent copy of the database, safe while it is in use
//   phone-data <terrain> <out>    the phone's meaning data from a terrain file, to pack into the app when
//                                 it is built: no store or running sink needed (src/meaningbundle.js)
//   serve                         the receiver for stage 7 push, on SINK_PORT (default 8787), with
//                                 its token page at /admin; SINK_PUBLIC_URL is the address phones
//                                 are given when they pair
//   fetch-model                   the labels service's model, from where the terrain file says, checked
//                                 against its hashes (needs a network: bin/setup runs it)
//
// Configuration: SINK_DATA (default ./data), SINK_DB (default $SINK_DATA/sink.sqlite),
// SINK_TZ (default Australia/Brisbane, the time zone day buckets are counted in), SINK_TERRAIN
// (default $SINK_DATA/terrain/terrain.sqlite, the terrain file the reading split reads),
// SINK_CUSTODY_TERRAIN (default $SINK_DATA/terrain/terrain-v1-d4fadf3eea74.sqlite, the terrain custody's
// clusters are pinned to).
// `serve` also reads SINK_LISTEN (the address to listen on; default every interface, for the
// container) and SINK_LANDSCAPE_QUIET_S (how long the pushes must stop before the landscape's
// statistics run; default 180).

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { openDatabase, ROLLUP_TABLES } from './db.js';
import { importLines, rebuildIfStale, rebuildRollups } from './ingest.js';
import { copyLeechList, leechListStatus, makeLeechList, releaseLeechList } from './leechlist.js';
import { CUSTODY_TERRAIN_VERSION, custodyPass, custodyPlans, custodyStatus, openCustodyTerrain, setCustodyOn } from './custody.js';
import { custodyExposure, custodyReport, printCustody, printExposure, printStacks, stacksReport } from './custodyreport.js';
import { labelCheck, lessons, monthStart, residual, status, wrongMost } from './reports.js';
import { createAdmin } from './admin.js';
import { importLearnt } from './learnt.js';
import { readingReport } from './readingreport.js';
import { opinionPackets } from './opinion.js';
import { ruleAudit } from './ruleaudit.js';
import { BANDS, exposureSummary, sumiExposure } from './exposure.js';
import { repeats, verdicts, x1 } from './patterns.js';
import { causes, HABIT_MIN_WORDS } from './causes.js';
import { openTerrain, readingLabeller } from './readingsplit.js';
import { createKanjiSwapsFeed } from './swaps.js';
import { createPacingFeed, pacingBacktest, sinkPacing } from './pacing.js';
import { createReceiver, fingerprint, readTls } from './serve.js';
import { AdminPassword, TokenStore } from './tokens.js';
import { WaniKaniToken, waniKaniClient } from './wanikani.js';
import { referenceStatus, syncReference } from './wkreference.js';
import { fetchModel } from './model.js';
import { compareWithTerrain } from './terraindiff.js';
import { tileReport } from './tilereport.js';
import { postreviewReport, printPostreview } from './postreview.js';
import { printRetypes, retypeReport } from './retypes.js';
import { batchReport, latestBatch } from './batchreport.js';
import { replay } from './replay.js';
import { createLandscape } from './landscapeservice.js';
import { buildMeaningBundle, meaningBundleSource } from './meaningbundle.js';
import { createWritingPage } from './writingpage.js';
import { sumiTuning, sumiWriting } from './writing.js';
import { createSumiFeed } from './readapi.js';
import { atlasPayload, beliefStatistics, confusionStatistics, hasAtlas, learnerPayload, levelsGranted, lifetimeStatistics } from './landscape.js';
import { prepare } from '../web/landscape/lib/model.js';

const DATA = process.env.SINK_DATA ?? path.resolve('data');
const DB_PATH = process.env.SINK_DB ?? path.join(DATA, 'sink.sqlite');
const TZ = process.env.SINK_TZ ?? 'Australia/Brisbane';
const TERRAIN_PATH = process.env.SINK_TERRAIN ?? path.join(DATA, 'terrain', 'terrain.sqlite');
// The terrain custody's cluster rule is pinned to (custody.js; CUSTODY-RELEASE-TEST §3), kept beside
// the current one and never replaced by a newer build.
const CUSTODY_TERRAIN_PATH = process.env.SINK_CUSTODY_TERRAIN
  ?? path.join(DATA, 'terrain', `terrain-${CUSTODY_TERRAIN_VERSION}.sqlite`);
const SUBJECT_TYPES = { 1: 'radical', 2: 'kanji', 3: 'vocabulary' };

/**
 * What the token page says about the terrain. "As of" is WaniKani's own watermark for the subjects
 * the terrain was built from: the terrain's `wanikani_updated_after` once it records one
 * (kanji-terrain BRIEF.md, T5), otherwise `wanikani-as-of` beside the file, written when the file
 * was copied in (the cache's `sync.subjects_updated_after`).
 */
function terrainInfoOf(terrain) {
  if (!terrain) return () => null;
  const meta = (key) => terrain.db.prepare('SELECT value FROM meta WHERE key = ?').pluck().get(key) ?? null;
  const beside = path.join(path.dirname(TERRAIN_PATH), 'wanikani-as-of');
  let phases = [];
  try {
    phases = JSON.parse(meta('phases') ?? '[]');
  } catch {
    phases = [];
  }
  const info = {
    version: terrain.version,
    phases,
    subjects: terrain.db.prepare('SELECT COUNT(*) FROM subject').pluck().get(),
    asOf: meta('wanikani_updated_after') ?? (fs.existsSync(beside) ? fs.readFileSync(beside, 'utf8').trim() || null : null),
    compare: (subjects) => compareWithTerrain(terrain.db, subjects),
  };
  return () => info;
}

function flag(args, name) {
  const i = args.indexOf(name);
  if (i === -1) return undefined;
  const value = args[i + 1];
  args.splice(i, 2);
  return value;
}

function has(args, name) {
  const i = args.indexOf(name);
  if (i === -1) return false;
  args.splice(i, 1);
  return true;
}

let opened = null;

function open(options = {}) {
  fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
  opened = openDatabase(DB_PATH, { tz: TZ, ...options });
  return opened;
}

/**
 * Every command is a one-off run, so fold the write-ahead log back into the main file on the way
 * out. Between runs the database is then one self-contained file, which is what a ZFS snapshot
 * or a plain copy of it should see.
 */
function closeCleanly() {
  if (!opened) return;
  opened.pragma('wal_checkpoint(TRUNCATE)');
  opened.close();
  opened = null;
}

/** Keeps the file exactly as it arrived, named by its hash. Returns the hash. */
function archive(file, bytes) {
  const sha = createHash('sha256').update(bytes).digest('hex');
  const dir = path.join(DATA, 'exports');
  fs.mkdirSync(dir, { recursive: true });
  const target = path.join(dir, `${sha.slice(0, 16)}-${path.basename(file)}`);
  if (!fs.existsSync(target)) fs.writeFileSync(target, bytes, { flag: 'wx' });
  return sha;
}

function importFiles(db, files) {
  let failed = 0;
  for (const file of files) {
    const bytes = fs.readFileSync(file);
    const sha = archive(file, bytes);
    const c = importLines(db, bytes.toString('utf8'), { source: sha, name: path.basename(file) });
    console.log(
      `${path.basename(file)}: ${c.lines} lines, ${c.inserted} new, ${c.duplicates} already held, ` +
        `${c.conflicts} conflicts, ${c.rejected} rejected` +
        (c.unrolled > 0 ? `, ${c.unrolled} answers, writings, trials or sheets the rollups could not read` : '') +
        (c.legacy_shape > 0 ? `, ${c.legacy_shape} old-shaped answers or writings in a converted store (not rolled up)` : '') +
        labelSummary(c.labels),
    );
    // A disagreement is a bug in one of the two copies of the kana diff (KANA-DIFF.md), so it fails
    // the import the way a format change does.
    if (c.conflicts > 0 || c.rejected > 0 || c.unrolled > 0 || c.legacy_shape > 0 || c.labels.disagree > 0) failed += 1;
  }
  return failed;
}

/** What an import's label checks came to, or nothing when it had none. */
function labelSummary(labels) {
  const parts = [];
  if (labels.agree > 0) parts.push(`${labels.agree} agree`);
  if (labels.disagree > 0) parts.push(`${labels.disagree} DISAGREE (report labels)`);
  if (labels.waiting > 0) parts.push(`${labels.waiting} waiting for their answer`);
  if (labels.other_version > 0) parts.push(`${labels.other_version} from another diff version`);
  return parts.length > 0 ? `; shown labels: ${parts.join(', ')}` : '';
}

function printLabels(check) {
  if (check.stale) console.log(`note: ${check.stale}`);
  if (check.total === 0) {
    console.log('no reflection has been made with a label on screen yet');
    return;
  }
  const c = check.counts;
  console.log(`labels the phone showed, against this sink's own kana diff:`);
  console.log(`${String(c.agree).padStart(5)}  agree`);
  console.log(`${String(c.disagree).padStart(5)}  disagree`);
  console.log(`${String(c.waiting).padStart(5)}  waiting for the answer they are about`);
  console.log(`${String(c.other_version).padStart(5)}  from another version of the diff, not compared`);
  const v = check.verdicts;
  console.log(`your verdicts on them: ${v.agree} right, ${v.disagree} wrong, ${v.none} not given`);
  for (const d of check.disagreements) {
    console.log(`\n${d.day}  reflection ${d.reflection_id}, attempt ${d.attempt_id}`);
    console.log(`  phone: ${d.shown}`);
    console.log(`  sink:  ${d.computed}`);
  }
}

function importInbox(db) {
  const inbox = path.join(DATA, 'inbox');
  fs.mkdirSync(inbox, { recursive: true });
  const files = fs
    .readdirSync(inbox)
    .filter((f) => f.endsWith('.jsonl'))
    .sort()
    .map((f) => path.join(inbox, f));
  if (files.length === 0) {
    console.log('inbox is empty');
    return 0;
  }
  const failed = importFiles(db, files);
  // Every file is archived under exports/ before this point, so the inbox copy can go.
  for (const file of files) fs.unlinkSync(file);
  return failed;
}

function importSubjects(db, cachePath) {
  const cache = new Database(cachePath, { readonly: true, fileMustExist: true });
  // Only the `subjects` table's plain columns are read. Nothing else in the cache is touched,
  // which matters because a raw cache export holds the API token in another table.
  const rows = cache.prepare('SELECT id, japanese, type, level FROM subjects').all();
  cache.close();
  const upsert = db.prepare(
    `INSERT INTO subject_ref (id, characters, type, level) VALUES (?, ?, ?, ?)
     ON CONFLICT (id) DO UPDATE SET characters = excluded.characters, type = excluded.type,
       level = excluded.level`,
  );
  db.transaction(() => {
    for (const r of rows) upsert.run(r.id, r.japanese || null, SUBJECT_TYPES[r.type] ?? String(r.type), r.level);
  })();
  console.log(`${rows.length} subjects`);
}

function importLearntFile(db, cachePath) {
  const cache = new Database(cachePath, { readonly: true, fileMustExist: true });
  try {
    const { started, assignments } = importLearnt(db, cache);
    console.log(`${started} started of ${assignments} assignments`);
  } finally {
    cache.close();
  }
}

function pct(n, of) {
  return of ? `${((100 * n) / of).toFixed(0)}%` : '-';
}

function printReadings(r, list) {
  console.log(`reading split ${r.version}, terrain ${r.terrain}, answers from ${r.since}`);
  console.log(`learnt: ${r.learntFromCache} started in the imported cache, plus every subject answered in the sink up to each answer`);
  console.log(`wrong reading answers: ${r.wrong}`);
  console.log(`  left out: ${r.practiceKana} katakana practice, ${r.markedCorrect} marked correct afterwards (a typo, B7)`);
  console.log(`  one kana (usually a give-up; labelled but counted apart): ${r.oneKana.length}`);
  const n = r.labelled.length;
  console.log(`labelled: ${n} (${r.clean} in clean recall, ${r.lessonQuiz} in a lesson quiz)`);
  console.log(`  a source named:              ${String(r.tiers.sourced).padStart(4)}  ${pct(r.tiers.sourced, n)}`);
  console.log(`  shapes only (no source):     ${String(r.tiers.shape).padStart(4)}  ${pct(r.tiers.shape, n)}`);
  console.log(`  an unrelated item's reading: ${String(r.tiers.unrelated).padStart(4)}  ${pct(r.tiers.unrelated, n)}`);
  console.log(`  nothing known:               ${String(r.tiers.nothing).padStart(4)}  ${pct(r.tiers.nothing, n)}`);
  const noSource = n - r.tiers.sourced;
  console.log(`no known source: ${noSource} of ${n} (${pct(noSource, n)}); nothing at all: ${r.tiers.nothing} (${pct(r.tiers.nothing, n)})`);
  console.log('by label:');
  for (const [kind, c] of r.kinds) console.log(`  ${String(c).padStart(4)}  ${kind}`);
  console.log(`wrong kanji inside a split: ${r.piecesWrong}, ${r.piecesNone} with no known source (${pct(r.piecesNone, r.piecesWrong)})`);
  for (const [kind, c] of r.pieces) console.log(`  ${String(c).padStart(4)}  ${kind}`);
  if (list) {
    for (const row of [...r.labelled, ...r.oneKana]) {
      console.log(`${row.day}  ${row.context.padEnd(8)} ${row.characters}  ${row.typed}  ${row.label.class}` +
        `${row.label.text ? `  ${row.label.text}` : ''}`);
    }
  }
}

/** One axis's answers on one day, or in the quiz: "right", "wrong", "1 wrong, 1 right". */
function outcomes(o) {
  const parts = [];
  if (o.incorrect) parts.push(o.incorrect === 1 && !o.correct ? 'wrong' : `${o.incorrect} wrong`);
  if (o.correct) parts.push(o.correct === 1 && !o.incorrect ? 'right' : `${o.correct} right`);
  if (o.skipped) parts.push(`${o.skipped} skipped`);
  return parts.join(', ') || '-';
}

function printLessons(items) {
  if (items.length === 0) {
    console.log('no lesson quiz in that period');
    return;
  }
  for (const item of items) {
    console.log(`${item.characters ?? `subject ${item.subject_id}`}${item.type ? ` (${item.type})` : ''}, lesson ${item.day}`);
    const quiz = Object.entries(item.quiz).map(([axis, q]) =>
      `${axis} ${outcomes(q.first)}${q.retries ? ` (${q.retries} ${q.retries === 1 ? 'retry' : 'retries'})` : ''}`);
    console.log(`  quiz        ${quiz.join('   ')}`);
    for (const { day, axes } of item.after) {
      console.log(`  ${day}  ${Object.entries(axes).map(([axis, o]) => `${axis} ${outcomes(o)}`).join('   ')}`);
    }
  }
}

function printTiles(r, name) {
  const named = r.offered + r.searched + r.typed;
  const pct = (n, d) => (d ? `${Math.round((100 * n) / d)}%` : '-');
  console.log(`${r.annotations} in-review accounts on candidate list ${r.version}:`);
  console.log(`  ${r.categories} a category (Forgot, Other, ...), ${r.itself} the asked item itself (the old search slip)`);
  console.log(`  ${named} named an item: ${r.offered} from the tiles (${pct(r.offered, named)}), ${r.searched} by search, ${r.typed} typed`);
  if (r.tiles.length) {
    const sorted = [...r.tiles].sort((a, b) => a - b);
    console.log(`  tiles on screen when one was chosen: median ${sorted[Math.floor(sorted.length / 2)]}, most ${sorted.at(-1)}`);
  }
  console.log('  by source (a tile can carry several):  chosen / shown');
  for (const [s, v] of Object.entries(r.sources).sort((a, b) => b[1].chosen - a[1].chosen || a[0].localeCompare(b[0]))) {
    console.log(`    ${s.padEnd(22)} ${String(v.chosen).padStart(3)} / ${String(v.shown).padEnd(4)} ${pct(v.chosen, v.shown)}`);
  }
  const orders = Object.entries(r.positions);
  if (orders.length === 0) console.log('  chosen tile position: not recorded yet (fork builds from 2026-09-28)');
  for (const [order, p] of orders) {
    const last = Math.max(...Object.keys(p.at).map(Number));
    const at = Array.from({ length: last + 1 }, (_, i) => p.at[i] ?? 0).join(' ');
    console.log(`  chosen tile position, ${order}: ${p.n} picks; first ${p.first} (chance ${p.chance.toFixed(1)}); by position ${at}`);
  }
  console.log(`T4b gate: ${r.searchedPairs.length} items found by searching past the tiles, in review or after`);
  console.log('  (a pair with no direct relation is looked for one item further, through close relations only):');
  for (const p of r.searchedPairs) {
    const steps = (p.twoSteps ?? []).slice(0, 3)
      .map((h) => `via ${name(h.via)} (${h.first.join('/')}, then ${h.second.join('/')})`).join('; ');
    const rel = p.relations.length ? p.relations.join(', ')
      : p.contains ? `contains, ${p.contains.length - 1} deep: ${p.contains.map((c) => (c.how === 'twin' ? '= ' : '') + name(c.id)).join(' > ')}`
        : steps ? `two steps: ${steps}` : 'NO RELATION, even two steps away';
    const close = p.closeMeaning ? ` (cosine ${p.closeMeaning.cosine}${p.closeMeaning.mutualTop10 ? ', mutual top 10' : ''})` : '';
    console.log(`  ${p.ts.slice(0, 10)}  ${name(p.asked)} -> ${name(p.chosen)}  [${p.kind}]  ${rel}${close}`);
  }
}

function printRepeats(groups) {
  if (groups.length === 0) {
    console.log('no wrong answer repeated in separate encounters');
    return;
  }
  for (const g of groups) {
    const when = g.first === g.last ? g.first : `${g.first}..${g.last}`;
    console.log(`${String(g.encounters).padStart(3)}x  ${g.characters} ${g.axis} "${g.text}"  ${when}`);
    if (g.accounts.length > 0) {
      const verdict = g.agree === null ? '' : g.agree ? '  (agree)' : '  (differ)';
      // The same account given several times is printed once, with how many times.
      const said = new Map();
      for (const a of g.accounts) said.set(a.said, (said.get(a.said) ?? 0) + 1);
      console.log(`       accounts: ${[...said].map(([s, n]) => (n > 1 ? `${s} x${n}` : s)).join(' / ')}${verdict}`);
    }
  }
}

function printCauses(r) {
  console.log(`wrong answers ${r.since}..${r.until === '9999' ? 'now' : r.until}: ${r.rows.length}` +
    (r.terrain ? `, readings split on terrain ${r.terrain}` : ', no terrain: habits not looked for'));
  console.log('\nby account (held: the same wrong answer in two or more encounters; habit: a change found on');
  console.log(`${HABIT_MIN_WORDS} or more different words):`);
  const order = ['Near Miss', 'another item', 'Forgot', 'Typo', 'Note', 'no account'];
  const keys = Object.keys(r.byAccount).sort((x, y) => (order.indexOf(x) + 1 || 99) - (order.indexOf(y) + 1 || 99));
  const pct = (n, d) => (d ? `${Math.round((100 * n) / d)}%` : '-');
  for (const k of keys) {
    const b = r.byAccount[k];
    console.log(`  ${k.padEnd(13)} ${String(b.answers).padStart(4)}  held ${String(b.held).padStart(4)} (${pct(b.held, b.answers)})` +
      `  habit ${String(b.habit).padStart(4)} (${pct(b.habit, b.answers)})`);
  }
  if (r.habits.length === 0) {
    console.log('\nno habits');
    return;
  }
  console.log('\nhabits:');
  for (const h of r.habits) {
    const acc = Object.entries(h.accounts).sort((x, y) => y[1] - x[1]).map(([a, n]) => `${a} ${n}`).join(', ');
    console.log(`  ${h.kind}: ${h.words} words, ${h.answers} answers (${acc})`);
    console.log(`      ${h.examples.join('; ')}`);
  }
}

function printX1(r) {
  console.log(`${r.found.length} of ${r.encounters} encounters wrong on both axes point at one other item:`);
  for (const f of r.found) {
    for (const a of f.as) {
      console.log(`  ${f.day}  ${f.characters} as ${a.characters}: "${a.meanings.join('", "')}" + ${a.readings.join(', ')}`);
    }
    if (f.accounts.length > 0) console.log(`             accounts: ${f.accounts.join(' / ')}`);
  }
}

function printVerdicts(r) {
  if (r.rows.length === 0) {
    console.log('no verdicts yet');
    return;
  }
  for (const [key, c] of r.counts) console.log(`${key.padEnd(18)} ${c.agree} right, ${c.disagree} wrong`);
  console.log('');
  for (const v of r.rows) {
    const label = v.label_text ?? (v.label_version ? `(${v.label_version})` : '(no text recorded)');
    console.log(`  ${v.day}  ${v.verdict === 'agree' ? 'right' : 'WRONG'}  ${v.characters ?? '?'} "${v.text ?? '?'}"  ${label}  [${v.label_source ?? 'unknown'}]`);
  }
}

function printBatch(r, tz) {
  const local = (ts) => new Date(ts).toLocaleString('en-AU', { timeZone: tz, hour12: false });
  console.log(`batch ${r.since} .. ${r.until} (${local(r.since)} .. ${local(r.until)} ${tz})`);
  console.log(`flags: ${r.flags.length === 0 ? 'none' : ''}`);
  for (const f of r.flags) console.log(`  ! ${f.what}: ${f.detail}`);
  console.log('\nsessions:');
  for (const s of r.sessions) {
    console.log(`  ${local(s.start)}  ${(s.review_kind ?? '?').padEnd(15)} ${s.revision ?? '?'}${s.practice ? ' practice' : ''}` +
      `  ${s.answers} answers, ${s.wrong} wrong${s.sharpness ? `, sharpness ${s.sharpness}` : ''}`);
  }
  console.log(`  build before this batch: ${r.revisions.before ?? '-'}`);
  console.log(`events: ${Object.entries(r.kinds).map(([k, n]) => `${k} ${n}`).join(', ')}`);
  console.log(`WaniKani results: ${Object.entries(r.results).map(([k, n]) => `${k} ${n}`).join(', ') || 'none'}`);
  const c = r.labelCheck;
  console.log(`labels shown vs the sink's: ${c.agree} agree, ${c.disagree} disagree, ${c.waiting} waiting, ${c.other_version} other version`);
  const a = r.accounts;
  console.log(`accounts: ${a.annotations} in review (${Object.entries(a.routes).map(([k, n]) => `${k} ${n}`).join(', ') || '-'}), ` +
    `${a.reflections} after, ${a.amendments} amended`);
  const share = r.residual.share === null ? '-' : `${(r.residual.share * 100).toFixed(1)}%`;
  console.log(`residual so far: something else ${r.residual.somethingElse} of ${r.residual.total} (${share}); ${r.residual.verdict}`);
  console.log(`\nwrong answers (${r.wrong.length}):`);
  for (const w of r.wrong) {
    console.log(`  ${local(w.ts).slice(-8)}  ${w.characters} ${w.axis} "${w.typed}"  [${w.context ?? '?'}${w.overridden === 'typo_retyped' ? ', typo forgiven' : w.overridden ? `, ${w.overridden}` : w.counted ? '' : ', not counted'}]`);
    for (const s of w.accounts) {
      const label = s.label ? `  label "${s.label}" [${s.source ?? '?'}]${s.verdict ? ` ${s.verdict === 'agree' ? 'right' : 'WRONG'}` : ''}` : '';
      console.log(`      ${s.kind}: ${s.said ?? '(verdict only)'}${label}${s.note ? `  note "${s.note}"` : ''}`);
    }
  }
  if (r.notes.length) console.log(`\nnotes typed: ${r.notes.map((n) => `"${n}"`).join(', ')}`);
  if (r.searched.length) {
    console.log('\nfound by search:');
    for (const p of r.searched) {
      const rel = p.relations.length ? p.relations.join(', ') : p.contains ? `contains: ${p.contains.join(' > ')}`
        : p.twoSteps.length ? `two steps via ${p.twoSteps.join(', ')}` : 'NO RELATION';
      console.log(`  ${p.asked} -> ${p.chosen} [${p.kind}]  ${rel}`);
    }
  }
  if (r.repeats.length) {
    console.log('\nrepeats seen again in this batch:');
    printRepeats(r.repeats);
  }
  if (r.ruleAudit === null) console.log('\nrule audit: no terrain file, not checked');
  else {
    console.log(`\nrule audit (D32): ${r.ruleAudit.checked} item accounts read, ${r.ruleAudit.flags.length} flagged` +
      (r.ruleAudit.flags.length ? ' (listed under flags): record each in BATCHES.md with whether it was a correction' : ''));
  }
  if (r.x1 === null) console.log('\nx1: no terrain file, not checked');
  else if (r.x1.length) {
    console.log('\nx1 (both axes answered as one other item):');
    for (const f of r.x1) console.log(`  ${f.characters} as ${f.as.map((a) => a.characters).join(', ')}`);
  }
}

function printReplay(r, name) {
  const pct = (n, d) => (d ? `${Math.round((100 * n) / d)}%` : '-');
  console.log(`replay over ${r.scored} in-review accounts that named an item from the tiles (${r.version})`);
  console.log(`  rebuilt rule order: the other tiles in the recorded order for ${r.fidelity.agree} of ${r.fidelity.checked}` +
    (r.recorded.checked ? `; the chosen tile's recorded place for ${r.recorded.agree} of ${r.recorded.checked}` : '; no recorded places yet'));
  const line = (label, s) => console.log(`  ${label.padEnd(26)} first ${String(s.first).padStart(3)} of ${s.n} (${pct(s.first, s.n)}), ` +
    `mean place ${s.n ? (s.rankSum / s.n + 1).toFixed(2) : '-'}, MRR ${s.n ? (s.reciprocal / s.n).toFixed(2) : '-'}`);
  console.log('all of them:');
  for (const [k, s] of Object.entries(r.all)) line(k, s);
  console.log(`where history had something to say (${r.withHistory}: an earlier encounter named one of the tiles):`);
  for (const [k, s] of Object.entries(r.whereHistory)) line(k, s);
  console.log(`found by search: ${r.searched.n}; history had named the item before for ${r.searched.historyNamed}`);
  if (r.changes.length) {
    console.log('where history moved the chosen tile (places from 1):');
    for (const c of r.changes) {
      console.log(`  ${c.ts.slice(0, 10)}  ${name(c.asked)} -> ${name(c.chosen)}: ${c.rule + 1} -> ${c.history + 1}` +
        (c.history > 0 ? `  (history put ${name(c.historyTop)} first)` : ''));
    }
  }
}

/** `report landscape`: the figures the page states beside the map (LANDSCAPE-BUILD-BRIEF.md §5). */
function printLandscape(M, c, life, belief) {
  const pct = (x) => (x === null || x === undefined ? '-' : `${(100 * x).toFixed(0)}%`);
  const m = M.meta;
  console.log(`${m.wrong} wrong answers, ${m.learnt} learnt items, ${m.first} to ${m.last}; terrain ${m.terrain}\n`);
  console.log(`confusions within regions (§5.1): ${c.twins} twins; p = (twins as high + 1) / ${c.twins + 1}; Holm over the map's levels, and over all`);
  for (const r of c.cases.filter((x) => !x.dropTop && x.prov === 'match')) {
    console.log(`  accounted + exact, ${r.axis}: any terrain link ${r.related.related} of ${r.related.n} (${pct(r.related.share)}; twins ${pct(r.related.twinMean)}, ${r.related.twins.k} of ${r.related.twins.n} as high)`);
    for (const l of r.levels) {
      const verdict = l.holmMap <= 0.05 ? 'passes' : 'does not pass';
      console.log(`    ${l.map.padEnd(8)} ${l.name.padEnd(7)} (${String(l.regions).padStart(3)})  same region ${String(l.same).padStart(3)} of ${String(l.n).padStart(3)} ${pct(l.n ? l.same / l.n : null).padStart(4)}` +
        `   twins ${pct(l.twinMean).padStart(4)}   p ${l.p?.toFixed(4) ?? '-'}  Holm/map ${l.holmMap.toFixed(4)}  Holm/all ${l.holmAll.toFixed(4)}  ${verdict}`);
    }
  }
  console.log(`\nhard and easy regions (§5.2): O/E beyond the 1 - 0.05/L quantile of ${life.draws} draws' extremes`);
  for (const [axis, A] of Object.entries(life.axes)) {
    for (const [map, x] of Object.entries(A.maps)) {
      const regionName = (id) => M.maps[map].regionById.get(Number(id))?.name ?? id;
      console.log(`  ${axis.padEnd(7)} ${map.padEnd(8)} neighbour r ${x.r.toFixed(3)} (permutations ${x.rNull.toFixed(3)}, ${x.rAsHigh} of ${x.perms} as high)`);
      for (const lv of x.levels) {
        const list = (kind) => Object.entries(lv.regions).filter(([, v]) => v.beyond === kind)
          .sort((p, q) => (kind === 'hard' ? q[1].oe - p[1].oe : p[1].oe - q[1].oe))
          .map(([id, v]) => `"${regionName(id)}" ${v.oe.toFixed(2)} (${v.o}/${v.e.toFixed(0)})`);
        const hard = list('hard');
        const easy = list('easy');
        console.log(`    ${lv.name.padEnd(7)} chance ${lv.lo.toFixed(2)} to ${lv.hi.toFixed(2)}: hard ${hard.length}${hard.length ? ` ${hard.join('; ')}` : ''}; easy ${easy.length}${easy.length ? ` ${easy.slice(0, 4).join('; ')}${easy.length > 4 ? ' …' : ''}` : ''}`);
      }
    }
  }
  console.log(`\ntile orders: ${belief.screens} screens, ${belief.shuffled} shown shuffled`);
  for (const [o, v] of Object.entries(belief.orders)) console.log(`  ${o.padEnd(24)} first ${v.first} of ${v.n} (a random tile: ${v.twinMean.toFixed(1)})`);
}

function printWrong(rows) {
  if (rows.length === 0) {
    console.log('nothing wrong in that period');
    return;
  }
  for (const r of rows) {
    // Two subjects can share characters (the kanji 得 and the word 得), so name the type then.
    const name = (r.characters ?? `subject ${r.subject_id}`) + (r.shared && r.type ? ` (${r.type})` : '');
    console.log(`${String(r.wrong).padStart(4)} wrong of ${String(r.answered).padStart(4)}  ${r.axis.padEnd(7)}  ${name}`);
  }
}

async function main(argv) {
  const args = argv.slice();
  const command = args.shift();
  switch (command) {
    case 'import': {
      if (args.length === 0) throw new Error('import needs at least one file');
      const db = open();
      return importFiles(db, args) > 0 ? 1 : 0;
    }
    case 'import-inbox': {
      const db = open();
      return importInbox(db) > 0 ? 1 : 0;
    }
    case 'import-subjects': {
      if (args.length !== 1) throw new Error('import-subjects needs one cache file');
      importSubjects(open(), args[0]);
      return 0;
    }
    case 'import-learnt': {
      if (args.length !== 1) throw new Error('import-learnt needs one cache file');
      importLearntFile(open(), args[0]);
      return 0;
    }
    case 'rebuild-rollups': {
      const tz = flag(args, '--tz') ?? TZ;
      // `retz`: the one command allowed to change the zone, because it rebuilds every bucket.
      const db = open({ tz, retz: true });
      const n = rebuildRollups(db, { tables: ROLLUP_TABLES });
      console.log(`rebuilt rollups from ${n} events, days counted in ${tz}`);
      return 0;
    }
    case 'report': {
      const which = args.shift();
      const since = flag(args, '--since');
      const db = open();
      if (which === 'wrong') {
        const limit = Number(flag(args, '--limit') ?? 20);
        const allContexts = has(args, '--all-contexts');
        const from = since ?? monthStart(TZ);
        console.log(`wrong most often since ${from}${allContexts ? ', every context' : ', clean recall only'}:`);
        printWrong(wrongMost(db, { since: from, allContexts, limit }));
        return 0;
      }
      if (which === 'labels') {
        const check = labelCheck(db);
        printLabels(check);
        return check.counts.disagree > 0 ? 1 : 0;
      }
      if (which === 'readings') {
        const list = has(args, '--list');
        const terrain = openTerrain(TERRAIN_PATH);
        printReadings(readingReport(db, terrain, { since: since ?? '0000-00-00', tz: TZ }), list);
        return 0;
      }
      if (which === 'lessons') {
        printLessons(lessons(db, { since: since ?? '0000-00-00' }));
        return 0;
      }
      if (which === 'repeats') {
        printRepeats(repeats(db, { since: since ?? '0000-00-00' }));
        return 0;
      }
      if (which === 'causes') {
        const terrain = fs.existsSync(TERRAIN_PATH) ? openTerrain(TERRAIN_PATH) : null;
        printCauses(causes(db, terrain, { since: since ?? '0000-00-00', until: flag(args, '--until') ?? '9999' }));
        return 0;
      }
      if (which === 'x1') {
        printX1(x1(db, openTerrain(TERRAIN_PATH), { since: since ?? '0000-00-00' }));
        return 0;
      }
      if (which === 'verdicts') {
        printVerdicts(verdicts(db, { since: since ?? '0000-00-00' }));
        return 0;
      }
      if (which === 'tiles') {
        const terrain = fs.existsSync(TERRAIN_PATH) ? openTerrain(TERRAIN_PATH) : null;
        printTiles(tileReport(db, terrain, { since: since ?? '0000-00-00' }), (id) =>
          db.prepare('SELECT characters FROM subject_ref WHERE id = ?').pluck().get(id) ?? `#${id}`);
        return 0;
      }
      if (which === 'postreview') {
        printPostreview(postreviewReport(db, { since: since ?? '0000-00-00' }));
        return 0;
      }
      if (which === 'retypes') {
        printRetypes(retypeReport(db, { since: since ?? '0000-00-00' }), (id) =>
          db.prepare('SELECT characters FROM subject_ref WHERE id = ?').pluck().get(id) ?? `#${id}`);
        return 0;
      }
      if (which === 'replay') {
        const terrain = fs.existsSync(TERRAIN_PATH) ? openTerrain(TERRAIN_PATH) : null;
        printReplay(replay(db, terrain, { since: since ?? '0000-00-00' }), (id) =>
          db.prepare('SELECT characters FROM subject_ref WHERE id = ?').pluck().get(id) ?? `#${id}`);
        return 0;
      }
      if (which === 'landscape') {
        if (!fs.existsSync(TERRAIN_PATH)) throw new Error(`no terrain at ${TERRAIN_PATH}`);
        const terrain = openTerrain(TERRAIN_PATH);
        if (!hasAtlas(terrain)) throw new Error(`terrain ${terrain.version} has no atlas`);
        const levels = levelsGranted(db, terrain);
        const M = prepare(atlasPayload(terrain, { levels }), learnerPayload(db, terrain, { levels }));
        printLandscape(M, confusionStatistics(M), lifetimeStatistics(M), beliefStatistics(M));
        return 0;
      }
      if (which === 'batch') {
        const until = flag(args, '--until');
        const bounds = since ? { since, until } : latestBatch(db);
        if (!bounds) {
          console.log('nothing has arrived yet');
          return 0;
        }
        const terrain = fs.existsSync(TERRAIN_PATH) ? openTerrain(TERRAIN_PATH) : null;
        printBatch(batchReport(db, { ...bounds, terrain, tz: TZ }), TZ);
        return 0;
      }
      if (which === 'opinion-packets') {
        // JSON for bin/second-opinion on the Mac (src/opinion.js): the evidence, and apart from it the accounts.
        const until = flag(args, '--until');
        const bounds = since ? { since, until: until ?? '9999' } : latestBatch(db);
        if (!bounds) {
          console.log(JSON.stringify({ packets: [], accounts: {} }));
          return 0;
        }
        // With the rule audit's flags (D32), for the script to set beside the model's disagreements.
        // They stay outside the packets: the model never sees an account, and a flag is about one.
        const terrain = openTerrain(TERRAIN_PATH);
        const name = (id) => db.prepare('SELECT characters FROM subject_ref WHERE id = ?').pluck().get(id) ?? `#${id}`;
        const ruleFlags = ruleAudit(db, terrain, { ...bounds, tz: TZ }).flags.map((f) => ({
          id: f.attempt_id, ts: f.ts, axis: f.axis, asked: name(f.subject_id), typed: f.typed,
          named: f.named.map(name), owners: f.owners.map(name),
        }));
        console.log(JSON.stringify({ ...opinionPackets(db, terrain, bounds), ruleFlags }));
        return 0;
      }
      if (which === 'exposure') {
        const rows = sumiExposure(db, { since: since ?? '0000', until: flag(args, '--until') ?? '9999' });
        if (has(args, '--json')) {
          console.log(JSON.stringify(rows));
          return 0;
        }
        const first = db.prepare("SELECT MIN(ts) FROM events WHERE producer = 'sumi' AND kind = 'trial'").pluck().get();
        if (!first) {
          console.log(`no Sumi writing in this store: all ${rows.length} phone answers are never written`);
          return 0;
        }
        const g = exposureSummary(rows, { firstWriting: first });
        console.log(`phone answers in ordinary reviews since Sumi's first writing (${first}), by hours since Sumi last wrote the kanji` +
          ' (a word: any kanji in it), joined on the character');
        for (const [kind, label] of [['kanji', 'on a kanji'], ['word', 'on a word']]) {
          const bands = ['never written', ...BANDS.map(([b]) => b)];
          const total = bands.reduce((n, b) => n + (g[kind][b]?.answers ?? 0), 0);
          const cell = (b) => {
            const c = g[kind][b] ?? { answers: 0, wrong: 0 };
            return `${b} ${c.answers}${total ? ` (${Math.round((100 * c.answers) / total)}%)` : ''}, ${c.wrong} wrong`;
          };
          console.log(`  ${label.padEnd(10)} ${total}: ${bands.map(cell).join('; ')}`);
        }
        return 0;
      }
      if (which === 'residual') {
        const r = residual(db, { since });
        for (const row of r.rows) console.log(`${String(row.n).padStart(5)}  ${row.resolution}`);
        const pct = r.share === null ? '-' : `${(r.share * 100).toFixed(1)}%`;
        console.log(`something else: ${r.somethingElse} of ${r.total} (${pct}); ${r.verdict}`);
        return 0;
      }
      if (which === 'custody') {
        const byArm = has(args, '--by-arm');
        const r = byArm ? custodyExposure(db) : custodyReport(db);
        if (has(args, '--json')) console.log(JSON.stringify(r, null, 2));
        else if (byArm) printExposure(r, TZ);
        else printCustody(r, TZ);
        return 0;
      }
      if (which === 'stacks') {
        const r = stacksReport(db, { since: since ?? '0000-00-00' });
        if (has(args, '--json')) console.log(JSON.stringify(r, null, 2));
        else printStacks(r);
        return 0;
      }
      throw new Error('report wrong | report residual | report labels | report readings | report lessons | report repeats | report causes | report x1 | report verdicts | report tiles | report postreview | report retypes | report replay | report landscape | report batch | report opinion-packets | report exposure | report custody | report stacks');
    }
    case 'status': {
      console.log(JSON.stringify(status(open()), null, 2));
      return 0;
    }
    case 'phone-data': {
      // Works on the terrain file alone: no store, no receiver, no network.
      const [terrain, out] = args;
      if (!terrain || !out) throw new Error('usage: sink phone-data <terrain.sqlite> <meaning-bundle.sqlite>');
      if (path.resolve(terrain) === path.resolve(out)) throw new Error('the phone\'s file cannot replace the terrain');
      fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
      const info = buildMeaningBundle(terrain, out);
      console.log(`${out}: terrain ${info.terrain}, ${info.count} meanings, ${(fs.statSync(out).size / 1e6).toFixed(1)} MB`);
      return 0;
    }
    case 'custody': {
      const [sub, arg] = args;
      const db = open();
      if (sub === 'on') {
        console.log(`custody switch set: triggers from ${setCustodyOn(db, arg ?? '')} enter the test`);
        return 0;
      }
      if (sub === 'pass') {
        const done = custodyPass(db, { terrain: openCustodyTerrain(CUSTODY_TERRAIN_PATH), log: console.log });
        console.log(JSON.stringify(done));
        return done.blocked ? 1 : 0;
      }
      if (sub === 'status' || sub === undefined) {
        console.log(JSON.stringify(custodyStatus(db), null, 2));
        return 0;
      }
      throw new Error('usage: sink custody status | on <YYYY-MM-DD> | pass');
    }
    case 'leech-list': {
      const usage = 'usage: sink leech-list status | make [--taught-in <store.sqlite>] | copy <store.sqlite> | release';
      const sub = args[0] ?? 'status';
      const file = sub === 'copy' ? args[1] : flag(args, '--taught-in');
      if (!['status', 'make', 'copy', 'release'].includes(sub) || (sub === 'copy' && !file)) throw new Error(usage);
      const other = file ? new Database(file, { readonly: true, fileMustExist: true }) : null;
      const db = open();
      const done = sub === 'make' ? makeLeechList(db, { other }) : sub === 'copy' ? copyLeechList(db, other)
        : sub === 'release' ? releaseLeechList(db) : leechListStatus(db);
      console.log(JSON.stringify(done, null, 2));
      return 0;
    }
    case 'pacing': {
      const json = has(args, '--json');
      const days = flag(args, '--days');
      const limit = (v) => (v === undefined ? undefined : v === 'none' ? null : Number(v));
      if (args[0] === 'backtest') {
        const file = args[1];
        if (!file) throw new Error('usage: sink pacing backtest <snapshot.sqlite> [--at <ISO time>] [--days N] [--json]');
        const at = flag(args, '--at');
        const snapshot = new Database(file, { readonly: true, fileMustExist: true });
        const r = pacingBacktest(snapshot, open(), { at: at ? Date.parse(at) : undefined, days: days ? Number(days) : undefined });
        if (json) console.log(JSON.stringify(r, null, 2));
        else {
          console.log(`pacing back-test from ${r.at}: ${r.days} days, ${r.lessons_today} lessons that day then ${r.pace} a day, ${r.reviews_in_window} reviews in the rates window`);
          console.log('day  apprentice forecast/actual   reviews forecast/actual');
          for (const row of r.rows) {
            console.log(`${String(row.day).padStart(3)}  ${row.apprentice.forecast.toFixed(1).padStart(8)} ${String(row.apprentice.actual).padStart(6)}   ${row.reviews.forecast.toFixed(1).padStart(8)} ${String(row.reviews.actual).padStart(6)}`);
          }
          console.log(`reviews in all: forecast ${r.total_reviews.forecast.toFixed(0)}, actual ${r.total_reviews.actual}`);
        }
        return 0;
      }
      const r = sinkPacing(open(), { days: days ? Number(days) : undefined,
        apprenticeLimit: limit(flag(args, '--apprentice-limit')), reviewTarget: limit(flag(args, '--review-target')) });
      if (json) console.log(JSON.stringify(r, null, 2));
      else {
        const p = r.sink;
        console.log(`${r.day}: Apprentice ${r.apprentice}, ${r.done} lessons started today, ${r.reviews_in_window} reviews in the window${r.thin ? ' (thin: the phone uses the sink\'s rates)' : ''}`);
        console.log(`limits: Apprentice ${r.apprentice_limit ?? 'none'}, reviews ${r.review_target ?? 'off'}, ${p.days} days ahead`);
        console.log(p.n === null ? 'sink: no pace (both limits off)'
          : `sink: ${p.n} today (Apprentice allows ${p.p_apprentice ?? '-'}, reviews ${p.p_reviews ?? '-'}; ${p.binding} binds on day ${p.binding_day})`);
        if (!r.phone.length) console.log('phone: no pacing event today');
        for (const e of r.phone) console.log(`phone ${e.ts}: ${e.n} (${e.rates_source} rates, ${e.done} done)`);
        if (r.agrees === false) console.log('the phone and the sink disagree');
      }
      return 0;
    }
    case 'serve': {
      // HTTPS always, unless SINK_ALLOW_HTTP=1, which is for a test receiver on a laptop only.
      const tls = readTls(DATA);
      if (!tls && process.env.SINK_ALLOW_HTTP !== '1') {
        throw new Error('no certificate in tls/: make one on the server (README.md, "Push")');
      }
      const db = open();
      const port = Number(process.env.SINK_PORT ?? 8787);
      const log = (line) => console.log(`${new Date().toISOString()} ${line}`);
      // Before anything is received (ingest.js, `rebuildIfStale`). The zone is the stored one.
      rebuildIfStale(db, log);
      const tokens = new TokenStore(DATA);
      const certificate = tls ? fingerprint(tls.cert) : null;
      // Reading labels are answered here, from the terrain file (READING-SPLIT.md). Copying a new
      // terrain in needs a restart, as the labels service does.
      const terrain = fs.existsSync(TERRAIN_PATH) ? openTerrain(TERRAIN_PATH) : null;
      // Custody (custody.js): the pass runs at start and after every import, never inside one, so
      // nothing in it can turn a stored push into an error.
      const custodyTerrain = openCustodyTerrain(CUSTODY_TERRAIN_PATH);
      const runCustody = () => {
        try {
          const done = custodyPass(db, { terrain: custodyTerrain, log });
          if (done.events) log(`custody: ${done.events} events worked`);
        } catch (err) {
          log(`custody pass failed: ${err.message}`);
        }
      };
      runCustody();
      const wanikani = new WaniKaniToken(DATA);
      // The reference lists follow WaniKani (wkreference.js): at start, every six hours, and
      // whenever the token page checks. A failure is logged by its message, which never holds the
      // token, and the lists stay as they were.
      let syncing = null;
      const syncWaniKani = () => {
        const token = wanikani.read();
        if (!token || syncing) return syncing;
        syncing = syncReference(db, waniKaniClient(token))
          .then((r) => {
            log(`WaniKani reference lists: ${r.full ? 'full' : 'incremental'}, ${r.subjects} subjects, ` +
              `${r.started} started, ${r.removed} unstarted, ${r.lifetime} lifetime counts`);
            landscape.synced();
          })
          .catch((err) => log(`WaniKani reference lists not updated: ${err.message}`))
          .finally(() => { syncing = null; });
        return syncing;
      };
      setTimeout(syncWaniKani, 30_000).unref();
      setInterval(syncWaniKani, 6 * 60 * 60 * 1000).unref();
      // And after the pushes of a review session stop (David, 2026-10-05): the phone has just
      // submitted those reviews to WaniKani, so the counts and stages have moved. The landscape
      // calls this before its statistics for the new answers; at most once in 10 minutes.
      let lastAfterPush = 0;
      const syncAfterPush = async () => {
        if (Date.now() - lastAfterPush < 10 * 60 * 1000) return;
        lastAfterPush = Date.now();
        await syncWaniKani();
      };
      // The landscape page (landscapeservice.js): its statistics follow the pushes and the syncs.
      const landscape = createLandscape({
        db, terrain, dbPath: DB_PATH, terrainPath: TERRAIN_PATH, dataDir: DATA, log,
        // How long the pushes must stop before the statistics run (seconds; default 3 minutes).
        quietMs: Number(process.env.SINK_LANDSCAPE_QUIET_S ?? 180) * 1000,
        beforeNewAnswers: syncAfterPush,
      });
      const admin = createAdmin({
        tokens,
        landscape,
        // The writing page (writingpage.js): each kanji's writing from Sumi's trials and their ink.
        writing: createWritingPage({ db, terrain, log }),
        // Where "Remember me" sessions are kept, as hashes, across restarts.
        dataDir: DATA,
        password: new AdminPassword(DATA),
        pairing: { address: process.env.SINK_PUBLIC_URL ?? `https://localhost:${port}`, certificate },
        status: () => ({ events: db.prepare('SELECT COUNT(*) AS n FROM events').get().n, reference: referenceStatus(db) }),
        wanikani,
        terrainInfo: terrainInfoOf(terrain),
        onWaniKaniCheck: syncWaniKani,
      });
      const server = createReceiver({
        db,
        dataDir: DATA,
        tokens,
        admin,
        tls,
        // The labels service (embedder/), reachable only on the compose network's private side.
        labelsUrl: process.env.SINK_LABELS_URL || null,
        readingLabels: terrain ? readingLabeller(terrain, log) : null,
        // The read API's Sumi feed (readapi.js), for read tokens.
        sumiFeed: createSumiFeed({ db, terrain }),
        // The learner's kanji swaps (swaps.js), for the phone's tile finder.
        kanjiSwaps: createKanjiSwapsFeed({ db, terrain }),
        pacing: createPacingFeed({ db }),
        sumiTuning: () => sumiTuning(db),
        sumiWriting: (char) => sumiWriting(db, terrain, char),
        // The terrain data the phone's own meaning labels read (meaningbundle.js).
        meaningBundle: meaningBundleSource({ terrainPath: TERRAIN_PATH, terrainVersion: terrain?.version,
          dir: path.join(DATA, 'bundles') }),
        // On-device meaning models for offline labels (meaningmodels.js; bin/send-model puts them there).
        meaningModelsDir: path.join(DATA, 'models'),
        // The open custody plans (custody.js), for the phone; push tokens (D61).
        plans: () => custodyPlans(db),
        onImport: (counts) => {
          runCustody();
          landscape.imported(counts);
        },
        log,
      });
      // Every interface in the container, where compose publishes one address (SINK_BIND);
      // SINK_LISTEN=127.0.0.1 for a test receiver on a laptop, which should reach nothing else.
      await new Promise((resolve) => server.listen(port, process.env.SINK_LISTEN ?? '0.0.0.0', resolve));
      console.log(`receiving on port ${port}, ${tls ? 'https' : 'plain http (test only)'}`);
      // Not secret: the phone shows it when asked to accept the certificate, to compare.
      if (tls) console.log(`certificate SHA-256 fingerprint ${certificate}`);
      console.log(`token page at ${process.env.SINK_PUBLIC_URL ?? `port ${port}`}/admin`);
      console.log(terrain ? `reading labels from terrain ${terrain.version}` : `no terrain at ${TERRAIN_PATH}: no reading labels`);
      console.log(landscape.available ? 'landscape at /admin/landscape' : 'no landscape: the terrain has no atlas');
      console.log(`custody: ${custodyTerrain ? `clusters from terrain ${CUSTODY_TERRAIN_VERSION}` : `no terrain at ${CUSTODY_TERRAIN_PATH}: entries wait for it`}`);
      landscape.start();
      await new Promise((resolve) => {
        for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, resolve);
      });
      await new Promise((resolve) => server.close(resolve));
      await landscape.close();
      return 0;
    }
    case 'sync-wanikani': {
      const token = new WaniKaniToken(DATA).read();
      if (!token) throw new Error('no WaniKani token: set one on the token page (/admin)');
      const r = await syncReference(open(), waniKaniClient(token));
      console.log(`${r.full ? 'full' : 'incremental'}, levels to ${r.levels}: ${r.subjects} subjects updated, ` +
        `${r.started} started, ${r.removed} no longer started, ${r.lifetime} lifetime counts`);
      return 0;
    }
    case 'fetch-model': {
      // Needs a network, so it runs in the receiver's container (bin/setup), never the sink's.
      if (!fs.existsSync(TERRAIN_PATH)) throw new Error(`no terrain at ${TERRAIN_PATH}: copy one in first`);
      await fetchModel(TERRAIN_PATH, path.join(path.dirname(TERRAIN_PATH), 'model'));
      return 0;
    }
    case 'snapshot': {
      if (args.length !== 1) throw new Error('snapshot needs a target path');
      const db = open();
      fs.mkdirSync(path.dirname(path.resolve(args[0])), { recursive: true });
      await db.backup(args[0]);
      // A snapshot is for copying elsewhere, so make it one file rather than a file plus a log.
      const copy = new Database(args[0]);
      copy.pragma('journal_mode = DELETE');
      copy.close();
      console.log(`snapshot written to ${args[0]}`);
      return 0;
    }
    default:
      console.error(
        'usage: sink import <file>... | import-inbox | import-subjects <cache.db> | import-learnt <cache.db> | ' +
          'rebuild-rollups [--tz Zone] | report wrong|residual|labels|readings|lessons|repeats|causes|x1|verdicts|tiles|postreview|retypes|replay|landscape|batch|custody|stacks | status | snapshot <path> | phone-data <terrain> <out> | ' +
          'serve',
      );
      return 2;
  }
}

// Exit only once stdout has drained: piped (ssh, bin/second-opinion), a write larger than the pipe's
// 64 KB is still in flight when the promise resolves, and process.exit() cut it off mid-JSON
// (opinion-packets for 4-8 Oct, 2026-10-09).
const exitAfterFlush = (code) => process.stdout.write('', () => process.exit(code));
main(process.argv.slice(2)).then(
  (code) => {
    closeCleanly();
    exitAfterFlush(code);
  },
  (err) => {
    console.error(err.message);
    closeCleanly();
    exitAfterFlush(1);
  },
);
