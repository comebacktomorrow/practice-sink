// A phone's history, for a phone that has none (READ-API.md, `capture-history`).
//
// The phone keeps its own log and shows History and Health from it, with no sink needed. A new
// phone, or one whose app was deleted, starts empty; this gives it back what the sink was sent.
//
// - **The lines as stored.** Nothing is rebuilt or summarised, so the phone's own rules read
//   them as they read the ones it wrote. Answers from before the trial shape come back as the
//   trials they were converted to, which the phone reads the same way.
// - **The fork's events only.** Sumi's writing was never the phone's.
// - **Oldest first, by the event's own instant**, then its id. Not by rowid: the import order is not
//   the order things happened in, and a VACUUM may renumber it.
//
// Who may ask is serve.js's business: a phone's token, and only while the token page allows it.

export const HISTORY_VERSION = 1;
export const HISTORY_PAGE = 1000;
const PRODUCER = 'tsurukame';

const CURSOR = /^(\d{4}-\d{2}-\d{2}T[0-9:.]+(?:Z|[+-]\d{2}:\d{2}))~([0-9a-f-]{36})$/;

/** `{ ts, id }` from a cursor a page gave, or null when it is not one. */
export function parseCursor(text) {
  const m = CURSOR.exec(text ?? '');
  return m ? { ts: m[1], id: m[2] } : null;
}

/**
 * One page. `after` is null for the first, then `parseCursor` of the last page's `next`; `next` is
 * null on the last page. `total` is every event there is to restore, for progress.
 */
export function historyPage(db, after = null, limit = HISTORY_PAGE) {
  const rows = db.prepare(
    `SELECT ts, id, line FROM events
      WHERE producer = @producer AND (@ts IS NULL OR (ts, id) > (@ts, @id))
      ORDER BY ts, id LIMIT @limit`,
  ).all({ producer: PRODUCER, ts: after?.ts ?? null, id: after?.id ?? null, limit: limit + 1 });
  const page = rows.slice(0, limit);
  const last = page.at(-1);
  return {
    api: 'capture-history',
    version: HISTORY_VERSION,
    total: db.prepare('SELECT COUNT(*) FROM events WHERE producer = ?').pluck().get(PRODUCER),
    next: rows.length > limit ? `${last.ts}~${last.id}` : null,
    lines: page.map((r) => r.line),
  };
}
