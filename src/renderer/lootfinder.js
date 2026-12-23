/* Поиск лута: где на карте может лежать нужное, насколько это вероятно и как это быстрее обойти.
   Чистые функции без интерфейса — их же проверяет test/loot.test.js. */
'use strict';

const LootFinder = (() => {
  // Точных процентов разработчики игры не публикуют, поэтому шанс — оценка:
  //  * известно, что именно может лежать в точке (tarkov.dev) и в контейнере (вики). Чем короче список, тем выше шанс;
  //  * дорогие предметы попадаются реже дешёвых — вес предмета падает с ценой;
  //  * контейнер стоит на месте не в каждом рейде (contP — как часто, по типу и карте), но в нём несколько предметов;
  //  * лут на полу тоже появляется не каждый рейд.
  const LOOSE_ACTIVE = 0.35;
  const CONT_ACTIVE = 0.4; // если для карты нет статистики
  // Комнаты под ключ (вики): предмет назван прямо — почти наверняка; «возможен» или место появления — иногда.
  const ROOM_SURE = 0.85, ROOM_MAY = 0.15;
  const ROLLS = {
    jacket: 1, drawer: 1, 'cash-register': 1, 'pc-block': 1, 'grenade-box': 2, 'wooden-ammo-box': 2, medcase: 2, medbag: 2, safe: 2,
    toolbox: 2, 'duffle-bag': 2, 'plastic-suitcase': 2, 'weapon-box': 2,
  };
  const DEFAULT_ROLLS = 3; // большие ящики, тайники, тела

  const price = (it) => Math.max((it.t && it.t.includes('noFlea')) ? 0 : (it.avg || it.low || 0), (it.sell && it.sell.p) || 0, it.base || 0);
  const weight = (it) => 1 / Math.sqrt(Math.max(1000, price(it)));

  // Индекс по данным игры; считается один раз на каждую загрузку данных.
  const cache = new WeakMap();
  function index(B) {
    let ix = cache.get(B);
    if (ix) return ix;
    const num = new Map(B.lootIds.map((id, i) => [id, i]));
    const w = B.lootIds.map((id) => weight(B.items[id]));
    const total = (list) => list.reduce((s, i) => s + w[i], 0);
    const cont = {};
    for (const [cid, list] of Object.entries(B.contLoot)) cont[cid] = { set: new Set(list), total: total(list), rolls: ROLLS[B.containerKinds[cid]] || DEFAULT_ROLLS };
    const inCont = new Set(Object.values(B.contLoot).flat());
    ix = { num, w, total, cont, inCont, loose: new WeakMap() };
    cache.set(B, ix);
    return ix;
  }
  // Предметы, для которых известно хотя бы одно место.
  function known(B, id) {
    return index(B).num.has(id);
  }

  // Как часто контейнер этого типа стоит на месте: 1 — всегда, null — неизвестно.
  const present = (m, cid) => (m && m.contP && m.contP[cid] !== undefined ? m.contP[cid] : null);

  // Все места на карте, где может быть хоть что-то из ids. chance — оценка «найдётся хотя бы один из них».
  function points(B, mapId, ids, { loose = true, containers = true, rooms = true } = {}) {
    const m = B.maps[mapId];
    if (!m || !ids.length) return [];
    const ix = index(B);
    const want = ids.map((id) => [id, ix.num.get(id)]).filter((x) => x[1] !== undefined);
    const out = [];
    if (loose) {
      for (const l of m.loose || []) {
        const hit = want.filter(([, n]) => l.all.includes(n));
        if (!hit.length) continue;
        if (!ix.loose.has(l)) ix.loose.set(l, ix.total(l.all));
        const tot = ix.loose.get(l);
        const items = hit.map(([id, n]) => ({ id, p: LOOSE_ACTIVE * ix.w[n] / tot }));
        out.push({ kind: 'loose', p: l.position, src: l, items: items.sort((a, b) => b.p - a.p), chance: items.reduce((s, i) => s + i.p, 0) });
      }
    }
    if (containers) {
      const byType = {};
      for (const [cid, c] of Object.entries(ix.cont)) {
        const hit = want.filter(([, n]) => c.set.has(n));
        if (!hit.length) continue;
        const p = (share) => (present(m, cid) ?? CONT_ACTIVE) * (1 - (1 - share) ** c.rolls);
        byType[cid] = {
          items: hit.map(([id, n]) => ({ id, p: p(ix.w[n] / c.total) })).sort((a, b) => b.p - a.p),
          chance: p(Math.min(1, hit.reduce((s, [, n]) => s + ix.w[n], 0) / c.total)),
        };
      }
      for (const c of m.containers || []) {
        const t = byType[c.c];
        if (t) out.push({ kind: 'cont', cid: c.c, p: c.position, items: t.items, chance: t.chance });
      }
    }
    if (rooms) {
      const wanted = new Set(ids);
      for (const r of m.rooms || []) {
        const found = r.sure.filter((id) => wanted.has(id)).length, all = found === r.sure.length;
        // нужен один предмет из нескольких возможных — шанс ниже, чем «хоть что-то из списка»
        const p = ROOM_SURE * (0.5 + (0.5 * found) / (r.sure.length || 1));
        const items = [...r.sure.map((id) => ({ id, p })), ...r.may.map((id) => ({ id, p: ROOM_MAY }))].filter((i) => wanted.has(i.id));
        // список комнаты — варианты: берём лучший, а не складываем
        if (items.length) out.push({ kind: 'room', key: r.key, p: r.position, src: r, items, sure: found > 0 && all, chance: items[0].p });
      }
    }
    return out.sort((a, b) => b.chance - a.chance);
  }

  // Шкала «от худшего места на карте к лучшему»: 0 — самый низкий шанс, 1 — самый высокий.
  // Логарифм — потому что шансы отличаются в десятки раз, иначе всё, кроме пары точек, было бы красным.
  function scale(pts) {
    if (!pts.length) return () => 1;
    const max = Math.max(...pts.map((x) => x.chance));
    // размах не меньше 6 раз (почти одинаковые места не должны стать красными и зелёными) и не больше 200
    const min = Math.max(Math.min(...pts.map((x) => x.chance), max / 6), max / 200);
    return (c) => Math.max(0, Math.min(1, Math.log(c / min) / Math.log(max / min)));
  }
  // красный → оранжевый → жёлтый → зелёный
  function color(t) {
    const h = Math.round(4 + 128 * t);
    return `hsl(${h}, ${Math.round(82 - 14 * t)}%, ${Math.round(60 - 8 * t)}%)`;
  }
  const LEVELS = ['очень низкий', 'низкий', 'средний', 'высокий', 'самый высокий'];
  const level = (t) => LEVELS[Math.min(4, Math.floor(t * 5))];
  const either = (list) => 1 - list.reduce((s, x) => s * (1 - Math.min(0.999, x.chance)), 1);
  const dist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);

  // Соседние точки (одна комната на одном этаже) — одна остановка.
  function stops(pts, floorOf = () => null, radius = 11) {
    const out = [];
    for (const pt of pts) { // точки уже отсортированы: центр остановки — лучшее место
      const f = floorOf(pt.p);
      const s = out.find((x) => dist(x.p, pt.p) < radius && Math.abs((x.p.y || 0) - (pt.p.y || 0)) < 3.5 && x.f === f);
      if (s) s.pts.push(pt); else out.push({ p: pt.p, f, pts: [pt] });
    }
    for (const s of out) { s.chance = either(s.pts); s.key = keyOf(s.p); }
    return out;
  }
  const keyOf = (p) => Math.round(p.x) + '_' + Math.round(p.y || 0) + '_' + Math.round(p.z);

  function pathLen(start, list, by = dist) {
    let d = 0, prev = start;
    for (const s of list) { if (prev) d += by(prev, s.p); prev = s.p; }
    return d;
  }
  // «Цена» перехода на другой этаж в метрах: до лестницы надо ещё дойти. Поэтому маршрут
  // сначала обходит один этаж, потом другой, а не скачет между ними.
  const STAIRS = 60;
  // Маршрут. by = 'chance': берём места с самым высоким шансом, а из одинаковых — те, что по дороге;
  // by = 'near': места, где шанс на каждый лишний метр больше всего. Место вставляем туда, где крюк меньше,
  // потом убираем пересечения (2-opt). start — ваша позиция, если она известна; must — точки, которые нужны обязательно.
  function route(all, start, count, floorOf = () => null, { by = 'near', must = [] } = {}) {
    const floors = new Map(), fl = (p) => { if (!floors.has(p)) floors.set(p, floorOf(p)); return floors.get(p); };
    const cost = (a, b) => dist(a, b) + (fl(a) === fl(b) ? 0 : STAIRS);
    const pool = all.slice().sort((a, b) => b.chance - a.chance).slice(0, 120);
    const list = [], first = must.slice();
    count = Math.max(count, first.length);
    while (list.length < count && (first.length || pool.length)) {
      let best = null;
      const from = first.length ? first : by === 'chance' ? pool.filter((s) => s.chance >= pool[0].chance * 0.98) : pool; // pool отсортирован по шансу
      for (const s of from) {
        for (let i = 0; i <= list.length; i++) {
          const prev = i ? list[i - 1].p : start, next = i < list.length ? list[i].p : null;
          const extra = (prev ? cost(prev, s.p) : 0) + (next ? cost(s.p, next) : 0) - (prev && next ? cost(prev, next) : 0);
          const value = s.chance / (extra + 40);
          if (!best || value > best.value) best = { value, s, i };
        }
      }
      list.splice(best.i, 0, best.s);
      from.splice(from.indexOf(best.s), 1);
      if (pool.includes(best.s)) pool.splice(pool.indexOf(best.s), 1);
    }
    for (let improved = true, guard = 0; improved && guard < 50; guard++) {
      improved = false;
      for (let i = 0; i < list.length - 1; i++) {
        for (let j = i + 1; j < list.length; j++) {
          const alt = [...list.slice(0, i), ...list.slice(i, j + 1).reverse(), ...list.slice(j + 1)];
          if (pathLen(start, alt, cost) < pathLen(start, list, cost) - 0.5) { list.splice(0, list.length, ...alt); improved = true; }
        }
      }
    }
    return { stops: list, length: pathLen(start, list), chance: either(list) };
  }

  // На каких картах искать лучше: насколько хороши 15 лучших остановок.
  function rankMaps(B, mapIds, ids, opts) {
    return mapIds.map((id) => {
      const pts = points(B, id, ids, opts);
      return { id, count: pts.length, score: stops(pts.slice(0, 200)).sort((a, b) => b.chance - a.chance).slice(0, 15).reduce((s, x) => s + x.chance, 0) };
    }).filter((x) => x.count).sort((a, b) => b.score - a.score);
  }

  return { points, present, scale, color, level, stops, route, rankMaps, known, either, dist, keyOf, pathLen };
})();

if (typeof module !== 'undefined') module.exports = LootFinder;
