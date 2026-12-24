// Which of WaniKani's updated subjects change something the terrain reads.
//
// WaniKani marks a subject updated (`data_updated_at`) for any edit, mnemonics, audio and context
// sentences included, and the terrain reads none of those (kanji-terrain FORMAT.md, "When
// WaniKani's data changes"). On 2026-09-26 it reported 410 subjects updated since the terrain's
// data of 2026-09-17, a count that says nothing about whether a rebuild would change anything. So
// each updated subject is compared, field by field, with what the terrain holds for it: its answer
// lists (meanings with their type, readings with primary), its components, its level and its
// characters. Only a difference there would change the terrain.

/** The fields the terrain reads, from an API subject (WaniKani API revision 20170710). */
export function apiFields(s) {
  const d = s.data ?? {};
  const meanings = [
    ...(d.meanings ?? []).map((m) => `${m.meaning}|${m.primary ? 'primary' : 'secondary'}`),
    ...(d.auxiliary_meanings ?? []).map((m) => `${m.meaning}|${m.type === 'blacklist' ? 'blacklist' : 'auxiliary_whitelist'}`),
  ];
  const readings = (d.readings ?? []).map((r) => `${r.reading}|${r.primary ? 1 : 0}`);
  return {
    id: s.id,
    characters: d.characters ?? null,
    level: d.level ?? null,
    hidden: Boolean(d.hidden_at),
    meanings: meanings.sort(),
    readings: readings.sort(),
    components: [...(d.component_subject_ids ?? [])].sort((x, y) => x - y),
  };
}

/** The same fields from the terrain file (FORMAT.md: subject, subject_meaning, subject_reading, has_component). */
export function terrainFields(db) {
  const subject = db.prepare('SELECT id, characters, level FROM subject WHERE id = ?');
  const meanings = db.prepare('SELECT meaning, meaning_type FROM subject_meaning WHERE subject = ?');
  const readings = db.prepare('SELECT reading, is_primary FROM subject_reading WHERE subject = ?');
  const components = db.prepare("SELECT b FROM relation WHERE type = 'has_component' AND a = ?").pluck();
  return (id) => {
    const s = subject.get(id);
    if (!s) return null;
    return {
      id,
      characters: s.characters,
      level: s.level,
      meanings: meanings.all(id).map((m) => `${m.meaning}|${m.meaning_type}`).sort(),
      readings: readings.all(id).map((r) => `${r.reading}|${r.is_primary}`).sort(),
      components: components.all(id).sort((x, y) => x - y),
    };
  };
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Sorts updated subjects into those that change the terrain and those that do not. A hidden subject
 * the terrain never held is not a change: the terrain holds what the app's cache holds.
 */
export function compareWithTerrain(db, apiSubjects) {
  const inTerrain = terrainFields(db);
  const kinds = { new: 0, meanings: 0, readings: 0, components: 0, level: 0, characters: 0, removed: 0 };
  const changed = [];
  for (const raw of apiSubjects) {
    const api = apiFields(raw);
    const held = inTerrain(api.id);
    const what = [];
    if (!held) {
      if (!api.hidden) what.push('new');
    } else if (api.hidden) {
      what.push('removed');
    } else {
      for (const field of ['meanings', 'readings', 'components', 'level', 'characters']) {
        if (!same(api[field], held[field])) what.push(field);
      }
    }
    for (const w of what) kinds[w] += 1;
    if (what.length) changed.push({ id: api.id, characters: api.characters ?? held?.characters ?? String(api.id), what });
  }
  return { updated: apiSubjects.length, relevant: changed.length, kinds, changed };
}
