# The read API

The sink's only way out for another reader (ARCHITECTURE.md, "Addresses for other programs"; decided 2026-10-07,
SUMI-FEED.md). Payloads are built in `src/readapi.js`, as pure
functions over Layer 1, the reference tables and, where needed, the terrain. A new reader is a new
payload there, never a query of its own.

| Payload | Route | Token | Versioned |
|---|---|---|---|
| `sumi-feed` | `GET /v1/feed/sumi` | read | yes: version 2 |
| landscape `atlas`, `learner`, `stats`, `pair` | `GET /admin/landscape/data/…` | admin session | no: internal to the landscape, which ships with the sink |
| `kanji-swaps` | `GET /v1/kanji-swaps` | push (the phone) | yes: `kanji_swaps_v1` |
| `pacing` | `GET /v1/pacing` | push (the phone) | yes: `pacing_rules_v1` |
| `capture-history` | `GET /v1/events` | push (the phone), and only while the token page allows it | yes: version 1 |

**Tokens.** Each sink token has a scope: `push` (send events, ask for labels; every token made
before scopes is one) or `read` (the read API only). `GET /v1/ping` takes either. Read tokens are
made on the token page under *Readers*, shown once as `{ address, token, certificate }`, the file
the reader keeps as `secrets/sink-reader.json`.

**Versions.** A change a reader could notice (a field added, renamed, removed or redefined) is a
new version. Each versioned payload has golden vectors in `test/fixtures/`, checked by hand when
written and never regenerated from code; the reader's tests read the same file.

## `sumi-feed`, version 2

For Sumi's library: per kanji, what *selection* needs, and nothing that scores (Sumi's
practice-data.md §1a). Sumi builds its lists (leeches, recent mistakes, recently learnt) from it
under its own settings. Golden vectors: `test/fixtures/sumi-feed.json`.

Served with an `ETag`; `If-None-Match` answers 304. Recomputed when the last import, the last
WaniKani sync, the rollups' schema, the reference counts, the leech list, the terrain or the local day change.

```
{ api: "sumi-feed", version: 2,
  computed: ISO time, tz: the sink's zone, today: local day, horizon: 90,
  terrain: terrain version or null,
  leeches: null or { made: local day, released: local day or null,
    kanji: { <character>: { score, half } } },
  kanji: { <character>: Kanji } }
```

A kanji is in it when WaniKani says it was started, or it was answered wrong within the horizon,
or it is in a pair with one that was. Keyed by its characters (WaniKani's reference list, else the
terrain's).

| Field | Type | Meaning |
|---|---|---|
| `id` | integer | WaniKani subject id |
| `lv` | integer | WaniKani level |
| `st` | integer, optional | SRS stage now (0 lessons … 9 burned) |
| `learnt` | `YYYY-MM-DD`, optional | Local day it was started (its lessons); only for started kanji |
| `passed` | `YYYY-MM-DD`, optional | Local day it was first passed (guru); Sumi's "learnt" (its plan.md Phase 0) |
| `burned` | `true`, optional | Present only when true |
| `leech` | number, optional | The fork's leech score (`leech.js` `standardLeech`, 3 places); absent where it has none (no streak). Which kanji *count* as leeches is the reader's rule. |
| `wrong` | `[day, axis, context, count][]` | Each local day in the horizon with a wrong answer: `axis` `meaning` / `reading`, `context` `lesson` (a lesson quiz: first answer, retry or primed) or `review` (anything else). Forgiven answers (`mark_correct`, `typo_retyped`) left out. Newest first. |
| `pairs` | Pair[] | Newest first |

Pair: `{ id, c, t, ax, dir, by, days }`:
- `id`, `c`: the other subject's id and characters (`c` null for a radical with no characters);
- `t`: its type, `r` radical, `k` kanji, `w` word;
- `ax`: the axis it was seen on, `meaning` or `reading`; never promoted to the other;
- `dir`: `as` (this kanji was answered as the other) or `for` (the other was answered as this one);
- `by`: provenance, sorted: `acc` (the latest account of the answer named it) and/or `match` (the
  typed text is exactly its answer and it was learnt by that day; needs the terrain). No `match`
  when the latest account is Forgot or Near Miss with nothing chosen: a Forgot's text is a guess,
  and a Near Miss had the right item (2026-11-19, japanese-apps PAIR-SCREEN-SPEC §9);
- `days`: the local days, newest first, within the horizon.

**`leeches`** (new in version 2): the leeches Sumi teaches from, taken once with `sink leech-list make` and fixed from
then on (`src/leechlist.js`). It is null until then. A kanji is in it if, on the day it was made, it was passed, not
burned and scored 1 or more, at any stage. `score` is its score that day. `half` is `lead` (offered in Lessons first)
or `held` (not offered until `released` has a day). The `leech` field on a kanji still moves with WaniKani and is for
display.

**Never in it:** typed text, accounts, attempt, encounter or session ids, lifetime counts,
residuals, any blended difficulty, terrain neighbours. Terrain neighbours (shape, parts) are for a
later version, with Sumi's Phase 5.

## `sumi-tuning`, version 1

For Sumi's judge: the tuning made current on the writing page (`/admin/writing`, Tune the judge), which Sumi's server
fetches as it fetches the feed and serves to the iPad as `/_tuning` (japanese-apps docs/SUMI-JUDGE-ON-THE-SINK.md §2.4).
`GET /v1/tuning/sumi`, a read token, with an `ETag` (`If-None-Match` answers 304). Golden vectors:
`test/fixtures/sumi-tuning.json`.

```
{ api: "sumi-tuning", version: 1,
  tuning: null                                  // none current: Sumi judges with its shipped knobs
        | { id, name, note, at, madeCurrentAt,  // the kept tuning, and when it was made current
            judgeVersion,                       // the judge version it was made against
            knobs },                            // over Sumi's shipped TUNING: { trace|context|recall: {…}, floor, form: {…} }
  checks: null | { … } }                        // the tuning Sumi's CHECKS are judged under, the same shape (D29);
                                                // `madeCurrentAt` is when it was applied to checks
```

`knobs` holds only the knobs changed from the shipped ones, as `assess.js` `TUNING` names them, and `form`, the form
layer's limits as `form.js` `FORM_LIMITS` names them. A reader lays them over its own shipped values, knob by knob.

**`checks` (added 2026-11-16, D29: David, 2026-11-15, the judge review's recommendation 9).** A tuning made current
reaches Sumi's practice at its next fetch; checks keep the tuning they had until David applies one to them on the
writing page ("apply to checks"), because a change of what a check's pass means is a break in the evidence the memory
model reads. `checks: null` is Sumi's shipped knobs for checks. The key is new within version 1: a reader from before
it ignores it (checks then follow `tuning`, as they did), and a reader that knows it treats a payload *without* the key
as a sink from before it, where checks follow `tuning`. The store started checks under the tuning current when the
table arrived (`judge_tuning_checks`, seeded once). Vectors: `none`, `current` (one tuning for both), `apart` (a new
one current, checks still on the old) and `beforeChecks`.

## `sumi-writing`, version 1

For Sumi's library: one kanji's writing as the sink reads it, to show on the kanji's page (Dave, 2026-10-20). Sumi's
server fetches it when the page opens, with the reader token and the pin the feed uses, and keeps the last answer per
kanji. `GET /v1/writing/sumi?char=<one character>`, a read token, with an `ETag`.

```
{ api: "sumi-writing", version: 1, char,
  batch: null                                    // no writing with ink yet
       | { function, recipe, startedAt,          // the last batch (sheet) with ink
           grade: "close" | "fair" | "loose" | null, first,   // its fit and first-time share, as the writing page grades it
           writings: [{ ts, ink, fit }] },       // ink in the cell's units; fit lines it up (model ≈ ax·x + bx, ay·y + by)
  strength: { writings, grade, first },          // the same over every writing with ink (set-aside and rewrites left out)
  work: [{ kind, text }],                        // the first three things to work on, in the writing page's words
  workOver: "batch" | "all" | null }             // over the last batch, or every writing when it has too few
```

## `kanji-swaps`, `kanji_swaps_v1`

The learner's kanji swaps, for the phone's tile finder ("swapped before", japanese-apps "Post-review
card, batch 3", section C). Built in `src/swaps.js` from the captured answers and the terrain, with
an ETag; a push token, as the phone's labels are.

```
{ version: "kanji_swaps_v1", terrain: "v1-…" | null,
  swaps: [{ meant,            // the asked word's kanji that went wrong (subject id)
            given,            // the kanji given in its place (subject id)
            word,             // the asked word (subject id)
            via,              // how: a reading-split source (partner, looks_alike, near, same_meaning,
                              //   close_meaning, none, whole_word) or a pick's (swap, look_alike)
            source,           // split (from the typed reading) or named (the phone's chosen_part)
            day }] }          // the local day of the answer or the account, oldest first
```

Only swaps to another kanji that stand: a slip on the same kanji, a piece known by its kana alone,
and a split row a pick disagrees with are left out (`kanjiSwaps` keeps them, for the leech
diagnosis and for tuning the split). Readings, and picks on either axis. Never in the leech score,
custody, terrain-fit's registered rounds or kanji-terrain.

## `pacing`, `pacing_rules_v1`

The rates the lessons recommendation runs on, worked out from the sink's copy of the capture log,
for a phone whose own log is under 300 reviews in the 90-day window (japanese-apps
docs/LESSON-PACING.md, D67; rules and vectors in
[PACING-RULES.md](PACING-RULES.md)). Built in `src/pacing.js`, cached by day and import, with an
ETag; a push token.

```
{ version: "pacing_rules_v1", computed_at, window_days: 90,
  rates: { "1": { new, leech, other }, … "8": … },   // pass rate by stage and group
  delays: { apprentice: [[hours, share], …], guru_up: [[hours, share], …] },
  lesson_hour_utc: 0-23 | null,
  reviews_in_window }
```

## `capture-history`, version 1

A phone's own history, for a phone that has none: a new one, or one whose app was deleted (Dave,
2026-12-23). The phone's own log stays what History and Health read; this only fills it. Built in
`src/history.js`; golden vectors: `test/fixtures/capture-history.json`, which the fork's tests also run.

`GET /v1/events`, then `GET /v1/events?after=<next>` until `next` is null. Gzipped when asked.

```
{ api: "capture-history", version: 1,
  total,               // every event there is to restore
  next,                // the cursor for the next page, or null on the last; opaque
  lines: [string] }    // at most 1,000, each the event's stored line, exactly
```

- **What is in it.** Every event the fork sent, from any phone, oldest first by its own instant and
  then its id. Never Sumi's. An answer from before the trial shape comes back as the trial it was
  converted to (`from_legacy`), so its text differs from what an old phone still holds; the id is the
  same, and the phone keeps whichever it already has.
- **Who may ask.** It is everything ever typed, so a push token alone gets 403
  (`{ "error": "restore not allowed" }`). **Allow restore** beside the phone on the token page opens it
  for that one token for 24 hours. A read token, or none, gets 401.
- **Import history**, the tick on Add device, does it for a new phone by itself. The tick only notes the
  wish. The token's first `GET /v1/ping`, if it comes within the 10 minutes the code is shown, starts one
  hour's permission, which ends once the last page has gone out. The ping's `restore` says whether the
  phone may ask now; a phone that finds the field missing takes it as no. The pairing link's `history=1`
  is only for the phone's wording.
- **Not in it.** Anything the sink worked out itself. The phone gets custody's plans from `/v1/plan`
  as before, and the arm of an item is in neither (D35 A8). The one arm in the lines is
  `reinforce` on the phone's own `plan-item`, which it wrote.
- **Not logged.** The receiver logs counts only.
