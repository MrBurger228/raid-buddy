// Сверяет этажи на картах со свежими данными игры. Нужен интернет: node tools/check-floors.js [карта …]
// Идея проверки: рядом стоящие вещи на одном уровне обязаны быть на одном этаже, а на разных уровнях — на разных.
// Нашлось новое — поправьте высоты в src/renderer/floor-levels.js. С SHOW=1 видно и то, что известно и так задумано.
const Floors = require('../src/renderer/floors');

const MAPS = 'https://raw.githubusercontent.com/the-hideout/tarkov-dev/main/src/data/maps.json';
const POINTS = 'https://json.tarkov.dev/regular/maps';
const NEAR = 7; // м по горизонтали
// Насколько точка вещи выше пола, под ней: медиана по всем картам. Остальные стоят на 0,2–0,8 м, для них хватает среднего
const LIFT = { drawer: 0.81, jacket: 1.16, safe: 0.43, toolbox: 0.34, 'cash-register': 1.03, 'duffle-bag': 0.32, 'pc-block': 0.22, 'weapon-box': 0.49, 'wooden-crate': 0.45, 'wooden-ammo-box': 0.81, 'grenade-box': 0.64, 'technical-supply-crate': 0.81, 'medical-supply-crate': 0.88, 'ration-supply-crate': 0.94, 'dead-scav': 0.1, 'plastic-suitcase': 0.1, 'civilian-body': -0.98, 'buried-barrel-cache': -0.47, 'ground-cache': -0.42, door: 1.02, trunk: 0.6, spawn: 0 };
// Сколько таких пар осталось после проверки 28.12.2026: лестницы, склоны, двухъярусные склады и верхние комнаты, которых на схеме нет.
// [на одном уровне, но этажи разные; на разных уровнях, но этаж один]
const KNOWN = {
  'streets-of-tarkov': [0, 90], 'ground-zero': [3, 42], customs: [1, 8], factory: [0, 18], interchange: [0, 20], 'the-lab': [0, 8], reserve: [1, 22],
  shoreline: [0, 162], // почти всё вне санатория: дома на склонах, этажей у которых на схеме нет
};

const get = async (url) => { const r = await fetch(url); if (!r.ok) throw new Error(`${url}: ${r.status}`); return r.json(); };

function check(nn, layers, map, kinds) {
  const pts = [];
  const add = (list, type) => { for (const e of list || []) if (e.position) pts.push({ ...e.position, floor: Floors.of(layers, e.position), level: e.position.y - (LIFT[type(e)] ?? 0.5) }); };
  add(map.lootContainers, (e) => kinds[e.lootContainer]);
  add(map.locks, (e) => e.lockType);
  add(map.spawns, () => 'spawn');
  const bad = [[], []];
  pts.forEach((a, i) => {
    for (const b of pts.slice(i + 1)) {
      if (Math.hypot(a.x - b.x, a.z - b.z) > NEAR) continue;
      const d = Math.abs(a.level - b.level);
      if (d < 0.35 && a.floor !== b.floor) bad[0].push([a, b]);
      else if (d > 2.3 && d < 20 && a.floor === b.floor) bad[1].push([a, b]);
    }
  });
  return bad;
}

async function main() {
  const [maps, { data }] = await Promise.all([get(MAPS), get(POINTS)]);
  const kinds = Object.fromEntries(Object.values(data.lootContainers).map((c) => [c.id, c.normalizedName]));
  const only = process.argv.slice(2);
  let fail = false;
  for (const group of maps) {
    const nn = group.normalizedName, config = group.maps.find((m) => m.projection === 'interactive');
    const map = Object.values(data.maps).find((m) => m.normalizedName === nn);
    if (!map || !config || !(config.layers || []).length || (only.length && !only.includes(nn))) continue;
    const layers = Floors.refine(nn, config.layers), bad = check(nn, layers, map, kinds), known = KNOWN[nn] || [0, 0];
    const name = (f) => (f === null ? 'Земля' : layers[f].name);
    const over = bad.map((b, i) => b.length > known[i]);
    console.log(`${over.some(Boolean) ? '✗' : '✓'} ${nn}: один уровень и разные этажи — ${bad[0].length} (было ${known[0]}), разные уровни и один этаж — ${bad[1].length} (было ${known[1]})`);
    if (over.some(Boolean)) fail = true;
    bad.forEach((list, i) => {
      if (!over[i] && !process.env.SHOW) return;
      const spots = [];
      for (const [a, b] of list) {
        const s = spots.find((t) => Math.hypot(t.x - a.x, t.z - a.z) < 25) || spots[spots.push({ x: a.x, z: a.z, n: 0, ys: new Set(), fl: new Set() }) - 1];
        s.n++; for (const q of [a, b]) { s.ys.add(q.y.toFixed(1)); s.fl.add(name(q.floor)); }
      }
      for (const s of spots.sort((a, b) => b.n - a.n).slice(0, 12)) console.log(`    x ${s.x.toFixed(0)}, z ${s.z.toFixed(0)}: ${s.n}, этажи: ${[...s.fl].join(', ')}; высоты: ${[...s.ys].sort((a, b) => a - b).slice(0, 10).join(' ')}`);
    });
  }
  if (fail) process.exitCode = 1;
}
main().catch((e) => { console.error(e.message); process.exitCode = 1; });
