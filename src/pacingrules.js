// The pacing rules the phone and the sink share: how many lessons to recommend today (japanese-apps
// docs/LESSON-PACING.md, D67; spec docs/specifications/PACING-RULES.md).
//
// The phone decides the day's number itself, offline, from its own capture log (D54). This file is
// the same rules in JavaScript, so the sink can serve rates to a phone whose log is thin
// (GET /v1/pacing) and recompute the number the phone showed (`sink pacing`). Both copies are held
// to the hand-written vectors in test/fixtures/pacing-rules.json (the fork's PacingRules.swift and
// PacingRulesTest). Change a rule or a constant only as a new RULES_VERSION with new vectors. The
// look-ahead and the two limits are inputs, so changing them needs no new version.
//
// What is here, all pure:
//   - the rates: pass rate by stage and group, the two delay histograms, the usual lesson hour;
//   - the forecast: expected Apprentice at each day's end and expected reviews each day, carried as
//     expected mass hour by hour (linear in the number of lessons, so the pace is one solve);
//   - the solve: the largest steady pace that keeps both limits over the look-ahead;
//   - the day's number holding still, and the Lessons card's headline.

export const RULES_VERSION = 'pacing_rules_v1';

const H = 3600e3;
const DAY = 24 * H;

/** Hours to the next review, by the stage the item moves to (stages 1 to 8). */
export const INTERVAL_HOURS = Object.freeze({ 1: 4, 2: 8, 3: 23, 4: 47, 5: 167, 6: 335, 7: 719, 8: 2879 });
export const GROUPS = Object.freeze(['new', 'leech', 'other']);
export const PARAMETERS = Object.freeze({
  rules_version: RULES_VERSION,
  interval_hours: INTERVAL_HOURS,
  rates_window_days: 90,
  pseudo_reviews: 4,
  delay_cap_hours: 504,
  thin_log_reviews: 300,
  leech_score: 1,
  default_days: 84,
  review_average_days: 7,
  custody_share: 0.5,
  custody_session_hours: [0, 48, 96],
});

const GURU_1 = 5;
const BURNED = 9;

/** Where a missed review lands in the forecast: down 1 below Guru 1, down 2 from Guru 1 up. */
export function missStage(stage) {
  return Math.max(1, stage - (stage >= GURU_1 ? 2 : 1));
}

/**
 * The group of an item at time `at` (ms): new until it has passed, then leech if its enhanced
 * score now is at the threshold or more, else other.
 */
export function groupAt({ passed_at, leech }, at) {
  if (passed_at === null || passed_at === undefined || passed_at > at) return 'new';
  return leech ? 'leech' : 'other';
}

// ── the rates ─────────────────────────────────────────────────────────────────

function histogram(bins) {
  const counts = new Map();
  for (const b of bins) counts.set(b, (counts.get(b) ?? 0) + 1);
  const n = bins.length;
  return [...counts.keys()].sort((a, b) => a - b).map((b) => [b, counts.get(b) / n]);
}

/**
 * The rates the forecast runs on, from the learner's own reviews and lesson starts.
 *
 * input: { now (ms),
 *          reviews: [{ at, stage_before, stage_after, passed_at (ms or null), leech (boolean, now),
 *                      due_before (ms or null) }],
 *          lessons: [ms, ...] (lesson start times) }
 * Returns { rates: { '1': { new, leech, other }, ... '8': ... },
 *           delays: { apprentice: [[hours, share], ...], guru_up: [...] },
 *           lesson_hour_utc (0-23 or null), reviews_in_window, thin }.
 */
export function pacingRates({ now, reviews = [], lessons = [] }) {
  const from = now - PARAMETERS.rates_window_days * DAY;
  const k = PARAMETERS.pseudo_reviews;
  const tally = {};
  for (let s = 1; s <= 8; s++) tally[s] = { all: [0, 0], new: [0, 0], leech: [0, 0], other: [0, 0] };
  const apprenticeBins = []; const guruBins = [];
  let inWindow = 0;
  for (const r of reviews) {
    if (!(r.at >= from && r.at < now) || !(r.stage_before >= 1 && r.stage_before <= 8)) continue;
    inWindow += 1;
    const pass = r.stage_after > r.stage_before ? 1 : 0;
    const t = tally[r.stage_before];
    const g = groupAt(r, r.at);
    t.all[0] += pass; t.all[1] += 1;
    t[g][0] += pass; t[g][1] += 1;
    if (r.due_before !== null && r.due_before !== undefined) {
      const hours = Math.max(0, r.at - r.due_before) / H;
      const bin = Math.min(PARAMETERS.delay_cap_hours, Math.floor(hours + 0.5));
      (r.stage_before <= 4 ? apprenticeBins : guruBins).push(bin);
    }
  }
  const rates = {};
  for (let s = 1; s <= 8; s++) {
    const t = tally[s];
    const pooled = (t.all[0] + 1) / (t.all[1] + 2);
    rates[s] = {};
    for (const g of GROUPS) rates[s][g] = (t[g][0] + k * pooled) / (t[g][1] + k);
  }
  let apprentice = histogram(apprenticeBins); let guruUp = histogram(guruBins);
  if (!apprentice.length) apprentice = guruUp;
  if (!guruUp.length) guruUp = apprentice;
  if (!apprentice.length) { apprentice = [[0, 1]]; guruUp = [[0, 1]]; }
  const hours = lessons.filter((t) => t >= from && t < now)
    .map((t) => new Date(t).getUTCHours()).sort((a, b) => a - b);
  return {
    rates,
    delays: { apprentice, guru_up: guruUp },
    lesson_hour_utc: hours.length ? hours[Math.floor((hours.length - 1) / 2)] : null,
    reviews_in_window: inWindow,
    thin: inWindow < PARAMETERS.thin_log_reviews,
  };
}

// ── the forecast ──────────────────────────────────────────────────────────────

/**
 * Expected Apprentice at the end of each day and expected reviews done each day, for days 0 (the
 * rest of today) to `days`.
 *
 * input: { now, next_midnight (ms, the learner's next local midnight), days,
 *          items: [{ stage (1-8), due (ms), group }],
 *          lessons_now, lessons_per_day,
 *          rates, delays, lesson_hour_utc (or null),
 *          custody_from (ms or null), sessions: [ms, ...] (custody sessions already scheduled) }
 * Returns { apprentice: [days + 1], reviews: [days + 1] }.
 */
export function pacingForecast({ now, next_midnight: midnight, days = PARAMETERS.default_days, items = [],
  lessons_now: lessonsNow = 0, lessons_per_day: perDay = 0, rates, delays, lesson_hour_utc: lessonHour = null,
  custody_from: custodyFrom = null, sessions = [] }) {
  const h0 = Math.floor(now / H);
  const dayOf = (h) => (h * H < midnight ? 0 : Math.floor((h * H - midnight) / DAY) + 1);
  const end = midnight + days * DAY;
  const span = Math.ceil(end / H) - h0;            // hours h0 .. h0 + span - 1 are forecast
  // Expected mass due, by stage and group, hour by hour from h0. Mass due after the look-ahead is
  // dropped: it can no longer change anything the forecast reports.
  const queue = [];
  for (let st = 1; st <= 8; st++) queue[st] = GROUPS.map(() => new Float64Array(span));
  const place = (h, stage, group, mass, withInterval) => {
    if (!mass) return;
    const hist = stage <= 4 ? delays.apprentice : delays.guru_up;
    const row = queue[stage][group];
    const base = h - h0 + (withInterval ? INTERVAL_HOURS[stage] : 0);
    for (const [k, p] of hist) {
      const at = base + k;
      if (at >= span) break;
      row[at] += mass * p;
    }
  };
  const gi = Object.fromEntries(GROUPS.map((g, i) => [g, i]));
  const apprentice = new Array(days + 1).fill(0);
  const reviews = new Array(days + 1).fill(0);

  let a = 0;
  for (const it of items) {
    place(Math.max(Math.floor(it.due / H), h0), it.stage, gi[it.group], 1, false);
    if (it.stage <= 4) a += 1;
  }
  const lessonsAt = new Map();
  const addLessons = (h, n) => { if (n) lessonsAt.set(h, (lessonsAt.get(h) ?? 0) + n); };
  addLessons(h0, lessonsNow);
  const hourOfLessons = lessonHour ?? new Date(now).getUTCHours();
  for (let d = 1; d <= days; d++) {
    let h = Math.ceil((midnight + (d - 1) * DAY) / H);
    while (((h % 24) + 24) % 24 !== hourOfLessons) h += 1;
    addLessons(h, perDay);
  }
  for (const [h, n] of lessonsAt) place(h, 1, gi.new, n, true);
  for (const t of sessions) {
    const h = Math.max(Math.floor(t / H), h0);
    if (h * H < end) reviews[dayOf(h)] += 1;
  }

  const OTHER = gi.other; const NEW = gi.new;
  for (let i = 0; i < span; i++) {
    const h = h0 + i;
    a += lessonsAt.get(h) ?? 0;
    const di = dayOf(h);
    for (let stage = 1; stage <= 8; stage++) {
      for (let g = 0; g < GROUPS.length; g++) {
        const m = queue[stage][g][i];
        if (!m) continue;
        const p = rates[stage][GROUPS[g]];
        reviews[di] += m;
        const up = stage + 1;
        if (stage === 4) a -= m * p;
        if (up < BURNED) place(h, up, up === GURU_1 && g === NEW ? OTHER : g, m * p, true);
        const down = missStage(stage);
        if (stage >= GURU_1 && down <= 4) a += m * (1 - p);
        place(h, down, g, m * (1 - p), true);
        if (custodyFrom !== null && h * H >= custodyFrom && stage === 3 && g !== NEW) {
          const entries = PARAMETERS.custody_share * m * (1 - p);
          for (const off of PARAMETERS.custody_session_hours) {
            if ((h + off) * H < end) reviews[dayOf(h + off)] += entries;
          }
        }
      }
    }
    if (i === span - 1 || dayOf(h + 1) !== di) apprentice[di] = a;
  }
  return { apprentice, reviews };
}

// ── the pace ──────────────────────────────────────────────────────────────────

function bound(limit, base, today, later, done, from) {
  if (limit === null || limit === undefined) return null;
  let best = null;
  for (let i = from; i < base.length; i++) {
    const c = today[i] + later[i];
    if (c <= 0) continue;
    const v = (limit - base[i] + done * today[i]) / c;
    if (best === null || v < best.value) best = { value: v, day: i };
  }
  return best;
}

function weekly(xs) {
  const w = PARAMETERS.review_average_days;
  return xs.map((_, i) => (i < w ? 0 : xs.slice(i - w + 1, i + 1).reduce((s, x) => s + x, 0) / w));
}

/**
 * The day's pace: the largest steady number of lessons a day that keeps expected Apprentice at or
 * under `apprentice_limit` at every day's end, and the 7-day average of expected reviews at or
 * under `review_target`, over the look-ahead. `done` lessons already started today are in the
 * items. A limit that is null is off; with both off there is no pace (n null).
 *
 * input: the forecast's input without lessons, plus { apprentice_limit, review_target, done }.
 * Returns { n, p_apprentice, p_reviews, binding, binding_day, days }.
 */
export function pacingSolve(input) {
  const { apprentice_limit: la = null, review_target: lr = null, done = 0 } = input;
  const days = input.days ?? PARAMETERS.default_days;
  if ((la === null || la === undefined) && (lr === null || lr === undefined)) {
    return { n: null, p_apprentice: null, p_reviews: null, binding: null, binding_day: null, days };
  }
  const common = { ...input, days, lessons_now: 0, lessons_per_day: 0 };
  const base = pacingForecast(common);
  // Custody's expected sessions grow with the lessons too, so the unit runs keep custody_from; the
  // sessions already scheduled are the base's alone.
  const today = pacingForecast({ ...common, items: [], sessions: [], lessons_now: 1 });
  const later = pacingForecast({ ...common, items: [], sessions: [], lessons_per_day: 1 });
  const w = PARAMETERS.review_average_days;
  const ba = bound(la, base.apprentice, today.apprentice, later.apprentice, done, 0);
  const br = bound(lr, weekly(base.reviews), weekly(today.reviews), weekly(later.reviews), done, w);
  const fl = (b) => (b === null ? null : Math.floor(b.value + 1e-9));
  const pa = fl(ba); const pr = fl(br);
  const pick = ba && (!br || ba.value <= br.value) ? ['apprentice', ba] : br ? ['reviews', br] : [null, null];
  const ps = [pa, pr].filter((p) => p !== null);
  return {
    n: ps.length ? Math.max(0, Math.min(...ps)) : null,
    p_apprentice: pa, p_reviews: pr,
    binding: pick[0], binding_day: pick[1]?.day ?? null, days,
  };
}

/** The day's number holds still: the day's first, replaced only by a lower one until midnight. */
export function fixedToday(stored, day, computed) {
  if (computed === null || computed === undefined) return null;
  if (stored && stored.day === day && stored.n !== null && stored.n !== undefined) return Math.min(stored.n, computed);
  return computed;
}

/**
 * The Lessons card's headline: { kind, number }. kind is off (no pace: the card as it was), limit,
 * ready, zero, today, done or remain (PACING-RULES §7).
 */
export function pacingHeadline({ n, done, unlocked, apprentice, apprentice_limit: limit = null }) {
  if (n === null || n === undefined) return { kind: 'off', number: null };
  if (limit !== null && limit !== undefined && apprentice >= limit) return { kind: 'limit', number: apprentice };
  if (unlocked === 0) return { kind: 'ready', number: 0 };
  if (done === 0 && n === 0) return { kind: 'zero', number: 0 };
  if (done === 0) return { kind: 'today', number: Math.min(n, unlocked) };
  if (n - done <= 0) return { kind: 'done', number: null };
  return { kind: 'remain', number: Math.min(n - done, unlocked) };
}
