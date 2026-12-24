# The kana diff — specification (`kana_diff_v1`)

**What it is.** The tool TAXONOMY.md §8.2 asks for: the edit script from an accepted reading to
what was typed, one mora at a time, with each edit labelled by what changed. R1–R8 and R18 are
counts over its labels. Written 2026-09-23, after reviewing an outside proposal for a "mora-aware
edit analysis engine" (`Mora-Aware Edit Analysys Engine Propsal.md`, beside this file, written
without this project's context). Its shape is here: morae, spelling kept apart from sound, a
weighted alignment, a structural op plus labels. Its tool evaluation, confidence scores and LLM
fallback are not; the reasons are in the fork's PLAN.md, stage 6. Where the two disagree, this
file wins: the proposal files こう→こお under vowel length, which is R7 here.

**Two copies, one answer.** `src/kanadiff.js` here, and the fork's `ios/Capture/KanaDiff.swift`,
whose output the device shows (with `captureShowSystemLabels` on) and records with
`label_version`. They must agree on every input, ties included.
`test/fixtures/kana-diff-golden.json` is the check both run. **Any change to a rule, a cost or
the tie-break order below is a new version**, made on both sides together, with the vectors
edited by hand to match. Real rows are checked too: every label the phone shows and a reflection
records is recomputed at import, and a disagreement fails the import (README.md, "The label
check").

**What it is not.**
- **Not position-aware.** It cannot see where one word element ends and the next begins, so its
  labels are *shapes*. Voicing at a boundary is rendaku (R4); っ against く at a boundary is
  sound change (R5); the う of おもう is a verb ending, not a long vowel. The sink refines those
  once reading alignment exists (TAXONOMY.md §8.3). The device never will.
- **Not about how it was typed.** The same edit can be a slip or a memory. On the kana keyboard
  David uses, voicing and small kana share one modifier key, and the vowel is the flick
  direction. That distinction comes from the learner and the edit trail, never from the strings.
- **Not whole-answer relations.** Typing another item's reading (R15), or another reading of the
  same kanji (R9, R10), are the sink's to say. とざん for 倒産 is two labelled edits *and*
  exactly 登山's reading; the diff reports only the first.
- **Not a score.** Its costs choose between alignments. They measure nothing and are never
  recorded.

## 1. Input

The typed text is the attempt's `submitted_text`. The accepted readings are its
`accepted_answers_snapshot`, `primary` then `alternate`. Both sides normalise the same way:
Unicode NFC, trim whitespace, then fold katakana ァ–ヶ (U+30A1–U+30F6) to hiragana by subtracting
0x60. ー is kept.

## 2. Morae

Walk the normalised text one Unicode scalar at a time (never grapheme clusters or UTF-16 units):

| Scalar | Mora |
|---|---|
| ゃ ゅ ょ, when the mora before is a full-size i-row kana of the k, s, t, n, h, m or r rows (any voicing) not already contracted | joins it: きゃ is one mora, with the small kana's vowel |
| ん | `nasal` |
| ー | `long`, with the vowel of the mora before it (none if first) |
| っ | `sokuon`: for size and base, a small つ; but it has **no vowel** |
| any other kana in the table | `syll` |
| anything else (latin, kanji, punctuation) | `other`, no features |

Features of a `syll` mora: **row** (the consonant: `''` for あいうえお, then k s t n h m y r w),
**vowel** (a i u e o), **dia** (`''`, dakuten `d`, handakuten `h`), **small**, **yoon**
(contracted), and **base** (the full-size plain kana: か for が, つ for っ). Voiced kana keep their
plain row: が is row k with dakuten. ゔ is row `''` with dakuten. Small ぁぃぅぇぉ, ゎ and ゕゖ are
their own morae in v1: WaniKani's readings never use them.

`nasal`, `sokuon` and `other` morae have no vowel.

**Lengthening.** Mora *m* lengthens the mora *p* before it when *p* has a vowel and *m* is ー, or
*m* is a plain full-size vowel kana that is *p*'s vowel, or い after e, or う after o. So ああ,
いい, うう, ええ, えい, おお, おう, and ー after anything with a vowel.

## 3. Labels

| Label | Class | Meaning |
|---|---|---|
| `vowel_length` | R1 | a lengthening mora dropped or added |
| `vowel_quality` | R2 | the vowel changed, the row kept |
| `voicing` | R3 (R4 at a boundary) | dakuten or handakuten added, removed or swapped; the row kept |
| `small_kana` | R6 | the same kana at the other size: っ/つ, ゃ/や, and きゃ against きや |
| `yoon` | R6 | a contraction dropped or added: しゅ against し, きゅ against く |
| `same_sound` | R7 | spelled differently, said the same: じ/ぢ, ず/づ, おう/おお, えい/ええ, ー |
| `gemination` | R5 in shape | っ dropped or added, or against a full mora other than つ |
| `nasal` | R8 | ん dropped, added, or against another mora |
| `transposed` | R8 | two adjacent morae swapped |
| `dropped_mora` / `added_mora` | R8 | structural, on every deletion and insertion, beside any label above |
| `consonant` | R18 | the row changed, the vowel kept, and it is not voicing |
| `different` | — | nothing in common: both row and vowel changed |

Labels within an edit are sorted by code point.

## 4. Edits and their costs

Costs are whole numbers so both languages add them identically.

**Substitution** of typed mora *y* for target mora *t*, where *t′* and *y′* are the morae before
each **in their own strings** (not in the alignment). Equal text is a match, cost 0. Otherwise the
first rule that applies:
1. *t* lengthens *t′*, *y* lengthens *y′*, and *t′* and *y′* have the same vowel: `same_sound`.
2. Either is `other` or `long`: `different`.
3. Either is `nasal`: `nasal`.
4. Either is `sokuon`: if the other is つ or づ, `small_kana` (plus `voicing` for づ); otherwise
   `gemination`.
5. Respelling *t* with the other yotsugana (じ↔ぢ, ず↔づ, in a contracted mora too) gives *y*
   exactly: `same_sound`.
6. Otherwise, **features**: if row and vowel both differ, `different`. Else `consonant` if the rows
   differ, or `voicing` if the row is the same and dia differs; `yoon` if one is contracted and
   the other not, plus `vowel_quality` if the vowels differ, *unless* the plain one is the
   i-row kana of the same row (き against きゃ is only `yoon`); `vowel_quality` if neither or both
   are contracted and the vowels differ; `small_kana` if the sizes differ.
7. Then try respelling one side with the other yotsugana: the target first, then the typed,
   never both. If its feature labels do not include `different`, and they plus `same_sound`
   cost **strictly** less (capped at 10, as below) than the best so far, they replace it:
   つ against ず is `voicing` + `same_sound`, not `consonant`.

The cost of a substitution is the sum of its labels' costs, capped at 10:

| same_sound | small_kana | voicing | yoon | vowel_quality | gemination | consonant | nasal | different |
|---|---|---|---|---|---|---|---|---|
| 2 | 3 | 4 | 4 | 5 | 5 | 7 | 7 | 10 |

**Deletion** of target mora *t* (after *t′*), labelled `dropped_mora`, and **insertion** of typed
mora *y* (after *y′*), labelled `added_mora`, plus: `vowel_length` if it lengthens the mora before
it (cost 5), else `gemination` if it is っ (5), else `nasal` if it is ん (6); otherwise the
structural label alone (10).

**Contraction written out** (cost 3, `small_kana`, op `sub`): one contracted target mora against
two typed morae, the first being the contracted mora's first kana and the second the full-size
や/ゆ/よ of its vowel (きゃ typed きや). And the reverse: two target morae against one contracted
typed mora (じゆ typed じゅ).

**Transposition** (cost 8, `transposed`, op `swap`): target morae *a b* against typed *b a*, with
*a* ≠ *b*.

## 5. Alignment and ties

Fill the table *D*[*i*][*j*], the least cost to turn the first *i* target morae into the first *j*
typed ones, in row-major order. Then trace back from the far corner. At each cell take the
**first** move, in this order, whose predecessor's cost plus the move's cost equals the cell:

1. substitution or match (1, 1)
2. contraction written out (1 target, 2 typed)
3. contraction written in (2 target, 1 typed)
4. transposition (2, 2)
5. deletion (1, 0)
6. insertion (0, 1)

The order is the specification. It is why, in a run of identical morae, the **first** is the one
dropped (こおおり typed こおり drops the お at index 1).

Each edit records `op` (`sub`, `del`, `ins`, `swap`), `t` and `y` (the mora index where it
starts on each side), `target` and `typed` (the text it covers on each side, possibly empty), and
`labels`.

## 6. Near

Whether the script explains the answer at all. たば for は is "a mora added and voiced": true, and
no explanation. With *n* target morae, the script is near when it has at least one edit and:
- at most 1 edit for *n* ≤ 2, 2 for *n* ≤ 5, 3 above;
- at most one **uninformative** edit (one whose labels are only `different`, `dropped_mora` or
  `added_mora`), and none at all for *n* ≤ 2.

A script with no edits is not near: after normalising, the answer was the reading.

## 7. Choosing the reading

Diff against every accepted reading, primary then alternate, and keep the cheapest; on a tie, the
first. The result names it (`against`).
