// База мест с фото: целостность данных, загрузка и хранение фото, совмещение карт, контуры опасных зон.
const assert = require('assert');
const fs = require('fs'), os = require('os'), path = require('path');
const { all, createPhotos, imageType, photoUrl } = require('../src/places');
const { fitMap, dangerZones, zoneDist, inside } = require('../tools/places/geo');
const { photos, plain } = require('../tools/places/parse');

const ALL = ['customs', 'factory', 'ground-zero', 'icebreaker', 'interchange', 'lighthouse', 'reserve', 'shoreline', 'streets-of-tarkov', 'terminal', 'the-lab', 'the-labyrinth', 'woods'];
assert.deepStrictEqual(Object.keys(all()).sort(), ALL, 'база есть для каждой карты');
// каждая ссылка базы на фото и здание должна существовать, координаты — быть числами
for (const [nn, db] of Object.entries(all())) {
  assert(/^\d{4}-\d\d-\d\d$/.test(db.checked) && /^\d+(\.\d+){3}$/.test(db.game), nn + ': дата и версия игры');
  const ph = (list) => (list || []).forEach(([f]) => assert(db.photos[f], `${nn}: нет сведений о фото ${f}`));
  const pt = (x) => { if (x.p) assert(x.p.length === 3 && Number.isFinite(x.p[0]) && Number.isFinite(x.p[2]) && (x.p[1] === null || Number.isFinite(x.p[1]))); assert([1, 2].includes(x.s)); assert(!x.w || (x.p && x.s === 1), nn + ': точка только с карты вики — это один источник'); if (x.b !== undefined) assert(db.buildings[x.b], nn + ': нет здания ' + x.b); ph(x.ph); };
  for (const k of db.keys) {
    assert(k.door || k.spawn);
    if (k.door) { k.door.pts.forEach(pt); ph(k.door.ph); ph(k.door.in); }
    if (k.spawn) { k.spawn.pts.forEach(pt); ph(k.spawn.ph); }
  }
  db.docs.forEach(pt);
  Object.values(db.exits).forEach((e) => ph(e.ph)); Object.values(db.quests).forEach((q) => ph(q.ph));
  for (const [f, p] of Object.entries(db.photos)) { assert(p.by && p.u && p.d, 'у фото должен быть автор: ' + f); assert(photoUrl(p).startsWith('https://static.wikia.nocookie.net/')); }
}

// подписи вики
assert.deepStrictEqual(photos('<gallery>\nA b.png|На [[Стол|столе]]\n</gallery>').map((p) => [p.f, p.c]), [['A b.png', 'На столе']]);
assert.strictEqual(plain("'''Дверь''' на [[Customs|Таможне]]"), 'Дверь на Таможне');

// карта вики -> координаты игры: общий перевод находится, врезка верхнего этажа его не портит
const to = ([x, y]) => [x * 0.5 - y * 0.02 + 10, 30 - y * 0.5 + x * 0.01];
const pairs = Array.from({ length: 9 }, (_, i) => { const a = [i * 97 % 700, i * 211 % 900]; return { key: 'k' + i, a, g: to(a) }; });
pairs.push({ key: 'up', a: [3000, 3000], g: [100, 100] });
const fit = fitMap(pairs);
assert(fit.used === 9 && fit.max < 0.01 && fit.nearInset([3010, 3000]) && !fit.nearInset([100, 100]));

// контур зоны со схемы и расстояние до зоны
const svg = '<svg viewBox="0 0 100 100"><g id="Mines" class="danger"><path d="M10 10h20v20h-20z"/></g><g id="House"><path d="M50 50h5v5z"/></g></svg>';
const z = dangerZones(svg, [[100, -100], [-100, 100]], 180);
assert.deepStrictEqual(z, [{ t: 'minefield', o: [[80, -80], [40, -80], [40, -40], [80, -40]] }]);
assert(inside(z[0].o, [60, -60]) && !inside(z[0].o, [30, -60]));
assert.strictEqual(dangerZones(svg, [[100, -100], [-100, 100]], 90), null); // повёрнутую карту не угадываем
const box = z[0].o.map(([x, y]) => ({ x, z: y }));
assert.deepStrictEqual([zoneDist(box, [60, -60], [0, 0, 0]), zoneDist(box, [30, -60], [0, 0, 0])], [0, 10]);

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rbp-'));
  const webp = Buffer.from('RIFF\0\0\0\0WEBPVP8 ', 'latin1'), asked = [];
  let answer = () => new Response(webp);
  const maps = { m: { photos: { 'A b.png': { u: '1/12/A_b.png', v: '20240101', by: 'x' }, 'bad.png': { u: '1/13/bad.png', v: '1', by: 'x' } } } };
  const get = async (url) => { asked.push(url); return answer(); };
  let photo = createPhotos(dir, { get, maps });
  const [a, b] = await Promise.all([photo('A b.png'), photo('A b.png')]);
  assert(a.equals(webp) && b.equals(webp));
  assert.strictEqual(asked.length, 1, 'одно фото качаем один раз');
  assert.strictEqual(await photo('../../secret'), null, 'чужие имена не принимаются');
  assert.strictEqual(await photo('https://evil.com/x.png'), null);
  const n0 = asked.length;
  answer = () => new Response('<title>Just a moment...</title>', { status: 403 });
  const strict = createPhotos(dir, { get, maps });
  await assert.rejects(strict('bad.png'), { code: 'photo-blocked' });
  await assert.rejects(strict('bad.png'), { code: 'photo-blocked' });
  assert.strictEqual(asked.length, n0 + 1, 'после отказа сервер картинок больше не беспокоим');
  assert((await strict('A b.png')).equals(webp), 'сохранённое фото видно и после отказа');
  answer = () => new Response('<html>');
  await assert.rejects(photo('bad.png'));
  photo = createPhotos(dir, { get: async () => { throw new Error('нет сети'); }, maps });
  assert((await photo('A b.png')).equals(webp), 'без интернета фото берётся с диска');
  assert.strictEqual(imageType(Buffer.from('<html>')), null);
  console.log('Проверка базы мест и фото пройдена');
})().catch((e) => { console.error(e); process.exit(1); });
