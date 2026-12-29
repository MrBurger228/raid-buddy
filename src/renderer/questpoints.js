'use strict';
// Где на карте цели квестов. Отдельно от app.js, чтобы проверять без окна (test/quests.test.js и tools/check-map.js).
const QuestPoints = (() => {
  const base = (nn) => nn.replace(/^night-/, '').replace(/-21$/, '').replace(/-dark$/, '').replace(/-tutorial$/, '');
  // Варианты одной местности: день и ночь на Заводе, Эпицентр и Эпицентр 21+
  function group(B, mapId) {
    const m = B.maps[mapId];
    return m ? Object.values(B.maps).filter((x) => base(x.nn) === base(m.nn)).map((x) => x.id) : [mapId];
  }
  // Все точки цели на этих картах: зоны, возможные места предмета, а если их нет — выход или переход, через который надо уйти.
  function of(B, o, ids) {
    const out = [];
    for (const z of o.zones || []) if (ids.includes(z.map) && z.position) out.push({ p: z.position, map: z.map, zone: z });
    for (const l of o.possibleLocations || []) if (ids.includes(l.map)) for (const p of l.positions || []) out.push({ p, map: l.map, may: true });
    if (out.length || !(o.exit || o.transit)) return out;
    for (const id of ids) {
      const m = B.maps[id];
      if (!m || (o.maps && o.maps.length && !o.maps.includes(id))) continue;
      const go = o.transit && group(B, o.transit[0]).includes(id) ? group(B, o.transit[1]) : [];
      for (const e of m.extracts) if (o.exit && e.id === o.exit && e.position) out.push({ p: e.position, map: id, exit: e.name });
      for (const t of m.transits) if (t.position && ((o.exit && t.id === o.exit + '_DESC') || go.includes(t.to))) out.push({ p: t.position, map: id, exit: t.name });
    }
    return out;
  }
  return { group, of };
})();

if (typeof module !== 'undefined') module.exports = QuestPoints;
