// The feature-labelled kana diff (TAXONOMY.md §8.2; the rules are in KANA-DIFF.md).
//
// Two copies exist: this one, and the fork's ios/Capture/KanaDiff.swift, whose labels the device
// records beside `label_version`. They must agree exactly, on every input, including ties.
// test/fixtures/kana-diff-golden.json is the check both sides run. Change a rule, a cost or the
// tie-break order here and it is a new LABEL_VERSION, changed on both sides at once.
//
// Pure: no I/O, no dependencies. Readings only; the meaning axis has its own tools.

export const LABEL_VERSION = 'kana_diff_v1';

// ---------------------------------------------------------------------------------------------
// The kana table. Rows by consonant, columns a i u e o; '.' marks a gap.

const VOWELS = 'aiueo';
const PLAIN = {
  '': 'あいうえお', k: 'かきくけこ', s: 'さしすせそ', t: 'たちつてと', n: 'なにぬねの',
  h: 'はひふへほ', m: 'まみむめも', y: 'や.ゆ.よ', r: 'らりるれろ', w: 'わゐ.ゑを',
};
const DAKUTEN = { k: 'がぎぐげご', s: 'ざじずぜぞ', t: 'だぢづでど', h: 'ばびぶべぼ', '': '..ゔ..' };
const HANDAKUTEN = { h: 'ぱぴぷぺぽ' };
const SMALL = { '': 'ぁぃぅぇぉ', t: '..っ..', y: 'ゃ.ゅ.ょ', w: 'ゎ....', k: 'ゕ...ゖ' };

// char -> { row, vowel, dia ('' | 'd' | 'h'), small, base (the full-size plain kana) }
const KANA = new Map();
function addRows(table, dia, small) {
  for (const [row, chars] of Object.entries(table)) {
    [...chars].forEach((ch, i) => {
      if (ch === '.') return;
      KANA.set(ch, { row, vowel: VOWELS[i], dia, small, base: [...PLAIN[row]][i] });
    });
  }
}
addRows(PLAIN, '', false);
addRows(DAKUTEN, 'd', false);
addRows(HANDAKUTEN, 'h', false);
addRows(SMALL, '', true);

const YOON_ROWS = new Set(['k', 's', 't', 'n', 'h', 'm', 'r']);
const SMALL_Y = new Set(['ゃ', 'ゅ', 'ょ']);
// Same sound, different kana: the yotsugana. じ/ぢ and ず/づ are pronounced alike.
const SAME_SOUND = { 'じ': 'ぢ', 'ぢ': 'じ', 'ず': 'づ', 'づ': 'ず' };

// ---------------------------------------------------------------------------------------------
// Normalising and parsing

/** NFC, trimmed, katakana folded to hiragana (ァ..ヶ; ー is kept). */
export function normalise(text) {
  let out = '';
  for (const ch of text.normalize('NFC').trim()) {
    const c = ch.codePointAt(0);
    out += c >= 0x30a1 && c <= 0x30f6 ? String.fromCodePoint(c - 0x60) : ch;
  }
  return out;
}

/**
 * Morae, each with the features the labels read.
 * kind: 'syll' (a kana, or a kana plus small ゃゅょ), 'sokuon' (っ), 'nasal' (ん),
 * 'long' (ー), 'other' (anything else: latin, kanji, punctuation).
 */
export function parse(text) {
  const morae = [];
  for (const ch of normalise(text)) {
    const prev = morae[morae.length - 1];
    if (SMALL_Y.has(ch) && prev && prev.kind === 'syll' && prev.vowel === 'i' && !prev.small &&
        !prev.yoon && YOON_ROWS.has(prev.row)) {
      prev.text += ch;
      prev.vowel = KANA.get(ch).vowel;
      prev.yoon = true;
      continue;
    }
    if (ch === 'ん') {
      morae.push({ text: ch, kind: 'nasal', vowel: null });
    } else if (ch === 'ー') {
      morae.push({ text: ch, kind: 'long', vowel: prev ? prev.vowel : null });
    } else if (ch === 'っ') {
      morae.push({ text: ch, kind: 'sokuon', ...KANA.get(ch), vowel: null, yoon: false });
    } else if (KANA.has(ch)) {
      morae.push({ text: ch, kind: 'syll', ...KANA.get(ch), yoon: false });
    } else {
      morae.push({ text: ch, kind: 'other', vowel: null });
    }
  }
  return morae;
}

// ---------------------------------------------------------------------------------------------
// Labels and costs. Costs are whole numbers so both languages add them identically. They only
// choose between alignments; they are not a measure of anything and are never recorded.

const COST = {
  same_sound: 2, small_kana: 3, voicing: 4, yoon: 4, vowel_quality: 5, gemination: 5,
  consonant: 7, nasal: 7, different: 10,
};
const INDEL = { vowel_length: 5, gemination: 5, nasal: 6, plain: 10 };
const SWAP = 8;
const SPLIT = 3; // きゃ written きや, or じゆ written じゅ
const MAX = 10;

/** Whether mora `m` lengthens the vowel of the mora before it: ああ, いい, うう, えい/ええ, おう/おお, ー. */
function lengthens(prev, m) {
  if (!prev || prev.vowel == null) return false;
  if (m.kind === 'long') return true;
  if (m.kind !== 'syll' || m.row !== '' || m.dia !== '' || m.small || m.yoon) return false;
  const v = prev.vowel;
  return m.vowel === v || (v === 'e' && m.vowel === 'i') || (v === 'o' && m.vowel === 'u');
}

function costOf(labels) {
  return Math.min(MAX, labels.reduce((sum, l) => sum + COST[l], 0));
}

/** The same mora spelled with the other yotsugana (じ↔ぢ, ず↔づ), or null. */
function respelled(m) {
  const other = SAME_SOUND[m.text[0]];
  if (m.kind !== 'syll' || !other) return null;
  return { ...m, text: other + m.text.slice(1), ...KANA.get(other), vowel: m.vowel };
}

/** Labels for two syllabic morae, from the features that differ. */
function featureLabels(a, b) {
  if (a.row !== b.row && a.vowel !== b.vowel) return ['different'];
  const labels = [];
  if (a.row !== b.row) labels.push('consonant');
  else if (a.dia !== b.dia) labels.push('voicing');
  if (a.yoon !== b.yoon) {
    labels.push('yoon');
    // き against きゃ: the vowel change is part of the contraction, not a separate one.
    const plain = a.yoon ? b : a;
    const contracted = a.yoon ? a : b;
    if (a.vowel !== b.vowel && !(plain.vowel === 'i' && plain.row === contracted.row)) {
      labels.push('vowel_quality');
    }
  } else if (a.vowel !== b.vowel) {
    labels.push('vowel_quality');
  }
  if (a.small !== b.small) labels.push('small_kana');
  return labels.length ? labels : ['different'];
}

/** Labels for substituting typed mora `y` for target mora `t`, given the mora before each. */
function substitution(t, y, tPrev, yPrev) {
  if (lengthens(tPrev, t) && lengthens(yPrev, y) && tPrev.vowel === yPrev.vowel) {
    return ['same_sound']; // とう written とお, せい written せえ, こう written こー
  }
  if (t.kind === 'other' || y.kind === 'other' || t.kind === 'long' || y.kind === 'long') {
    return ['different'];
  }
  if (t.kind === 'nasal' || y.kind === 'nasal') return ['nasal'];
  if (t.kind === 'sokuon' || y.kind === 'sokuon') {
    const full = t.kind === 'sokuon' ? y : t;
    if (full.kind === 'syll' && full.base === 'つ') {
      return full.dia === '' ? ['small_kana'] : ['small_kana', 'voicing'];
    }
    return ['gemination'];
  }
  const rt = respelled(t);
  const ry = respelled(y);
  if (rt && rt.text === y.text) return ['same_sound']; // じ written ぢ, づ written ず
  // Otherwise a respelling can still make the rest of the change smaller: つ written ず is
  // voicing (to づ) plus the spelling, where read literally it would be a different consonant.
  let best = featureLabels(t, y);
  for (const [a, b] of [[rt, y], [t, ry]]) {
    if (!a || !b) continue;
    const features = featureLabels(a, b);
    if (features.includes('different')) continue;
    const labels = [...features, 'same_sound'];
    if (costOf(labels) < costOf(best)) best = labels;
  }
  return best;
}

function indel(m, prev, structural) {
  if (lengthens(prev, m)) return { labels: [structural, 'vowel_length'], cost: INDEL.vowel_length };
  if (m.kind === 'sokuon') return { labels: [structural, 'gemination'], cost: INDEL.gemination };
  if (m.kind === 'nasal') return { labels: [structural, 'nasal'], cost: INDEL.nasal };
  return { labels: [structural], cost: INDEL.plain };
}

/** Full-size や/ゆ/よ with the given vowel. */
function isFullY(m, vowel) {
  return m.kind === 'syll' && m.row === 'y' && !m.small && m.vowel === vowel;
}

// ---------------------------------------------------------------------------------------------
// Alignment

/**
 * The edit script from `target` (an accepted reading) to `typed`.
 * Edits: { op: 'sub' | 'del' | 'ins' | 'swap', t, y, target, typed, labels }, where t and y are
 * mora indices into each side and labels are sorted.
 */
export function diff(target, typed) {
  const T = parse(target);
  const Y = parse(typed);
  const n = T.length;
  const m = Y.length;
  const sub = (i, j) => {
    if (T[i].text === Y[j].text) return { labels: [], cost: 0 };
    const labels = substitution(T[i], Y[j], T[i - 1], Y[j - 1]);
    return { labels, cost: costOf(labels) };
  };
  const del = (i) => indel(T[i], T[i - 1], 'dropped_mora');
  const ins = (j) => indel(Y[j], Y[j - 1], 'added_mora');
  // きゃ (one mora) written き + や (two), and the reverse.
  const expands = (i, j) =>
    T[i].yoon && Y[j].text === T[i].text[0] && isFullY(Y[j + 1], T[i].vowel);
  const contracts = (i, j) =>
    Y[j].yoon && T[i].text === Y[j].text[0] && isFullY(T[i + 1], Y[j].vowel);
  const swaps = (i, j) =>
    T[i].text !== T[i + 1].text && T[i].text === Y[j + 1].text && T[i + 1].text === Y[j].text;

  // The moves into cell (i, j), in tie-break order. Tracing back from the end, the first move
  // that accounts for the cell's cost is taken. The order is part of the specification.
  const moves = (i, j) => {
    const out = [];
    if (i > 0 && j > 0) {
      const s = sub(i - 1, j - 1);
      out.push({ di: 1, dj: 1, cost: s.cost, edit: s.cost === 0 ? null : { op: 'sub', labels: s.labels } });
    }
    if (i > 0 && j > 1 && expands(i - 1, j - 2)) {
      out.push({ di: 1, dj: 2, cost: SPLIT, edit: { op: 'sub', labels: ['small_kana'] } });
    }
    if (i > 1 && j > 0 && contracts(i - 2, j - 1)) {
      out.push({ di: 2, dj: 1, cost: SPLIT, edit: { op: 'sub', labels: ['small_kana'] } });
    }
    if (i > 1 && j > 1 && swaps(i - 2, j - 2)) {
      out.push({ di: 2, dj: 2, cost: SWAP, edit: { op: 'swap', labels: ['transposed'] } });
    }
    if (i > 0) {
      const d = del(i - 1);
      out.push({ di: 1, dj: 0, cost: d.cost, edit: { op: 'del', labels: d.labels } });
    }
    if (j > 0) {
      const a = ins(j - 1);
      out.push({ di: 0, dj: 1, cost: a.cost, edit: { op: 'ins', labels: a.labels } });
    }
    return out;
  };

  const D = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(Infinity));
  D[0][0] = 0;
  for (let i = 0; i <= n; i++) {
    for (let j = 0; j <= m; j++) {
      for (const mv of moves(i, j)) {
        D[i][j] = Math.min(D[i][j], D[i - mv.di][j - mv.dj] + mv.cost);
      }
    }
  }

  const edits = [];
  let i = n;
  let j = m;
  while (i > 0 || j > 0) {
    const mv = moves(i, j).find((x) => D[i - x.di][j - x.dj] + x.cost === D[i][j]);
    i -= mv.di;
    j -= mv.dj;
    if (mv.edit) {
      edits.push({
        op: mv.edit.op,
        t: i,
        y: j,
        target: T.slice(i, i + mv.di).map((x) => x.text).join(''),
        typed: Y.slice(j, j + mv.dj).map((x) => x.text).join(''),
        labels: [...mv.edit.labels].sort(),
      });
    }
  }
  edits.reverse();

  return {
    version: LABEL_VERSION,
    target: normalise(target),
    typed: normalise(typed),
    targetMorae: T.map((x) => x.text),
    typedMorae: Y.map((x) => x.text),
    edits,
    cost: D[n][m],
    near: isNear(n, edits),
  };
}

const UNINFORMATIVE = new Set(['different', 'dropped_mora', 'added_mora']);

/**
 * Whether the edit script explains the answer at all. たば for は is "a mora added and voiced",
 * which is true and explains nothing. Up to one edit for one or two mora, two for three to five,
 * three for six or more; and at most one of them may say nothing more than "this mora differs"
 * (none, at one or two mora).
 */
function isNear(n, edits) {
  if (n === 0 || edits.length === 0) return false;
  const limit = n <= 2 ? 1 : n <= 5 ? 2 : 3;
  const uninformative = edits.filter((e) => e.labels.every((l) => UNINFORMATIVE.has(l))).length;
  return edits.length <= limit && uninformative <= (n <= 2 ? 0 : 1);
}

/**
 * The diff against whichever accepted reading it is cheapest from: the primary readings first,
 * then the alternates, the first on a tie. `against` names the one chosen.
 */
export function diffAgainst(accepted, typed) {
  let best = null;
  for (const reading of accepted) {
    const d = diff(reading, typed);
    if (!best || d.cost < best.cost) best = d;
  }
  return best && { against: best.target, ...best };
}

/**
 * The label the fork's post-review summary shows for a wrong reading (its
 * `ReviewedAttempt.systemLabel`), recomputed from the answer row alone: the diff of
 * `submitted_text` against the snapshot's primary readings, then its alternates. Null for the
 * meaning axis, which has no device label. A `reflection` row whose `system_label` differs from
 * this, at the same `label_version`, is a cross-language bug (TAXONOMY.md §10.1a).
 */
export function labelFor(answer) {
  if (answer.axis !== 'reading') return null;
  const snapshot = answer.accepted_answers_snapshot ?? {};
  const d = diffAgainst([...(snapshot.primary ?? []), ...(snapshot.alternate ?? [])], answer.submitted_text ?? '');
  return d && { against: d.against, near: d.near, edits: d.edits };
}
