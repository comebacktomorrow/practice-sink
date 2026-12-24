// One line of evidence for a terrain relation, in words (from the prototype's flows view).

export function evidenceText(r, M) {
  const e = r.evidence;
  const via = Array.isArray(e.via) ? e.via : [];
  switch (r.type) {
    case 'shared_component': return `both have ${via.map((v) => M.name(v.subject)).join(', ')}`;
    case 'same_slot_part': return via.map((v) => `${v.element} on the ${v.path} of both`).join('; ');
    case 'similar_slot_part': return via.map((v) => `${v.a_element} / ${v.b_element} on the ${v.path}`).join('; ');
    case 'shared_reading': return via.map((v) => v.reading).join(', ');
    case 'sounds_alike': return via.map((v) => `${v.a} / ${v.b}`).join(', ');
    case 'shared_meaning': return via.map((v) => v.meaning).join(', ');
    case 'close_meaning': return `${e.a_meaning} ~ ${e.b_meaning} (cosine ${e.cosine})`;
    case 'shape_neighbour': {
      // Each shape measure that found the pair, and how near it ranks the other among its neighbours.
      const found = Object.entries(e).filter(([k]) => k !== 'found_by');
      const ranks = found.map(([, v]) => v?.a_ranks_b).filter(Number.isFinite);
      return `${ranks.length ? `number ${Math.min(...ranks)} among its nearest shapes` : 'a near shape'} (${found.map(([k]) => k.replace(/_/g, ' ')).join(', ')})`;
    }
    case 'twin': return (e.shared_meanings ?? []).join(', ');
    default: return '';
  }
}
