import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { PAIRING_MS, pairingLink, REMEMBER_FILE, REMEMBER_MS, SETUP_WINDOW_MS } from '../src/admin.js';
import { site, tmp } from './admin-site.js';
import { AdminPassword, TokenStore } from '../src/tokens.js';

// The token page (/admin) and the token store behind it. Over plain HTTP here; the real one is
// HTTPS only.

/** Adds a phone on the page; returns where the page went and the token the QR code holds. */
async function addPhone(s, name) {
  let token;
  const create = s.tokens.create.bind(s.tokens);
  s.tokens.create = (n) => { const made = create(n); token = made.token; return made; };
  const res = await s.request('POST', '/admin/tokens', { name });
  s.tokens.create = create;
  return { location: res.headers.location, status: res.status, token };
}

const PASSWORD = 'correct horse battery';

test('tokens are stored as hashes only, named, checked, and revocable', () => {
  const dir = tmp();
  const store = new TokenStore(dir, { now: () => new Date('2026-09-24T00:00:00Z') });
  const made = store.create('  David\'s iPhone  ');
  assert.match(made.token, /^[0-9a-f]{64}$/);
  assert.equal(made.name, 'David\'s iPhone');
  const file = fs.readFileSync(path.join(dir, 'push-tokens.json'), 'utf8');
  assert.ok(!file.includes(made.token), 'the token itself is never written');
  assert.equal(fs.statSync(path.join(dir, 'push-tokens.json')).mode & 0o777, 0o600);
  assert.equal(store.check(made.token), true);
  assert.equal(store.check('wrong'), false);
  assert.equal(store.list()[0].lastUsedAt, '2026-09-24T00:00:00.000Z');
  assert.equal(new TokenStore(dir).check(made.token), true, 'survives a restart');
  assert.equal(store.revoke(made.id), true);
  assert.equal(store.check(made.token), false);
});

test('the token made before the page existed is imported once, and revoking it sticks', () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'push-token'), 'a'.repeat(64) + '\n');
  const store = new TokenStore(dir);
  assert.deepEqual(store.list().map((t) => t.name), ['First token']);
  assert.equal(store.check('a'.repeat(64)), true);
  assert.equal(fs.existsSync(path.join(dir, 'push-token')), false);
  store.revoke(store.list()[0].id);
  assert.equal(new TokenStore(dir).check('a'.repeat(64)), false);
});

test('the admin password is a scrypt hash, and short ones are refused', () => {
  const dir = tmp();
  const password = new AdminPassword(dir);
  assert.throws(() => password.set('short'), /10 characters/);
  password.set(PASSWORD);
  assert.ok(!fs.readFileSync(path.join(dir, 'admin.json'), 'utf8').includes(PASSWORD));
  assert.equal(password.check(PASSWORD), true);
  assert.equal(password.check('nope'), false);
});

test('the page does not make browsers hide its own origin', async () => {
  // no-referrer makes a browser send `Origin: null` on the page's own forms: every POST refused.
  const s = await site();
  try {
    assert.equal((await s.request('GET', '/admin')).headers['referrer-policy'], 'same-origin');
  } finally {
    await s.close();
  }
});

test('first visit sets the password, which signs in; a new visitor must sign in', async () => {
  const s = await site();
  try {
    assert.match((await s.request('GET', '/admin')).text, /Set the password/);
    const differ = await s.request('POST', '/admin/setup', { password: PASSWORD, confirm: 'other one!!' });
    assert.match(differ.text, /differ/);
    const set = await s.request('POST', '/admin/setup', { password: PASSWORD, confirm: PASSWORD });
    assert.equal(set.status, 303);
    assert.match(set.headers['set-cookie'][0], /Secure; HttpOnly; SameSite=Strict/);
    assert.match((await s.request('GET', '/admin')).text, /Add device/);
    // Setting it again is not possible, even signed in.
    await s.request('POST', '/admin/setup', { password: 'another password', confirm: 'another password' });
    assert.equal(s.password.check(PASSWORD), true);

    s.forgetCookie();
    assert.match((await s.request('GET', '/admin')).text, /Sign in/);
    assert.equal((await s.request('POST', '/admin/login', { password: 'wrong password' })).status, 401);
    assert.equal((await s.request('POST', '/admin/login', { password: PASSWORD })).status, 303);
    assert.match((await s.request('GET', '/admin')).text, /7 events held/);
  } finally {
    await s.close();
  }
});

test('after the setup hour, an unset page cannot be claimed', async () => {
  const start = new Date('2026-09-24T00:00:00Z');
  const s = await site({ startedAt: start, now: () => new Date(start.getTime() + SETUP_WINDOW_MS + 1) });
  try {
    assert.match((await s.request('GET', '/admin')).text, /has passed/);
    await s.request('POST', '/admin/setup', { password: PASSWORD, confirm: PASSWORD });
    assert.equal(s.password.isSet, false);
  } finally {
    await s.close();
  }
});

test('a POST from another origin, or none, is refused', async () => {
  const s = await site();
  try {
    const other = await s.request('POST', '/admin/setup', { password: PASSWORD, confirm: PASSWORD },
      { origin: 'http://evil.test' });
    assert.equal(other.status, 403);
    assert.equal((await s.request('POST', '/admin/setup', { password: PASSWORD, confirm: PASSWORD },
      { origin: null })).status, 403);
    assert.equal((await s.request('POST', '/admin/setup', { password: PASSWORD, confirm: PASSWORD },
      { origin: 'null' })).status, 403);
    assert.equal(s.password.isSet, false);
  } finally {
    await s.close();
  }
});

test('adding a phone shows a waiting QR page, which turns into "Paired" when the phone connects', async () => {
  const s = await site();
  try {
    await s.request('POST', '/admin/setup', { password: PASSWORD, confirm: PASSWORD });
    const added = await addPhone(s, 'Test phone');
    assert.equal(added.status, 303);
    assert.match(added.location, /^\/admin\/pair\/[0-9a-f]{16}$/);
    const waiting = await s.request('GET', added.location);
    assert.match(waiting.text, /<svg/);
    assert.match(waiting.text, /http-equiv="refresh" content="2"/);
    assert.match(waiting.headers['cache-control'], /no-store/);
    assert.doesNotMatch(waiting.text, /Paired/);

    // The phone tests the connection when it pairs.
    const ping = await s.request('GET', '/v1/ping', null, { headers: { authorization: `Bearer ${added.token}` } });
    assert.equal(ping.status, 200);
    const paired = await s.request('GET', added.location);
    assert.match(paired.text, /Paired/);
    assert.match(paired.text, /Test phone/);
    assert.doesNotMatch(paired.text, /<svg/, 'the code is gone once used');
    assert.doesNotMatch(paired.text, /http-equiv="refresh"/);
  } finally {
    await s.close();
  }
});

test('the waiting QR page is only for the session that made it, and expires unused', async () => {
  let clock = new Date('2026-09-24T00:00:00Z');
  const s = await site({ startedAt: clock, now: () => clock });
  try {
    await s.request('POST', '/admin/setup', { password: PASSWORD, confirm: PASSWORD });
    const added = await addPhone(s, 'Test phone');
    s.forgetCookie();
    await s.request('POST', '/admin/login', { password: PASSWORD });
    const other = await s.request('GET', added.location);
    assert.equal(other.status, 303, 'another session never sees the code');

    const t = await site({ startedAt: clock, now: () => clock });
    try {
      await t.request('POST', '/admin/setup', { password: PASSWORD, confirm: PASSWORD });
      const late = await addPhone(t, 'Slow phone');
      clock = new Date(clock.getTime() + PAIRING_MS + 1);
      const expired = await t.request('GET', late.location);
      assert.match(expired.text, /Not paired/);
      assert.doesNotMatch(expired.text, /<svg/);
      assert.equal((await t.request('GET', late.location)).status, 303, 'and it stays gone');
    } finally {
      await t.close();
    }
  } finally {
    await s.close();
  }
});

test('revoking a phone stops it', async () => {
  const s = await site();
  try {
    await s.request('POST', '/admin/setup', { password: PASSWORD, confirm: PASSWORD });
    await addPhone(s, 'Test phone');
    const list = s.tokens.list();
    assert.deepEqual(list.map((t) => t.name), ['Test phone']);
    // Nothing but the page that made it ever shows the token again.
    const dashboard = await s.request('GET', '/admin');
    assert.match(dashboard.text, /Test phone/);
    await s.request('POST', '/admin/tokens/revoke', { id: list[0].id });
    assert.deepEqual(s.tokens.list(), []);
  } finally {
    await s.close();
  }
});

test('nothing on the page works signed out', async () => {
  const s = await site();
  try {
    await s.request('POST', '/admin/setup', { password: PASSWORD, confirm: PASSWORD });
    s.forgetCookie();
    await s.request('POST', '/admin/tokens', { name: 'Intruder' });
    assert.deepEqual(s.tokens.list(), []);
  } finally {
    await s.close();
  }
});

test('signing in without "Remember me" is the 12-hour session in memory, as before', async () => {
  const s = await site();
  try {
    await s.request('POST', '/admin/setup', { password: PASSWORD, confirm: PASSWORD });
    s.forgetCookie();
    const login = await s.request('POST', '/admin/login', { password: PASSWORD });
    assert.match(login.headers['set-cookie'][0], /Path=\/admin; Secure; HttpOnly; SameSite=Strict; Max-Age=43200$/);
    assert.equal(fs.existsSync(path.join(s.dataDir, REMEMBER_FILE)), false, 'nothing written');
    const cookie = s.cookie();
    const restarted = await site({ dataDir: s.dataDir });
    try {
      restarted.setCookie(cookie);
      assert.match((await restarted.request('GET', '/admin')).text, /Sign in/, 'a restart signs it out');
    } finally {
      await restarted.close();
    }
  } finally {
    await s.close();
  }
});

test('"Remember me" lasts 30 days, survives a restart, keeps only a hash, and signing out ends it', async () => {
  const s = await site();
  try {
    await s.request('POST', '/admin/setup', { password: PASSWORD, confirm: PASSWORD });
    s.forgetCookie();
    assert.match((await s.request('GET', '/admin')).text, /name="remember"/);
    const login = await s.request('POST', '/admin/login', { password: PASSWORD, remember: '1' });
    assert.equal(login.status, 303);
    assert.match(login.headers['set-cookie'][0], new RegExp(`Secure; HttpOnly; SameSite=Strict; Max-Age=${REMEMBER_MS / 1000}$`));
    const id = s.cookie().split('=')[1];
    const file = path.join(s.dataDir, REMEMBER_FILE);
    const text = fs.readFileSync(file, 'utf8');
    assert.ok(!text.includes(id), 'the session id itself is never written');
    assert.equal(JSON.parse(text).sessions.length, 1);
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);

    // The receiver restarts (a deploy): a new admin on the same data directory.
    const cookie = s.cookie();
    const restarted = await site({ dataDir: s.dataDir });
    try {
      restarted.setCookie(cookie);
      assert.match((await restarted.request('GET', '/admin')).text, /Add device/, 'still signed in');
      await restarted.request('POST', '/admin/logout', {});
      assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).sessions, [], 'signing out deletes it');
      restarted.setCookie(cookie);
      assert.match((await restarted.request('GET', '/admin')).text, /Sign in/);
    } finally {
      await restarted.close();
    }
  } finally {
    await s.close();
  }
});

test('a remembered session ends after 30 days, and expired entries are dropped from the file', async () => {
  let clock = new Date('2026-10-05T00:00:00Z');
  const s = await site({ startedAt: clock, now: () => clock });
  try {
    await s.request('POST', '/admin/setup', { password: PASSWORD, confirm: PASSWORD });
    s.forgetCookie();
    await s.request('POST', '/admin/login', { password: PASSWORD, remember: '1' });
    const file = path.join(s.dataDir, REMEMBER_FILE);
    clock = new Date(clock.getTime() + REMEMBER_MS - 1000);
    assert.match((await s.request('GET', '/admin')).text, /Add device/, 'still in date');
    clock = new Date(clock.getTime() + 2000);
    assert.match((await s.request('GET', '/admin')).text, /Sign in/, 'expired');
    assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).sessions, []);

    // An out-of-date entry left in the file by an earlier run is dropped when the file is read.
    const old = { hash: 'a'.repeat(64), expires: new Date(clock.getTime() - 1).toISOString() };
    const live = { hash: 'b'.repeat(64), expires: new Date(clock.getTime() + 60_000).toISOString() };
    fs.writeFileSync(file, JSON.stringify({ sessions: [old, live] }));
    const restarted = await site({ dataDir: s.dataDir, startedAt: clock, now: () => clock });
    await restarted.close();
    assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).sessions, [live]);
  } finally {
    await s.close();
  }
});

test('the pairing link carries the address, the token and the certificate', () => {
  const link = new URL(pairingLink({ address: 'https://story.test:8787', token: 'ab', certificate: 'AA:BB' }));
  assert.equal(link.protocol, 'tsurukame-capture:');
  assert.equal(link.host, 'pair');
  assert.equal(link.searchParams.get('address'), 'https://story.test:8787');
  assert.equal(link.searchParams.get('token'), 'ab');
  assert.equal(link.searchParams.get('certificate'), 'AA:BB');
});

test('adding a sender shows a PUSH token once, as the file Sumi reads, and lists it with the phones', async () => {
  const s = await site();
  try {
    await s.request('POST', '/admin/setup', { password: PASSWORD, confirm: PASSWORD });
    let token;
    const create = s.tokens.create.bind(s.tokens);
    s.tokens.create = (n, o) => { const made = create(n, o); token = made.token; return made; };
    const added = await s.request('POST', '/admin/senders', { name: "Sumi's log" });
    s.tokens.create = create;
    assert.equal(added.status, 200);
    assert.match(added.headers['cache-control'], /no-store/);
    assert.match(added.text, /secrets\/sink-pusher\.json/);
    assert.ok(added.text.includes(`&quot;token&quot;: &quot;${token}&quot;`), 'the token, in the file to save');
    // A push token: it sends and never reads the feed.
    assert.equal(s.tokens.check(token), true);
    assert.equal(s.tokens.check(token, ['read']), false);
    const dash = (await s.request('GET', '/admin')).text;
    assert.match(dash, /can send<\/h2>[\s\S]*Sumi&#39;s log|can send<\/h2>[\s\S]*Sumi's log/);
    assert.match(dash, /Nothing can read yet/);
    assert.ok(!dash.includes(token));
  } finally {
    await s.close();
  }
});

test('adding a reader shows its token once, as the file its server reads, and lists it apart from phones', async () => {
  const s = await site();
  try {
    await s.request('POST', '/admin/setup', { password: PASSWORD, confirm: PASSWORD });
    let token;
    const create = s.tokens.create.bind(s.tokens);
    s.tokens.create = (n, o) => { const made = create(n, o); token = made.token; return made; };
    const added = await s.request('POST', '/admin/readers', { name: 'Sumi on the Mac' });
    s.tokens.create = create;
    assert.equal(added.status, 200);
    assert.match(added.headers['cache-control'], /no-store/);
    assert.match(added.text, /secrets\/sink-reader\.json/);
    assert.ok(added.text.includes(`&quot;token&quot;: &quot;${token}&quot;`), 'the token, in the file to save');
    // A read token: it reads and never sends.
    assert.equal(s.tokens.check(token, ['read']), true);
    assert.equal(s.tokens.check(token), false);
    // The dashboard lists it under readers, never shows its token, and the phones' list stays empty.
    const dash = (await s.request('GET', '/admin')).text;
    assert.match(dash, /<h2>Readers<\/h2>[\s\S]*Sumi on the Mac/);
    assert.match(dash, /No device can send yet/);
    assert.ok(!dash.includes(token));
  } finally {
    await s.close();
  }
});
