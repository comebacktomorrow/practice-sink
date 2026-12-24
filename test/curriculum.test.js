// The curriculum map (web/landscape/lib/curriculum.js): a column per WaniKani level, regions that
// nest exactly, every subject placed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { addCurriculum } from '../web/landscape/lib/curriculum.js';

function fakeModel(subjects) {
  const items = new Map(subjects.map((s) => [s.id, s]));
  return { index: new Map(subjects.map((s, i) => [s.id, i])), item: (id) => items.get(id) ?? null, maps: {} };
}

test('curriculum: one column per level, radicals then kanji then words down it', () => {
  const M = fakeModel([
    { id: 3, l: 1, t: 'vocabulary' }, { id: 1, l: 1, t: 'radical' }, { id: 2, l: 1, t: 'kanji' },
    { id: 5, l: 2, t: 'kanji' }, { id: 4, l: 2, t: 'radical' }, { id: 6, l: 11, t: 'kana_vocabulary' },
  ]);
  const c = addCurriculum(M);
  const at = (id) => c.pos(id);
  assert.equal(at(1)[0], at(2)[0]);
  assert.ok(at(1)[1] < at(2)[1] && at(2)[1] < at(3)[1]);
  assert.ok(at(1)[0] < at(4)[0] && at(4)[0] < at(6)[0]);
  assert.deepEqual(c.columns.map((x) => x.label), ['1', '2', '11']);
  for (const [id] of M.index) assert.notEqual(c.pos(id)[0], null);
});

test('curriculum: stages hold levels, levels hold kinds, and membership follows the parents', () => {
  const M = fakeModel([{ id: 1, l: 1, t: 'radical' }, { id: 2, l: 1, t: 'kanji' }, { id: 3, l: 12, t: 'kanji' }]);
  const c = addCurriculum(M);
  for (const r of c.regions) {
    if (r.parent === null) { assert.equal(r.level, 1); continue; }
    assert.equal(c.regionById.get(r.parent).level, r.level - 1);
  }
  for (const [id] of M.index) {
    const fine = c.regionById.get(c.regionAt.get(3).get(id));
    assert.equal(c.regionAt.get(2).get(id), fine.parent);
    assert.equal(c.regionAt.get(1).get(id), c.regionById.get(fine.parent).parent);
  }
  assert.notEqual(c.regionAt.get(1).get(1), c.regionAt.get(1).get(3));
  assert.equal(c.regionById.get(c.regionAt.get(2).get(3)).name, 'level 12');
});
