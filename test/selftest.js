// Проверка разбора имён скриншотов и логов игры.
const assert = require('assert');
const { parseScreenshotName, parseLogEntries, interpretEntry } = require('../src/gamewatch');

const shot = parseScreenshotName('2026-12-18[14-05]_172.41, 7.12, 168.77_0.00000, 0.70711, 0.00000, 0.70711_12.34 (0).png');
assert(shot, 'скриншот должен распознаться');
assert.deepStrictEqual(shot.position, { x: 172.41, y: 7.12, z: 168.77 });
assert(Math.abs(shot.rotation - 90) < 0.01, 'поворот ' + shot.rotation);
assert.strictEqual(parseScreenshotName('2026-12-18[14-05] (0).png'), null);
assert.strictEqual(parseScreenshotName('random.png'), null);

// Прогресс: копия в файл, загрузка, отмена сброса, испорченный файл настроек
{
  const fs = require('fs'), os = require('os'), path = require('path');
  const { Store, emptyProgress } = require('../src/store');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rb-store-')), file = path.join(dir, 'raid-buddy.json');
  const a = new Store(dir);
  a.progress.regular.tasks.q1 = 'done'; a.progress.pve.have.i1 = 3; a.flush();
  const copy = JSON.parse(JSON.stringify(a.backup('1.9.0')));
  assert(!JSON.stringify(copy).includes(a.settings.phoneToken), 'ключ телефона не должен попадать в копию');

  a.keepUndo('regular'); a.progress.regular = emptyProgress(); a.progress.pve.have.i2 = 1; a.flush();
  const b = new Store(dir); // отмена сброса переживает перезапуск
  assert.deepStrictEqual(b.progress.regular.tasks, {});
  assert(b.undoLast()); assert.strictEqual(b.progress.regular.tasks.q1, 'done');
  assert.strictEqual(b.progress.pve.have.i2, 1, 'отмена сброса PvP не трогает PvE');
  assert.strictEqual(b.undoLast(), false);

  for (const bad of [null, 5, {}, { app: 'raid-buddy' }, { app: 'raid-buddy', progress: {} }, { app: 'other', progress: { regular: {} } }]) assert.strictEqual(b.restore(bad), false);
  assert.strictEqual(b.undo, null, 'чужой файл ничего не меняет');
  copy.progress.regular.markers = 'мусор'; copy.progress.regular.fav = []; copy.progress.regular.extra = { x: 1 };
  b.progress.regular = emptyProgress(); assert(b.restore(copy));
  assert.strictEqual(b.progress.regular.tasks.q1, 'done');
  assert.deepStrictEqual([b.progress.regular.markers, b.progress.regular.fav, b.progress.regular.extra], [{}, {}, undefined]);

  b.flush(); new Store(dir); fs.writeFileSync(file, '{"settings":{');
  const c = new Store(dir);
  assert.strictEqual(c.progress.regular.tasks.q1, 'done', 'испорченный файл: берём копию с прошлого запуска');
  assert.strictEqual(c.settings.phoneToken, b.settings.phoneToken);
  fs.rmSync(dir, { recursive: true, force: true });
}

// Папка скриншотов, выбранная вручную
{
  const fs = require('fs'), os = require('os'), path = require('path');
  const { normalizeScreenshotsPath, normalizeLogsPath, cleanFolderPath, countTarkovShots, screenshotsCandidates } = require('../src/gamewatch');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rb-shots-'));
  const eft = path.join(root, 'Escape from Tarkov');
  fs.mkdirSync(path.join(eft, 'Screenshots'), { recursive: true });
  fs.mkdirSync(path.join(root, 'Game', 'build', 'Logs'), { recursive: true });
  fs.writeFileSync(path.join(eft, 'Screenshots', '2026-12-18[14-05]_172.41, 7.12, 168.77_0.00000, 0.70711, 0.00000, 0.70711_12.34 (0).png'), '');
  fs.writeFileSync(path.join(eft, 'Screenshots', 'other.png'), '');
  assert.strictEqual(cleanFolderPath('  "D:\\Games\\Shots\\"  '), 'D:\\Games\\Shots');
  assert.strictEqual(cleanFolderPath(''), '');
  assert.strictEqual(normalizeScreenshotsPath(eft), path.join(eft, 'Screenshots'), 'папка игры -> Screenshots внутри');
  assert.strictEqual(normalizeScreenshotsPath(`"${path.join(eft, 'Screenshots')}"`), path.join(eft, 'Screenshots'));
  assert.strictEqual(normalizeScreenshotsPath(path.join(root, 'nope')), path.join(root, 'nope'), 'несуществующую оставляем как есть');
  assert.strictEqual(normalizeLogsPath(path.join(root, 'Game')), path.join(root, 'Game', 'build', 'Logs'));
  assert.strictEqual(countTarkovShots(path.join(eft, 'Screenshots')), 1);
  assert(screenshotsCandidates(root)[0] === path.join(root, 'Escape from Tarkov', 'Screenshots'));
  fs.rmSync(root, { recursive: true, force: true });
}

const log = [
  '2026-12-18 14:00:01.123 +03:00|0.16.1.0.1|Info|application|Session mode: Pve',
  '2026-12-18 14:01:00.000 +03:00|0.16.1.0.1|Info|application|scene preset path:maps/customs_preset.bundle rcid:customs.ScenesPreset.asset',
  '2026-12-18 14:02:00.000 +03:00|0.16.1.0.1|Info|application|TRACE-NetworkGameCreate profileStatus: \'Profileid: x, Status: Busy, RaidMode: Online, Ip: 1.2.3.4, Port: 17000, Location: bigmap, Sid: abc, GameMode: deathmatch, shortId: AB12CD\'',
  '2026-12-18 14:02:30.000 +03:00|0.16.1.0.1|Info|application|GameStarted:123 real:456',
  '2026-12-18 14:40:00.000 +03:00|0.16.1.0.1|Debug|notifications|Got notification | ChatMessageReceived',
  '{',
  '  "type": "new_message",',
  '  "message": {',
  '    "type": 12,',
  '    "templateId": "597a0f5686f774273b74f676 successMessageText",',
  '    "text": ""',
  '  }',
  '}',
  '2026-12-18 14:41:00.000 +03:00|0.16.1.0.1|Debug|notifications|Got notification | UserMatchOver',
  '{',
  '  "location": "bigmap",',
  '  "shortId": "AB12CD"',
  '}',
].join('\r\n');
const events = parseLogEntries(log).map(interpretEntry).filter(Boolean);
assert.deepStrictEqual(events.map((e) => e.type), ['mode', 'mapLoading', 'mapLoaded', 'raidStarted', 'task', 'raidEnded']);
assert.strictEqual(events[0].mode, 'pve');
assert.strictEqual(events[2].nameId, 'bigmap');
assert.strictEqual(events[2].raidId, 'AB12CD');
assert.strictEqual(events[4].taskId, '597a0f5686f774273b74f676');
assert.strictEqual(events[4].status, 'done');
assert.strictEqual(events[5].location, 'bigmap');

const b = require('./fixture').bundle();
assert(b.maps['56f40101d2720b2a4d8b45d6'].cfg, 'у Таможни должна быть схема');
assert.strictEqual(Object.keys(b.items).length, 23);
console.log('Все проверки пройдены');

// Дочитывание логов по кусочкам (JSON-блок может прийти не целиком) и скриншоты
(async () => {
  const fs = require('fs'), os = require('os'), path = require('path');
  const { GameWatcher } = require('../src/gamewatch');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rb-'));
  const logs = path.join(root, 'Logs'), shots = path.join(root, 'Screens');
  const folder = path.join(logs, 'log_2026.12.18_14-00-00_0.16.1.0');
  fs.mkdirSync(folder, { recursive: true }); fs.mkdirSync(shots);
  const notif = path.join(folder, '2026.12.18_14-00-00_0.16.1.0 notifications_000.log');
  fs.writeFileSync(notif, '');
  const w = new GameWatcher({ getSettings: () => ({ logsPath: logs, screenshotsPath: shots, deleteScreenshots: false }), documentsPath: root, log: () => {} });
  const got = [];
  w.on('event', (e) => got.push(e));
  w.on('position', (p) => got.push({ type: 'pos', ...p }));
  await w.resolvePaths();
  w.replayHistory('');
  fs.appendFileSync(notif, '2026-12-18 14:40:00.000 +03:00|0.16|Debug|notifications|Got notification | ChatMessageReceived\n{\n  "message": {\n    "type": 10,\n');
  w.pollLogs();
  assert.strictEqual(got.length, 0, 'неполный JSON не должен давать событие');
  fs.appendFileSync(notif, '    "templateId": "abc123 description"\n  }\n}\n2026-12-18 14:40:01.000 +03:00|0.16|Debug|notifications|other\n');
  w.pollLogs();
  assert.deepStrictEqual(got.map((e) => [e.type, e.taskId, e.status]), [['task', 'abc123', 'active']]);
  fs.writeFileSync(path.join(shots, '2026-12-18[14-41]_100.50, 2.00, -50.25_0.0, 0.0, 0.0, 1.0_0.00 (0).png'), '');
  w.pollScreenshots();
  assert.strictEqual(got[1].type, 'pos');
  assert.strictEqual(got[1].position.z, -50.25);
  // история: при повторном запуске событие восстанавливается из старых логов
  const w2 = new GameWatcher({ getSettings: () => ({ logsPath: logs, screenshotsPath: shots }), documentsPath: root, log: () => {} });
  await w2.resolvePaths();
  const hist = w2.replayHistory('');
  assert.deepStrictEqual(hist.filter((e) => e.type === 'task').map((e) => e.taskId), ['abc123']);
  assert.strictEqual(w2.replayHistory('2026-12-18 14:50:00.000').filter((e) => e.type === 'task').length, 0);
  w.stop(); w2.stop();
  console.log('Проверка чтения логов пройдена');
})().catch((e) => { console.error(e); process.exit(1); });

// Мгновенный старт: старый кэш отдаётся сразу (без сети), сборка идёт в отдельном потоке
(async () => {
  const fs = require('fs'), os = require('os'), path = require('path');
  const { DataManager } = require('../src/data');
  const { newer } = require('../src/updater.js');
  const r = require('./fixture').raw();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rbc-'));
  const old = new Date(Date.now() - 48 * 3600e3);
  for (const n of ['items', 'tasks', 'maps', 'hideout', 'traders']) {
    for (const [f, d] of [[`regular_${n}.json`, r[n]], [`regular_${n}_ru.json`, {}]]) {
      fs.writeFileSync(path.join(dir, f), JSON.stringify({ data: d }));
      fs.utimesSync(path.join(dir, f), old, old);
    }
  }
  fs.writeFileSync(path.join(dir, 'maps_config.json'), JSON.stringify(r.mapsCfg));
  const dm = new DataManager(dir, () => {});
  const res = await dm.buildInWorker('regular', { staleOk: true });
  assert.strictEqual(res.stale, true);
  assert(JSON.parse(res.json).maps['56f40101d2720b2a4d8b45d6']);
  assert(newer('v1.1.0', '1.0.9') && !newer('1.0.0', '1.0.0') && newer('2.0.0', '1.9.9'));
  console.log('Проверка кэша и потока данных пройдена');
})().catch((e) => { console.error(e); process.exit(1); });

require('./lang.test');
require('./phone.test');
require('./update.test');
require('./builder.test');
require('./squad.test');
require('./loot.test');
require('./places.test');
require('./align.test');
require('./floors.test');
require('./quests.test');
require('./data.test');
