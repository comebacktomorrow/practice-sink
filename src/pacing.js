// Lessons recommended today, on the sink's side (japanese-apps docs/LESSON-PACING.md, D67; rules in
// src/pacingrules.js, spec docs/specifications/PACING-RULES.md).
//
// The phone works the day's number out itself from its own capture log. The sink keeps a copy of
// the same log, so it can:
//   - serve its rates to a phone whose log is thin (GET /v1/pacing, push tokens, an ETag);
//   - work the day's number out again and show it beside the phone's `pacing` event (`sink pacing`);
//   - back-test the forecast from an old snapshot against what then happened (`sink pacing backtest`).
//
// Everything here reads the store; nothing writes. The state is built the way the November
// back-test built it (apprentice-forecast/forecast.py): reviews and lessons from the fork's
// encounter and encounter-result events, the items from learnt_ref, the groups from learnt_ref's
// passed_at and lifetime_ref's enhanced score.

import { createHash } from 'node:crypto';
import { localDay } from './rollups.js';
import { enhancedLeech } from './leech.js';
import { custodyOnFrom } from './custody.js';
import {
  INTERVAL_HOURS, PARAMETERS, RULES_VERSION, pacingForecast, pacingRates, pacingSolve,
} from './pacingrules.js';

const H = 3600e3;
const DAY = 24 * H;
const ms = (iso) => (iso ? Date.parse(iso) : null);
const metaValue = (db, key) => db.prepare('SELECT value FROM meta WHERE key = ?').pluck().get(key) ?? null;

/** The first instant of the next local day after `now` (whole-hour zones). */
export function nextMidnight(now, tz) {
  const today = localDay(new Date(now).toISOString(), tz);
  let h = Math.floor(now / H) + 1;
  while (localDay(new Date(h * H).toISOString(), tz) === today) h += 1;
  return h * H;
}

/** The fork's taken results in time order: { at, subject, status, before, after, available_at }. */
export function captureResults(db) {
  const before = new Map();
  for (const line of db.prepare("SELECT line FROM events WHERE kind = 'encounter'").pluck().iterate()) {
    const e = JSON.parse(line);
    before.set(`${e.assignment_id}|${e.created_at}`, Number.isInteger(e.srs_stage_before) ? e.srs_stage_before : null);
  }
  const out = [];
  for (const line of db.prepare("SELECT line FROM events WHERE kind = 'encounter-result'").pluck().iterate()) {
    const r = JSON.parse(line);
    const a = r.after ?? {};
    if (!['submitted', 'lesson_started'].includes(r.status) || !Number.isInteger(a.srs_stage)) continue;
    const at = ms(r.created_at ?? r.ts);
    if (Number.isNaN(at)) continue;
    out.push({ at, subject: r.subject_id, status: r.status, before: before.get(`${r.assignment_id}|${r.created_at}`) ?? null,
      after: a.srs_stage, available_at: ms(a.available_at) });
  }
  return out.sort((x, y) => x.at - y.at || x.subject - y.subject);
}

/**
 * The state the day's number is worked out from, as the store knows it at `now`: the rates, the
 * items in play, the lessons started today, and the day's boundaries.
 */
export function pacingState(db, { now = Date.now(), tz = metaValue(db, 'tz') } = {}) {
  const results = captureResults(db).filter((r) => r.at < now);
  const passed = new Map(); const stages = new Map();
  for (const r of db.prepare('SELECT subject_id, srs_stage, passed_at FROM learnt_ref WHERE started_at IS NOT NULL').iterate()) {
    passed.set(r.subject_id, ms(r.passed_at));
    if (r.srs_stage >= 1 && r.srs_stage <= 8) stages.set(r.subject_id, r.srs_stage);
  }
  const leech = new Set(); const updated = new Map();
  for (const r of db.prepare('SELECT * FROM lifetime_ref').iterate()) {
    if ((enhancedLeech(r) ?? 0) >= PARAMETERS.leech_score) leech.add(r.subject_id);
    updated.set(r.subject_id, ms(r.updated_at));
  }
  const last = new Map();
  const reviews = []; const lessons = [];
  for (const r of results) {
    if (r.status === 'submitted') {
      reviews.push({ at: r.at, stage_before: r.before, stage_after: r.after, passed_at: passed.get(r.subject) ?? null,
        leech: leech.has(r.subject), due_before: last.get(r.subject) ?? null });
    } else {
      lessons.push(r.at);
    }
    if (r.available_at) last.set(r.subject, r.available_at);
  }
  // An item's due time: its latest captured one; else (never reviewed since capture began, or the
  // capture's is long stale) WaniKani's last change plus the interval, as the back-test did.
  const items = [];
  for (const [subject, stage] of stages) {
    let due = last.get(subject) ?? null;
    if (due === null || due < now - 2 * INTERVAL_HOURS[stage] * H) due = (updated.get(subject) ?? now) + INTERVAL_HOURS[stage] * H;
    const p = passed.get(subject) ?? null;
    items.push({ stage, due, group: p === null ? 'new' : leech.has(subject) ? 'leech' : 'other' });
  }
  const day = localDay(new Date(now).toISOString(), tz);
  const custodyDay = custodyOnFrom(db);
  return {
    now, tz, day, next_midnight: nextMidnight(now, tz),
    ...pacingRates({ now, reviews, lessons }),
    items,
    apprentice: items.filter((i) => i.stage <= 4).length,
    // From each assignment's start too, so lessons done on the website count once synced.
    done: Math.max(lessons.filter((t) => localDay(new Date(t).toISOString(), tz) === day).length,
      db.prepare('SELECT started_at FROM learnt_ref WHERE started_at IS NOT NULL').pluck().all()
        .filter((t) => ms(t) < now && localDay(new Date(ms(t)).toISOString(), tz) === day).length),
    custody_from: custodyDay ? dayStart(custodyDay, tz) : null,
  };
}

/** The first instant of a local day (whole-hour zones). */
function dayStart(day, tz) {
  let h = Math.floor(Date.parse(`${day}T00:00:00Z`) / H) - 14;
  while (localDay(new Date(h * H).toISOString(), tz) < day) h += 1;
  return h * H;
}

/** The phone's `pacing` events for a local day, oldest first. */
export function phonePacing(db, day) {
  return db.prepare("SELECT line FROM events WHERE kind = 'pacing' ORDER BY ts").pluck().all()
    .map((l) => JSON.parse(l)).filter((e) => e.day === day);
}

/**
 * The sink's own answer for today beside the phone's. Limits default to the phone's latest for the
 * day; with none from either there is no pace.
 */
export function sinkPacing(db, { now = Date.now(), days, apprenticeLimit, reviewTarget } = {}) {
  const s = pacingState(db, { now });
  const phone = phonePacing(db, s.day);
  const latest = phone.at(-1) ?? null;
  const la = apprenticeLimit !== undefined ? apprenticeLimit : latest?.apprentice_limit ?? null;
  const lr = reviewTarget !== undefined ? reviewTarget : latest?.review_target ?? null;
  const look = days ?? latest?.days ?? PARAMETERS.default_days;
  const solve = pacingSolve({ ...s, days: look, apprentice_limit: la, review_target: lr, sessions: [] });
  return {
    rules_version: RULES_VERSION, day: s.day, now: new Date(now).toISOString(),
    apprentice: s.apprentice, done: s.done, items: s.items.length,
    reviews_in_window: s.reviews_in_window, thin: s.thin, lesson_hour_utc: s.lesson_hour_utc,
    apprentice_limit: la, review_target: lr, custody_from: s.custody_from ? new Date(s.custody_from).toISOString() : null,
    sink: solve,
    phone: phone.map(({ ts, n, p_apprentice, p_reviews, binding, binding_day, done, rates_source }) =>
      ({ ts, n, p_apprentice, p_reviews, binding, binding_day, done, rates_source })),
    agrees: latest ? latest.n === solve.n : null,
  };
}

/**
 * The phone's fallback rates (GET /v1/pacing), for a log under the thin-log line. Cached on what
 * they are computed from and the day (the window moves), with an ETag.
 */
export function createPacingFeed({ db, now = () => Date.now() }) {
  let cache = null;
  return () => {
    const t = now();
    const one = (sql) => db.prepare(sql).pluck().get() ?? null;
    const tz = metaValue(db, 'tz');
    const key = [RULES_VERSION, localDay(new Date(t).toISOString(), tz), one('SELECT MAX(run_at) FROM imports'),
      one('SELECT COUNT(*) FROM learnt_ref'), one('SELECT MAX(updated_at) FROM lifetime_ref')].join('|');
    if (cache?.key !== key) {
      const s = pacingState(db, { now: t, tz });
      const text = JSON.stringify({
        version: RULES_VERSION, computed_at: new Date(t).toISOString(), window_days: PARAMETERS.rates_window_days,
        rates: s.rates, delays: s.delays, lesson_hour_utc: s.lesson_hour_utc, reviews_in_window: s.reviews_in_window,
      });
      cache = { key, text, etag: `"${createHash('sha256').update(text).digest('hex').slice(0, 32)}"` };
    }
    return { etag: cache.etag, text: cache.text };
  };
}

/**
 * The forecast from an old snapshot against what then happened in the live store. The forecast runs
 * on the snapshot's state and rates at `at` (default: its last import), with the lessons actually
 * started: today's as lessons now, the mean of the later whole days as the daily pace. Actual
 * Apprentice is the snapshot's stages moved by each later result; actual reviews are the results.
 */
export function pacingBacktest(snapshotDb, liveDb, { at, days } = {}) {
  const t0 = at ?? ms(snapshotDb.prepare('SELECT MAX(run_at) FROM imports').pluck().get());
  const s = pacingState(snapshotDb, { now: t0 });
  const later = captureResults(liveDb).filter((r) => r.at >= t0);
  const lastAt = later.length ? later.at(-1).at : t0;
  const covered = Math.max(0, Math.floor((lastAt - s.next_midnight) / DAY));
  const look = Math.min(days ?? PARAMETERS.default_days, covered);
  const dayOf = (t) => (t < s.next_midnight ? 0 : Math.floor((t - s.next_midnight) / DAY) + 1);
  const lessonsByDay = new Array(look + 1).fill(0);
  const reviewsByDay = new Array(look + 1).fill(0);
  const apprenticeByDay = new Array(look + 1).fill(null);
  const stage = new Map();
  for (const r of snapshotDb.prepare('SELECT subject_id, srs_stage FROM learnt_ref WHERE started_at IS NOT NULL').iterate()) {
    if (r.srs_stage >= 1 && r.srs_stage <= 8) stage.set(r.subject_id, r.srs_stage);
  }
  const apprenticeNow = () => [...stage.values()].filter((v) => v <= 4).length;
  let d = 0;
  for (const r of later) {
    const di = dayOf(r.at);
    if (di > look) break;
    while (d < di) apprenticeByDay[d++] = apprenticeNow();
    if (r.status === 'lesson_started') lessonsByDay[di] += 1; else reviewsByDay[di] += 1;
    stage.set(r.subject, r.after);
  }
  while (d <= look) apprenticeByDay[d++] = apprenticeNow();
  const pace = look ? lessonsByDay.slice(1).reduce((a, b) => a + b, 0) / look : 0;
  const f = pacingForecast({ ...s, days: look, lessons_now: lessonsByDay[0], lessons_per_day: pace, sessions: [], custody_from: null });
  const sum = (xs) => xs.reduce((a, b) => a + b, 0);
  return {
    rules_version: RULES_VERSION, at: new Date(t0).toISOString(), days: look, lessons_today: lessonsByDay[0],
    pace: Math.round(pace * 100) / 100, reviews_in_window: s.reviews_in_window,
    rows: f.apprentice.map((_, i) => ({ day: i, apprentice: { forecast: f.apprentice[i], actual: apprenticeByDay[i] },
      reviews: { forecast: f.reviews[i], actual: reviewsByDay[i] } })),
    total_reviews: { forecast: sum(f.reviews), actual: sum(reviewsByDay) },
  };
}
