// Which subjects the learner has started, from a tsurukame cache (`import-learnt`). Reference data
// about the learner, kept in `learnt_ref` (db.js) for `report readings`: the reading split names
// only learnt items (READING-SPLIT.md). The phone sends its own learnt set with each labels request,
// so the receiver never reads this.

// TKMAssignment's started_at (the fork's proto; terrain-fit's fit/cache.py reads the same field).
const ASSIGNMENT_STARTED_AT = 6;

/** The varint value of field `field` in a protobuf message, or null: all the import needs. */
export function protoInt(bytes, field) {
  let i = 0;
  const varint = () => {
    let value = 0n;
    let shift = 0n;
    for (;;) {
      const b = bytes[i++];
      if (b === undefined) throw new Error('truncated protobuf');
      value |= BigInt(b & 0x7f) << shift;
      if ((b & 0x80) === 0) return value;
      shift += 7n;
    }
  };
  while (i < bytes.length) {
    const key = varint();
    const number = Number(key >> 3n);
    const wire = Number(key & 7n);
    if (wire === 0) {
      const v = varint();
      if (number === field) return Number(v);
    } else if (wire === 1) {
      i += 8;
    } else if (wire === 2) {
      // Read the length first: `i += varint()` would add it to the position before the length.
      const length = Number(varint());
      i += length;
    } else if (wire === 5) {
      i += 4;
    } else {
      throw new Error(`protobuf wire type ${wire}`);
    }
  }
  return null;
}

/**
 * Replaces `learnt_ref` with the started assignments of an open cache. Only the `assignments`
 * table is read, and only each one's started_at: a raw cache keeps the API token elsewhere.
 */
export function importLearnt(db, cache) {
  const rows = cache.prepare('SELECT subject_id, pb FROM assignments').all();
  const started = rows
    .map((r) => ({ id: r.subject_id, at: r.pb ? protoInt(r.pb, ASSIGNMENT_STARTED_AT) : null }))
    .filter((r) => r.at);
  db.transaction(() => {
    db.prepare('DELETE FROM learnt_ref').run();
    const insert = db.prepare('INSERT OR REPLACE INTO learnt_ref (subject_id, started_at) VALUES (?, ?)');
    for (const r of started) insert.run(r.id, new Date(r.at * 1000).toISOString());
  })();
  return { started: started.length, assignments: rows.length };
}
