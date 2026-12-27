// Геометрия: перевод точек интерактивной карты вики в координаты игры и контуры опасных зон со схем SVG.
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

function solve(A, b) {
  const n = A.length;
  for (let i = 0; i < n; i++) {
    let p = i;
    for (let r = i; r < n; r++) if (Math.abs(A[r][i]) > Math.abs(A[p][i])) p = r;
    if (Math.abs(A[p][i]) < 1e-9) return null;
    [A[i], A[p]] = [A[p], A[i]]; [b[i], b[p]] = [b[p], b[i]];
    for (let r = 0; r < n; r++) if (r !== i) { const f = A[r][i] / A[i][i]; for (let c = i; c < n; c++) A[r][c] -= f * A[i][c]; b[r] -= f * b[i]; }
  }
  return b.map((x, i) => x / A[i][i]);
}
function affine(pairs) {
  const fit = (k) => {
    const N = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], v = [0, 0, 0];
    for (const p of pairs) { const r = [p.a[0], p.a[1], 1]; for (let i = 0; i < 3; i++) { for (let j = 0; j < 3; j++) N[i][j] += r[i] * r[j]; v[i] += r[i] * p.g[k]; } }
    return solve(N, v);
  };
  const X = fit(0), Z = fit(1);
  return X && Z ? (a) => [X[0] * a[0] + X[1] * a[1] + X[2], Z[0] * a[0] + Z[1] * a[1] + Z[2]] : null;
}
/* pairs: { a: точка на карте вики, g: [x, z] в игре } для дверей, которые есть в обоих источниках.
   На карте вики верхние этажи нарисованы отдельными врезками в стороне от здания. Поэтому сначала находим общий
   перевод (его поддерживает больше всего дверей), а для врезок — сдвиг, если его подтверждают хотя бы две двери. */
function fitMap(pairs, tol = 3) {
  let best = [], seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 4000 && pairs.length >= 3; i++) {
    const c = [0, 0, 0].map(() => pairs[Math.floor(rnd() * pairs.length)]);
    if (new Set(c).size < 3) continue;
    const t = affine(c); if (!t) continue;
    const inl = pairs.filter((p) => dist(t(p.a), p.g) < tol);
    if (inl.length > best.length) best = inl;
  }
  if (best.length < 5) return null;
  let to = null;
  for (let i = 0; i < 4; i++) { to = affine(best); best = pairs.filter((p) => dist(to(p.a), p.g) < tol); }
  // честная проверка: каждую дверь предсказываем по остальным, без неё самой
  const errors = best.map((p) => dist(affine(best.filter((x) => x !== p))(p.a), p.g));
  const off = pairs.filter((p) => !best.includes(p)).map((p) => { const q = to(p.a); return { p, d: [p.g[0] - q[0], p.g[1] - q[1]] }; });
  const insets = [];
  for (const o of off) {
    const mates = off.filter((x) => x !== o && dist(x.d, o.d) < tol && dist(x.p.a, o.p.a) < 900);
    insets.push({ a: o.p.a, d: o.d, key: o.p.key, sure: mates.some((x) => x.p.key !== o.p.key) });
  }
  // Все возможные места точки: как есть и со сдвигом соседних врезок
  const places = (a) => {
    const q = to(a), out = [{ g: q, sure: true, direct: true }];
    for (const i of insets.filter((x) => dist(x.a, a) < 420).sort((x, y) => dist(x.a, a) - dist(y.a, a))) out.push({ g: [q[0] + i.d[0], q[1] + i.d[1]], sure: i.sure, by: i.key });
    return out;
  };
  const nearInset = (a) => insets.some((x) => dist(x.a, a) < 420);
  return { to, places, nearInset, insets, used: best.length, total: pairs.length, max: Math.max(...errors), rms: Math.sqrt(errors.reduce((s, e) => s + e * e, 0) / errors.length) };
}

// ---- контуры зон из SVG ----
const NUM = /[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?/gi;
// Путь SVG -> многоугольники (кривые разбиваются на отрезки)
function flatten(d) {
  const polys = []; let cur = [], x = 0, y = 0, sx = 0, sy = 0, px = null, py = null;
  const put = (nx, ny) => { x = nx; y = ny; cur.push([x, y]); };
  const curve = (x1, y1, x2, y2, x3, y3) => { const x0 = x, y0 = y; for (let i = 1; i <= 8; i++) { const t = i / 8, u = 1 - t; put(u ** 3 * x0 + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t ** 3 * x3, u ** 3 * y0 + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t ** 3 * y3); } px = x2; py = y2; };
  for (const [, c, args] of d.matchAll(/([a-z])([^a-df-z]*)/gi)) {
    const n = (args.match(NUM) || []).map(Number), rel = c === c.toLowerCase(), C = c.toUpperCase();
    const size = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7, Z: 0 }[C];
    if (size === undefined) throw new Error('путь SVG: ' + c);
    if (C === 'Z') { x = sx; y = sy; px = null; continue; }
    for (let i = 0; i + size <= n.length; i += size) {
      const v = n.slice(i, i + size), bx = rel ? x : 0, by = rel ? y : 0;
      if (C === 'M' && i === 0) { if (cur.length > 2) polys.push(cur); cur = []; put(bx + v[0], by + v[1]); sx = x; sy = y; px = null; }
      else if (C === 'M' || C === 'L' || C === 'T') { put(bx + v[0], by + v[1]); px = null; }
      else if (C === 'H') { put(bx + v[0], y); px = null; } else if (C === 'V') { put(x, by + v[0]); px = null; }
      else if (C === 'C') curve(bx + v[0], by + v[1], bx + v[2], by + v[3], bx + v[4], by + v[5]);
      else if (C === 'S') curve(px === null ? x : 2 * x - px, py === null || px === null ? y : 2 * y - py, bx + v[0], by + v[1], bx + v[2], by + v[3]);
      else if (C === 'Q') { const qx = bx + v[0], qy = by + v[1], ex = bx + v[2], ey = by + v[3]; curve(x + (qx - x) * 2 / 3, y + (qy - y) * 2 / 3, ex + (qx - ex) * 2 / 3, ey + (qy - ey) * 2 / 3, ex, ey); px = null; }
      else if (C === 'A') { put(bx + v[5], by + v[6]); px = null; }
    }
  }
  if (cur.length > 2) polys.push(cur);
  return polys;
}
const r1 = (v) => Math.round(v * 10) / 10;
// Опасные зоны схемы: группы с классом danger / danger_small. Границы схемы — bounds из maps.json.
function dangerZones(svg, bounds, rotation) {
  if (rotation !== 180) return /class="danger(?:_small)?"/.test(svg) ? null : [];
  const box = /viewBox="([^"]+)"/.exec(svg)[1].trim().split(/[\s,]+/).map(Number), [[x0, z0], [x1, z1]] = bounds, out = [];
  for (const m of svg.matchAll(/<g\b[^>]*class="danger(?:_small)?"[^>]*>([\s\S]*?)<\/g>/g)) {
    const id = (/id="([^"]+)"/.exec(m[0]) || [])[1] || '';
    if (/transform=/.test(m[0])) throw new Error(`зона ${id}: transform не поддержан`);
    const kind = /snip/i.test(id) ? 'sniper' : /mine/i.test(id) ? 'minefield' : 'danger';
    for (const p of m[1].matchAll(/<path\b[^>]*?\sd="([^"]+)"/g)) for (const poly of flatten(p[1])) {
      const o = [];
      for (const [px, py] of poly) { const q = [r1(x0 + (px - box[0]) / box[2] * (x1 - x0)), r1(z0 + (py - box[1]) / box[3] * (z1 - z0))]; const l = o[o.length - 1]; if (!l || dist(l, q) > 0.4) o.push(q); }
      if (o.length > 2) out.push({ t: kind, o });
    }
  }
  return out;
}

// Внутри ли точка [x, z] многоугольника
function inside(o, [x, z]) {
  let hit = false;
  for (let i = 0, j = o.length - 1; i < o.length; j = i++) if ((o[i][1] > z) !== (o[j][1] > z) && x < (o[j][0] - o[i][0]) * (z - o[i][1]) / (o[j][1] - o[i][1]) + o[i][0]) hit = !hit;
  return hit;
}
// Расстояние от точки до зоны: 0 — внутри контура (контур — [{x, z}]), без контура — до её середины
function zoneDist(outline, p, centre) {
  if (!outline || outline.length < 3) return dist(p, [centre[0], centre[2]]);
  const o = outline.map((q) => [q.x, q.z]);
  if (inside(o, p)) return 0;
  return Math.min(...o.map((a, i) => { const b = o[(i + 1) % o.length], l = dist(a, b) ** 2, t = l ? Math.max(0, Math.min(1, ((p[0] - a[0]) * (b[0] - a[0]) + (p[1] - a[1]) * (b[1] - a[1])) / l)) : 0; return dist(p, [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])]); }));
}

module.exports = { fitMap, dangerZones, zoneDist, inside, dist, flatten };
