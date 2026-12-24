// Kanji swaps (japanese-apps "Post-review card, batch 3", section C): a word's wrong reading turned
// into the kanji it went wrong on and the kanji given in its place. 脱衣 typed だつふく is 衣 read
// ふく, 服's reading by way of the word 衣服: the swap 衣 → 服.
//
// Two sources, one row per event:
// - `split`: the reading split (readingsplit.js, READING-SPLIT.md) over every wrong word reading.
//   A piece that names another kanji (`via`) is a swap to that kanji. A wrong piece that is exactly
//   one learnt kanji's reading is a swap to that kanji; any other wrong piece is kept with its kana
//   alone. A whole answer that is another learnt word whose kanji are the asked word's but one
//   (総合 typed とうごう: 統合; 固まる typed こまる: 困る) is a swap of that kanji (総 → 統). Pieces that are the same
//   kanji read another way (a sound change, another of its readings, a blend, a slip, the kana's
//   shape) are reading slips, not swaps.
// - `named`: the part the phone inferred from a pick (`chosen_part`, tsurukame-capture batch 3 B),
//   on the attempt's latest account that named something. Either axis.
// When the learner named something for an attempt, the pick wins: that attempt's split rows are
// kept, marked `overruled` where they disagree (for tuning the split), and readers skip them.
//
// Computed from the captured answers and the terrain on each call, nothing stored: the leech
// diagnosis (roadmap 4a.3) and the phone's tile source (GET /v1/kanji-swaps) read the same rows.
// Never fed to the leech score or custody (D24, D25, D35), terrain-fit's registered rounds or
// kanji-terrain: they record what happened to this learner, not how items relate.

import { createHash } from 'node:crypto';
import { splitLabel } from './readingsplit.js';

export const SWAPS_VERSION = 'kanji_swaps_v1';

// Pieces that are the same kanji read another way: a slip on that kanji, not another kanji.
const SAME_KANJI = new Set(['right', 'sound_change', 'other_reading', 'blend', 'shape', 'slip', 'missing']);

const isKanji = (ch) => /\p{Script=Han}/u.test(ch);

/** The learnt set as it stood on `day`, from `learnt_ref` (a function of the day, memoised). */
function learntOn(db) {
  const rows = db.prepare('SELECT subject_id, started_at FROM learnt_ref WHERE started_at IS NOT NULL')
    .all().map((r) => [r.subject_id, r.started_at.slice(0, 10)]);
  const memo = new Map();
  return (day) => {
    if (!memo.has(day)) memo.set(day, rows.filter(([, d]) => d <= day).map(([id]) => id));
    return memo.get(day);
  };
}

/**
 * Every swap, oldest first: { source, event, attempt, day, axis, word, position, meant, given,
 * kana, via, through, overruled }. `given` is null when only the kana is known; `through` the word
 * the swap came by (衣服), when the split names one.
 */
export function kanjiSwaps(db, terrain) {
  const out = [];
  const learnt = learntOn(db);
  const typeOf = new Map(db.prepare('SELECT id, type, characters FROM subject_ref').all()
    .map((r) => [r.id, r]));
  // The latest account per attempt that named something, and its inferred part, if any.
  const named = new Map();
  for (const r of db.prepare(`SELECT a.attempt_id, a.event_id, a.ts, a.day, a.chosen, json_extract(e.line, '$.chosen_part') AS part
                                FROM account a JOIN events e ON e.id = a.event_id
                               WHERE a.chosen != '[]' ORDER BY a.ts, a.event_id`).all()) {
    named.set(r.attempt_id, r);
  }
  const axisOf = new Map(db.prepare('SELECT attempt_id, axis, subject_id FROM wrong_answer').all()
    .map((r) => [r.attempt_id, r]));

  if (terrain) {
    const readers = new Map(); // kana -> learnt-or-not kanji ids reading it
    const kanjiReading = terrain.db.prepare(
      "SELECT r.hiragana, r.subject FROM subject_reading r JOIN subject s ON s.id = r.subject WHERE s.type = 'kanji'");
    for (const r of kanjiReading.all()) {
      if (!readers.has(r.hiragana)) readers.set(r.hiragana, new Set());
      readers.get(r.hiragana).add(r.subject);
    }
    const wrong = db.prepare(`SELECT attempt_id, day, subject_id, text FROM wrong_answer
                               WHERE axis = 'reading' ORDER BY day, attempt_id`).all();
    for (const w of wrong) {
      if (typeOf.get(w.subject_id)?.type !== 'vocabulary') continue;
      const known = learnt(w.day);
      let label = null;
      try {
        label = splitLabel(terrain, { asked: w.subject_id, typed: w.text, learnt: known });
      } catch {
        continue;
      }
      if (!label) continue;
      const pick = named.get(w.attempt_id);
      // The pick overrules a split row it disagrees with: a part that is another pair, or (before
      // parts were recorded, and for whole items) items none of which is, or is a word with, the
      // kanji the split says was given.
      const agrees = (r) => {
        if (!pick) return true;
        const part = pick.part ? JSON.parse(pick.part) : null;
        if (part) return part.meant === r.meant && part.given === r.given;
        const given = typeOf.get(r.given)?.characters;
        return JSON.parse(pick.chosen).some((id) => id === r.given || id === r.through
          || (given && (typeOf.get(id)?.characters ?? '').includes(given)));
      };
      const row = (r) => {
        const overruled = !agrees(r);
        out.push({ source: 'split', event: w.attempt_id, attempt: w.attempt_id, day: w.day, axis: 'reading',
          word: w.subject_id, ...r, overruled });
      };
      const knownSet = new Set(known);
      if (Array.isArray(label.pieces)) {
        let position = -1;
        for (const p of label.pieces) {
          if (p.kanji === null || p.kanji === undefined) continue;
          position += 1;
          if (SAME_KANJI.has(p.source)) continue;
          let given = p.via && p.via !== p.kanji ? p.via : null;
          if (given === null) {
            const by = [...(readers.get(p.typed) ?? [])].filter((id) => id !== p.kanji && knownSet.has(id));
            if (by.length === 1) [given] = by;
          }
          row({ position, meant: p.kanji, given, kana: p.typed, via: p.source, through: p.word ?? null });
        }
      } else if (label.whole && label.whole.relation !== 'none') {
        // Another learnt word, whose kanji are the asked word's but one (総合 / 統合, 固まる / 困る).
        const a = [...(typeOf.get(w.subject_id)?.characters ?? '')].filter(isKanji);
        const b = [...(typeOf.get(label.whole.subject)?.characters ?? '')].filter(isKanji);
        const differs = a.length === b.length ? a.map((ch, i) => i).filter((i) => a[i] !== b[i]) : [];
        if (differs.length === 1) {
          const [i] = differs;
          const meant = terrain.kanjiByCharacters(a[i]);
          const given = terrain.kanjiByCharacters(b[i]);
          if (meant && given) {
            row({ position: i, meant, given, kana: null, via: 'whole_word', through: label.whole.subject });
          }
        }
      }
    }
  }

  for (const [attempt, pick] of named) {
    if (!pick.part) continue;
    const part = JSON.parse(pick.part);
    const w = axisOf.get(attempt);
    out.push({ source: 'named', event: pick.event_id, attempt, day: pick.day, axis: w?.axis ?? null,
      word: w?.subject_id ?? null, position: part.position, meant: part.meant, given: part.given, kana: null,
      via: part.via, through: null, overruled: false });
  }
  return out.sort((x, y) => (x.day < y.day ? -1 : x.day > y.day ? 1 : 0));
}

/**
 * The phone's tile source (GET /v1/kanji-swaps): every swap to another kanji that stands, as
 * { meant, given, word, via, source, day }. Cached on what it is computed from, with an ETag.
 */
export function createKanjiSwapsFeed({ db, terrain }) {
  let cache = null;
  return () => {
    const one = (sql) => db.prepare(sql).pluck().get() ?? null;
    const key = [SWAPS_VERSION, terrain?.version ?? '', one('SELECT MAX(run_at) FROM imports'),
      one("SELECT value FROM meta WHERE key = 'rollups_schema'"), one('SELECT COUNT(*) FROM learnt_ref')].join('|');
    if (cache?.key !== key) {
      const swaps = kanjiSwaps(db, terrain)
        .filter((s) => !s.overruled && s.given !== null && s.given !== s.meant)
        .map(({ meant, given, word, via, source, day }) => ({ meant, given, word, via, source, day }));
      const text = JSON.stringify({ version: SWAPS_VERSION, terrain: terrain?.version ?? null, swaps });
      cache = { key, text, etag: `"${createHash('sha256').update(text).digest('hex').slice(0, 32)}"` };
    }
    return { etag: cache.etag, text: cache.text };
  };
}
