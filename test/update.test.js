// Обновление приложения на телефоне: когда предлагать новую версию и что показывать, если скачать не вышло.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const code = fs.readFileSync(path.join(__dirname, '..', 'mobile', 'www', 'update.js'), 'utf8');
const wait = () => new Promise((r) => setTimeout(r, 5));

// страница приложения: version — что установлено, rev — отпечаток папки mobile в нём
function open({ version = '1.8.5', rev = 'aaa', tag = 'v1.9.0', apk = '1.9.0', newRev = 'bbb', store = {}, native = {}, online = true } = {}) {
  const asked = [];
  const reply = { 'releases/latest': { tag_name: tag, assets: [{ name: `RaidBuddy-Android-${apk}.apk` }] }, ['git/trees/' + tag]: { tree: [{ path: 'src', sha: 'x' }, { path: 'mobile', sha: newRev }] } };
  const window = { APP_VERSION: version, APP_REV: rev };
  const plugin = native && { addListener() {}, install: async () => {}, ...native };
  if (plugin) window.Capacitor = { Plugins: { Updater: plugin } };
  vm.runInNewContext(code, {
    window, Capacitor: window.Capacitor, Date, JSON, Math, setInterval() {}, document: { addEventListener() {} },
    localStorage: { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = v; } },
    fetch: async (url) => { const p = url.split('/raid-buddy/')[1]; asked.push(p); if (!online) throw new Error('offline'); return { ok: true, json: async () => reply[p] }; },
  });
  return { up: window.RB_UPDATE, asked, store };
}

(async () => {
  const state = async (opt) => { const x = open(opt); await wait(); return [x.up.state, x.up.version, x.up.error]; };
  assert.deepStrictEqual(await state(), ['available', '1.9.0', '']);
  assert.deepStrictEqual(await state({ newRev: 'aaa' }), ['latest', '', ''], 'изменилась только программа на компьютере');
  assert.deepStrictEqual(await state({ rev: '', newRev: 'aaa' }), ['available', '1.9.0', ''], 'сборка не из git');
  assert.deepStrictEqual(await state({ version: '1.9.0' }), ['latest', '', '']);
  assert.deepStrictEqual(await state({ version: '1.10.0' }), ['latest', '', ''], 'старую версию не предлагаем');
  assert.deepStrictEqual(await state({ apk: '1.8.9' }), ['latest', '', ''], 'в релизе нет APK этой версии');
  assert.deepStrictEqual(await state({ tag: 'photos-3' }), ['latest', '', ''], 'релиз с фото — не версия');
  assert.deepStrictEqual(await state({ online: false }), ['idle', '', 'check']);
  assert.deepStrictEqual(await state({ native: null }), ['idle', '', ''], 'в браузере обновлять нечего');

  // GitHub спрашиваем не чаще раза в три часа, кнопка «Проверить» — сразу, после обновления — заново
  const store = {};
  open({ store }); await wait();
  let x = open({ store }); await wait();
  assert.deepStrictEqual([x.up.version, x.asked.length], ['1.9.0', 0]);
  await x.up.check(true);
  assert.strictEqual(x.asked.length, 2);
  x = open({ store, version: '1.9.0' }); await wait();
  assert.deepStrictEqual([x.up.state, x.asked.length], ['latest', 1]);

  // скачивание: проценты, отказ сети и повтор
  let progress, fail = true, calls = 0;
  x = open({ native: { addListener: (e, f) => { progress = f; }, install: async (o) => { calls++; assert.strictEqual(o.version, '1.9.0'); progress({ percent: 40 }); assert.strictEqual(x.up.percent, 40); if (fail) throw Object.assign(new Error('x'), { code: 'net' }); } } });
  await wait();
  await Promise.all([x.up.install(), x.up.install()]);
  assert.deepStrictEqual([x.up.state, x.up.error, calls], ['available', 'net', 1]);
  fail = false;
  await x.up.install();
  assert.deepStrictEqual([x.up.state, x.up.error, calls], ['ready', '', 2]);
  console.log('Проверка обновления приложения на телефоне пройдена');
})().catch((e) => { console.error(e); process.exit(1); });
