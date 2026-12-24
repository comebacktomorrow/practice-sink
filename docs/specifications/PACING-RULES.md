# The pacing rules — specification (`pacing_rules_v1`)

**What it is.** How many lessons to recommend today: the rates the forecast runs on, the forecast,
the solve for the pace, the day's number holding still, and what the Lessons card's headline says.
The settled design is japanese-apps
docs/LESSON-PACING.md
(D67, decisions 1 to 7) and the home screen spec's Lessons card (2026-12-21). Where they disagree,
this file wins for what the code does.

**Two copies, one answer (D54).** `src/pacingrules.js` here and the fork's
`ios/Capture/PacingRules.swift`. The phone works its rates out from its own capture log and decides
offline; the sink works the same rates out from its copy of the log, serves them to a phone whose
log is thin (`GET /v1/pacing`), and recomputes the day's number (`sink pacing`). The phone records
each day's number as a `pacing` event. `test/fixtures/pacing-rules.json` is the check both copies
run, written by hand; the forecast curves were worked out separately in Python
(`apprentice-forecast/exact_forecast.py` in the project files; `pacing_vectors.py` there writes the
vector file). **Any change to a rule or a constant
is a new rules version**, with new vectors on both sides. The look-ahead and the two limits are
inputs, not constants, so moving the look-ahead to 26 weeks (decision 1) needs no new version.

Times are milliseconds since the epoch, UTC. `H` is an hour (3,600,000 ms), `DAY` 24 hours.

## 1. Constants

- Stages 1 to 4 are Apprentice, 5 and 6 Guru, 7 Master, 8 Enlightened, 9 Burned.
- Intervals, hours, by the stage an item moves to: 4, 8, 23, 47, 167, 335, 719, 2879 (stages 1 to
  8; from the capture, as in the back-tested forecast).
- A pass moves up one stage. A miss drops 1 below Guru 1 and 2 from Guru 1 up, never below 1.
- Rates window: 90 days. Smoothing: 4 pseudo-reviews. Delay bins: whole hours, capped at 504
  (21 days). Thin log: fewer than 300 reviews in the window.
- Groups, in this order: `new`, `leech`, `other`.
- Custody (from the day it is on): half of expected entries go to custody, each with sessions at
  0, 48 and 96 hours after entry.

## 2. Groups

An item is **new** until it has passed (first reached Guru 1), **leech** if it has passed and its
enhanced leech score (LEECH-SCORE.md, the score `leech_rules_v1`
reads) is 1 or more, and **other** otherwise. The score is the one now, for past reviews too: this is
the grouping the November back-test used (1,201 reviews forecast against 1,162). It is not the
Leeches stack's sticky membership, which exists only from Guru 1 up and so would leave fallen
leeches in *other*. In the forecast a new item becomes *other* when it reaches Guru 1; nothing else
changes group.

## 3. Rates

Input: `now`, and the learner's reviews, each `{ at, stage_before, stage_after, passed_at,
leech, due_before }`: when it was done, the stages WaniKani recorded, when the item first passed
(null if never), whether the item is a leech now (§2), and the item's due time before this review
(its latest `available_at` known before `at`, or null). Lessons are a list of start times.

Only reviews with `now − 90 days ≤ at < now` and `stage_before` 1 to 8 count.

- **Pass rates.** A review is a pass when `stage_after > stage_before`. Its group is *new* if
  `passed_at` is null or later than `at`, else *leech* or *other*. For each stage `b` and group `g`:
  `pooled_b = (passes_b + 1) / (reviews_b + 2)` over all groups, then
  `rate_{b,g} = (passes_{b,g} + 4 × pooled_b) / (reviews_{b,g} + 4)`.
- **Delays.** For a review with a `due_before`: `hours = max(0, at − due_before) / H`, binned to
  `min(504, floor(hours + 0.5))`. Two histograms, *apprentice* (`stage_before` ≤ 4) and *guru_up*,
  each a list of `[bin, share]` in bin order, shares summing to 1. An empty histogram takes the
  other's; both empty is `[[0, 1]]`.
- **Lesson hour.** The UTC hours of the lesson starts in the window, sorted; the lower median
  (index `floor((n − 1) / 2)`). None: null.
- **Reviews in window**: the count, which decides a thin log.

## 4. The forecast

Input: `now`, `next_midnight` (the learner's next local midnight), `days` (the look-ahead, 84),
the items, `lessons_now`, `lessons_per_day`, the rates, the delays, the lesson hour, and optionally
`custody_from` and `sessions` (§4.4). Items are every started, unburned, not-excluded assignment:
`{ stage, due, group }`.

The forecast carries expected mass, not items. Hours are whole: `h0 = floor(now / H)`. Hour `h`
belongs to day 0 (the rest of today) if `h × H < next_midnight`, else to day
`floor((h × H − next_midnight) / DAY) + 1`. It runs from `h0` while `h × H < next_midnight +
days × DAY`, and returns two arrays of `days + 1`: expected Apprentice at the end of each day, and
expected reviews done in each day.

**Placing mass.** To place mass `m` of stage `s` and group `g` from hour `h`, with an interval or
without: `base = h + (interval of s, if with)`; for each `[k, p]` of the histogram for `s`
(*apprentice* for 1 to 4, else *guru_up*), add `m × p` due at hour `base + k`.

1. **Start.** Each item is placed without an interval from `max(floor(due / H), h0)`. Apprentice
   starts as the count of items at stages 1 to 4.
2. **Lessons.** `lessons_now` start at `h0`; `lessons_per_day` start on each day 1 to `days` at the
   first hour `h ≥ ceil((next_midnight + (d − 1) × DAY) / H)` with `h mod 24` equal to the lesson
   hour (the hour of `now`, UTC, when null). A lesson adds its mass to Apprentice and is placed as
   stage 1, *new*, with an interval.
3. **Each hour**, lessons first, then the mass due at that hour, by stage then group. For mass `m`
   at stage `s`, group `g`, with `p = rate_{s,g}`: `m` reviews are added to the day. Up: if `s = 4`,
   Apprentice loses `m × p`; unless `s + 1` is 9 (burned), place `m × p` of stage `s + 1`, group
   *other* if `s + 1 = 5` and `g` is *new*, else `g`, with an interval. Down: the miss lands at `d`
   (the drop above); if `s ≥ 5` and `d ≤ 4`, Apprentice gains `m × (1 − p)`; place it at `d`, group
   `g`, with an interval.
4. **Custody** (only when `custody_from` is set, for hours with `h × H ≥ custody_from`): a miss at
   stage 3 of a *leech* or *other* item is an expected entry (D25: a passed item falls to Apprentice
   2). Add `0.5 × m × (1 − p)` reviews to the day of `h`, of `h + 48` and of `h + 96`, within the
   look-ahead. Each time in `sessions` (custody sessions already scheduled) adds 1 review to the day
   of `max(floor(t / H), h0)`. Custody's held reviews are not moved (v1).

Apprentice at the end of a day is its value after that day's last hour. Mass that falls due after
the look-ahead is dropped, since it can change nothing the forecast reports.

## 5. The pace

Three forecasts of the same state: **base** (the items, no lessons), **today** (no items, one lesson
now), **later** (no items, one lesson a day from day 1). Expectations add, so with `done` lessons
already started today (they are in the items):

- **Apprentice**, for each day `i` from 0 to `days` where `c = today_A(i) + later_A(i) > 0`:
  `(L_A − base_A(i) + done × today_A(i)) / c`.
- **Reviews**, for each `i` from 7 to `days`, with each series averaged over days `i − 6` to `i`:
  the same, with `L_R` and the averages.

`p_A` and `p_R` are `floor(min + 1e−9)` of their lists; a limit that is off, or a list with nothing
in it, gives none. **n** = `max(0, min(p_A, p_R))` over the limits that are on; with neither on
there is no pace. The **binding** limit and day are the ones that gave the smaller minimum
(Apprentice on a tie). The phone treats the Apprentice limit as on and the review target as the
switch (decision 7): with the Daily review target Off there is no pace and the card is as before.

## 6. Today's number holds still (decision 6)

The day's number is the first one worked out on that local day; a later one replaces it only when
it is lower: `fixed = stored.day = today ? min(stored.n, computed) : computed`. Nothing raises it
before local midnight.

## 7. The headline

From `pace_on`, `n` (fixed), `done`, `unlocked` (lessons available now), `apprentice` and
`apprentice_limit` (null when None), the Lessons card's big text, first match wins:

| case | kind | number |
|---|---|---|
| no pace | `off` (the card as it was) | — |
| `apprentice ≥ apprentice_limit` | `limit` ("Limit 75 / 75") | `apprentice` |
| `unlocked` is 0 | `ready` ("0 ready") | 0 |
| `done` is 0 and `n` is 0 | `zero` ("0 today") | 0 |
| `done` is 0 | `today` ("6 today") | `min(n, unlocked)` |
| `n − done ≤ 0` | `done` ("Done") | — |
| otherwise | `remain` ("4 remain") | `min(n − done, unlocked)` |

## 8. The `pacing` event

When the day's number is first fixed, and each time it goes down, the phone writes `kind: pacing`:
`rules_version`, `day` (local), `n`, `p_apprentice`, `p_reviews` (null when off), `binding`
(`apprentice` or `reviews`), `binding_day`, `done`, `days`, `apprentice_limit`, `review_target`,
`reviews_in_window` and `rates_source` (`phone` or `sink`). The sink stores it; `sink pacing` shows
the sink's own number beside the phone's for the same day.

## 9. Vectors

`test/fixtures/pacing-rules.json`: `parameters` (both copies check their constants), `rates`,
`forecast`, `solve`, `fixed`, `headline`. Forecast values are compared to within 1e−9.
