// The mini lens and mini timeline (web/landscape/views/minilens.js, minitime.js): their layouts are
// pure, so they are tested here on a hand-built model. The subjects are invented (no WaniKani data):
// an item at the centre, 200 neighbours joined by a shared part, a few look-alikes (also sharing a
// part), a confusion each way and one with an item the terrain does not link.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { prepare, resolve } from '../web/landscape/lib/model.js';
import { allocateRows, GEOMETRY, inWedge, lensLayout, lensSvg, SECTOR, SPAN } from '../web/landscape/views/minilens.js';
import { calendarDays, localDay, timeLayout, timeSvg, windowWidths } from '../web/landscape/views/minitime.js';

const CENTRE = 1;
const OUT = 2; // the centre was taken for it (accounted), a look-alike
const IN = 3; // taken for the centre (an exact match), a look-alike
const SILENT = 4; // taken for the centre's reading; no link in the terrain
const LOOK = [2, 3, 5, 6, 7];
const PARTS = Array.from({ length: 200 }, (_, i) => 100 + i);

function model({ lesson = '2024-03-01T02:00:00Z', parts = PARTS, stages = undefined } = {}) {
  const ids = [CENTRE, SILENT, ...LOOK, ...parts];
  const subjects = { id: ids, c: ids.map((id) => (id === 7 ? `w${id}xyzw` : `k${id}`)), t: ids.map(() => 'kanji'), l: ids.map((id) => 1 + (id % 5)), m: ids.map((id) => `m${id}`), r: ids.map(() => 'r') };
  const items = Object.fromEntries(ids.map((id) => [id, { s: id === CENTRE ? lesson : '2024-01-01T00:00:00Z', st: 5, pa: id === CENTRE ? '2024-03-20T00:00:00Z' : null }]));
  const relations = {
    shared_component: [...LOOK, ...parts].flatMap((o) => [CENTRE, o]),
    visually_similar: LOOK.flatMap((o) => [CENTRE, o]),
  };
  const day = (d) => `2026-09-${d}`;
  const answers = [
    [day(21), CENTRE, 'meaning', 'normal', 'ok', 2],
    [day(21), CENTRE, 'meaning', 'normal', 'wrong', 1],
    [day(22), CENTRE, 'reading', 'retry', 'wrong', 2],
    [day(22), CENTRE, 'reading', 'normal', 'ok', 1],
    [day(24), CENTRE, 'meaning', 'normal', 'ok', 1],
  ];
  const conf = (at, s, ax, d, extra) => ({ at, enc: at, day: day(d), s, ax, tx: 'x', ctx: 'normal', ...extra });
  const confusions = [
    conf('a1', CENTRE, 'meaning', 21, { acc: [OUT] }),
    conf('a2', IN, 'meaning', 22, { match: [CENTRE] }),
    conf('a3', CENTRE, 'reading', 22, { match: [SILENT] }),
  ];
  const atlas = { terrain: 't', atlas: 'a', levels: [], subjects, maps: {} };
  const learner = { meta: { tz: 'Australia/Brisbane', lastSync: '2026-09-25T00:00:00Z' }, items, answers, confusions, screens: [], relations, stages };
  const M = prepare(atlas, learner);
  return { M, list: resolve(M, { axis: 'both', prov: 'match' }) };
}

const boxesOverlap = (a, b) => Math.abs(a.x - b.x) * 2 < a.w + b.w - 0.01 && Math.abs(a.y - b.y) * 2 < a.h + b.h - 0.01;

for (const large of [false, true]) {
  test(`the lens places every neighbour or counts it, without overlaps (${large ? 'large' : 'compact'})`, () => {
    const { M, list } = model();
    const L = lensLayout(M, list, CENTRE, { large });
    assert.deepEqual(L.sectors.map((s) => s.key), ['look', 'parts', 'sound', 'meaning', 'words', 'twin']);
    assert.equal(L.counts.neighbours, 205);
    const linked = L.nodes.filter((n) => n.sector !== 'silent');
    const counted = L.more.filter((m) => m.sector !== 'silent').reduce((t, m) => t + m.n, 0);
    assert.equal(linked.length + counted, 205);
    assert.equal(new Set(L.nodes.map((n) => n.id)).size, L.nodes.length);
    for (let i = 0; i < linked.length; i += 1) for (let j = i + 1; j < linked.length; j += 1) assert.ok(!boxesOverlap(linked[i], linked[j]), `overlap ${linked[i].id} ${linked[j].id}`);
    for (const n of linked) {
      const a = (Math.atan2(n.y - L.C, n.x - L.C) * 180) / Math.PI;
      assert.ok(Math.abs(a - SECTOR[n.sector]) <= SPAN / 2, `${n.id} outside its sector`);
    }
    // Look-alikes that also share a part sit in the look sector, on ring 2; the parts are ring 1.
    assert.ok(LOOK.every((id) => L.nodes.find((n) => n.id === id)?.sector === 'look'));
    assert.equal(L.sectors.find((s) => s.key === 'look').n, LOOK.length);
    assert.equal(L.sectors.find((s) => s.key === 'parts').n, 200);
    if (!large) assert.ok(L.more.some((m) => m.sector === 'parts'), '200 parts do not fit the compact lens');
    assert.equal(L.sectors.find((s) => s.key === 'parts').mode, 'dot');
  });
}

test('the lens draws confusions as arrows: out solid when accounted, in dashed, the unlinked apart', () => {
  const { M, list } = model();
  const L = lensLayout(M, list, CENTRE, {});
  const out = L.arrows.find((a) => a.other === OUT);
  const inn = L.arrows.find((a) => a.other === IN);
  const silent = L.arrows.find((a) => a.other === SILENT);
  assert.equal(out.dir, 'out');
  assert.equal(out.acc, true);
  assert.equal(out.ax, 'meaning');
  assert.equal(inn.dir, 'in');
  assert.equal(inn.acc, false);
  assert.equal(silent.ax, 'reading');
  for (const id of [OUT, IN, SILENT]) assert.equal(L.nodes.find((n) => n.id === id).shape, 'conf');
  const s = L.nodes.find((n) => n.id === SILENT);
  assert.equal(s.sector, 'silent');
  assert.ok(s.y > L.C + GEOMETRY.compact.wedgeR, 'below the circle');
  assert.ok(L.height > L.width);
});

test('the kinds filter hides sectors but keeps confused neighbours', () => {
  const { M, list } = model();
  const L = lensLayout(M, list, CENTRE, { kinds: new Set(['parts']) });
  assert.equal(L.sectors.find((s) => s.key === 'look').on, false);
  // Look-alikes also share a part, so they move to parts; nothing is in look.
  assert.equal(L.sectors.find((s) => s.key === 'look').n, 0);
  const only = lensLayout(M, list, CENTRE, { kinds: ['sound'] });
  assert.deepEqual([...new Set(only.nodes.map((n) => n.sector))].sort(), ['look', 'silent'], 'only the confused remain');
  assert.equal(only.counts.hidden, 205 - 2);
  const none = lensLayout(M, list, CENTRE, { kinds: ['sound'], keepConfused: false });
  assert.deepEqual(none.nodes.map((n) => n.sector), ['silent']);
});

test('the lens markup has no style attributes and closes every element', () => {
  const { M, list } = model();
  const svg = lensSvg(lensLayout(M, list, CENTRE, {}), { uid: 7 });
  assert.doesNotMatch(svg, /style=|<style|NaN|undefined/);
  const stack = [];
  for (const m of svg.matchAll(/<(\/?)([a-zA-Z]+)[^>]*?(\/?)>/g)) {
    if (m[3]) continue;
    if (m[1]) assert.equal(stack.pop(), m[2]); else stack.push(m[2]);
  }
  assert.equal(stack.length, 0);
  assert.match(svg, /marker id="ml7-m"/);
  assert.match(svg, /marker-end="url\(#ml7-m\)"/);
});

test('rows go to the ring that fits worst, rings in order from the outside', () => {
  const g = GEOMETRY.compact;
  const { radii, guides } = allocateRows(g, [1, 2], (ring, rs) => ({ undrawn: ring === 2 ? Math.max(0, 3 - rs.length) : 0, dots: 0, n: 3 }));
  assert.equal(radii.get(1).length, 1);
  assert.equal(radii.get(2).length, 3);
  assert.equal(radii.get(1)[0], g.rMax);
  assert.ok(Math.min(...radii.get(2)) >= g.rMin);
  assert.ok(guides[0] < radii.get(1)[0] && guides[0] > radii.get(2)[0]);
  // Never more rows than the radius holds.
  const all = allocateRows(g, [1], (ring, rs) => ({ undrawn: 100 - rs.length, dots: 0, n: 100 }));
  assert.ok(g.rMax - Math.min(...all.radii.get(1)) <= g.rMax - g.rMin);
});

test('a box is in a wedge only when all of it is', () => {
  const C = 100;
  const a0 = (-60 * Math.PI) / 180;
  const a1 = (-30 * Math.PI) / 180;
  const at = (r, deg) => ({ x: C + r * Math.cos((deg * Math.PI) / 180), y: C + r * Math.sin((deg * Math.PI) / 180), w: 4, h: 4 });
  assert.ok(inWedge(at(50, -45), C, 20, 80, a0, a1));
  assert.ok(!inWedge(at(50, -10), C, 20, 80, a0, a1));
  assert.ok(!inWedge(at(90, -45), C, 20, 80, a0, a1));
  assert.ok(!inWedge(at(15, -45), C, 20, 80, a0, a1));
});

test('days and local days', () => {
  assert.deepEqual(calendarDays('2026-09-29', '2026-10-02'), ['2026-09-29', '2026-09-30', '2026-10-01', '2026-10-02']);
  assert.deepEqual(calendarDays(undefined, undefined), []);
  assert.equal(localDay('2026-09-21T15:00:00Z', 'Australia/Brisbane'), '2026-09-22');
});

test('the timeline: coarse columns before the capture, then one per captured day', () => {
  const { M, list } = model();
  const T = timeLayout(M, list, CENTRE, {});
  assert.deepEqual(T.cols.map((c) => c.day), ['2024-03-01', '2024-03-20', '2026-09-21', '2026-09-22', '2026-09-24']);
  assert.deepEqual(T.cols.map((c) => c.coarse), [true, true, false, false, false]);
  assert.deepEqual(T.cols.map((c) => c.stage), [1, 5, 5, 5, 5], 'lesson, passed, then the stage carried on');
  assert.equal(T.passedAt, 1);
  const [, , d21, d22] = T.cols;
  assert.deepEqual([d21.meaning.ok, d21.meaning.wrong, d21.meaning.wrongClean], [2, 1, 1]);
  assert.deepEqual([d22.reading.wrong, d22.reading.wrongClean], [2, 0]);
  assert.equal(d21.conf[0].tgt, OUT);
  assert.equal(d22.taken, 1, 'IN was taken for it that day');
  assert.equal(T.windowed, false, 'five columns fit at the target width');
  for (const m of [0, 1]) assert.doesNotMatch(timeSvg(T, { focus: 2, m }).svg, /style=|<style|NaN|undefined/);
  // The waffle: a square per answer (wrong filled, a retry outlined, right faint), and what it was
  // taken for inside the column (solid when accounted).
  const svg = timeSvg(T, { glyph: (o) => M.glyph(o) }).svg;
  assert.equal((svg.match(/mt-sq mt-sq-w ml-ax-meaning/g) ?? []).length, 1, 'a clean wrong answer, a filled square');
  assert.equal((svg.match(/mt-sq mt-sq-r ml-ax-reading/g) ?? []).length, 2, 'two retries, outlined squares');
  assert.equal((svg.match(/mt-sq mt-sq-o/g) ?? []).length, 4, 'four right answers, faint squares');
  assert.match(svg, new RegExp(`class="ml-g mt-conf"[^>]*>${M.glyph(OUT)}<`), 'taken for OUT, accounted');
});

test('the timeline: a recorded stage sets its day and carries on to the next', () => {
  const { M, list } = model({ stages: { [CENTRE]: [['2026-09-22', 4]] } });
  const T = timeLayout(M, list, CENTRE, {});
  assert.deepEqual(T.cols.map((c) => c.stage), [1, 5, 5, 4, 4]);
});

test('the timeline: a lesson inside the capture is marked on its captured day', () => {
  const { M, list } = model({ lesson: '2026-09-22T01:00:00Z', parts: [] });
  const T = timeLayout(M, list, CENTRE, { large: true });
  const lesson = T.cols.find((c) => c.ms.includes('lesson'));
  assert.equal(lesson?.day, '2026-09-22');
  assert.equal(lesson.coarse, false, 'inside the capture, the lesson is a captured day');
});

test('the window: even when everything fits; otherwise a window at the target width, the rest narrower', () => {
  const even = windowWidths(10, 560, 26, 5);
  assert.ok(even.every((w) => Math.abs(w - 56) < 1e-9));
  const w = windowWidths(60, 560, 26, 30);
  assert.ok(Math.abs(w.reduce((a, b) => a + b, 0) - 560) < 1e-6, 'fills the span');
  assert.ok(Math.abs(w[30] - 26) < 0.5, 'the window keeps the target width');
  assert.ok(w[0] < w[15] && w[15] < w[30], 'narrower with distance from the window');
  assert.ok(w[59] < w[45], 'on both sides');
});

