// The second opinion (src/opinion.js) on the terrain-format fixture: the evidence is built from
// the terrain alone, the model's prompt never carries an account, and only a different item is
// reported.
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
import { disagreements, opinionPackets, parseChoice, promptFor } from '../src/opinion.js';

const here = path.dirname(fileURLToPath(import.meta.url));
let n = 0;
const uuid = () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
const ev = (kind, ts, body) => ({ id: uuid(), v: 1, ts, device: 'd', producer: 'tsurukame', kind, ...body });

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sink-opinion-'));
  const file = path.join(dir, 'terrain.sqlite');
  const t = new Database(file);
  t.exec(fs.readFileSync(path.join(here, 'fixtures', 'terrain-format-fixture.sql'), 'utf8'));
  t.close();
  const db = openDatabase(path.join(dir, 'sink.sqlite'), { tz: 'Australia/Brisbane' });
  const ins = db.prepare('INSERT INTO learnt_ref (subject_id, started_at) VALUES (?, ?)');
  for (const id of [20310, 20440, 20450, 20560, 20760, 20770, 21740, 21780, 21820, 21830]) ins.run(id, '2026-09-01T00:00:00.000Z');
  const wrong = (subject, axis, text, ts) => ev('answer', ts, { subject_id: subject, axis, context: 'normal',
    is_correct: false, checker_result: 'incorrect', submitted_text: text, session_id: 's1', encounter_id: uuid() });
  // 未 "end": 末's English, accounted 末. 出る だす: 出す's reading, accounted 出す. 上 "below",
  // accounted Forgot: not an item, so not asked. 未 "x": one character, a give-up, not asked.
  const a1 = wrong(20760, 'meaning', 'end', '2026-09-30T01:00:00Z');
  const a2 = wrong(21830, 'reading', 'だす', '2026-09-30T01:01:00Z');
  const a3 = wrong(20440, 'meaning', 'below', '2026-09-30T01:02:00Z');
  const a4 = wrong(20760, 'meaning', 'x', '2026-09-30T01:03:00Z');
  const note = 'SECRET-ACCOUNT-NOTE';
  const events = [a1, a2, a3, a4,
    ev('annotation', a1.ts, { attempt_id: a1.id, chosen: [20770], chosen_via: ['offered'], note }),
    ev('annotation', a2.ts, { attempt_id: a2.id, chosen: [21820], chosen_via: ['offered'] }),
    ev('annotation', a3.ts, { attempt_id: a3.id, chosen: [], route: ['drew_a_blank'] }),
    ev('annotation', a4.ts, { attempt_id: a4.id, chosen: [20770], chosen_via: ['offered'] }),
  ];
  importLines(db, events.map((e) => JSON.stringify(e)).join('\n'), { source: 't', name: 't' });
  return { db, terrain: openTerrain(file), a1, a2 };
}

test('opinion: evidence from the terrain for each answer accounted with an item, the accounts apart', () => {
  const { db, terrain, a1, a2 } = setup();
  const batch = opinionPackets(db, terrain, { since: '2026-09-30T00:00:00Z' });
  assert.deepEqual(batch.packets.map((p) => p.id), [a1.id, a2.id], 'Forgot and a one-character answer are not asked');
  const [meaning, reading] = batch.packets;
  // The exact English and the exact reading are among the candidates, with how they relate.
  const mo = meaning.candidates.find((c) => c.subject === 20770);
  assert.match(mo.text, /^末 \(kanji\): End; .*visually_similar/);
  const da = reading.candidates.find((c) => c.subject === 21820);
  assert.match(da.text, /^出す \(word\): read だす; .*transitivity_pair/);
  assert.equal(reading.asked.split(':')[0], '出る (word)');
  // The asked item itself is never a candidate.
  assert.ok(!meaning.candidates.some((c) => c.subject === 20760));
  assert.deepEqual(batch.accounts[a1.id].names, ['末']);
});

test('opinion: the prompt carries the evidence and nothing of the account', () => {
  const { db, terrain, a1 } = setup();
  const batch = opinionPackets(db, terrain, { since: '2026-09-30T00:00:00Z' });
  const packet = batch.packets.find((p) => p.id === a1.id);
  assert.deepEqual(Object.keys(packet).sort(), ['asked', 'axis', 'candidates', 'id', 'ts', 'typed']);
  const text = JSON.stringify(promptFor(packet));
  assert.ok(text.includes('The learner typed: end'));
  assert.ok(!text.includes('SECRET-ACCOUNT-NOTE') && !text.includes('offered') && !text.includes(a1.id));
});

test('opinion: only a different item is reported, by characters; no answer is counted apart', () => {
  const { db, terrain, a1, a2 } = setup();
  const batch = opinionPackets(db, terrain, { since: '2026-09-30T00:00:00Z' });
  const [meaning, reading] = batch.packets;
  const keyOf = (p, id) => p.candidates.find((c) => c.subject === id).key;
  assert.equal(parseChoice(`\`\`\`json\n{"choice": "${keyOf(meaning, 20770)}"}\n\`\`\``, meaning), 20770);
  assert.equal(parseChoice('I think it is B', meaning), null, 'only the JSON answer counts');
  const other = reading.candidates.find((c) => c.subject !== 21820).subject;
  const chars = (id) => terrain.db.prepare('SELECT characters FROM subject WHERE id = ?').pluck().get(id);
  const r = disagreements(batch, { [a1.id]: 20770, [a2.id]: other }, chars);
  assert.equal(r.agree, 1);
  assert.equal(r.differ.length, 1);
  assert.deepEqual([r.differ[0].david, r.differ[0].model, r.differ[0].inCandidates], [['出す'], chars(other), true]);
  const none = disagreements(batch, { [a1.id]: null, [a2.id]: 21820 }, chars);
  assert.deepEqual([none.agree, none.unanswered, none.differ.length], [1, 1, 0]);
});

test('opinion: the English with its spelling corrected, or as a verb for a noun, is a candidate', () => {
  const { db, terrain } = setup();
  const wrong = (subject, text, ts) => ev('answer', ts, { subject_id: subject, axis: 'meaning', context: 'normal',
    is_correct: false, checker_result: 'incorrect', submitted_text: text, session_id: 's2', encounter_id: uuid() });
  // 上 "benaeth": 下's Beneath misspelt. 未 "to exit": 出's Exit as a verb. Neither is related to the
  // item asked, so only the loose match puts them among the candidates.
  const b1 = wrong(20440, 'benaeth', '2026-10-01T01:00:00Z');
  const b2 = wrong(20760, 'to exit', '2026-10-01T01:01:00Z');
  importLines(db, [b1, b2,
    ev('annotation', b1.ts, { attempt_id: b1.id, chosen: [20450], chosen_via: ['offered'] }),
    ev('annotation', b2.ts, { attempt_id: b2.id, chosen: [20560], chosen_via: ['offered'] }),
  ].map((e) => JSON.stringify(e)).join('\n'), { source: 't2', name: 't2' });
  const batch = opinionPackets(db, terrain, { since: '2026-10-01T00:00:00Z' });
  const subjects = (id) => batch.packets.find((p) => p.id === id).candidates.map((c) => c.subject);
  assert.ok(subjects(b1.id).includes(20450) && subjects(b1.id).includes(21780), 'Beneath, spelling corrected');
  assert.ok(subjects(b2.id).includes(20560), 'Exit, as "to exit"');
});
