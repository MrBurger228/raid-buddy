// Поиск лута: места, шансы, цвета, маршрут — и данные о содержимом контейнеров.
const assert = require('assert');
const L = require('../src/renderer/lootfinder');
const { buildBundle } = require('../src/data');
const fx = require('./fixture');

const GPU = '57347ca924597744596b4e71', CHAIN = '5734758f24597738025ee253', KEY = '5913915886f774123603c392';
const PC = '59139c2186f77411564f8e42', JACKET = '578f8778245977358849a9b5';
const raw = fx.raw();
raw.maps.lootContainers = { [PC]: { id: PC, name: 'Системный блок', normalizedName: 'pc-block' }, [JACKET]: { id: JACKET, name: 'Куртка', normalizedName: 'jacket' },
  jacket2: { id: 'jacket2', name: 'Куртка', normalizedName: 'jacket' } };
raw.maps.maps[fx.CUSTOMS].lootContainers = [{ lootContainer: PC, position: { x: 0, y: 0, z: 0 } }, { lootContainer: PC, position: { x: 3, y: 0, z: 0 } }, { lootContainer: 'jacket2', position: { x: 300, y: 0, z: 0 } }];
const B = JSON.parse(JSON.stringify(buildBundle(raw)));

assert(B.contLoot[PC].map((i) => B.lootIds[i]).includes(GPU), 'видеокарта бывает в системном блоке');
assert.deepStrictEqual(B.contLoot.jacket2, B.contLoot[JACKET], 'вариант контейнера берёт список обычного');

const pts = L.points(B, fx.CUSTOMS, [GPU]);
assert.deepStrictEqual(pts.map((p) => p.kind).sort(), ['cont', 'cont', 'loose']);
assert(pts.every((p, i) => !i || pts[i - 1].chance >= p.chance), 'лучшие места первыми');
assert(pts.every((p) => p.chance > 0 && p.chance <= 1));
assert.strictEqual(L.points(B, fx.CUSTOMS, [GPU], { containers: false }).length, 1);
assert.strictEqual(L.points(B, fx.CUSTOMS, []).length, 0);
// чем больше нужного может лежать в точке, тем выше шанс
const one = L.points(B, fx.CUSTOMS, [GPU], { containers: false })[0].chance;
const two = L.points(B, fx.CUSTOMS, [GPU, CHAIN], { containers: false })[0].chance;
assert(two > one);
assert(L.known(B, KEY) && !L.known(B, 'нет такого'));

// цвет: хуже — краснее, лучше — зеленее
const t = L.scale([{ chance: 0.4 }, { chance: 0.01 }]);
assert.strictEqual(t(0.4), 1); assert.strictEqual(t(0.01), 0); assert(t(0.05) > 0 && t(0.05) < 1);
const hue = (x) => Number(/hsl\((\d+)/.exec(L.color(x))[1]);
assert(hue(0) < 15 && hue(0.5) > hue(0.2) && hue(1) > 110);
assert(L.scale([{ chance: 0.3 }, { chance: 0.29 }])(0.29) > 0.9, 'почти одинаковые места — почти один цвет');

// соседние точки — одна остановка, маршрут не петляет
assert.strictEqual(L.stops(pts.filter((p) => p.kind === 'cont')).length, 1);
const at = (x, z) => ({ p: { x, y: 0, z }, pts: [], chance: 0.2 });
const r = L.route([at(300, 0), at(100, 0), at(200, 0), at(5000, 0)], { x: 0, y: 0, z: 0 }, 3);
assert.deepStrictEqual(r.stops.map((s) => s.p.x), [100, 200, 300]);
assert.strictEqual(Math.round(r.length), 300);
assert.strictEqual(L.rankMaps(B, [fx.CUSTOMS], [GPU])[0].count, 3);

// Текущий рейд по логам: карта, начало и конец
const { parseLogEntries, interpretEntry, raidFromEvents } = require('../src/gamewatch');
const v = '1.3.5.1.49322';
const lines = [
  `2026-12-21 20:49:00.000|${v}|Debug|application|GC mode switched to Enabled`,
  `2026-12-21 20:50:00.000|${v}|Info|application|scene preset path:maps/customs_preset.bundle rcid:customs.ScenesPreset.asset`,
  `2026-12-21 20:50:30.000|${v}|Debug|application|TRACE-NetworkGameCreate profileStatus: 'Profileid: x, Status: Busy, RaidMode: Online, Location: bigmap, Sid: x, GameMode: deathmatch, shortId: AB12CD'`,
  `2026-12-21 20:51:11.728|${v}|Info|application|GameStarted:239.71(0) real:249.91(0) diff:10.19`,
];
const state = (l) => raidFromEvents(parseLogEntries(l.join('\r\n')).map(interpretEntry).filter(Boolean));
assert.strictEqual(state(lines).phase, 'raid');
assert.strictEqual(state(lines).nameId, 'bigmap');
assert.strictEqual(new Date(state(lines).startedAt).getMinutes(), 51);
assert.strictEqual(state([...lines, `2026-12-21 20:53:10.723|${v}|Debug|application|GC mode switched to Enabled`]).phase, 'menu');
console.log('Проверка поиска лута и рейда по логам пройдена');
