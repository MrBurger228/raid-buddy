// Данные tarkov.dev бывают неполными, испорченными или с мусором: карта от этого не должна пустеть или ломаться.
const assert = require('assert');
const fs = require('fs'), os = require('os'), path = require('path');
const { DataManager, buildBundle } = require('../src/data');
const { raw, CUSTOMS } = require('./fixture');

const p = (x) => ({ x, y: 0, z: 0 });
const HOUR = 3600e3;
const list = (n, f) => Array.from({ length: n }, (_, i) => f(i));
const mapsOf = (n) => ({ data: { maps: { [CUSTOMS]: { normalizedName: 'customs', extracts: list(n, (i) => ({ position: p(i) })), lootLoose: list(100, (i) => ({ position: p(i) })) } } } });
const tasksOf = (n) => ({ data: { tasks: Object.fromEntries(list(100, (i) => [i, { objectives: [{ zones: i < n ? [{ position: p(i) }] : [] }] }])) } });

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rbd-')), logs = [], real = global.fetch;
  const dm = new DataManager(dir, (m) => logs.push(m));
  let answer;
  global.fetch = async () => { if (answer instanceof Error) throw answer; return new Response(typeof answer === 'string' ? answer : JSON.stringify(answer)); };
  const file = path.join(dir, 'f.json');
  const age = (h) => { const t = new Date(Date.now() - h * HOUR); fs.utimesSync(file, t, t); };
  const ask = (part, now) => { answer = now; return dm.fetchJson('http://x', 'f', 6 * HOUR, false, part); };
  const start = (json, h = 7) => { fs.writeFileSync(file, typeof json === 'string' ? json : JSON.stringify(json)); age(h); };
  try {
    // координаты пропали у части целей — остаётся прежний файл, и спросим снова при следующем обновлении
    start(tasksOf(100));
    assert.deepStrictEqual(await ask('tasks', tasksOf(90)), tasksOf(100));
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(file, 'utf8')), tasksOf(100));
    assert(logs.some((m) => m.includes('100 → 90')), 'в журнале видно, чего не хватило');
    assert.deepStrictEqual(await ask('tasks', tasksOf(100)), tasksOf(100), 'данные вернулись');
    assert(Date.now() - fs.statSync(file).mtimeMs < HOUR);
    start(tasksOf(100));
    assert.deepStrictEqual(await ask('tasks', tasksOf(99)), tasksOf(99), 'мелкая правка — это не потеря');
    // с карты пропали выходы
    start(mapsOf(10));
    assert.deepStrictEqual(await ask('maps', mapsOf(0)), mapsOf(10));
    start(mapsOf(10));
    assert.deepStrictEqual(await ask('maps', mapsOf(9)), mapsOf(9));
    // «мало» уже четвёртый день — значит, так и в игре
    start(mapsOf(10), 80);
    assert.deepStrictEqual(await ask('maps', mapsOf(5)), mapsOf(5));
    // испорченный файл, пустой ответ, обрыв связи
    start('{"data":{"maps', 1);
    assert.deepStrictEqual(await ask('maps', mapsOf(3)), mapsOf(3), 'недописанный файл скачиваем заново');
    start(mapsOf(10));
    assert.deepStrictEqual(await ask('maps', { errors: ['x'] }), mapsOf(10));
    assert.deepStrictEqual(await ask('maps', '<html>'), mapsOf(10));
    assert.deepStrictEqual(await ask('maps', new Error('нет сети')), mapsOf(10));
    fs.rmSync(file);
    await assert.rejects(ask('maps', new Error('нет сети')), (e) => e.offline);
    assert.deepStrictEqual(fs.readdirSync(dir), [], 'временных файлов не остаётся');
  } finally { global.fetch = real; fs.rmSync(dir, { recursive: true, force: true }); }

  // точки без координат не попадают в данные: одна такая не дала бы открыть карту
  const r = raw(), m = r.maps.maps[CUSTOMS], kinds = ['extracts', 'transits', 'locks', 'hazards', 'spawns', 'lootContainers', 'lootLoose', 'stationaryWeapons', 'switches'];
  const count = (B) => { const x = B.maps[CUSTOMS]; return ['extracts', 'transits', 'locks', 'hazards', 'spawns', 'containers', 'loose', 'stationary', 'switches', 'snipers'].map((k) => x[k].length); };
  const before = count(buildBundle(raw()));
  for (const k of kinds) m[k] = [...(m[k] || []), ...[null, undefined, {}, { x: 1, y: null, z: 2 }].map((position) => ({ ...((m[k] || [])[0] || { name: 'x' }), position }))];
  m.bosses.push({ mob: 'x', spawnChance: 1, spawnLocations: [{ name: 'y', chance: 1, positions: [null] }, { name: 'z', chance: 1 }] });
  // лут далеко за краем карты — мусор: на Заводе такие точки уводили бы маршрут за 150 м от здания
  m.lootLoose.push({ ...m.lootLoose[0], position: { x: 90000, y: 0, z: 0 } });
  const B = buildBundle(r);
  assert.deepStrictEqual(count(B), before);
  assert(B.maps[CUSTOMS].bosses.pop().locs.every((l) => l.pos === null));
  console.log('Проверка неполных данных пройдена');
})().catch((e) => { console.error(e); process.exit(1); });
