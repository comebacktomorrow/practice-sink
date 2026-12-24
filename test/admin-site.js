// The token page on a throwaway receiver, driven like a browser on it. Shared by the tests of
// the page's sections. Over plain HTTP here; the real one is HTTPS only.

import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { openDatabase } from '../src/db.js';
import { createAdmin } from '../src/admin.js';
import { createReceiver } from '../src/serve.js';
import { AdminPassword, TokenStore } from '../src/tokens.js';

export function tmp() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'sink-admin-'));
}

// `dataDir` reuses another site's directory: the same receiver, restarted.
export async function site({ startedAt = new Date(), now, extra = {}, dataDir = tmp() } = {}) {
  const tokens = new TokenStore(dataDir);
  const password = new AdminPassword(dataDir);
  const db = openDatabase(path.join(dataDir, 'sink.sqlite'), { tz: 'Australia/Brisbane' });
  const admin = createAdmin({
    tokens,
    password,
    pairing: { address: 'https://story.test:8787', certificate: 'AA:BB' },
    status: () => ({ events: 7 }),
    dataDir,
    startedAt,
    ...(now ? { now } : {}),
    ...extra,
  });
  const server = createReceiver({ db, dataDir, tokens, admin });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const host = `127.0.0.1:${server.address().port}`;
  let cookie = '';
  // A browser on this page: same origin, keeping its cookie.
  const request = (method, url, form, { origin = `http://${host}`, headers = {} } = {}) =>
    new Promise((resolve, reject) => {
      const body = form ? new URLSearchParams(form).toString() : '';
      const req = http.request({ host: '127.0.0.1', port: server.address().port, path: url, method,
        headers: { ...headers, ...(cookie ? { cookie } : {}), ...(origin ? { origin } : {}),
          'content-type': 'application/x-www-form-urlencoded', 'content-length': Buffer.byteLength(body) } },
      (res) => {
        const set = res.headers['set-cookie']?.[0];
        if (set) cookie = set.split(';')[0].endsWith('=') ? '' : set.split(';')[0];
        let text = '';
        res.on('data', (c) => { text += c; });
        res.on('end', () => resolve({ status: res.statusCode, text, headers: res.headers }));
      });
      req.on('error', reject);
      req.end(body);
    });
  const close = () => new Promise((resolve) => server.close(resolve));
  return { dataDir, tokens, password, request, close, forgetCookie: () => { cookie = ''; },
    cookie: () => cookie, setCookie: (c) => { cookie = c; } };
}

