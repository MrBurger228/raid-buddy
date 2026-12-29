// Обновить src/data/quest-points.json: где на картах цели квестов (зоны и места квестовых предметов).
// Это запас: если tarkov.dev однажды отдаст квесты без координат, цели всё равно останутся на карте.
// Источник — https://json.tarkov.dev (PvP и PvE: на картах это одни и те же места, но в PvP-данных часть зон пропущена).
// Запуск: node tools/update-quest-points.js
const fs = require('fs');
const path = require('path');

const FILE = path.join(__dirname, '..', 'src', 'data', 'quest-points.json');
const r2 = (v) => Math.round(v * 100) / 100;
const pt = (p) => ({ x: r2(p.x), y: r2(p.y), z: r2(p.z) });

// «Перейти с карты на карту»: координат у цели нет, но сам переход на карте есть. Карты берём из английского текста цели.
const get = async (p) => { const res = await fetch('https://json.tarkov.dev/' + p); if (!res.ok) throw new Error(`HTTP ${res.status}`); return (await res.json()).data; };
async function transits(mode, tasks, out) {
  const [en, maps, mapsEn] = await Promise.all([get(mode + '/tasks_en'), get(mode + '/maps'), get(mode + '/maps_en')]);
  const byName = new Map(Object.values(maps.maps).map((m) => [mapsEn[m.name], m]));
  for (const t of Object.values(tasks)) for (const o of t.objectives || []) {
    const hit = o.type === 'extract' && /transit from (.+?) to (.+?)(?: \(.*\))?$/i.exec(en[o.description] || '');
    if (!hit) continue;
    const [a, b] = [byName.get(hit[1]), byName.get(hit[2])];
    if (a && b) out[o.id] = { transit: [a.id, b.id] }; else console.log('Не узнал карты: ' + hit[0]);
  }
}

(async () => {
  const out = {};
  for (const mode of ['pve', 'regular']) { // PvP последним: его данные главнее
    const { tasks } = await get(mode + '/tasks');
    await transits(mode, tasks, out);
    for (const t of Object.values(tasks)) for (const o of t.objectives || []) {
      const zones = (o.zones || []).filter((z) => z.position).map((z) => ({ map: z.map, position: pt(z.position), ...(z.outline ? { outline: z.outline.map(pt) } : {}), ...(z.top != null ? { top: r2(z.top), bottom: r2(z.bottom) } : {}) }));
      const possibleLocations = (o.possibleLocations || []).filter((l) => (l.positions || []).length).map((l) => ({ map: l.map, positions: l.positions.map(pt) }));
      if (zones.length || possibleLocations.length) out[o.id] = { ...(zones.length ? { zones } : {}), ...(possibleLocations.length ? { possibleLocations } : {}) };
    }
  }
  const was = fs.existsSync(FILE) ? Object.keys(JSON.parse(fs.readFileSync(FILE, 'utf8'))).length : 0, now = Object.keys(out).length;
  if (now < was * 0.9) throw new Error(`Целей с координатами стало меньше: ${was} → ${now}. Похоже, данные tarkov.dev неполные, файл не меняю.`);
  fs.writeFileSync(FILE, '{\n' + Object.keys(out).sort().map((k) => `${JSON.stringify(k)}:${JSON.stringify(out[k])}`).join(',\n') + '\n}\n');
  console.log(`Целей с координатами: ${was} → ${now}`);
})().catch((e) => { console.error(e.message); process.exit(1); });
