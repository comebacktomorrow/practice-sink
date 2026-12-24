// How often the learner gets an item of a type and level wrong: the average behind "13 of 87 wrong
// (11.9 average)" on the item card. WaniKani's lifetime counts summed over the learnt items of
// each type and five-level band; an item's average is its band's rate times the times it has been
// asked. The landscape's payload (landscape.js `learnerPayload`) reads it here. The phone works its
// own out from the same WaniKani counts (the fork's ios/Capture/WrongRates.swift), held to the same
// vectors: test/fixtures/wrong-rates.json, which bin/health-vectors writes.

/** The levels in a band: 1 to 5, 6 to 10, and so on. */
export const BAND_LEVELS = 5;
export const bandOf = (level) => Math.floor((level - 1) / BAND_LEVELS);

/** No reading axis for these: they are never asked for one. */
const NO_READING = ['radical', 'kana_vocabulary'];

/**
 * The lifetime counts one axis is averaged over: items `has` accepts (the learnt ones), known to
 * `subject`, not hidden, and answered at least once on the axis. `lifetime`: lifetime_ref's rows.
 * `subject`: a Map of id to {type, level}.
 */
export function lifetimeCounts(lifetime, { axis, subject, has }) {
  return lifetime
    .filter((r) => r.hidden === 0 && has(r.subject_id) && subject.has(r.subject_id))
    .filter((r) => !(axis === 'reading' && NO_READING.includes(subject.get(r.subject_id).type)))
    .map((r) => {
      const s = subject.get(r.subject_id);
      const w = r[`${axis}_incorrect`];
      return { id: r.subject_id, type: s.type, band: bandOf(s.level), w, n: w + r[`${axis}_correct`] };
    })
    .filter((x) => x.n > 0);
}

/** Every type and band's wrong and total answers: [{type, band, axis, wrong, total}], sorted. */
export function wrongRates(lifetime, { subject, has }) {
  const out = [];
  for (const axis of ['meaning', 'reading']) {
    const bands = new Map();
    for (const x of lifetimeCounts(lifetime, { axis, subject, has })) {
      const key = `${x.type}|${x.band}`;
      const g = bands.get(key) ?? { type: x.type, band: x.band, axis, wrong: 0, total: 0 };
      g.wrong += x.w;
      g.total += x.n;
      bands.set(key, g);
    }
    out.push(...bands.values());
  }
  return out.sort((a, b) => a.axis.localeCompare(b.axis) || a.type.localeCompare(b.type) || a.band - b.band);
}

/** The wrong answers an item's type and level predict for `total` answers, to two places. */
export const expectedWrong = (total, g) => Math.round(((total * g.wrong) / g.total) * 100) / 100;
