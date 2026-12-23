// Обновить src/data/container-spawn.json: как часто контейнер каждого типа стоит на своём месте.
// tarkov.dev отдаёт все возможные места, а в каждом рейде игра занимает только часть из них.
// Источник — статистика рейдов проекта Single Player Tarkov (CC BY-NC-SA 4.0). Берём только среднее
// по типу контейнера на карте: у отдельных мест в источнике нет координат.
// Запуск: node tools/update-container-spawn.js
const fs = require('fs');
const path = require('path');

const BASE = 'https://raw.githubusercontent.com/sp-tarkov/server-csharp/master/Libraries/SPTarkov.Server.Assets/SPT_Data/database/locations';
const MAPS = { factory: 'factory4_day', 'night-factory': 'factory4_night', customs: 'bigmap', woods: 'woods', lighthouse: 'lighthouse', shoreline: 'shoreline',
  reserve: 'rezervbase', interchange: 'interchange', 'streets-of-tarkov': 'tarkovstreets', 'the-lab': 'laboratory', 'ground-zero': 'sandbox',
  'ground-zero-21': 'sandbox_high', 'the-labyrinth': 'labyrinth' };

(async () => {
  const maps = {};
  await Promise.all(Object.entries(MAPS).map(async ([nn, dir]) => {
    const res = await fetch(`${BASE}/${dir}/staticContainers.json`);
    if (!res.ok) throw new Error(`${nn}: HTTP ${res.status}`);
    const by = {};
    for (const c of (await res.json()).staticContainers) (by[c.template.Items[0]._tpl] = by[c.template.Items[0]._tpl] || []).push(c.probability);
    maps[nn] = Object.fromEntries(Object.entries(by).sort().map(([id, p]) => [id, Math.round(p.reduce((a, b) => a + b, 0) / p.length * 100) / 100]));
  }));
  const out = { source: 'Single Player Tarkov, https://github.com/sp-tarkov/server-csharp (CC BY-NC-SA 4.0)', maps: Object.fromEntries(Object.keys(MAPS).map((k) => [k, maps[k]])) };
  fs.writeFileSync(path.join(__dirname, '..', 'src', 'data', 'container-spawn.json'), JSON.stringify(out) + '\n');
  console.log(`карт: ${Object.keys(maps).length}`);
})().catch((e) => { console.error(e.message); process.exit(1); });
