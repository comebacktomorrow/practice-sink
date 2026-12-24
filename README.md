# practice-sink

WaniKani tells you that an answer was wrong, but not what you typed or what you mixed it up with. This is a small
server, for your own network, that keeps every answer from a
[Tsurukame fork](https://github.com/comebacktomorrow/tsurukame) and shows you where your mistakes come from.

It's optional. The app works without it, and never waits for it. If all you want is a backup, the app can use iCloud
instead.

This is a personal project, not made or endorsed by WaniKani.

![The landscape: a map of WaniKani items grouped by meaning, with last week's wrong answers glowing on it and a list of what to fix now](docs/images/landscape.jpg)

*The landscape, with a made-up learner. Each dot is an item, placed near others with a similar meaning. The glow and
arrows show last week's wrong answers, and what each was taken for.*

## What it does

**It shows your mistakes on a map.** The landscape puts everything you've learnt on a map by meaning, by shape or by
all kinds of link, so you can see where mistakes gather. It helps you:

- find the items that are failing now, and the ones starting to slip;
- see which items you mix up, how often, and in which direction;
- play your history back over time.

**It shows one item in detail:** what it looks, sounds and means like, every review since its lesson, and what you
answered instead.

![One item in the landscape: lines to the kanji that look, sound or mean like 持, a wheel of its neighbours and a timeline of its reviews](docs/images/landscape-item.jpg)

**It explains wrong answers.** It splits a wrong reading along the word's kanji to find the one that went wrong. It also
works out whether a wrong meaning belongs to another item, is a typo or is just close.

**It keeps your history safe.** A new phone can download everything the old one sent. The sink's own data folder still
needs backing up; nothing here does that for you.

## How to use it

### What you need

- A computer that is on when you review, with Docker Compose and openssl. A small home server is enough.
- The [Tsurukame fork](https://github.com/comebacktomorrow/tsurukame) on your iPhone.
- For the landscape and the explanations, a terrain file: a private map of WaniKani's items that you build with
  [kanji-terrain](https://github.com/comebacktomorrow/kanji-terrain) and your own WaniKani account. The landscape also
  needs its optional maps. Without a terrain file, the sink still records answers and prints reports.

### Set it up

1. **Copy this repository to the server** and run `bin/setup` there, with your own addresses:

   ```sh
   bin/setup --data /srv/sink --host sink.example.lan --bind 192.0.2.20 \
             --tz Australia/Brisbane --terrain terrain-v1-….sqlite
   ```

   `--bind` is the server's own address on your network, and `--tz` decides when your day starts. Leave out
   `--terrain` if you don't have one yet. This makes a certificate, builds and tests the containers, downloads the
   terrain's language model (about 2.2 GB, once) and starts the sink.

2. **Set a password.** Open `https://<host>:8787/admin` within an hour. Your browser will warn you about the
   certificate, because the server made it itself.

3. **Add your phone.** Choose **Add device**, then scan the QR code with the iPhone's camera. From then on the app sends
   its answers after each session.

4. **Add a WaniKani token** on the same page. Make a new one with every permission unticked. It lets the sink see which
   items you've learnt.

5. **Open the landscape** at `https://<host>:8787/admin/landscape`. It's designed for a large window on a computer.

To update the sink, copy the new version over and run `bin/setup` again. It keeps your settings and data.

### Everyday commands

On the server:

| Command | What it shows |
|---|---|
| `docker compose run --rm sink status` | what the sink holds |
| `docker compose run --rm sink report wrong` | what you got wrong most this month |
| `docker compose run --rm sink report readings` | every wrong reading, split by kanji |
| `docker compose run --rm sink report causes` | mistakes that keep repeating, and habits across words |
| `docker compose run --rm sink report lessons` | how each item went after its lesson |

The top of [`src/cli.js`](src/cli.js) lists the rest. Some of them check the app's own rules or run the author's
experiments.

**From another computer:** `bin/deploy` sends a new version, `bin/sink` runs a command, and `bin/pull` copies the
database for you to explore. They work over SSH, and [`bin/remote.sh`](bin/remote.sh) says where to put your server's
details.

### Make the app's data file, without a sink

The app can carry the terrain's data itself. This needs only Node 22 or later, on the computer that builds the app:

```sh
npm ci
node src/cli.js phone-data terrain-v1-….sqlite meaning-bundle.sqlite
```

Put the file, about 70 MB, in the app's `ios/PackedData/` folder. It's made from WaniKani's content, so keep it to
yourself.

## How it works

```
Tsurukame fork ──answers──▶ receiver ──▶ event log ──▶ daily counts ──▶ landscape and reports
                                ▲                                            ▲
                      WaniKani (what you've learnt)              terrain file (how items relate)
```

- **Nothing is rewritten.** Every answer is stored as it arrived. The counts are worked out from that log and can be
  rebuilt at any time.
- **Sending twice is harmless.** Each answer has its own id, so the phone can always send again.
- **The app and the sink check each other.** Both work out the same labels from the same written rules, and the sink
  reports any difference.
- **It stays on your network.** It listens on the one address you give it. Each phone has its own token, which you can
  revoke, and accepts only your sink's certificate. The only outside service the running sink contacts is WaniKani.

| To read about | See |
|---|---|
| the parts, and how they fit together | [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) |
| every kind of mistake it looks for | [TAXONOMY.md](docs/specifications/TAXONOMY.md) |
| how a wrong reading is explained | [KANA-DIFF.md](docs/specifications/KANA-DIFF.md), [READING-SPLIT.md](docs/specifications/READING-SPLIT.md) |
| how failing items are found | [LEECH-RULES.md](docs/specifications/LEECH-RULES.md) |
| reading the sink from another program | [READ-API.md](docs/specifications/READ-API.md) |

**About the comments.** Code and specifications mention private notes such as `BRIEF.md` and `PLAN.md`, and decisions
numbered D1 onwards. You don't need them. Real answers and study results from the author, David, are quoted as examples.

**Custody** is an experiment on the author's own reviews. It needs a private list to run, and is off without one.

## Contributing

Run the tests with `npm test`. A test makes its temporary folders with `tempDir` from `test/tmp.js`, which removes them
when the run ends.

Nothing of WaniKani's goes in this repository, tests included: no item ids, levels, meanings or links. Test items are
made up, with ids from 20010. `.githooks/check-public.py` looks for private things in every commit before it is pushed.
It needs a private list to compare against; the file says how to set one up.

## Licence

The code is under the Apache License 2.0 ([LICENSE](LICENSE)), copyright 2026 comebacktomorrow. Your sink's data is
yours. A terrain file isn't covered, because it is made from WaniKani's content.
