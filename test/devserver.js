// Запуск интерфейса без Electron и без интернета (для проверки): node test/devserver.js [порт]
const path = require('path');
const { createHandler, listen } = require('../src/server');
const { DEFAULT_SETTINGS, emptyProgress } = require('../src/store');
const fx = require('./fixture');

const bundle = fx.bundle();
const settings = { ...DEFAULT_SETTINGS, playerLevel: 10, phoneToken: 'test' };
const progress = emptyProgress();
progress.tasks['597a0f5686f774273b74f676'] = 'active';
progress.tasks['5b4795fb86f7745876267770'] = 'active';
const raid = { mapId: fx.CUSTOMS, phase: 'raid', startedAt: Date.now() - 5 * 60e3, positions: [] };
const listeners = [];
const broadcast = (e, d) => listeners.forEach((f) => f(e, d));

const ctx = {
  log: console.log,
  onBroadcast: (f) => listeners.push(f),
  settings: () => settings,
  bundleJson: async () => JSON.stringify(bundle),
  state: () => ({ settings, progress, raid, status: { logsFound: true, logsPath: 'C:/EFT/Logs', shotsFound: true, screenshotsPath: 'C:/Docs/Screens' }, logs: ['тест'], remote: !!process.env.REMOTE }),
  patchProgress: (b) => { for (const op of b.ops || []) { if (op.value == null || op.value === false) delete progress[op.section][op.key]; else progress[op.section][op.key] = op.value; } return { ok: true, progress }; },
  patchSettings: async (b) => { Object.assign(settings, b); return { ok: true, settings }; },
  refresh: async () => {},
  priceHistory: async () => Array.from({ length: 40 }, (_, i) => ({ timestamp: Date.now() - (40 - i) * 8 * 3600e3, price: 200000 + Math.sin(i / 3) * 15000, priceMin: 180000 })),
  svg: async (url) => {
    const name = path.basename(new URL(url).pathname);
    const res = await fetch('https://raw.githubusercontent.com/the-hideout/tarkov-dev-svg-maps/refs/heads/main/' + name);
    return Buffer.from(await res.arrayBuffer());
  },
  manualPosition: () => ({ ok: true }),
  phoneInfo: async () => ({ enabled: true, urls: ['http://192.168.1.5:7788/?t=test'], qr: await require('qrcode').toDataURL('http://192.168.1.5:7788/?t=test') }),
  action: async () => ({ ok: true }),
};

const port = Number(process.argv[2] || 7799);
listen(createHandler(ctx, { requireToken: false }), '127.0.0.1', port).then(() => {
  console.log('dev server on', port);
  // имитируем скриншот в рейде: игрок у общежитий, смотрит на север, на 3 этаже
  const shots = [
    { position: { x: 160, y: 1, z: 150 }, rotation: 30 },
    { position: { x: 175, y: 7.2, z: 170 }, rotation: 90 },
  ];
  shots.forEach((s, i) => setTimeout(() => { const p = { ...s, mapId: fx.CUSTOMS, time: Date.now() }; raid.positions.push(p); broadcast('position', p); }, 3000 + i * 2000));
});
