// Главный процесс Raid Buddy.
const { app, BrowserWindow, globalShortcut, shell, dialog, Menu, Tray, nativeImage } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { Store, applyOps, newLootRaid } = require('./store');
const { createTiles } = require('./tiles');
const { createPhotos } = require('./places');
const { DataManager } = require('./data');
const { GameWatcher, raidFromEvents, normalizeScreenshotsPath, normalizeLogsPath, countTarkovShots } = require('./gamewatch');
const { createHandler, listen } = require('./server');
const { createUpdater } = require('./updater');
const { Squad, newCode } = require('./squad');
const { I18N, useLang } = require('./lang');
const { T } = I18N;

if (!app.requestSingleInstanceLock()) { app.quit(); }

const logLines = [];
function log(msg) {
  const line = `[${new Date().toLocaleTimeString(I18N.locale)}] ${msg}`;
  logLines.push(line); if (logLines.length > 300) logLines.shift();
  console.log(line);
  broadcast('log', line);
}

let store, data, watcher, mainWin, quickWin, localServer, phoneServer, localPort, tray;
let quitting = false;
let updater = null;
let squad = null;
const listeners = [];
function broadcast(event, payload) {
  for (const fn of listeners) fn(event, payload);
  // отряду сообщаем о своей карте, позиции и квестах
  if (squad && ['raid', 'position', 'progress', 'mode'].includes(event)) squad.touch();
}

const BOOT_ID = require('crypto').randomBytes(6).toString('hex'); // меняется при каждом запуске программы
const loading = {};     // mode -> Promise
const raid = { mapId: null, raidId: null, phase: 'menu', startedAt: null, loadingAt: null, endedAt: null };
let positions = [];     // позиции текущего рейда
let gameStatus = {};

function ensureBundle(mode) {
  mode = mode === 'pve' ? 'pve' : 'regular';
  if (!loading[mode]) {
    loading[mode] = data.load(mode, { staleOk: true }).then((r) => {
      if (r.stale) {
        // окно уже открыто на данных из кэша — свежие цены подгружаем в фоне
        data.load(mode).then(() => broadcast('data', { mode })).catch((err) => log(T('Не удалось обновить данные: {0}', err.message)));
      }
      return r.bundle;
    }).catch((err) => {
      delete loading[mode];
      log(T('Ошибка загрузки данных: {0}', err.message));
      throw err;
    });
  }
  return loading[mode];
}

function mapByNameId(nameId) {
  const b = data.bundles[store.mode()];
  if (!b || !nameId) return null;
  return Object.values(b.maps).find((m) => m.nameId.toLowerCase() === nameId.toLowerCase()) || null;
}
function mapByScene(scene) {
  const b = data.bundles[store.mode()];
  if (!b) return null;
  return Object.values(b.maps).find((m) => m.scene === scene) || null;
}

// Когда квест взят, все его обязательные предшественники точно выполнены.
function markPrereqsDone(progress, bundle, taskId, seen = new Set()) {
  if (!bundle || seen.has(taskId)) return;
  seen.add(taskId);
  const t = bundle.tasks[taskId];
  if (!t) return;
  for (const r of t.req) {
    if ((r.status || []).includes('complete') && progress.tasks[r.task] !== 'done') {
      progress.tasks[r.task] = 'done';
      markPrereqsDone(progress, bundle, r.task, seen);
    }
  }
}

let logMode = null; // режим, о котором сейчас говорят логи (PvP / PvE): квесты у них раздельные
function applyTaskEvent(mode, ev) {
  const progress = store.progress[mode];
  progress.questLog[ev.taskId] = { s: ev.status, t: ev.time };
  progress.tasks[ev.taskId] = ev.status;
  if (ev.status === 'active' || ev.status === 'done') markPrereqsDone(progress, data.bundles[mode], ev.taskId);
  if (ev.time > (progress.logCursor || '')) progress.logCursor = ev.time;
}

async function switchMode(mode, reason) {
  if (store.settings.gameMode === mode) return;
  store.settings.gameMode = mode;
  store.save();
  log(T('Режим игры: {0}{1}', mode === 'pve' ? 'PvE' : 'PvP', reason ? ` (${reason})` : ''));
  await ensureBundle(mode).catch(() => {});
  broadcast('mode', { mode });
}

// Окно и телефон узнают о новом языке из настроек и открываются заново уже на нём (см. langCheck в app.js).
function switchLang() {
  useLang(store.settings.lang);
  data.forget();
  for (const mode of Object.keys(loading)) delete loading[mode];
  ensureBundle(store.mode()).catch(() => {});
  if (tray) tray.setContextMenu(trayMenu());
  if (quickWin && !quickWin.isDestroyed()) quickWin.setTitle(T('Raid Buddy — поиск'));
}

function lootRaid(restored) {
  if (!newLootRaid(store.current(), raid.loadingAt, restored)) return;
  store.save();
  broadcast('progress', { progress: store.current() });
}

function onGameEvent(ev) {
  switch (ev.type) {
    case 'mode':
      logMode = ev.mode;
      if (store.settings.autoGameMode) switchMode(ev.mode, T('по логам игры'));
      break;
    case 'mapLoading': {
      const m = mapByScene(ev.scene);
      raid.phase = 'loading'; raid.loadingAt = Date.now(); raid.startedAt = null; raid.endedAt = null;
      if (m) raid.mapId = m.id;
      positions = [];
      lootRaid();
      log(T('Загрузка карты{0}', m ? `: ${m.name}` : ''));
      broadcast('raid', raidState());
      break;
    }
    case 'mapLoaded': {
      const m = mapByNameId(ev.nameId);
      if (m) raid.mapId = m.id;
      if (ev.raidId && ev.raidId !== raid.raidId) positions = [];
      raid.raidId = ev.raidId;
      raid.phase = 'loading';
      log(T('Рейд найден{0}', m ? `: ${m.name}` : ''));
      broadcast('raid', raidState());
      break;
    }
    case 'raidStarted':
      raid.phase = 'raid'; raid.startedAt = Date.now();
      log(T('Рейд начался'));
      broadcast('raid', raidState());
      break;
    case 'matchingAborted':
      raid.phase = 'menu';
      broadcast('raid', raidState());
      break;
    case 'backToMenu':
      if (raid.phase !== 'raid') break; // вне рейда эта строка ничего не значит
      // falls through
    case 'raidEnded':
      if (raid.phase === 'menu') break;
      if (ev.raidId && raid.raidId && ev.raidId !== raid.raidId) break; // запоздалое сообщение о прошлом рейде
      raid.phase = 'menu'; raid.endedAt = Date.now();
      log(T('Рейд закончился'));
      broadcast('raid', raidState());
      break;
    case 'task': {
      const mode = logMode || store.mode();
      applyTaskEvent(mode, ev);
      store.save();
      const t = data.bundles[mode] && data.bundles[mode].tasks[ev.taskId];
      const word = { active: T('взят'), done: T('выполнен'), failed: T('провален') }[ev.status];
      log(T('Квест {0}: {1}', word, t ? t.name : ev.taskId));
      broadcast('progress', { progress: store.current() });
      break;
    }
    default:
  }
}

// Прочитать логи игры с прошлого раза (или заново, если all): какие квесты взяты, сданы, провалены,
// и что сейчас с рейдом. Возвращает, сколько записей о квестах применено.
async function syncLogs({ all = false } = {}) {
  const from = (m) => (all ? store.progress[m].logSince || '' : store.progress[m].logCursor || '');
  const events = watcher.replayHistory(['regular', 'pve'].map(from).sort()[0]);
  const session = watcher.lastSession;
  const cursors = { regular: from('regular'), pve: from('pve') };
  let mode = store.mode();
  let applied = 0;
  for (const ev of events) {
    if (ev.type === 'mode') { mode = ev.mode; logMode = mode; continue; }
    if (!data.bundles[mode]) await ensureBundle(mode).catch(() => {});
    if (ev.time > cursors[mode]) { applyTaskEvent(mode, ev); applied++; }
  }
  if (applied) {
    log(T('Из логов игры прочитано записей о квестах: {0}', applied));
    store.save();
    broadcast('progress', { progress: store.current() });
  }
  // показываем тот режим, в котором играли последним: иначе квесты PvE лежали бы в PvE, а на экране был бы PvP
  if (logMode && store.settings.autoGameMode) await switchMode(logMode, T('по логам игры'));
  if (!raid.startedAt && !raid.loadingAt) restoreRaid(session);
  return applied;
}

// Raid Buddy открыли, когда рейд уже идёт: карту и таймер берём из логов.
function restoreRaid(events) {
  const r = raidFromEvents(events);
  if (r.phase === 'menu') return;
  const m = mapByNameId(r.nameId) || mapByScene(r.scene);
  const since = Date.now() - (r.startedAt || r.loadingAt || 0);
  if (!m || since > (r.startedAt ? (m.duration || 40) + 5 : 15) * 60e3) return; // это старый рейд
  Object.assign(raid, { phase: r.phase, mapId: m.id, raidId: r.raidId, startedAt: r.startedAt, loadingAt: r.loadingAt, endedAt: null });
  lootRaid(true);
  log(T('Рейд уже идёт: {0}', m.name));
  broadcast('raid', raidState());
}

function raidState() { return { ...raid, positions }; }

let phones = 0; // сколько телефонов сейчас на связи
function onPosition(pos) {
  let mapId = raid.mapId || store.settings.lastMapId || null;
  const entry = { ...pos, mapId };
  positions.push(entry);
  if (positions.length > 200) positions.shift();
  log(T('Позиция: x {0}, z {1}, этаж/высота {2}', pos.position.x.toFixed(1), pos.position.z.toFixed(1), pos.position.y.toFixed(1)));
  broadcast('position', entry);
}

function lanAddresses() {
  const out = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list || []) {
      if (a.family === 'IPv4' && !a.internal) out.push(a.address);
    }
  }
  // домашние сети первыми
  return out.sort((a, b) => (/^192\.168\./.test(b) ? 1 : 0) - (/^192\.168\./.test(a) ? 1 : 0));
}

async function startPhoneServer() {
  if (phoneServer) return;
  const handler = createHandler(ctx, { requireToken: true });
  try {
    phoneServer = await listen(handler, '0.0.0.0', store.settings.phonePort);
    log(T('Доступ с телефона включён, порт {0}', store.settings.phonePort));
  } catch (err) {
    phoneServer = null;
    log(T('Не удалось открыть порт {0}: {1}', store.settings.phonePort, err.message));
  }
}
function stopPhoneServer() {
  if (!phoneServer) return;
  phoneServer.close();
  phoneServer.closeAllConnections(); // иначе уже открытые телефоны продолжили бы получать события
  phoneServer = null;
  log(T('Доступ с телефона выключен'));
}

function registerHotkeys() {
  globalShortcut.unregisterAll();
  const s = store.settings;
  const reg = (acc, fn, name) => {
    if (!acc) return;
    try {
      if (!globalShortcut.register(acc, fn)) log(T('Горячая клавиша {0} ({1}) занята другой программой', acc, name));
    } catch (err) { log(T('Неверная горячая клавиша {0}: {1}', acc, err.message)); }
  };
  reg(s.hotkeySearch, toggleQuick, T('быстрый поиск'));
  reg(s.hotkeyShow, () => {
    if (!mainWin) return;
    if (mainWin.isVisible() && mainWin.isFocused()) mainWin.minimize();
    else { mainWin.show(); mainWin.restore(); mainWin.focus(); }
  }, T('показать окно'));
}

function toggleQuick() {
  if (quickWin && !quickWin.isDestroyed()) {
    if (quickWin.isVisible()) { quickWin.hide(); return; }
    quickWin.show(); quickWin.focus();
    quickWin.webContents.send && quickWin.webContents.executeJavaScript('window.focusQuick && window.focusQuick()').catch(() => {});
    return;
  }
  quickWin = new BrowserWindow({
    width: 560, height: 520, frame: false, alwaysOnTop: true, skipTaskbar: true, resizable: true,
    backgroundColor: '#14160f', show: false, title: T('Raid Buddy — поиск'),
    webPreferences: { contextIsolation: true },
  });
  quickWin.setAlwaysOnTop(true, 'screen-saver');
  quickWin.loadURL(`http://127.0.0.1:${localPort}/#quick`);
  quickWin.once('ready-to-show', () => { quickWin.show(); quickWin.focus(); });
  quickWin.on('blur', () => { if (quickWin && !quickWin.isDestroyed()) quickWin.hide(); });
}

let tileCache = null;
const tiles = (url) => (tileCache = tileCache || createTiles(path.join(app.getPath('userData'), 'cache', 'tiles')))(url);
let photoCache = null;
const photos = () => (photoCache = photoCache || createPhotos(path.join(app.getPath('userData'), 'cache', 'photos')));
const svgCacheDir = () => path.join(app.getPath('userData'), 'cache', 'svg');

const ctx = {
  log,
  onBroadcast: (fn) => listeners.push(fn),
  settings: () => store.settings,
  bundleJson: async (mode) => {
    mode = mode === 'pve' ? 'pve' : (mode === 'regular' ? 'regular' : store.mode());
    await ensureBundle(mode);
    return data.bundleJson[mode];
  },
  bundleGz: async (mode) => {
    mode = mode === 'pve' ? 'pve' : (mode === 'regular' ? 'regular' : store.mode());
    await ensureBundle(mode);
    return data.gz(mode);
  },
  builder: async (mode, gzip) => {
    mode = mode === 'pve' ? 'pve' : (mode === 'regular' ? 'regular' : store.mode());
    await ensureBundle(mode);
    if (!data.builder(mode)) return null;
    return gzip ? { gz: data.builderGzip(mode) } : { json: data.builder(mode) };
  },
  version: app.getVersion(),
  phoneClients: (d) => { phones = Math.max(0, phones + d); broadcast('phones', { count: phones }); },
  state: ({ remote }) => {
    const settings = { ...store.settings };
    if (remote) delete settings.phoneToken;
    return {
      settings, progress: store.current(), raid: raidState(), status: gameStatus, update: updater ? updater.state() : null, phones,
      logs: logLines.slice(-60), remote, boot: BOOT_ID,
      dataRev: (data.bundles[store.mode()] || {}).updated || null, version: app.getVersion(), undo: remote ? null : store.undoInfo(), squad: squad ? squad.state() : { active: false },
    };
  },
  patchProgress: (body) => {
    // телефон без связи копит отметки и присылает их позже: режим игры за это время мог смениться
    const mode = ['regular', 'pve'].includes(body.mode) ? body.mode : store.mode();
    const p = store.progress[mode];
    const bundle = data.bundles[mode];
    applyOps(p, body.ops, ({ key, value, cascade }) => {
      if ((value === 'active' || value === 'done') && cascade !== false) markPrereqsDone(p, bundle, key);
    });
    if (body.restore && !store.restore(body.restore)) throw new Error(T('Это не копия прогресса Raid Buddy'));
    if (body.undo) store.undoLast();
    if (body.reset) {
      const { emptyProgress } = require('./store');
      store.keepUndo(mode);
      // после сброса старые логи (например, прошлого вайпа) не должны вернуть квесты обратно
      const now = new Date(Date.now() - new Date().getTimezoneOffset() * 60e3).toISOString().slice(0, 23).replace('T', ' ');
      store.progress[mode] = { ...emptyProgress(), logCursor: now, logSince: now };
    }
    store.save();
    broadcast('progress', { progress: store.current() });
    return { ok: true, progress: store.current(), undo: store.undoInfo() };
  },
  backup: () => store.backup(app.getVersion()),
  patchSettings: async (body) => {
    const before = { ...store.settings };
    const allowed = ['lang', 'gameMode', 'autoGameMode', 'playerLevel', 'faction', 'logsPath', 'screenshotsPath', 'deleteScreenshots',
      'phoneAccess', 'hotkeySearch', 'hotkeyShow', 'theme', 'mapStyle', 'autoFloor', 'showTrail', 'lastMapId', 'closeToTray', 'autoStart', 'startMinimized', 'autoUpdate', 'onboarded', 'posSound'];
    for (const k of allowed) if (k in body) store.settings[k] = body[k];
    if ('screenshotsPath' in body) store.settings.screenshotsPath = normalizeScreenshotsPath(body.screenshotsPath);
    if ('logsPath' in body) store.settings.logsPath = normalizeLogsPath(body.logsPath);
    if (!I18N.has(store.settings.lang)) store.settings.lang = before.lang;
    store.save();
    if (before.lang !== store.settings.lang) switchLang();
    if (before.gameMode !== store.settings.gameMode) {
      await ensureBundle(store.mode()).catch(() => {});
      broadcast('mode', { mode: store.mode() });
    }
    if (before.autoStart !== store.settings.autoStart || before.startMinimized !== store.settings.startMinimized) applyAutoStart();
    if (before.hotkeySearch !== store.settings.hotkeySearch || before.hotkeyShow !== store.settings.hotkeyShow) registerHotkeys();
    if (before.phoneAccess !== store.settings.phoneAccess) {
      if (store.settings.phoneAccess) await startPhoneServer(); else stopPhoneServer();
    }
    if (before.logsPath !== store.settings.logsPath || before.screenshotsPath !== store.settings.screenshotsPath) await watcher.resolvePaths();
    broadcast('settings', { settings: { ...store.settings, phoneToken: undefined } });
    return { ok: true, settings: store.settings };
  },
  refresh: async () => {
    const mode = store.mode();
    const { bundle } = await data.load(mode, { force: true }); // не вышло — программа остаётся на прежних данных
    loading[mode] = Promise.resolve(bundle);
    broadcast('mode', { mode, refreshed: true });
  },
  priceHistory: (id) => data.priceHistory(store.mode(), id),
  tile: (url) => tiles(url),
  photo: Object.assign((file, map) => photos()(file, map), { state: (map) => photos().state(map) }),
  svg: async (url) => {
    const u = new URL(url);
    if (!['assets.tarkov.dev', 'raw.githubusercontent.com'].includes(u.hostname) || !u.pathname.endsWith('.svg')) {
      throw new Error(T('запрещённый адрес'));
    }
    fs.mkdirSync(svgCacheDir(), { recursive: true });
    const file = path.join(svgCacheDir(), u.pathname.replace(/[^\w.-]/g, '_'));
    try {
      const st = fs.statSync(file);
      if (Date.now() - st.mtimeMs < 7 * 24 * 3600e3) return fs.readFileSync(file);
    } catch { /* нет в кэше */ }
    // основной адрес и запасной (зеркало схем на GitHub)
    const mirror = u.hostname === 'assets.tarkov.dev'
      ? 'https://raw.githubusercontent.com/the-hideout/tarkov-dev-svg-maps/refs/heads/main/' + path.basename(u.pathname) : null;
    for (const src of [url, mirror].filter(Boolean)) {
      try {
        const res = await fetch(src);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const buf = Buffer.from(await res.arrayBuffer());
        if (!/<svg[\s>]/i.test(buf.toString('utf8', 0, 4096))) throw new Error(T('пустой ответ')); // страница ошибки вместо схемы
        fs.writeFileSync(file, buf);
        return buf;
      } catch (err) {
        log(T('Схема карты не скачалась с {0}: {1}', new URL(src).hostname, err.message));
      }
    }
    if (fs.existsSync(file)) return fs.readFileSync(file);
    throw new Error(T('не удалось скачать схему карты'));
  },
  manualPosition: (body) => {
    if (body.mapId !== undefined) {
      store.settings.lastMapId = body.mapId;
      if (raid.phase === 'menu' || !raid.mapId) raid.mapId = body.mapId;
      store.save();
      broadcast('raid', raidState());
    }
    if (body.clear) { positions = []; broadcast('raid', raidState()); }
    return { ok: true };
  },
  phoneInfo: async () => {
    const QRCode = require('qrcode');
    const ips = lanAddresses();
    const urls = ips.map((ip) => `http://${ip}:${store.settings.phonePort}/?t=${store.settings.phoneToken}`);
    const qr = urls[0] ? await QRCode.toDataURL(urls[0], { margin: 1, width: 260 }) : null;
    return { enabled: !!phoneServer, urls, qr };
  },
  squad: async (body, { remote }) => {
    const pcOnly = ['create', 'join', 'leave'];
    if (remote && pcOnly.includes(body.type)) throw new Error(T('вступить в отряд или выйти можно только на компьютере'));
    if (body.type === 'create' || body.type === 'join') {
      if (typeof body.name === 'string' && body.name.trim()) store.settings.squadName = body.name.trim().slice(0, 24);
      const code = squad.join(body.type === 'create' ? newCode() : body.code);
      store.settings.squadCode = code;
      store.save();
      return { ok: true, squad: squad.state(), name: store.settings.squadName };
    }
    if (body.type === 'leave') { squad.leave(); store.settings.squadCode = ''; store.save(); return { ok: true, squad: squad.state() }; }
    if (body.type === 'name') {
      store.settings.squadName = String(body.name || '').trim().slice(0, 24);
      store.save(); squad.touch();
      broadcast('settings', { settings: { ...store.settings, phoneToken: undefined } });
      return { ok: true };
    }
    if (body.type === 'mark') return { ok: true, mark: squad.addMark(body) };
    if (body.type === 'delMark') return { ok: squad.delMark(body.id) };
    return { ok: false };
  },
  action: async (body) => {
    if (body.type === 'openExternal' && /^https:\/\//.test(body.url)) { shell.openExternal(body.url); return { ok: true }; }
    if (body.type === 'pickFolder') {
      const shots = body.what === 'screenshotsPath';
      const cur = shots ? gameStatus.screenshotsPath : gameStatus.logsPath;
      const r = await dialog.showOpenDialog(mainWin, {
        title: shots ? T('Папка скриншотов Escape from Tarkov') : T('Папка логов Escape from Tarkov'),
        defaultPath: cur && fs.existsSync(cur) ? cur : app.getPath('documents'),
        properties: ['openDirectory'],
      });
      if (r.canceled) return { path: null };
      const picked = shots ? normalizeScreenshotsPath(r.filePaths[0]) : normalizeLogsPath(r.filePaths[0]);
      return { path: picked, tarkovShots: shots ? countTarkovShots(picked) : undefined };
    }
    if (body.type === 'rescanLogs') {
      if (!watcher.logsPath) throw new Error(T('папка логов игры не найдена'));
      return { ok: true, applied: await syncLogs({ all: true }) };
    }
    if (body.type === 'checkUpdate') { await updater.check(); return { ok: true, update: updater.state() }; }
    if (body.type === 'installUpdate') return { ok: updater.install() };
    if (body.type === 'closeQuick') { if (quickWin) quickWin.hide(); return { ok: true }; }
    if (body.type === 'resetToken') {
      store.settings.phoneToken = require('crypto').randomBytes(9).toString('base64url');
      store.save();
      if (phoneServer) phoneServer.closeAllConnections(); // телефоны со старым ключом отключаем сразу
      return { ok: true };
    }
    return { ok: false };
  },
};

async function boot() {
  Menu.setApplicationMenu(null);
  const userData = app.getPath('userData');
  store = new Store(userData);
  useLang(store.settings.lang);
  data = new DataManager(path.join(userData, 'cache'), log);
  watcher = new GameWatcher({ getSettings: () => store.settings, documentsPath: app.getPath('documents'), log });
  watcher.on('status', (s) => { gameStatus = s; broadcast('status', s); });
  watcher.on('event', onGameEvent);
  watcher.on('position', onPosition);

  squad = new Squad({
    log,
    getSelf: () => {
      const last = positions[positions.length - 1];
      const prog = store.current();
      return {
        name: store.settings.squadName || T('Боец'), mapId: raid.mapId, phase: raid.phase,
        pos: last && (!last.mapId || last.mapId === raid.mapId) ? { ...last.position, r: last.rotation || 0 } : null,
        posTime: last ? last.time : null,
        tasks: Object.keys(prog.tasks).filter((id) => prog.tasks[id] === 'active' && !(prog.deferred || {})[id]),
        level: store.settings.playerLevel, mode: store.mode(), version: app.getVersion(),
      };
    },
  });
  squad.on('change', (st) => broadcast('squad', st));
  if (store.settings.squadCode) { try { squad.join(store.settings.squadCode); } catch { store.settings.squadCode = ''; } }

  localServer = await listen(createHandler(ctx, { requireToken: false }), '127.0.0.1', 0);
  localPort = localServer.address().port;

  mainWin = new BrowserWindow({
    width: 1400, height: 880, minWidth: 900, minHeight: 600, backgroundColor: '#14160f',
    title: 'Raid Buddy', icon: path.join(__dirname, 'renderer', 'icon.png'),
    show: false,
    webPreferences: { contextIsolation: true, spellcheck: false, backgroundThrottling: false },
  });
  mainWin.loadURL(`http://127.0.0.1:${localPort}/`);
  mainWin.once('ready-to-show', () => {
    if (!(process.argv.includes('--hidden') && store.settings.startMinimized)) mainWin.show();
  });
  mainWin.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  mainWin.on('close', (e) => {
    if (!quitting && store.settings.closeToTray && tray) {
      e.preventDefault();
      mainWin.hide();
      if (!store.settings.trayHintShown) {
        store.settings.trayHintShown = true; store.save();
        tray.displayBalloon && tray.displayBalloon({ title: T('Raid Buddy работает в трее'), content: `${T('Окно свёрнуто. Открыть: значок у часов или')} ` + store.settings.hotkeyShow.replace('CommandOrControl', 'Ctrl') });
      }
    }
  });
  mainWin.on('closed', () => { mainWin = null; quitting = true; app.quit(); });

  createTray();
  applyAutoStart();

  updater = createUpdater({
    log, broadcast, enabled: () => store.settings.autoUpdate !== false,
    beforeInstall: () => { quitting = true; store.flush(); },
  });
  updater.start();

  registerHotkeys();
  if (store.settings.phoneAccess) startPhoneServer();

  // цены на барахолке меняются — тихо обновляем данные раз в 30 минут
  setInterval(async () => {
    const mode = store.mode();
    try {
      await data.load(mode);
      loading[mode] = Promise.resolve(data.bundles[mode]);
      broadcast('data', { mode });
    } catch (err) { log(T('Не удалось обновить цены: {0}', err.message)); }
  }, 30 * 60e3);

  // квесты и текущий рейд — из логов игры, как только папка логов известна (или поменялась)
  let logsReady = false;
  // игру перезапустили (например, после вылета) — прошлый рейд точно закончился
  watcher.on('gameSession', () => { if (raid.phase !== 'menu') onGameEvent({ type: 'raidEnded' }); });
  const readLogs = () => syncLogs().catch((err) => log(T('Не удалось прочитать логи игры: {0}', err.message)));
  watcher.on('logsPath', () => { if (logsReady) readLogs(); });
  ensureBundle(store.mode()).catch(() => {}).then(async () => {
    await watcher.resolvePaths();
    logsReady = true;
    await readLogs();
    await watcher.start();
  });
}

function showMain() { if (mainWin) { mainWin.show(); if (mainWin.isMinimized()) mainWin.restore(); mainWin.focus(); } }

const trayMenu = () => Menu.buildFromTemplate([
  { label: T('Открыть Raid Buddy'), click: showMain },
  { label: T('Быстрый поиск предмета'), click: toggleQuick },
  { type: 'separator' },
  { label: T('Выход'), click: () => { quitting = true; app.quit(); } },
]);

function createTray() {
  try {
    const img = nativeImage.createFromPath(path.join(__dirname, 'renderer', 'icon.png')).resize({ width: 16, height: 16 });
    tray = new Tray(img);
    tray.setToolTip('Raid Buddy');
    tray.setContextMenu(trayMenu());
    tray.on('click', showMain);
  } catch (err) { log(T('Не удалось создать значок в трее: {0}', err.message)); tray = null; }
}

function applyAutoStart() {
  if (!app.isPackaged) return;
  try {
    app.setLoginItemSettings({ openAtLogin: !!store.settings.autoStart, args: ['--hidden'] });
  } catch (err) { log(T('Автозапуск: {0}', err.message)); }
}

app.on('second-instance', showMain);
app.on('before-quit', () => { quitting = true; });
app.whenReady().then(boot);
app.on('will-quit', () => { globalShortcut.unregisterAll(); if (squad) squad.leave(true); if (store) store.flush(); });
app.on('window-all-closed', () => app.quit());
