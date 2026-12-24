// The `trial` event, step 0: the pure conversion from the two legacy shapes.
//
// docs/MIGRATION-PLAN.md (japanese-apps), §2 the shape and §4 S0. `answer` (the tsurukame fork)
// and `writing` (Sumi) become one `trial` event. This file is that conversion and nothing else:
// no database, no clock, no I/O, and nothing calls it yet. It is the same file, byte for byte, as
// sumi-kanji/public/js/trial.js, and both are held to the same hand-written vectors
// (test/fixtures/trial-vectors.json) and the same contract (trial-contract.json).
//
// The rules, in one place:
//   - the id, ts, device, producer and v are kept, so every `attempt_id` that points at an answer
//     still does; `kind` becomes "trial" and `trial_v` is 1;
//   - every field the producer wrote stays, flat, under its own name; the conversion adds the
//     common fields beside them and removes nothing;
//   - what the legacy line cannot say is null, never a guess (a writing does not record its cue,
//     so its `link` is null);
//   - `from_legacy` records what the line was and the SHA-256 of its text, so a converted line
//     can be matched to the archived original;
//   - a line that is already a `trial`, or is any other kind, comes back unchanged.

export const TRIAL_V = 1;

export const LINKS = ['meaning', 'reading', 'construction', 'stroke'];
export const DIRECTIONS = ['from-form', 'to-form'];
export const MODES = ['typed', 'chosen', 'assembled', 'drawn', 'reported'];
export const SOURCE_KINDS = ['current', 'deck', 'auto', 'plan', 'probe', 'confusion'];

/** Fields the core adds. A producer's own field of one of these names would collide. */
export const COMMON = ['trial_v', 'link', 'direction', 'mode', 'cue', 'target', 'correct', 'help',
  'source', 'timing', 'from_legacy'];
// `help` is the one name a legacy line already uses (Sumi's writing), with the same meaning, so
// it is carried as written rather than treated as a collision.
const SHARED = new Set(['help']);

// ── SHA-256 ──────────────────────────────────────────────────────────────────
// Written out so that the function is pure and the same in a browser and in Node: the browser's
// own digest is asynchronous, and the hash has to be taken over exactly the text the producer
// wrote.
const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

/** The SHA-256 of a string's UTF-8 bytes, as 64 lowercase hex digits. */
export function sha256(text) {
  const data = new TextEncoder().encode(text);
  const padded = new Uint8Array(((data.length + 9 + 63) >> 6) << 6);
  padded.set(data);
  padded[data.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(padded.length - 8, Math.floor((data.length * 8) / 0x100000000));
  view.setUint32(padded.length - 4, (data.length * 8) >>> 0);
  const h = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c,
    0x1f83d9ab, 0x5be0cd19]);
  const w = new Uint32Array(64);
  const rotr = (x, n) => (x >>> n) | (x << (32 - n));
  for (let off = 0; off < padded.length; off += 64) {
    for (let i = 0; i < 16; i += 1) w[i] = view.getUint32(off + i * 4);
    for (let i = 16; i < 64; i += 1) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, hh] = h;
    for (let i = 0; i < 64; i += 1) {
      const t1 = (hh + (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + w[i]) >>> 0;
      const t2 = ((rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) >>> 0;
      hh = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    h[0] += a; h[1] += b; h[2] += c; h[3] += d; h[4] += e; h[5] += f; h[6] += g; h[7] += hh;
  }
  return [...h].map((x) => x.toString(16).padStart(8, '0')).join('');
}

// ── reading a line ───────────────────────────────────────────────────────────

/** JSON with every object's keys sorted: the text an already-parsed line is hashed as. */
function canonicalText(value) {
  const sorted = (v) => {
    if (Array.isArray(v)) return v.map(sorted);
    if (v && typeof v === 'object') {
      return Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted(v[k])]));
    }
    return v;
  };
  return JSON.stringify(sorted(value));
}

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const str = (v) => (typeof v === 'string' ? v : null);
const int = (v) => (Number.isInteger(v) ? v : null);
const bool = (v) => (typeof v === 'boolean' ? v : null);

// The envelope: kept as the producer wrote it, in this order. `day` is Sumi's local calendar day
// and is only there when the producer wrote it.
const ENVELOPE = ['v', 'id', 'ts', 'day', 'device', 'producer'];

function assemble(event, common, text, kind, derived) {
  const out = {};
  for (const k of ENVELOPE) if (k in event) out[k] = event[k];
  out.kind = 'trial';
  out.trial_v = TRIAL_V;
  Object.assign(out, common);
  out.from_legacy = {
    kind,
    v: event.v ?? null,
    line_sha256: sha256(text),
    ...(derived === undefined ? {} : { derived }),
  };
  for (const [k, v] of Object.entries(event)) {
    if (k === 'kind' || ENVELOPE.includes(k) || (k in common)) continue;
    out[k] = v;
  }
  return out;
}

function refuseCollisions(event) {
  for (const k of COMMON) {
    if (k in event && !SHARED.has(k)) {
      throw new Error(`${event.kind} ${event.id}: the producer's own field "${k}" collides with a trial field`);
    }
  }
}

// ── answer ───────────────────────────────────────────────────────────────────

/** The instant `presented_at` and the ms to `first_input_at`; null when no instant was recorded. */
function answerTiming(p) {
  const t0 = str(p.presented_at);
  if (t0 === null) return null;
  const timing = { t0 };
  const ms = Date.parse(str(p.first_input_at)) - Date.parse(t0);
  if (Number.isFinite(ms)) timing.first_input = Math.round(ms);
  return timing;
}

function fromAnswer(event, text) {
  const link = event.axis === 'meaning' || event.axis === 'reading' ? event.axis : null;
  const subject = int(event.subject_id);
  return assemble(event, {
    link,
    direction: 'from-form',
    // Anki is self-graded: the learner's report, not a checked typed answer.
    mode: event.context === 'anki' ? 'reported' : 'typed',
    cue: { subject_id: subject, facet: 'form' },
    target: { subject_id: subject, facet: link },
    // A skip is not scored. Otherwise the learner's or the checker's verdict, as written.
    correct: event.context === 'skipped' ? null : bool(event.is_correct),
    help: null,
    source: null,
    timing: answerTiming(event),
  }, text, 'answer');
}

// ── writing ──────────────────────────────────────────────────────────────────

/**
 * The shape and order verdicts of a recall, derived from the stored strokes, or null where they
 * cannot be. assess.js (recallWriting) passes a recall when every reference stroke is `ok`, no
 * stroke is extra, and (when the tolerance `order` is `fail`) no stroke is out of order. The
 * event keeps the per-stroke status, the count of extra strokes, the out-of-order list and the
 * tolerance, so the first two can be read back out of it. Only trusted where re-deriving `pass`
 * from them agrees with the `pass` the judge stored: a disagreement means the facts and the
 * verdict came from different judgements, and the stored verdict is then all there is.
 */
function recallVerdicts(event) {
  const { strokes, extra, order, tuning, strokes_expected: expected } = event;
  if (!Array.isArray(strokes) || strokes.length === 0) return null;
  if (!strokes.every((s) => isObject(s) && typeof s.status === 'string')) return null;
  if (typeof extra !== 'number') return null;
  if (!isObject(tuning) || typeof tuning.order !== 'string') return null;
  // Recall writes one row per reference stroke; fewer rows than strokes means rows are missing.
  if (Number.isInteger(expected) && strokes.length !== expected) return null;
  const shape = strokes.every((s) => s.status === 'ok') && extra === 0;
  const orderOk = !(Array.isArray(order) && order.length > 0);
  const pass = shape && (tuning.order !== 'fail' || orderOk);
  if (typeof event.pass === 'boolean' && event.pass !== pass) return null;
  return { shape, orderOk };
}

function fromWriting(event, text) {
  const recall = isObject(event.dials) && event.dials.expect === 'recall';
  const subject = int(event.subject_id);
  const char = str(event.char);
  const verdicts = recall ? recallVerdicts(event) : null;
  // `pass` as the judge stored it, when nothing better can be derived. An abandoned writing
  // (complete false) is stored with pass false, and stays a failure here.
  const stored = bool(event.pass);
  const common = {
    link: null, // a writing does not record its cue; no rule infers one
    // Retrieving the form from a cue is only a recall. Copying a ghost is not retrieval.
    direction: recall ? 'to-form' : null,
    mode: 'drawn',
    cue: null,
    target: { subject_id: subject, facet: recall ? 'form' : null, char },
    correct: verdicts ? verdicts.shape : stored,
    help: typeof event.help === 'number' && Number.isFinite(event.help) ? event.help : null,
    source: null,
    timing: null,
  };
  const out = assemble(event, common, text, 'writing', verdicts !== null);
  // Beside the shape verdict, the order verdict. A flat producer field, only where it was derived.
  if (verdicts) out.order_ok = verdicts.orderOk;
  return out;
}

// ── the function ─────────────────────────────────────────────────────────────

/**
 * Converts one legacy line to a `trial`.
 *
 * @param line  the line's JSON text, exactly as the producer wrote it (the hash is of this
 *              text), or an already-parsed object, hashed as its key-sorted JSON
 * @returns     a new object for an `answer` or a `writing`; the parsed line itself, unchanged,
 *              for a `trial` or any other kind
 * @throws      on text that is not a JSON object, or a flat line that keeps its fields under
 *              `payload`, or a producer field that collides with a trial field
 */
export function legacyToTrial(line) {
  let event;
  let text;
  if (typeof line === 'string') {
    try { event = JSON.parse(line); } catch { throw new Error('not JSON'); }
    text = line;
  } else {
    event = line;
    text = isObject(line) ? canonicalText(line) : '';
  }
  if (!isObject(event)) throw new Error('not a JSON object');
  if (event.kind !== 'answer' && event.kind !== 'writing') return event;
  if (isObject(event.payload)) {
    throw new Error(`${event.kind} ${event.id}: the fields are nested under "payload"; only flat lines convert`);
  }
  refuseCollisions(event);
  return event.kind === 'answer' ? fromAnswer(event, text) : fromWriting(event, text);
}

/** Why a `trial` breaks the contract, or null. Checks the common fields, not the producer's. */
export function trialProblem(t) {
  if (!isObject(t)) return 'not an object';
  if (t.kind !== 'trial') return 'kind is not "trial"';
  if (t.trial_v !== TRIAL_V) return `trial_v is ${JSON.stringify(t.trial_v)}`;
  // `from_legacy` is only on converted lines.
  for (const k of COMMON) if (k !== 'from_legacy' && !(k in t)) return `${k} is missing`;
  const oneOf = (v, set, nullable) => (v === null ? nullable : set.includes(v));
  if (!oneOf(t.link, LINKS, true)) return `link ${JSON.stringify(t.link)}`;
  if (!oneOf(t.direction, DIRECTIONS, true)) return `direction ${JSON.stringify(t.direction)}`;
  if (!oneOf(t.mode, MODES, false)) return `mode ${JSON.stringify(t.mode)}`;
  if (t.correct !== null && typeof t.correct !== 'boolean') return 'correct is neither a boolean nor null';
  if (t.help !== null && typeof t.help !== 'number') return 'help is neither a number nor null';
  for (const side of ['cue', 'target']) {
    const s = t[side];
    if (s === null) continue;
    if (!isObject(s) || !('subject_id' in s) || !('facet' in s)) return `${side} needs subject_id and facet`;
    if (s.subject_id !== null && !Number.isInteger(s.subject_id)) return `${side}.subject_id`;
  }
  if (t.source !== null && !(isObject(t.source) && SOURCE_KINDS.includes(t.source.kind))) return 'source.kind';
  if (t.timing !== null && !(isObject(t.timing) && typeof t.timing.t0 === 'string')) return 'timing needs a t0 instant';
  if (t.from_legacy !== undefined && t.from_legacy !== null) {
    const f = t.from_legacy;
    if (!isObject(f) || typeof f.kind !== 'string' || !/^[0-9a-f]{64}$/.test(f.line_sha256 ?? '')) {
      return 'from_legacy needs kind and line_sha256';
    }
  }
  return null;
}
