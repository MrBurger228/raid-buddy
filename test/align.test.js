// Подгонка схемы под координаты игры: сдвиги, перенос линий, привязка снимка.
const assert = require('assert');
const A = require('../src/renderer/align');
const { flatten } = require('../tools/places/geo');

// сдвиг между узлами
assert.strictEqual(A.shift([[0, 0], [100, 2]], 50), 1);
assert.strictEqual(A.shift([[0, 0], [100, 2]], 150), 3); // прямая продолжается
assert.strictEqual(A.shift([[0, 0], [100, 2], [200, 2]], -50), 0); // ломаная — нет
assert.strictEqual(A.shift([[0, 1], [100, 2], [200, 4]], 150), 3);

// экран ↔ игра при любом повороте карты
for (const rot of [0, 90, 180, 270]) {
  const back = A.toGame(...A.toScreen(12, -34, rot), rot);
  assert(Math.hypot(back[0] - 12, back[1] + 34) < 1e-9);
}

// без поправки схема вписана в границы с сохранением пропорций, по центру
const f = A.frame([[100, -50], [-100, 50]], 180, [0, 0, 100, 100]);
assert.deepStrictEqual([f.x, f.y, f.sx, f.sy].map((v) => +v.toFixed(6)), [-50, -50, 1, 1]);
const g = A.frame([[100, -50], [-100, 50]], 180, [0, 0, 200, 100], { x: [[-100, -2], [100, 2]], y: [[-50, 1], [50, 1]] });
assert.deepStrictEqual([g.x, g.x1, g.y, g.y1].map((v) => +v.toFixed(6)), [-102, 102, -49, 51]);

// перенос линий: все виды команд дают тот же рисунок, сдвинутый на 5 и −3
const all = 'm10 10h5v5l-3 2c1 1 2 2 3 1s2-1 3 0q1 1 2 0t2 0a2 2 0 0 1 3 1zM40 40 50 50 60 40H45V42S1 2 3 4e0Z';
const moved = flatten(A.warpPath(all, (x, y) => [x + 5, y - 3])), was = flatten(all);
assert.strictEqual(moved.length, was.length);
moved.forEach((p, i) => { assert.strictEqual(p.length, was[i].length); p.forEach(([x, y], j) => assert(Math.hypot(x - was[i][j][0] - 5, y - was[i][j][1] + 3) < 0.01, `линия ${i}, точка ${j}`)); });
assert.strictEqual(A.warpPath('M0 0a2 2 0 013 1z', (x, y) => [x + 1, y]), 'M1 0A2 2 0 0 1 4 1Z'); // флаги дуги слитно с числом
assert.strictEqual(A.warpPath('M1 2 3Z', (x, y) => [x, y]), 'M1 2 3Z'); // непонятную запись не трогаем

assert.strictEqual(A.warpPath('M0 0H10V10H0Z', (x, y) => [x + 1, y]), 'M1 0H11V10H1Z'); // прямые вдоль осей остаются короткими
assert.strictEqual(A.warpPath('M0 0H10V10h-10zh5', (x, y) => [x + y / 10, y + x / 10]), 'M0 0L10 1L11 11L1 10ZL5 0.5'); // а если сдвиг разный — становятся наклонными

// отпечаток не зависит от порядка и пробелов, но замечает другой рисунок
const one = '<path id="a" d="M1 2h3"/><path d="M5  6v1"/>', two = '<path d="M5 6v1">\n</path><path d="M1 2h3"/>';
assert.strictEqual(A.print(one), A.print(two));
assert.notStrictEqual(A.print(one), A.print(one.replace('h3', 'h4')));
assert.strictEqual(A.find('shoreline', one), null); // схему перерисовали — старая поправка не годится
assert.strictEqual(A.find('constructor', one), null);

// поправки в разумных пределах, места по возрастанию, порядок линий не ломается
for (const [nn, fix] of Object.entries(A.FIX)) for (const k of fix.floors ? Object.values(fix.floors) : [fix]) for (const axis of [k.x, k.y]) {
  assert(axis.length > 1 && axis.every(([, d]) => Math.abs(d) < 6), nn);
  for (let i = 1; i < axis.length; i++) assert(axis[i][0] > axis[i - 1][0] && Math.abs(axis[i][1] - axis[i - 1][1]) < 0.05 * (axis[i][0] - axis[i - 1][0]), nn);
}

// сетка сдвигов: между узлами плавно, за краем как на краю
const grid = { x: 0, y: 0, step: 10, w: 2, h: 2, v: Int8Array.from([0, 0, 10, 0, 0, 20, 10, 20]) };
const near = (a, b) => assert(Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.01, `${a} вместо ${b}`);
near(A.fieldShift(grid, 5, 5), [0.5, 1]);
near(A.fieldShift(grid, -50, 5), [0, 1]);
near(A.fieldShift(grid, 99, 99), [1, 2]);
near(A.mover({ field: grid }, { x: 0, y: 0, sx: 2, sy: 2 }, [0, 0, 5, 5], 'любой этаж')(2.5, 2.5), [2.75, 3]); // сдвиг в метрах, рисунок в своих единицах
const tower = { field: { ...grid, floors: { Second_Floor: { ...grid, v: grid.v.map((d) => -d) } } } }; // у этажа своя сетка, у остальных общая
near(A.mover(tower, { x: 0, y: 0, sx: 1, sy: 1 }, [0, 0, 10, 10], 'Second_Floor')(5, 5), [4.5, 4]);
near(A.mover(tower, { x: 0, y: 0, sx: 1, sy: 1 }, [0, 0, 10, 10], 'First_Floor')(5, 5), [5.5, 6]);
assert.strictEqual(A.mover({ x: [], y: [] }, {}, [], 'Ground_Level'), null);
for (const [nn, k] of Object.entries(require('../src/renderer/align-fields'))) for (const data of [k.data, ...Object.values(k.floors || {})]) {
  const v = new Int8Array(Buffer.from(data, 'base64')), d = (i, j, o) => v[(j * k.w + i) * 2 + o] / 10;
  assert.strictEqual(v.length, k.w * k.h * 2, nn);
  assert(/^[0-9a-f]{8}$/.test(k.geo), nn);
  for (let j = 0; j < k.h; j++) for (let i = 0; i < k.w; i++) for (const o of [0, 1]) {
    assert(Math.abs(d(i, j, o)) < 6, nn);
    if (i) assert(Math.abs(d(i, j, o) - d(i - 1, j, o)) < 0.6 * k.step, `${nn}: складка на схеме`);
    if (j) assert(Math.abs(d(i, j, o) - d(i, j - 1, o)) < 0.6 * k.step, `${nn}: складка на схеме`);
  }
}

// уточнённая привязка — только для того снимка, для которого измерена
const cfg = { tilePath: 'https://assets.tarkov.dev/maps/shoreline/main_summer/{z}/{x}/{y}.png', transform: [0.16, 83.2, 0.16, 111.1], minZoom: 2 };
assert.notDeepStrictEqual(A.config('shoreline', cfg).transform, cfg.transform);
assert.strictEqual(A.config('shoreline', { ...cfg }).minZoom, 2);
for (const c of [{ ...cfg, transform: [0.161, 83, 0.161, 111] }, { ...cfg, tilePath: 'https://assets.tarkov.dev/maps/shoreline_v2/{z}/{x}/{y}.png' }]) assert.strictEqual(A.config('shoreline', c), c);
assert.strictEqual(A.config('woods', cfg), cfg);
assert.strictEqual(A.config('terminal', null), null);

console.log('align: ok');
