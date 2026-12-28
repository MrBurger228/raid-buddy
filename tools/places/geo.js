// Геометрия: перевод точек интерактивной карты вики в координаты игры и контуры опасных зон со схем SVG.
const MapAlign = require('../../src/renderer/align');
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
// Подобие (сдвиг, поворот, масштаб) по двум точкам
function similar(p, q) {
  const ax = q.a[0] - p.a[0], ay = q.a[1] - p.a[1], gx = q.g[0] - p.g[0], gy = q.g[1] - p.g[1], n = ax * ax + ay * ay;
  if (n < 1e-12) return null;
  const c = (ax * gx + ay * gy) / n, s = (ax * gy - ay * gx) / n;
  return { k: Math.hypot(c, s), rot: Math.atan2(s, c), to: (a) => { const x = a[0] - p.a[0], y = a[1] - p.a[1]; return [c * x - s * y + p.g[0], s * x + c * y + p.g[1]]; } };
}
// Поворот и масштаб перевода; null — если он растягивает или перекашивает карту
function shape(to) {
  const o = to([0, 0]), x = to([1000, 0]), y = to([0, 1000]), kx = dist(o, x), ky = dist(o, y);
  const sin = ((x[0] - o[0]) * (y[1] - o[1]) - (x[1] - o[1]) * (y[0] - o[0])) / (kx * ky);
  return Math.max(kx, ky) / Math.min(kx, ky) > 1.15 || Math.abs(sin) < 0.98 ? null : { k: kx / 1000, rot: Math.atan2(x[1] - o[1], x[0] - o[0]) };
}
const turn = (a, b) => { const d = Math.abs(a - b) % (2 * Math.PI); return Math.min(d, 2 * Math.PI - d); };
// Пары «ближайший к ближайшему» для наборов, где известен предмет, но не известно, какая отметка к какой точке относится
function nearest(sets, to, tol) {
  const out = [];
  for (const s of sets) {
    const c = [], A = new Set(), B = new Set();
    s.a.forEach((a, i) => { const q = to(a); s.g.forEach((g, j) => { const e = dist(q, g); if (e < tol) c.push([e, i, j]); }); });
    for (const [, i, j] of c.sort((x, y) => x[0] - y[0])) if (!A.has(i) && !B.has(j)) { A.add(i); B.add(j); out.push({ a: s.a[i], g: s.g[j] }); }
  }
  return out;
}
// Честная проверка: каждую пару предсказываем по остальным, без неё самой
const errorsOf = (list) => list.map((p) => { const t = affine(list.filter((x) => x !== p)); return t ? dist(t(p.a), p.g) : Infinity; });
const without = (sets, list) => sets.map((s) => ({ a: s.a.filter((a) => !list.some((p) => p.a === a)), g: s.g.filter((g) => !list.some((p) => p.g === g)) }));

/* doors, exits: { a: точка на карте вики, g: [x, z] в игре, y: высота, key: чей ключ } — двери и выходы, которые есть в обоих источниках;
   sets: { a: [точки вики], g: [точки игры] } — одинаковые документы, у которых пары неизвестны.
   На карте вики верхние этажи нарисованы отдельными врезками в стороне от здания, иногда в другом масштабе. Сначала находим
   общий перевод: его подсказывают двери и выходы, а проверяют двери и документы (выходы — большие зоны, для точности не годятся).
   Потом ищем врезки. */
function fitMap(doors, exits = [], sets = [], tol = 3) {
  const all = [...doors, ...exits], tries = [];
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 6000 && all.length >= 3; i++) {
    const c = [0, 0, 0].map(() => all[Math.floor(rnd() * all.length)]);
    if (new Set(c).size < 3) continue;
    const to = affine(c);
    if (to && shape(to)) tries.push([doors.filter((p) => dist(to(p.a), p.g) < 4).length + exits.filter((p) => dist(to(p.a), p.g) < 15).length, to]);
  }
  let best = [], to = null;
  for (const [, first] of tries.sort((a, b) => b[0] - a[0]).slice(0, 200)) {
    let t = first, inl = [];
    for (const r of [12, 8, 5, 4, tol, tol, tol]) {
      inl = [...doors.filter((p) => dist(t(p.a), p.g) < r), ...(r > 5 ? exits.filter((p) => dist(t(p.a), p.g) < 15) : []), ...nearest(sets, t, r)];
      const next = inl.length >= 4 && affine(inl);
      if (!next) { inl = []; break; }
      t = next;
    }
    if (inl.length > best.length && shape(t)) { best = inl; to = t; }
  }
  if (best.length < 5) return null;
  const main = shape(to), errors = errorsOf(best), px = 1 / main.k; // px — сколько единиц карты вики в метре

  // Врезки, где много документов и дверей: свой перевод, если на место встают хотя бы 7 точек
  let D = doors.filter((p) => !best.includes(p)), S = without(sets, best);
  const regions = [];
  for (let n = 0; n < 8; n++) {
    const pairs = [...D, ...S.flatMap((s) => s.a.flatMap((a) => s.g.map((g) => ({ a, g }))))];
    let top = null;
    for (let i = 0; i < pairs.length; i++) for (let j = i + 1; j < pairs.length; j++) {
      const p = pairs[i], q = pairs[j];
      if (p.a === q.a || dist(p.g, q.g) < 4) continue;
      const u = similar(p, q);
      if (!u || turn(u.rot, main.rot) > 0.06 || u.k < main.k * 0.3 || u.k > main.k * 1.3) continue;
      const l = [...D.filter((x) => dist(u.to(x.a), x.g) < 2), ...nearest(S, u.to, 2)];
      if (!top || l.length > top.length) top = l;
    }
    if (!top || top.length < 7) break;
    const err = Math.max(...errorsOf(top)), t = affine(top);
    if (!t || err > tol) break;
    const box = [0, 1].map((k) => [Math.min(...top.map((p) => p.a[k])) - 6 * px, Math.max(...top.map((p) => p.a[k])) + 6 * px]);
    regions.push({ to: t, box, max: err });
    D = D.filter((p) => !top.includes(p)); S = without(S, top);
  }
  /* Врезки этажей нарисованы в одном масштабе (у карты он один или два), у каждой свой сдвиг. Масштаб и поворот подсказывает
     любая пара дверей одного этажа; верим им, если с ними сходятся и другие двери: одна пара «сходится» всегда. */
  const floorsOf = (list, k, rot) => {
    const c = k * Math.cos(rot), s = k * Math.sin(rot), at = (a) => [c * a[0] - s * a[1], s * a[0] + c * a[1]], groups = [];
    for (const p of list) {
      const q = at(p.a), d = [p.g[0] - q[0], p.g[1] - q[1]];
      const mine = groups.filter((x) => x.list.every((y) => dist(y.d, d) < 2 && Math.abs(y.p.y - p.y) < 1.5)).sort((x, y) => dist(x.list[0].d, d) - dist(y.list[0].d, d))[0];
      if (mine) mine.list.push({ p, d }); else groups.push({ list: [{ p, d }] });
    }
    const real = groups.filter((x) => new Set(x.list.map((y) => y.p.key)).size > 1);
    return { at, k, real, proof: real.reduce((n, x) => n + x.list.length - 1, 0), loose: real.reduce((n, x) => n + x.list.reduce((m, y) => m + dist(y.d, x.list[0].d), 0), 0) };
  };
  const floors = [], single = {}; // single — масштаб врезок для одиноких дверей
  const take = (f) => {
    for (const g of f.real) {
      const d = [0, 1].map((i) => g.list.reduce((m, x) => m + x.d[i], 0) / g.list.length);
      floors.push({ doors: g.list.map((x) => x.p.a), y: g.list[0].p.y, k: f.k, to: (a) => { const q = f.at(a); return [q[0] + d[0], q[1] + d[1]]; }, max: Math.max(...g.list.map((x) => dist(x.d, d))) });
    }
    const used = f.real.flatMap((g) => g.list.map((x) => x.p));
    D = D.filter((p) => !used.includes(p));
  };
  for (let n = 0; n < 2 && D.length > 2; n++) {
    let top = null;
    for (const p of D) for (const q of D) {
      if (p === q || Math.abs(p.y - q.y) > 1.5 || dist(p.g, q.g) < 3) continue;
      const u = similar(p, q);
      if (!u || turn(u.rot, main.rot) > 0.08 || u.k < main.k * 0.25 || u.k > main.k * 1.3) continue;
      const f = floorsOf(D, u.k, u.rot);
      if (!top || f.proof > top.proof || (f.proof === top.proof && f.loose < top.loose)) top = f;
    }
    if (!top || top.proof < 4) break;
    take(top);
    if (!single.at) Object.assign(single, { at: top.at, k: top.k });
  }
  if (D.length > 1) take(floorsOf(D, main.k, main.rot)); // масштаб общей карты известен и так: хватит двух дверей с одним сдвигом

  const inBox = (r, a) => r.box.every(([lo, hi], k) => a[k] >= lo && a[k] <= hi);

  // Одинокая дверь на врезке: известен только сдвиг, поэтому сама по себе она ничего не доказывает
  const base = single.at || to, bk = single.k || main.k;
  const insets = D.map((p) => { const q = base(p.a), d = [p.g[0] - q[0], p.g[1] - q[1]]; return { a: p.a, key: p.key, sure: false, to: (a) => { const r = base(a); return [r[0] + d[0], r[1] + d[1]]; } }; });
  const reach = (f, a) => Math.min(...f.doors.map((d) => dist(d, a))) * f.k; // метров до ближайшей двери врезки
  // Все возможные места точки: как есть, на врезке со своим переводом и со сдвигом соседней двери
  const places = (a) => {
    const out = [{ g: to(a), sure: true, direct: true }];
    for (const r of regions) if (inBox(r, a)) out.push({ g: r.to(a), sure: true, direct: true });
    const near = floors.map((f) => ({ f, d: reach(f, a) })).filter((x) => x.d < 30).sort((x, y) => x.d - y.d);
    const at = near.filter((x) => x.d < 3 + near[0].d * 1.6), known = at.every((x) => Math.abs(x.f.y - at[0].f.y) < 1.5); // между врезками двух этажей этаж не угадываем
    for (const { f, d } of at) out.push({ g: f.to(a), y: known ? f.y : null, floor: d, sure: true });
    for (const i of insets.filter((x) => dist(x.a, a) * bk < 30).sort((x, y) => dist(x.a, a) - dist(y.a, a))) out.push({ g: i.to(a), sure: i.sure, by: i.key });
    return out;
  };
  const nearInset = (a) => regions.some((r) => inBox(r, a)) || floors.some((f) => reach(f, a) < 40) || insets.some((x) => dist(x.a, a) * bk < 40);
  // Стоит ли отметка на общей карте, а не на врезке: рядом есть проверенные двери, документы и выходы, а тех, что не сошлись, ближе нет
  const good = [...best.map((p) => p.a), ...exits.filter((p) => dist(to(p.a), p.g) < 15).map((p) => p.a)];
  const bad = [...doors.filter((p) => !best.includes(p)), ...exits.filter((p) => dist(to(p.a), p.g) > 40)].map((p) => p.a).concat(without(sets, best).flatMap((x) => x.a));
  const onMain = (a) => { const d = Math.min(...good.map((q) => dist(q, a))); return d < 150 * px && !bad.some((q) => dist(q, a) < d * 1.5 + 20 * px); };
  return { to, main, onMain, scales: [...new Set(floors.map((f) => f.k))], places, nearInset, insets, used: best.length, inset: floors.length + regions.length, max: Math.max(...errors, ...floors.map((f) => f.max), ...regions.map((r) => r.max)) };
}

/* Точный перевод рядом с отметкой. Соседние отметки того же вида (ящики, куртки, сейфы, двери, документы) должны лечь на такие же
   предметы игры. Подбираем сдвиг, а для врезок этажей и масштаб, при котором сходится больше всего соседей.
   marks: [{ a, kind }], game: { kind: [[x, y, z]] } */
function localFit(fit, marks, game) {
  const cell = 2, grid = {}, { k: K, rot } = fit.main, px = 1 / K;
  for (const [kind, list] of Object.entries(game)) { const g = (grid[kind] = new Map()); for (const p of list) { const c = Math.floor(p[0] / cell) + ':' + Math.floor(p[2] / cell); g.set(c, [...(g.get(c) || []), p]); } }
  const hit = (kind, x, z, tol) => {
    let best = null, d = tol;
    const g = grid[kind]; if (!g) return null;
    const cx = Math.floor(x / cell), cz = Math.floor(z / cell);
    for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) for (const p of g.get((cx + i) + ':' + (cz + j)) || []) { const e = Math.hypot(p[0] - x, p[2] - z); if (e < d) { d = e; best = p; } }
    return best;
  };
  const scales = [K, ...fit.scales, ...Array.from({ length: 52 }, (_, i) => K * 0.22 * 1.035 ** i)];
  const cos = Math.cos(rot), sin = Math.sin(rot), memo = new Map();
  const solve = (a) => {
    const id = a.join(); if (memo.has(id)) return memo.get(id);
    const near = marks.filter((x) => grid[x.kind]).map((x) => ({ x, d: dist(x.a, a) })).filter((x) => x.d < 45 * px).sort((x, y) => x.d - y.d).slice(0, 22).map(({ x }) => ({ kind: x.kind, v: [x.a[0] - a[0], x.a[1] - a[1]] }));
    const tryAt = (k, o, tol) => { const m = []; for (const n of near) { const x = o[0] + k * (cos * n.v[0] - sin * n.v[1]), z = o[1] + k * (sin * n.v[0] + cos * n.v[1]), p = hit(n.kind, x, z, tol); if (p) m.push({ p, d: [p[0] - x, p[2] - z], far: Math.hypot(...n.v) }); } return m; };
    // подсказки берём от самых редких видов: у них меньше вариантов
    const hints = [...near].sort((x, y) => game[x.kind].length - game[y.kind].length).slice(0, 7);
    // o — где в игре окажется сама отметка; каждую пару «сосед — предмет игры» проверяем как подсказку
    const search = (k, ok) => {
      let top = null; const tops = [];
      for (const n of hints) for (const p of game[n.kind]) {
        const o = [p[0] - k * (cos * n.v[0] - sin * n.v[1]), p[2] - k * (sin * n.v[0] + cos * n.v[1])];
        if (!ok(o)) continue;
        const m = tryAt(k, o, 1.6);
        if (m.length < 3) continue;
        tops.push({ n: m.length, o });
        if (!top || m.length > top.m.length) top = { m, o, k };
      }
      if (top) top.rival = Math.max(0, ...tops.filter((t) => dist(t.o, top.o) > 4).map((t) => t.n));
      return top;
    };
    const base = fit.to(a);
    let r = search(K, (o) => dist(o, base) < 16);
    if (!(r && r.m.length >= 4 && r.m.length >= near.length * 0.5 && r.rival <= r.m.length * 0.7)) {
      r = null;
      for (const k of scales) { const t = search(k, () => true); if (t && (!r || t.m.length > r.m.length)) { if (r && dist(r.o, t.o) > 4) t.rival = Math.max(t.rival, r.m.length); r = t; } else if (t && r && dist(r.o, t.o) > 4) r.rival = Math.max(r.rival, t.m.length); }
      if (!(r && r.m.length >= 6 && r.m.length >= near.length * 0.5 && r.rival <= r.m.length * 0.7)) r = null; else r.inset = true;
    }
    if (r) { const s = [0, 1].map((i) => r.m.reduce((t, x) => t + x.d[i], 0) / r.m.length); r = { g: [r.o[0] + s[0], r.o[1] + s[1]], y: r.m.sort((p, q) => p.far - q.far)[0].p[1], n: r.m.length, of: near.length, inset: !!r.inset, k: r.k / K }; }
    memo.set(id, r);
    return r;
  };
  return solve;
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
// Опасные зоны схемы: группы с классом danger / danger_small. Границы схемы — bounds из maps.json,
// место на карте — как в программе, с той же подгонкой схемы под игру (src/renderer/align.js).
function dangerZones(svg, bounds, rotation, map) {
  if (rotation !== 180) return /class="danger(?:_small)?"/.test(svg) ? null : [];
  const box = /viewBox="([^"]+)"/.exec(svg)[1].trim().split(/[\s,]+/).map(Number), out = [];
  const fix = MapAlign.find(map, svg), f = MapAlign.frame(bounds, rotation, box, fix), ground = fix && fix.floors && fix.floors.Ground_Level;
  const [fx, fy] = ground ? MapAlign.warps(f, box, ground) : [(v) => v, (v) => v];
  for (const m of svg.matchAll(/<g\b[^>]*class="danger(?:_small)?"[^>]*>([\s\S]*?)<\/g>/g)) {
    const id = (/id="([^"]+)"/.exec(m[0]) || [])[1] || '';
    if (/transform=/.test(m[0])) throw new Error(`зона ${id}: transform не поддержан`);
    const kind = /snip/i.test(id) ? 'sniper' : /mine/i.test(id) ? 'minefield' : 'danger';
    for (const p of m[1].matchAll(/<path\b[^>]*?\sd="([^"]+)"/g)) for (const poly of flatten(p[1])) {
      const o = [];
      for (const [px, py] of poly) { const q = MapAlign.toGame(f.x + (fx(px) - box[0]) * f.sx, f.y + (fy(py) - box[1]) * f.sy, rotation).map(r1); const l = o[o.length - 1]; if (!l || dist(l, q) > 0.4) o.push(q); }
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

module.exports = { fitMap, localFit, dangerZones, zoneDist, inside, dist, flatten };
