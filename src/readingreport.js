// `report readings`: the reading split (READING-SPLIT.md) over every wrong reading answer the sink
// holds, counted by what it found. It says how much of the reading axis the terrain explains.
//
// A deliberate job over Layer 0 ("a new detector run over old data", BRIEF.md §4), never a routine
// read: nothing user-facing calls it, and it keeps nothing. It needs the terrain file, which lives
// on the same dataset (terrain/terrain.sqlite), and takes as learnt what `import-learnt` recorded
// from a cache, plus every subject the sink saw answered up to each answer.

import { ANSWER_KINDS_SQL, asAnswer } from './answers.js';
import { normalise } from './kanadiff.js';
import { SPLIT_VERSION, splitLabel } from './readingsplit.js';
import { answerContext } from './rollups.js';

/** Which of §4's labels an answer got, as the report counts them. */
function tierOf(label) {
  if (label.class === 'R12') return 'sourced';
  if (label.class === 'split') return label.sourced ? 'sourced' : 'shape';
  if (label.class === 'R15' || label.class === 'R9') return label.sourced ? 'sourced' : 'unrelated';
  return 'nothing';
}

/** The row a label is counted under: its class, and for a whole answer its relation. */
function kindOf(label) {
  if (label.whole && (label.class === 'R15' || label.class === 'R9')) return `${label.class} ${label.whole.relation}`;
  if (label.class === 'split') return label.sourced ? 'split, a source named' : 'split, shapes only';
  return label.class;
}

export function readingReport(db, terrain, { since = '0000-00-00', tz }) {
  const learntRef = db.prepare('SELECT subject_id FROM learnt_ref').pluck().all();
  const answers = db
    .prepare(`SELECT ts, line FROM events WHERE ${ANSWER_KINDS_SQL} ORDER BY ts, id`)
    .all()
    .map((r) => asAnswer(JSON.parse(r.line)))
    .filter(Boolean);
  const overridden = new Set(db
    // B7: marked correct, or (since fork 4d7c3a1) a Typo forgiven by a correct retype.
    .prepare("SELECT json_extract(line, '$.attempt_id') FROM events WHERE kind = 'override' AND json_extract(line, '$.how') IN ('mark_correct', 'typo_retyped')")
    .pluck()
    .all());
  const characters = new Map(db.prepare('SELECT id, characters FROM subject_ref').all().map((r) => [r.id, r.characters]));
  const day = (ts) => new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' })
    .format(new Date(ts));

  const learnt = new Set(learntRef);
  const out = {
    version: SPLIT_VERSION, terrain: terrain.version, since, learntFromCache: learntRef.length,
    wrong: 0, practiceKana: 0, markedCorrect: 0, oneKana: [], labelled: [],
  };
  for (const a of answers) {
    // Everything answered so far counts as learnt, whatever came of it.
    if (a.subject_id) learnt.add(a.subject_id);
    if (a.axis !== 'reading' || a.checker_result !== 'incorrect' || day(a.ts) < since) continue;
    out.wrong += 1;
    if (!a.subject_id) { out.practiceKana += 1; continue; }
    if (overridden.has(a.id)) { out.markedCorrect += 1; continue; }
    const label = splitLabel(terrain, { asked: a.subject_id, typed: a.submitted_text ?? '', learnt: [...learnt] });
    if (!label) continue;
    const row = {
      day: day(a.ts), context: answerContext(a), subject: a.subject_id,
      characters: characters.get(a.subject_id) ?? terrain.subject(a.subject_id)?.characters ?? String(a.subject_id),
      typed: a.submitted_text, label,
    };
    if ([...normalise(a.submitted_text ?? '')].length === 1) out.oneKana.push(row);
    else out.labelled.push(row);
  }

  const count = (rows, key) => {
    const m = new Map();
    for (const r of rows) m.set(key(r), (m.get(key(r)) ?? 0) + 1);
    return [...m].sort((x, y) => y[1] - x[1] || String(x[0]).localeCompare(String(y[0])));
  };
  const rows = out.labelled;
  out.tiers = Object.fromEntries(['sourced', 'shape', 'unrelated', 'nothing']
    .map((t) => [t, rows.filter((r) => tierOf(r.label) === t).length]));
  out.kinds = count(rows, (r) => kindOf(r.label));
  out.clean = rows.filter((r) => r.context === 'normal').length;
  out.lessonQuiz = rows.filter((r) => r.context.startsWith('lesson_quiz')).length;
  // Every kanji that went wrong inside a split, by what it was.
  const pieces = rows.flatMap((r) => (r.label.pieces ?? []).filter((p) => p.source !== 'right'));
  out.pieces = count(pieces, (p) => (p.class ? `${p.source} ${p.class}` : p.source));
  out.piecesWrong = pieces.length;
  out.piecesNone = pieces.filter((p) => p.source === 'none').length;
  return out;
}
