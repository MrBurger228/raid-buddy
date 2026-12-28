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
// контейнер стоит на месте не в каждом рейде — шанс ниже ровно во столько же раз
const cont = (p) => L.points({ ...B, maps: { [fx.CUSTOMS]: { ...B.maps[fx.CUSTOMS], contP: { [PC]: p } } } }, fx.CUSTOMS, [GPU], { loose: false })[0].chance;
assert(Math.abs(cont(0.25) / cont(1) - 0.25) < 1e-9);
assert(B.maps[fx.CUSTOMS].contP[PC] > 0.3 && B.maps[fx.CUSTOMS].contP[PC] < 1);
assert.strictEqual(L.points(B, fx.CUSTOMS, [GPU], { containers: false }).length, 1);
assert.strictEqual(L.points(B, fx.CUSTOMS, []).length, 0);
// чем больше нужного может лежать в точке, тем выше шанс
const one = L.points(B, fx.CUSTOMS, [GPU], { containers: false })[0].chance;
const two = L.points(B, fx.CUSTOMS, [GPU, CHAIN], { containers: false })[0].chance;
assert(two > one);
assert(L.known(B, KEY) && !L.known(B, 'нет такого'));

// всё, что показано в «Местах с фото», есть и в слое ключей, и в поиске — даже если место знает только вики
for (const [nn, db] of Object.entries(require('../src/places').all())) {
  const rk = fx.raw();
  rk.maps.maps[fx.CUSTOMS].normalizedName = nn;
  for (const k of db.keys) rk.items.items[k.k] = { ...rk.items.items[KEY], id: k.k };
  const bk = JSON.parse(JSON.stringify(buildBundle(rk)));
  for (const k of db.keys) for (const x of (k.spawn && k.spawn.pts) || []) {
    if (!x.p || !(x.w || x.c)) continue;
    const hit = L.points(bk, fx.CUSTOMS, [k.k], { containers: false }).find((y) => y.p.x === x.p[0] && y.p.z === x.p[2] && (y.p.y ?? null) === x.p[1]);
    assert(hit && hit.src.gs.includes('keys') && !!hit.src.wiki === !!x.w, `${nn}: места ключа ${k.w} нет в слое ключей`);
  }
}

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

// «самый высокий шанс»: лучшие места берём, даже если они дальше; из одинаковых — те, что по дороге; свои точки — всегда
const sp = (x, chance) => ({ p: { x, y: 0, z: 0 }, pts: [], chance });
const far = [sp(900, 0.5), sp(10, 0.1), sp(20, 0.1), sp(-400, 0.1)], zero = { x: 0, y: 0, z: 0 };
assert.deepStrictEqual(L.route(far, zero, 2, undefined, { by: 'chance' }).stops.map((s) => s.p.x), [10, 900]);
assert.deepStrictEqual(L.route(far, zero, 2, undefined, { by: 'near' }).stops.map((s) => s.p.x), [10, 20]);
assert.deepStrictEqual(L.route(far, zero, 1, undefined, { by: 'chance', must: [sp(50, 1), sp(30, 1)] }).stops.map((s) => s.p.x), [30, 50]);

// Комната 206 на Таможне: на вики прямо указана вода — это место лучше любого контейнера
const K206 = Object.keys(require('../src/data/locked-rooms.json').keys).find((k) => { const r = require('../src/data/locked-rooms.json').keys[k].customs; return r && r.sure && r.sure.includes('5448fee04bdc2dbc018b4567'); });
assert(K206, 'в данных есть комната с бутылкой воды');
const room = { key: K206, position: { x: 230, y: 4, z: 138 }, sure: ['5448fee04bdc2dbc018b4567'], may: [GPU], loose: [], cont: {} };
const BR = { ...B, maps: { [fx.CUSTOMS]: { ...B.maps[fx.CUSTOMS], rooms: [room] } } };
const [w] = L.points(BR, fx.CUSTOMS, ['5448fee04bdc2dbc018b4567']);
assert(w.kind === 'room' && w.sure && w.chance > 0.8);
const mixed = { ...BR, maps: { [fx.CUSTOMS]: { ...BR.maps[fx.CUSTOMS], rooms: [{ ...room, sure: [...room.sure, 'other'] }] } } };
const [half] = L.points(mixed, fx.CUSTOMS, room.sure);
assert(!half.sure && half.chance < w.chance && half.chance > 0.5, 'один предмет из двух возможных — шанс ниже');
assert(!L.points(BR, fx.CUSTOMS, [GPU]).find((p) => p.kind === 'room').sure, '«иногда бывает» — не «почти всегда»');

// Один этаж обходим целиком, а не скачем вверх-вниз: точки стоят друг над другом парами
const up = (x, y) => ({ p: { x, y, z: 0 }, pts: [], chance: 0.5 });
const lv = L.route([up(0, 0), up(5, 9), up(10, 0), up(15, 9)], { x: -5, y: 0, z: 0 }, 4, (p) => (p.y > 5 ? 1 : null)).stops.map((s) => s.p.y);
assert.deepStrictEqual(lv, [0, 0, 9, 9]);

// Этажи: точка всегда ровно на одном, «Земля» — всё, что не попало ни на какой другой
const Floors = require('../src/renderer/floors');
const mall = [{ extents: [{ height: [25, 34], bounds: [[[100, -50], [-100, 50]]] }] }, { extents: [{ height: [34, 1000], bounds: [[[100, -50], [-100, 50]]] }] }];
const fl = (y, x = 0) => Floors.of(mall, { x, y, z: 0 });
assert.deepStrictEqual([fl(20), fl(25), fl(33.9), fl(34), fl(28, 500)], [null, 0, 0, 1, null]);
assert.strictEqual(Floors.of([{ extents: [{ height: [5, 1000] }] }, { extents: [{ height: [8, 11] }] }], { x: 0, y: 9, z: 0 }), 1, 'высоты пересеклись — берём верхний');
assert.strictEqual(Floors.of(undefined, { x: 0, y: 0, z: 0 }), null);
assert.deepStrictEqual([...Floors.span(mall, { x: 0, z: 0 }, 25, 34)], [0]);
assert.deepStrictEqual([...Floors.span(mall, { x: 0, z: 0 }, 20, 40)], [null, 0, 1]);
assert.strictEqual(Floors.span(mall, { x: 0, z: 0 }), null);

// Выходы: без условий и с условием. Про незнакомый выход не говорим, что он свободный
const { markExtracts, condition, RULES } = require('../src/extracts');
const ex = (nn, name, more) => condition(nn, { name, ...more });
assert.strictEqual(ex('customs', 'ex_customs_pmc_crossroads'), null);
assert.strictEqual(ex('customs', 'ex_customs_pmc_flare').s, 'Ракета');
assert.strictEqual(ex('customs', 'ex_customs_pmc_auto', { transferItem: { item: '5449016a4bdc2d6f028b456f', count: 20000 } }).s, '20 000 ₽');
assert.deepStrictEqual(ex('woods', 'woods_secret_minefield', { transferItem: { item: 'abc', count: 1 } }).items, ['abc']);
assert.strictEqual(ex('icebreaker', 'Heli', { transferItem: { item: '569668774bdc2da2298b4568', count: 2400 } }).pay, '2 400 €');
assert.ok(ex('customs', 'новый выход').unknown);
assert.strictEqual(ex('night-factory', 'Cellars').s, 'Ключ');
const gate = (x, faction, name = 'Gate 3') => ({ name, faction, position: { x, z: 0 } });
const night = { normalizedName: 'night-factory', extracts: [gate(9), gate(1)] };
markExtracts({ a: { normalizedName: 'factory', extracts: [gate(0, 'pmc'), gate(10, 'scav')] }, b: night });
assert.deepStrictEqual(night.extracts.map((e) => [e.faction, e.cond]), [['scav', undefined], ['pmc', null]], 'ночью те же выходы, что днём');
const { ICONS: icons } = new Function(require('fs').readFileSync(require('path').join(__dirname, '../src/renderer/icons.js'), 'utf8') + ';return { ICONS };')();
for (const [nn, list] of Object.entries(RULES)) for (const [name, c] of Object.entries(list)) if (c) assert.ok(icons[c.ic] && c.s && c.t, `${nn} ${name}`);

// Поиск лута общий для ПК и телефона: «выключено» — значение, а не пустая отметка
const { emptyProgress, applyOps, newLootRaid } = require('../src/store');
const pr = emptyProgress(), t0 = 1790000000000;
applyOps(pr, [{ section: 'pool', key: GPU, value: true }, { section: 'loot', key: 'on', value: false }, { section: 'loot', key: 'route', value: true }, { section: 'lootDone', key: '1_2_3', value: 1 }, { section: 'logCursor', key: 'x', value: 1 }]);
assert.deepStrictEqual([pr.pool, pr.loot, pr.lootDone, pr.logCursor], [{ [GPU]: true }, { on: false, route: true }, { '1_2_3': 1 }, '']);
applyOps(pr, [{ section: 'pool', key: GPU, value: null }, { section: 'tasks', key: 'a', value: false }]);
assert.deepStrictEqual([pr.pool, pr.tasks], [{}, {}]);
assert.strictEqual(newLootRaid(pr, t0), true, 'новый рейд сбрасывает «уже был»');
assert.deepStrictEqual([pr.lootDone, pr.loot.route], [{}, true], 'а список и маршрут остаются');
applyOps(pr, [{ section: 'lootDone', key: '1_2_3', value: 1 }]);
assert.strictEqual(newLootRaid(pr, t0 + 5000, true), false, 'тот же рейд после перезапуска программы');
assert.deepStrictEqual(pr.lootDone, { '1_2_3': 1 });
assert.strictEqual(newLootRaid(pr, t0 + 60000), true, 'быстро вышел и зашёл снова — рейд новый');
assert.deepStrictEqual(pr.lootDone, {});

// Снимки этажей: только с tarkov.dev, второй раз — с диска, без сети — старый снимок
(async () => {
  const fs = require('fs'), path = require('path'), os = require('os');
  const { createTiles } = require('../src/tiles');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rb-tiles-'));
  let n = 0, code = 200;
  const get = async () => { n++; if (!code) throw new Error('нет сети'); return new Response(code === 200 ? 'png' : '', { status: code }); };
  const tile = createTiles(dir, { get }), u = 'https://assets.tarkov.dev/maps/woods/main_0.16/6/1/2.png';
  for (const bad of ['http://127.0.0.1/maps/a/b/1/1/1.png', 'https://evil.com/maps/a/b/1/1/1.png', 'https://assets.tarkov.dev/maps/../a/b/1/1/1.png', 'https://assets.tarkov.dev@evil.com/maps/a/b/1/1/1.png', null]) await assert.rejects(tile(bad), /запрещённый/);
  assert.deepStrictEqual((await Promise.all([tile(u), tile(u)])).map(String), ['png', 'png']);
  await tile(u); assert.strictEqual(n, 1);
  code = 404; assert.strictEqual(await tile(u.replace('/2.', '/3.')), null);
  code = 0; await assert.rejects(tile(u.replace('/2.', '/4.')), /нет сети/);
  fs.utimesSync(path.join(dir, fs.readdirSync(dir)[0]), 0, 0);
  assert.strictEqual(String(await tile(u)), 'png');
  fs.rmSync(dir, { recursive: true, force: true });
  console.log('Проверка снимков этажей пройдена');
})().catch((e) => { console.error(e); process.exit(1); });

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
