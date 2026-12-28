// Сверяет «Места с фото» со свежими данными игры: каждое место ключа и документа и каждая дверь должны быть и на карте, и в поиске лута.
// Нужен интернет: node tools/check-places.js. Нашлось расхождение — обновите базу: node tools/update-places.js
const fs = require('fs');
const os = require('os');
const path = require('path');
const { DataManager } = require('../src/data');

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rb-places-'));
  let bad = 0;
  for (const mode of ['regular', 'pve']) {
    const B = JSON.parse((await new DataManager(path.join(dir, mode), () => {}).build(mode, {})).json);
    const num = new Map(B.lootIds.map((id, i) => [id, i]));
    for (const m of Object.values(B.maps)) {
      const db = B.places[m.nn];
      if (!db) continue;
      // отметка с карты вики неточная, ей хватает точки игры в полутора метрах
      const near = (p, q, w) => Math.hypot(q.x - p[0], q.z - p[2]) < (w ? 1.5 : 0.1) && (p[1] === null || q.y === undefined || Math.abs(q.y - p[1]) < (w ? 3 : 0.1));
      const loot = (id, x) => m.loose.some((l) => near(x.p, l.position, x.w) && l.all.includes(num.get(id)));
      const lost = [], look = (what, id, pts, ok) => pts.filter((x) => x.p && !x.m && !ok(id, x)).forEach((x) => lost.push(`  ${what} «${B.items[id] ? B.items[id].n : id}»: ${x.p.join(', ')}`));
      for (const k of db.keys) {
        if (k.spawn) look('ключ', k.k, k.spawn.pts, loot);
        if (k.door) look('дверь', k.k, k.door.pts, (id, x) => m.locks.some((l) => l.key === id && near(x.p, l.position)));
      }
      for (const d of db.docs) look('документы', d.i, [d], loot);
      console.log(`${mode} ${m.nn}: ${lost.length ? 'нет на карте — ' + lost.length : 'всё на месте'}`);
      lost.forEach((x) => console.log(x));
      bad += lost.length;
    }
  }
  fs.rmSync(dir, { recursive: true, force: true });
  if (bad) process.exitCode = 1;
})();
