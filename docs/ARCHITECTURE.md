# Architecture

How the parts fit together, and the rules that keep them simple.

## The parts

| Part | What it is | Where it runs |
|---|---|---|
| **[Tsurukame fork](https://github.com/comebacktomorrow/tsurukame)** | The review app. It records every answer and labels mistakes itself. | iPhone |
| **practice-sink** (this repository) | One log of every answer, the analysis over it, and the web pages. | a home server, in Docker |
| **[kanji-terrain](https://github.com/comebacktomorrow/kanji-terrain)** | A fixed description of how WaniKani's items relate. It holds no answers. | built on your computer, then copied to the sink or packed into the app |
| **Sumi** (private) | A handwriting app. It sends its writing here and reads back what to practise. | iPad |

In short, **the sink is what happened, and the terrain is how things relate.**

You'll see Sumi in the code: the writing page, `vendor/sumi-judge/` and the `/v1/feed/sumi` address are for it. They
stay empty and out of the way if you don't use it.

## Rules it follows

- **Every app works with no server.** Each keeps its own log. The sink gets a copy, and no review ever waits for it.
- **One log for every app.** Each event has an id made by the app, a time, a device, a `producer` and a `kind`, so logs
  from different apps can be joined.
- **Reading and writing are scored apart.** Recognising a kanji and writing it from memory are different skills. A
  mistake in one can suggest what to practise in the other, but never changes its score.
- **The terrain is only read.** It can be rebuilt or replaced at any time without touching your history.
- **Shared rules have shared tests.** Where the app and the sink both work something out, a written specification and
  one set of hand-checked cases hold them to the same answer. Those cases are never regenerated from the code.

## Inside the sink

### Three containers

| Container | What it does | Network |
|---|---|---|
| `receiver` | takes answers from phones, serves the web pages, and asks WaniKani what you've learnt | your network, on the one address you chose |
| `labels` | runs the terrain's language model, for wrong meanings the phone can't settle | only the receiver can reach it |
| `sink` | runs one command, such as a report, and stops | none |

### Layers of data

| Layer | What it holds | Rule |
|---|---|---|
| **Event log** | every event as it arrived, and every imported file | only ever added to |
| **Reference** | WaniKani's item list, what you've learnt, and your lifetime counts | fetched again when it changes; no mnemonics or other WaniKani writing |
| **Counts** | per-day totals and one record per wrong answer | worked out from the log, and rebuilt when the rules change |
| **Analysis** | reports, the landscape's statistics, repeating patterns | reads the layers below and changes nothing in them |

Pages and reports read the counts, not the log, so they stay quick as the log grows.

### The web pages

The landscape is plain JavaScript modules with no build step and no outside libraries. The heavier statistics run in
worker threads beside the receiver, so they never hold up a phone. They are saved in `landscape/` in the data folder,
and can be deleted safely.

### Addresses for other programs

Everything that leaves the sink goes through the [read API](specifications/READ-API.md). A token can either send or read.
The app's own requests, such as labels and restoring its history, use a sending token.

## Where to look in the code

| File | What it does |
|---|---|
| `src/cli.js` | every command, and starting the server |
| `src/serve.js`, `src/admin.js` | the receiver and the admin page |
| `src/db.js`, `src/ingest.js`, `src/rollups.js` | the tables, importing, and the counts |
| `src/kanadiff.js`, `src/readingsplit.js` | explaining a wrong reading |
| `src/leechrules.js` | which items are failing |
| `src/landscape*.js`, `web/landscape/` | the landscape |
| `src/readapi.js` | what other programs can read |
| `embedder/` | the labels container |
