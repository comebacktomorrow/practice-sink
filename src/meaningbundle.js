// The meaning bundle: what the phone needs to make meaning labels itself (Japanese Apps "Meaning
// labels on the phone: snap first (plan)", option B). The phone runs a Swift copy of
// embedder/labels.py (the fork's MeaningLabels.swift); this file gives it the same terrain data the
// labels service reads, so both sides decide from the same English and the same vectors.
//
// One SQLite file per terrain version and labels version, built from the terrain file on first
// request and kept under $SINK_DATA/bundles/. The phone fetches it with its push token
// (GET /v1/meaning-bundle) and asks again only when the ETag changes.
//
// Everything in it is derived from WaniKani (the terrain's meanings and their vectors): it goes
// only to the learner's own paired phones, like the labels themselves (kanji-terrain issue #1).
//
// Tables (format meaning_bundle_v1):
//   meta(key, value)            format, terrain, label_version, model, dims, count, dtype
//   subject(id, characters)
//   meaning(subject, position, meaning, normalized)   accepted English, blacklist left out, and
//                                                     only English with a vector (labels.py Terrain)
//   text(row, text)             every stored English, sorted, row = its row in the matrix
//   matrix(id, data)            one row: count x dims little-endian float16, unit-length rows
//   related(a, b, rank)         the strongest relation between two subjects (a < b), as its place
//                               in RELATION_ORDER
//   partner(a, b)               transitivity pairs (a < b)
//   valency(subject, valency)   each partner's valency, as a JSON array
//   link_types(a, b, mask)      every relation type between two subjects (a < b): bit i set for
//                               LINK_TYPES[i], listed in meta `link_types`. For the fork's lens only
//                               (History, step 4): labels read `related`, never this.
//   split_*                     what the phone's reading split reads (splitbundle.js), named by meta
//                               `split_data`. For its History page only, as yet
//
// link_types and split_* were added inside meaning_bundle_v1 (meta `links_version`, `split_data`), not as a v2: the phones
// in use accept only a bundle whose format is exactly meaning_bundle_v1, and would drop their
// labels on a v2. A phone that knows nothing of a table ignores it. The ETag and file name name
// both versions, so every phone fetches the new file once.

import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { SPLIT_DATA_VERSION, addSplitTables } from './splitbundle.js';

export const BUNDLE_FORMAT = 'meaning_bundle_v1';
// embedder/labels.py VERSION: the rules the bundle is for. Kept in step by test/meaningbundle.test.js.
export const LABEL_VERSION = 'meaning_labels_v5';
// embedder/labels.py RELATION_ORDER, strongest first.
export const RELATION_ORDER = ['transitivity_pair', 'twin', 'shared_kanji', 'has_component',
  'shared_component', 'same_slot_part', 'visually_similar', 'shape_neighbour', 'close_meaning',
  'shared_meaning', 'near_synonym'];

// Every relation type in the terrain, in a fixed order: bit i of link_types.mask is LINK_TYPES[i].
// Appending a type is safe; reordering changes every mask, so it's a new LINKS_VERSION.
export const LINKS_VERSION = 'link_types_v1';
export const LINK_TYPES = ['visually_similar', 'shape_neighbour', 'similar_slot_part', 'same_slot_part',
  'shared_component', 'has_component', 'shared_reading', 'phonetic_series', 'shared_meaning',
  'close_meaning', 'anticipated_confusion', 'near_synonym', 'antonym', 'kanji_in_word', 'shared_kanji',
  'transitivity_pair', 'part_of_speech_pair', 'same_word', 'alternative_kanji', 'see_also', 'twin', 'sounds_alike'];

/** Each pair's types as a mask, from the terrain's relations: Map 'a:b' (a < b) -> mask. */
export function linkMasks(t) {
  const masks = new Map();
  for (const r of t.prepare('SELECT a, b, type FROM relation').iterate()) {
    const bit = LINK_TYPES.indexOf(r.type);
    if (bit < 0) throw new Error(`relation type ${r.type} has no bit in LINK_TYPES`);
    const key = `${Math.min(r.a, r.b)}:${Math.max(r.a, r.b)}`;
    masks.set(key, (masks.get(key) ?? 0) | (2 ** bit));
  }
  return masks;
}

/** The types a mask names. */
export const typesOf = (mask) => LINK_TYPES.filter((_, i) => Math.floor(mask / 2 ** i) % 2 === 1);

const scratch = new Float32Array(1);
const bits = new Uint32Array(scratch.buffer);

/** IEEE 754 half precision of a float32, rounded to nearest, ties to even. */
export function toHalf(value) {
  scratch[0] = value;
  const x = bits[0];
  const sign = (x >>> 16) & 0x8000;
  let exp = ((x >>> 23) & 0xff) - 127 + 15;
  let mant = x & 0x7fffff;
  if (((x >>> 23) & 0xff) === 0xff) return sign | 0x7c00 | (mant ? 0x200 : 0); // inf, NaN
  if (exp <= 0) {
    if (exp < -10) return sign;
    mant |= 0x800000;
    const shift = 14 - exp;
    const half = mant >>> shift;
    const rest = mant & ((1 << shift) - 1);
    const mid = 1 << (shift - 1);
    return sign | (rest > mid || (rest === mid && (half & 1)) ? half + 1 : half);
  }
  const rest = mant & 0x1fff;
  mant >>>= 13;
  if (rest > 0x1000 || (rest === 0x1000 && (mant & 1))) {
    mant += 1;
    if (mant === 0x400) { mant = 0; exp += 1; }
  }
  if (exp >= 31) return sign | 0x7c00;
  return sign | (exp << 10) | mant;
}

/** The float32 a half-precision value stands for. */
export function fromHalf(h) {
  const sign = h & 0x8000 ? -1 : 1;
  const exp = (h >>> 10) & 0x1f;
  const mant = h & 0x3ff;
  if (exp === 0) return sign * mant * 2 ** -24;
  if (exp === 31) return mant ? NaN : sign * Infinity;
  return sign * (1 + mant / 1024) * 2 ** (exp - 15);
}

/**
 * Writes the bundle for the terrain at `terrainPath` to `outPath` (replacing it). Returns
 * {terrain, model, count, dims}.
 */
export function buildMeaningBundle(terrainPath, outPath) {
  const t = new Database(terrainPath, { readonly: true, fileMustExist: true });
  try {
    const terrain = t.prepare("SELECT value FROM meta WHERE key = 'version'").get().value;
    const { key: model } = t.prepare('SELECT key FROM embedding_model').get();
    const rows = t.prepare('SELECT text, vector FROM meaning_vector WHERE model = ? ORDER BY text').all(model);
    if (rows.length === 0) throw new Error('the terrain has no meaning vectors');
    const dims = rows[0].vector.length / 4;
    const matrix = Buffer.alloc(rows.length * dims * 2);
    rows.forEach((r, i) => {
      const v = new Float32Array(r.vector.buffer, r.vector.byteOffset, dims);
      for (let j = 0; j < dims; j += 1) matrix.writeUInt16LE(toHalf(v[j]), (i * dims + j) * 2);
    });
    const stored = new Set(rows.map((r) => r.text));

    const tmp = `${outPath}.tmp-${process.pid}`;
    fs.rmSync(tmp, { force: true });
    const b = new Database(tmp);
    b.exec(`
      CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE subject (id INTEGER PRIMARY KEY, characters TEXT);
      CREATE TABLE meaning (subject INTEGER NOT NULL, position INTEGER NOT NULL, meaning TEXT NOT NULL,
                            normalized TEXT NOT NULL, PRIMARY KEY (subject, position));
      CREATE TABLE text (row INTEGER PRIMARY KEY, text TEXT NOT NULL UNIQUE);
      CREATE TABLE matrix (id INTEGER PRIMARY KEY, data BLOB NOT NULL);
      CREATE TABLE related (a INTEGER NOT NULL, b INTEGER NOT NULL, rank INTEGER NOT NULL, PRIMARY KEY (a, b));
      CREATE TABLE partner (a INTEGER NOT NULL, b INTEGER NOT NULL, PRIMARY KEY (a, b));
      CREATE TABLE valency (subject INTEGER PRIMARY KEY, valency TEXT NOT NULL);
      CREATE TABLE link_types (a INTEGER NOT NULL, b INTEGER NOT NULL, mask INTEGER NOT NULL,
                               PRIMARY KEY (a, b)) WITHOUT ROWID;
    `);
    b.transaction(() => {
      const meta = b.prepare('INSERT INTO meta VALUES (?, ?)');
      for (const [k, v] of Object.entries({ format: BUNDLE_FORMAT, terrain, label_version: LABEL_VERSION,
        model, dims: String(dims), count: String(rows.length), dtype: 'float16le',
        links_version: LINKS_VERSION, split_data: SPLIT_DATA_VERSION, link_types: JSON.stringify(LINK_TYPES) })) meta.run(k, v);
      const subject = b.prepare('INSERT INTO subject VALUES (?, ?)');
      for (const s of t.prepare('SELECT id, characters FROM subject ORDER BY id').all()) subject.run(s.id, s.characters);
      const meaning = b.prepare('INSERT INTO meaning VALUES (?, ?, ?, ?)');
      for (const m of t.prepare(`SELECT subject, position, meaning, normalized FROM subject_meaning
                                 WHERE meaning_type != 'blacklist' ORDER BY subject, position`).all()) {
        if (stored.has(m.normalized)) meaning.run(m.subject, m.position, m.meaning, m.normalized);
      }
      const text = b.prepare('INSERT INTO text VALUES (?, ?)');
      rows.forEach((r, i) => text.run(i, r.text));
      b.prepare('INSERT INTO matrix VALUES (1, ?)').run(matrix);
      const related = new Map();
      RELATION_ORDER.forEach((type, rank) => {
        for (const r of t.prepare('SELECT a, b FROM relation WHERE type = ?').all(type)) {
          const key = `${Math.min(r.a, r.b)}:${Math.max(r.a, r.b)}`;
          if (!related.has(key)) related.set(key, rank);
        }
      });
      const rel = b.prepare('INSERT INTO related VALUES (?, ?, ?)');
      for (const [key, rank] of related) {
        const [a, c] = key.split(':').map(Number);
        rel.run(a, c, rank);
      }
      const link = b.prepare('INSERT INTO link_types VALUES (?, ?, ?)');
      for (const [key, mask] of linkMasks(t)) {
        const [a, c] = key.split(':').map(Number);
        link.run(a, c, mask);
      }
      const partner = b.prepare('INSERT OR IGNORE INTO partner VALUES (?, ?)');
      const valency = b.prepare('INSERT OR REPLACE INTO valency VALUES (?, ?)');
      for (const r of t.prepare("SELECT a, b, evidence FROM relation WHERE type = 'transitivity_pair'").all()) {
        const e = JSON.parse(r.evidence);
        partner.run(Math.min(r.a, r.b), Math.max(r.a, r.b));
        valency.run(r.a, JSON.stringify(e.a?.valency ?? []));
        valency.run(r.b, JSON.stringify(e.b?.valency ?? []));
      }
      addSplitTables(t, b);
    })();
    b.close();
    fs.renameSync(tmp, outPath);
    return { terrain, model, count: rows.length, dims };
  } finally {
    t.close();
  }
}

/** The ETag of a bundle: its format, the terrain's version and the labels version. */
export function bundleEtag(terrainVersion) {
  return `"${BUNDLE_FORMAT}-${terrainVersion}-${LABEL_VERSION}-${LINKS_VERSION}-${SPLIT_DATA_VERSION}"`;
}

/**
 * The receiver's source of the bundle: `() => {etag, path}`, building the file the first time it
 * is asked for (and again for a new terrain or labels version), or null when there is no terrain.
 */
export function meaningBundleSource({ terrainPath, terrainVersion, dir }) {
  if (!terrainPath || !terrainVersion || !fs.existsSync(terrainPath)) return null;
  const etag = bundleEtag(terrainVersion);
  const file = path.join(dir, `meaning-${terrainVersion}-${LABEL_VERSION}-${LINKS_VERSION}-${SPLIT_DATA_VERSION}.sqlite`);
  return () => {
    if (!fs.existsSync(file)) {
      fs.mkdirSync(dir, { recursive: true });
      buildMeaningBundle(terrainPath, file);
    }
    return { etag, path: file };
  };
}
