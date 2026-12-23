/* Этажи карты: на каком этаже лежит точка. Чистые функции без интерфейса, их проверяет test/loot.test.js.
   layers — слои карты из данных tarkov.dev: у каждого высоты и (не всегда) участки карты, где этот этаж есть.
   null означает «Земля»: всё, что не попало ни на один этаж. */
'use strict';

const Floors = (() => {
  const inside = ([a, b], p) => p.x >= Math.min(a[0], b[0]) && p.x <= Math.max(a[0], b[0]) && p.z >= Math.min(a[1], b[1]) && p.z <= Math.max(a[1], b[1]);

  // Точка всегда ровно на одном этаже. Если высоты этажей пересекаются, берём верхний из подходящих.
  function of(layers, p) {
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
    for (const layer of layers || []) for (const e of layer.extents || []) for (const h of e.height) if (h > lo && h < hi) ys.add(h);
    return new Set([...ys].map((y) => of(layers, { x: p.x, y, z: p.z })));
  }

  return { of, span };
})();

if (typeof module !== 'undefined') module.exports = Floors;
