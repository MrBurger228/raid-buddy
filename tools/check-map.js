// Сверяет карту с живыми данными tarkov.dev: у каждой цели квеста «в определённом месте» должна быть точка,
// у каждой карты — выходы и лут, а выход, названный в задании, должен найтись на карте.
// Нужен интернет: node tools/check-map.js. Запускайте перед релизом и после патча игры.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { DataManager } = require('../src/data');
const { useLang } = require('../src/lang');
const QuestPoints = require('../src/renderer/questpoints');

const AT_PLACE = new Set(['visit', 'mark', 'plantItem', 'plantQuestItem', 'findQuestItem', 'useItem']);
const NO_SCHEMA = new Set(['ground-zero-tutorial', 'end-of-the-line']); // этих карт нет в схемах tarkov.dev
const NO_EXITS = new Set(['terminal', 'the-lab-dark', 'ground-zero-tutorial']); // выходов нет в данных игры
// Цели, координат которых нет ни в одном источнике. Появилась новая — смотрим, что с данными.
const KNOWN = new Set(['beneath-the-streets', 'sensory-analysis-part-1', 'wiring-the-vessel', 'make-amends-2']);
// Внутренние имена вместо названий: игрок увидел бы «tr_woods_eol_01_DESC»
const raw = (n) => !n || /_|^BotZone/.test(n);

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rb-map-'));
  const bad = [];
  useLang(process.env.RBLANG || 'ru');
  for (const mode of ['regular', 'pve']) {
    const B = JSON.parse((await new DataManager(path.join(dir, mode), () => {}).build(mode, {})).json);
    const ids = Object.keys(B.maps);
    let n = 0;
    for (const t of Object.values(B.tasks)) for (const o of t.objectives) {
      const pts = QuestPoints.of(B, o, ids);
      if (AT_PLACE.has(o.type) && (o.maps || []).length) { n++; if (!pts.length && !KNOWN.has(t.nn)) bad.push(`${mode}: нет точки — «${t.name}»: ${o.description}`); }
      if (o.type === 'extract' && (o.exit || o.transit) && (o.maps || []).length && !pts.length) bad.push(`${mode}: нет выхода из задания — «${t.name}»: ${o.description}`);
      for (const x of pts) if (![x.p.x, x.p.z, x.p.y ?? 0].every(Number.isFinite)) bad.push(`${mode}: плохая точка — «${t.name}»`);
    }
    for (const m of Object.values(B.maps)) {
      if (!m.cfg && !NO_SCHEMA.has(m.nn)) bad.push(`${mode} ${m.nn}: нет схемы`);
      if (!m.extracts.length && !NO_EXITS.has(m.nn)) bad.push(`${mode} ${m.nn}: нет выходов`);
      for (const e of [...m.extracts, ...m.transits]) if (raw(e.name)) bad.push(`${mode} ${m.nn}: выход без названия — ${e.name}`);
      if (m.cfg && !m.loose.length) bad.push(`${mode} ${m.nn}: нет лута`);
    }
    console.log(`${mode}: целей в определённом месте ${n}, карт ${ids.length}`);
  }
  fs.rmSync(dir, { recursive: true, force: true });
  bad.forEach((x) => console.log('✗ ' + x));
  console.log(bad.length ? `Расхождений: ${bad.length}` : 'Всё на карте');
  if (bad.length) process.exitCode = 1;
})();
