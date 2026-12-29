// Цели квестов на карте: если в данных tarkov.dev пропали координаты, берём их из своего запаса.
const assert = require('assert');
const { buildBundle } = require('../src/data');
const POINTS = require('../src/data/quest-points.json');
const { raw } = require('./fixture');

const STREETS = '5714dc692459777137212e12', CENSUS = '639135d89444fb141f4e6eeb';
const num = (p) => [p.x, p.y, p.z].every(Number.isFinite);
assert(Object.keys(POINTS).length > 500, 'запас координат не пустой');
for (const [id, o] of Object.entries(POINTS)) {
  assert(/^[0-9a-f]{24}$/.test(id) && (o.zones || o.possibleLocations || o.transit), id);
  if (o.transit) assert(o.transit.length === 2 && o.transit.every((m) => /^[0-9a-f]{24}$/.test(m)), id);
  for (const z of o.zones || []) assert(z.map && num(z.position), id);
  for (const l of o.possibleLocations || []) assert(l.map && l.positions.length && l.positions.every(num), id);
}

const r = raw(), tasks = r.tasks.tasks;
const live = [{ map: STREETS, positions: [{ x: 1, y: 2, z: 3 }] }];
const task = (id, objectives) => { tasks[id] = { id, name: id, trader: 't', taskRequirements: [], objectives }; };
task('lost', [{ id: CENSUS, type: 'findQuestItem', maps: [STREETS] }]);
task('empty', [{ id: CENSUS, type: 'findQuestItem', maps: [STREETS], zones: [], possibleLocations: [] }]);
task('live', [{ id: CENSUS, type: 'findQuestItem', maps: [STREETS], possibleLocations: live }]);
task('unknown', [{ id: 'nope', type: 'visit', maps: [STREETS] }]);
const T = buildBundle(r).tasks;
for (const k of ['lost', 'empty']) assert.deepStrictEqual(T[k].objectives[0].possibleLocations, POINTS[CENSUS].possibleLocations, 'координаты пропали — берём из запаса');
assert.deepStrictEqual(T.live.objectives[0].possibleLocations, live, 'свежие данные главнее запаса');
assert(!T.unknown.objectives[0].zones && !T.unknown.objectives[0].possibleLocations, 'неизвестную цель не выдумываем');

// «Выйти через …» и «Перейти на …»: своих координат у цели нет, показываем сам выход или переход
const QuestPoints = require('../src/renderer/questpoints');
const CUSTOMS = '56f40101d2720b2a4d8b45d6', RESERVE = '5704e5fad2720bc05b8b4567';
const B = buildBundle((() => { const x = raw(); require('../src/extracts').markExtracts(x.maps.maps); return x; })());
const at = (o, ids = [CUSTOMS]) => QuestPoints.of(B, o, ids).map((x) => x.p.x);
assert.deepStrictEqual(at({ exit: 'ЗБ-1011', maps: [CUSTOMS] }), [623], 'выход из задания');
assert.deepStrictEqual(at({ transit: [CUSTOMS, RESERVE], maps: [CUSTOMS] }), [650.64], 'переход на другую карту');
assert.deepStrictEqual(at({ transit: [CUSTOMS, STREETS], maps: [CUSTOMS] }), [], 'другой переход не подставляем');
assert.deepStrictEqual(at({ exit: 'ЗБ-1011', maps: [STREETS] }), [], 'выход с тем же именем на другой карте не считается');
assert.deepStrictEqual(at({ exit: 'ЗБ-1011', zones: [{ map: CUSTOMS, position: { x: 5, y: 0, z: 5 } }] }), [5], 'точка из данных игры главнее');
// выход, которого нет в данных tarkov.dev: добавляем сами, а когда появится — берём из данных
{
  const { markExtracts, MISSING } = require('../src/extracts');
  const lh = (extracts) => { const m = { a: { normalizedName: 'lighthouse', extracts } }; markExtracts(m); return m.a.extracts; };
  const [car] = MISSING.lighthouse;
  assert.strictEqual(lh([]).length, 1);
  assert(lh([])[0].wiki && lh([])[0].cond.pay === '5 000 ₽');
  const own = lh([{ name: car.name, faction: 'pmc', position: { x: 1, y: 2, z: 3 } }]);
  assert(own.length === 1 && own[0].position.x === 1 && !own[0].wiki);
}
console.log('Проверка целей квестов пройдена');
