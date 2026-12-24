// The receiver's credentials: one push token per phone, read tokens for readers of the read API
// (Sumi's server, readapi.js), and the admin password for the token page.
//
// A token's `scope` is `push` (send events and ask for labels; every token made before scopes, which
// has none, is one) or `read` (the read API only). A read token can never push.
//
// A push token cannot read the phone's history back either, unless the token page allowed it in the
// last day (`allowRestore`): it would otherwise be a standing key to everything ever typed. Ticking
// Import history when the device is added only notes the wish (`importUntil`). The device's first ping,
// if it comes while the code may still be shown, starts an hour's permission, for one download: a
// photo of an old code opens nothing.
//
// Tokens are stored as SHA-256 hashes only (`push-tokens.json`, mode 600): a token is shown once,
// when it is made, in the pairing QR code, and never again. Each has a name, so a lost phone can be
// revoked on its own. The admin password is stored as a scrypt hash (`admin.json`, mode 600).
//
// The first `push-token` file, made by `sink push-token` before the page existed, is imported
// once as "First token" and then deleted, so revoking it on the page sticks.

import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const TOKENS_FILE = 'push-tokens.json';
const ADMIN_FILE = 'admin.json';
const LEGACY_TOKEN = 'push-token';
export const SCOPES = ['push', 'read'];
/** How long the token page's "Allow restore" lasts. */
export const RESTORE_MS = 24 * 60 * 60 * 1000;
/** How long Import history lasts, once the device has connected. */
export const IMPORT_MS = 60 * 60 * 1000;
/** How long a new device's code is shown, and so how long it has to connect. */
export const PAIRING_MS = 10 * 60 * 1000;

const sha256 = (text) => createHash('sha256').update(text).digest('hex');

/** Writes `value` as JSON, readable by this user only (the admin page's remembered sessions too). */
export function writePrivate(file, value) {
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n', { mode: 0o600 });
  // Explicitly too: an inherited ACL on the dataset overrides the mode a file is created with.
  fs.chmodSync(tmp, 0o600);
  fs.renameSync(tmp, file);
}

/** Named push tokens, kept as hashes. */
export class TokenStore {
  constructor(dataDir, { now = () => new Date() } = {}) {
    this.file = path.join(dataDir, TOKENS_FILE);
    this.dataDir = dataDir;
    this.now = now;
    this.tokens = fs.existsSync(this.file) ? JSON.parse(fs.readFileSync(this.file, 'utf8')).tokens : [];
    this.importLegacy();
  }

  importLegacy() {
    const legacy = path.join(this.dataDir, LEGACY_TOKEN);
    if (!fs.existsSync(legacy)) return;
    const token = fs.readFileSync(legacy, 'utf8').trim();
    if (token.length >= 32 && !this.tokens.some((t) => t.hash === sha256(token))) {
      this.tokens.push({ id: randomBytes(8).toString('hex'), name: 'First token', hash: sha256(token),
        createdAt: this.now().toISOString(), lastUsedAt: null });
      this.save();
    }
    // Deleted, not kept: it is the token in the clear, and it is in push-tokens.json now.
    fs.unlinkSync(legacy);
  }

  save() {
    writePrivate(this.file, { tokens: this.tokens });
  }

  /** The tokens, without their hashes. */
  list() {
    return this.tokens.map(({ id, name, createdAt, lastUsedAt, scope, restoreUntil }) => ({ id, name, createdAt, lastUsedAt,
      scope: scope ?? 'push', restoreUntil: this.inDate(restoreUntil) ? restoreUntil : null }));
  }

  /** Makes a token for `name`. Returns it: the only time it exists anywhere but the device it is for. */
  create(name, { scope = 'push', importHistory = false } = {}) {
    if (!SCOPES.includes(scope)) throw new Error(`no such scope: ${scope}`);
    const token = randomBytes(32).toString('hex');
    const clean = String(name ?? '').trim().slice(0, 60) || (scope === 'read' ? 'Reader' : 'Phone');
    const entry = { id: randomBytes(8).toString('hex'), name: clean, hash: sha256(token),
      createdAt: this.now().toISOString(), lastUsedAt: null, ...(scope === 'push' ? {} : { scope }),
      ...(importHistory && scope === 'push' ? { importUntil: new Date(this.now().getTime() + PAIRING_MS).toISOString() } : {}) };
    this.tokens.push(entry);
    this.save();
    return { id: entry.id, name: clean, token, scope };
  }

  inDate(until) {
    return Boolean(until) && this.now() < new Date(until);
  }

  /** Lets one phone download its history for a day. False when there is no such push token. */
  allowRestore(id) {
    const t = this.tokens.find((x) => x.id === id && (x.scope ?? 'push') === 'push');
    if (!t) return false;
    t.restoreUntil = new Date(this.now().getTime() + RESTORE_MS).toISOString();
    delete t.restoreOnce;
    delete t.importUntil;
    this.save();
    return true;
  }

  /** The device's first ping: starts Import history when it was ticked, unless the code has expired. */
  startImport(token) {
    const t = this.find(token);
    if (!t?.importUntil) return;
    if (this.inDate(t.importUntil)) {
      t.restoreUntil = new Date(this.now().getTime() + IMPORT_MS).toISOString();
      t.restoreOnce = true;
    }
    delete t.importUntil;
    this.save();
  }

  /** The last page has gone out: ends Import history. Allow restore keeps its day. */
  finishImport(token) {
    const t = this.find(token);
    if (!t?.restoreOnce) return;
    delete t.restoreOnce;
    delete t.restoreUntil;
    this.save();
  }

  /** Whether `token`, a live push token, may download the history now. */
  mayRestore(token) {
    const match = this.find(token);
    return Boolean(match) && (match.scope ?? 'push') === 'push' && this.inDate(match.restoreUntil);
  }

  revoke(id) {
    const before = this.tokens.length;
    this.tokens = this.tokens.filter((t) => t.id !== id);
    if (this.tokens.length !== before) this.save();
    return this.tokens.length !== before;
  }

  /**
   * The entry `token` belongs to, or null. Every stored hash is compared, in constant time, so the
   * answer takes the same time whichever matched.
   */
  find(token) {
    const sent = Buffer.from(sha256(token ?? ''), 'hex');
    let match = null;
    for (const t of this.tokens) {
      if (timingSafeEqual(sent, Buffer.from(t.hash, 'hex'))) match = t;
    }
    return match;
  }

  /**
   * Whether `token` is a live one with one of `scopes`. Records when it was last used, at most once
   * a minute.
   */
  check(token, scopes = ['push']) {
    const match = this.find(token);
    if (!match || !scopes.includes(match.scope ?? 'push')) return false;
    const now = this.now();
    if (!match.lastUsedAt || now - new Date(match.lastUsedAt) > 60_000) {
      match.lastUsedAt = now.toISOString();
      this.save();
    }
    return true;
  }
}

/** The admin password: set once, on the page, within the setup window. */
export class AdminPassword {
  constructor(dataDir) {
    this.file = path.join(dataDir, ADMIN_FILE);
  }

  get isSet() {
    return fs.existsSync(this.file);
  }

  set(password) {
    if (String(password ?? '').length < 10) throw new Error('At least 10 characters.');
    const salt = randomBytes(16);
    const hash = scryptSync(password, salt, 64);
    writePrivate(this.file, { scrypt: { salt: salt.toString('hex'), hash: hash.toString('hex') } });
  }

  check(password) {
    if (!this.isSet) return false;
    const { salt, hash } = JSON.parse(fs.readFileSync(this.file, 'utf8')).scrypt;
    const expected = Buffer.from(hash, 'hex');
    const got = scryptSync(String(password ?? ''), Buffer.from(salt, 'hex'), expected.length);
    return timingSafeEqual(got, expected);
  }
}
