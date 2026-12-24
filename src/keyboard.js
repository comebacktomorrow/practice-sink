// The keyboard a reading was typed on (READING-SPLIT.md §3.4, reading_split_v2): which kana
// differences are one physical slip on it. It is David's keyboard, the iPhone's 12-key kana
// ("flick") keyboard (KANA-DIFF.md, "Not about how it was typed"); another keyboard has other
// neighbours, so the layout is data, versioned with the split (KEYBOARD_VERSION).
//
// Each key is one consonant row. A tap gives its あ-段 kana; flicking left, up, right and down give
// the い, う, え and お段. ゛, ゜ and small kana come from one modifier key pressed after the kana.
//
//     あ  か  さ
//     た  な  は
//     ま  や  ら
//     ゛゜小  わ  、。
//
// So, between the kana the reading has and the kana typed, one of:
// - `flick`: the same key and modifier, another direction (り and ら);
// - `modifier`: the same key and direction, another modifier (か and が, よ and ょ, は and ぱ);
// - `next_key`: the same direction on a key beside it, up, down, left or right (や and わ).
// A difference of this kind is a slip that *can* happen with one wrong movement, not one that did
// (KANA-DIFF.md: the same edit can be a slip or a memory). A kana Japanese does not have is
// different: small ゃ, ゅ or ょ after a kana that is not in the い段 cannot be meant (`impossible`).

export const KEYBOARD_VERSION = 'kana_12key_v1';

// Rows of the grid, each key's kana in direction order: tap, left, up, right, down.
const GRID = [
  ['あいうえお', 'かきくけこ', 'さしすせそ'],
  ['たちつてと', 'なにぬねの', 'はひふへほ'],
  ['まみむめも', 'や ゆ よ', 'らりるれろ'],
  [null, 'わをんー', null],
];

const VOICED = { が: 'か', ぎ: 'き', ぐ: 'く', げ: 'け', ご: 'こ', ざ: 'さ', じ: 'し', ず: 'す', ぜ: 'せ', ぞ: 'そ',
  だ: 'た', ぢ: 'ち', づ: 'つ', で: 'て', ど: 'と', ば: 'は', び: 'ひ', ぶ: 'ふ', べ: 'へ', ぼ: 'ほ' };
const SEMI = { ぱ: 'は', ぴ: 'ひ', ぷ: 'ふ', ぺ: 'へ', ぽ: 'ほ' };
const SMALL = { ぁ: 'あ', ぃ: 'い', ぅ: 'う', ぇ: 'え', ぉ: 'お', っ: 'つ', ゃ: 'や', ゅ: 'ゆ', ょ: 'よ', ゎ: 'わ' };

const PLACE = new Map();
GRID.forEach((row, r) => row.forEach((key, c) => {
  if (!key) return;
  [...key].forEach((kana, dir) => { if (kana !== ' ') PLACE.set(kana, { r, c, dir }); });
}));

/** Where a kana is typed: its key, its direction, and the modifier after it. Null if not a kana here. */
export function place(kana) {
  let base = kana;
  let modifier = 'none';
  if (VOICED[kana]) { base = VOICED[kana]; modifier = 'voiced'; }
  else if (SEMI[kana]) { base = SEMI[kana]; modifier = 'semi'; }
  else if (SMALL[kana]) { base = SMALL[kana]; modifier = 'small'; }
  const p = PLACE.get(base);
  return p ? { ...p, modifier } : null;
}

/** The kind of one-movement slip between two kana, or null. */
export function slipBetween(meant, typed) {
  const a = place(meant);
  const b = place(typed);
  if (!a || !b || meant === typed) return null;
  const sameKey = a.r === b.r && a.c === b.c;
  if (sameKey && a.dir === b.dir && a.modifier !== b.modifier) return 'modifier';
  if (sameKey && a.dir !== b.dir && a.modifier === b.modifier) return 'flick';
  if (!sameKey && a.dir === b.dir && a.modifier === b.modifier && Math.abs(a.r - b.r) + Math.abs(a.c - b.c) === 1) {
    return 'next_key';
  }
  return null;
}

const I_DAN = new Set([...'きぎしじちぢにひびぴみり']);

/** Whether the kana hold a combination Japanese does not write: small ゃゅょ after a non-い段 kana. */
export function impossibleKana(text) {
  const chars = [...text];
  return chars.some((ch, i) => 'ゃゅょ'.includes(ch) && !(i > 0 && I_DAN.has(chars[i - 1])));
}

/**
 * The slip between what a reading has there and what was typed, when they differ in exactly one
 * kana and that kana is one movement away: `{ kind, meant, typed }`, else null.
 */
export function keyboardSlip(meant, typed) {
  const a = [...meant];
  const b = [...typed];
  if (a.length !== b.length) return null;
  const differing = a.map((ch, i) => i).filter((i) => a[i] !== b[i]);
  if (differing.length !== 1) return null;
  const i = differing[0];
  const kind = slipBetween(a[i], b[i]);
  return kind ? { kind, meant: a[i], typed: b[i] } : null;
}
