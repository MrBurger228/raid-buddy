// Автообновления из релизов GitHub (MrBurger228/raid-buddy).
// Установленная версия обновляется сама; портативная только сообщает о новой версии и даёт ссылку.
const { app } = require('electron');
const { T } = require('./renderer/i18n');

const REPO = 'MrBurger228/raid-buddy';
const isPortable = () => !!process.env.PORTABLE_EXECUTABLE_DIR;

function newer(a, b) {
  const pa = String(a).replace(/^v/, '').split('.').map(Number), pb = String(b).replace(/^v/, '').split('.').map(Number);
  for (let i = 0; i < 3; i++) { if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0); }
  return false;
}

// Понятная короткая причина вместо стека и заголовков GitHub.
function short(e) {
  const m = String((e && e.message) || e || '');
  if (/\b404\b/.test(m)) return T('страница релизов недоступна (репозиторий закрыт?)');
  if (/ENOTFOUND|ETIMEDOUT|ECONNRESET|ERR_INTERNET|net::/.test(m)) return T('нет связи с GitHub');
  return m.split('\n')[0].slice(0, 160);
}
let lastErr = '';

function createUpdater({ log, broadcast, enabled, beforeInstall }) {
  let state = { state: 'idle', current: app.getVersion() };
  const set = (patch) => { state = { ...state, ...patch }; broadcast('update', state); };
  let autoUpdater = null;

  if (app.isPackaged && !isPortable()) {
    try {
      ({ autoUpdater } = require('electron-updater'));
      autoUpdater.autoDownload = true;
      autoUpdater.autoInstallOnAppQuit = true;
      // подробности ошибок не пишем в журнал — там была простыня из заголовков; коротко сообщает обработчик 'error'
      autoUpdater.logger = { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} };
      autoUpdater.on('checking-for-update', () => set({ state: 'checking' }));
      autoUpdater.on('update-not-available', () => set({ state: 'latest' }));
      autoUpdater.on('update-available', (i) => { log(T('Найдена новая версия {0}, скачиваю', i.version)); set({ state: 'downloading', version: i.version, percent: 0 }); });
      autoUpdater.on('download-progress', (p) => set({ state: 'downloading', percent: Math.round(p.percent) }));
      autoUpdater.on('update-downloaded', (i) => { log(T('Версия {0} скачана — установится при перезапуске', i.version)); set({ state: 'ready', version: i.version }); });
      autoUpdater.on('error', (e) => { const m = short(e); if (m !== lastErr) log(T('Обновления: {0}', m)); lastErr = m; set({ state: 'error', error: m }); });
    } catch (e) {
      log(T('Модуль обновлений не загрузился: {0}', e.message));
      autoUpdater = null;
    }
  }

  async function checkManual() {
    set({ state: 'checking' });
    try {
      const res = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, { headers: { 'User-Agent': 'RaidBuddy', Accept: 'application/vnd.github+json' } });
      if (!res.ok) throw new Error(T('GitHub ответил {0}', res.status));
      const rel = await res.json();
      const asset = (rel.assets || []).find((a) => /Portable.*\.exe$/i.test(a.name));
      if (newer(rel.tag_name, app.getVersion())) set({ state: 'manual', version: rel.tag_name.replace(/^v/, ''), url: asset ? asset.browser_download_url : rel.html_url });
      else set({ state: 'latest' });
    } catch (e) { set({ state: 'error', error: short(e) }); }
  }

  async function check() {
    if (!app.isPackaged) return set({ state: 'dev' });
    if (autoUpdater) {
      try { await autoUpdater.checkForUpdates(); } catch (e) { set({ state: 'error', error: short(e) }); }
    } else {
      await checkManual();
    }
  }

  function install() {
    if (state.state !== 'ready' || !autoUpdater) return false;
    beforeInstall();
    setImmediate(() => autoUpdater.quitAndInstall(true, true));
    return true;
  }

  function start() {
    setTimeout(() => { if (enabled()) check(); }, 8000);
    setInterval(() => { if (enabled() && state.state !== 'ready') check(); }, 3 * 3600e3);
  }

  return { start, check, install, state: () => state, portable: isPortable() };
}

module.exports = { createUpdater, newer };
