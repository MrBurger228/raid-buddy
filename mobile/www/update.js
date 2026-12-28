/* Обновление самого приложения для Android: новая версия на GitHub, скачивание и запуск установки (UpdaterPlugin.java).
   Карту и интерфейс телефон и так берёт с компьютера, поэтому предлагаем только те версии, где изменилась папка mobile.
   Текстов здесь нет: их показывают страница подключения и сам интерфейс, каждый на своём языке. */
'use strict';

window.RB_UPDATE = (() => {
  const API = 'https://api.github.com/repos/MrBurger228/raid-buddy/';
  const PAUSE = 3 * 3600e3; // как часто спрашивать GitHub
  const native = window.Capacitor && Capacitor.Plugins && Capacitor.Plugins.Updater;
  const current = window.APP_VERSION || '0';
  // state: idle | checking | latest | available | downloading | ready (скачано, ждёт подтверждения установки)
  // error: check — не удалось проверить, net — не удалось скачать, install — Android не открыл установку
  const up = { state: 'idle', current, version: '', percent: 0, error: '', onchange: null, check, install };
  const set = (patch) => { Object.assign(up, patch); if (up.onchange) up.onchange(); };

  function newer(a, b) {
    const pa = a.split('.').map(Number), pb = b.split('.').map(Number);
    for (let i = 0; i < 3; i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0);
    return false;
  }
  async function ask(path) {
    const r = await fetch(API + path);
    if (!r.ok) throw new Error('GitHub ' + r.status);
    return r.json();
  }
  // номер новой версии или пустая строка, если обновлять нечего
  async function find() {
    const rel = await ask('releases/latest'), v = (/^v(\d+\.\d+\.\d+)$/.exec(rel.tag_name) || [])[1];
    if (!v || !newer(v, current) || !rel.assets.some((a) => a.name === `RaidBuddy-Android-${v}.apk`)) return '';
    if (!window.APP_REV) return v;
    const dir = (await ask('git/trees/' + rel.tag_name)).tree.find((x) => x.path === 'mobile');
    return dir && dir.sha === window.APP_REV ? '' : v;
  }
  async function check(now) {
    if (!native || !/idle|latest|available/.test(up.state)) return;
    let last = null;
    try { last = JSON.parse(localStorage.getItem('rb_upd')); } catch { /* спросим заново */ }
    const fresh = !now && last && last.from === current && Math.abs(Date.now() - last.t) < PAUSE;
    if (!fresh) set({ state: 'checking', error: '' });
    try {
      const version = fresh ? last.v : await find();
      if (!fresh) localStorage.setItem('rb_upd', JSON.stringify({ t: Date.now(), from: current, v: version }));
      set({ state: version ? 'available' : 'latest', version });
    } catch { set({ state: up.version ? 'available' : 'idle', error: 'check' }); }
  }
  let listening = false;
  async function install() {
    if (!native || !up.version || up.state === 'downloading') return;
    set({ state: 'downloading', percent: 0, error: '' });
    if (!listening) { listening = true; native.addListener('progress', (p) => { if (up.state === 'downloading') set({ percent: p.percent }); }); }
    try {
      await native.install({ version: up.version });
      set({ state: 'ready' });
    } catch (e) { set({ state: 'available', error: e.code === 'net' ? 'net' : 'install' }); }
  }
  if (native) {
    check();
    setInterval(check, PAUSE);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) check(); });
  }
  return up;
})();
