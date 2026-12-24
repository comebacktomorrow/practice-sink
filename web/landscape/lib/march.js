/** Marching squares: line segments [x1, y1, x2, y2] where the field crosses `lv`. NaN cells are skipped. */
export function march(val, nx, ny, x0, y0, cell, lv) {
  const segs = [];
  const at = (i, j) => val[j * (nx + 1) + i];
  for (let j = 0; j < ny; j += 1) {
    for (let i = 0; i < nx; i += 1) {
      const a = at(i, j); const b = at(i + 1, j); const c = at(i + 1, j + 1); const d = at(i, j + 1);
      if (Number.isNaN(a) || Number.isNaN(b) || Number.isNaN(c) || Number.isNaN(d)) continue;
      const code = (a > lv ? 8 : 0) | (b > lv ? 4 : 0) | (c > lv ? 2 : 0) | (d > lv ? 1 : 0);
      if (code === 0 || code === 15) continue;
      const x = x0 + i * cell;
      const y = y0 + j * cell;
      const t = (p, q) => (lv - p) / (q - p);
      const top = [x + cell * t(a, b), y];
      const right = [x + cell, y + cell * t(b, c)];
      const bottom = [x + cell * t(d, c), y + cell];
      const left = [x, y + cell * t(a, d)];
      const pairs = {
        1: [[left, bottom]], 2: [[bottom, right]], 3: [[left, right]], 4: [[top, right]], 5: [[left, top], [bottom, right]],
        6: [[top, bottom]], 7: [[left, top]], 8: [[left, top]], 9: [[top, bottom]], 10: [[left, bottom], [top, right]],
        11: [[top, right]], 12: [[left, right]], 13: [[bottom, right]], 14: [[left, bottom]],
      }[code];
      for (const [p, q] of pairs) segs.push(p[0], p[1], q[0], q[1]);
    }
  }
  return segs;
}
