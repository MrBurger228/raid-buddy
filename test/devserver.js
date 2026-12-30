// Запуск интерфейса без Electron и без интернета (для проверки): node test/devserver.js [порт]
// С настоящими данными tarkov.dev (нужен интернет): node test/devserver.js [порт] --real
const path = require('path');
const { createHandler, listen } = require('../src/server');
const { DataManager } = require('../src/data');
const { useLang } = require('../src/lang');
const { DEFAULT_SETTINGS, Store, emptyProgress, applyOps } = require('../src/store');
const { createTiles } = require('../src/tiles');
const { createPhotos } = require('../src/places');
const fx = require('./fixture');

let bundle = fx.bundle();
let builderJson = JSON.stringify(require('../src/data').buildBuilder(fx.raw().items));
// RBLANG=en|ru|de|fr|kk — язык при запуске, дальше он меняется в «Настройках»
const settings = { ...DEFAULT_SETTINGS, lang: process.env.RBLANG || 'ru', playerLevel: 10, phoneToken: 'test' };
useLang(settings.lang);
const real = process.argv.includes('--real') && new DataManager(path.join(require('os').tmpdir(), 'rb-devcache'), console.log);
let loading = null;
function loadReal() {
  if (!real) return;
  loading = real.build('regular', {}).then((r) => { bundle = JSON.parse(r.json); bundle.mode = 'regular'; builderJson = r.builderJson; console.log('настоящие данные загружены'); });
}
loadReal();
// хранилище настоящее, но в своей временной папке: сброс, копия в файл и отмена работают как в программе
const store = new Store(require('fs').mkdtempSync(path.join(require('os').tmpdir(), 'rb-dev-')));
store.progress.regular = emptyProgress();
let progress = store.current();
progress.tasks['597a0f5686f774273b74f676'] = 'active';
progress.tasks['5b4795fb86f7745876267770'] = 'active';
// отряд из двух друзей на Таможне
const squad = process.env.NOSQUAD ? { active: false, me: 'me', links: 2, linksTotal: 3, members: [], marks: [] } : {
  active: true, code: 'K7QX-M2PA-9TRD', me: 'me', links: 2, linksTotal: 3,
  members: [
    { id: 'a1', name: 'Sasha_RU', color: '#4fb3ff', mapId: fx.CUSTOMS, phase: 'raid', level: 23, mode: 'regular', tasks: ['597a0f5686f774273b74f676'], pos: { x: 200, y: 1, z: 140, r: 200 }, posTime: Date.now() - 40e3, seen: Date.now() },
    { id: 'b2', name: 'Molot', color: '#ff7ab6', mapId: fx.CUSTOMS, phase: 'raid', level: 15, mode: 'regular', tasks: ['597a0f5686f774273b74f676', '5b4795fb86f7745876267770'], pos: { x: 260, y: 1, z: 95, r: 300 }, posTime: Date.now() - 150e3, seen: Date.now() },
  ],
  marks: [{ id: 'mk1', by: 'a1', mapId: fx.CUSTOMS, x: 230, z: 120, text: 'Снайпер на крыше', time: Date.now() - 300e3, mine: false }],
};
settings.squadName = 'MrBurger';
const raid = { mapId: fx.CUSTOMS, phase: 'raid', startedAt: Date.now() - 5 * 60e3, positions: [] };
// NOSHOTS=1 — папки скриншотов ещё нет (игра не делала скриншотов или «Документы» в другом месте)
const devStatus = () => ({
  logsFound: true, logsPath: settings.logsPath || 'C:\\Battlestate Games\\EFT\\Logs',
  shotsFound: !!settings.screenshotsPath || !process.env.NOSHOTS, shotsCustom: !!settings.screenshotsPath,
  screenshotsPath: settings.screenshotsPath || 'C:\\Users\\Player\\Documents\\Escape from Tarkov\\Screenshots',
});
const listeners = [];
const broadcast = (e, d) => listeners.forEach((f) => f(e, d));

const ctx = {
  log: console.log,
  onBroadcast: (f) => listeners.push(f),
  settings: () => settings,
  bundleJson: async () => { await loading; return JSON.stringify(bundle); },
  builder: async () => ({ json: builderJson }),
  squad: async (b) => {
    if (b.type === 'create' || b.type === 'join') { squad.active = true; squad.code = 'K7QX-M2PA-9TRD'; }
    if (b.type === 'leave') { squad.active = false; }
    if (b.type === 'mark') squad.marks.push({ id: 'm' + Date.now(), by: 'me', mine: true, mapId: b.mapId, x: b.x, z: b.z, y: b.y, text: b.text, time: Date.now() });
    broadcast('squad', squad);
    return { ok: true, squad };
  },
  version: process.env.VERSION || 'dev',
  state: ({ remote } = {}) => ({ squad, settings, progress, raid, status: devStatus(), logs: ['тест'], version: process.env.VERSION || 'dev', undo: store.undoInfo(), remote: remote || !!process.env.REMOTE }),
  patchProgress: (b) => {
    if (b.restore && !store.restore(b.restore)) throw new Error('Это не копия прогресса Raid Buddy');
    if (b.undo) store.undoLast();
    if (b.reset) { store.keepUndo('regular'); store.progress.regular = emptyProgress(); }
    progress = store.current(); applyOps(progress, b.ops); broadcast('progress', { progress });
    return { ok: true, progress, undo: store.undoInfo() };
  },
  backup: () => store.backup('dev'),
  // PHOTOS=папка — архивы фото с диска вместо GitHub (см. tools/photo-packs.js)
  photo: createPhotos(process.env.PHOTOS_DIR || path.join(require('os').tmpdir(), 'rb-devcache', 'photos'), process.env.PHOTOS ? { get: async (u) => new Response((async function* () { for await (const x of require('fs').createReadStream(path.join(process.env.PHOTOS, path.basename(u)))) { yield x; await new Promise((r) => setTimeout(r, 8)); } })()) } : {}),
  tile: createTiles(path.join(require('os').tmpdir(), 'rb-devcache', 'tiles')),
  patchSettings: async (b) => {
    const was = settings.lang;
    Object.assign(settings, b);
    if (settings.lang !== was) { useLang(settings.lang); loadReal(); }
    broadcast('settings', { settings });
    return { ok: true, settings };
  },
  refresh: async () => {},
  priceHistory: async () => Array.from({ length: 40 }, (_, i) => ({ timestamp: Date.now() - (40 - i) * 8 * 3600e3, price: 200000 + Math.sin(i / 3) * 15000, priceMin: 180000 })),
  svg: async (url) => {
    const name = path.basename(new URL(url).pathname);
    const res = await fetch('https://raw.githubusercontent.com/the-hideout/tarkov-dev-svg-maps/refs/heads/main/' + name);
    return Buffer.from(await res.arrayBuffer());
  },
  manualPosition: () => ({ ok: true }),
  phoneInfo: async () => ({ enabled: true, urls: ['http://192.168.1.5:7788/?t=test'], qr: await require('qrcode').toDataURL('http://192.168.1.5:7788/?t=test') }),
  action: async (b) => (b.type === 'pickFolder' ? { path: b.what === 'logsPath' ? 'D:\\Games\\EFT\\Logs' : 'D:\\Games\\EFT Screenshots', tarkovShots: 12 } : { ok: true }),
};

const port = Number(process.argv[2]) || 7799;
// PHONE=порт — ещё и сервер для телефона с ключом «test», как в настоящей программе (HOST — его адрес)
if (process.env.PHONE) listen(createHandler(ctx, { requireToken: true }), process.env.HOST || '127.0.0.1', Number(process.env.PHONE)).then(() => console.log('сервер для телефона на', process.env.PHONE));
listen(createHandler(ctx, { requireToken: false }), '127.0.0.1', port).then(() => {
  console.log('dev server on', port);
  // имитируем скриншот в рейде: игрок у общежитий, смотрит на север, на 3 этаже
  const shots = [
    { position: { x: 160, y: 1, z: 150 }, rotation: 30 },
    { position: { x: 175, y: 7.2, z: 170 }, rotation: 90 },
  ];
  // NOPOS=1 — без снимков: они сами переключают телефон на карту
  if (!process.env.NOPOS) shots.forEach((s, i) => setTimeout(() => { const p = { ...s, mapId: fx.CUSTOMS, time: Date.now() }; raid.positions.push(p); broadcast('position', p); }, 3000 + i * 2000));
});
