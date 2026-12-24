// `report batch`: everything worth checking after one review batch, in one pass (CHECKING.md says
// what to look for in it and where to write down what was found).
//
// A deliberate job over Layer 0, like `report tiles`: whether WaniKani accepted each review, which
// build sent it and the notes typed into accounts are in the events and nowhere else. It keeps
// nothing. The history it sets the batch against (the residual share, repeats) comes from the
// Layer 2 reports as they are.
//
// A batch is a run of sessions with less than `gapMinutes` between one's last event and the
// next one's first; by default the latest such run.

import { labelCheck, residual } from './reports.js';
import { repeats, x1 } from './patterns.js';
import { tileReport } from './tilereport.js';
import { withAnswers } from './answers.js';
import { ruleAudit } from './ruleaudit.js';

/** Statuses of an `encounter-result` that mean WaniKani took the review. */
const ACCEPTED = new Set(['submitted', 'lesson_started']);
/** One character: usually a give-up (あ, "a"; TAXONOMY.md §11b), but a real one-mora reading too (罪 as ひ, 非's). */
const ONE_CHARACTER = 1;

function localDay(ts, tz) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' })
    .format(new Date(ts));
}

/** Sessions in time order: id, first and last event. */
function sessionSpans(db) {
  return db
    .prepare(
      `SELECT json_extract(line, '$.session_id') AS session_id, MIN(ts) AS start, MAX(ts) AS end
         FROM events WHERE json_extract(line, '$.session_id') IS NOT NULL
        GROUP BY session_id ORDER BY start`,
    )
    .all();
}

/** The latest batch's bounds, or null when nothing has arrived. */
export function latestBatch(db, { gapMinutes = 120 } = {}) {
  const spans = sessionSpans(db);
  if (spans.length === 0) return null;
  let i = spans.length - 1;
  while (i > 0 && Date.parse(spans[i].start) - Date.parse(spans[i - 1].end) < gapMinutes * 60_000) i -= 1;
  return { since: spans[i].start, until: spans.at(-1).end };
}

export function batchReport(db, { since, until = '9999', terrain = null, tz = 'Australia/Brisbane' }) {
  const rows = db
    .prepare('SELECT id, kind, ts, line FROM events WHERE ts >= ? AND ts <= ? ORDER BY ts, id')
    .all(since, until);
  // A trial from the fork is read as the answer it is (answers.js); the census of kinds below still
  // counts what was stored.
  const events = withAnswers(rows.map((r) => ({ ...JSON.parse(r.line), id: r.id, kind: r.kind, ts: r.ts })));
  // Two subjects can share characters (the kanji 罪 and the word 罪), so name the type then.
  const nameOf = db.prepare(
    `SELECT s.characters, s.type,
            (SELECT COUNT(*) FROM subject_ref o WHERE o.characters = s.characters) > 1 AS shared
       FROM subject_ref s WHERE s.id = ?`,
  );
  const short = { kanji: 'kanji', vocabulary: 'word', kana_vocabulary: 'word', radical: 'radical' };
  const name = (id) => {
    const s = id ? nameOf.get(id) : null;
    if (!s?.characters) return `#${id}`;
    return s.shared ? `${s.characters} (${short[s.type] ?? s.type})` : s.characters;
  };
  const of = (kind) => events.filter((e) => e.kind === kind);
  const out = { since, until: events.at(-1)?.ts ?? since, kinds: {}, sessions: [], flags: [] };
  const flag = (what, detail) => out.flags.push({ what, detail });
  for (const r of rows) out.kinds[r.kind] = (out.kinds[r.kind] ?? 0) + 1;

  // 1. What arrived, and from which build.
  const bySession = new Map();
  for (const e of events.filter((x) => x.session_id)) {
    const s = bySession.get(e.session_id) ?? { session_id: e.session_id, start: e.ts, end: e.ts, answers: 0, wrong: 0 };
    s.end = e.ts;
    if (e.kind === 'answer') {
      s.answers += 1;
      if (e.checker_result === 'incorrect') s.wrong += 1;
    }
    if (e.kind === 'capture-state' && e.trigger === 'session_start') {
      Object.assign(s, { review_kind: e.review_kind, revision: e.fork_revision, practice: e.practice_session === true });
    }
    if (e.kind === 'observation' && e.scale_of === 'self_rated_sharpness') s.sharpness = `${e.scale}/${e.max}`;
    bySession.set(e.session_id, s);
  }
  out.sessions = [...bySession.values()];
  const before = db
    .prepare(
      `SELECT json_extract(line, '$.fork_revision') FROM events
        WHERE kind = 'capture-state' AND ts < ? ORDER BY ts DESC LIMIT 1`,
    )
    .pluck()
    .get(since);
  const revisions = [...new Set(out.sessions.map((s) => s.revision).filter(Boolean))];
  out.revisions = { before: before ?? null, now: revisions };
  for (const r of revisions) if (before && r !== before) flag('new build', `${before} -> ${r}: check the first events from it`);
  for (const s of out.sessions) if (!s.revision) flag('no session start', `session ${s.session_id} has no capture-state at its start`);

  // 2. Did WaniKani take every review? A refusal can lose the item on the phone (fork b595b7b).
  const results = of('encounter-result');
  out.results = {};
  for (const r of results) out.results[r.status] = (out.results[r.status] ?? 0) + 1;
  // A lesson is sometimes sent twice a fraction of a second apart (four times, 2026-09-25..29): the
  // first is taken and the second refused, so the refusal loses nothing.
  const taken = new Set(results.filter((x) => ACCEPTED.has(x.status)).map((r) => `${r.assignment_id} ${r.created_at}`));
  for (const r of results.filter((x) => !ACCEPTED.has(x.status))) {
    if (taken.has(`${r.assignment_id} ${r.created_at}`)) {
      flag('sent twice', `${name(r.subject_id)} (${r.subject_id}) at ${r.created_at}: taken once, the second send ${r.status}; nothing lost`);
    } else {
      flag(`review ${r.status}`, `${name(r.subject_id)} (${r.subject_id}) at ${r.created_at}: WaniKani did not take it`);
    }
  }
  const resulted = new Set(results.map((r) => `${r.assignment_id} ${r.created_at}`));
  const practice = new Set(out.sessions.filter((s) => s.practice).map((s) => s.session_id));
  for (const e of of('encounter').filter((x) => !practice.has(x.session_id))) {
    if (!resulted.has(`${e.assignment_id} ${e.created_at}`)) {
      flag('no result', `${name(e.subject_id)} (${e.subject_id}) finished at ${e.created_at} with no result yet (not sent, or still to arrive)`);
    }
  }

  // 3. Labels: the phone's against the sink's, and the learner's verdicts on them.
  const reflections = of('reflection');
  const check = labelCheck(db, { reflectionIds: reflections.map((r) => r.id), attemptIds: [] });
  out.labelCheck = check.counts;
  if (check.counts.disagree > 0) flag('label disagreement', `${check.counts.disagree}: run report labels`);

  // 4. Every wrong answer, with the account the learner gave for it.
  const accountsOf = db.prepare('SELECT * FROM account WHERE attempt_id = ? ORDER BY ts, event_id');
  const wrongOf = db.prepare('SELECT context, marked FROM wrong_answer WHERE attempt_id = ?');
  // Answers undone by an override: marked correct, or a Typo forgiven by a correct retype.
  const overrides = new Map(of('override').filter((o) => o.attempt_id).map((o) => [o.attempt_id, o.how]));
  const notes = new Map(events.filter((e) => typeof e.note === 'string' && e.note.trim()).map((e) => [e.id, e.note.trim()]));
  // Near Miss's weak kanji (fork 6024da7, LABELS-V4.md §4): not a confusion, so not in `chosen`.
  const weak = new Map(events.filter((e) => Array.isArray(e.weak_part)).map((e) => [e.id, e.weak_part]));
  out.wrong = [];
  for (const a of of('answer').filter((x) => x.checker_result === 'incorrect' && x.subject_id)) {
    const accounts = accountsOf.all(a.id);
    const said = accounts.map((c) => {
      const chosen = JSON.parse(c.chosen);
      return {
        kind: c.kind,
        said: chosen.length ? chosen.map((id) => (id === a.subject_id ? `${name(id)} (itself)` : name(id))).join(', ')
          : weak.has(c.event_id) ? `${c.route} (weak: ${weak.get(c.event_id).map(name).join(', ') || 'whole word'})` : c.route,
        label: c.label_text, source: c.label_source, verdict: c.verdict, note: notes.get(c.event_id) ?? null,
      };
    });
    const w = wrongOf.get(a.id);
    const typed = a.submitted_text ?? a.raw_text ?? '';
    out.wrong.push({
      ts: a.ts, subject_id: a.subject_id, characters: name(a.subject_id), axis: a.axis, typed,
      // `marked`: this attempt moved the SRS wrong count (CAPTURE.md §4); a pre-reveal retry did not.
      context: w?.context ?? a.context ?? null, counted: w?.marked === 1 && !overrides.has(a.id),
      overridden: overrides.get(a.id) ?? null, accounts: said,
    });
    if ([...typed].length <= ONE_CHARACTER) flag('one character', `${name(a.subject_id)} ${a.axis} "${typed}": a give-up, or a real one-mora answer?`);
    if (said.some((s) => s.said?.includes('(itself)'))) flag('chose itself', `${name(a.subject_id)} ${a.axis} "${typed}"`);
    for (const s of said) if (s.verdict === 'disagree') flag('label marked wrong', `${name(a.subject_id)} "${typed}": ${s.label ?? '(no text)'} [${s.source ?? '?'}]`);
    if (said.filter((s) => s.kind === 'reflection').length > 1) flag('two reflections', `${name(a.subject_id)} "${typed}": the latest counts`);
  }
  for (const o of of('override').filter((x) => x.how !== 'typo_retyped')) {
    flag('marked correct', `${name(o.subject_id)} ${o.axis} (${o.how ?? 'override'}): check the trail agrees it was a typo (TAXONOMY B7)`);
  }
  // Skips come in runs: an item skipped and skipped again comes straight back when little is left,
  // and each skip resets the whole item. A run is one decision, and David (2026-09-29) makes it to
  // think before answering: "a good signal that a memory is not strongly formed". So one line per
  // run, with how it ended (TAXONOMY B10 when right; B1 when it ends in nothing or a wrong answer).
  const bySubject = new Map();
  for (const a of of('answer').filter((x) => x.subject_id)) {
    const key = `${a.session_id} ${a.subject_id}`;
    bySubject.set(key, [...(bySubject.get(key) ?? []), a]);
  }
  out.deferred = [];
  for (const answers of bySubject.values()) {
    let run = null;
    const close = (after) => {
      const outcome = after.length === 0 ? 'not answered' : after.every((x) => x.is_correct === true) ? 'right' : 'wrong';
      out.deferred.push({ ...run, outcome });
      const secs = Math.round((Date.parse(run.last) - Date.parse(run.first)) / 1000);
      flag('deferred', `${name(run.subject_id)} skipped ${run.skips}× over ${secs} s, then ${outcome}`);
      run = null;
    };
    for (let i = 0; i < answers.length; i += 1) {
      const a = answers[i];
      if (a.skipped_via) {
        run ??= { subject_id: a.subject_id, first: a.ts, last: a.ts, skips: 0 };
        run.skips += 1;
        run.last = a.ts;
      } else if (run) {
        // The answers that finish the item after the run: up to its next skip, or the end.
        const next = answers.slice(i).findIndex((x) => x.skipped_via);
        close(answers.slice(i, next === -1 ? undefined : i + next).filter((x) => x.context !== 'retry'));
      }
    }
    if (run) close([]);
  }
  out.notes = [...notes.values()];

  // 5. Accounts in review: how items were named, and the residual share so far.
  const tiles = tileReport(db, terrain, { since });
  const windowAnnotations = of('annotation');
  out.accounts = {
    annotations: windowAnnotations.length,
    reflections: reflections.length,
    amendments: of('annotation-amend').length,
    routes: {},
  };
  for (const a of windowAnnotations) {
    const via = Array.isArray(a.chosen_via) && a.chosen_via[0] ? a.chosen_via[0] : null;
    const key = via ?? (Array.isArray(a.route) ? a.route.join('+') : a.route) ?? 'none';
    out.accounts.routes[key] = (out.accounts.routes[key] ?? 0) + 1;
  }
  out.residual = residual(db);
  out.searched = tiles.searchedPairs.filter((p) => p.ts <= out.until).map((p) => ({
    asked: name(p.asked), chosen: name(p.chosen), kind: p.kind, relations: p.relations,
    twoSteps: (p.twoSteps ?? []).map((h) => name(h.via)),
    contains: p.contains ? p.contains.map((c) => (c.how === 'twin' ? '= ' : '') + name(c.id)) : null,
  }));
  for (const p of out.searched) {
    if (terrain && p.relations.length === 0 && p.twoSteps.length === 0 && !p.contains) flag('no relation', `${p.asked} -> ${p.chosen}: T4b gate evidence`);
  }

  // 6. Patterns the batch touches: repeats seen again in it, and X1 in it.
  const day = localDay(since, tz);
  out.repeats = repeats(db).filter((g) => g.last >= day);
  out.x1 = terrain ? x1(db, terrain, { since: day }).found : null;

  // 7. The rule audit (D32, ruleaudit.js): an item account whose typed answer is exactly another
  // learnt item's, where the account names none of those items. Each is a question for David, like
  // a second-opinion disagreement.
  out.ruleAudit = null;
  if (terrain) {
    const audit = ruleAudit(db, terrain, { since, until, tz });
    out.ruleAudit = {
      checked: audit.checked,
      flags: audit.flags.map((f) => ({ ...f, characters: name(f.subject_id), named: f.named.map(name), owners: f.owners.map(name) })),
    };
    for (const f of out.ruleAudit.flags) {
      flag('rule audit', `${f.characters} ${f.axis} "${f.typed}": accounted ${f.named.join(', ')}, but it is exactly ${f.owners.join(', ')}'s answer`);
    }
  }
  return out;
}
