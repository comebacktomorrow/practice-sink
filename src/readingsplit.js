// The reading split (READING-SPLIT.md): a wrong reading answer, split along the asked word's
// kanji by the terrain's alignment, with where each kanji's sound came from.
//
// One copy, here. The receiver answers the phone's reading items with it (serve.js) and
// `report readings` runs it over the history (reports.js). test/fixtures/reading-split-golden.json
// holds hand-edited vectors, run against a hand-cut terrain (reading-split-terrain.sql). A
// changed rule, source, order or text is a new SPLIT_VERSION.
//
// Reads the terrain file only (kanji-terrain FORMAT.md, format 1), read-only. Nothing typed is
// logged or kept.

import Database from 'better-sqlite3';
import { diff, normalise, parse } from './kanadiff.js';
import { impossibleKana, keyboardSlip, KEYBOARD_VERSION } from './keyboard.js';

export const SPLIT_VERSION = 'reading_split_v3';
export { KEYBOARD_VERSION };

// §2: a whole answer's relations to the asked item, in the order that names one.
const RELATIONS = ['looks_alike', 'twin', 'transitivity_pair', 'shares_kanji', 'same_meaning', 'close_meaning',
  'partner', 'shares_component', 'none'];
// §3.2: a piece's sources, in the order they are tried, which is also their rank in §4.
const RANK = { right: 0, sound_change: 1, other_reading: 2, partner: 3, blend: 4, looks_alike: 5, same_meaning: 6,
  close_meaning: 7, shape: 8, slip: 9, near: 10, missing: 11, none: 12 };
// Exact sources: the piece is a reading the learner knows. These, with `right`, are §4's known readings.
const EXACT = ['sound_change', 'other_reading', 'partner', 'looks_alike', 'same_meaning', 'close_meaning'];
const KNOWN = new Set(['right', ...EXACT]);
// v2 (§3.2): a blend of two of the kanji's readings, and a near miss to a related kanji's, name a
// source too, but are not known readings, so they do not steer the cut (§4 rule 1).
const SOURCED = new Set([...EXACT, 'blend', 'near']);
// Retrieval: the piece is found elsewhere in what the learner knows. A retrieval piece keeps the
// transformation that would also explain it as its alternative (§3.4).
const RETRIEVAL = new Set(['other_reading', 'partner', 'blend', 'looks_alike', 'same_meaning', 'close_meaning']);
// v3 (§3.4): a voicing change at a boundary, missed or added, is one modifier tap on the kana keyboard
// and could be a word stored unvoiced, so it keeps the voicing that would also explain it (誕生
// たんしょう: "生: rendaku missed, or voicing"). The string cannot choose (mistake-model review,
// 2026-11-21).
const VOICING_CHANGES = new Set(['rendaku', 'handakuten']);
const keepsAlternative = (piece) => RETRIEVAL.has(piece.source)
  || (piece.source === 'sound_change' && piece.changes.some((c) => VOICING_CHANGES.has(c)));
// §3.4: the words for a keyboard slip.
const SLIP_WORDS = { flick: 'one flick', next_key: 'next key', modifier: '゛/small key' };
// §3.2 near: only readings this long, on both sides; one mora is near almost anything.
const NEAR_MIN_MORAE = 2;
// TAXONOMY.md's R19, a partner's reading (agreed by David 2026-09-26; READING-SPLIT.md §3.2).
const PARTNER_CLASS = 'R19';

// §6: the measure sources, and how near both ways counts as looking alike.
const MEASURES = ['kanjidist_transport', 'yencken_stroke_edit', 'yencken_yeh_li'];
const LISTS = ['kanjium_lookalikes', 'yencken_flashcards'];
const LOOK_RANK = 3;
const CLOSE_RANK = 10;

// Sound changes (§3.2). Rendaku voices a plain k, s, t or h first mora; ち and つ also become じ
// and ず, as the terrain's T2 labels them.
const VOICED = new Map();
for (const [plain, voiced] of [['かきくけこ', 'がぎぐげご'], ['さしすせそ', 'ざじずぜぞ'], ['たちつてと', 'だぢづでど'],
  ['はひふへほ', 'ばびぶべぼ']]) {
  [...plain].forEach((c, i) => VOICED.set(c, [[...voiced][i]]));
}
VOICED.get('ち').push('じ');
VOICED.get('つ').push('ず');
const HANDAKUTEN = new Map([...'はひふへほ'].map((c, i) => [c, [...'ぱぴぷぺぽ'][i]]));
const CHANGE_NAME = { rendaku: 'rendaku', sokuon: 'small っ', handakuten: 'handakuten' };

// Shape classes (§3.2), in the order the first edit's labels are read.
const SHAPE_CLASS = [['vowel_length', 'R1'], ['vowel_quality', 'R2'], ['voicing', 'R3'], ['small_kana', 'R6'],
  ['yoon', 'R6'], ['same_sound', 'R7'], ['gemination', 'R5'], ['nasal', 'R8'], ['transposed', 'R8'],
  ['consonant', 'R18'], ['dropped_mora', 'R8'], ['added_mora', 'R8']];

/** Whether a `shape_neighbour` pair's evidence makes it a look-alike (§6): listed, or near both ways. */
export function shapesLookAlike(ev) {
  return LISTS.some((key) => ev[key]) || MEASURES.some((key) => {
    const m = ev[key];
    return Boolean(m) && m.a_ranks_b >= 1 && m.a_ranks_b <= LOOK_RANK && m.b_ranks_a >= 1 && m.b_ranks_a <= LOOK_RANK;
  });
}

/** Whether a `close_meaning` pair's evidence is close both ways (§2's rank rule). */
export function meaningsClose(ev) {
  return ev.a_ranks_b >= 1 && ev.a_ranks_b <= CLOSE_RANK && ev.b_ranks_a >= 1 && ev.b_ranks_a <= CLOSE_RANK;
}

/**
 * A terrain file, opened read-only, with the lookups the split makes. Everything read is
 * memoised: a file never changes under a reader (FORMAT.md, "The file").
 */
export class Terrain {
  /** `source`: a bundle's version and queries (splitbundle.js), in place of a terrain file's own. */
  constructor(db, source = null) {
    this.db = db;
    this.memo = new Map();
    if (source) {
      this.version = source.version;
      this.q = source.queries;
      return;
    }
    this.version = db.prepare("SELECT value FROM meta WHERE key = 'version'").pluck().get();
    const format = db.pragma('user_version', { simple: true });
    if (format !== 1) throw new Error(`terrain format ${format}; this reads format 1`);
    this.q = {
      subject: db.prepare('SELECT id, type, level, characters FROM subject WHERE id = ?'),
      kanjiByCharacters: db.prepare("SELECT id FROM subject WHERE type = 'kanji' AND characters = ?"),
      readings: db.prepare(
        `SELECT position, reading, hiragana, is_primary, reading_type, accepted
           FROM subject_reading WHERE subject = ? ORDER BY position`),
      acceptedBy: db.prepare('SELECT DISTINCT subject FROM subject_reading WHERE hiragana = ? AND accepted = 1'),
      wordReading: db.prepare('SELECT reading, aligned, irregular FROM word_reading WHERE subject = ? AND reading = ?'),
      alignment: db.prepare(
        `SELECT position, characters, kana, kind, kanji, base_reading, reading_type, changes
           FROM alignment WHERE subject = ? AND reading = ? ORDER BY position`),
      segmentsOf: db.prepare(
        `SELECT a.subject, a.reading, a.position, a.kana, a.base_reading, a.reading_type
           FROM alignment a WHERE a.kanji = ? AND a.kind = 'kanji'
          ORDER BY a.subject, a.reading, a.position`),
      components: db.prepare(
        `SELECT r.b FROM relation r JOIN subject s ON s.id = r.b
          WHERE r.a = ? AND r.type = 'has_component' AND s.type = 'kanji'
          ORDER BY json_extract(r.evidence, '$.position'), r.b`),
      relation: db.prepare('SELECT evidence FROM relation WHERE type = ? AND a = ? AND b = ?'),
      symmetric: db.prepare(
        `SELECT CASE WHEN a = ? THEN b ELSE a END AS other, evidence FROM relation
          WHERE type = ? AND (a = ? OR b = ?)`),
    };
  }

  cached(key, make) {
    if (!this.memo.has(key)) this.memo.set(key, make());
    return this.memo.get(key);
  }

  subject(id) {
    return this.cached(`s${id}`, () => this.q.subject.get(id) ?? null);
  }

  readings(id) {
    return this.cached(`r${id}`, () => this.q.readings.all(id));
  }

  acceptedBy(kana) {
    return this.q.acceptedBy.pluck().all(kana);
  }

  /** A word's readings in order, primary first, each with its alignment (null if unaligned). */
  wordReadings(id) {
    return this.cached(`w${id}`, () => {
      const ordered = [...this.readings(id)].sort((x, y) => y.is_primary - x.is_primary || x.position - y.position);
      return ordered.map((r) => {
        const w = this.q.wordReading.get(id, r.reading);
        const aligned = w && w.aligned === 1;
        return { reading: r.hiragana, segments: aligned ? this.q.alignment.all(id, r.reading) : null };
      });
    });
  }

  /** Every word's segment of kanji `k`, with the rest of that word's segments. */
  segmentsOf(k) {
    return this.cached(`g${k}`, () => this.q.segmentsOf.all(k).map((row) => ({
      ...row, all: this.cached(`a${row.subject}|${row.reading}`, () => this.q.alignment.all(row.subject, row.reading)),
    })));
  }

  /** The kanji a subject is written with: itself for a kanji, its kanji components for a word. */
  kanjiOf(id) {
    return this.cached(`k${id}`, () => {
      const s = this.subject(id);
      if (!s) return [];
      return s.type === 'kanji' ? [id] : this.q.components.pluck().all(id);
    });
  }

  kanjiByCharacters(ch) {
    return this.q.kanjiByCharacters.pluck().get(ch) ?? null;
  }

  has(type, a, b) {
    const x = Math.min(a, b);
    const y = Math.max(a, b);
    return this.cached(`${type}|${x}|${y}`, () => this.q.relation.get(type, x, y) !== undefined);
  }

  /** Symmetric relations of one type from `id`: other -> parsed evidence. */
  neighbours(type, id) {
    return this.cached(`n${type}|${id}`, () =>
      new Map(this.q.symmetric.all(id, type, id, id).map((r) => [r.other, JSON.parse(r.evidence)])));
  }

  /** Kanji that look like kanji `k` (§6), in id order. */
  lookAlikes(k) {
    return this.cached(`l${k}`, () => {
      const out = new Set(this.neighbours('visually_similar', k).keys());
      for (const [other, ev] of this.neighbours('shape_neighbour', k)) {
        if (shapesLookAlike(ev)) out.add(other);
      }
      return [...out].sort((x, y) => x - y);
    });
  }

  /** Subjects that accept an English answer `id` accepts (`shared_meaning`), in id order. */
  sameMeaning(id) {
    return this.cached(`m${id}`, () => [...this.neighbours('shared_meaning', id).keys()].sort((x, y) => x - y));
  }

  /** Subjects that are a mutual `close_meaning` pair with `id` (§2's rank rule), in id order. */
  closeTo(id) {
    return this.cached(`c${id}`, () => [...this.neighbours('close_meaning', id)]
      .filter(([, ev]) => meaningsClose(ev))
      .map(([other]) => other)
      .sort((x, y) => x - y));
  }
}

/** Opens a terrain file read-only. */
export function openTerrain(path) {
  return new Terrain(new Database(path, { readonly: true, fileMustExist: true }));
}

// ---------------------------------------------------------------------------------------------
// Helpers

const chars = (t, id) => t.subject(id)?.characters ?? '?';
const byLevelThenId = (t) => (x, y) => t.subject(x).level - t.subject(y).level || x - y;

/** The kanji segments either side of index `i`, kana segments passed over: before, then after. */
function kanjiNeighbours(segments, i) {
  const out = [];
  for (let j = i - 1; j >= 0; j--) {
    if (segments[j].kind === 'kanji') { out.push(segments[j]); break; }
    if (segments[j].kind !== 'kana') break;
  }
  for (let j = i + 1; j < segments.length; j++) {
    if (segments[j].kind === 'kanji') { out.push(segments[j]); break; }
    if (segments[j].kind !== 'kana') break;
  }
  return out;
}

/** The learnt word, not `asked`, that has kanji `k` and kanji `j` in adjacent kanji segments. */
function partnerWord(t, k, j, asked, learnt) {
  const words = [];
  for (const row of t.segmentsOf(k)) {
    if (row.subject === asked || !learnt(row.subject)) continue;
    const i = row.all.findIndex((s) => s.position === row.position);
    if (kanjiNeighbours(row.all, i).some((s) => s.kanji === j)) words.push(row.subject);
  }
  return words.length ? words.sort(byLevelThenId(t))[0] : null;
}

function rendaku(r) {
  const [first, ...rest] = [...r];
  return (VOICED.get(first) ?? []).map((v) => v + rest.join(''));
}

function handakuten(r) {
  const [first, ...rest] = [...r];
  return HANDAKUTEN.has(first) ? [HANDAKUTEN.get(first) + rest.join('')] : [];
}

function sokuon(r) {
  const morae = parse(r).map((m) => m.text);
  return morae.length === 1 ? [r + 'っ'] : [morae.slice(0, -1).join('') + 'っ'];
}

/** The device's few words for one kana diff edit (the fork's SystemLabel.shortName), lower-cased. */
function shortName(edit) {
  const labels = new Set(edit.labels);
  let name;
  if (labels.has('vowel_length')) name = edit.op === 'ins' ? 'Vowel extension' : edit.op === 'del' ? 'Vowel shortened' : 'Vowel length';
  else if (labels.has('voicing')) name = 'Voicing';
  else if (labels.has('small_kana')) name = 'Small kana';
  else if (labels.has('yoon')) name = 'Contraction';
  else if (labels.has('same_sound')) name = 'Same sound, other spelling';
  else if (labels.has('gemination')) name = 'Small っ';
  else if (labels.has('nasal')) name = edit.op === 'ins' ? 'ん added' : edit.op === 'del' ? 'ん dropped' : 'ん';
  else if (labels.has('transposed')) name = 'Swapped order';
  else if (labels.has('vowel_quality')) name = 'Vowel';
  else if (labels.has('consonant')) name = 'Consonant';
  else name = edit.op === 'del' ? 'Sound dropped' : edit.op === 'ins' ? 'Sound added' : 'Different sound';
  return name[0].toLowerCase() + name.slice(1);
}

function shapeClass(edits) {
  for (const edit of edits) {
    for (const [label, cls] of SHAPE_CLASS) if (edit.labels.includes(label)) return cls;
  }
  return null;
}

// ---------------------------------------------------------------------------------------------
// §2: the whole answer

function relationsBetween(t, a, s, asked, learnt) {
  const kA = t.kanjiOf(a.id);
  const kS = t.kanjiOf(s.id);
  const found = [];
  const look = kS.find((k) => !kA.includes(k) && kA.some((x) => t.lookAlikes(x).includes(k)));
  if (look !== undefined) found.push({ relation: 'looks_alike', kanji: look });
  if (t.has('twin', a.id, s.id)) found.push({ relation: 'twin' });
  if (t.has('transitivity_pair', a.id, s.id)) found.push({ relation: 'transitivity_pair' });
  const shared = kA.find((k) => kS.includes(k));
  if (shared !== undefined) found.push({ relation: 'shares_kanji', kanji: shared });
  if (t.has('shared_meaning', a.id, s.id)) found.push({ relation: 'same_meaning' });
  if (t.closeTo(a.id).includes(s.id)) found.push({ relation: 'close_meaning' });
  if (a.type === 'kanji' && s.type === 'kanji') {
    const word = partnerWord(t, a.id, s.id, asked, learnt);
    if (word !== null) found.push({ relation: 'partner', word });
  }
  if (kA.some((x) => kS.some((y) => x !== y && t.has('shared_component', x, y)))) {
    found.push({ relation: 'shares_component' });
  }
  return found;
}

function wholeMatch(t, a, text, asked, learnt) {
  const matches = t.acceptedBy(text)
    .filter((id) => id !== asked && learnt(id))
    .map((id) => {
      const s = t.subject(id);
      const relations = relationsBetween(t, a, s, asked, learnt);
      return { s, relations, first: relations[0] ?? { relation: 'none' } };
    });
  matches.sort((x, y) => RELATIONS.indexOf(x.first.relation) - RELATIONS.indexOf(y.first.relation)
    || (x.s.type === a.type ? 0 : 1) - (y.s.type === a.type ? 0 : 1)
    || x.s.id - y.s.id);
  return matches[0] ?? null;
}

function wholeLabel(t, a, m) {
  const S = m.s.characters;
  const f = m.first;
  let text;
  let subjects = [m.s.id];
  switch (f.relation) {
    case 'looks_alike':
      text = `Looks like ${chars(t, f.kanji)}` + (f.kanji === m.s.id ? '' : ` (${S})`);
      subjects = f.kanji === m.s.id ? [m.s.id] : [f.kanji, m.s.id];
      break;
    case 'twin':
      text = `${m.s.type === 'kanji' ? "Kanji's" : "Word's"} reading (${S})`;
      break;
    case 'transitivity_pair':
      text = `Transitivity pair (${S})`;
      break;
    case 'shares_kanji':
      if (S.includes(a.characters)) text = `Longer word's reading (${S})`;
      else if (a.characters.includes(S)) text = `${m.s.type === 'kanji' ? "Kanji's" : "Part's"} reading (${S})`;
      else text = `Shares ${chars(t, f.kanji)} (${S})`;
      break;
    case 'same_meaning':
      text = `Same meaning as ${S}`;
      break;
    case 'close_meaning':
      text = `Close in meaning to ${S}`;
      break;
    case 'partner':
      text = `${a.characters} → ${S} (${chars(t, f.word)})`;
      subjects = [m.s.id, f.word];
      break;
    case 'shares_component':
      text = `Shares a part with ${S}`;
      break;
    default:
      text = `Same reading as ${S}`;
  }
  return { text, class: f.relation === 'twin' ? 'R9' : 'R15', subjects };
}

const wholeRecord = (m) => m && {
  subject: m.s.id, relation: m.first.relation, relations: m.relations.map((r) => r.relation),
};

// ---------------------------------------------------------------------------------------------
// §3: the split

/** The segments to split a reading along: a word's alignment, or a kanji as one segment. */
function readingsToSplit(t, a) {
  if (a.type === 'kanji') {
    return t.readings(a.id).filter((r) => r.accepted).map((r) => ({
      reading: r.hiragana,
      segments: [{ position: 0, characters: a.characters, kana: r.hiragana, kind: 'kanji', kanji: a.id,
        base_reading: r.hiragana, reading_type: r.reading_type, changes: '[]' }],
    }));
  }
  return t.wordReadings(a.id).filter((r) => r.segments);
}

/** Every cut of the typed morae over `segments` (§3.1), leftmost boundaries first. */
function* cuts(morae, segments, anchorOk) {
  const ends = [];
  function* walk(pos, i) {
    if (i === segments.length) {
      if (pos === morae.length) yield [...ends];
      return;
    }
    const last = i === segments.length - 1;
    for (let end = pos; end <= morae.length; end++) {
      if (last && end !== morae.length) continue;
      if (!anchorOk(segments[i], pos, end)) continue;
      ends.push(end);
      yield* walk(end, i + 1);
      ends.pop();
    }
  }
  yield* walk(0, 0);
}

/**
 * §3.4: what a sound change or slip of the segment's own reading would make of `p`, or null: a
 * `shape` when the kana diff is near (with the keyboard slip it is, where it is one), else a `slip`
 * when `p` holds a kana Japanese does not write and one movement on the keyboard explains it.
 */
function transformation(seg, p) {
  const K = seg.characters;
  const d = diff(seg.kana, p);
  const kb = keyboardSlip(seg.kana, p);
  if (d.near) {
    const words = [...new Set(d.edits.map(shortName))];
    const piece = { source: 'shape', class: shapeClass(d.edits), labels: d.edits.flatMap((e) => e.labels),
      words: words.join(', ') + (kb && kb.kind === 'next_key' ? ` (${SLIP_WORDS.next_key})` : '') };
    if (kb) piece.keyboard = kb.kind;
    return { ...piece, text: `${K}: ${piece.words}` };
  }
  if (kb && impossibleKana(p) && !impossibleKana(seg.kana)) {
    const words = `typo (${SLIP_WORDS[kb.kind]})`;
    return { source: 'slip', class: 'B3', keyboard: kb.kind, words, text: `${K}: ${words}` };
  }
  return null;
}

/** Another reading of kanji `k` and the learnt word (not `asked`) that names it, lowest level first. */
function otherReadings(t, k, own, ctx) {
  const found = new Map();
  const words = t.segmentsOf(k)
    .filter((row) => row.subject !== ctx.asked && ctx.learnt(row.subject))
    .sort((x, y) => byLevelThenId(t)(x.subject, y.subject));
  // A word that says the reading is named before one that only has it as a base (面倒 reads 倒 どう,
  // from とう; 倒産 says とう).
  for (const key of ['kana', 'base_reading']) {
    for (const row of words) {
      const r = row[key];
      if (r && !own.includes(r) && !found.has(r)) found.set(r, row.subject);
    }
  }
  for (const r of t.readings(k)) if (!own.includes(r.hiragana) && !found.has(r.hiragana)) found.set(r.hiragana, null);
  return found;
}

/**
 * §3.2 blend (R17): `p` is the start of one of the kanji's readings joined to the end of another,
 * one of them the reading this word has, each part at least one mora. 倒産 とおさん: と of とう,
 * お of たお (倒す).
 */
function blendOf(t, seg, p, ctx) {
  const own = [seg.kana, seg.base_reading].filter(Boolean);
  const morae = parse(p).map((m) => m.text);
  if (morae.length < 2) return null;
  const others = otherReadings(t, seg.kanji, own, ctx);
  if (others.has(p)) return null;
  const mine = seg.kana;
  let best = null;
  for (const [other, word] of others) {
    for (let i = 1; i < morae.length; i++) {
      const x = morae.slice(0, i).join('');
      const y = morae.slice(i).join('');
      let first = null;
      if (mine.startsWith(x) && other.endsWith(y) && x !== mine && y !== other) first = [mine, other];
      else if (other.startsWith(x) && mine.endsWith(y) && x !== other && y !== mine) first = [other, mine];
      if (first) {
        const candidate = { readings: first, word };
        // A reading a learnt word names beats one only the kanji's list has.
        if (!best || (best.word === null && word !== null)) best = candidate;
        break;
      }
    }
  }
  if (!best) return null;
  const K = seg.characters;
  return {
    source: 'blend', class: 'R17', readings: best.readings, ...(best.word !== null ? { word: best.word } : {}),
    text: `${K}: ${best.readings[0]} and ${best.readings[1]} mixed` + (best.word !== null ? ` (${chars(t, best.word)})` : ''),
  };
}

/**
 * Whether `p` is one substitution of one feature from reading `r`, both long enough (§3.2 near):
 * たび/たば (a vowel), ざい/さい (voicing), そう/そん (ん). じん/そん, consonant and vowel at once, is not.
 */
function nearOne(r, p) {
  if (!r || parse(r).length < NEAR_MIN_MORAE || parse(p).length < NEAR_MIN_MORAE) return false;
  const d = diff(r, p);
  return d.edits.length === 1 && d.edits[0].op === 'sub' && d.edits[0].labels.length === 1
    && d.edits[0].labels[0] !== 'different';
}

/** §3.2 near (R16): one substitution from a partner's reading, or from a look-alike's. */
function nearOf(t, seg, p, ctx) {
  const k = seg.kanji;
  const K = seg.characters;
  const partners = [];
  for (const row of t.segmentsOf(k)) {
    if (row.subject === ctx.asked || !ctx.learnt(row.subject)) continue;
    const i = row.all.findIndex((s) => s.position === row.position);
    kanjiNeighbours(row.all, i).forEach((j, side) => {
      if (j.kanji !== null && j.kanji !== k && (nearOne(j.kana, p) || nearOne(j.base_reading, p))) {
        partners.push({ word: row.subject, via: j.kanji, side: j.position < row.position ? 0 : 1 });
      }
    });
  }
  if (partners.length) {
    partners.sort((x, y) => byLevelThenId(t)(x.word, y.word) || x.side - y.side);
    const { word, via } = partners[0];
    return { source: 'near', class: 'R16', relation: 'partner', via, word, text: `${K} ≈ ${chars(t, via)} (${chars(t, word)})` };
  }
  const look = t.lookAlikes(k).find((j) => ctx.learnt(j) && t.subject(j)?.type === 'kanji'
    && t.readings(j).some((r) => nearOne(r.hiragana, p)));
  if (look !== undefined) {
    return { source: 'near', class: 'R16', relation: 'looks_alike', via: look, text: `${K} ≈ ${chars(t, look)} (looks alike)` };
  }
  return null;
}

/** A retrieval piece, or a voicing sound change (v3), with the transformation that would also explain it (§3.4). */
function withAlternative(piece, seg, p) {
  if (!keepsAlternative(piece)) return piece;
  const alt = transformation(seg, p);
  if (!alt) return piece;
  // A one-mora reading is near almost anything (§3.2's ranking note): no alternative there unless
  // the keyboard explains it.
  if (parse(seg.kana).length < 2 && !alt.keyboard) return piece;
  const { text, ...alternative } = alt;
  return { ...piece, alternative, text: `${piece.text}, or ${alt.words}` };
}

function pieceOf(t, seg, p, ctx) {
  const found = findPiece(t, seg, p, ctx);
  return found.source === 'none' || found.source === 'right' ? found : withAlternative(found, seg, p);
}

function findPiece(t, seg, p, ctx) {
  const K = seg.characters;
  if (p === seg.kana) return { source: 'right' };
  if (p === '') return { source: 'missing', class: 'R8', text: `${K}: missing` };

  // Sound change: missed where the terrain says one belongs, or added where none does.
  if (seg.changes !== null && seg.base_reading !== null) {
    const changes = JSON.parse(seg.changes);
    let found = null;
    if (changes.length > 0 && p === seg.base_reading) found = { changes, how: 'missed' };
    else if (changes.length === 0) {
      if (ctx.before && rendaku(seg.kana).includes(p)) found = { changes: ['rendaku'], how: 'added' };
      else if (ctx.before && handakuten(seg.kana).includes(p)) found = { changes: ['handakuten'], how: 'added' };
      else if (ctx.after && sokuon(seg.kana).includes(p)) found = { changes: ['sokuon'], how: 'added' };
    }
    if (found) {
      return {
        source: 'sound_change', class: found.changes.includes('rendaku') ? 'R4' : 'R5', changes: found.changes,
        text: `${K}: ${found.changes.map((c) => CHANGE_NAME[c]).join(', ')} ${found.how}`,
      };
    }
  }

  const k = seg.kanji;
  if (k !== null) {
    // Another reading of the same kanji, named by a learnt word that reads it so.
    // v2: a word that says the reading before one that only has it as a base (§3.2).
    const words = t.segmentsOf(k)
      .filter((row) => row.subject !== ctx.asked && ctx.learnt(row.subject) && (row.kana === p || row.base_reading === p))
      .sort((x, y) => (x.kana === p ? 0 : 1) - (y.kana === p ? 0 : 1) || byLevelThenId(t)(x.subject, y.subject));
    const listed = t.readings(k).find((r) => r.hiragana === p);
    if (words.length || listed) {
      const type = words.length ? words[0].reading_type : listed.reading_type;
      const cls = seg.reading_type && type && seg.reading_type !== type ? 'R9' : 'R10';
      return words.length
        ? { source: 'other_reading', class: cls, word: words[0].subject, text: `${K}'s other reading, as in ${chars(t, words[0].subject)}` }
        : { source: 'other_reading', class: cls, text: `${K}'s other reading` };
    }

    // The reading of the kanji beside it in a learnt word.
    const partners = [];
    for (const row of t.segmentsOf(k)) {
      if (row.subject === ctx.asked || !ctx.learnt(row.subject)) continue;
      const i = row.all.findIndex((s) => s.position === row.position);
      kanjiNeighbours(row.all, i).forEach((j, side) => {
        if (j.kanji !== null && j.kanji !== k && (j.kana === p || j.base_reading === p)) {
          partners.push({ word: row.subject, via: j.kanji, side: j.position < row.position ? 0 : 1 });
        }
      });
    }
    // v2: failing that, another of the partner's own readings, one it does not have in that word
    // (生じる そんじる: 存 reads ぞん in 生存, and そん elsewhere).
    if (!partners.length) {
      for (const row of t.segmentsOf(k)) {
        if (row.subject === ctx.asked || !ctx.learnt(row.subject)) continue;
        const i = row.all.findIndex((s) => s.position === row.position);
        kanjiNeighbours(row.all, i).forEach((j, side) => {
          if (j.kanji !== null && j.kanji !== k && t.readings(j.kanji).some((r) => r.hiragana === p)) {
            partners.push({ word: row.subject, via: j.kanji, side: j.position < row.position ? 0 : 1, elsewhere: true });
          }
        });
      }
    }
    if (partners.length) {
      partners.sort((x, y) => byLevelThenId(t)(x.word, y.word) || x.side - y.side);
      const { word, via, elsewhere } = partners[0];
      return { source: 'partner', class: PARTNER_CLASS, via, word, ...(elsewhere ? { elsewhere: true } : {}),
        text: `${K} → ${chars(t, via)} (${chars(t, word)})` };
    }

    // Two of its own readings, mixed.
    const blend = blendOf(t, seg, p, ctx);
    if (blend) return blend;

    // The reading of a learnt kanji that looks like it, means the same, or means something close.
    const reads = (j) => ctx.learnt(j) && t.subject(j)?.type === 'kanji' && t.readings(j).some((r) => r.hiragana === p);
    const look = t.lookAlikes(k).find(reads);
    if (look !== undefined) {
      return { source: 'looks_alike', class: 'R15', via: look, text: `${K} → ${chars(t, look)} (looks alike)` };
    }
    const same = t.sameMeaning(k).find(reads);
    if (same !== undefined) {
      return { source: 'same_meaning', class: 'R15', via: same, text: `${K} → ${chars(t, same)} (same meaning)` };
    }
    const close = t.closeTo(k).find(reads);
    if (close !== undefined) {
      return { source: 'close_meaning', class: 'R15', via: close, text: `${K} → ${chars(t, close)} (close meaning)` };
    }
  }

  // A shape of its own reading, or a slip only the keyboard explains.
  const own = transformation(seg, p);
  if (own) {
    const { words, ...piece } = own;
    return piece;
  }
  // One sound from a partner's or a look-alike's reading.
  if (k !== null) {
    const near = nearOf(t, seg, p, ctx);
    if (near) return near;
  }
  return { source: 'none', text: `${K}: not known` };
}

/** The best cut of one reading's segments (§3.1, §3.2), scored by §4, or null. */
function splitReading(t, entry, morae, ctx) {
  const { segments } = entry;
  const offsets = [0];
  for (const m of morae) offsets.push(offsets[offsets.length - 1] + m.length);
  const text = morae.join('');
  const slice = (from, to) => text.slice(offsets[from], offsets[to]);
  const anchorOk = (seg, from, to) => (seg.kind === 'kana' ? slice(from, to) === seg.kana : true);
  const memo = new Map();
  let best = null;
  for (const ends of cuts(morae, segments, anchorOk)) {
    const pieces = segments.map((seg, i) => {
      const from = i === 0 ? 0 : ends[i - 1];
      const p = slice(from, ends[i]);
      if (seg.kind === 'kana') return { seg, typed: p, source: 'right' };
      const key = `${i}|${p}`;
      if (!memo.has(key)) {
        memo.set(key, pieceOf(t, seg, p, { ...ctx, before: i > 0, after: i < segments.length - 1 }));
      }
      return { seg, typed: p, ...memo.get(key) };
    });
    const score = [
      -pieces.filter((x) => KNOWN.has(x.source)).length,
      pieces.filter((x) => x.source === 'none').length,
      -pieces.filter((x) => x.source === 'right').length,
      pieces.filter((x) => x.source === 'missing').length,
      pieces.reduce((sum, x) => sum + RANK[x.source], 0),
    ];
    if (!best || compare(score, best.score) < 0) best = { score, ends, pieces, reading: entry.reading };
  }
  return best;
}

function compare(x, y) {
  for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i] - y[i];
  return 0;
}

/** §3.3: an irregular reading read kanji by kanji, or null. */
function kanjiByKanji(t, entry, morae) {
  const segments = [];
  for (const seg of entry.segments) {
    if (seg.kind === 'kanji_group') {
      for (const ch of seg.characters) {
        const k = t.kanjiByCharacters(ch);
        if (k === null) return null;
        segments.push({ kind: 'kanji', characters: ch, kanji: k });
      }
    } else if (seg.kind === 'kanji') {
      if (seg.kanji === null) return null;
      segments.push({ kind: 'kanji', characters: seg.characters, kanji: seg.kanji });
    } else {
      segments.push(seg);
    }
  }
  const offsets = [0];
  for (const m of morae) offsets.push(offsets[offsets.length - 1] + m.length);
  const text = morae.join('');
  const slice = (from, to) => text.slice(offsets[from], offsets[to]);
  const anchorOk = (seg, from, to) => (seg.kind === 'kana'
    ? slice(from, to) === seg.kana
    : to > from && t.readings(seg.kanji).some((r) => r.hiragana === slice(from, to)));
  for (const ends of cuts(morae, segments, anchorOk)) {
    return segments.map((seg, i) => {
      const typed = slice(i === 0 ? 0 : ends[i - 1], ends[i]);
      return seg.kind === 'kana'
        ? { characters: seg.characters, kanji: null, kana: seg.kana, typed, source: 'right' }
        : { characters: seg.characters, kanji: seg.kanji, kana: null, typed, source: 'kanji_reading' };
    });
  }
  return null;
}

function formatPiece(x) {
  const out = { characters: x.seg.characters, kanji: x.seg.kind === 'kanji' ? x.seg.kanji : null, kana: x.seg.kana,
    typed: x.typed, source: x.source };
  for (const key of ['class', 'relation', 'readings', 'word', 'via', 'elsewhere', 'changes', 'labels', 'keyboard', 'alternative']) {
    if (x[key] !== undefined) out[key] = x[key];
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// History's "Mistakes by type" (itemmistakes.js)

const LINK_NAMES = { looks_alike: 'Looks alike', twin: 'Its own kanji', transitivity_pair: 'Transitivity pair',
  shares_kanji: 'Shares a kanji', same_meaning: 'Same meaning', close_meaning: 'Close in meaning',
  partner: 'Paired kanji', shares_component: 'Shares a part' };

/**
 * A sourced label's type in a few words, or null for a label that names no source: the whole
 * answer's first relation, else the first piece that names one.
 */
export function splitName(label) {
  if (!label?.sourced) return null;
  if (label.class === 'R12') return 'Kanji by kanji';
  if (!label.pieces) return LINK_NAMES[label.whole.relation] ?? null;
  const p = label.pieces.find((x) => SOURCED.has(x.source));
  if (!p) return null;
  if (p.source === 'sound_change') return p.changes.includes('sokuon') ? 'Small っ' : 'Voicing';
  if (p.source === 'other_reading') return 'Other reading';
  if (p.source === 'blend') return 'Mixed readings';
  return LINK_NAMES[p.source === 'near' ? p.relation : p.source] ?? null;
}

// ---------------------------------------------------------------------------------------------
// §4: the label

/**
 * What the receiver answers for the phone's reading items (serve.js): each item's label when it
 * has text, else null, keyed by the item's id.
 */
export function readingLabeller(t, log = () => {}) {
  return (items, learnt) => {
    const out = {};
    for (const item of items) {
      let label = null;
      try {
        label = splitLabel(t, { asked: Number(item.subject_id), typed: String(item.typed ?? ''), learnt });
      } catch (err) {
        log(`reading split failed: ${err.message}`);
      }
      out[String(item.id)] = label && label.text ? { ...label, part: blamedPart(label) } : null;
    }
    return out;
  };
}

/**
 * The one kanji a word's reading went wrong on, for the phone's pair screen to fill in "which part
 * went wrong" (PAIR-SCREEN-SPEC.md §2, step 2): the characters of the only piece that is not
 * `right`, when that piece is a single kanji and the word has at least two. Null otherwise: a
 * whole-reading match, more than one piece wrong, a kana piece wrong, or a one-kanji item.
 */
export function blamedPart(label) {
  if (!label || !Array.isArray(label.pieces)) return null;
  const kanji = label.pieces.filter((p) => p.kanji !== null && p.kanji !== undefined);
  if (kanji.length < 2) return null;
  const wrong = label.pieces.filter((p) => p.source !== 'right');
  if (wrong.length !== 1) return null;
  const [p] = wrong;
  return p.kanji !== null && p.kanji !== undefined && [...p.characters].length === 1 ? p.characters : null;
}

/**
 * The reading split's label for one wrong reading answer: `asked` (a subject id), `typed` (the
 * submitted kana) and `learnt` (subject ids the learner has started, or null for all). Null when
 * there is nothing to say (READING-SPLIT.md §1); otherwise the object of §5, whose `text` is null
 * when nothing is known.
 */
export function splitLabel(t, { asked, typed, learnt = null }) {
  // One character is usually a give-up (TAXONOMY.md §5), and the device never asks about one; but a
  // single kana can be a real answer (ぎ for 識), so it is labelled like any other.
  const text = normalise(typed ?? '');
  if (text === '') return null;
  const a = t.subject(asked);
  if (!a || (a.type !== 'kanji' && a.type !== 'vocabulary')) return null;
  const own = t.readings(asked);
  if (own.length === 0 || own.some((r) => r.accepted && r.hiragana === text)) return null;
  const learntSet = learnt === null || learnt === undefined ? null : new Set(learnt);
  const isLearnt = (id) => learntSet === null || learntSet.has(id);
  const base = { version: SPLIT_VERSION, terrain: t.version };

  const match = wholeMatch(t, a, text, asked, isLearnt);
  if (match && match.first.relation !== 'none') {
    return { ...base, ...wholeLabel(t, a, match), sourced: true, whole: wholeRecord(match), reading: null, pieces: null };
  }

  const morae = parse(text).map((m) => m.text);
  const entries = readingsToSplit(t, a);
  for (const entry of entries) {
    if (!entry.segments.some((s) => s.kind === 'kanji_group')) continue;
    const pieces = kanjiByKanji(t, entry, morae);
    if (pieces) {
      return { ...base, text: 'Read kanji by kanji', class: 'R12', sourced: true, subjects: [],
        whole: wholeRecord(match), reading: entry.reading, pieces };
    }
  }

  let best = null;
  entries.forEach((entry, index) => {
    if (entry.segments.some((s) => s.kind === 'kanji_group')) return;
    const b = splitReading(t, entry, morae, { asked, learnt: isLearnt });
    if (!b) return;
    const score = [...b.score, index, ...b.ends];
    if (!best || compare(score, best.full) < 0) best = { ...b, full: score };
  });

  const sources = best ? best.pieces.map((x) => x.source) : [];
  const sourced = sources.some((s) => SOURCED.has(s));
  const shaped = sources.includes('shape') || sources.includes('slip')
    || (sources.includes('missing') && sources.every((s) => s === 'missing' || s === 'right'));
  const cut = best
    ? { reading: best.reading, pieces: best.pieces.map(formatPiece) }
    : { reading: null, pieces: null };
  const splitText = () => best.pieces.filter((x) => x.source !== 'right').map((x) => x.text).join(' · ');
  // A piece names its other kanji before the word it is from: 感 → 想 (感想).
  const splitSubjects = () => best.pieces.flatMap((x) => [x.via, x.word].filter((v) => v !== undefined));

  if (sourced) {
    return { ...base, text: splitText(), class: 'split', sourced: true, subjects: splitSubjects(),
      whole: wholeRecord(match), ...cut };
  }
  if (match) {
    return { ...base, ...wholeLabel(t, a, match), sourced: false, whole: wholeRecord(match), ...cut };
  }
  if (shaped) {
    return { ...base, text: splitText(), class: 'split', sourced: false, subjects: splitSubjects(), whole: null, ...cut };
  }
  return { ...base, text: null, class: 'none', sourced: false, subjects: [], whole: null, ...cut };
}
