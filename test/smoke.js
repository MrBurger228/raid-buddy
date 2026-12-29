// Проход по всей программе в настоящем окне: каждый экран, ПК и телефон, все языки. Интернет не нужен.
// Запуск: npm run smoke (на Linux без экрана: xvfb-run -a npm run smoke). Любая ошибка на странице — провал.
const assert = require('assert');
const { app, BrowserWindow } = require('electron');

const PORT = 7811, PHONE = 7812, LANGS = ['ru', 'en', 'de', 'fr', 'kk'];
process.argv[2] = String(PORT); process.env.PHONE = String(PHONE); process.env.NOPOS = '1';
app.commandLine.appendSwitch('no-sandbox');
app.disableHardwareAcceleration();
app.on('window-all-closed', () => {});
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const limit = setTimeout(() => { console.error('Проход по экранам не уложился в 5 минут'); app.exit(1); }, 300e3);

(async () => {
  await app.whenReady();
  require('./devserver');
  await wait(500);
  const bad = [];
  const open = async (name, size, url) => {
    const w = new BrowserWindow({ ...size, show: false, useContentSize: true, webPreferences: { backgroundThrottling: false } });
    let where = '';
    // нет интернета — не загрузятся картинки и схема карты; это не ошибка программы
    w.webContents.on('console-message', (e) => { if (e.level === 'error' && !/Failed to load resource|net::ERR/.test(e.message)) bad.push(`${name} ${where}: ${e.message}`); });
    w.webContents.on('render-process-gone', () => bad.push(`${name} ${where}: окно упало`));
    const js = (f, ...a) => w.webContents.executeJavaScript(`(${f})(...${JSON.stringify(a)})`);
    const until = async (f, what) => { for (let i = 0; i < 100; i++) { if (await js(f).catch(() => false)) return; await wait(100); } throw new Error(`${name} ${where}: не дождались — ${what}`); };
    await w.loadURL(url);
    const ready = () => until('() => typeof B !== "undefined" && !!B && !!S && document.querySelector("#loading").classList.contains("hidden") && !!document.querySelector("#view").innerText', 'данные');
    await ready();
    return { w, js, until, ready, at: (x) => { where = x; }, name };
  };
  const pc = await open('ПК', { width: 1366, height: 800 }, `http://127.0.0.1:${PORT}/`);
  const phone = await open('телефон', { width: 393, height: 851 }, `http://127.0.0.1:${PHONE}/?t=test`);
  await pc.js('() => setSettings({ onboarded: true })');

  for (const lang of LANGS) {
    if (lang !== 'ru') {
      await pc.js('(l) => { setSettings({ lang: l }); }', lang);
      for (const x of [pc, phone]) { x.at(lang); await x.until(`() => typeof I18N !== "undefined" && I18N.lang === "${lang}"`, 'язык'); await x.ready(); }
    }
    await Promise.all([pc, phone].map(async (x) => {
      const views = await x.js('() => NAV.map((n) => n[0])');
      assert(views.length >= 15, 'экранов стало меньше: ' + views.length);
      for (const v of views) {
        x.at(`${lang}/${v}`);
        await x.js('(v) => { location.hash = v; }', v);
        await wait(v === 'map' ? 700 : 150);
        const r = await x.js(`() => {
          const el = document.querySelector('#view'), t = el.innerText, all = document.documentElement;
          return { view, len: t.trim().length, junk: (t.match(/.{0,30}(undefined|NaN|\\[object|\\{\\d\\}).{0,30}/) || [])[0], wide: Math.max(all.scrollWidth - all.clientWidth, view === 'map' ? 0 : el.scrollWidth - el.clientWidth),
            tight: [...el.querySelectorAll('.li > .grow')].filter((e) => e.offsetWidth && e.offsetWidth < 130).length, map: view !== 'map' || MapView.alive() };
        }`);
        if (r.view !== v) bad.push(`${x.name} ${lang}/${v}: открылся «${r.view}»`);
        if (r.len < 40) bad.push(`${x.name} ${lang}/${v}: экран пустой`);
        if (r.junk) bad.push(`${x.name} ${lang}/${v}: мусор в тексте «${r.junk}»`);
        if (r.wide > 1) bad.push(`${x.name} ${lang}/${v}: шире экрана на ${r.wide}`);
        if (r.tight) bad.push(`${x.name} ${lang}/${v}: текст сжат в узкий столбик, строк ${r.tight}`);
        if (!r.map) bad.push(`${x.name} ${lang}/${v}: карта не открылась`);
      }
    }));
  }

  // Цели взятых квестов на открытой карте. Они пропадали три раза, поэтому считаем метки, а не только данные.
  const marks = '() => document.querySelectorAll("#leaflet .mk.quest").length';
  const expect = `() => { const ids = mapGroup(MapView.current()); return activeTasks().reduce((s, t) => s + t.objectives.filter((o) => !objComplete(o)).reduce((n, o) => n + objPoints(o, ids).length, 0), 0); }`;
  for (const x of [pc, phone]) {
    x.at('цели квестов');
    await x.js('() => { location.hash = "map"; }'); await wait(700);
    const need = await x.js(expect), got = await x.js(marks);
    if (!need || got !== need) bad.push(`${x.name}: целей квестов на карте ${got}, а должно быть ${need}`);
    // данные обновились при открытой карте: метки должны появиться без перезахода
    await x.js('() => { for (const t of Object.values(B.tasks)) for (const o of t.objectives) delete o.zones; MapView.refreshQuests(); }');
    if (await x.js(marks) !== 0) bad.push(`${x.name}: метки остались без координат`);
    await x.js('() => EVENTS.data()'); await wait(700);
    const after = await x.js(marks);
    if (after !== need) bad.push(`${x.name}: после обновления данных целей ${after}, а должно быть ${need}`);
  }
  bad.forEach((b) => console.error('✗ ' + b));
  console.log(bad.length ? `Ошибок: ${bad.length}` : `Проход по экранам пройден: ${LANGS.length} языков, ПК и телефон`);
  clearTimeout(limit);
  app.exit(bad.length ? 1 : 0);
})().catch((e) => { console.error(e); app.exit(1); });
