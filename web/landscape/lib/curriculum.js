// The curriculum map: WaniKani's own order, the control (VISUALISATION-REPORT.md §9). One column
// per level, left to right; down each column radicals, then kanji, then words, each in subject order.
// Page-only: it is not in the atlas and the sink computes no statistics on it, so it is added to the
// model here, after `prepare`, in the same shape as an atlas map. Its regions are the curriculum's
// own: WaniKani's ten-level stages, the levels, and each level's three kinds of item.

const STAGES = ['Pleasant', 'Painful', 'Death', 'Hell', 'Paradise', 'Reality'];
const KIND = { radical: 0, kanji: 1, vocabulary: 2, kana_vocabulary: 2 };
const KIND_NAME = ['radicals', 'kanji', 'words'];
const X0 = -1.05;
const X1 = 1.05;
const Y0 = -0.95;
const Y1 = 0.95;

/** Adds `M.maps.curriculum`. Positions every subject the atlas has; regions nest exactly. */
export function addCurriculum(M) {
  const n = M.index.size;
  const x = new Array(n).fill(null);
  const y = new Array(n).fill(null);
  const byLevel = new Map();
  for (const [id, i] of M.index) {
    const it = M.item(id);
    if (!it || !Number.isInteger(it.l)) continue;
    (byLevel.get(it.l) ?? byLevel.set(it.l, []).get(it.l)).push({ id, i, k: KIND[it.t] ?? 3 });
  }
  const levels = [...byLevel.keys()].sort((a, b) => a - b);
  const top = levels.at(-1) ?? 60;
  const colX = (lv) => X0 + ((X1 - X0) * (lv - 1)) / Math.max(1, top - 1);
  const tallest = Math.max(1, ...[...byLevel.values()].map((l) => l.length));
  const step = (Y1 - Y0) / tallest;

  const regions = [];
  const regionOf = new Array(n).fill(null);
  const add = (r) => { regions.push({ linked: 1, ...r, id: regions.length + 1 }); return regions.length; };
  const stageId = new Map();
  for (const lv of levels) {
    const s = Math.floor((lv - 1) / 10);
    if (!stageId.has(s)) {
      const from = s * 10 + 1;
      const to = Math.min(top, s * 10 + 10);
      stageId.set(s, add({ level: 1, parent: null, name: `${STAGES[s] ?? `stage ${s + 1}`} (${from}–${to})`, x: (colX(from) + colX(to)) / 2, y: 0, radius: (colX(to) - colX(from)) / 2 + 0.02, members: 0 }));
    }
    const members = byLevel.get(lv).sort((a, b) => a.k - b.k || a.id - b.id);
    const levelRegion = add({ level: 2, parent: stageId.get(s), name: `level ${lv}`, x: colX(lv), y: Y0 + (step * members.length) / 2, radius: (step * members.length) / 2, members: members.length });
    regions[stageId.get(s) - 1].members += members.length;
    for (let k = 0; k < 3; k += 1) {
      const these = members.filter((m) => Math.min(m.k, 2) === k);
      if (!these.length) continue;
      const first = members.indexOf(these[0]);
      const r = add({ level: 3, parent: levelRegion, name: `${KIND_NAME[k]} ${lv}`, x: colX(lv), y: Y0 + step * (first + these.length / 2), radius: (step * these.length) / 2, members: these.length });
      for (const m of these) regionOf[m.i] = r;
    }
    members.forEach((m, rank) => { x[m.i] = colX(lv); y[m.i] = Y0 + step * (rank + 0.5); });
  }

  const regionById = new Map(regions.map((r) => [r.id, r]));
  const at = new Map([1, 2, 3].map((lv) => [lv, new Map()]));
  for (const [id, i] of M.index) {
    for (let r = regionById.get(regionOf[i]); r; r = r.parent === null ? null : regionById.get(r.parent)) at.get(r.level).set(id, r.id);
  }
  const children = new Map();
  for (const r of regions) if (r.parent !== null) (children.get(r.parent) ?? children.set(r.parent, []).get(r.parent)).push(r.id);
  M.maps.curriculum = {
    gap: step, x, y, region: regionOf, regions, regionById, regionAt: at, children,
    levels: [
      { level: 1, name: 'stage', regions: stageId.size, description: "WaniKani's ten-level stages." },
      { level: 2, name: 'level', regions: levels.length, description: 'One WaniKani level per column.' },
      { level: 3, name: 'kind', regions: regions.filter((r) => r.level === 3).length, description: "A level's radicals, kanji or words." },
    ],
    // The level of each column, drawn by the map at its head.
    columns: levels.map((lv) => ({ label: String(lv), x: colX(lv), y: Y0 + step * byLevel.get(lv).length })),
    columnTop: Y0,
    pos: (id) => { const i = M.index.get(id); return i === undefined ? null : [x[i], y[i]]; },
  };
  return M.maps.curriculum;
}
