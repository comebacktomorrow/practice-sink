// The reading split's part of the meaning bundle (meaningbundle.js): what the phone's Swift copy of
// readingsplit.js needs from the terrain, and no more. The phone has no terrain file (about 230 MB);
// these tables hold the same answers to every question the split asks of one.
//
// `BundleTerrain` below reads them back for this side's copy, so the hand-edited vectors
// (test/fixtures/reading-split-golden.json) run against the bundle as well as against a terrain. The
// phone's copy runs them on the same tables (test/fixtures/reading-split-bundle.sql, bin/split-bundle).
//
// Tables (meta `split_data`, SPLIT_DATA_VERSION):
//   split_subject(id, type, level, characters)
//   split_reading(subject, position, reading, hiragana, is_primary, reading_type, accepted)
//   split_segment(subject, reading, position, characters, kana, kind, kanji, base_reading,
//                 reading_type, changes)      an aligned word reading's segments. A word reading with
//                                             no rows here is unaligned
//   split_kanji(word, ord, kanji)             a word's kanji components, in the split's order
//   split_link(kind, a, b)                    a < b; kind is a place in SPLIT_LINKS, and its rules are
//                                             already applied: `looks_alike` is READING-SPLIT.md §6,
//                                             `close_meaning` §2's mutual ranks
//
// Like the rest of the bundle it is derived from WaniKani and goes only to the learner's own paired
// phones (kanji-terrain issue #1).

import { Terrain, meaningsClose, shapesLookAlike } from './readingsplit.js';

export const SPLIT_DATA_VERSION = 'split_data_v1';
// Appending a kind is safe; reordering is a new SPLIT_DATA_VERSION.
export const SPLIT_LINKS = ['looks_alike', 'shared_meaning', 'close_meaning', 'twin', 'transitivity_pair', 'shared_component'];

const SCHEMA = `
  CREATE TABLE split_subject (id INTEGER PRIMARY KEY, type TEXT NOT NULL, level INTEGER NOT NULL, characters TEXT);
  CREATE TABLE split_reading (subject INTEGER NOT NULL, position INTEGER NOT NULL, reading TEXT NOT NULL,
    hiragana TEXT NOT NULL, is_primary INTEGER NOT NULL, reading_type TEXT, accepted INTEGER NOT NULL,
    PRIMARY KEY (subject, position)) WITHOUT ROWID;
  CREATE INDEX split_reading_by_hiragana ON split_reading (hiragana);
  CREATE TABLE split_segment (subject INTEGER NOT NULL, reading TEXT NOT NULL, position INTEGER NOT NULL,
    characters TEXT NOT NULL, kana TEXT NOT NULL, kind TEXT NOT NULL, kanji INTEGER, base_reading TEXT,
    reading_type TEXT, changes TEXT, PRIMARY KEY (subject, reading, position)) WITHOUT ROWID;
  CREATE INDEX split_segment_by_kanji ON split_segment (kanji);
  CREATE TABLE split_kanji (word INTEGER NOT NULL, ord INTEGER NOT NULL, kanji INTEGER NOT NULL,
    PRIMARY KEY (word, ord)) WITHOUT ROWID;
  CREATE TABLE split_link (kind INTEGER NOT NULL, a INTEGER NOT NULL, b INTEGER NOT NULL,
    PRIMARY KEY (kind, a, b)) WITHOUT ROWID;
  CREATE INDEX split_link_by_b ON split_link (kind, b);
`;

/** Writes the tables into bundle `b` from the terrain database `t`. The caller holds the transaction. */
export function addSplitTables(t, b) {
  b.exec(SCHEMA);
  const terrain = new Terrain(t);
  const copy = (table, sql) => {
    let insert = null;
    for (const row of t.prepare(sql).raw().iterate()) {
      insert ??= b.prepare(`INSERT INTO ${table} VALUES (${row.map(() => '?').join(', ')})`);
      insert.run(...row);
    }
  };
  // Kanji and words only: the split says nothing of a radical or a kana-only word.
  copy('split_subject', `SELECT id, type, level, characters FROM subject WHERE type IN ('kanji', 'vocabulary') ORDER BY id`);
  // Every subject with a reading, kana-only words included: a whole answer can be one of theirs.
  copy('split_subject', `SELECT id, type, level, characters FROM subject WHERE type NOT IN ('kanji', 'vocabulary')
                           AND id IN (SELECT subject FROM subject_reading) ORDER BY id`);
  copy('split_reading', `SELECT subject, position, reading, hiragana, is_primary, reading_type, accepted
                           FROM subject_reading ORDER BY subject, position`);
  copy('split_segment', `SELECT a.subject, a.reading, a.position, a.characters, a.kana, a.kind, a.kanji,
                                a.base_reading, a.reading_type, a.changes
                           FROM alignment a JOIN word_reading w ON w.subject = a.subject AND w.reading = a.reading
                          WHERE w.aligned = 1 ORDER BY a.subject, a.reading, a.position`);

  const component = b.prepare('INSERT INTO split_kanji VALUES (?, ?, ?)');
  for (const id of t.prepare("SELECT id FROM subject WHERE type = 'vocabulary' ORDER BY id").pluck().all()) {
    terrain.kanjiOf(id).forEach((k, i) => component.run(id, i, k));
  }
  // Each relation read once: asking for every subject's neighbours in turn takes a minute, and the
  // receiver builds this while a phone waits.
  const link = b.prepare('INSERT OR IGNORE INTO split_link VALUES (?, ?, ?)');
  const links = (kind, type, holds = null) => {
    for (const r of t.prepare('SELECT a, b, evidence FROM relation WHERE type = ?').iterate(type)) {
      if (!holds || holds(JSON.parse(r.evidence))) link.run(SPLIT_LINKS.indexOf(kind), Math.min(r.a, r.b), Math.max(r.a, r.b));
    }
  };
  links('looks_alike', 'visually_similar');
  links('looks_alike', 'shape_neighbour', shapesLookAlike);
  links('close_meaning', 'close_meaning', meaningsClose);
  for (const type of ['shared_meaning', 'twin', 'transitivity_pair', 'shared_component']) links(type, type);
}

/** The split's lookups, answered from a bundle's split_* tables in place of a terrain file. */
export class BundleTerrain extends Terrain {
  constructor(db) {
    const data = db.prepare("SELECT value FROM meta WHERE key = 'split_data'").pluck().get();
    if (data !== SPLIT_DATA_VERSION) throw new Error(`split data ${data}; this reads ${SPLIT_DATA_VERSION}`);
    super(db, {
      version: db.prepare("SELECT value FROM meta WHERE key = 'terrain'").pluck().get(),
      queries: {
        subject: db.prepare('SELECT id, type, level, characters FROM split_subject WHERE id = ?'),
        kanjiByCharacters: db.prepare("SELECT id FROM split_subject WHERE type = 'kanji' AND characters = ?"),
        readings: db.prepare(
          `SELECT position, reading, hiragana, is_primary, reading_type, accepted
             FROM split_reading WHERE subject = ? ORDER BY position`),
        acceptedBy: db.prepare('SELECT DISTINCT subject FROM split_reading WHERE hiragana = ? AND accepted = 1'),
        wordReading: db.prepare(
          'SELECT reading, 1 AS aligned FROM split_segment WHERE subject = ? AND reading = ? LIMIT 1'),
        alignment: db.prepare(
          `SELECT position, characters, kana, kind, kanji, base_reading, reading_type, changes
             FROM split_segment WHERE subject = ? AND reading = ? ORDER BY position`),
        segmentsOf: db.prepare(
          `SELECT subject, reading, position, kana, base_reading, reading_type
             FROM split_segment WHERE kanji = ? AND kind = 'kanji' ORDER BY subject, reading, position`),
        components: db.prepare('SELECT kanji FROM split_kanji WHERE word = ? ORDER BY ord'),
        link: db.prepare('SELECT 1 FROM split_link WHERE kind = ? AND a = ? AND b = ?'),
        linked: db.prepare(
          `SELECT b AS other FROM split_link WHERE kind = @kind AND a = @id
           UNION SELECT a FROM split_link WHERE kind = @kind AND b = @id ORDER BY other`),
      },
    });
  }

  has(type, a, b) {
    return this.q.link.get(SPLIT_LINKS.indexOf(type), Math.min(a, b), Math.max(a, b)) !== undefined;
  }

  linked(kind, id) {
    return this.cached(`${kind}|${id}`, () => this.q.linked.pluck().all({ kind: SPLIT_LINKS.indexOf(kind), id }));
  }

  lookAlikes(k) { return this.linked('looks_alike', k); }

  sameMeaning(id) { return this.linked('shared_meaning', id); }

  closeTo(id) { return this.linked('close_meaning', id); }
}
