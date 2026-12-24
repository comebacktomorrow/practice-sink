// Each part of a writing against the model (src/writingform.js). A made-up two-part kanji in KanjiVG's 109 box, written
// with its right part squeezed and dropped: the expectations are worked out from how it was written, by hand.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { alignmentReadings, alignmentsOf, easedRatio, FORM_LIMITS, fit, formNotes, parentFinder, partForms, resample, splitHook, splitTyped, strokeForms, toCell, writerStrokes } from '../src/writingform.js';

// Left part: strokes 1 and 2 (a horizontal and a vertical); right part: strokes 3 and 4 (the same, further right).
const MODEL = {
  1: [[15, 40], [45, 40]], 2: [[30, 20], [30, 90]],
  3: [[60, 40], [95, 40]], 4: [[78, 20], [78, 90]],
};
const PARTS = [
  { position: 0, element: 'L', path: 'left', depth: 1, strokes: [[1, 2]] },
  { position: 1, element: 'R', path: 'right', depth: 1, strokes: [[3, 4]] },
  { position: 2, element: 'r', path: 'right/top', depth: 2, strokes: [[3, 3]] },
];

/** The model as written: the right part's width times `sx` about its middle, and moved down by `dy` cells. */
function written(sx, dy) {
  const right = [3, 4].flatMap((n) => MODEL[n].map(toCell));
  const cx = right.reduce((a, p) => a + p[0], 0) / right.length;
  return [1, 2, 3, 4].map((n) => MODEL[n].map(toCell).map(([x, y]) => (n >= 3 ? [cx + (x - cx) * sx, y + dy] : [x, y])));
}

test('a part written to the model reads as the model', () => {
  const f = partForms({ ink: written(1, 0), judge: 'context', cellPx: 640 }, MODEL, PARTS);
  for (const pos of [0, 1, 2]) {
    assert.ok(Math.abs(f[pos].w - 1) < 0.02 && Math.abs(f[pos].h - 1) < 0.02, `${pos}: ${JSON.stringify(f[pos])}`);
    assert.ok(Math.abs(f[pos].dx) < 0.05 && Math.abs(f[pos].dy) < 0.05 && f[pos].shape < 0.05, `${pos}: ${JSON.stringify(f[pos])}`);
  }
});

test('the squeezed, dropped right part reads as narrow and low against the kanji; the left one moves a little the other way, as the whole-kanji fit shares it out', () => {
  // 640 px cell = 100 mm; dropped 0.03 cells = 3 mm before the whole-kanji fit takes its share
  const f = partForms({ ink: written(0.7, 0.03), judge: 'context', cellPx: 640 }, MODEL, PARTS);
  assert.ok(f[1].w > 0.62 && f[1].w < 0.8, `right width ${f[1].w}`);
  assert.ok(Math.abs(f[1].h - 1) < 0.05, `right height ${f[1].h}`);
  assert.ok(f[1].dy > 0.8, `right is lower: ${f[1].dy} mm`);
  assert.ok(f[0].dy < 0 && Math.abs(f[0].w - 1) < 0.25, `left: ${JSON.stringify(f[0])}`);
  assert.equal(f[1].unit, 'mm');
});

test('a part is measured against its parent: the right part\'s own stroke is not squeezed within it', () => {
  // stroke 3 is the right part's horizontal; squeezing the whole right part squeezes it too, but within the right part
  // it is as wide as it should be, so the part inside reads as the model and only its parent reads as narrow
  const f = partForms({ ink: written(0.7, 0), judge: 'context', cellPx: 640 }, MODEL, PARTS);
  assert.ok(Math.abs(f[2].w - 1) < 0.05, `the part inside: ${JSON.stringify(f[2])}`);
});

test('a recall is read through the judge\'s matching, written backwards and out of order', () => {
  const ink = written(1, 0);
  const shuffled = [ink[1], ink[0].slice().reverse(), ink[3], ink[2]];
  const facts = [{ i: 0, user: 1, status: 'ok', backwards: true }, { i: 1, user: 0, status: 'ok' }, { i: 2, user: 3, status: 'ok' },
    { i: 3, user: 2, status: 'wrong' }, { i: 4, user: null, status: 'missing' }];
  const mine = writerStrokes({ ink: shuffled, judge: 'recall', strokeFacts: facts });
  assert.deepEqual([...mine.keys()].sort(), [1, 2, 3, 4]);
  assert.deepEqual(mine.get(1)[0].map((v) => +v.toFixed(4)), toCell([15, 40]).map((v) => +v.toFixed(4)));
  const f = partForms({ ink: shuffled, judge: 'recall', strokeFacts: facts, cellPx: 640 }, MODEL, PARTS);
  assert.ok(Math.abs(f[0].w - 1) < 0.02 && f[0].shape < 0.05, JSON.stringify(f[0]));
});

test('no ink, no parts; and a flat part takes the scale of both axes', () => {
  assert.deepEqual(partForms({ ink: null, judge: 'context' }, MODEL, PARTS), {});
  const flat = fit(resample([[0, 0], [1, 0]], 5).map((p) => [p, [p[0] * 2, 0.5]]));
  assert.equal(+flat.ax.toFixed(6), 2);
  assert.equal(+flat.ay.toFixed(6), 2);   // no height to scale by: the one scale there is
});

test('a part\'s parent is the nearest part before it one level up, not the one whose path it starts with', () => {
  // 識 as the terrain has it: 戠's 音 and 戈 are both right/-; 弋 belongs to 戈, not to 音
  const rows = [[0, '言', 'left', 1], [1, '口', 'left/-', 2], [2, '戠', 'right', 1], [3, '音', 'right/-', 2], [4, '立', 'right/-/top', 3],
    [7, '日', 'right/-/bottom', 3], [8, '戈', 'right/-', 2], [9, '弋', 'right/-/-', 3], [10, '丿', 'right/-/-', 3]]
    .map(([position, element, path, depth]) => ({ position, element, path, depth, strokes: [[1, 1]] }));
  const parentOf = parentFinder(rows);
  const name = (pos) => parentOf(rows.find((r) => r.position === pos))?.element ?? null;
  assert.deepEqual([0, 1, 3, 4, 7, 8, 9, 10].map(name), [null, '言', '戠', '音', '音', '戠', '戈', '戈']);
});

test('each stroke against the model\'s, signed: a vertical turned clockwise, a horizontal moved, both read back', () => {
  const ink = written(1, 0);
  // stroke 2, the left vertical, turned 15° clockwise about its start: its foot swings left
  const [x0, y0] = ink[1][0];
  const t = (15 * Math.PI) / 180;
  ink[1] = ink[1].map(([x, y]) => [x0 + (x - x0) * Math.cos(t) - (y - y0) * Math.sin(t), y0 + (x - x0) * Math.sin(t) + (y - y0) * Math.cos(t)]);
  // stroke 3, the right horizontal, moved 0.02 cells down (2 mm in a 640 px cell)
  ink[2] = ink[2].map(([x, y]) => [x, y + 0.02]);
  const f = strokeForms({ ink, judge: 'context', cellPx: 640 }, MODEL);
  assert.ok(f[2].angle > 12 && f[2].angle < 17, `stroke 2 turned ${f[2].angle}°`);
  assert.ok(Math.abs(f[1].angle) < 2 && Math.abs(f[4].angle) < 2, 'the others are not turned');
  assert.ok(f[3].sy > 1 && f[3].ey > 1, `stroke 3 is low: ${f[3].sy}, ${f[3].ey} mm`);
  // a quarter of this kanji's ink turned by 15° still tugs the frame a little, robust as it is; in a real kanji of many
  // strokes, less
  assert.ok(Math.abs(f[3].len - 1) < 0.08, `and about as long as the model's: ${f[3].len}`);
});

test('the model\'s alignments: the two horizontals level (two bars are a design); the uprights\' tops are two edges meeting, which needs a third; and a writing that breaks one', () => {
  const lines = alignmentsOf(MODEL, PARTS);
  const level = lines.find((l) => l.axis === 'y' && l.members.map((m) => m.n).sort().join() === '1,3');
  assert.ok(level && Math.abs(level.at - 40) < 0.01, JSON.stringify(lines));
  assert.ok(!lines.some((l) => l.axis === 'y' && Math.abs(l.at - 20) < 0.01), 'two tops alone may be chance');
  assert.ok(lines.every((l) => l.members.every((m) => m.kind === l.members[0].kind)), 'like with like');
  assert.ok(lines.every((l) => new Set(l.members.map((m) => m.part)).size >= 2), 'every line joins two parts');
  const ink = written(1, 0);
  ink[2] = ink[2].map(([x, y]) => [x, y + 0.03]);   // the right horizontal 3 mm low in a 640 px cell
  const at = lines.indexOf(level);
  const r = alignmentReadings({ ink, judge: 'context', cellPx: 640 }, MODEL, lines)[at];
  const three = level.members.findIndex((m) => m.n === 3);
  assert.ok(r[three] > 2, `stroke 3 sits ${r[three]} mm off the line`);
  assert.ok(alignmentReadings({ ink: written(1, 0), judge: 'context', cellPx: 640 }, MODEL, lines)[at].every((v) => Math.abs(v) < 0.2), 'kept when written to the model');
});

test('a hook is told from the body of its stroke; a turn into a second run is not a hook', () => {
  // a long stroke down and to the right, flicking up at the end, as 戈's has (KanjiVG's 識 stroke 17, roughly)
  const slanting = [[62, 20], [66, 40], [72, 60], [78, 80], [80, 88], [81, 84], [82, 80]];
  const a = splitHook(slanting);
  assert.deepEqual(a.body[a.body.length - 1], [80, 88], 'the body ends where the stroke turns');
  assert.deepEqual(a.hook, [[80, 88], [81, 84], [82, 80]]);
  // a vertical with a hook to the left at its foot (亅)
  const vertical = [[50, 10], [50, 50], [50, 90], [47, 87], [44, 84]];
  assert.deepEqual(splitHook(vertical).body[splitHook(vertical).body.length - 1], [50, 90]);
  // across and then down (㇕): a second run at a right angle, not a hook
  assert.equal(splitHook([[10, 20], [50, 20], [90, 20], [90, 50], [90, 80]]).hook, null);
  // a plain stroke has none
  assert.equal(splitHook([[10, 50], [50, 50], [90, 50]]).hook, null);
});

test('a hooked stroke is measured on its body, and its hook apart: a long flick is a long hook, not a stroke ending high', () => {
  const model = { 1: [[20, 20], [40, 50], [60, 80], [62, 76]], 2: [[20, 90], [90, 90]] };
  const ink = [model[1].map(toCell), model[2].map(toCell)];
  // the same stroke, its flick three times as long
  ink[0] = [...model[1].slice(0, 3), [64, 68]].map(toCell);
  const f = strokeForms({ ink, judge: 'context', cellPx: 640 }, model);
  assert.ok(Math.abs(f[1].ey) < 1 && Math.abs(f[1].ex) < 1, `the body ends where the model's does: ${f[1].ex}, ${f[1].ey}`);
  assert.ok(f[1].hook.ratio > 2.5 && f[1].hook.dmm > 3, JSON.stringify(f[1].hook));
});

test('a stroke of a known type is split into a hook only where KanjiVG types it as hooked', () => {
  // 罪's stroke 2 as KanjiVG draws it (㇕a): across, a small corner, then down and a little left
  const turn = [[23, 18], [60, 15], [85, 13], [88, 16], [86, 22], [84, 28], [82, 32]];
  assert.equal(splitTyped(turn, '㇕a').hook, null, 'a turn is not a hook');
  // the same geometry, typed as a hook down (㇚), keeps whatever splitHook reads
  assert.deepEqual(splitTyped(turn, '㇚'), splitHook(turn));
  assert.deepEqual(splitTyped(turn, null), splitHook(turn), 'type unknown: the geometry decides');
});

test('form notes: what is past the limits, each about a stroke, a part or a line; a stroke that failed is the verdict\'s', () => {
  const meta = { types: { 1: '㇐', 2: '㇑', 3: '㇔', 4: '㇂' }, parts: PARTS, alignments: [{ axis: 'y', members: [{ n: 1, kind: 'level' }, { n: 3, kind: 'level' }] }] };
  const w = {
    tries: [
      { i: 0, ok: true, m: { shape: 0.01, angle: 20, place: 0.02, len: 1.1 } },     // a line turned 20°: past 15
      { i: 1, ok: false, m: { shape: 0.09, angle: 40, place: 0.2, len: 0.3 } },     // failed: not the form's
      { i: 2, ok: true, m: { shape: 0.01, angle: 20, place: 0.02, len: 1 } },        // a dot turned 20°: past 15 too
      { i: 3, ok: true, m: { shape: 0.035, angle: 0, place: 0.02, len: 0.6 } },      // shape and short
    ],
    strokeForms: { 4: { hook: { ratio: 2.8 } } },
    parts: { 0: { w: 1.3, h: 0.95, dx: 0.5, dy: 0.2, unit: 'mm', mw: 0.5, mh: 0.5 }, 1: { w: 1, h: 0.7, dx: 4, dy: 0, unit: 'mm', mw: 0.5, mh: 0.6 } },
    aligns: [[-3, 6]],
  };
  const keys = (notes) => notes.map((x) => `${x.key}:${x.n ?? `p${x.part}`}`).sort();
  // D28: no "hook too long" and no dot's turn, whatever the limits say (Sumi's form-layer-check holds the same)
  assert.deepEqual(keys(formNotes(w, meta)), ['align:3', 'partShift:p1', 'shape:4', 'short:4', 'tall:p1', 'turn:1', 'wide:p0']);
  assert.deepEqual(keys(formNotes(w, meta, { hookLong: 1.91, turnDot: 15 })), keys(formNotes(w, meta)));
  // a dot's turn has its own limit
  assert.ok(!keys(formNotes(w, meta, { turnDot: 25 })).includes('turnDot:3'));
  const wide = formNotes(w, meta).find((x) => x.key === 'wide');
  assert.deepEqual([wide.element, +wide.w.toFixed(3), wide.strokes], ['L', 1.25, [1, 2]]);
  // a thin part: a model width of 0.05 cells written 0.08 wide is ×1.6 plainly, ×1.2 eased, so not past 0.2
  const thin = { ...w, parts: { 0: { w: 1.6, h: 1, dx: 0, dy: 0, unit: 'mm', mw: 0.05, mh: 0.5 } } };
  assert.ok(!formNotes(thin, meta).some((x) => x.key === 'wide'), 'eased');
  assert.ok(formNotes(thin, meta, { partSlack: 0 }).some((x) => x.key === 'wide'), 'not eased');
  assert.equal(+easedRatio(1.6, 0.05, 0.1).toFixed(3), 1.2);
  assert.equal(FORM_LIMITS.align, 5);
});

test('each part carries the model part\'s own width and height, for easing a thin one', () => {
  const f = partForms({ ink: written(1, 0), judge: 'context', cellPx: 640 }, MODEL, PARTS);
  assert.ok(Math.abs(f[2].mh) < 1e-9 && f[2].mw > 0.2, `the right part's horizontal has width and no height: ${JSON.stringify(f[2])}`);
});

test('a free end is no place to line up on: a bar\'s end against a dot\'s start in another part is not an alignment', () => {
  // two parts: a bar ending at x 85 in the top part, and below it two uprights in the bottom part, at x 85 and 60;
  // the uprights' lines are a design kind, but the bar's end only meets them by chance
  const model = { 1: [[20, 30], [85, 30]], 2: [[20, 30], [20, 60]], 3: [[85, 70], [85, 95]], 4: [[60, 70], [60, 95]], 5: [[86, 30], [86, 50]] };
  const parts = [{ position: 0, element: 'A', path: 'top', depth: 1, strokes: [[1, 2], [5, 5]] }, { position: 1, element: 'B', path: 'bottom', depth: 1, strokes: [[3, 4]] }];
  const lines = alignmentsOf(model, parts, 5, { 1: '㇐', 2: '㇑', 3: '㇑', 4: '㇑', 5: '㇑' });
  assert.ok(lines.some((l) => l.axis === 'x' && l.members.map((m) => m.n).sort().join() === '3,5'), `the two uprights on one line: ${JSON.stringify(lines)}`);
  assert.ok(!lines.some((l) => l.members.some((m) => m.n === 1 && (m.kind === 'end' || m.kind === 'right'))), 'the bar\'s end is free');
});
