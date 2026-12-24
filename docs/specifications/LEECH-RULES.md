# The leech rules — specification (`leech_rules_v1`)

**What it is.** The rules the phone and the sink share for what happens to an item after a miss:
where the miss lands, the trough, the reinforcement window, D26's first-failure holdout, custody's
trigger, clock and lapse, which track a miss starts, and which review stack shows an item. Written
2026-12-04 as build step S1 of japanese-apps
docs/CUSTODY-STACKS-QUESTIONS.md
(decisions D55 to D65). It brings together rules first written in
LEECH-CUSTODY.md (§2d, D2, D6),
CUSTODY-RELEASE-TEST.md (§4, §8) and
LEECH-STREAM.md (§3). Where they disagree, this file wins for
what the code does; the registrations win for what the tests mean.

**Two copies, one answer (D54).** `src/leechrules.js` here, and the fork's
`ios/Capture/LeechRules.swift` (F1), which decides on the phone, offline. The sink recomputes every
decision the phone reports and logs a disagreement rather than correcting it.
`test/fixtures/leech-rules.json` is the check both run, written by hand; the holdout bytes and the
window instants were worked out separately in Python. **Any change to a rule or a parameter is a new
rules version**, made on both sides together with new vectors. Every event the rules produce
carries `rules_version`.

**What it is not.** The custody coin flip and its clusters. While the custody test runs, only the
sink makes them, from `private/custody-allocation.json`
(D24, D35). Nor does it say what a practice session asks: that is the session runner's, in the fork.

## 1. Stages

WaniKani's SRS stages: Apprentice 1 to 4 are 1 to 4, Guru 1 is 5, Guru 2 is 6, Master 7,
Enlightened 8, Burned 9. *Passed* means the item has reached Guru 1 at least once.

## 2. Landing

A missed review leaves the item at `stage − ceil(wrong ÷ 2) × (2 if stage ≥ Guru 1 else 1)`, never
below 1, where `wrong` counts the wrong answers in the review across both halves. This is
WaniKani's rule; the stage WaniKani records wins wherever the two differ (A7).

## 3. The trough

A passed item's failed review that leaves it at Guru 1 or below is a failure in the trough. The
first is *the fall*; later ones are numbered 2, 3 and so on. The trough ends when a review at
Guru 1 passes; a later fall starts again at 1. Unpassed items have no trough.

## 4. The reinforcement window

For a miss at time `m` that landed at stage `s`, with WaniKani's next review at `m + T`:

- `r` = 0.40, 0.37, 0.33, 0.30, 0.25, 0.20 for `s` = 1 to 6; no window above Guru 2;
- the window opens at `m + T·r/(1 + r)` and closes at `m + 1.5·T·r/(1 + r)`, rounded to the
  millisecond;
- no window when `T` is not positive.

The shares are a written-down parameter (David, 2026-10-08), not a finding: every reinforcement
logs its real gap.

## 5. D26's first-failure holdout

For a first failure (§7), `h = SHA-256("d26-first-failure-holdout-v1-acc0489bcf035fe4|" +
subject_id + "|" + day)`, where `day` is the UTC date of the miss (`YYYY-MM-DD`). The first byte
below 128 gives *reinforce*, otherwise *none*. The salt was pinned on 2026-12-04, before any
assignment, and never changes within this version. Reinforcement is typed recall only (D62).

## 6. Custody

- **Trigger (D25).** An ordinary review of a passed item that fails and leaves it at Apprentice 1
  or 2. Whether the item enters (once per item, after binding, before entry closes) is the sink's
  call while the test runs.
- **Clock (§4 of the test).** The first session is open from entry; each later one from 2 days
  after the one before; three sessions; release 2 days after the third.
- **Lapse (D35 A5).** Lapsed when 14 local days that had a review session have passed with
  nothing worked on the item, counting from entry or the last session. Days with no review session
  don't count.

## 7. Which track a miss starts (D62)

Custody's trigger comes first. A review that meets it is never also a D26 first failure, whatever
its arm and whether or not the sink enters it, so the control arm stays in WaniKani's loop and
D26's analysis drops these reviews by rule. Otherwise the trough's number decides: failure 1 is
D26's first failure, failure 2 or more a later failure (the second rung). Correct reviews and
unpassed items start nothing.

## 8. Review stacks (D57, D64)

- **Leech membership.** Decided when an item reaches Guru 1: a member if its enhanced score
  (LEECH-SCORE.md) is 1 or more. Kept until the item burns or drops
  below Guru 1. When the Leeches stack is first switched on, items already at Guru 1 to
  Enlightened are seeded the same way.
- **The phone records it** (2026-12-24), because it is decided from WaniKani's statistics as they stand
  at that moment, so nothing can work it out later. `leech-seed` lists the first `members`;
  `leech-change` says a `subject_id` joined or left (`member`), and at which `stage`. Both carry
  `threshold` and `rules_version`. A phone given a history starts from its first seed and applies the
  changes in order. The sink keeps both kinds and hands them back (READ-API.md, `capture-history`); no
  report here reads them yet.
- **Stack.** Fallen if the Fallen switch is on and the item is passed and at Apprentice 1 to 4;
  otherwise Leeches if the Leeches switch is on and it is a member at Guru 1 to Enlightened;
  otherwise Reviews. With every switch off, everything is in Reviews: today's single queue.
- Overflow (Leeches unworked for 14 session days return to Reviews) and batch sizes are the
  fork's display rules, not membership, and are not in the vectors.

## 9. Vectors

`test/fixtures/leech-rules.json`, one array per rule: `landing`, `trough`, `window`, `holdout`
(both arms present), `custody_trigger`, `custody_clock`, `custody_lapse`, `miss_track`,
`leech_membership`, `leech_seed`, `stack`, plus `parameters`, which both copies check against
their constants.
