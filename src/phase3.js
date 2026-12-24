// Sumi's Phase 3 additions (japanese-apps docs/SUMI-PHASES-3-4-SPEC.md, B3.6 and B5): the fields a
// drawn `trial` gained, and the `sheet` event. Pure, like trial.js: event in, record out.
//
// The trial contract (trial.js, trial-contract.json) is not touched. These are the producer's own
// flat fields, which the contract already carries as written, so Layer 0 held them from the first
// day. What this file adds is the reading of them: a per-event record the sink can group by
// function, recipe and source, which is the part that cannot be recovered from a line that lacks
// the fields. `trial_day` is deliberately left as it was, so no number a reader already reads moves.
//
// Lenient on purpose. A value that is out of shape is stored as null (or, for `function`, as
// 'other'), never refused: the line is in Layer 0 whole either way. A sheet that breaks its shape
// is the exception, and is counted as unrolled so that a change in Sumi's format shows as a number.


/** What a sheet was for (spec B3.1). The last two are later work; the sink already accepts them. */
export const FUNCTIONS = ['introduce', 'practise', 'check', 'contrast', 'probe'];
export const SHEET_ENDS = ['finished', 'left'];

/** JSON with every object's keys sorted (rollups.js has the same; importing it would be a cycle). */
const canonicalJson = (value) => JSON.stringify(value, (_, v) => (isObject(v)
  ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, v[k]])) : v));

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const str = (v) => (typeof v === 'string' && v.length > 0 ? v : null);
const int = (v) => (Number.isInteger(v) ? v : null);
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const flag = (v) => (v === true ? 1 : 0);
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;

/** `function` as stored: a known one as written, anything else 'other', absent as null. */
const functionOf = (v) => (v === null || v === undefined ? null : FUNCTIONS.includes(v) ? v : 'other');

/** `source` as the trial carries it, and a sheet's: kind, group and seed, each null when absent. */
function sourceParts(source) {
  if (!isObject(source)) return { kind: null, group: null, seed: null };
  const seed = source.seed === undefined || source.seed === null ? null : canonicalJson(source.seed);
  return { kind: str(source.kind), group: str(source.group), seed };
}

/** `[{ tape, at }]` with the malformed entries dropped; null when the field is not a list. */
function hintList(v) {
  if (!Array.isArray(v)) return null;
  return v.filter((h) => isObject(h) && str(h.tape) && num(h.at) !== null).map((h) => ({ tape: h.tape, at: h.at }));
}

/** `[{ rep, fade }]` with the malformed entries dropped; null when the field is not a list. */
function visibleList(v) {
  if (!Array.isArray(v)) return null;
  return v.filter((w) => isObject(w) && int(w.rep) !== null && num(w.fade) !== null).map((w) => ({ rep: w.rep, fade: w.fade }));
}

/** Whether a trial carries Phase 3's context at all: Sumi's `function` or `recipe`. */
export const hasTrialContext = (t) => t.mode === 'drawn' && (typeof t.function === 'string' || typeof t.recipe === 'string');

/**
 * The `trial_context` row of a trial that carries Phase 3's fields, or null. One row per trial,
 * keyed by its id. `hint_count` is null where `hints` is (anything that is not a check); an empty
 * list is a check that peeled nothing, which is not the same.
 */
export function trialContext(t, day, producer) {
  if (!hasTrialContext(t)) return null;
  const hints = hintList(t.hints);
  const visible = visibleList(t.visible_earlier);
  const source = sourceParts(t.source);
  return {
    event_id: t.id, day, producer,
    subject_id: Number.isInteger(t.target?.subject_id) && t.target.subject_id > 0 ? t.target.subject_id : 0,
    char: typeof t.target?.char === 'string' ? t.target.char : '',
    function: functionOf(t.function),
    recipe: str(t.recipe),
    recipe_version: int(t.recipe_version),
    session: str(t.session),
    prompt: str(t.prompt),
    link: str(t.link),
    direction: str(t.direction),
    source_kind: source.kind, source_group: source.group, source_seed: source.seed,
    band: int(t.band), cell: int(t.cell), cell_mm: num(t.cell_mm),
    rewrite: flag(t.rewrite), added_repeat: flag(t.added_repeat),
    hints: hints === null ? null : JSON.stringify(hints),
    hint_count: hints === null ? null : hints.length,
    visible_earlier: visible === null ? null : JSON.stringify(visible),
    visible_count: visible === null ? null : visible.length,
    correct: typeof t.correct === 'boolean' ? flag(t.correct) : null,
    order_ok: typeof t.order_ok === 'boolean' ? flag(t.order_ok) : null,
    help: num(t.help),
  };
}

// ── the sheet ────────────────────────────────────────────────────────────────

const COUNTS = ['planned', 'written', 'added_repeats', 'rewrites', 'strays', 'abandoned'];

/** Why a `sheet` event cannot be read, or null. Checks what the rollup needs, not every field. */
export function sheetProblem(e) {
  if (!isObject(e) || e.kind !== 'sheet') return 'kind is not "sheet"';
  if (e.function !== null && e.function !== undefined && typeof e.function !== 'string') return 'function';
  if (!SHEET_ENDS.includes(e.end)) return `end ${JSON.stringify(e.end)}`;
  if (typeof e.taught !== 'boolean') return 'taught is not a boolean';
  for (const k of COUNTS) if (!Number.isInteger(e[k]) || e[k] < 0) return `${k} is not a count`;
  for (const k of ['started_at', 'ended_at']) if (typeof e[k] !== 'string' || !ISO.test(e[k])) return `${k} is not an instant`;
  return null;
}

/** The `sheet_day` bucket a readable sheet adds to. */
export function sheetDay(e, day, producer) {
  return {
    day, producer, function: functionOf(e.function) ?? '', recipe: str(e.recipe) ?? '',
    end: e.end, taught: flag(e.taught),
  };
}

/** The `sheet_event` row of a readable sheet: the summary as Sumi wrote it, one row per sheet. */
export function sheetEvent(e, day, producer) {
  const source = sourceParts(e.source);
  const layout = isObject(e.layout) ? e.layout : {};
  return {
    event_id: e.id, day, producer,
    session: str(e.session),
    function: functionOf(e.function),
    recipe: str(e.recipe), recipe_version: int(e.recipe_version),
    source_kind: source.kind, source_group: source.group, source_seed: source.seed,
    layout_cols: int(layout.cols), layout_rows: int(layout.rows),
    chars: Array.isArray(e.chars) ? JSON.stringify(e.chars.filter((c) => typeof c === 'string')) : null,
    subject_ids: Array.isArray(e.subject_ids)
      ? JSON.stringify(e.subject_ids.map((s) => (Number.isInteger(s) ? s : null))) : null,
    started_at: e.started_at, ended_at: e.ended_at,
    planned: e.planned, written: e.written, added_repeats: e.added_repeats,
    rewrites: e.rewrites, strays: e.strays, abandoned: e.abandoned,
    wash: e.wash === null || e.wash === undefined ? null : canonicalJson(e.wash),
    end: e.end, taught: flag(e.taught),
  };
}
