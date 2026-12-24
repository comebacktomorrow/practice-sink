// The tests' temporary folders (tmp.js): a run removes its own and nothing else.

import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { tempDir } from './tmp.js';

const HELPER = new URL('./tmp.js', import.meta.url).href;
// Two folders with something in them, made by a process of its own, then `end`.
const script = (end) => `
  import fs from 'node:fs';
  import { tempDir } from ${JSON.stringify(HELPER)};
  for (const dir of [tempDir('sink-tmp-'), tempDir('sink-tmp-')]) {
    fs.mkdirSync(dir + '/sub');
    fs.writeFileSync(dir + '/sub/file', 'x');
  }
  fs.writeSync(1, 'made');
  ${end}`;

function root() {
  const dir = tempDir('sink-tmp-root-');
  fs.mkdirSync(path.join(dir, 'sink-tmp-another-run'));
  return { dir, env: { ...process.env, TMPDIR: dir } };
}

test('a run removes its own folders, passed or failed, and leaves one with a like name', () => {
  for (const [end, status] of [['', 0], ["throw new Error('failed');", 1]]) {
    const { dir, env } = root();
    const run = spawnSync(process.execPath, ['--input-type=module', '-e', script(end)], { env, encoding: 'utf8' });
    assert.equal(run.status, status, run.stderr);
    assert.equal(run.stdout, 'made');
    assert.deepEqual(fs.readdirSync(dir), ['sink-tmp-another-run']);
  }
});

test('an interrupted run removes its own folders too', async () => {
  const { dir, env } = root();
  const child = spawn(process.execPath, ['--input-type=module', '-e', script('setInterval(() => {}, 1000);')], { env });
  const closed = new Promise((resolve) => child.once('close', resolve));
  await new Promise((resolve) => child.stdout.once('data', resolve));
  assert.equal(fs.readdirSync(dir).length, 3);
  child.kill('SIGINT');
  assert.equal(await closed, 130);
  assert.deepEqual(fs.readdirSync(dir), ['sink-tmp-another-run']);
});

test('every test makes its folders through tmp.js', () => {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const direct = fs.readdirSync(here).filter((f) => f.endsWith('.js') && !['tmp.js', 'tmp.test.js'].includes(f)
    && fs.readFileSync(path.join(here, f), 'utf8').includes('mkdtemp'));
  assert.deepEqual(direct, []);
});
