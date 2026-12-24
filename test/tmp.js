// Temporary folders for the tests, gone when the test file's process ends: passed, failed or
// interrupted. Only folders made here are removed, by their exact paths, never by a pattern, so
// another run's folders are safe.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const made = [];

export function tempDir(prefix) {
  if (!made.length) {
    // On exit rather than after each test: some files share a store between tests.
    process.on('exit', removeAll);
    // A signal's default is to die without 'exit'.
    for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
      process.once(signal, () => process.exit(128 + os.constants.signals[signal]));
    }
    // Ctrl-C on `node --test` stops the runner first. A test file's next report to it then fails, and
    // Node's test harness dies of that without 'exit'.
    process.on('uncaughtExceptionMonitor', (error) => {
      if (error?.code === 'EPIPE') removeAll();
    });
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  made.push(dir);
  return dir;
}

function removeAll() {
  for (const dir of made) {
    try {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
    } catch (error) {
      // A folder that would not go is no reason to fail a test, or to leave the others.
      console.error(`could not remove ${dir}: ${error.message}`);
    }
  }
}
