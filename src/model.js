// `fetch-model`: the labels service's model, downloaded from where the terrain file says it came
// from, and checked file by file against the hashes the file pins (kanji-terrain FORMAT.md, T4a).
// The terrain names the repository, the revision and every file's sha256, so nothing here is a
// choice: a model that does not match is never kept. The labels service checks again at start
// (embedder/labels.py), by reproducing the file's own vectors.

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import Database from 'better-sqlite3';

const HUB = 'https://huggingface.co';

/** The model recipe a terrain file pins. */
export function modelRecipe(terrainPath) {
  const db = new Database(terrainPath, { readonly: true, fileMustExist: true });
  try {
    const row = db.prepare('SELECT key, recipe FROM embedding_model').get();
    if (!row) throw new Error('this terrain file has no embedding model (phase T4a)');
    const recipe = JSON.parse(row.recipe);
    if (!recipe.repo || !recipe.revision || !recipe.files) throw new Error('the model recipe names no repository');
    return { key: row.key, ...recipe };
  } finally {
    db.close();
  }
}

async function sha256(file) {
  const hash = createHash('sha256');
  await pipeline(fs.createReadStream(file), hash);
  return hash.digest('hex');
}

/**
 * Makes `dir` hold exactly the recipe's files. A file already there with the right hash is kept;
 * anything else is downloaded to a temporary name, checked, and only then moved into place.
 */
export async function fetchModel(terrainPath, dir, { fetchImpl = fetch, log = console.log } = {}) {
  const recipe = modelRecipe(terrainPath);
  let fetched = 0;
  for (const [rel, want] of Object.entries(recipe.files)) {
    const target = path.join(dir, rel);
    if (path.relative(dir, target).startsWith('..')) throw new Error(`${rel}: outside the model directory`);
    if (fs.existsSync(target) && (await sha256(target)) === want) {
      log(`${rel}: already here, hash matches`);
      continue;
    }
    fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
    const url = `${HUB}/${recipe.repo}/resolve/${recipe.revision}/${rel}`;
    log(`${rel}: downloading from ${recipe.repo} at ${recipe.revision.slice(0, 12)}`);
    const res = await fetchImpl(url);
    if (!res.ok || !res.body) throw new Error(`${rel}: the download answered ${res.status}`);
    const tmp = `${target}.part`;
    const hash = createHash('sha256');
    const out = fs.createWriteStream(tmp, { mode: 0o600 });
    const body = Readable.fromWeb(res.body);
    body.on('data', (chunk) => hash.update(chunk));
    await pipeline(body, out);
    const got = hash.digest('hex');
    if (got !== want) {
      fs.rmSync(tmp, { force: true });
      throw new Error(`${rel}: sha256 ${got.slice(0, 12)} is not the terrain's ${want.slice(0, 12)}; not kept`);
    }
    fs.renameSync(tmp, target);
    fetched += 1;
  }
  log(`model ${recipe.key}: ${Object.keys(recipe.files).length} files in place, ${fetched} downloaded`);
  return { key: recipe.key, fetched };
}
