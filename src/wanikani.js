// The sink's own WaniKani token (David, 2026-09-26): read-only, made by the user for this sink
// alone, and set on the token page just as a phone's token is made there. It is how the sink says
// what it knows about the terrain (whether WaniKani has changed anything since the terrain's data),
// and it is the input a terrain refresh will read (kanji-terrain BRIEF.md, T5).
//
// It is not the app's token, which never leaves the phone. This one lives on the server only:
// `wanikani/token` in the data directory, mode 600, in a directory of mode 700. It is sent to
// api.wanikani.com and nowhere else, and is never logged, never shown again after it is set, and
// never written anywhere but that file. Every file's mode is set after it is written, as
// tokens.js does: on the NAS the dataset's inherited ACL overrides the mode asked for at creation
// (found 2026-09-26: the first token file came out 770). What the page shows comes from `wanikani/account.json`,
// which holds nothing secret.

import fs from 'node:fs';
import path from 'node:path';

const API = 'https://api.wanikani.com/v2';
const REVISION = '20170710';
// WaniKani's API v2 tokens are UUIDs. Anything else is refused before it is sent anywhere.
const TOKEN_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const TIMEOUT_MS = 15_000;

export class WaniKaniError extends Error {}

/**
 * Calls to WaniKani's API with one token. `fetchImpl` is injectable for tests.
 *
 * Every request is conditional, as WaniKani's API reference asks ("Caching", "Conditional
 * Requests"): `cache` maps a request to the ETag, Last-Modified and body of its last answer, and a
 * 304 is answered from it. The cache holds no token (the key is the path alone).
 */
export function waniKaniClient(token, { fetchImpl = fetch, cache = new Map() } = {}) {
  // `conditional: false` for collections: their records hold WaniKani's prose (mnemonics, hints),
  // which is never written to disk here, as the terrain's T5 never writes it; `updated_after`
  // keeps those requests small instead.
  async function get(pathAndQuery, { conditional = true } = {}) {
    const held = conditional ? cache.get(pathAndQuery) : undefined;
    const headers = { authorization: `Bearer ${token}`, 'wanikani-revision': REVISION };
    if (held?.etag) headers['if-none-match'] = held.etag;
    else if (held?.lastModified) headers['if-modified-since'] = held.lastModified;
    let res;
    try {
      res = await fetchImpl(`${API}${pathAndQuery}`, { headers, signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch {
      // The error could carry the request; say only what happened.
      throw new WaniKaniError('WaniKani could not be reached');
    }
    if (res.status === 304 && held) return held.body;
    if (res.status === 401) throw new WaniKaniError('WaniKani did not accept this token');
    if (res.status === 429) throw new WaniKaniError('WaniKani asked us to slow down; try again in a minute');
    if (!res.ok) throw new WaniKaniError(`WaniKani answered ${res.status}`);
    const body = await res.json();
    const etag = res.headers.get('etag');
    const lastModified = res.headers.get('last-modified');
    if (conditional && (etag || lastModified)) cache.set(pathAndQuery, { etag, lastModified, body });
    return body;
  }

  /** Every record of a collection, page by page, following WaniKani's own next pages only. */
  async function collection(pathAndQuery) {
    const records = [];
    let updatedAt = null;
    let next = pathAndQuery;
    for (let page = 0; next && page < 50; page += 1) {
      const body = await get(next, { conditional: false });
      if (page === 0) updatedAt = typeof body.data_updated_at === 'string' ? body.data_updated_at : null;
      records.push(...(body.data ?? []));
      const url = body.pages?.next_url;
      next = url && url.startsWith(`${API}/`) ? url.slice(API.length) : null;
    }
    return { records, updatedAt };
  }
  return {
    /** The account: name, level and subscription. */
    async user() {
      const body = await get('/user');
      const d = body.data ?? {};
      return {
        username: String(d.username ?? ''),
        level: Number.isInteger(d.level) ? d.level : null,
        subscription: {
          active: d.subscription?.active === true,
          type: typeof d.subscription?.type === 'string' ? d.subscription.type : null,
          max_level_granted: Number.isInteger(d.subscription?.max_level_granted)
            ? d.subscription.max_level_granted : null,
          period_ends_at: typeof d.subscription?.period_ends_at === 'string' ? d.subscription.period_ends_at : null,
        },
      };
    },
    /** Every subject WaniKani has updated since `iso`, page by page (1,000 to a page). */
    async subjectsUpdatedSince(iso) {
      return (await collection(`/subjects?updated_after=${encodeURIComponent(iso)}`)).records;
    },
    /** A collection (`/subjects`, `/assignments`), all of it or what changed after `iso`. */
    async changed(name, iso, extra = '') {
      const q = [iso ? `updated_after=${encodeURIComponent(iso)}` : null, extra || null].filter(Boolean).join('&');
      return collection(`/${name}${q ? `?${q}` : ''}`);
    },
  };
}

/**
 * The highest level whose content this account may use, as WaniKani asks tools to respect it
 * ("Respecting Subscription Restrictions"): `max_level_granted` (3 or 60) is the line, and a
 * subscription of type `unknown` is treated as free. Anything else unexpected gets the free line.
 */
export function levelsGranted(subscription) {
  if (!subscription || subscription.type === 'unknown') return 3;
  return subscription.max_level_granted === 60 ? 60 : 3;
}

/** The token file and the account facts beside it. */
export class WaniKaniToken {
  constructor(dataDir, { client = waniKaniClient, now = () => new Date() } = {}) {
    this.dir = path.join(dataDir, 'wanikani');
    this.file = path.join(this.dir, 'token');
    this.accountFile = path.join(this.dir, 'account.json');
    // Each request's last ETag, Last-Modified and body, for conditional requests. No token in it.
    this.cacheFile = path.join(this.dir, 'http-cache.json');
    this.client = client;
    this.now = now;
  }

  get isSet() {
    return fs.existsSync(this.file);
  }

  /** What the page may show. Never the token. */
  info() {
    if (!this.isSet) return null;
    try {
      return JSON.parse(fs.readFileSync(this.accountFile, 'utf8'));
    } catch {
      return {};
    }
  }

  /** The token, for calls from this process only. */
  read() {
    return this.isSet ? fs.readFileSync(this.file, 'utf8').trim() : null;
  }

  /** Checks a token with WaniKani and keeps it only if WaniKani accepts it. */
  async set(raw) {
    const token = String(raw ?? '').trim().toLowerCase();
    if (!TOKEN_SHAPE.test(token)) {
      throw new WaniKaniError('That does not look like a WaniKani API token (a long code with dashes)');
    }
    const account = await this.client(token, { cache: this.loadCache() }).user();
    fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    fs.chmodSync(this.dir, 0o700);
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, `${token}\n`, { mode: 0o600 });
    fs.chmodSync(tmp, 0o600);
    fs.renameSync(tmp, this.file);
    this.writeInfo({ setAt: this.now().toISOString(), checkedAt: this.now().toISOString(), account });
    return account;
  }

  /**
   * Asks WaniKani again: the account, and what has changed since the terrain's data. `terrain` is
   * `{ asOf, compare }`, where `compare(subjects)` sorts the updated subjects into those that change
   * what the terrain reads and those that do not (terraindiff.js).
   */
  async check({ terrain = null } = {}) {
    const token = this.read();
    if (!token) return null;
    const cache = this.loadCache();
    const api = this.client(token, { cache });
    const info = { ...this.info(), checkedAt: this.now().toISOString() };
    info.account = await api.user();
    if (terrain?.asOf) {
      const updated = await api.subjectsUpdatedSince(terrain.asOf);
      const found = terrain.compare ? terrain.compare(updated) : { updated: updated.length };
      // What the page shows: counts, and the changed items' characters. No subject content.
      info.terrain = {
        asOf: terrain.asOf, version: terrain.version ?? null, updated: found.updated,
        relevant: found.relevant ?? null, kinds: found.kinds ?? null,
        changed: (found.changed ?? []).slice(0, 40),
      };
    } else info.terrain = null;
    this.saveCache(cache);
    this.writeInfo(info);
    return info;
  }

  clear() {
    fs.rmSync(this.file, { force: true });
    fs.rmSync(this.accountFile, { force: true });
    fs.rmSync(this.cacheFile, { force: true });
  }

  loadCache() {
    try {
      // Collections were cached before 2026-09-27; their bodies hold prose, so they are dropped.
      return new Map(Object.entries(JSON.parse(fs.readFileSync(this.cacheFile, 'utf8')))
        .filter(([key]) => key === '/user'));
    } catch {
      return new Map();
    }
  }

  saveCache(cache) {
    const tmp = `${this.cacheFile}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(Object.fromEntries(cache)), { mode: 0o600 });
    fs.chmodSync(tmp, 0o600);
    fs.renameSync(tmp, this.cacheFile);
  }

  writeInfo(info) {
    const tmp = `${this.accountFile}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(info, null, 2), { mode: 0o600 });
    fs.chmodSync(tmp, 0o600);
    fs.renameSync(tmp, this.accountFile);
  }
}
