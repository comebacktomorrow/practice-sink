import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { levelsGranted, WaniKaniError, WaniKaniToken, waniKaniClient } from '../src/wanikani.js';
import { site } from './admin-site.js';

// A made-up token of the right shape. Nothing here reaches WaniKani: the client is faked.
const TOKEN = '0f1e2d3c-4b5a-4968-8776-a5b4c3d2e1f0';
const ACCOUNT = { username: 'koichi', level: 23, subscription: { active: true, type: 'lifetime', max_level_granted: 60 } };

function fakeClient({ refuse = false, calls = [] } = {}) {
  return (token) => ({
    async user() {
      calls.push(['user', token]);
      if (refuse) throw new WaniKaniError('WaniKani did not accept this token');
      return ACCOUNT;
    },
    async subjectsUpdatedSince(iso) {
      calls.push(['changed', iso]);
      return [{ id: 22990 }, { id: 2467 }, { id: 20400 }];
    },
  });
}

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'sink-wk-'));

test('the token is kept only when WaniKani accepts it, readable by this account alone', async () => {
  const dir = tmp();
  const calls = [];
  const wk = new WaniKaniToken(dir, { client: fakeClient({ calls }), now: () => new Date('2026-09-26T03:00:00Z') });
  await assert.rejects(wk.set('not a token'), /does not look like/);
  assert.equal(calls.length, 0, 'a malformed token is never sent');
  assert.equal(wk.isSet, false);

  const refusing = new WaniKaniToken(dir, { client: fakeClient({ refuse: true }) });
  await assert.rejects(refusing.set(TOKEN), /did not accept/);
  assert.equal(refusing.isSet, false);

  const account = await wk.set(`  ${TOKEN.toUpperCase()}\n`);
  assert.equal(account.username, 'koichi');
  assert.equal(wk.read(), TOKEN);
  assert.equal(fs.statSync(wk.file).mode & 0o777, 0o600);
  assert.equal(fs.statSync(wk.dir).mode & 0o777, 0o700);
  assert.ok(!fs.readFileSync(wk.accountFile, 'utf8').includes(TOKEN), 'the page\'s facts never hold the token');

  const compare = (subjects) => ({ updated: subjects.length, relevant: 1, kinds: { meanings: 1 },
    changed: [{ id: 2467, characters: '全然', what: ['meanings'] }] });
  const info = await wk.check({ terrain: { asOf: '2026-09-17T23:36:25.452312Z', version: 'v1-x', compare } });
  assert.deepEqual(calls.at(-1), ['changed', '2026-09-17T23:36:25.452312Z']);
  assert.deepEqual([info.terrain.updated, info.terrain.relevant], [3, 1]);
  for (const f of [wk.file, wk.accountFile, wk.cacheFile]) assert.equal(fs.statSync(f).mode & 0o777, 0o600, f);
  wk.clear();
  assert.equal(wk.isSet, false);
  assert.equal(wk.info(), null);
});

test('the client sends the token to WaniKani only, and its errors never carry it', async () => {
  const seen = [];
  const ok = waniKaniClient(TOKEN, {
    fetchImpl: async (url, init) => {
      seen.push({ url, init });
      return new Response(JSON.stringify({ total_count: 1, data: [{ id: 1, object: 'kanji', data: { characters: '一' } }] }));
    },
  });
  const changed = await ok.subjectsUpdatedSince('2026-09-17T23:36:25Z');
  assert.deepEqual(changed.map((s) => s.id), [1]);
  assert.equal(new URL(seen[0].url).host, 'api.wanikani.com');
  assert.equal(seen[0].init.headers.authorization, `Bearer ${TOKEN}`);
  assert.equal(seen[0].init.headers['wanikani-revision'], '20170710');

  const down = waniKaniClient(TOKEN, { fetchImpl: async () => { throw new Error(`failed with Bearer ${TOKEN}`); } });
  const err = await down.user().catch((e) => e);
  assert.ok(err instanceof WaniKaniError);
  assert.ok(!err.message.includes(TOKEN));
  const refused = waniKaniClient(TOKEN, { fetchImpl: async () => new Response('{}', { status: 401 }) });
  await assert.rejects(refused.user(), /did not accept/);
});

test('the token page sets, checks and removes the token, and never shows it', async () => {
  const dir = tmp();
  const wanikani = new WaniKaniToken(dir, { client: fakeClient() });
  const terrain = {
    version: 'v1-2bd92d2c5bb1', phases: ['T1', 'T4a'], subjects: 9410, asOf: '2026-09-17T23:36:25.452312Z',
    compare: (subjects) => ({ updated: subjects.length, relevant: 2, kinds: { new: 1, meanings: 1 },
      changed: [{ id: 22990, characters: '塩素', what: ['new'] }, { id: 2467, characters: '全然', what: ['meanings'] }] }),
  };
  const s = await site({ extra: { wanikani, terrainInfo: () => terrain } });
  try {
    await s.request('POST', '/admin/setup', { password: 'correct horse battery', confirm: 'correct horse battery' });
    const before = await s.request('GET', '/admin');
    assert.match(before.text, /read-only API token/);
    assert.match(before.text, /v1-2bd92d2c5bb1/);

    const bad = await s.request('POST', '/admin/wanikani', { token: 'nope' });
    assert.match(bad.text, /Not kept/);

    const kept = await s.request('POST', '/admin/wanikani', { token: TOKEN });
    assert.match(kept.text, /Kept\. It reads koichi/);
    assert.match(kept.text, /updated 3 subjects since\. <strong>2<\/strong> change something the terrain reads \(new 1, meanings 1\)/);
    assert.match(kept.text, /塩素 <span class="muted">\(new\)<\/span> · 全然/);
    assert.ok(!kept.text.includes(TOKEN));
    const later = await s.request('GET', '/admin');
    assert.ok(!later.text.includes(TOKEN));
    assert.match(later.text, /lifetime: every level/);

    // A different origin is refused before anything happens.
    const forged = await s.request('POST', '/admin/wanikani/remove', {}, { origin: 'http://evil.test' });
    assert.equal(forged.status, 403);
    assert.equal(wanikani.isSet, true);

    const removed = await s.request('POST', '/admin/wanikani/remove', {});
    assert.match(removed.text, /Delete it on WaniKani as well/);
    assert.equal(wanikani.isSet, false);
  } finally {
    await s.close();
  }
});

test('requests are conditional: a 304 is answered from the last body, with no token kept', async () => {
  const seen = [];
  const body = { data: { username: 'koichi', level: 23, subscription: { active: true, type: 'recurring', max_level_granted: 60, period_ends_at: '2026-12-01T00:00:00.000000Z' } } };
  const fetchImpl = async (url, init) => {
    seen.push(init.headers);
    if (init.headers['if-none-match'] === 'W/"abc"') return new Response(null, { status: 304 });
    return new Response(JSON.stringify(body), { headers: { etag: 'W/"abc"', 'last-modified': 'Fri, 26 Sep 2026 00:00:00 GMT' } });
  };
  const cache = new Map();
  const first = await waniKaniClient(TOKEN, { fetchImpl, cache }).user();
  const second = await waniKaniClient(TOKEN, { fetchImpl, cache }).user();
  assert.equal(seen[0]['if-none-match'], undefined);
  assert.equal(seen[1]['if-none-match'], 'W/"abc"');
  assert.deepEqual(second, first);
  assert.equal(second.subscription.period_ends_at, '2026-12-01T00:00:00.000000Z');
  assert.ok(!JSON.stringify([...cache]).includes(TOKEN));
});

test('the levels a subscription grants, as WaniKani asks them to be respected', () => {
  assert.equal(levelsGranted({ type: 'lifetime', active: true, max_level_granted: 60 }), 60);
  assert.equal(levelsGranted({ type: 'recurring', active: true, max_level_granted: 60 }), 60);
  assert.equal(levelsGranted({ type: 'free', active: false, max_level_granted: 3 }), 3);
  assert.equal(levelsGranted({ type: 'unknown', active: true, max_level_granted: 60 }), 3, 'unknown is treated as free');
  assert.equal(levelsGranted({ type: 'recurring', active: true }), 3, 'no grant stated: the free line');
  assert.equal(levelsGranted(null), 3);
});

test('pages are followed on WaniKani only', async () => {
  const urls = [];
  const fetchImpl = async (url) => {
    urls.push(url);
    const page = url.includes('page_after_id=1') ? 2 : 1;
    const next = page === 1 ? 'https://api.wanikani.com/v2/subjects?page_after_id=1&updated_after=x' : null;
    return new Response(JSON.stringify({ data: [{ id: page }], pages: { next_url: next } }));
  };
  const got = await waniKaniClient(TOKEN, { fetchImpl }).subjectsUpdatedSince('x');
  assert.deepEqual(got.map((s) => s.id), [1, 2]);
  const elsewhere = async (url) => new Response(JSON.stringify({ data: [{ id: 1 }], pages: { next_url: 'https://evil.test/v2/subjects' } }));
  const one = await waniKaniClient(TOKEN, { fetchImpl: elsewhere }).subjectsUpdatedSince('x');
  assert.equal(one.length, 1);
});
