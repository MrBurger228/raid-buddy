/* Этажи карты: на каком этаже лежит точка. Чистые функции без интерфейса, их проверяют test/loot.test.js и test/floors.test.js.
   layers — слои карты из данных tarkov.dev: у каждого высоты и (не всегда) участки карты, где этот этаж есть.
   null означает «Земля»: всё, что не попало ни на один этаж.
   refine добавляет к слоям свои высоты этажей по домам (floor-levels.js): внутри такого дома верим им, а не tarkov.dev. */
'use strict';

const Floors = ((LEVELS) => {
  const inside = ([a, b], p) => p.x >= Math.min(a[0], b[0]) && p.x <= Math.max(a[0], b[0]) && p.z >= Math.min(a[1], b[1]) && p.z <= Math.max(a[1], b[1]);

  // Точка внутри контура (чётное или нечётное число пересечений)
  function within(poly, p) {
    let odd = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const [x, z] = poly[i], [u, w] = poly[j];
      if ((z > p.z) !== (w > p.z) && p.x < ((u - x) * (p.z - z)) / (w - z) + x) odd = !odd;
    }
    return odd;
  }
  // Номер слоя по номеру этажа: 2 → «2nd Floor». Такого этажа в слоях нет — берём ближайший ниже, 0 — подземелье
  function layerOf(layers, n) {
    let i = -1;
    if (n === 0) i = layers.findIndex((l) => /under|garage|bunker|tunnel|basement/i.test(l.name));
    for (let k = n; k > 1 && i < 0; k--) i = layers.findIndex((l) => parseInt(l.name, 10) === k);
    return i < 0 ? null : i;
  }
  function refine(nn, layers) {
    const id = String(nn).replace(/^night-|-21$/g, ''), own = Object.hasOwn(LEVELS, id) ? LEVELS[id] : null; // у ночной и начальной версии карты те же дома
    return own && layers && layers.length ? Object.assign([...layers], { own }) : layers;
  }

  // Точка всегда ровно на одном этаже. Если высоты этажей пересекаются, берём верхний из подходящих.
  function of(layers, p) {
    const own = layers && layers.own;
    if (own) {
      if (own.area && !within(own.area, p)) return null;
      const house = own.houses.find((h) => within(h.p, p)), under = house && house.under !== undefined ? house.under : own.under;
      if (under !== undefined && p.y < under) return layerOf(layers, 0);
      if (house) return layerOf(layers, 1 + house.f.filter((y) => p.y >= y).length);
      if (own.under !== undefined) return null; // вся карта размечена по домам: вне домов — улица
    }
    let best = null, low = -Infinity;
    (layers || []).forEach((layer, i) => {
      for (const e of layer.extents || []) {
        if (p.y >= e.height[0] && p.y < e.height[1] && e.height[0] > low && (!e.bounds || e.bounds.some((b) => inside(b, p)))) { best = i; low = e.height[0]; }
      }
    });
    return best;
  }

  // Этажи, к которым относится подпись: у неё не точка, а промежуток высот (или его нет — тогда null, подпись видна везде).
  function span(layers, p, bottom, top) {
    if (bottom === undefined && top === undefined) return null;
    const lo = bottom ?? -1000, hi = top ?? 1000;
    const ys = new Set([lo]);
    if (layers && layers.own) for (const h of layers.own.houses) if (within(h.p, p)) for (const y of h.f) if (y > lo && y < hi) ys.add(y);
    for (const layer of layers || []) for (const e of layer.extents || []) for (const h of e.height) if (h > lo && h < hi) ys.add(h);
    return new Set([...ys].map((y) => of(layers, { x: p.x, y, z: p.z })));
  }

  return { of, span, refine };
})(typeof module !== 'undefined' ? require('./floor-levels') : FloorLevels);

if (typeof module !== 'undefined') module.exports = Floors;
