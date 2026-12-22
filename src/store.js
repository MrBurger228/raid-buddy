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
    questLog: {},     // taskId -> { s: статус, t: время } — что о квесте сказали логи игры
    builds: {},       // id -> сохранённая сборка оружия { id, name, weapon, mods, t }
    logCursor: '',    // время последней обработанной записи лога
    logSince: '',     // записи старше этого времени не читаем (ставится при сбросе прогресса)
  };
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

module.exports = { Store, DEFAULT_SETTINGS, emptyProgress };
