// A second opinion on a batch's wrong answers (CHECKING.md §3.7): a language model on the Mac is
// shown the evidence for each wrong answer David accounted with an item, and asked which item it
// was; the check lists only where it names a different item. Agreed with David 2026-09-30, after
// the account-prediction test (docs/proposals/SECOND-OPINION.md); its disagreements found a mis-tap
// (空き家 "landlord" accounted 空気, meant 大家) and a possible M6 (非 "crime", the radical's name).
// The review of 2026-11-15 restated the test: over all 76 answers the model and labels v3 tie at
// 64 (44 distinct cases), and fresh batches scored 66% to 76%. What justifies the check is the
// corrections, and the rule audit (ruleaudit.js) finds those it found with thinking off. So it is on
// trial for three batches beside the rule, with readings reported apart (japanese-apps D32, D33;
// `report` below).
//
// Split in two because of where things live:
// - `opinionPackets` runs in the sink (`report opinion-packets`), where the events and the terrain
//   are. It prints the evidence and, apart from it, the accounts.
// - `promptFor`, `parseChoice` and `disagreements` run on the Mac (bin/second-opinion), where the
//   model is. The model never sees an account: `promptFor` reads only a packet, and a packet has
//   no field an account could hide in (tested).
//
// Items only. Near Miss and Forgot stay David's: offered them, the model called every Forgot a
// near miss (round 2: 16 of 20), because what separates them is in his head, not in the answer.

const KIND = { vocabulary: 'word', kana_vocabulary: 'word', kanji: 'kanji', radical: 'radical' };
/** The relations shown with each candidate, strongest first, per axis; also the order candidates are taken in. */
const RELATIONS = {
  meaning: ['transitivity_pair', 'twin', 'close_meaning', 'shared_meaning', 'near_synonym', 'visually_similar',
    'shared_kanji', 'has_component'],
  reading: ['twin', 'visually_similar', 'shape_neighbour', 'shared_reading', 'shared_kanji', 'has_component',
    'phonetic_series', 'transitivity_pair'],
};
const MAX_CANDIDATES = 10;
/** At most this many English matches found by correcting spelling or adding/dropping "to" (LABELS-V4.md §2.2). */
const MAX_LOOSE = 3;

/** The checker's typo tolerance on an accepted meaning (embedder/labels.py `tolerance`). */
const tolerance = (n) => (n <= 3 ? 0 : n <= 5 ? 1 : n <= 7 ? 2 : 2 + Math.floor(n / 7));

/** Edit distance with adjacent transposition, as the checker counts. */
function osa(a, b) {
  const rows = [Array.from({ length: b.length + 1 }, (_, j) => j)];
  for (let i = 1; i <= a.length; i += 1) {
    const row = [i];
    for (let j = 1; j <= b.length; j += 1) {
      row[j] = Math.min(rows[i - 1][j] + 1, row[j - 1] + 1, rows[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) row[j] = Math.min(row[j], rows[i - 2][j - 2] + 1);
    }
    rows.push(row);
  }
  return rows[a.length][b.length];
}
const KEYS = 'ABCDEFGHIJ';

const norm = (text) => String(text).trim().toLowerCase().replace(/\s+/g, ' ');

/** A seeded shuffle, so a packet's candidate order is fixed by its attempt id and not by any ranking. */
function shuffled(items, seed) {
  let h = 2166136261;
  for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0;
  const out = [...items];
  for (let i = out.length - 1; i > 0; i -= 1) {
    h = Math.imul(h ^ (h >>> 15), 2246822519) >>> 0;
    const j = h % (i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/**
 * The evidence for every wrong answer in [since, until] that David accounted with an item, and his
 * accounts apart from it. `terrain` is the Terrain from readingsplit.js (its `db` is read).
 */
export function opinionPackets(db, terrain, { since, until = '9999' }) {
  const t = terrain.db;
  const subject = t.prepare('SELECT id, type, characters FROM subject WHERE id = ?');
  const meaningsOf = t.prepare('SELECT meaning FROM subject_meaning WHERE subject = ? AND accepted = 1 ORDER BY position').pluck();
  const readingsOf = t.prepare('SELECT hiragana FROM subject_reading WHERE subject = ? AND accepted = 1 ORDER BY position').pluck();
  const byMeaning = t.prepare('SELECT DISTINCT subject FROM subject_meaning WHERE accepted = 1 AND lower(meaning) = ?').pluck();
  const allMeanings = t.prepare('SELECT DISTINCT subject, lower(meaning) AS meaning FROM subject_meaning WHERE accepted = 1').all();
  const byReading = t.prepare('SELECT DISTINCT subject FROM subject_reading WHERE accepted = 1 AND hiragana = ?').pluck();
  const related = t.prepare(`SELECT b AS other, type FROM relation WHERE a = ? UNION ALL SELECT a AS other, type FROM relation WHERE b = ?`);
  const started = new Map(db.prepare('SELECT subject_id, substr(started_at, 1, 10) AS day FROM learnt_ref').all()
    .map((r) => [r.subject_id, r.day]));

  const describe = (id, axis) => {
    const s = subject.get(id);
    const head = `${s?.characters ?? '?'} (${KIND[s?.type] ?? s?.type ?? '?'})`;
    const means = meaningsOf.all(id);
    const reads = readingsOf.all(id);
    return axis === 'reading' && reads.length
      ? `${head}: read ${reads.slice(0, 4).join(', ')}; means ${means.slice(0, 2).join(', ')}`
      : `${head}: ${means.slice(0, 4).join(', ')}`;
  };

  const rows = db.prepare(
    `SELECT w.attempt_id, w.day, w.subject_id, w.axis, w.text, e.ts
       FROM wrong_answer w JOIN events e ON e.id = w.attempt_id
      WHERE e.ts >= ? AND e.ts <= ? ORDER BY e.ts`,
  ).all(since, until);
  const accountsOf = db.prepare('SELECT kind, chosen, label_text, label_source FROM account WHERE attempt_id = ? ORDER BY ts, event_id');

  const packets = [];
  const accounts = {};
  for (const w of rows) {
    const all = accountsOf.all(w.attempt_id).map((a) => ({ ...a, chosen: JSON.parse(a.chosen) }));
    // The in-review account if there is one; otherwise the reflection.
    const first = all.find((a) => a.kind === 'annotation') ?? all[0];
    if (!first || first.chosen.length === 0 || [...w.text].length <= 1) continue;
    const learnt = (id) => id !== w.subject_id && started.has(id) && started.get(id) <= w.day;
    const order = RELATIONS[w.axis] ?? RELATIONS.meaning;
    const exact = (w.axis === 'reading' ? byReading.all(w.text) : byMeaning.all(norm(w.text))).filter(learnt);
    const links = new Map();
    for (const r of related.all(w.subject_id, w.subject_id)) {
      if (!order.includes(r.type) || !learnt(r.other)) continue;
      links.set(r.other, [...(links.get(r.other) ?? []), r.type]);
    }
    const rank = (id) => Math.min(...links.get(id).map((type) => order.indexOf(type)));
    const near = [...links.keys()].sort((x, y) => rank(x) - rank(y) || x - y);
    // The English with its spelling corrected, or as a verb for a noun and back ("fight" / "to
    // fight"): after the exact matches, before the related items, nearest first.
    const loose = [];
    if (w.axis === 'meaning') {
      const typed = norm(w.text);
      const other = typed.startsWith('to ') ? typed.slice(3) : `to ${typed}`;
      for (const m of allMeanings) {
        if (!learnt(m.subject) || exact.includes(m.subject)) continue;
        const tol = tolerance(m.meaning.length);
        const d = m.meaning === other ? 0
          : tol > 0 && Math.abs(m.meaning.length - typed.length) <= tol ? osa(typed, m.meaning) : Infinity;
        if (d <= tol && m.meaning !== typed) loose.push({ id: m.subject, d });
      }
      loose.sort((x, y) => x.d - y.d || (links.has(x.id) ? rank(x.id) : 99) - (links.has(y.id) ? rank(y.id) : 99) || x.id - y.id);
    }
    const chosen = [...new Set([...exact, ...[...new Set(loose.map((l) => l.id))].slice(0, MAX_LOOSE), ...near])]
      .slice(0, MAX_CANDIDATES);
    const candidates = shuffled(chosen, w.attempt_id).map((id, i) => ({
      key: KEYS[i], subject: id,
      text: describe(id, w.axis) + (links.has(id) ? `; ${[...new Set(links.get(id))].sort().join(', ')}` : ''),
    }));
    packets.push({ id: w.attempt_id, ts: w.ts, axis: w.axis, asked: describe(w.subject_id, w.axis), typed: w.text,
      candidates });
    const label = all.find((a) => a.label_text);
    accounts[w.attempt_id] = {
      named: first.chosen, names: first.chosen.map((id) => subject.get(id)?.characters ?? `#${id}`),
      label: label ? `${label.label_text} [${label.label_source}]` : null,
    };
  }
  return { since, until, terrain: terrain.version, packets, accounts };
}

export const SYSTEM = (axis) =>
  "You help analyse a Japanese learner's mistakes in WaniKani reviews. The learner was shown an item "
  + `and asked for its ${axis === 'reading' ? 'reading (in kana)' : 'English meaning'}, and typed a wrong `
  + 'answer. Decide which ONE of the candidate items the learner was most likely thinking of: whose '
  + `${axis === 'reading' ? 'reading' : 'meaning'} they gave, or which item they confused the asked item with. `
  + "Consider the answer's form, the English, and how the items are related (shared kanji, a verb's "
  + 'transitive/intransitive partner, look-alikes, shared readings). Reply with JSON only: {"choice": "<candidate key>"}';

/** The model's messages for one packet. Reads nothing but the packet. */
export function promptFor(packet) {
  const user = `Asked item: ${packet.asked}\nThe learner typed: ${packet.typed}\n\nCandidates:\n`
    + packet.candidates.map((c) => `${c.key}: ${c.text}`).join('\n');
  return [{ role: 'system', content: SYSTEM(packet.axis) }, { role: 'user', content: user }];
}

/** The subject the model chose, from its reply; null when it named no candidate. */
export function parseChoice(text, packet) {
  const m = /"choice"\s*:\s*"([A-J])"/.exec(text ?? '');
  return m ? packet.candidates.find((c) => c.key === m[1])?.subject ?? null : null;
}

/**
 * Where the model named a different item from David's account, compared by characters (the kanji
 * 罪 and the word 罪 are the same answer here, as in the test). `choices` maps attempt id to subject
 * id or null.
 */
export function disagreements({ packets, accounts }, choices, characters) {
  const out = { asked: packets.length, agree: 0, unanswered: 0, differ: [] };
  for (const p of packets) {
    const pick = choices[p.id];
    if (pick == null) {
      out.unanswered += 1;
      continue;
    }
    const a = accounts[p.id];
    if (a.names.includes(characters(pick))) {
      out.agree += 1;
      continue;
    }
    const inCandidates = a.named.some((id) => p.candidates.some((c) => c.subject === id));
    out.differ.push({ id: p.id, ts: p.ts, axis: p.axis, asked: p.asked, typed: p.typed, model: characters(pick),
      david: a.names, label: a.label, inCandidates });
  }
  return out;
}

/**
 * The check as it is reported since 2026-11-15 (japanese-apps D32, D33): `disagreements` for the
 * meaning axis and, apart, for the reading axis, whose prompt has never been scored items-only (its
 * disagreements are not in the meaning count); and the rule audit's flags (ruleaudit.js, carried in
 * the batch as `ruleFlags`, never in a packet) set beside them: which disagreements the rule flagged
 * too, and which flags the model did not differ on. `tally` is what BATCHES.md records for each of
 * the three batches that decide whether the model keeps running.
 */
export function report(batch, choices, characters) {
  const axis = (a) => disagreements({ packets: batch.packets.filter((p) => (p.axis === 'reading') === (a === 'reading')),
    accounts: batch.accounts }, choices, characters);
  const out = { meaning: axis('meaning'), reading: axis('reading') };
  const flags = batch.ruleFlags ?? null;
  const flagged = new Set((flags ?? []).map((f) => f.id));
  for (const d of [...out.meaning.differ, ...out.reading.differ]) d.ruleFlagged = flags ? flagged.has(d.id) : null;
  const differed = new Set([...out.meaning.differ, ...out.reading.differ].map((d) => d.id));
  out.rule = flags === null ? null : { flags, ruleOnly: flags.filter((f) => !differed.has(f.id)) };
  out.tally = {
    read: out.meaning.differ.length + out.reading.differ.length,
    meaning: out.meaning.differ.length,
    reading: out.reading.differ.length,
    flags: flags?.length ?? null,
    both: flags ? [...differed].filter((id) => flagged.has(id)).length : null,
  };
  return out;
}
