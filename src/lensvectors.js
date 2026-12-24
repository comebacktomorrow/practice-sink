// The lens vectors (bin/lens-vectors): what web/landscape/views/minilens.js `lensLayout` makes of
// one item, in a form the fork's ItemLens.swift can be held to. A case is the subjects around the
// item (characters, type, level, stage), the relations among them by type, its mix-ups, and the
// options; the expectation is the layout's sectors, nodes, "+N" counts, rings and arrows, with
// every coordinate rounded to a thousandth.

import { prepare } from '../web/landscape/lib/model.js';
import { lensLayout } from '../web/landscape/views/minilens.js';

const r3 = (v) => Math.round(v * 1000) / 1000;

/** The case's model: a hand-built atlas and learner, as test/minilens.test.js builds one. */
export function lensModel(c) {
  const ids = c.subjects.map((s) => s.id);
  const subjects = {
    id: ids, c: c.subjects.map((s) => s.c), t: c.subjects.map((s) => s.t), l: c.subjects.map((s) => s.l),
    m: c.subjects.map(() => ''), r: c.subjects.map(() => ''),
  };
  const items = Object.fromEntries(c.subjects.map((s) => [s.id, { s: s.learnt === false ? null : '2024-01-01T00:00:00Z', st: s.st ?? 5 }]));
  const atlas = { terrain: 't', atlas: 'a', levels: [], subjects, maps: {} };
  const learner = { meta: { tz: 'UTC' }, items, answers: [], confusions: [], screens: [], relations: c.relations };
  return prepare(atlas, learner);
}

export function lensCase(c) {
  const M = lensModel(c);
  const L = lensLayout(M, c.list, c.id, { close: Boolean(c.close) });
  return {
    sectors: L.sectors.map((s) => ({ key: s.key, n: s.n, drawn: s.drawn, mode: s.mode, ...(s.total !== undefined ? { total: s.total } : {}) })),
    nodes: L.nodes.map((n) => ({ id: n.id, x: r3(n.x), y: r3(n.y), shape: n.shape, sector: n.sector, ring: n.ring, w: r3(n.w), h: r3(n.h), text: n.text, font: n.font })),
    more: L.more.map((m) => ({ sector: m.sector, ring: m.ring, n: m.n, x: r3(m.x), y: r3(m.y) })),
    guides: L.guides.map(r3),
    silent: L.silent ? { n: L.silent.n, y: r3(L.silent.y) } : null,
    arrows: L.arrows.map((a) => ({ other: a.other, dir: a.dir, ax: a.ax, enc: a.enc, acc: a.acc, width: r3(a.width), mx: r3(a.mx), my: r3(a.my) })),
    height: r3(L.height),
    counts: L.counts,
  };
}
