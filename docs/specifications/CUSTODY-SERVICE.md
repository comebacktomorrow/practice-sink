# The custody service (S2)

Build step S2 of japanese-apps docs/CUSTODY-STACKS-QUESTIONS.md
(D55 to D66). Code: `src/custody.js`; tests: `test/custody.test.js`. The rules it applies are the
shared `leech_rules_v1` ([LEECH-RULES.md](LEECH-RULES.md)); the test it runs is
[CUSTODY-RELEASE-TEST](../proposals/custody-release/) with D24, D25 and D35.

## What it does

After every import, and when the receiver starts, `custodyPass` reads the events it has not yet seen
and, one event per transaction:

1. **Pairs reviews.** An `encounter` and its `encounter-result` (either may arrive first) make one
   ordinary review. Lessons and rejected submissions are not reviews. The stage after and
   `available_at` come from the result's `after`, so the WaniKani sync needs no change.
2. **Recomputes the phone's rules** (D54). The review folds into the item's trough; `missTrack`
   decides the track the miss starts (custody's trigger before D26's first failure), with D26's
   hashed arm and reinforcement window. A phone `plan-item` that differs, or a review in the Fallen
   stack of an item that isn't fallen, is written to `rules_disagreement`. The sink never corrects
   the phone.
3. **Enters the custody test.** A passed item landing at Apprentice 1 or 2 is a trigger. It enters
   once, from the switch's start day, until 300 entries or 78 weeks. Its arm is the next slot of
   its stratum (kanji or other) in the pinned allocation list (sha256 `1d51bb7f…c7da`, checked on
   every read), unless it is linked to an entered item, in which case it inherits the earliest such
   item's arm. Links: terrain `v1-d4fadf3eea74` relations (visually_similar, twin, shape_neighbour
   at rank 3 or closer) and unforgiven exact-match confusions recorded on or before the fall's day.
   Every trigger is kept in `custody_trigger` with why it did or didn't enter. A custody-arm entry
   gets a sink-made plan.
4. **Catches falls the phone didn't capture.** The assignment sync records a passed item whose
   stage drops to 1 or 2 in `stage_drop`, with WaniKani's meaning and reading wrong-answer counts
   from just before that sync. If a captured review landed at the same stage, the drop is
   `explained` and nothing more happens. Otherwise the side comes from which count has gone up.
   If neither has, the drop waits up to 7 days for the phone's review or the statistics to catch
   up (Dave, 2026-12-06). If nothing moves by then it is logged and skipped (`skipped, sides unknown`):
   with stages and counts in the same sync, that is almost never a failed review (Dave, 2026-12-06).
   The fall is dated by the statistic's own update time when the counts moved, else by the sync,
   so a fall before the start day stays before it. A burned item brought back is not a fall. A
   drop that doesn't enter says why (`not entered: switch off`, and so on).
5. **Runs custody's clock.** `plan-outcome` events with outcome `done` count as sessions (3, at
   least 2 days apart; one too early is flagged and not counted). Release is 2 days after the third
   session; lapse is 14 session days with nothing worked. Ends go to `custody_end`.

Any other failure on an event or a drop (a bug, or a malformed line) never stops custody: the row
is set aside in `custody_fault`, the pass moves on, and `sink custody status` shows the count and
the last fault. A session done early still counts as worked for the lapse, though not for the clock.

If the pinned terrain file is missing, the pass stops before the first entry it would make and
carries on in order once the file is there; nothing is skipped.

## Tables

The custody tables (`review_half`, `item_trough`, `miss_track`, `custody_trigger`,
`custody_entry`, `plan_record`, `plan_outcome_record`, `custody_end`, `custody_review`,
`stage_drop`, `rules_disagreement`, `custody_fault`) are decisions, not Layer 1. They are written once, in arrival
order, and never rebuilt: an arm must never move. So there is **no schema bump** (still 10) and the
rollup rebuild leaves them alone. Watermark in `meta`: `custody_rowid` (events); stage drops carry their own `settled`. Other keys: `custody_on_from`, `custody_bound_at` (first entry), `custody_closed_at`.

## The switch

`sink custody on 2027-01-11` sets the start day. Any day before 2027-01-11 is refused (D55), and the
day can't be changed once the first item has entered. Until it is set, triggers are recorded as
`switch off` and nothing enters. `sink custody status` prints counts; `sink custody pass` runs a pass.

## `GET /v1/plan` (push token, D61)

```json
{ "rules_version": "leech_rules_v1", "generated_at": "…", "custody_on_from": "2027-01-11",
  "bound": true, "entry_closed": false,
  "plans": [ { "plan_id": "…", "subject_id": 104, "track": "custody", "entered_at": "…",
               "axes": ["meaning"], "landed_stage": 2, "sessions_done": 1, "sessions": ["…"],
               "next_session_from": "…", "release_at": null, "hold": true, "status": "open",
               "ended_at": null, "idle_session_days": 0 } ] }
```

Only custody-arm items, in queue order (a cluster's first entry, then entry number). Plans that
ended more than 14 days ago are left out. `status` is `open`, `releasing`, `released` or `lapsed`.
503 if the receiver was started without plans. A read token, or none, gets 401.

## Not shown, by design (D35 A8)

The phone never sees a control item. Neither the plan route nor `custody status` breaks anything
down by arm; analysis by arm waits for the test's readout.

## Reports (S3)

Code: `src/custodyreport.js`; tests: `test/custodyreport.test.js`. For the operator, from the
command line; nothing here is served, to the phone or anyone else. Add `--json` for the raw counts.

**`sink report custody`: is the test running as registered?** Any day; run it weekly, because
reviews done outside the app are only seen while the item is still held.

- **Sessions missed.** A session is missed on a day that had a review session in the fork, after the
  day it opened, and ended with it still undone. The opening day never counts, since the session may
  have opened after that day's reviews. Today doesn't count until it is over. With it: sessions done
  and how long after opening, sessions too early to count, sessions opened and not finished, typed
  tries per side, escalations, and each open session with its idle days out of the 14 before a lapse.
- **Holds.** Ordinary reviews of a held item, before the sink had made the hold (they stand, §4) and
  after it, and held items whose WaniKani statistics moved with no review from the phone.
- **Recovery's setting** (CUSTODY-RELEASE-TEST §8, 2026-12-21): the dates with Recovery off, the
  dates it was on but not In Reviews, and days with reviews but no setting logged, from binding until
  entry has closed and nothing is held. Also the grading settings (§5) and any change, with its date.
- **Wrong options** shown, and how many had their own review due within 2 days (should be 0).
- **By week:** entries, sessions, missed days, releases, lapses, lessons and ordinary reviews (§6, pace).

**`sink report stacks [--since day]`:** reviews by the stack that showed them, misses by track, what
became of D26's reinforcement and its real gap, and phone and sink disagreements.

**`sink report custody --by-arm`: the readout's counts** (§8, 2026-12-21, items 2 and 4). Per arm:
how often its items were shown as a wrong option before their outcome reviews, split at the first
Guru 1 review, and their practice answers by where they came from. The window runs from entry to
whatever settled the item's primary outcome. **Refused until the analysis date**, 10 weeks after
entry closes.

What stays out until then (D35 A8): any count by arm, any control item's name, and any pass rate by
stack, because with custody's reviews held the Fallen stack is mostly the control arm. Practice on
entered items is therefore shown for both arms together.
