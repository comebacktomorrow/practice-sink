// The landscape's worker thread (docs/proposals/LANDSCAPE-BUILD-BRIEF.md §4). Everything the page
// needs that takes more than a moment runs here, so the receiver's own thread keeps answering the
// phone's pushes: the payloads (about a second on the Mac) and the statistics (a minute or two on
// the NAS). It opens the database read-only and the terrain file, and answers one job at a time.
//
// Jobs, each answered with a JSON string:
//   atlas                  the atlas payload (per terrain version)
//   crowd                  the crowding lists (per terrain version; tens of seconds)
//   learner {crowd}        the learner payload, with crowding counted from the lists at `crowd`
//   stats {crowd, keep}    the statistics; `keep` is an earlier lifetime part to reuse when its
//                          inputs have not moved (a push changes the confusions, not the counts)

import fs from 'node:fs';
import { parentPort, workerData } from 'node:worker_threads';
import Database from 'better-sqlite3';
import { openTerrain } from './readingsplit.js';
import {
  atlasPayload, beliefStatistics, confusionStatistics, crowdLists, learnerPayload, levelsGranted, lifetimeStatistics,
} from './landscape.js';
import { prepare } from '../web/landscape/lib/model.js';

const db = new Database(workerData.dbPath, { readonly: true, fileMustExist: true });
db.pragma('busy_timeout = 5000');
const terrain = openTerrain(workerData.terrainPath);
let atlas = null;

const readCrowd = (file) => {
  if (!file) return null;
  try {
    const c = JSON.parse(fs.readFileSync(file, 'utf8'));
    return c.terrain === terrain.version ? c : null;
  } catch {
    return null;
  }
};

/** The lifetime part's own inputs: the counts and the learnt set, never the pushes. */
const lifetimeStamp = (inputs) => [inputs.terrain, inputs.lastSync, inputs.learnt, inputs.lifetime].join('|');

const jobs = {
  atlas: () => {
    atlas = atlasPayload(terrain, { levels: levelsGranted(db, terrain) });
    return atlas;
  },
  crowd: () => crowdLists(terrain, { levels: levelsGranted(db, terrain) }),
  learner: ({ crowd }) => learnerPayload(db, terrain, { levels: levelsGranted(db, terrain), crowd: readCrowd(crowd) }),
  stats: ({ crowd, keep }) => {
    const started = Date.now();
    // Tests only: hold this thread as a long computation would, to show the receiver's is free.
    if (workerData.testDelayMs) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, workerData.testDelayMs);
    atlas ??= atlasPayload(terrain, { levels: levelsGranted(db, terrain) });
    // One read of Layer 1 serves both parts, so they describe the same moment.
    const learner = db.transaction(() => learnerPayload(db, terrain, { levels: levelsGranted(db, terrain), crowd: readCrowd(crowd) }))();
    const M = prepare(atlas, learner);
    const stamp = lifetimeStamp(learner.meta);
    const t0 = Date.now();
    const confusions = confusionStatistics(M);
    const t1 = Date.now();
    const lifetime = keep && keep.stamp === stamp ? keep : { stamp, ...lifetimeStatistics(M), took: null };
    if (lifetime !== keep) lifetime.took = Date.now() - t1;
    const belief = beliefStatistics(M);
    return {
      inputs: learner.meta, stamp: learner.meta.stamp, computed: new Date().toISOString(),
      took: { total: Date.now() - started, confusions: t1 - t0, lifetime: lifetime.took, reusedLifetime: lifetime === keep },
      confusions, lifetime, belief,
    };
  },
};

parentPort.on('message', ({ id, job, args }) => {
  try {
    const result = jobs[job](args ?? {});
    parentPort.postMessage({ id, ok: true, json: JSON.stringify(result) });
  } catch (err) {
    parentPort.postMessage({ id, ok: false, error: err.stack ?? err.message });
  }
});
