// The rule audit of item accounts (src/ruleaudit.js; japanese-apps D32) on the terrain-format
// fixture, its place in the batch report, and the second opinion's report set beside it (D33).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import { openDatabase } from '../src/db.js';
import { importLines } from '../src/ingest.js';
import { openTerrain } from '../src/readingsplit.js';
import { ruleAudit } from '../src/ruleaudit.js';
import { batchReport } from '../src/batchreport.js';
import { opinionPackets, report } from '../src/opinion.js';

const here = path.dirname(fileURLToPath(import.meta.url));
let n = 0;
const uuid = () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
const ev = (kind, ts, body) => ({ id: uuid(), v: 1, ts, device: 'd', producer: 'tsurukame', kind, ...body });

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sink-ruleaudit-'));
  const file = path.join(dir, 'terrain.sqlite');
  const t = new Database(file);
  t.exec(fs.readFileSync(path.join(here, 'fixtures', 'terrain-format-fixture.sql'), 'utf8'));
  const subjects = t.prepare('SELECT id, characters, type FROM subject').all();
  t.close();
  const db = openDatabase(path.join(dir, 'sink.sqlite'), { tz: 'Australia/Brisbane' });
  const ref = db.prepare('INSERT INTO subject_ref (id, characters, type, level) VALUES (?, ?, ?, 1)');
  for (const s of subjects) ref.run(s.id, s.characters, s.type);
  const ins = db.prepare('INSERT INTO learnt_ref (subject_id, started_at) VALUES (?, ?)');
  // Learnt: 上 (kanji), 末, 挙, 上げる, 挙げる, 出す. Not learnt: 抹, the word 上.
  for (const id of [20440, 20770, 21410, 21750, 22570, 21820]) ins.run(id, '2026-09-01T00:00:00.000Z');
  ins.run(22620, '2026-12-01T00:00:00.000Z'); // 越す: started after the answers below
  return { db, terrain: openTerrain(file) };
}

/** A wrong answer at minute `m` and its in-review account naming `chosen`. */
function answered(subject, axis, text, m, chosen) {
  const ts = `2026-10-01T01:${String(m).padStart(2, '0')}:00Z`;
  const a = ev('answer', ts, { subject_id: subject, axis, context: 'normal', is_correct: false,
    checker_result: 'incorrect', submitted_text: text, session_id: 's1', encounter_id: uuid() });
  return [a, ev('annotation', ts, { session_id: 's1', attempt_id: a.id, chosen, chosen_via: ['offered'] })];
}

function load(db, cases) {
  const events = cases.flat();
  importLines(db, events.map((e) => JSON.stringify(e)).join('\n'), { source: `t${++n}`, name: 't' });
  return cases.map(([a]) => a.id);
}

test('rule audit: flags an account whose answer is exactly another learnt item\'s, and only that', () => {
  const { db, terrain } = setup();
  const [flagged, named, toIgnored, short, reading, katakana, unlearnt, sameChars, forgot, oneChar] = load(db, [
    answered(20760, 'meaning', 'end', 0, [21690]), // 未 "end" accounted 抹: "End" is 末's -> flag
    answered(20760, 'meaning', 'End ', 1, [20770]), // accounted 末, which owns it -> no flag
    answered(22470, 'meaning', 'to raise', 2, [21410]), // 挙がる "to raise" accounted 挙 "Raise": "to" ignored -> no flag
    answered(21830, 'reading', 'だす', 3, [20560]), // 出る だす accounted 出: two morae, under the floor -> no flag
    answered(21770, 'reading', 'あげる', 4, [20440]), // 上る あげる accounted 上: 上げる's and 挙げる's -> flag
    answered(21770, 'reading', 'アゲル', 5, [21750]), // katakana folded, accounted 上げる -> no flag
    answered(21830, 'meaning', 'to exceed', 6, [20560]), // 越す's English, not learnt by then -> no flag
    answered(20450, 'meaning', 'above', 7, [21740]), // the word 上 for the kanji 上: same characters -> no flag
    answered(20440, 'meaning', 'below', 8, []), // Forgot: not an item account, not read
    answered(20760, 'meaning', 'x', 9, [20770]), // a give-up: not read
  ]);
  const r = ruleAudit(db, terrain, { since: '2026-10-01T00:00:00Z' });
  assert.equal(r.checked, 8);
  assert.deepEqual(r.flags.map((f) => f.attempt_id), [flagged, reading]);
  assert.deepEqual(r.flags[0].owners, [20770]);
  assert.deepEqual(r.flags[0].named, [21690]);
  assert.deepEqual(r.flags[1].owners, [21750, 22570]);
  for (const id of [named, toIgnored, short, katakana, unlearnt, sameChars, forgot, oneChar]) {
    assert.ok(!r.flags.some((f) => f.attempt_id === id));
  }

  // In the batch report: a flag per account, named; not checked without a terrain.
  const b = batchReport(db, { since: '2026-10-01T00:00:00Z', until: '2026-10-02', terrain });
  assert.equal(b.ruleAudit.checked, 8);
  assert.deepEqual(b.ruleAudit.flags.map((f) => [f.characters, f.named, f.owners]),
    [['未 (kanji)', ['抹'], ['末']], ['上る', ['上 (kanji)'], ['上げる', '挙げる']]]);
  assert.equal(b.flags.filter((f) => f.what === 'rule audit').length, 2);
  assert.equal(batchReport(db, { since: '2026-10-01T00:00:00Z', until: '2026-10-02', terrain: null }).ruleAudit, null);
});

test('second opinion: readings apart from meanings, and the rule\'s flags set beside the disagreements', () => {
  const { db, terrain } = setup();
  const [mean, read, other] = load(db, [
    answered(20760, 'meaning', 'end', 0, [21690]), // the rule flags it; the model will say 末
    answered(21770, 'reading', 'あげる', 1, [20440]), // the rule flags it; the model will agree with David
    answered(21830, 'reading', 'だす', 2, [21820]), // no flag; the model will differ
  ]);
  const batch = opinionPackets(db, terrain, { since: '2026-10-01T00:00:00Z' });
  const flags = ruleAudit(db, terrain, { since: '2026-10-01T00:00:00Z' }).flags;
  batch.ruleFlags = flags.map((f) => ({ id: f.attempt_id, ts: f.ts, axis: f.axis, asked: '', typed: f.typed, named: [], owners: [] }));
  const chars = (id) => terrain.db.prepare('SELECT characters FROM subject WHERE id = ?').pluck().get(id);
  const r = report(batch, { [mean]: 20770, [read]: 20440, [other]: 20560 }, chars);
  assert.deepEqual([r.meaning.asked, r.meaning.differ.length, r.reading.asked, r.reading.differ.length], [1, 1, 2, 1]);
  assert.equal(r.meaning.differ[0].ruleFlagged, true);
  assert.equal(r.reading.differ[0].ruleFlagged, false);
  assert.deepEqual(r.rule.ruleOnly.map((f) => f.id), [read]);
  assert.deepEqual(r.tally, { read: 2, meaning: 1, reading: 1, flags: 2, both: 1 });
  // An older sink sends no flags: the split still holds and the rule is reported as not run.
  delete batch.ruleFlags;
  const old = report(batch, { [mean]: 20770, [read]: 20440, [other]: 20560 }, chars);
  assert.equal(old.rule, null);
  assert.equal(old.tally.flags, null);
});
