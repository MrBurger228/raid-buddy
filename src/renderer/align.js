/* Подгонка схем карт под игру. Схемы tarkov-dev-svg-maps нарисованы от руки и местами сдвинуты на 1–6 м от настоящих мест,
   а метки, двери и позиция игрока берутся в точных координатах игры. Поэтому двигаем не метки, а схему.
   Поправки измерены по снимкам игры с tarkov.dev и по самим точкам (лут, двери). Без интерфейса, проверяет test/align.test.js.

   Оси — как на экране, в метрах: X вправо, Y вниз (на картах с поворотом 180° это −x и z игры).
   x, y — узлы [место, сдвиг]: между узлами сдвиг меняется плавно.
   geo — отпечаток рисунка, для которого измерена поправка. Схему на сайте перерисовали — поправка не применяется. */
'use strict';

const MapAlign = (() => {
  const FIX = {
    customs: { geo: '73ba9e11', x: [[-705.6, -0.49], [366.2, 0.99]], y: [[-305.7, -1.08], [236, -0.08]] },
    'ground-zero': { geo: 'a21f7be5', x: [[-249.1, -0.55], [99.4, 0.24]], y: [[-124.2, -0.73], [364.3, 0.85]] },
    reserve: { geo: '8382fec8', x: [[-289.2, -0.92], [303.5, -0.74]], y: [[-293.1, -0.61], [244.6, -0.49]] },
    woods: { geo: '31064b01', x: [[-646.1, -1.79], [761.2, -1.7]], y: [[-914.1, 0.7], [442.4, -0.86]] },
    lighthouse: { geo: '71d5dba2', x: [[-515, 0.15], [545, -1.65]], y: [[-998, -0.14], [725, -3.06]] },
    shoreline: { geo: 'f13ce76c', x: [[-504.2, -4.01], [1056.4, 2.76]], y: [[-415.1, -1.28], [618.3, 3.06]] },
    // На Развязке каждый этаж торгового центра нарисован со своей ошибкой
    interchange: { geo: '88a0d059', floors: {
      Ground_Level: { x: [[-300, -2.1], [-190, -1.7], [-150, -0.5], [-100, -0.1], [0, 0.05], [100, 0.4], [200, 0.65]], y: [[-330, -0.5], [-250, -0.2], [-150, 0.2], [-50, 0.45], [50, 0.65], [150, 0.95], [230, 1.05]] },
      First_Floor: { x: [[-130, -1], [-70, -0.4], [-10, -0.1], [50, 0.5], [110, 0.85], [170, 1.15], [230, 1.25]], y: [[-330, -0.25], [-190, -0.35], [-120, 0.3], [-50, 0.45], [20, 0.2], [90, 1.1], [230, 1.1]] },
      Second_Floor: { x: [[-130, -1], [-70, -0.8], [-10, 0.9], [50, 1.9], [230, 1.6]], y: [[-330, -0.1], [-190, -0.3], [-120, 0.7], [-50, 0.45], [20, 0], [230, -0.3]] },
    } },
  };
  // Снимок Берега привязан к координатам неточно (на краях до 2 м) — уточнённая привязка для того же снимка
  const TILES = { shoreline: { path: '/shoreline/main_summer/', was: [0.16, 83.2, 0.16, 111.1], now: [0.160449, 83.084, 0.160449, 111.135] } };

  // Отпечаток рисунка: только линии, без порядка и пробелов — на сайте и в зеркале файл записан по-разному
  function print(svg) {
    const all = [...svg.matchAll(/\sd="([^"]+)"/g)].map((m) => m[1].replace(/\s+/g, ' ').trim()).sort().join('|');
    let h = 0x811c9dc5;
    for (let i = 0; i < all.length; i++) h = Math.imul(h ^ all.charCodeAt(i), 0x01000193);
    return (h >>> 0).toString(16).padStart(8, '0');
  }
  const base = (nn) => String(nn).replace(/^night-|-21$/g, ''); // у ночной и начальной версии карты та же схема
  const find = (nn, svg) => { const f = Object.hasOwn(FIX, base(nn)) ? FIX[base(nn)] : null; return f && f.geo === print(svg) ? f : null; };

  // Сдвиг в месте v. За крайними узлами — как у крайнего, кроме прямой из двух узлов: она продолжается
  function shift(knots, v) {
    const n = knots.length;
    let i = 1;
    while (i < n - 1 && v > knots[i][0]) i++;
    const [a, da] = knots[i - 1], [b, db] = knots[i];
    let t = (v - a) / (b - a);
    if (n > 2) t = Math.max(0, Math.min(1, t));
    return da + (db - da) * t;
  }

  const toScreen = (x, z, rot) => { const a = (rot || 0) * Math.PI / 180, c = Math.cos(a), s = Math.sin(a); return [x * c - z * s, -(x * s + z * c)]; };
  const toGame = (X, Y, rot) => { const a = (rot || 0) * Math.PI / 180, c = Math.cos(a), s = Math.sin(a); return [X * c - Y * s, -X * s - Y * c]; };

  // Где на карте лежит рисунок vb = [x, y, ширина, высота]: левый верхний угол и метры в единице рисунка.
  // Без поправки он вписан в bounds с сохранением пропорций, как на tarkov.dev.
  function frame(bounds, rot, vb, fix) {
    const p = toScreen(bounds[0][0], bounds[0][1], rot), q = toScreen(bounds[1][0], bounds[1][1], rot);
    const w = Math.abs(p[0] - q[0]), h = Math.abs(p[1] - q[1]), s = Math.min(w / vb[2], h / vb[3]);
    let x0 = Math.min(p[0], q[0]) + (w - vb[2] * s) / 2, y0 = Math.min(p[1], q[1]) + (h - vb[3] * s) / 2, x1 = x0 + vb[2] * s, y1 = y0 + vb[3] * s;
    if (fix && fix.x) { x0 += shift(fix.x, x0); x1 += shift(fix.x, x1); y0 += shift(fix.y, y0); y1 += shift(fix.y, y1); }
    return { x: x0, y: y0, sx: (x1 - x0) / vb[2], sy: (y1 - y0) / vb[3], x1, y1 };
  }
  // Те же границы в координатах игры — для Leaflet
  const area = (f, rot) => [toGame(f.x, f.y, rot), toGame(f.x1, f.y1, rot)];

  // Перенести линию: fx и fy переводят x и y по отдельности, поэтому прямые вдоль осей остаются прямыми
  function warpPath(d, fx, fy) {
    const COUNT = { M: 2, L: 2, T: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, A: 7, Z: 0 }, out = [], r = (v) => +v.toFixed(3);
    let x = 0, y = 0, sx = 0, sy = 0;
    for (const [, c, args] of d.matchAll(/([a-zA-Z])([^a-zA-Z]*(?:e[-+]?\d[^a-zA-Z]*)*)/g)) {
      const C = c.toUpperCase(), n = COUNT[C], rel = c !== C;
      if (n === undefined) return d;
      if (!n) { out.push('Z'); x = sx; y = sy; continue; }
      // у дуги флаги бывают слитно («a1 1 0 01.5 2») — читаем их по одному знаку
      const v = [], num = /\s*,?\s*([-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)/iy, flag = /\s*,?\s*([01])/y;
      for (let at = 0; ;) { const re = C === 'A' && (v.length % 7 === 3 || v.length % 7 === 4) ? flag : num; re.lastIndex = at; const m = re.exec(args); if (!m) break; v.push(+m[1]); at = re.lastIndex; }
      if (!v.length || v.length % n) return d; // непонятная запись — оставляем линию как была
      for (let i = 0; i < v.length; i += n) {
        const a = v.slice(i, i + n), bx = rel ? x : 0, by = rel ? y : 0;
        if (C === 'H') { x = bx + a[0]; out.push('H' + r(fx(x))); } else if (C === 'V') { y = by + a[0]; out.push('V' + r(fy(y))); }
        else if (C === 'A') { x = bx + a[5]; y = by + a[6]; out.push('A' + [...a.slice(0, 5), r(fx(x)), r(fy(y))].join(' ')); }
        else {
          const p = a.map((k, j) => (j % 2 ? by : bx) + k);
          x = p[n - 2]; y = p[n - 1];
          out.push((C === 'M' && i ? 'L' : C) + p.map((k, j) => r(j % 2 ? fy(k) : fx(k))).join(' '));
          if (C === 'M' && !i) { sx = x; sy = y; }
        }
      }
    }
    return out.join('');
  }
  // Перевод единиц рисунка для этажа со своей поправкой
  function warps(f, vb, k) {
    return [(u) => u + shift(k.x, f.x + (u - vb[0]) * f.sx) / f.sx, (v) => v + shift(k.y, f.y + (v - vb[1]) * f.sy) / f.sy];
  }

  // Настройки карты с уточнённой привязкой снимка
  function config(nn, cfg) {
    const t = cfg && Object.hasOwn(TILES, nn) ? TILES[nn] : null;
    return t && String(cfg.tilePath).includes(t.path) && String(cfg.transform) === String(t.was) ? { ...cfg, transform: t.now } : cfg;
  }

  return { FIX, print, find, shift, toScreen, toGame, frame, area, warpPath, warps, config };
})();

if (typeof module !== 'undefined') module.exports = MapAlign;
