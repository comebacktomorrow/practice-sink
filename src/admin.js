// The token page: /admin on the receiver (David, 2026-09-24: "you shouldn't have to run a
// command"). Set a password once, then add a phone, which shows a QR code for the iPhone camera,
// or revoke one.
//
// - **Setup window.** The password can only be set in the first hour after the receiver starts,
//   so nobody else on the network can claim the page first. After that, an unset page says so.
// - **Sessions** are random, kept in memory only, and last 12 hours; the cookie is Secure,
//   HttpOnly and SameSite=Strict. Every POST must also come from this page's own origin.
// - **Remember me** (2026-10-05: "Needs a 'remember me' sign in option"). Ticked at sign-in, the
//   session lasts 30 days from then (not from last use), the cookie's Max-Age says so, and it
//   survives a restart, so a deploy no longer signs David out. Those sessions are kept in
//   `admin-sessions.json` in the data directory (mode 600) as a SHA-256 hash of the id and an
//   expiry, never the id itself; expired ones are dropped whenever the file is read or written,
//   and signing out deletes the entry. Unticked is the 12-hour, memory-only session as before.
//   Pairing tokens are never written: a restart loses a QR code still waiting, remembered or not.
// - **A token is shown once,** inside the QR code on the page that made it, and never stored in
//   the clear. The QR opens `tsurukame-capture://pair?...` in the fork, which fills in the address,
//   the token and the certificate pin, and asks before keeping them.
// - **The QR page waits for the phone.** Adding a phone redirects to /admin/pair/<id>, which
//   reloads itself every 2 seconds (a meta refresh: the page runs no script) and turns into
//   "Paired" the first time the phone uses the token, which pairing always does (it tests the
//   connection). Until then the token is held in memory for the session that made it, for at most
//   10 minutes, so the page can show the code again; it is dropped once used or expired.
// - **WaniKani** (2026-09-26). The sink's own read-only WaniKani token is set here too, checked
//   with WaniKani before it is kept, and never shown again (wanikani.js). With it the page says
//   which account it reads and what WaniKani has changed since the terrain's data.
// - **Readers** (2026-10-07, docs/proposals/SUMI-FEED.md). A read token for the read API (Sumi's
//   server on the Mac), which can never push. A reader cannot scan a QR code, so its token is shown
//   once, on the page answering the POST that made it, as the JSON its server reads from a file;
//   never held, never shown again.
// - **Senders** (2026-10-08). The same, with a PUSH token: for something that sends events and
//   cannot scan a QR code either — Sumi's server, forwarding the iPad's attempt log. Shown once as
//   `secrets/sink-pusher.json`. Listed with the phones, because that is what it can do.

import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import qrcode from 'qrcode-generator';
import { PAIRING_MS, writePrivate } from './tokens.js';
import { levelsGranted } from './wanikani.js';

export { PAIRING_MS };
export const SETUP_WINDOW_MS = 60 * 60 * 1000;
const SESSION_MS = 12 * 60 * 60 * 1000;
export const REMEMBER_MS = 30 * 24 * 60 * 60 * 1000;
export const REMEMBER_FILE = 'admin-sessions.json';
const COOKIE = 'sink_admin';
const MAX_FORM_BYTES = 10 * 1024;

const escape = (text) =>
  String(text ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** The link the QR code carries: what the fork's pairing handler reads. */
export function pairingLink({ address, token, certificate, importHistory = false }) {
  const q = new URLSearchParams({ address, token });
  if (certificate) q.set('certificate', certificate);
  // For the phone's question only: the ping says whether it really may.
  if (importHistory) q.set('history', '1');
  return `tsurukame-capture://pair?${q.toString()}`;
}

function qrSvg(text) {
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  return qr.createSvgTag({ cellSize: 5, margin: 4, scalable: true });
}

const STYLE = `
:root { color-scheme: light dark; --fg: #1c1c1e; --muted: #6e6e73; --bg: #f2f2f7; --card: #fff; --line: #d1d1d6; --accent: #0a84ff; --danger: #d70015; }
@media (prefers-color-scheme: dark) { :root { --fg: #f2f2f7; --muted: #98989d; --bg: #000; --card: #1c1c1e; --line: #38383a; --danger: #ff453a; } }
* { box-sizing: border-box; }
body { margin: 0; font: 16px/1.45 -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; color: var(--fg); background: var(--bg); }
main { max-width: 640px; margin: 0 auto; padding: 32px 16px 64px; }
h1 { font-size: 26px; margin: 0 0 4px; } h2 { font-size: 17px; margin: 0 0 12px; }
p { margin: 0 0 12px; } .muted { color: var(--muted); font-size: 14px; }
section { background: var(--card); border-radius: 12px; padding: 20px; margin: 20px 0; }
label { display: block; font-size: 14px; color: var(--muted); margin: 10px 0 4px; }
label.check { display: flex; align-items: center; gap: 8px; margin-top: 14px; color: var(--fg); font-size: 15px; }
input[type=text], input[type=password] { width: 100%; font: inherit; padding: 10px 12px; border: 1px solid var(--line); border-radius: 8px; background: var(--bg); color: var(--fg); }
button { font: inherit; font-weight: 600; padding: 10px 16px; border: 0; border-radius: 8px; background: var(--accent); color: #fff; cursor: pointer; margin-top: 14px; }
button.link { background: none; color: var(--accent); padding: 0; margin: 0; font-weight: 500; }
button.danger { background: none; color: var(--danger); padding: 0; margin: 0; font-weight: 500; }
table { width: 100%; border-collapse: collapse; font-size: 15px; }
td, th { text-align: left; padding: 10px 6px; border-top: 1px solid var(--line); vertical-align: top; }
th { color: var(--muted); font-weight: 500; font-size: 13px; border-top: 0; }
button { white-space: nowrap; }
@media (max-width: 560px) {
  .phones, .phones tbody, .phones tr, .phones td { display: block; }
  .phones tr:first-child { display: none; }
  .phones tr { border-top: 1px solid var(--line); padding: 10px 0; }
  .phones td { border: 0; padding: 3px 0; }
  .phones td[data-label]::before { content: attr(data-label) " "; color: var(--muted); }
}
.qr { background: #fff; padding: 12px; border-radius: 12px; width: min(320px, 100%); margin: 8px auto 16px; }
.qr svg { display: block; width: 100%; height: auto; }
code { font: 13px ui-monospace, Menlo, monospace; word-break: break-all; }
pre { font: 13px ui-monospace, Menlo, monospace; white-space: pre-wrap; word-break: break-all; background: rgba(127,127,127,.12); padding: 12px; border-radius: 8px; user-select: all; }
.error { color: var(--danger); } .ok { font-size: 48px; line-height: 1; margin: 4px 0 12px; } .top { display: flex; justify-content: space-between; align-items: baseline; gap: 12px; }
`;

function page(title, body, { refresh } = {}) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">${refresh ? `
<meta http-equiv="refresh" content="${refresh}">` : ''}
<meta name="viewport" content="width=device-width, initial-scale=1"><title>${escape(title)}</title>
<style>${STYLE}</style></head><body><main>${body}</main></body></html>`;
}

const when = (iso) => (iso ? new Date(iso).toLocaleString('en-AU', { timeZone: 'Australia/Brisbane', dateStyle: 'medium', timeStyle: 'short' }) : 'never');

/**
 * The /admin routes. `startedAt` opens the setup window. `status()` is what the dashboard shows
 * about the sink; `pairing` is `{ address, certificate }` for the QR code. `dataDir` is where
 * remembered sessions are kept; without it they are remembered in memory only.
 */
export function createAdmin({
  tokens, password, pairing, status, wanikani = null, terrainInfo = () => null, onWaniKaniCheck = async () => {},
  landscape = null, writing = null, dataDir = null, startedAt = new Date(), now = () => new Date(),
}) {
  // Session id -> expiry, for this run only.
  const sessions = new Map();
  // SHA-256 of a remembered session's id -> expiry, also in the file.
  const rememberFile = dataDir && path.join(dataDir, REMEMBER_FILE);
  const remembered = loadRemembered();
  // Token id -> { token, name, session, expires }: the QR code, until the phone has used it.
  const pending = new Map();
  let failures = [];

  const setupOpen = () => !password.isSet && now() - startedAt < SETUP_WINDOW_MS;
  const sha256 = (text) => createHash('sha256').update(text).digest('hex');

  /** The remembered sessions still in date. A file that cannot be read signs everyone out. */
  function loadRemembered() {
    const kept = new Map();
    if (!rememberFile || !fs.existsSync(rememberFile)) return kept;
    let entries = [];
    try {
      entries = JSON.parse(fs.readFileSync(rememberFile, 'utf8')).sessions ?? [];
    } catch {
      entries = [];
    }
    for (const { hash, expires } of entries) {
      if (typeof hash === 'string' && new Date(expires) > now()) kept.set(hash, new Date(expires));
    }
    if (kept.size !== entries.length) saveRemembered(kept);
    return kept;
  }

  function saveRemembered(map = remembered) {
    for (const [hash, expires] of map) if (expires < now()) map.delete(hash);
    if (!rememberFile) return;
    writePrivate(rememberFile, { sessions: [...map].map(([hash, expires]) => ({ hash, expires: expires.toISOString() })) });
  }

  function sessionOf(req) {
    const cookie = (req.headers.cookie ?? '').split(/;\s*/).find((c) => c.startsWith(`${COOKIE}=`));
    const id = cookie?.slice(COOKIE.length + 1);
    if (!id) return null;
    const expires = sessions.get(id);
    if (expires) {
      if (expires >= now()) return id;
      sessions.delete(id);
      return null;
    }
    const hash = sha256(id);
    const until = remembered.get(hash);
    if (!until) return null;
    if (until < now()) {
      remembered.delete(hash);
      saveRemembered();
      return null;
    }
    return id;
  }

  function newSession(res, { remember = false } = {}) {
    const id = randomBytes(32).toString('hex');
    const ms = remember ? REMEMBER_MS : SESSION_MS;
    const expires = new Date(now().getTime() + ms);
    if (remember) {
      remembered.set(sha256(id), expires);
      saveRemembered();
    } else sessions.set(id, expires);
    res.setHeader('Set-Cookie',
      `${COOKIE}=${id}; Path=/admin; Secure; HttpOnly; SameSite=Strict; Max-Age=${ms / 1000}`);
  }

  function send(res, status, html, headers = {}) {
    res.writeHead(status, {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'x-frame-options': 'DENY',
      // Not no-referrer: that makes browsers send `Origin: null` on this page's own forms, which
      // the same-origin check then refuses (found in a real browser, 2026-09-24).
      'referrer-policy': 'same-origin',
      'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; img-src data:; form-action 'self'; frame-ancestors 'none'",
      ...headers,
    });
    res.end(html);
  }

  const redirect = (res) => {
    res.writeHead(303, { location: '/admin', 'cache-control': 'no-store' });
    res.end();
  };

  function readForm(req) {
    return new Promise((resolve, reject) => {
      const chunks = [];
      let size = 0;
      req.on('data', (c) => {
        size += c.length;
        if (size > MAX_FORM_BYTES) {
          reject(new Error('too large'));
          req.destroy();
        } else chunks.push(c);
      });
      req.on('end', () => resolve(new URLSearchParams(Buffer.concat(chunks).toString('utf8'))));
      req.on('error', reject);
    });
  }

  /**
   * A POST must come from this page: the browser says so in `Sec-Fetch-Site`, or its Origin names
   * this host.
   */
  function sameOrigin(req) {
    if (req.headers['sec-fetch-site'] === 'same-origin') return true;
    const origin = req.headers.origin;
    if (!origin || origin === 'null') return false;
    try {
      return new URL(origin).host === req.headers.host;
    } catch {
      return false;
    }
  }

  function setupPage(error) {
    return page('Sink: set a password', `<h1>Sink</h1><p class="muted">First visit: choose the password for this page.</p>
<section><h2>Set the password</h2>${error ? `<p class="error">${escape(error)}</p>` : ''}
<form method="post" action="/admin/setup"><label>Password (10 characters or more)</label>
<input type="password" name="password" autocomplete="new-password" required minlength="10" autofocus>
<label>Again</label><input type="password" name="confirm" autocomplete="new-password" required>
<button>Set password</button></form></section>`);
  }

  function closedPage() {
    return page('Sink', `<h1>Sink</h1><section><p>No password has been set, and the hour for setting one after the
receiver starts has passed. Restarting the receiver opens it again.</p></section>`);
  }

  function loginPage(error) {
    return page('Sink: sign in', `<h1>Sink</h1><section><h2>Sign in</h2>${error ? `<p class="error">${escape(error)}</p>` : ''}
<form method="post" action="/admin/login"><label>Password</label>
<input type="password" name="password" autocomplete="current-password" required autofocus>
<label class="check"><input type="checkbox" name="remember" value="1"> Remember me for 30 days</label>
<button>Sign in</button></form></section>`);
  }

  function waniKaniSection(note) {
    if (!wanikani) return '';
    const noteHtml = note ? `<p class="${note.error ? 'error' : 'muted'}">${escape(note.text)}</p>` : '';
    if (!wanikani.isSet) {
      return `<section><h2>WaniKani</h2>${noteHtml}
<p class="muted">A read-only API token for this sink, so it can tell you when WaniKani's content has changed since the terrain was built, and later rebuild the terrain itself. It is not the app's token: that one never leaves the phone.</p>
<p class="muted">On WaniKani: Settings, API Tokens, generate a new token, and leave every permission box unticked, so it can only read. Name it after this sink.</p>
<form method="post" action="/admin/wanikani"><label>Token</label>
<input type="password" name="token" autocomplete="off" spellcheck="false" required>
<button>Check and keep</button></form>
<p class="muted">Kept only on this server, and never shown again.</p></section>`;
    }
    const info = wanikani.info() ?? {};
    const a = info.account ?? {};
    const sub = a.subscription ?? {};
    const granted = levelsGranted(sub);
    const ends = sub.period_ends_at ? `, until ${when(sub.period_ends_at)}` : '';
    const plan = granted === 60
      ? `${sub.type ?? 'active'}${ends}: every level`
      : `${sub.type === 'unknown' ? 'unknown, treated as free' : sub.type ?? 'free'}: levels 1 to 3 only, and a terrain built from this account will hold only those`;
    return `<section><h2>WaniKani</h2>${noteHtml}
<table><tr><td>Account</td><td>${escape(a.username || '?')}${a.level ? `, level ${a.level}` : ''}</td></tr>
<tr><td>Subscription</td><td>${escape(plan)}</td></tr>
<tr><td>Token set</td><td>${when(info.setAt)}</td></tr>
<tr><td>Last checked</td><td>${when(info.checkedAt)}</td></tr>${referenceRow()}</table>
<form method="post" action="/admin/wanikani/check"><button>Check now</button></form>
<form method="post" action="/admin/wanikani/remove"><button class="danger" style="margin-top:14px">Remove the token</button></form>
<p class="muted">Removing it here does not revoke it. Delete it on WaniKani too.</p></section>`;
  }

  function referenceRow() {
    const r = status().reference;
    if (!r) return '';
    return `<tr><td>Reference lists</td><td>${r.subjects.toLocaleString('en-AU')} subjects named, ${
      r.started.toLocaleString('en-AU')} started, ${(r.lifetime ?? 0).toLocaleString('en-AU')} with lifetime counts <span class="muted">(${r.synced ? `from WaniKani, ${when(r.synced)}` : 'not yet from WaniKani'})</span></td></tr>`;
  }

  function terrainSection() {
    const t = terrainInfo();
    if (!t) return `<section><h2>Terrain</h2><p class="muted">No terrain file: reading labels and meaning labels are off.</p></section>`;
    const checked = wanikani?.isSet ? wanikani.info()?.terrain : null;
    let changes = '<p class="muted">Set a WaniKani token to see whether WaniKani has changed anything since.</p>';
    if (!t.asOf) changes = '<p class="muted">This terrain does not record when its WaniKani data was fetched.</p>';
    else if (checked && checked.asOf === t.asOf && checked.version === t.version && checked.relevant !== null) {
      const at = `<span class="muted">(checked ${when(wanikani.info().checkedAt)})</span>`;
      const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
      const kinds = Object.entries(checked.kinds ?? {}).filter(([, n]) => n > 0).map(([k, n]) => `${k} ${n}`).join(', ');
      const list = checked.changed.map((c) => `${escape(c.characters)} <span class="muted">(${escape(c.what.join(', '))})</span>`).join(' · ');
      changes = checked.relevant === 0
        ? `<p>WaniKani has updated ${plural(checked.updated, 'subject')} since, and none of the changes is to anything the terrain reads (answers, readings, components, levels). No rebuild is needed. ${at}</p>`
        : `<p>WaniKani has updated ${plural(checked.updated, 'subject')} since. <strong>${checked.relevant}</strong> change something the terrain reads (${escape(kinds)}); a rebuild would pick those up. The rest are to things it does not read, such as mnemonics and audio. ${at}</p>
<p>${list}${checked.relevant > checked.changed.length ? ' …' : ''}</p>`;
    } else if (wanikani?.isSet) changes = '<p class="muted">Not checked against this terrain yet: Check now.</p>';
    return `<section><h2>Terrain</h2>
<table><tr><td>Version</td><td><code>${escape(t.version)}</code></td></tr>
<tr><td>Phases</td><td>${escape((t.phases ?? []).join(', '))}</td></tr>
<tr><td>Subjects</td><td>${escape(t.subjects)}</td></tr>
<tr><td>WaniKani data as of</td><td>${t.asOf ? when(t.asOf) : 'unknown'}</td></tr></table>${changes}</section>`;
  }

  function dashboard(note) {
    const s = status();
    const rows = tokens.list().filter((t) => t.scope === 'push');
    const readers = tokens.list().filter((t) => t.scope === 'read');
    const readerTable = readers.length === 0
      ? '<p class="muted">Nothing can read yet.</p>'
      : `<table><tr><th>Reader</th><th>Added</th><th>Last read</th><th></th></tr>${readers
          .map((t) => `<tr><td>${escape(t.name)}</td><td>${when(t.createdAt)}</td><td>${when(t.lastUsedAt)}</td>
<td><form method="post" action="/admin/tokens/revoke"><input type="hidden" name="id" value="${escape(t.id)}">
<button class="danger">Revoke</button></form></td></tr>`)
          .join('')}</table>`;
    const table = rows.length === 0
      ? '<p class="muted">No device can send yet.</p>'
      : `<table class="phones"><tr><th>Device</th><th>Added</th><th>Last sent</th><th></th><th></th></tr>${rows
          .map((t) => `<tr><td>${escape(t.name)}</td><td data-label="Added">${when(t.createdAt)}</td><td data-label="Last sent">${when(t.lastUsedAt)}</td>
<td>${t.restoreUntil ? `<span class="muted">May restore until ${when(t.restoreUntil)}</span>`
    : `<form method="post" action="/admin/tokens/restore"><input type="hidden" name="id" value="${escape(t.id)}"><button class="link">Allow restore</button></form>`}</td>
<td><form method="post" action="/admin/tokens/revoke"><input type="hidden" name="id" value="${escape(t.id)}">
<button class="danger">Revoke</button></form></td></tr>`)
          .join('')}</table>`;
    return page('Sink', `<div class="top"><h1>Sink</h1><form method="post" action="/admin/logout"><button class="link">Sign out</button></form></div>
<p class="muted">${s.events} events held.${landscape?.available ? ' <a href="/admin/landscape">The landscape</a>' : ''}${writing ? ' <a href="/admin/writing">Writing</a>' : ''}</p>
<section><h2>Devices and apps that can send</h2>${table}
<p class="muted">Allow restore lets one phone download everything the phones have sent, for 24 hours. Then choose Import history on its Sync page, in Capture settings. A new phone can do it by itself: tick Import history when you add it.</p></section>
<section><h2>Add device</h2><p class="muted">Makes a token for one device and shows it as a QR code to scan with the iPhone's camera, until it connects.</p>
<form method="post" action="/admin/tokens"><label>Name</label><input type="text" name="name" placeholder="My iPhone" maxlength="60" required>
<label class="check"><input type="checkbox" name="history" value="1" checked> Import history</label>
<p class="muted">For a new phone: it downloads everything your phones have sent. Works once, within an hour of it connecting.</p>
<button>Add</button></form></section>
<section><h2>Readers</h2><p class="muted">Tokens for the read API: Sumi's server reads its feed with one. A reader can never send.</p>${readerTable}
<form method="post" action="/admin/readers"><label>Name</label><input type="text" name="name" placeholder="Sumi on the Mac" maxlength="60" required>
<button>Add a reader</button></form></section>
<section><h2>Add a sender</h2><p class="muted">A token that sends, for something with no camera: Sumi's server forwards the iPad's writing log with one. Shown once, as a file to save.</p>
<form method="post" action="/admin/senders"><label>Name</label><input type="text" name="name" placeholder="Sumi's log" maxlength="60" required>
<button>Add a sender</button></form></section>
${waniKaniSection(note)}${terrainSection()}
<section><h2>This sink's certificate</h2><p class="muted">The phone pins this when it pairs. SHA-256:</p><p><code>${escape(pairing.certificate ?? 'none: plain HTTP')}</code></p></section>`);
  }

  function pairingPage(made) {
    const link = pairingLink({ address: pairing.address, token: made.token, certificate: pairing.certificate, importHistory: made.importHistory });
    return page('Sink: add device', `<h1>Add ${escape(made.name)}</h1>
<section><p>Point the iPhone's camera at this, tap the banner, and choose Connect. This page changes to say so once the phone has connected.</p>
<div class="qr">${qrSvg(link)}</div>
<p class="muted">Waiting for the phone… This code holds the phone's token.${made.importHistory ? ' Whoever scans it first can also download your history, so if this page says Paired and your phone did not connect, revoke it.' : ''} It is shown only on this page, and only until the phone connects or 10 minutes pass.</p>
<p><a href="/admin">Cancel</a></p></section>`, { refresh: 2 });
  }

  // A token for something with no camera, as the file its server reads: a reader, or a sender.
  function tokenFilePage(made, { what, file }) {
    const json = JSON.stringify({ address: pairing.address, token: made.token, certificate: pairing.certificate }, null, 2);
    return page(`Sink: add a ${what}`, `<h1>Add ${escape(made.name)}</h1>
<section><p>Save this as <code>secrets/${file}</code> in the ${what}'s repository (for Sumi, <code>~/Development/Japanese Projects/Japanese Apps/sumi-kanji/secrets/</code>, which git ignores).</p>
<pre>${escape(json)}</pre>
<p class="muted">This is the only time the token is shown. Leaving this page loses it; revoke the ${what} and add it again if that happens.</p>
<p><a href="/admin">Done</a></p></section>`);
  }
  const readerPage = (made) => tokenFilePage(made, { what: 'reader', file: 'sink-reader.json' });
  const senderPage = (made) => tokenFilePage(made, { what: 'sender', file: 'sink-pusher.json' });

  function pairedPage(t) {
    return page('Sink: paired', `<h1>Paired</h1>
<section><p class="ok" aria-hidden="true">✓</p><p><strong>${escape(t.name)}</strong> connected at ${when(t.lastUsedAt)}.</p>
<p class="muted">The code is gone from this page for good. If sending is on, the phone sends after each review.</p>
<p class="muted">${t.restoreUntil ? 'A phone with no answers yet is importing your history now. Keep the app open.' : 'To bring its history back, choose Allow restore beside it on the first page.'}</p>
<p><a href="/admin">Done</a></p></section>`);
  }

  function expiredPage(name) {
    return page('Sink: add device', `<h1>Not paired</h1>
<section><p>${escape(name)} did not connect within 10 minutes, so the code is no longer shown. Revoke it from the list and add it again.</p>
<p><a href="/admin">Back</a></p></section>`);
  }

  /** GET /admin/pair/<id>: the QR code while waiting, then "Paired". Signed in, same session only. */
  function pairStatus(id, session) {
    const t = tokens.list().find((x) => x.id === id);
    const held = pending.get(id);
    if (!t) {
      pending.delete(id);
      return null;
    }
    if (t.lastUsedAt) {
      pending.delete(id);
      return pairedPage(t);
    }
    if (!held || held.session !== session) return null;
    if (held.expires < now()) {
      pending.delete(id);
      return expiredPage(t.name);
    }
    return pairingPage(held);
  }

  /** Handles /admin requests. Returns false for any other path. */
  return async function handle(req, res) {
    const url = req.url.split('?')[0];
    if (url !== '/admin' && !url.startsWith('/admin/')) return false;
    const signedIn = sessionOf(req);

    // The landscape (landscapeservice.js): GET only, and only with a session. Without one the page
    // goes to the sign-in, as the dashboard does, and everything under it answers 401.
    if (landscape && (url === '/admin/landscape' || url.startsWith('/admin/landscape/'))) {
      if (req.method !== 'GET') {
        req.resume();
        res.writeHead(405, { allow: 'GET', 'cache-control': 'no-store' });
        res.end();
        return true;
      }
      if (!signedIn) {
        if (url === '/admin/landscape') redirect(res);
        else {
          res.writeHead(401, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
          res.end(JSON.stringify({ error: 'sign in at /admin' }));
        }
        return true;
      }
      await landscape.handle(req, res, url, new URL(req.url, 'http://sink').searchParams);
      return true;
    }

    // The writing page (writingpage.js): the same rules as the landscape, and two POSTs, a verdict on the judge and a
    // tuning kept, from this page only (signed in, and same-origin as every POST here is).
    if (writing && (url === '/admin/writing' || url.startsWith('/admin/writing/'))) {
      if (req.method === 'POST' && ['/admin/writing/label', '/admin/writing/tuning', '/admin/writing/tuning/current', '/admin/writing/tuning/checks', '/admin/writing/aside', '/admin/writing/tell-label'].includes(url)) {
        if (!signedIn || !sameOrigin(req)) {
          req.resume();
          res.writeHead(signedIn ? 403 : 401, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
          res.end(JSON.stringify({ error: signedIn ? 'that did not come from this page' : 'sign in at /admin' }));
          return true;
        }
        let form;
        try {
          form = await readForm(req);
        } catch {
          res.writeHead(413, { 'cache-control': 'no-store' });
          res.end();
          return true;
        }
        writing(req, res, url, new URL(req.url, 'http://sink').searchParams, form);
        return true;
      }
      if (req.method !== 'GET') {
        req.resume();
        res.writeHead(405, { allow: 'GET', 'cache-control': 'no-store' });
        res.end();
        return true;
      }
      if (!signedIn) {
        if (url === '/admin/writing') redirect(res);
        else {
          res.writeHead(401, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
          res.end(JSON.stringify({ error: 'sign in at /admin' }));
        }
        return true;
      }
      writing(req, res, url, new URL(req.url, 'http://sink').searchParams);
      return true;
    }

    if (req.method === 'GET' && url.startsWith('/admin/pair/')) {
      const html = signedIn && pairStatus(url.slice('/admin/pair/'.length), signedIn);
      if (html) send(res, 200, html);
      else redirect(res);
      return true;
    }
    if (req.method === 'GET' && url === '/admin') {
      if (!password.isSet) send(res, 200, setupOpen() ? setupPage() : closedPage());
      else send(res, 200, signedIn ? dashboard() : loginPage());
      return true;
    }
    if (req.method !== 'POST') {
      send(res, 404, page('Not found', '<p>Not found.</p>'));
      return true;
    }
    if (!sameOrigin(req)) {
      req.resume();
      send(res, 403, page('Refused', '<p>Refused: that did not come from this page.</p>'));
      return true;
    }
    let form;
    try {
      form = await readForm(req);
    } catch {
      send(res, 413, page('Too large', '<p>Too large.</p>'));
      return true;
    }

    if (url === '/admin/setup') {
      if (!setupOpen()) {
        redirect(res);
        return true;
      }
      if (form.get('password') !== form.get('confirm')) {
        send(res, 200, setupPage('The two passwords differ.'));
        return true;
      }
      try {
        password.set(form.get('password'));
      } catch (err) {
        send(res, 200, setupPage(err.message));
        return true;
      }
      newSession(res);
      redirect(res);
      return true;
    }
    if (url === '/admin/login') {
      failures = failures.filter((t) => now() - t < 60_000);
      if (failures.length >= 5) {
        send(res, 429, loginPage('Too many tries. Wait a minute.'));
        return true;
      }
      if (!password.check(form.get('password'))) {
        failures.push(now());
        send(res, 401, loginPage('That is not the password.'));
        return true;
      }
      newSession(res, { remember: form.get('remember') === '1' });
      redirect(res);
      return true;
    }
    if (!signedIn) {
      redirect(res);
      return true;
    }

    if (url === '/admin/logout') {
      sessions.delete(signedIn);
      if (remembered.delete(sha256(signedIn))) saveRemembered();
      for (const [id, held] of pending) if (held.session === signedIn) pending.delete(id);
      res.setHeader('Set-Cookie', `${COOKIE}=; Path=/admin; Secure; HttpOnly; SameSite=Strict; Max-Age=0`);
      redirect(res);
      return true;
    }
    if (url === '/admin/tokens') {
      for (const [id, held] of pending) if (held.expires < now()) pending.delete(id);
      const importHistory = form.get('history') === '1';
      const made = tokens.create(form.get('name'), { importHistory });
      pending.set(made.id, { ...made, importHistory, session: signedIn, expires: new Date(now().getTime() + PAIRING_MS) });
      res.writeHead(303, { location: `/admin/pair/${made.id}`, 'cache-control': 'no-store' });
      res.end();
      return true;
    }
    if (url === '/admin/readers') {
      send(res, 200, readerPage(tokens.create(form.get('name'), { scope: 'read' })));
      return true;
    }
    if (url === '/admin/senders') {
      send(res, 200, senderPage(tokens.create(form.get('name'), { scope: 'push' })));
      return true;
    }
    if (url === '/admin/wanikani' && wanikani) {
      try {
        const account = await wanikani.set(form.get('token'));
        let text = `Kept. It reads ${account.username}'s account.`;
        try {
          await wanikani.check({ terrain: terrainInfo() });
          await onWaniKaniCheck();
        } catch (err) {
          text += ` Checking the terrain failed: ${err.message}.`;
        }
        send(res, 200, dashboard({ text }));
      } catch (err) {
        send(res, 200, dashboard({ error: true, text: `Not kept: ${err.message}.` }));
      }
      return true;
    }
    if (url === '/admin/wanikani/check' && wanikani) {
      try {
        await wanikani.check({ terrain: terrainInfo() });
        await onWaniKaniCheck();
        redirect(res);
      } catch (err) {
        send(res, 200, dashboard({ error: true, text: `Check failed: ${err.message}.` }));
      }
      return true;
    }
    if (url === '/admin/wanikani/remove' && wanikani) {
      wanikani.clear();
      send(res, 200, dashboard({ text: 'Removed from this server. Delete it on WaniKani as well.' }));
      return true;
    }
    if (url === '/admin/tokens/restore') {
      tokens.allowRestore(form.get('id'));
      redirect(res);
      return true;
    }
    if (url === '/admin/tokens/revoke') {
      tokens.revoke(form.get('id'));
      pending.delete(form.get('id'));
      redirect(res);
      return true;
    }
    send(res, 404, page('Not found', '<p>Not found.</p>'));
    return true;
  };
}
