// Следит за игрой без вмешательства в неё: читает текстовые логи EFT и имена
// скриншотов (в имени файла игра сама пишет координаты и поворот игрока).
const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');
const { execFile } = require('child_process');
const { T } = require('./renderer/i18n');

const SCREENSHOT_RE = /\d{4}-\d{2}-\d{2}\[\d{2}-\d{2}\]_?(.+) \(\d+\)\.(png|jpg)$/i;
const POSITION_RE = /(-?\d+\.\d{2}), (-?\d+\.\d{2}), (-?\d+\.\d{2})_?(-?[\d.]\.\d{1,5}), (-?[\d.]\.\d{1,5}), (-?[\d.]\.\d{1,5}), (-?[\d.]\.\d{1,5})/;
const ENTRY_START_RE = /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2}\.\d{3})(?: [+-]\d{2}:\d{2})?\|/;

const REGISTRY_KEYS = [
  'HKLM\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\EscapeFromTarkov',
  'HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\EscapeFromTarkov',
  'HKCU\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\EscapeFromTarkov',
  'HKLM\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Steam App 3932890',
  'HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Steam App 3932890',
];

// Повторяет расчёт из TarkovMonitor: из кватерниона имени скриншота получаем курс (yaw) в градусах.
function quaternionToYaw(rx, ry, rz, rw) {
  const x = rx, z = ry, y = rz, w = rw;
  const sinyCosp = 2 * (w * z + x * y);
  const cosyCosp = 1 - 2 * (y * y + z * z);
  return Math.atan2(sinyCosp, cosyCosp) * 180 / Math.PI;
}

function parseScreenshotName(filename) {
  const m = SCREENSHOT_RE.exec(path.basename(filename));
  if (!m) return null;
  const p = POSITION_RE.exec(m[1]);
  if (!p) return null;
  const n = p.slice(1).map(Number);
  return { position: { x: n[0], y: n[1], z: n[2] }, rotation: quaternionToYaw(n[3], n[4], n[5], n[6]) };
}

// Делит текст лога на записи: строка с датой + (необязательный) JSON-блок под ней.
function parseLogEntries(text) {
  const lines = text.split(/\r?\n/);
  const entries = [];
  let cur = null;
  for (const line of lines) {
    const m = ENTRY_START_RE.exec(line);
    if (m) {
      if (cur) entries.push(cur);
      cur = { time: `${m[1]} ${m[2]}`, line, extra: [], raw: [line] };
    } else if (cur) {
      cur.extra.push(line);
      cur.raw.push(line);
    }
  }
  if (cur) entries.push(cur);
  for (const e of entries) {
    const body = e.extra.join('\n').trim();
    e.json = null;
    if (body.startsWith('{')) {
      try { e.json = JSON.parse(body); } catch { e.partial = true; }
    }
    e.raw = e.raw.join('\n');
    delete e.extra;
  }
  return entries;
}

// Время записи лога («2026-12-18 14:02:30.000», местное) → миллисекунды.
const logTime = (t) => Date.parse(String(t).replace(' ', 'T')) || null;

// Что сейчас с рейдом, если судить по событиям последнего запуска игры: Raid Buddy могли открыть уже посреди рейда.
function raidFromEvents(events) {
  const r = { phase: 'menu', scene: null, nameId: null, raidId: null, startedAt: null, loadingAt: null, endedAt: null };
  for (const ev of events) {
    const t = logTime(ev.time);
    if (ev.type === 'mapLoading') Object.assign(r, { phase: 'loading', scene: ev.scene, nameId: null, raidId: null, loadingAt: t, startedAt: null, endedAt: null });
    else if (ev.type === 'mapLoaded') Object.assign(r, { phase: 'loading', nameId: ev.nameId, raidId: ev.raidId });
    else if (ev.type === 'raidStarted') Object.assign(r, { phase: 'raid', startedAt: t });
    else if (ev.type === 'matchingAborted') r.phase = 'menu';
    else if (ev.type === 'raidEnded' || (ev.type === 'backToMenu' && r.phase === 'raid')) Object.assign(r, { phase: 'menu', endedAt: t });
  }
  return r;
}

// Превращает запись лога в событие приложения (или null).
function interpretEntry(e) {
  const line = e.line;
  let m;
  if ((m = /Session mode: ([^\s|]+)/.exec(line))) {
    const v = m[1].toLowerCase();
    return { type: 'mode', mode: v.includes('pve') ? 'pve' : 'regular', time: e.time };
  }
  if ((m = /scene preset path:(maps\/[a-zA-Z0-9_]+\.bundle)/.exec(line))) {
    return { type: 'mapLoading', scene: m[1], time: e.time };
  }
  if (line.includes('TRACE-NetworkGameCreate profileStatus')) {
    const loc = /Location: ([^,]+)/.exec(line);
    const id = /shortId: ([A-Z0-9]{6})/.exec(line);
    return { type: 'mapLoaded', nameId: loc ? loc[1].trim() : null, raidId: id ? id[1] : null, time: e.time };
  }
  if (line.includes('application|GameStarted')) return { type: 'raidStarted', time: e.time };
  // Возврат из рейда в меню. UserMatchOver после рейда приходит не всегда, а эта строка есть после каждого.
  // Вне рейда она тоже встречается, поэтому смысл имеет только первая после GameStarted.
  if (line.includes('application|GC mode switched to Enabled')) return { type: 'backToMenu', time: e.time };
  if (line.includes('application|Network game matching aborted') || line.includes('application|Network game matching cancelled')) {
    return { type: 'matchingAborted', time: e.time };
  }
  if (line.includes('Got notification | UserMatchOver')) {
    return { type: 'raidEnded', location: e.json && e.json.location, raidId: (e.json && e.json.shortId) || null, time: e.time };
  }
  if (line.includes('Got notification | ChatMessageReceived') && e.json && e.json.message) {
    const msg = e.json.message;
    if (msg.type >= 10 && msg.type <= 12 && typeof msg.templateId === 'string') {
      const taskId = msg.templateId.split(' ')[0];
      const status = { 10: 'active', 11: 'failed', 12: 'done' }[msg.type];
      return { type: 'task', taskId, status, time: e.time };
    }
  }
  return null;
}

function regQuery(key) {
  return new Promise((resolve) => {
    if (process.platform !== 'win32') return resolve(null);
    execFile('reg', ['query', key, '/v', 'InstallLocation'], { windowsHide: true }, (err, stdout) => {
      if (err) return resolve(null);
      const m = /InstallLocation\s+REG_\w+\s+(.+)/.exec(stdout);
      resolve(m ? m[1].trim() : null);
    });
  });
}

async function findLogsFolder() {
  const candidates = [];
  for (const key of REGISTRY_KEYS) {
    const loc = await regQuery(key);
    if (loc) candidates.push(path.join(loc, 'Logs'), path.join(loc, 'build', 'Logs'));
  }
  candidates.push(
    'C:\\Battlestate Games\\EFT\\Logs', 'C:\\Battlestate Games\\Escape from Tarkov\\Logs',
    'D:\\Battlestate Games\\EFT\\Logs', 'D:\\Battlestate Games\\Escape from Tarkov\\Logs',
    'C:\\Program Files (x86)\\Steam\\steamapps\\common\\Escape from Tarkov\\build\\Logs',
  );
  return candidates.find((p) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } }) || null;
}

function listLogFolders(logsPath) {
  try {
    return fs.readdirSync(logsPath)
      .filter((n) => /^log_\d{4}\.\d{2}\.\d{2}_\d+-\d+-\d+/.test(n))
      .map((n) => {
        const m = /^log_(\d{4})\.(\d{2})\.(\d{2})_(\d+)-(\d+)-(\d+)/.exec(n);
        const key = `${m[1]}${m[2]}${m[3]}${m[4].padStart(2, '0')}${m[5].padStart(2, '0')}${m[6].padStart(2, '0')}`;
        return { name: n, key, full: path.join(logsPath, n) };
      })
      .sort((a, b) => a.key.localeCompare(b.key));
  } catch { return []; }
}

function logFilesIn(folder) {
  try {
    return fs.readdirSync(folder)
      .filter((n) => /(application|notifications).*\.log$/i.test(n))
      .map((n) => path.join(folder, n));
  } catch { return []; }
}

const isDir = (p) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };

// Путь, который ввёл или вставил пользователь: без кавычек («Копировать как путь» в Проводнике
// добавляет их), без лишних пробелов и слэша в конце, с раскрытыми %USERPROFILE% и т.п.
function cleanFolderPath(p) {
  let s = String(p || '').trim().replace(/^["']+|["']+$/g, '').trim();
  s = s.replace(/%([^%]+)%/g, (m, name) => process.env[name] || m);
  if (s.length > 3) s = s.replace(/[\\/]+$/, '');
  return s;
}

// Если выбрали папку «Escape from Tarkov» (а не «Screenshots» внутри неё) — берём вложенную.
function normalizeScreenshotsPath(p) {
  const s = cleanFolderPath(p);
  if (!s) return '';
  const inner = path.join(s, 'Screenshots');
  if (!/screenshots$/i.test(s) && isDir(inner)) return inner;
  return s;
}

// Где игра может хранить скриншоты: «Документы» Windows (их часто переносит OneDrive или
// на другой диск), обычная папка профиля. Первая существующая, иначе стандартная.
function screenshotsCandidates(documentsPath) {
  const home = process.env.USERPROFILE || process.env.HOME || '';
  const docs = [documentsPath];
  for (const od of [process.env.OneDrive, process.env.OneDriveConsumer, home && path.join(home, 'OneDrive')]) {
    if (od) docs.push(path.join(od, 'Documents'), path.join(od, 'Документы'));
  }
  if (home) docs.push(path.join(home, 'Documents'));
  return [...new Set(docs.filter(Boolean).map((d) => path.join(d, 'Escape from Tarkov', 'Screenshots')))];
}

// Если выбрали папку игры, а не «Logs» внутри неё — берём вложенную.
function normalizeLogsPath(p) {
  const s = cleanFolderPath(p);
  if (!s || /logs$/i.test(s)) return s;
  return [path.join(s, 'Logs'), path.join(s, 'build', 'Logs')].find(isDir) || s;
}

function countTarkovShots(folder) {
  try { return fs.readdirSync(folder).filter((n) => SCREENSHOT_RE.test(n)).length; } catch { return 0; }
}

class GameWatcher extends EventEmitter {
  constructor({ getSettings, documentsPath, log = console.log }) {
    super();
    this.getSettings = getSettings;
    this.documentsPath = documentsPath;
    this.log = log;
    this.offsets = new Map();
    this.pending = new Map();
    this.logsPath = null;
    this.screenshotsPath = null;
    this.currentFolder = null;
    this.timers = [];
    this.seenShots = new Set();
    this.status = { logsPath: null, screenshotsPath: null, logsFound: false, shotsFound: false, gameRunning: false };
  }

  async start() {
    await this.resolvePaths();
    this.timers.push(setInterval(() => this.pollLogs(), 1500));
    this.timers.push(setInterval(() => this.pollScreenshots(), 700));
    this.timers.push(setInterval(() => this.resolvePaths(), 30000));
  }

  stop() { this.timers.forEach(clearInterval); this.timers = []; }

  async resolvePaths() {
    const s = this.getSettings();
    const customLogs = normalizeLogsPath(s.logsPath);
    const logsPath = customLogs && isDir(customLogs) ? customLogs : await findLogsFolder();
    const custom = normalizeScreenshotsPath(s.screenshotsPath);
    const auto = screenshotsCandidates(this.documentsPath);
    const shots = custom || auto.find(isDir) || auto[0];
    if (logsPath !== this.logsPath) {
      this.logsPath = logsPath;
      this.offsets.clear(); this.pending.clear(); this.currentFolder = null;
      if (logsPath) {
        this.log(T('Логи игры: {0}', logsPath));
        // папку нашли (или поменяли) — подписчик сразу перечитывает историю, а не ждёт перезапуска
        this.emit('logsPath', logsPath);
      }
    }
    if (shots !== this.screenshotsPath) {
      this.screenshotsPath = shots;
      this.seenShots = new Set(this.listShots());
    }
    this.status = {
      ...this.status,
      logsPath: this.logsPath, screenshotsPath: this.screenshotsPath,
      logsFound: !!this.logsPath, shotsFound: isDir(this.screenshotsPath),
      shotsCustom: !!custom,
    };
    this.emit('status', this.status);
  }

  listShots() {
    try { return fs.readdirSync(this.screenshotsPath).filter((n) => /\.(png|jpg)$/i.test(n)); } catch { return []; }
  }

  pollScreenshots() {
    if (!this.screenshotsPath) return;
    const files = this.listShots();
    for (const name of files) {
      if (this.seenShots.has(name)) continue;
      this.seenShots.add(name);
      const parsed = parseScreenshotName(name);
      if (!parsed) continue;
      this.emit('position', { ...parsed, file: name, time: Date.now() });
      if (this.getSettings().deleteScreenshots) {
        const full = path.join(this.screenshotsPath, name);
        setTimeout(() => fs.unlink(full, () => {}), 3000);
      }
    }
  }

  // Прочитать все старые логи (для восстановления статусов квестов) — только записи новее курсора.
  // Заодно запоминает события последнего запуска игры (lastSession) и место, с которого читать дальше.
  replayHistory(cursor) {
    this.lastSession = [];
    if (!this.logsPath) return [];
    const events = [];
    const folders = listLogFolders(this.logsPath);
    for (const folder of folders) {
      const newest = folder === folders[folders.length - 1];
      if (newest) this.currentFolder = folder.full;
      const entries = [];
      for (const file of logFilesIn(folder.full)) {
        let buf;
        try { buf = fs.readFileSync(file); } catch { continue; }
        const list = parseLogEntries(buf.toString('utf8'));
        if (newest) {
          this.offsets.set(file, buf.length);
          const tail = list[list.length - 1];
          if (tail && tail.partial) this.pending.set(file, list.pop().raw); else this.pending.delete(file);
        }
        for (const e of list) entries.push(e);
      }
      entries.sort((a, b) => a.time.localeCompare(b.time));
      for (const e of entries) {
        const ev = interpretEntry(e);
        if (!ev) continue;
        if (newest) this.lastSession.push(ev);
        if (ev.type === 'mode' || (ev.type === 'task' && (!cursor || e.time > cursor))) events.push(ev);
      }
    }
    return events;
  }

  pollLogs() {
    if (!this.logsPath) return;
    const folders = listLogFolders(this.logsPath);
    const last = folders[folders.length - 1];
    if (!last) return;
    if (last.full !== this.currentFolder) {
      this.currentFolder = last.full;
      this.emit('gameSession', { folder: last.name });
    }
    for (const file of logFilesIn(last.full)) {
      let size;
      try { size = fs.statSync(file).size; } catch { continue; }
      const prev = this.offsets.has(file) ? this.offsets.get(file) : 0;
      if (size < prev) this.offsets.set(file, 0);
      if (size <= prev) continue;
      const start = Math.min(prev, size);
      const len = size - start;
      const buf = Buffer.alloc(len);
      let fd;
      try {
        fd = fs.openSync(file, 'r');
        fs.readSync(fd, buf, 0, len, start);
      } catch { continue; } finally { if (fd !== undefined) fs.closeSync(fd); }
      this.offsets.set(file, size);
      // последнюю незаконченную запись оставляем до следующего чтения
      const text = (this.pending.get(file) || '') + buf.toString('utf8');
      const cut = text.lastIndexOf('\n');
      const complete = cut >= 0 ? text.slice(0, cut + 1) : '';
      this.pending.set(file, cut >= 0 ? text.slice(cut + 1) : text);
      const entries = parseLogEntries(complete);
      // JSON-блок последней записи мог дописаться не полностью — дочитаем в следующий раз
      const lastEntry = entries[entries.length - 1];
      if (lastEntry && lastEntry.partial) {
        entries.pop();
        this.pending.set(file, lastEntry.raw + '\n' + this.pending.get(file));
      }
      for (const e of entries) {
        const ev = interpretEntry(e);
        if (ev) this.emit('event', ev);
      }
    }
  }
}

module.exports = { GameWatcher, raidFromEvents, logTime, cleanFolderPath, normalizeScreenshotsPath, normalizeLogsPath, screenshotsCandidates, countTarkovShots, parseScreenshotName, parseLogEntries, interpretEntry, quaternionToYaw };
