// One item's timeline vector (bin/timeline-vectors, test/fixtures/item-timeline.json) run through the
// page's own timeLayout (web/landscape/views/minitime.js): the smallest model it reads, built from the
// case. The fork's ItemTimeline.swift runs the same cases.

import { timeLayout } from '../web/landscape/views/minitime.js';

const ID = 1;

/**
 * What timeLayout makes of a case's inputs: the columns (day, stage, coarse, marks, each axis's
 * answers, what it was taken for, how often it was taken for another), the first passed column and
 * the time span.
 */
export function timelineCase({ item, tz, first_day: first, last_day: last, stages, answers, list }) {
  const it = { s: item.started_at ?? undefined, pa: item.passed_at ?? undefined, bu: item.burned_at ?? undefined, st: item.srs_stage ?? undefined };
  const days = [first, last].filter(Boolean);
  const M = {
    meta: { tz }, days, item: (id) => (id === ID ? it : null), learnt: new Set(item.started_at ? [ID] : []),
    stages: { [ID]: stages }, answersBy: new Map([[ID, answers.map((a) => ({ ...a, s: ID }))]]),
  };
  const T = timeLayout(M, list.map((c) => ({ ...c, s: c.asked ? ID : 2, tgt: c.asked ? c.tgt : ID })), ID, {});
  return {
    cols: T.cols.map((c) => ({
      day: c.day, stage: c.stage, coarse: c.coarse, ms: c.ms, meaning: c.meaning, reading: c.reading,
      conf: c.conf.map(({ ax, tgt, tx, acc, prov }) => ({ ax, tgt, tx, acc, prov })), taken: c.taken,
    })),
    passed_at: T.passedAt, t0: T.t0, t1: T.t1,
  };
}
