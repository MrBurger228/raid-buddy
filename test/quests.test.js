// Цели квестов на карте: если в данных tarkov.dev пропали координаты, берём их из своего запаса.
const assert = require('assert');
const { buildBundle } = require('../src/data');
const POINTS = require('../src/data/quest-points.json');
const { raw } = require('./fixture');

const STREETS = '5714dc692459777137212e12', CENSUS = '639135d89444fb141f4e6eeb';
const num = (p) => [p.x, p.y, p.z].every(Number.isFinite);
assert(Object.keys(POINTS).length > 500, 'запас координат не пустой');
for (const [id, o] of Object.entries(POINTS)) {
  assert(/^[0-9a-f]{24}$/.test(id) && (o.zones || o.possibleLocations), id);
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
console.log('Проверка целей квестов пройдена');
