// База мест с фото: целостность данных, загрузка и хранение фото, совмещение карт, контуры опасных зон.
const assert = require('assert');
const crypto = require('crypto'), fs = require('fs'), os = require('os'), path = require('path');
const { all, createPhotos, fileOf, imageType, photoUrl } = require('../src/places');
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
  // архив из двух фото карты, одного чужого файла и пути наружу
  const zip = (files) => {
    const body = [], dirs = []; let at = 0;
    for (const [n, d] of files) {
      const h = Buffer.alloc(30), c = Buffer.alloc(46);
      h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(n.length, 26); c.writeUInt32LE(0x02014b50, 0); c.writeUInt32LE(d.length, 20); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(at, 42);
      body.push(h, Buffer.from(n), d); dirs.push(c, Buffer.from(n)); at += 30 + n.length + d.length;
    }
    const e = Buffer.alloc(22); e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(files.length, 10); e.writeUInt32LE(at, 16);
    return Buffer.concat([...body, ...dirs, e]);
  };
  const maps = { m: { photos: { 'A b.png': { u: '1/12/A_b.png', v: '20240101', by: 'x' }, 'c.png': { u: '1/13/c.png', v: '1', by: 'x' }, 'lost.png': { u: '1/14/lost.png', v: '1', by: 'x' } } } };
  const buf = zip([['20240101_1_12_A_b.png', webp], ['1_1_13_c.png', webp], ['evil.exe', webp], ['../../evil.png', webp]]);
  const packOf = (tag, f, b, files) => ({ tag, f, size: b.length, sha256: crypto.createHash('sha256').update(b).digest('hex'), files });
  const list = { url: 'https://example.com', maps: { m: [packOf('photos-1', 'photos-m.zip', buf, ['20240101_1_12_A_b.png', '1_1_13_c.png', '1_1_14_lost.png'])] } };
  let answer = () => new Response(buf);
  const get = async (url) => { asked.push(url); return answer(); };
  let photo = createPhotos(dir, { get, maps, list });
  const [a, b] = await Promise.all([photo('A b.png', 'm'), photo('c.png')]);
  assert(a.equals(webp) && b.equals(webp));
  assert.deepStrictEqual(asked, ['https://example.com/photos-1/photos-m.zip'], 'архив карты качаем один раз');
  assert.deepStrictEqual(fs.readdirSync(dir).sort(), ['1_1_13_c.png', '20240101_1_12_A_b.png'], 'на диск попадают только фото из базы');
  assert.strictEqual((await photo.state('m')).saved, false);
  assert.strictEqual(await photo('../../secret'), null, 'чужие имена не принимаются');
  assert.strictEqual(await photo('https://evil.com/x.png'), null);
  assert.strictEqual(await photo('lost.png'), null, 'фото нет и в архиве');
  photo = createPhotos(dir, { get: async () => { throw new Error('нет сети'); }, maps, list });
  assert((await photo('A b.png')).equals(webp), 'без интернета фото берётся с диска');
  // фото добавились позже: качаем только маленький архив с ними
  const more = zip([['2_1_15_new.png', webp]]), { 'lost.png': gone, ...kept } = maps.m.photos, maps2 = { m: { photos: { ...kept, 'new.png': { u: '1/15/new.png', v: '2', by: 'x' } } } };
  const list2 = { ...list, maps: { m: [...list.maps.m, packOf('photos-2', 'photos-2-m.zip', more, ['2_1_15_new.png'])] } };
  asked.length = 0; answer = () => new Response(more);
  photo = createPhotos(dir, { get, maps: maps2, list: list2 });
  assert.strictEqual((await photo.state('m')).size, more.length, 'осталось скачать только новый архив');
  assert((await photo('new.png', 'm')).equals(webp));
  assert.deepStrictEqual(asked, ['https://example.com/photos-2/photos-2-m.zip']);
  assert.deepStrictEqual(await photo.state('m'), { now: null, saved: true, size: 0 });
  // испорченный архив не принимаем и не качаем заново для каждого фото
  const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), 'rbp-'));
  answer = () => new Response(Buffer.concat([buf, Buffer.from('x')])); asked.length = 0;
  photo = createPhotos(dir2, { get, maps, list });
  await assert.rejects(photo('A b.png')); await assert.rejects(photo('c.png'));
  assert.strictEqual(asked.length, 1); assert.deepStrictEqual(fs.readdirSync(dir2), []);
  // у каждой карты с фото есть архив
  const packs = require('../src/data/photo-packs.json');
  for (const [nn, db] of Object.entries(all())) {
    const l = packs.maps[nn] || [], files = new Set(l.flatMap((p) => p.files));
    assert(l.every((p) => /^[0-9a-f]{64}$/.test(p.sha256)) && Object.values(db.photos).every((p) => files.has(fileOf(p))), nn + ': соберите архивы фото заново (tools/photo-packs.js)');
  }
  assert.strictEqual(imageType(Buffer.from('<html>')), null);
  console.log('Проверка базы мест и фото пройдена');
})().catch((e) => { console.error(e); process.exit(1); });
