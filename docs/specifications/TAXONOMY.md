# Mistake taxonomy — the catalogue, and its gaps

**What this is.** Every mistake class the project has named, from every document that named
one, gathered into one list, with a check on each class: can it be computed from what is
captured, does anything detect it today, and where did it come from. Plus the classes nobody
had named. Written 2026-09-23.

**Why it lives here.** The detectors live in the sink (BRIEF.md §6a). This file is
their requirements list. It also replaces the one-off audit in the fork's `CAPTURE.md` §4.2 as
the standing check that capture supports the taxonomy. **Re-run it whenever a class is added.**

**The mistake-model review (2026-11-21)** compared this file with the published work on learner
errors (japanese-apps `docs/MISTAKE-MODEL-REVIEW.md`). Its finding: the classes are strong on
*what* a wrong answer looks like and thin on *why*, and only the learner can say why. David's
answer: no new questions on the review screens; derive the why from history. What was agreed is
folded in here: §6a (causes from history), R9/R10's note in §2, M11, M12 and M9's kinds in §3,
the Ask Again rule in §5, severity in §8.4, and production in §9.

**Its status is 1b.** It is revisable, re-derivable from Layer 0, and not a thing to build
before real submitted text exists (mistake-tracking proposal §4). It matters now for two
reasons only. It is a checklist against **capture**, which cannot be fixed later. And it lists
the **reference data** the classes will need, which can be prepared at any time.

Sources, abbreviated below:
- **P** — `sumi-kanji/docs/wanikani-mistake-tracking-proposal.md`
- **IM** — `sumi-kanji/docs/wanikani-inference-model.md`
- **SN** — `sumi-kanji/docs/Kanji Semantic Neighbourhood and Confusion.md`
- **PD** — `sumi-kanji/docs/practice-data.md`
- **C** — `tsurukame/CAPTURE.md`; **C#n** is row *n* of its §4.2 audit table

## 1. How to read the tables

Each class says what it is **about**, because that decides whether it may count towards
strength (BRIEF.md §3):

- **knowledge**: about knowing Japanese. Counts towards strength on its axis.
- **input**: about the typing system (the romaji converter, the keyboard). Excluded from strength.
- **English**: about WaniKani's English answer lists, not about Japanese. Excluded from strength.
- **topology**: about which items compete. Never strength; feeds the pair graph.
- **attention**: about noticing, in the flow of a review, which item is on screen. Excluded from
  strength: the learner would tell the two apart when looking (added 2026-09-23, from David's
  岩塩/岩場, B9).

Status columns:
- **Captured**: every input it needs is in the log, or is static reference data that can be
  fetched at any time. ✗ means something irrecoverable is missing.
- **Detected**: something on the device already produces the signal (a checker result, a
  candidate source). "—" means nothing does. That is expected: detectors are the sink's job.
- **Named in**: where it was listed before. **new** means this catalogue is the first to list it.

## 2. Reading axis: the typed kana against the asked item's own readings

The phonological classes (R1–R8, and R18) are all **labels on a single edit script**. Plain edit
distance, which is what the device's near-miss source uses, treats every edit alike. So these
need one shared tool (§8.2), not eight detectors. **Built 2026-09-23:** the kana diff,
[KANA-DIFF.md](KANA-DIFF.md), which maps each of its labels to a class here. Its labels are
shapes: R4 and R5 need the alignment of §8.3 to tell a boundary from the middle of a word.
**Built 2026-09-26 on that alignment:** the reading split, [READING-SPLIT.md](READING-SPLIT.md),
which labels R4, R5, R9, R10, R12, R15 and R19 kanji by kanji in the sink.

| ID | Class | Example | About | Captured | Detected | Named in |
|---|---|---|---|---|---|---|
| R1 | **Vowel length**, long ↔ short | きょ for きょう; おばさん for おばあさん | knowledge | ✓ | — | P §4 (self-variant); C#8 |
| R2 | **Vowel quality within a row** | しょう for しゅう; きゅ for きょ | knowledge | ✓ | — | **new**. P's "ょう/ゅう-type" reads as length, not quality |
| R3 | **Voicing**, not at a boundary | か/が, さ/ざ, は/ば/ぱ | knowledge | ✓ | — | P §4 (lumped with rendaku) |
| R4 | **Rendaku**: voicing at the start of a later word element, forgotten or over-applied | てかみ for てがみ (手紙) | knowledge | ✓ + alignment (§8.3) | — | P §4 (lumped with R3); C#8 |
| R5 | **Sound change at a boundary**: gemination, counter euphony | がくこう for がっこう; いちほん for いっぽん; さんほん for さんぼん | knowledge | ✓ + alignment | — | PD §7 names "the small っ" only |
| R6 | **Small kana**: full-size for small, or a contraction dropped or added | じゆう for じゅう (自由 vs 十); きよ for きょ; しじん for しゅじん | knowledge | ✓ | kana diff (`small_kana`, `yoon`) | **new** |
| R7 | **Same-sound kana spelled differently** | つずく for つづく; はなじ for はなぢ; とうい for とおい | knowledge (spelling, not sound) | ✓ | — | **new** |
| R8 | **Mora dropped, added or transposed** | はれ for はずれ (the first real datum, C §4.1) | knowledge | ✓ | — | C#8 |
| R9 | **Wrong reading type** (on ↔ kun) for the asked kanji, or the kanji's reading typed for a one-kanji word. **Checked on correct answers too** | そと for 外 when がい is asked | knowledge | ✓ | checker `.OtherKanjiReading` (shakes, not marked) | P §4 #1; C#7 |
| R10 | **Another reading of the same type** | しょう for 生 when せい is wanted; ぎょう for こう | knowledge | ✓ + alignment for words | — | **new** as a class. せい/しょう appears only as a topology example |
| R11 | **Kun reading picked wrongly from the okurigana** | おる for 下る (くだる); くだりる for 下りる (おりる). The okurigana on screen should select くだ, お or さ | knowledge | ✓ | — | **new** (SN §32.7) |
| R12 | **Reading an irregular word kanji by kanji** (jukujikun, ateji) | じけい for とけい (時計); どさん for みやげ (土産) | knowledge | ✓ + irregular flag (§8.3) | — | **new** |
| R13 | **Okurigana wrong**, or typed where it is shown | — | knowledge | ✓ (`checker_result`) | checker `.MismatchingOkurigana` | **new** to the taxonomy. PD §7 notes the checker has it |
| R14 | **Input artefact**: the right reading, typed ambiguously. With the fork's romaji converter: ん before a vowel, a stray final "n". **With the kana keyboard, which David uses** (no romaji in any trail; たは→たば is the ゛ key): voicing and small kana share one modifier key (は→ば→ぱ, つ→っ→づ, や→ゃ), and the vowel is the flick direction, so R2, R3 and R6 are each one mis-tap away | "genin" → げにん for げんいん | **input** | ✓ (`edit_trail`: romaji states, or in-place modifier changes) | — | **new**; the kana keyboard added 2026-09-23 |
| R15 | **Another item's reading, exactly** | まつ for 未 (it is 末's reading) | topology + knowledge | ✓ | `reading_exact` candidates | P §4 #2; C §4.1 |
| R16 | **Near another item's reading** | たば for 派, one vowel from 旅's たび | topology + knowledge | ✓ | `reading_near_miss` candidates; at two mora, `reading_labelled_edit` (list v4); **sink: the reading split v2's `near`** (one feature of one mora, through a partner or a look-alike only: 派 ≈ 旅, 感 ≈ 想 (感想)) | C §4.1 gap 3 |
| R17 | **Blend**: part of the right reading joined to part of another (a guess at what はれ for はずれ might be: は…れ kept, the middle lost) | とおさん for 倒産 and とおれる for 倒れる: と of とう, お of たお (TAXONOMY §11d; David's accounts: 倒す) | knowledge | ✓ + alignment | sink only: the reading split v2's `blend`, two readings of the same kanji (READING-SPLIT.md §3.2) | **Promoted 2026-09-27** on real data. A blend with a mora from another kanji is not detected |
| R18 | **Consonant**: the row changed, the vowel kept, not voicing | む for ぬ | knowledge | ✓ | kana diff (`consonant`) | **new** 2026-09-23: the kana diff needed a label for it, and no class had one |
| R19 | **Partner's reading**: a kanji given the reading of the kanji it stands beside in a word the learner knows. Not R15 (the two are not confused as characters) nor R10 (the reading is another kanji's) | げんおそう for 嫌悪感 (けんおかん): 感 took そう, 想's reading in 感想 | topology + knowledge | ✓ + alignment | sink only: the reading split (`partner`, READING-SPLIT.md) | **new** 2026-09-26: David's account of 嫌悪感 (§11c); agreed by David the same day. 5 of the first 40 wrong kanji in the history |

**Where strings cannot tell.** A dropped う (R1) could be a slip of the finger (B3) or a
misremembered sound. The edit trail helps: a self-corrected slip leaves a trace. The
annotation's "Typo" label settles it. This is the one distinction in the reading-axis classes
that needs the learner rather than the string (§10).

**R9 and R10 are near misses, not interference (2026-11-21).** The word that holds the other
reading is where the reading lives, not what the learner confused the item with: of 51 wrong
readings the split labelled "another reading, as in W" (on 28 words), David named W or any other
item 6 times; 21 were Near Miss and 15 Forgot. So the split's text leads with the kanji
(`K's other reading, as in W`, reading_split_v3), and no edge to W is drawn from it. David adds
that an unrelated word's reading, even one opposite in meaning to the asked item, is usually a
near miss too, rather than about that word.

## 3. Meaning axis: the typed English against the asked item's own meanings

| ID | Class | Example | About | Captured | Detected | Named in |
|---|---|---|---|---|---|---|
| M1 | **Another item's meaning**: a different kanji (semantic neighbour) or the same kanji | 挙 answered with a meaning of 上's | topology + knowledge | ✓ | `meaning_exact` (includes whitelist entries and the checker's tolerance) | C#3; SN |
| M2 | **Transitivity sibling** (valency) | "to mix" for 交じる, which is 交ぜる's | knowledge | ✓ | meaning match, blacklist match, shares-kanji all find the sibling | C#6. Mechanism undeveloped until SN §32.7 |
| M3 | **Contrast / antonym** | "to raise" for 下げる | knowledge | ✓ | `blacklist_match` where WaniKani anticipated it (下げる ✗ "To Raise") | SN §8 only |
| M4 | **Part-of-speech slip** | "mixture" for 交ぜる; an adjective for its adverb | knowledge | ✓ | — | **new** |
| M5 | **The kanji's meaning given for a word** (over-generalised from the kanji) | "below" for 下りる | knowledge | ✓ | shares-kanji | **new**. C#13 is the reverse direction |
| M6 | **WaniKani's radical name given** (a mnemonic label, not a Japanese meaning) | — | knowledge (of WaniKani's scaffold) | ✓ | `meaning_exact` (radicals are subjects) | C#2, partly |
| M7 | **English disagreement**: the right concept, but WaniKani's list does not take that English | settled by an override with `add_synonym`, or a later user synonym | **English** | ✓ (`override` events, `synonyms` in the snapshot) | — | **new** |
| M8 | **A reading typed where a meaning was asked** | — | **input** (axis slip) | ✓ | checker `.IsReadingButWantMeaning` | **new** to the taxonomy |
| M9 | **Near meaning**: the typed English is close in sense to an accepted meaning, but is neither accepted nor another item's meaning. Partial knowledge, or M7 without the override | "to combine" for 交ぜる | knowledge, or English | ✓ + an English similarity measure (§8.2) | — | **new** |
| M10 | **Unrelated meaning**: close to nothing, on the list or off it | — | knowledge (a genuine gap) | ✓ + the same measure | — | **new** |
| M11 | **A longer word's meaning**: a word answered with the meaning of a learnt word that contains it | 丁度 "exactly right"; 留守 "answering machine" (留守番電話) | knowledge | ✓ + the words' characters | — (LABELS-V4's containment is a relation check in the report, not a class) | **Named 2026-11-21** (the review); seen since §11c, "to watch" until now |
| M12 | **Partner's meaning**: a kanji given the meaning of the kanji beside it in a learnt word. The meaning-axis twin of R19 | 領 "region", from 領域 | topology + knowledge | ✓ + the words' characters | — | **Named 2026-11-21** (the review); §11c called it "the commonest pattern of the day" on 2026-09-24 |

**M9's kinds (named 2026-11-21, not yet detected).** One bucket today, where the lexical-error
literature (Hemchua and Schmitt 2006) and the project's own error-correction proposal (§7) have
several, and they need different repairs: a broader answer needs narrowing, a sibling needs a
contrast pair. **broader** (the general word for the specific), **narrower**, **sibling** (a
co-hyponym: 領 "region" where 域 has it), **near synonym** (得 "attain"), and beside them **the gist
without the word** (嫌悪感 "horrible feelings", accounted Drew a blank, where the concept was
there). Each needs the English similarity measure of §8.2 and a sense relation (WordNet), so none
is detected yet.

**Observability is asymmetric on this axis.** It is decided by WaniKani's answer lists, not by
the learner. Real data from the cache:
- 交ぜる *accepts* the bare "To Mix", so a correct answer there says nothing about knowing
  which of the pair it is.
- 挙がる *blacklists* "To Raise", so the same slip is caught there.
- 下りる and 下る accept both "To Go Down" and "To Descend", so no meaning-axis error between
  them is possible at all.

Any directional rate over M2–M5 must count only the presentations where the other answer would
actually have been rejected. `accepted_answers_snapshot` plus the subject's lists make that
computable. Raw counts measure WaniKani's lists.

## 4. Across both axes of one item

| ID | Class | Example | About | Captured | Detected | Named in |
|---|---|---|---|---|---|---|
| X1 | **Consistent substitution**: both axes answered for the *same* wrong item | 未 answered まつ *and* "end": both are 末's. The item itself was misidentified: a recognition (usually visual) failure, not a retrieval one | topology + knowledge | ✓ (`encounter_id` groups both axes) | — | **new** |
| X2 | **One axis only**: the other axis right, repeatedly | — | knowledge, per axis | ✓ | — | implicit in P §2's per-axis strength |

X1 is probably the cheapest strong signal in this file. Where one axis is wrong, the error is
in recalling that axis. Where both point at the same neighbour, the learner saw a different
character.

## 5. Behaviour: how the answer was produced

| ID | Class | About | Captured | Detected | Named in |
|---|---|---|---|---|---|
| B1 | **Blank / skip**: an explicit "I do not know" | knowledge | ✓ (`context: skipped`) | skip rows | C#9–10; annotation "Drew a blank" |
| B2 | **Typo, caught before submitting** | input | ✓ (`edit_trail`) | — | C#11 |
| B3 | **Typo, submitted** | input | ✓ (`raw_text`, `.Imprecise` when accepted) | checker `.Imprecise`; **the in-review Typo button** (route `typo`, back since fork `a0133ae`, 2026-09-27: David had written "Typo" into Other's note four times); **sink: the reading split v2's `slip`**, certain only where the kana cannot be meant (らょう), and its keyboard record for one-movement slips (flick, modifier, next key: READING-SPLIT.md §3.4) | C#12 |
| B4 | **Talked out of it**: an accepted answer, **or the start of one**, appears in the edit trail, then something wrong was submitted | knowledge (unstable) | ✓ (`edit_trail`) | — | **new**. First cases 2026-09-24 (§11c), both prefixes: "ga" erased for "benefit" (得, Gain), and "ter", then "terr", erased for "region" (領, Territory). A prefix needs a length floor before it counts: two letters match many words by chance, so weigh it against how many accepted answers start that way |
| B5 | **Fluent vs hesitant error**: time to first keystroke and to submit. A fast, confident wrong answer suggests a learned wrong mapping; a slow one suggests a gap | knowledge | ✓ (`presented_at`, `first_input_at`, `ts`) | — | **new** as a class (P §4 captures latency and says "decide later") |
| B6 | **Retry chain**: successive wrong answers at one presentation naming different neighbours | topology | ✓ (`attempt_index`, `context: retry`) | — | C §2.3 (design only) |
| B7 | **Override "My answer was correct"** (`how: mark_correct`) | **input: counted as B3** (David, 2026-09-24) | ✓ (`override`) | the override event | C §2.4. **Rule:** an attempt the learner marked correct is a typo, not a memory error. It is kept, labelled B3, and excluded from every knowledge measure. Check it against the trail and the kana diff, and report the ones that disagree (a marked-correct answer that is a whole other reading, say), since those would be the override used to dodge a mark. First case: 丁度 as ちょうどう, §11c. An `add_synonym` override is M7, not this. Since fork 4d7c3a1 (2026-09-27) a Typo followed by a correct retype is an override too (`how: typo_retyped`, naming the forgiven attempt): the same class, with the retype as its proof |
| B8 | **Withdrawn answer**: a whole wrong answer typed, then erased before submitting | knowledge (a search, not a belief) | ✓ (`edit_trail`) | — | **to watch** (2026-09-23): ためす, 試す's reading, typed for 犯す, held 6.7 s, erased, then a skip. **David: he could not remember and did not think it was ためす.** So a withdrawn answer is a probe while searching memory, not evidence of a confusion with the item it spells |
| B10 | **Deferred, then right**: a run of skips at one encounter, then the item answered right | knowledge (**weak**, not absent) | ✓ (`context: skipped`, then the answers) | `report batch`'s "deferred … then right" | **new** (2026-09-29). David: deferring is deliberate, "to think before answering. It's a good signal that a memory is not strongly formed, and requires some extra thought." WaniKani counts the item right; only the sink sees the effort. 果実 (skipped 9 times, then かじつ and "fruit") and 設定する (10, then right), both the last item of a session, 2026-09-28. Not an error: kept out of error measures, and kept as a strength signal (how many skips, for how long). A run that ends wrong or unanswered is B1. Mind that each skip resets the whole item (upstream "ask again later"), so a half already answered right is asked again |
| B9 | **Carried over in the flow**: the answer to an item just seen, given to one that looks like it, without noticing the item had changed | **attention** | ✓ (session order, `edit_trail`) | — | **new** (2026-09-23): いわば, 岩場's reading typed forty seconds earlier, for 岩塩. David: "I might identify individually fine, it's just in the flow you don't always notice." A weaker signal than a misidentification: excluded from strength, kept for topology, since only a close pair can carry over |

**Ask Again forgives any answer (David, 2026-11-21).** The in-review Ask Again is stored as a
typo (B3), and a correct retype after it is an override (B7), so WaniKani counts the item right.
It stays that way for any answer, not only one close to right: "Sometimes it's because you didn't
realise the question had changed, so you might be answering for a different question." The
history shows how far it reaches: of 59 meaning answers accounted Typo, 48 are more than two
letters from every accepted answer (充 "full" on four reviews, 投資 "capital"), and only 3 of the 55
far Typos on both axes match an item answered just before. So a far Typo is **listed** in the batch report
and kept apart in analysis, never reclassified.

**Count skips as runs, not rows.** A skip re-queues the item, and near the end of a session it
comes straight back. On 2026-09-23 David skipped 〜省 21 times in 72 seconds while he finished the
four other items left, then answered it. That was one decision to leave it until last (David:
"exactly right"). B1 should count a run of skips at one encounter, with nothing else answered for
it in between, as one. A run that ends in a right answer is not a blank at all: it is B10, a memory
that needed extra thought (David, 2026-09-29).

**A one-character answer is usually "I don't know, I give up".** David types あ for a reading and
"a" for a meaning, and takes the mark (2026-09-23). A skip is not the same: it defers without a
mark. By design there is no button for it: a button would make giving up cheaper and so more
common (the fork's PLAN.md, "Parked"). What the data shows, across 20 one-character wrong answers
to 2026-09-23:
- **Meanings:** "a", nine times. No meaning is one letter, so a one-letter meaning is B1 on its own.
- **Readings:** あ once, with "Drew a blank". But a single kana can also be a real first mora
  (し, then お, for 尻, しり), so a one-kana reading is B1 only when the account says so, and never
  counted by the kana diff either way.
- **Katakana practice** answers with one kana for real. Its rows carry `subject_id: 0`, and are
  excluded.

## 6. One item over time

| ID | Class | Named in |
|---|---|---|
| I1 | **Self-variant oscillation** rate and direction, per item, over R1–R8 | P §4 #3 |
| I2 | **Consistent vs varied wrong answer**: the same wrong string every time (a learned wrong mapping) or a different one each time (instability). P has this only for self-variants | **new** in general form |
| I3 | **Inertia**: the confusion outlives its cause | P §4 #2; v1.2 §9 |
| I4 | **Never stuck / weak reading / genuine gap** | C#9–10; P §7 |
| I5 | **Falling behind pace; oscillating in place** | P §8 #3 |
| I6 | **Early error as a predictor** | IM §16–17 |

## 6a. Causes from history: believed, and habits (built 2026-11-21)

The review screens ask what came out, not why, and David asked that they ask nothing more
(2026-11-21). History stands in for two of the questions they could have asked. `sink report
causes` (`src/causes.js`) computes both from Layer 1 (`wrong_answer`, `account`) and the terrain:

- **Held** (I2): the same wrong answer to the same item and axis in two or more encounters,
  judged over the whole history. A wrong answer given twice was believed, not slipped: Corder's
  *error* against a *mistake*. On the history to 2026-11-20 (1,104 wrong answers): held for 65% of
  Near Misses, 59% of answers accounted as another item, 30% of Forgot and 23% of Typos. Speed
  supports it (Forgot is slow, a typo as fast as a right answer), but a quarter of Near Misses come
  as fast as a typical right answer, so speed is not used on its own.
- **Habit** (T1–T5): one kind of change, as the reading split names it, on **three or more
  different words**. Two can share a kind by chance. The kinds: each sound change missed or added
  (rendaku, handakuten, small っ), voicing added, dropped or swapped, vowel shortened or
  lengthened, the other kana-diff labels, on and kun swapped (R9), another reading (R10), a
  partner's reading (R19), two readings blended (R17), read kanji by kanji (R12). A whole-answer
  match (R15) names one pair of items, not a kind, and counts towards none. On the same history:
  vowel quality on 28 words, R19 on 17, R10 on 16, R9 on 11, voicing added on 9, **rendaku added
  on 8** (市町村 しちょうぞん, 強制 きょうぜい, 倒産 とざん; 17 of its 20 answers Near Miss),
  rendaku missed on 4. Rendaku over-applied is the one rule-like habit (Reason's rule-based
  mistake); voicing goes wrong both ways across many words, a weak spot rather than a rule.

Neither is shown on the phone, and neither counts towards strength: they are mechanism evidence
(EVIDENCE-AND-FEEDBACK-SPEC.md §2.3), for the reports and for choosing what to practise. One-
character answers are left out, as give-ups (§5). Label counts made before and after
reading_split_v3 (2026-11-21) should be split at that date: only texts changed, not classes.

## 7. Pairs, tendencies, graph

**Pairs (topology).**

| ID | Class | Named in |
|---|---|---|
| P1 | Directional edge, and reciprocity A↔B | P §4; IM §5.2–5.3 |
| P2 | Terrain dimensions: component (C#1), radical-as-component (C#2), visual, semantic (C#3), kanji-level phonological, learning proximity semantic/temporal (C#4–5), session adjacency | P §4, §7; SN |
| P3 | **Same kanji, different words**: transitivity pair, kun set selected by okurigana, word family with shifted meaning, contrast | **new** (SN §32.7) |
| P4 | Successful discrimination of a pair the terrain says is close | IM §13 |
| P5 | Vocab-derived kanji signal | C#13 |
| P6 | Case C: confusion the terrain cannot explain | IM §15 |

**Personal tendencies across many items.**

| ID | Class | Named in |
|---|---|---|
| T1 | Vowel-length bias | P §4 |
| T2 | Voicing bias | P §4 |
| T3 | **Transitivity direction bias**: gives the intransitive for transitive words, or the reverse. Needs §3's observability correction | **new** |
| T4 | **Reading-type default**: on'yomi into kun words, or the reverse | **new** as a tendency (R9 is per attempt) |
| T5 | **Boundary-rule application**: rendaku and gemination under- or over-applied | **new** |
| T6 | **Input-artefact rate** (R14) | **new** |
| T7 | **English-disagreement rate** (M7) | **new** |

**Graph.** Clusters by union-find (P §3). A↔B cycles as a rollup; longer cycles as a query only
until one is seen (P §4). Hubs: one node radiating several unrelated confusions (P §8).

**Residual (C#14).** Three rates, not one:

- ***Something else*** — the share of annotated wrong attempts that ended in "Something else".
  Skips are excluded, since they carry no information. This one tests the taxonomy, and it has
  thresholds (below).
- ***Misremembered, unexplained*** — "Misremembered it" attempts where no class in this file
  fires on the string. This is residual hiding inside a named label (§10), and the reason that
  label cannot be allowed to become a catch-all.
- ***Detector residual*** — wrong attempts, annotated or not, where no class fires at all. This
  measures this file's coverage.

**The thresholds (David, 2026-09-23).** Checked on the *Something else* rate once there are 100
annotated attempts, not before (at 100 a rate is still roughly ±9 points).
- **Over 50%:** the taxonomy is wrong, not incomplete. Back to 1b with the real text
  (proposal §7).
- **20–50%:** something is missing. Read the *Something else* notes and name what is in them.
- **Under 20%:** carry on.

*Misremembered, unexplained* gets the same three bands once the detectors exist (PLAN.md M6).
Until then it cannot be computed. Nothing is lost by waiting, because the strings are kept.

## 8. The gaps, in priority order

### 8.1 Capture (irrecoverable): nothing blocking

**The audit still passes.** Every class above is computable from what the fork already
captures, or from static reference data. That is the good news, and it is the thing this file
exists to keep checking. Three small items, none needed by a class here:

- **Input mode at submit.** Whether the fork's romaji converter or a system Japanese keyboard
  produced the text. R14 mostly infers it from the edit trail (latin letters appear only with
  the converter), but recording `textInputMode.primaryLanguage` would make it certain for one
  line of code. Optional. **David's trails settle it for now (2026-09-23):** no latin letter in
  any of them, and in-place changes like たは→たば, which only the kana keyboard's ゛ key makes.
  `primaryLanguage` would not tell a kana keyboard from a romaji one anyway: both are `ja-JP`.
- **`kind: encounter`**: the SRS after-state from the submission response. Already a known gap
  (C §4.6). I5 and the inference layer want it.
- **`subject-view`**: parked by David (the fork's PLAN.md, "Parked").

### 8.2 Tools that several classes share

- **A feature-labelled kana diff.** A mora-aware edit script whose edits are labelled: vowel
  length, vowel quality, voicing, small kana, gemination, same-sound spelling, dropped or added
  mora. **R1–R8, I1, T1, T2 and T5 are all just counts over its labels.** It will exist in more
  than one language (Swift for the on-device near-miss, JS or Python here), so it ships with
  golden vectors (PD §1b). **Built 2026-09-23** in Swift and JS, to one specification
  ([KANA-DIFF.md](KANA-DIFF.md)), with 59 shared vectors. It added `yoon` (R6), `nasal` (R8),
  `transposed` (R8) and `consonant` (R18).
- **A meaning-form normaliser** that reads the valency and part-of-speech markers in WaniKani's
  English ("… Something", "To Be …ed", "-ly", a bare noun). It serves M2, M4, M5 and T3.
- **An English similarity measure** between a typed meaning and an item's accepted meanings,
  graded rather than exact. Candidates: WordNet over the English glosses (already a source in
  the semantic neighbourhood design), with embeddings only as optional evidence (its §17). It
  serves M9 and M10, and it is what separates partial knowledge from none on the meaning axis.
  **Planned (2026-09-23)** as terrain phase T4a (kanji-terrain's BRIEF.md). The
  terrain file publishes embeddings of every accepted meaning, with the pinned model's identity.
  The sink embeds typed answers with the same model and compares. The typed answers never leave
  the sink. Reasoning in the ML addendum's §28.4, in `sumi-kanji/docs`.

### 8.3 Reference data (the terrain job can build any time)

- **Reading alignment: which kana belong to which kanji in each word.** R4, R5, R10, R12 and
  P5 cannot be computed without it, and **WaniKani does not provide it.** The
  JmdictFurigana project does; check its licence before depending on it. Without alignment,
  "which kanji's reading was wrong" in a compound is unanswerable.
- **An irregular-reading flag** (jukujikun, ateji). Comes from the same source. Needed by R12.
- **Relations harvested from WaniKani's own data, no external source needed.** Transitivity
  pairs come from `parts_of_speech` plus a shared kanji and stem. Contrast and anticipated
  confusions come from blacklists (上げる ✗ "To Lower Something", 挙がる ✗ "To Raise").
- **Reading types for vocabulary readings.** WaniKani types only kanji readings; a word's
  readings get types through the alignment.

### 8.4 Classes nobody had named

R2, R5, R6, R7, R10, R11, R12, R13, R14 and R19 on the reading side, plus R17 to watch for. M3–M10
on the meaning side. X1.
B4 and B5. I2. T3–T7. M11 and M12 (2026-11-21). Of these, **X1, R11, R14 and M7** are the ones worth having first. X1 is
cheap and separates recognition failures from retrieval failures. R14 and M7 are
contamination: errors that are not about Japanese at all and would otherwise count against
strength.

**Severity, to record before anything weighs it (2026-11-21).** Error analysis separates global
errors (the meaning is lost) from local ones. たんしょう for 誕生 still lands on the right word; 末's
reading for 未 does not. Leech and strength scores count both as one miss. A minor or
meaning-changing flag on each label, read before deciding whether anything should count them
differently, is planned; nothing weighs it yet.

**A misplaced っ or ー** (the review, low priority until a case appears): learners often know a
special mora is there and put it in the wrong place. The kana diff scores that as a drop and an
add, not one move.

### 8.5 Corrections to existing lists

- **Vowel length and vowel quality are different classes** (R1, R2). P §4's "ょう/ゅう-type"
  examples read as length. しょう for しゅう is a vowel swap, and a very common one.
- **Voicing and rendaku are different classes** (R3, R4). Rendaku depends on *position*, so it
  needs the alignment of §8.3. Lumped together, a tendency to forget rendaku would be
  indistinguishable from mishearing a consonant.
- **The residual is two rates** (§7).

## 9. Observability: what WaniKani cannot show

Worth stating so nobody builds a detector for it and reads its silence as evidence:

- **Production confusions.** Choosing the wrong kanji for a meaning or a sound is Sumi's axis.
  WaniKani shows the kanji. **The review (2026-11-21), as design only:** the writing-error schemes
  (Hatta et al.; the CFL stroke, component and whole-character levels) suggest Sumi's judge, which
  works per stroke, would gain a part-level reading (which part missing, swapped or misplaced) and
  a whole-kanji verdict (right, another real kanji and how it relates, or not a kanji). Most
  useful for look-alike pairs. **Sumi still drills the whole kanji or the pair, never a part**
  (David). And the join runs one way: **Sumi is fed from the phone** (David, 2026-11-21).
  Recognition on the phone is the measure; writing is one kind of intervention, chosen from the
  phone's mix-ups, and Sumi's results stay its own. No shared pair record is needed yet.
- **Near-synonyms WaniKani treats as synonyms** (下る/下りる on meaning). The nuance is not
  tested.
- **Valency where the bare "to X" is accepted** (§3).
- **Readings the okurigana gives away.** On-screen okurigana removes most R11 opportunities.

## 10. One question for the annotation screen

The fallback categories are "Wrong reading type", "Drew a blank", "Typo" and "Something else".
Measured against this file:
- **"Wrong reading type" is fully detectable from strings** (R9), so asking it adds little.
- **"Typo" versus "I misremembered the sound" is the one distinction strings cannot make**
  (§2).
- **"Drew a blank" is the skip's twin** (B1), and worth keeping as the in-review label.

**Decided (David, 2026-09-23): trade it.** The fallback is now "Misremembered it", "Typo",
"Drew a blank", "Something else", with the first two side by side. Stored values
`misremembered`, `typo`, `drew_a_blank`, `something_else`. CAPTURE.md §2.3 records the change.

### 10.1 "Misremembered it" is half a label, not a class

The danger is that "Misremembered it" becomes the button for everything (David: agreed,
2026-09-23). The answer is a **division of labour**:

- **The learner supplies what only the learner knows:** was it memory or the finger? That is
  "Misremembered it" versus "Typo".
- **The string supplies what kind of memory error.** Vowel length, voicing, the wrong kun
  reading, a part-of-speech slip: R1–R12 and M2–M10. Every "Misremembered it" row carries the
  typed text and the accepted answers, so the kind can be derived later, and re-derived when a
  class is added.

So the goal is not a button per class. **The goal is that every "Misremembered it" attempt is
explained by some class here.** Whatever is not explained is *Misremembered, unexplained* (§7),
and reading those rows is how a missing class gets found.

**Why the device cannot show the kind, even when it could compute it.** With deferred reveal,
this screen appears *before* the answer is shown and before any retry. "You lengthened a vowel"
would give the answer away. Classification stays in the sink. The device asks only the one
question the string cannot answer.

**One distinction this makes possible, and it needs no new capture.** Take まつ typed for 未,
when the list offered 末:
- **Picking 末** means "I thought it was 末": the character was misidentified.
- **Rejecting 末 and choosing "Misremembered it"** means "I knew it was 未, and まつ came out":
  retrieval interference from 末, without misidentifying anything.

Both land on the same 未→末 edge. They are different mechanisms, and the second is only visible
because the offered list is stored with the annotation.

**Corrected 2026-09-23 by David's first real case.** たば was typed for 派 (は). たば is exactly
束's reading, so the list offered 束; David rejected it and chose "Misremembered it", and says
it was "a legit remembering issue, not confusion". So *rejected an exact match + Misremembered
it* shows only that the character was not misidentified. **Whether the neighbour interfered is
a hypothesis, not a finding.** Short kana strings collide by chance: a two-mora wrong answer
will often be *some* item's reading. The sink must weigh `reading_exact` evidence against how
many readings of that length exist (the inference model's null model, §5.7). It must also report
rung-1 precision stratified by reading length, not pooled.

### 10.1a The post-review pass is where mechanisms get their ground truth (2026-09-23)

The in-review screen can only ask about intent, because it must not depend on the correct
answer (fork CAPTURE.md §2.8). A vowel-length slip cannot be known before the answer is seen.
So the device gained a **post-review summary**: each wrong attempt is shown typed beside
accepted, with **no label by default**. The learner's account there is a `reflection`, and a
correction to their in-review answer is an `annotation-amend`.
(**From the pair screen v2**, japanese-apps `docs/PAIR-SCREEN-SPEC.md`, 2026-11-17: the phone
stops sending `annotation-amend`. A correction is a `reflection` with `review_answer: changed`, and
"still right" is one with `review_answer: kept`. The readers already take the latest account per
attempt, so nothing changes for them; ingest still accepts `annotation-amend` for older builds and
the history. A Yes to a label is `route: ["as_labelled"]`, always anchored. **v2.1**, 2026-11-18:
a label shown under an in-review account has Right/Wrong chips that set `label_verdict`, and a No
left without an account is still recorded, as a reflection with an empty `route` and
`review_answer: changed` or `label_verdict: disagree`. Such a row names nothing, so
`landscape.accountsOf` skips it and the in-review annotation stays the latest account.
`part_prefilled` names the kanji the screen pre-filled, even when it was changed.)

That makes it the source this file lacked: **an unanchored human account of each mistake's
mechanism, to check the detectors against.** It works in two ways:

- **Unanchored rows** (`labels_shown: false`) are the ground truth. Agreement between the
  learner's account and a detector's label, per class, is that detector's accuracy.
- **Anchored rows** (`labels_shown: true`, a development switch) carry an explicit verdict on
  the label shown (`label_verdict`). They are useful for developing a detector, and never pooled
  with the unanchored ones.
- **The device records the label it showed, with `label_version`.** The sink recomputes it; any
  row where the two disagree is a cross-language bug in the kana diff, caught for free. **Built
  2026-09-23:** every import reports it, and `report labels` lists it with the verdicts.

### 10.2 Coverage: what "Misremembered it" can hold, and what explains it

| Axis | What a misremembering can be | Explained by | Gap |
|---|---|---|---|
| Reading | the right item, a sound wrong | R1–R8, R18 (the kana diff) | none since 2026-09-23; boundaries need alignment (§8.3) |
| Reading | the right item, the wrong one of its readings | R9–R12 | alignment (§8.3) for words |
| Reading | a neighbour's reading, the item not misidentified | R15, R16 + a rejected offer (§10.1) | none |
| Reading | a blend of two readings | R17 | watch only |
| Meaning | the right concept, the wrong form | M2, M4, M5 | the meaning-form normaliser (§8.2) |
| Meaning | close, but not accepted | M9, M7 | an English similarity measure (§8.2) |
| Meaning | a neighbour's meaning | M1, M3 | none |
| Meaning | nothing like it | M10 | the same measure |
| Either | none of the above | *Misremembered, unexplained* | found from the rows themselves |

### 10.3 Near Miss (2026-09-29)

"Misremembered it" left the in-review screen on 2026-09-24: beside a tile for every other item, it
had become the answer for everything. **Near Miss** brings back its narrow half (David,
2026-09-29): "I had the right item; my answer came out off". It is recorded as the route
`near_miss`, with nothing chosen. **It is an account, not a class**: the label (the kana diff, the
reading split, the meaning labels) says what kind of near it was. The screen, as David ordered it,
is Near Miss · Note · Forgot, with Ask Again (stored `typo`) below; `something_else` is Note.

**What it is for: telling interference from the item's own uncertainty.** David's question on
the day: "ざい vs さい — I can know it's one or the other, and maybe originally it was interference
from another item, but over time that uncertainty becomes self-perpetuating. Does that matter?"
It does, because the two call for different things. Interference is a pair (§7: contrast the two
items). An uncertainty the item now owns (I1 oscillation, I3 inertia) has no partner any more,
and counting it against the old neighbour keeps a dead edge alive in the pair counts, the tile
order and the landscape. §11a's 派 たば was the first case, and it predicted this: "Inertia will
mostly show up as 'Misremembered it' with no neighbour attached."

No one signal decides it. Together:
- **The account over time.** The same item and axis accounted first with the neighbour's tile,
  later with Near Miss, is the transition itself. `report repeats` already shows when an item's
  accounts differ.
- **The shape of the answer.** A near reading that is exactly the neighbour's (ざい for 罪) is
  weak evidence at two mora, where readings collide by chance (§10.1). A shape of the item's own
  (しゅ for しゅう, matching nothing) points to the item.
- **Whether it tracks the neighbour.** Interference should rise when the neighbour was seen
  lately; an owned uncertainty shouldn't care. Measurable, but only with a negative-control
  exposure: time in review is caused by the errors themselves.
- **Stability** (I1, I2): the same wrong variant, alternating with the right one at a steady rate,
  is an owned mapping; a wrong answer that changes with context is not.

Watch only: nothing is decided from Near Miss until there are cases to read.

## 11a to 11f. The cases

The worked cases, from David's own reviews, are private study notes. Where this file or the code cites
one, the example given beside it is meant to be enough.

## 11. Legacy numbering

CAPTURE.md §4.2's rows map here as follows:

| C#1 | C#2 | C#3 | C#4 | C#5 | C#6 | C#7 | C#8 | C#9–10 | C#11 | C#12 | C#13 | C#14 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| P2 | P2, M6 | M1, P2 | P2 | P2 | M2, P3 | R9 | R1–R8 | B1, I4 | B2 | B3 | P5 | residual |
