// Простое хранилище настроек и прогресса в JSON-файле в папке пользователя.
const fs = require('fs');
const path = require('path');

const DEFAULT_SETTINGS = {
  gameMode: 'regular',        // regular (PvP) | pve
  autoGameMode: true,         // переключать режим по логам игры
  playerLevel: 1,
  faction: 'any',             // any | bear | usec
  logsPath: '',               // пусто = найти автоматически
  screenshotsPath: '',        // пусто = Документы/Escape from Tarkov/Screenshots
  deleteScreenshots: false,   // удалять скриншоты после чтения позиции
  phoneAccess: false,
  phonePort: 7788,
  hotkeySearch: 'CommandOrControl+Shift+F',
  hotkeyShow: 'CommandOrControl+Shift+M',
  theme: 'olive',
  mapStyle: 'svg',            // svg | sat
  autoFloor: true,
  showTrail: true,
  closeToTray: true,         // крестик сворачивает в трей
  autoStart: false,          // запускать вместе с Windows
  startMinimized: false,     // при автозапуске сразу в трей
  onboarded: false,          // мастер первого запуска пройден
  posSound: true,            // короткий звук, когда позиция по скриншоту получена
  autoUpdate: true,          // скачивать и ставить новые версии
  squadCode: '',             // код отряда (пусто — не в отряде)
  squadName: '',             // ваше имя в отряде
};

function emptyProgress() {
  return {
    tasks: {},        // taskId -> 'active' | 'done' | 'failed'
    objectives: {},   // objectiveId -> число выполненного (или true)
    hideout: {},      // stationId -> построенный уровень
    have: {},         // itemId -> сколько уже есть (для списка нужного)
    kappa: {},        // itemId -> true (сдано / найдено)
    markers: {},      // mapId -> [{id, x, z, y, text, color}]
    deferred: {},     // taskId -> true (квест отложен: не показывать в плане и на карте)
    fav: {},          // itemId -> true (избранные предметы)
    pool: {},         // itemId -> true (что ищем: режим «Поиск лута» на карте)
    loot: {},         // как настроен поиск лута: { on, route, count, loose, cont, all, at } — общее для ПК и телефона
    lootDone: {},     // место на карте -> 1 (здесь уже были в этом рейде)
    lootRaid: 0,      // начало рейда, к которому относится lootDone
    questLog: {},     // taskId -> { s: статус, t: время } — что о квесте сказали логи игры
    builds: {},       // id -> сохранённая сборка оружия { id, name, weapon, mods, t }
    logCursor: '',    // время последней обработанной записи лога
    logSince: '',     // записи старше этого времени не читаем (ставится при сбросе прогресса)
  };
}

// Отметки, которые можно менять с компьютера и с телефона.
const SECTIONS = ['tasks', 'objectives', 'hideout', 'have', 'kappa', 'markers', 'deferred', 'fav', 'pool', 'builds', 'loot', 'lootDone'];
function applyOps(p, ops, onTask) {
  for (const op of ops || []) {
    const { section, key, value } = op;
    if (!SECTIONS.includes(section)) continue;
    // в настройках поиска «выключено» — тоже значение, в остальных разделах оно означает «нет отметки»
    const empty = value === null || value === undefined || (section !== 'loot' && (value === false || value === 0));
    if (empty) delete p[section][key]; else p[section][key] = value;
    if (section === 'tasks' && onTask) onTask(op);
  }
}

// В новом рейде лут снова на местах: отметки «уже был» сбрасываем. started — время начала загрузки карты.
// Если программу перезапустили посреди рейда, время берётся из логов и отличается на секунды — это тот же рейд.
function newLootRaid(p, started, restored = false) {
  if (!started || (restored && Math.abs(started - (p.lootRaid || 0)) < 120e3)) return false;
  p.lootRaid = started;
  const had = Object.keys(p.lootDone).length > 0;
  p.lootDone = {}; delete p.loot.at;
  return had;
}

class Store {
  constructor(dir) {
    this.dir = dir;
    fs.mkdirSync(dir, { recursive: true });
    this.file = path.join(dir, 'raid-buddy.json');
    let raw = {};
    try { raw = JSON.parse(fs.readFileSync(this.file, 'utf8')); } catch { /* первый запуск */ }
    this.settings = { ...DEFAULT_SETTINGS, ...(raw.settings || {}) };
    if (!this.settings.phoneToken) {
      this.settings.phoneToken = require('crypto').randomBytes(9).toString('base64url');
    }
    this.progress = raw.progress || {};
    for (const mode of ['regular', 'pve']) {
      this.progress[mode] = { ...emptyProgress(), ...(this.progress[mode] || {}) };
    }
    this.saveTimer = null;
  }

  mode() { return this.settings.gameMode === 'pve' ? 'pve' : 'regular'; }
  current() { return this.progress[this.mode()]; }

  save() {
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => this.flush(), 300);
  }

  flush() {
    clearTimeout(this.saveTimer);
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify({ settings: this.settings, progress: this.progress }, null, 1));
    fs.renameSync(tmp, this.file);
  }
}

module.exports = { Store, DEFAULT_SETTINGS, emptyProgress, applyOps, newLootRaid };
