// Простое хранилище настроек и прогресса в JSON-файле в папке пользователя.
const fs = require('fs');
const path = require('path');

const DEFAULT_SETTINGS = {
  lang: 'en',                 // язык программы: en | ru | de | fr | kk (список в renderer/i18n.js)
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

// Копия прогресса из файла: берём только известные разделы нужного вида, остальное — как у нового игрока
function cleanProgress(raw) {
  const out = emptyProgress();
  for (const [k, def] of Object.entries(out)) {
    const v = raw && raw[k];
    if (v && typeof v === typeof def && !Array.isArray(v)) out[k] = v;
  }
  return out;
}

const applyOps = require('./renderer/ops').apply;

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
    // Файл испортился (выключили свет во время записи) — берём копию с прошлого запуска, а не начинаем с нуля
    const read = (f) => { try { const r = JSON.parse(fs.readFileSync(f, 'utf8')); return r && (r.settings || r.progress) ? r : null; } catch { return null; } };
    const main = read(this.file), raw = main || read(this.file + '.bak') || {};
    if (main) try { fs.copyFileSync(this.file, this.file + '.bak'); } catch { /* копия не критична */ }
    this.settings = { ...DEFAULT_SETTINGS, ...(raw.settings || {}) };
    // до версии 1.8.3 программа была только на русском: после обновления язык не меняем
    if (raw.settings && !raw.settings.lang) this.settings.lang = 'ru';
    if (!this.settings.phoneToken) {
      this.settings.phoneToken = require('crypto').randomBytes(9).toString('base64url');
    }
    this.progress = raw.progress || {};
    for (const mode of ['regular', 'pve']) {
      this.progress[mode] = { ...emptyProgress(), ...(this.progress[mode] || {}) };
    }
    this.undo = raw.undo && raw.undo.progress ? raw.undo : null; // прогресс до последнего сброса или загрузки из файла
    this.saveTimer = null;
  }

  undoInfo() { return this.undo ? { t: this.undo.t, mode: this.undo.mode } : null; }
  keepUndo(mode) { this.undo = { t: Date.now(), mode, progress: JSON.parse(JSON.stringify(this.progress)) }; }
  backup(version) { return { app: 'raid-buddy', version, t: Date.now(), progress: this.progress }; }
  // false — это не копия прогресса Raid Buddy
  restore(b) {
    const p = b && b.app === 'raid-buddy' && b.progress;
    if (!p || typeof p !== 'object' || !(p.regular || p.pve)) return false;
    this.keepUndo('all');
    for (const mode of ['regular', 'pve']) if (p[mode]) this.progress[mode] = cleanProgress(p[mode]);
    return true;
  }
  undoLast() {
    if (!this.undo) return false;
    const u = this.undo;
    for (const mode of u.mode === 'all' ? ['regular', 'pve'] : [u.mode]) this.progress[mode] = cleanProgress(u.progress[mode]);
    this.undo = null;
    return true;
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
    fs.writeFileSync(tmp, JSON.stringify({ settings: this.settings, progress: this.progress, undo: this.undo || undefined }, null, 1));
    fs.renameSync(tmp, this.file);
  }
}

module.exports = { Store, cleanProgress, DEFAULT_SETTINGS, emptyProgress, applyOps, newLootRaid };
