// Обновить src/data/container-loot.json: что может лежать в каждом типе контейнера.
// Источник — таблицы «Loot Table» из Escape from Tarkov Wiki (CC BY-NC-SA), через открытый API вики.
// Запуск: node tools/update-container-loot.js
const fs = require('fs');
const path = require('path');

const API = 'https://escapefromtarkov.fandom.com/api.php';
const PAGES = ['Drawer', 'Wooden ammo box', 'Cash register', 'Cash register TAR2-2', 'Grenade box', 'Medbag', 'Medcase', 'PC block', 'Safe',
  'Jacket', 'Jacket (114 key)', 'Jacket (Machinery key)', 'Sports bag', 'Toolbox', 'Wooden crate', 'Dead Scav', 'Weapon box (6x2)',
  'Weapon box (6x4)', 'Weapon box (4x4)', 'Weapon box (6x6)', 'Plastic suitcase', 'Common fund stash', 'Ground cache', 'Buried barrel cache',
  'Ration supply crate', 'Technical supply crate', 'Medical supply crate', 'Bank cash register', 'Bank safe', 'Lab technician body', 'Scav body'];

(async () => {
  const q = new URLSearchParams({ action: 'query', prop: 'revisions', rvprop: 'content', rvslots: 'main', format: 'json', formatversion: '2', redirects: '1', titles: PAGES.join('|') });
  const res = await fetch(`${API}?${q}`);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const { query } = await res.json();
  const ids = [], index = new Map(), containers = {};
  for (const p of query.pages.slice().sort((a, b) => a.title.localeCompare(b.title))) {
    const text = p.revisions ? p.revisions[0].slots.main.content : '';
    const node = (/\|\s*node\s*=\s*([0-9a-f]{24})/.exec(text) || [])[1];
    const list = [...new Set([...text.matchAll(/\{\{([0-9a-f]{24})\}\}/g)].map((m) => m[1]))];
    if (!node || !list.length) { console.warn('пропущено:', p.title); continue; }
    containers[node] = list.map((id) => { if (!index.has(id)) { index.set(id, ids.length); ids.push(id); } return index.get(id); });
  }
  const out = { source: 'Escape from Tarkov Wiki, https://escapefromtarkov.fandom.com (CC BY-NC-SA)', ids, containers };
  fs.writeFileSync(path.join(__dirname, '..', 'src', 'data', 'container-loot.json'), JSON.stringify(out) + '\n');
  console.log(`контейнеров: ${Object.keys(containers).length}, предметов: ${ids.length}`);
})().catch((e) => { console.error(e.message); process.exit(1); });
